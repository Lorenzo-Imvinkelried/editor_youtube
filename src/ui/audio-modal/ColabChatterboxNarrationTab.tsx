/**
 * Responsabilidad Única: Pestaña del modal de audio para narración por clonación de voz
 * con Chatterbox Multilingual corriendo en Google Colab (GPU T4 gratis), con prueba de
 * conexión GPU, muestra corta, selección de escenas, ensamblado WAV maestro sin solapamientos,
 * persistencia en disco y sincronización por palabra (`WordBoundary` de Faster-Whisper).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles
} from 'lucide-react';
import { DslAudioTrack, DslScene, DslSegmentWordTimings } from '../../dsl/dslTypes';
import { persistAudioFromUrl } from '../../engine/audioPersistenceStore';
import {
  buildColabChatterboxCacheModelTag,
  buildColabChatterboxCacheVoiceId,
  checkColabChatterboxStatus,
  ColabChatterboxConfig,
  ColabHealthCheckResult,
  ColabReferenceVoice,
  generateColabSampleUrl,
  loadSavedColabChatterboxConfig,
  saveColabChatterboxConfig,
  synthesizeColabChatterboxSegment,
  testColabGpuConnection
} from '../../engine/colabChatterboxTtsClient';
import { countCachedSegmentsForConfig } from '../../engine/elevenLabsClipCache';
import {
  buildPreservedExistingAudioSlices,
  extractSceneNarrationSegments,
  retimeSceneToSpokenDurations,
  RetimedSceneWindow,
  SceneNarrationSegment
} from '../../engine/narrationExtractor';
import {
  assembleMasterNarrationWav,
  decodeExistingVoiceTrack,
  MasterWavAssemblyResult,
  MasterWavMergeOptions,
  SynthesizedClip
} from '../../engine/narrationWavAssembler';
import { formatTextForNaturalSpanishTts } from '../../engine/ttsPronunciationFormatter';
import { buildSceneWordTimingsFromClips } from '../../engine/wordTimingAligner';
import { ColabVoiceControlsPanel } from './ColabVoiceControlsPanel';
import { NarrationNodePicker } from './NarrationNodePicker';

interface ColabChatterboxNarrationTabProps {
  projectId: string;
  scene: DslScene;
  onApplyNarration: (audioTrack: DslAudioTrack, retimedScene?: DslScene) => void;
  onClose: () => void;
}

type NarrationScope = 'selected-nodes' | 'first-minute' | 'full-video' | 'custom-script';
type ExistingVoiceCombineMode = 'prepend-shift' | 'replace-ranges' | 'standalone';

interface LastRunSnapshot {
  clips: SynthesizedClip[];
  segments: SceneNarrationSegment[];
  existingVoiceBuffer: AudioBuffer | null;
  combineMode: ExistingVoiceCombineMode;
  fromCacheCount: number;
}

interface AssemblyAuditSummary {
  overlapCount: number;
  pushedClipsCount: number;
  minGapSeconds: number;
  totalDurationSeconds: number;
  fromCacheCount: number;
  totalClips: number;
  usedAutoSync: boolean;
  wordSyncedSegments: number;
}

function computeDefaultSelectedNodeIndices(segments: SceneNarrationSegment[]): Set<number> {
  const introIds = segments
    .filter((s) => (s.subtitleNodeId || '').toLowerCase().startsWith('intro-'))
    .map((s) => s.index);
  if (introIds.length > 0) return new Set(introIds);
  return new Set(segments.slice(0, 2).map((s) => s.index));
}

function formatMinutesSeconds(sec: number): string {
  const safe = Math.max(0, Math.round(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const ColabChatterboxNarrationTab: React.FC<ColabChatterboxNarrationTabProps> = ({
  projectId,
  scene,
  onApplyNarration,
  onClose
}) => {
  const saved = useMemo(() => loadSavedColabChatterboxConfig(), []);
  const allSegments = useMemo(() => extractSceneNarrationSegments(scene), [scene]);
  const hasExistingVoice = Boolean(scene.audioTrack?.src);

  const [colabUrl, setColabUrl] = useState(saved.colabUrl);
  const [referenceVoiceFile, setReferenceVoiceFile] = useState(saved.referenceVoiceFile);
  const [exaggeration, setExaggeration] = useState(saved.exaggeration);
  const [cfgWeight, setCfgWeight] = useState(saved.cfgWeight);

  const [bridgeAvailable, setBridgeAvailable] = useState<boolean | null>(null);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [voicesFolder, setVoicesFolder] = useState('public/voices');
  const [voices, setVoices] = useState<ColabReferenceVoice[]>([]);
  const [isRefreshingVoices, setIsRefreshingVoices] = useState(false);

  const [isCheckingGpu, setIsCheckingGpu] = useState(false);
  const [gpuStatus, setGpuStatus] = useState<ColabHealthCheckResult | null>(null);

  const [isGeneratingSample, setIsGeneratingSample] = useState(false);
  const [sampleUrl, setSampleUrl] = useState<string | null>(null);

  const [scope, setScope] = useState<NarrationScope>(() =>
    hasExistingVoice ? 'selected-nodes' : 'full-video'
  );
  const [selectedNodeIndices, setSelectedNodeIndices] = useState<Set<number>>(() =>
    computeDefaultSelectedNodeIndices(allSegments)
  );
  const [combineMode, setCombineMode] = useState<ExistingVoiceCombineMode>('replace-ranges');
  const [autoSyncTimeline, setAutoSyncTimeline] = useState(true);
  const [pauseSeconds, setPauseSeconds] = useState(0.5);
  const [customScript, setCustomScript] = useState(() =>
    allSegments
      .slice(0, 6)
      .map((s) => s.text)
      .join(' ')
  );

  const [cachedStats, setCachedStats] = useState({ cachedCount: 0, uncachedCharacters: 0 });
  const [isGenerating, setIsGenerating] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [generatedWavUrl, setGeneratedWavUrl] = useState<string | null>(null);
  const [pendingScene, setPendingScene] = useState<DslScene | undefined>(undefined);
  const [pendingWordTimings, setPendingWordTimings] = useState<DslSegmentWordTimings[] | undefined>(
    undefined
  );
  const [auditSummary, setAuditSummary] = useState<AssemblyAuditSummary | null>(null);
  const [savedDiskPath, setSavedDiskPath] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const lastRunRef = useRef<LastRunSnapshot | null>(null);

  const currentConfig: ColabChatterboxConfig = useMemo(
    () => ({ colabUrl, referenceVoiceFile, exaggeration, cfgWeight }),
    [colabUrl, referenceVoiceFile, exaggeration, cfgWeight]
  );

  const cacheVoiceId = useMemo(
    () => buildColabChatterboxCacheVoiceId(currentConfig),
    [currentConfig]
  );
  const cacheModelTag = useMemo(
    () => buildColabChatterboxCacheModelTag(currentConfig),
    [currentConfig]
  );

  const refreshVoicesList = useCallback(async () => {
    setIsRefreshingVoices(true);
    try {
      const res = await checkColabChatterboxStatus();
      setBridgeAvailable(res.available);
      setBridgeError(res.available ? null : res.error || 'Proxy Colab no disponible.');
      setVoicesFolder(res.voicesFolder);
      setVoices(res.voices);
      setReferenceVoiceFile((prev) => {
        if (prev && res.voices.some((v) => v.fileName === prev)) return prev;
        return res.voices[0]?.fileName || '';
      });
    } finally {
      setIsRefreshingVoices(false);
    }
  }, []);

  useEffect(() => {
    void refreshVoicesList();
    return () => {
      previewAudioRef.current?.pause();
    };
  }, [refreshVoicesList]);

  const activeSegments = useMemo(() => {
    if (scope === 'selected-nodes') {
      return allSegments.filter((s) => selectedNodeIndices.has(s.index));
    }
    if (scope === 'first-minute') {
      return allSegments.filter((s) => s.startAt < 60);
    }
    return allSegments;
  }, [allSegments, scope, selectedNodeIndices]);

  useEffect(() => {
    let cancelled = false;
    const texts =
      scope === 'custom-script'
        ? customScript.trim()
          ? [formatTextForNaturalSpanishTts(customScript.trim())]
          : []
        : activeSegments.map((s) => formatTextForNaturalSpanishTts(s.text));

    countCachedSegmentsForConfig(texts, cacheVoiceId, cacheModelTag, projectId).then((res) => {
      if (!cancelled) setCachedStats(res);
    });
    return () => {
      cancelled = true;
    };
  }, [scope, customScript, activeSegments, cacheVoiceId, cacheModelTag, projectId]);

  const handleTestGpu = async () => {
    setErrorMsg(null);
    saveColabChatterboxConfig(currentConfig);
    setIsCheckingGpu(true);
    try {
      const res = await testColabGpuConnection(colabUrl);
      setGpuStatus(res);
    } finally {
      setIsCheckingGpu(false);
    }
  };

  const handlePlayReferenceVoice = () => {
    const selected = voices.find((v) => v.fileName === referenceVoiceFile);
    if (!selected) return;
    setErrorMsg(null);
    previewAudioRef.current?.pause();
    const audio = new Audio(selected.url);
    previewAudioRef.current = audio;
    void audio.play().catch(() => {
      setErrorMsg('No se pudo reproducir el audio de referencia.');
    });
  };

  const handleGenerateSample = async () => {
    setErrorMsg(null);
    saveColabChatterboxConfig(currentConfig);
    setIsGeneratingSample(true);
    try {
      previewAudioRef.current?.pause();
      if (sampleUrl) URL.revokeObjectURL(sampleUrl);
      const url = await generateColabSampleUrl(currentConfig);
      setSampleUrl(url);
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      await audio.play().catch(() => {});
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'No se pudo clonar la muestra en Google Colab.'
      );
    } finally {
      setIsGeneratingSample(false);
    }
  };

  const buildMasterTrackFromClips = (
    snapshot: LastRunSnapshot,
    useAutoSync: boolean,
    gapPauseSec: number
  ) => {
    const { clips, segments, existingVoiceBuffer, combineMode: mode, fromCacheCount } = snapshot;
    const minGap = Math.max(0.25, gapPauseSec);
    let assembled: MasterWavAssemblyResult;
    let nextScene: DslScene | undefined;
    let retimedWindows: RetimedSceneWindow[] | undefined;

    if (useAutoSync) {
      const spokenDurations = clips.map((c) => c.durationSeconds);
      const retimed = retimeSceneToSpokenDurations(scene, segments, spokenDurations, gapPauseSec);
      retimedWindows = retimed.retimedWindows;
      const lastWindow = retimed.retimedWindows[retimed.retimedWindows.length - 1];
      const shiftExisting = lastWindow ? lastWindow.newEnd : 0;

      const mergeOptions: MasterWavMergeOptions | undefined =
        existingVoiceBuffer && mode !== 'standalone'
          ? {
              existingVoiceBuffer,
              mode,
              shiftExistingBySeconds: shiftExisting,
              replacedRanges: segments.map((s) => ({ start: s.startAt, end: s.endAt })),
              preservedSlices:
                mode === 'replace-ranges'
                  ? buildPreservedExistingAudioSlices(
                      existingVoiceBuffer.duration,
                      retimed.retimedWindows
                    )
                  : undefined
            }
          : undefined;

      assembled = assembleMasterNarrationWav(
        clips,
        retimed.audioStartOffsets,
        retimed.totalDuration,
        mergeOptions,
        minGap
      );
      nextScene = retimed.updatedScene;
    } else {
      const fixedOffsets = segments.map((s) => s.startAt + 0.35);
      const mergeOptions: MasterWavMergeOptions | undefined =
        existingVoiceBuffer && mode !== 'standalone'
          ? {
              existingVoiceBuffer,
              mode,
              replacedRanges: segments.map((s) => ({ start: s.startAt, end: s.endAt }))
            }
          : undefined;

      assembled = assembleMasterNarrationWav(
        clips,
        fixedOffsets,
        scene.duration,
        mergeOptions,
        minGap
      );
      nextScene = undefined;
    }

    const mergedWordTimings = buildSceneWordTimingsFromClips(
      segments,
      clips,
      assembled.actualStartOffsets,
      mode !== 'standalone' ? scene.audioTrack?.wordTimings : undefined,
      retimedWindows
    );

    setGeneratedWavUrl(assembled.wavUrl);
    setPendingScene(nextScene);
    setPendingWordTimings(mergedWordTimings.length > 0 ? mergedWordTimings : undefined);
    setAuditSummary({
      overlapCount: assembled.overlapCount,
      pushedClipsCount: assembled.pushedClipsCount,
      minGapSeconds: assembled.minGapSeconds,
      totalDurationSeconds: assembled.totalDurationSeconds,
      fromCacheCount,
      totalClips: clips.length,
      usedAutoSync: useAutoSync,
      wordSyncedSegments: mergedWordTimings.length
    });
    setStatusText(
      mergedWordTimings.length > 0
        ? `¡${clips.length} escenas clonadas en GPU con sincronía exacta por palabra!`
        : `¡${clips.length} escenas clonadas en GPU sin solapamientos!`
    );

    const shouldAutoPersistMaster =
      scope === 'full-video' || !hasExistingVoice || mode !== 'standalone';
    if (shouldAutoPersistMaster) {
      const voiceLabel = voices.find((v) => v.fileName === referenceVoiceFile)?.label || 'Colab GPU';
      const label = `Voz Clonada (${voiceLabel})`;
      void persistAudioFromUrl(projectId, 'voice', assembled.wavUrl, label).then((outcome) => {
        if (outcome.savedToDisk && outcome.diskPath) {
          setSavedDiskPath(outcome.diskPath);
        }
      });
    }
  };

  const handleGenerate = async () => {
    setErrorMsg(null);
    saveColabChatterboxConfig(currentConfig);

    if (!/^https?:\/\/.+/i.test(colabUrl.trim()) && cachedStats.cachedCount < activeSegments.length) {
      setErrorMsg('Pegá una URL activa de tu servidor Colab GPU (Celda 3 del notebook).');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setIsGenerating(true);

    const audioCtx = new AudioContext();
    try {
      if (scope === 'custom-script') {
        const text = customScript.trim();
        if (!text) throw new Error('Escribí un texto para narrar.');
        setStatusText('Clonando guión personalizado en GPU Colab...');
        const clip = await synthesizeColabChatterboxSegment(
          text,
          currentConfig,
          audioCtx,
          controller.signal,
          projectId
        );
        const assembled = assembleMasterNarrationWav(
          [clip],
          [0.25],
          Math.max(scene.duration, clip.durationSeconds + 0.6),
          undefined,
          pauseSeconds
        );
        lastRunRef.current = null;
        setGeneratedWavUrl(assembled.wavUrl);
        setPendingScene(undefined);
        setPendingWordTimings(undefined);
        void persistAudioFromUrl(projectId, 'voice', assembled.wavUrl, 'Voz Clonada (Guión)').then(
          (outcome) => {
            if (outcome.savedToDisk && outcome.diskPath) setSavedDiskPath(outcome.diskPath);
          }
        );
        setAuditSummary({
          overlapCount: assembled.overlapCount,
          pushedClipsCount: assembled.pushedClipsCount,
          minGapSeconds: assembled.minGapSeconds,
          totalDurationSeconds: assembled.totalDurationSeconds,
          fromCacheCount: clip.fromCache ? 1 : 0,
          totalClips: 1,
          usedAutoSync: false,
          wordSyncedSegments: 0
        });
        setStatusText(`¡Voz clonada lista! (${clip.durationSeconds.toFixed(1)}s)`);
      } else {
        if (activeSegments.length === 0) {
          throw new Error('Seleccioná al menos una escena para narrar.');
        }

        const clips: SynthesizedClip[] = [];
        let fromCacheCount = 0;

        for (let i = 0; i < activeSegments.length; i++) {
          setStatusText(
            `Clonando en GPU escena ${i + 1} de ${activeSegments.length} (#${activeSegments[i].index + 1})...`
          );
          const clip = await synthesizeColabChatterboxSegment(
            activeSegments[i].text,
            currentConfig,
            audioCtx,
            controller.signal,
            projectId
          );
          if (clip.fromCache) fromCacheCount++;
          clips.push(clip);
        }

        const effectiveCombineMode: ExistingVoiceCombineMode =
          scope === 'full-video' ? 'standalone' : combineMode;

        let existingVoiceBuffer: AudioBuffer | null = null;
        if (hasExistingVoice && scene.audioTrack?.src && effectiveCombineMode !== 'standalone') {
          setStatusText('Combinando escenas clonadas con tu pista de voz actual...');
          existingVoiceBuffer = await decodeExistingVoiceTrack(scene.audioTrack.src, audioCtx);
        }

        const snapshot: LastRunSnapshot = {
          clips,
          segments: activeSegments,
          existingVoiceBuffer,
          combineMode: effectiveCombineMode,
          fromCacheCount
        };
        lastRunRef.current = snapshot;
        buildMasterTrackFromClips(snapshot, autoSyncTimeline, pauseSeconds);
        setCachedStats({ cachedCount: activeSegments.length, uncachedCharacters: 0 });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Error generando narración clonada en Colab.'
        );
      }
    } finally {
      audioCtx.close().catch(() => {});
      setIsGenerating(false);
    }
  };

  const handleConfirmApply = () => {
    if (!generatedWavUrl) return;
    const voiceLabel = voices.find((v) => v.fileName === referenceVoiceFile)?.label || 'Colab GPU';
    onApplyNarration(
      {
        src: generatedWavUrl,
        name: `Voz Clonada (${voiceLabel})`,
        volume: 0.95,
        wordTimings: pendingWordTimings
      },
      pendingScene
    );
    onClose();
  };

  return (
    <div className="eleven-tab-container">
      <div className="music-status-badge" style={{ borderRadius: 8, padding: '7px 10px', fontWeight: 500 }}>
        🧬 <strong>Clonación de Voz Gratis en Google Colab (GPU T4):</strong> abrí{' '}
        <code>colab/chatterbox_gpu_server.ipynb</code>, pegá la URL pública y cloná tu propia voz
        desde <code>public/voices/</code> con sincronía por palabra (Faster-Whisper) y caché local.
      </div>

      {bridgeAvailable === false && (
        <div className="json-error-banner">
          Proxy local de Colab inactivo ({bridgeError || 'ejecutá npm run dev'}).
        </div>
      )}

      <ColabVoiceControlsPanel
        colabUrl={colabUrl}
        onChangeColabUrl={(url) => {
          setColabUrl(url);
          setGpuStatus(null);
        }}
        isCheckingGpu={isCheckingGpu}
        gpuStatus={gpuStatus}
        onTestGpu={handleTestGpu}
        voices={voices}
        voicesFolder={voicesFolder}
        referenceVoiceFile={referenceVoiceFile}
        onChangeReferenceVoice={setReferenceVoiceFile}
        isRefreshingVoices={isRefreshingVoices}
        onRefreshVoices={() => void refreshVoicesList()}
        onPlayReferenceVoice={handlePlayReferenceVoice}
        exaggeration={exaggeration}
        onChangeExaggeration={setExaggeration}
        cfgWeight={cfgWeight}
        onChangeCfgWeight={setCfgWeight}
        isGeneratingSample={isGeneratingSample}
        sampleUrl={sampleUrl}
        onGenerateSample={handleGenerateSample}
        disabled={isGenerating || bridgeAvailable === false}
      />

      <div className="inspector-col">
        <label>
          Alcance a Narrar ({activeSegments.length} escenas
          {cachedStats.cachedCount > 0 ? ` • ⚡ ${cachedStats.cachedCount} ya en caché` : ''})
        </label>
        <select
          value={scope}
          onChange={(e) => setScope(e.target.value as NarrationScope)}
          disabled={isGenerating}
        >
          <option value="full-video">Video completo ({allSegments.length} escenas)</option>
          <option value="selected-nodes">
            🎯 Elegir escenas específicas ({selectedNodeIndices.size} elegidas)
          </option>
          {scene.duration > 90 && (
            <option value="first-minute">
              Primer minuto ({allSegments.filter((s) => s.startAt < 60).length} escenas)
            </option>
          )}
          <option value="custom-script">Guión libre personalizado</option>
        </select>
      </div>

      {hasExistingVoice && scope !== 'full-video' && scope !== 'custom-script' && (
        <div className="inspector-col">
          <label>Ya tenés una voz cargada ({scene.audioTrack?.name}) — ¿cómo combinamos?</label>
          <select
            value={combineMode}
            onChange={(e) => setCombineMode(e.target.value as ExistingVoiceCombineMode)}
            disabled={isGenerating}
          >
            <option value="replace-ranges">
              🩹 Reemplazar solo estas escenas (conserva y recoloca el resto sin pisar voces)
            </option>
            <option value="prepend-shift">
              ➕ Anteponer al audio actual (desplaza el resto sin solapamiento)
            </option>
            <option value="standalone">
              🆕 Generar solo estas escenas (sin mezclar con la voz anterior)
            </option>
          </select>
        </div>
      )}

      {scope === 'custom-script' ? (
        <textarea
          className="prompt-preview-textarea"
          style={{ minHeight: 90 }}
          value={customScript}
          onChange={(e) => setCustomScript(e.target.value)}
          placeholder="Escribí acá el texto que querés clonar con tu voz..."
          disabled={isGenerating}
        />
      ) : (
        <div className="narration-preview-box">
          <div className="topic-row" style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <label className="sync-checkbox-row" style={{ flex: 1, minWidth: 260 }}>
              <input
                type="checkbox"
                checked={autoSyncTimeline}
                onChange={(e) => setAutoSyncTimeline(e.target.checked)}
                disabled={isGenerating}
              />
              <span>
                <strong>Auto-Sync + anti-solapamiento (Recomendado):</strong> sincroniza escenas,
                subtítulos y <code>triggerWord</code> a tu voz clonada
              </span>
            </label>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5 }}>
              <span style={{ color: 'var(--text-muted)' }}>Pausa:</span>
              <select
                value={pauseSeconds}
                onChange={(e) => setPauseSeconds(parseFloat(e.target.value) || 0.5)}
                disabled={isGenerating}
                style={{
                  background: 'var(--bg-dark)',
                  border: '1px solid var(--border)',
                  color: 'var(--text-main)',
                  padding: '4px 7px',
                  borderRadius: 6,
                  fontSize: 11.5
                }}
              >
                <option value={0.3}>0.30s (Ágil)</option>
                <option value={0.5}>0.50s (Natural)</option>
                <option value={0.75}>0.75s (Pausado)</option>
                <option value={1.0}>1.00s (Muy calmo)</option>
              </select>
            </div>
          </div>

          {scope === 'selected-nodes' ? (
            <NarrationNodePicker
              segments={allSegments}
              selectedIndices={selectedNodeIndices}
              onChangeSelected={setSelectedNodeIndices}
            />
          ) : (
            <div className="segments-mini-list">
              {activeSegments.slice(0, 4).map((seg) => (
                <div key={seg.index} className="segment-mini-item">
                  <code>#{seg.index + 1}</code>
                  <span>{seg.text}</span>
                </div>
              ))}
              {activeSegments.length > 4 && (
                <div className="segment-mini-more">
                  + {activeSegments.length - 4} escenas listas para clonar en GPU T4...
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {errorMsg && <div className="json-error-banner">{errorMsg}</div>}

      {generatedWavUrl && (
        <div className="audio-preview-card">
          <div className="audio-preview-row">
            <strong>🧬 {statusText}</strong>
            <audio src={generatedWavUrl} controls className="mini-audio-player" />
          </div>

          {auditSummary && (
            <div className="music-stats-pills">
              <span style={{ color: '#34d399', fontWeight: 600 }}>
                <ShieldCheck size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                {auditSummary.overlapCount === 0
                  ? '0 solapamientos verificados'
                  : `${auditSummary.overlapCount} cruces`}
              </span>
              <span>Pausa mín: {auditSummary.minGapSeconds.toFixed(2)}s</span>
              <span>Duración: {formatMinutesSeconds(auditSummary.totalDurationSeconds)}</span>
              {auditSummary.fromCacheCount > 0 && (
                <span>⚡ {auditSummary.fromCacheCount}/{auditSummary.totalClips} desde caché</span>
              )}
              {auditSummary.wordSyncedSegments > 0 && (
                <span style={{ color: '#facc15', fontWeight: 600 }}>
                  🎯 Sincronía por palabra ({auditSummary.wordSyncedSegments} escenas)
                </span>
              )}
              {savedDiskPath && (
                <span style={{ color: '#7dd3fc' }}>
                  <HardDrive size={12} style={{ verticalAlign: -2, marginRight: 4 }} />
                  Guardado en disco: <code>{savedDiskPath}</code>
                </span>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a
              href={generatedWavUrl}
              download={`${projectId}-voz-clonada-colab.wav`}
              className="btn-secondary"
              style={{ textDecoration: 'none' }}
            >
              <Download size={13} />
              Descargar Locución (.wav)
            </a>

            {lastRunRef.current && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  lastRunRef.current &&
                  buildMasterTrackFromClips(lastRunRef.current, autoSyncTimeline, pauseSeconds)
                }
              >
                <RefreshCw size={13} />
                Re-aplicar Pausa / Sync
              </button>
            )}
          </div>
        </div>
      )}

      <div className="modal-footer-actions">
        {isGenerating ? (
          <button
            type="button"
            className="btn-danger-ghost"
            onClick={() => abortRef.current?.abort()}
          >
            Detener ({statusText})
          </button>
        ) : (
          <button type="button" className="btn-secondary" onClick={onClose}>
            Cerrar
          </button>
        )}

        <button
          type="button"
          className="btn-primary"
          disabled={isGenerating || bridgeAvailable === false}
          onClick={handleGenerate}
        >
          {isGenerating ? (
            <>
              <Loader2 size={15} className="spin-icon" />
              Clonando en GPU...
            </>
          ) : (
            <>
              <Sparkles size={15} />
              Generar narración completa + Auto-Sync
            </>
          )}
        </button>

        {generatedWavUrl && !isGenerating && (
          <button type="button" className="btn-copy-big" onClick={handleConfirmApply}>
            <Check size={15} />
            Aplicar Voz Clonada al Video
          </button>
        )}
      </div>
    </div>
  );
};
