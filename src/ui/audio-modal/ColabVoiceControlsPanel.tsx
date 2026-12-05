/**
 * Responsabilidad Única: Controles visuales de conexión a Google Colab GPU, selección y
 * escucha previa del audio de referencia en `public/voices/`, sliders de expresividad/ritmo
 * y botón de muestra corta para la pestaña de clonación de voz Chatterbox.
 */

import React from 'react';
import { CheckCircle2, Cpu, Loader2, RefreshCw, Volume2, Wand2 } from 'lucide-react';
import {
  ColabHealthCheckResult,
  ColabReferenceVoice
} from '../../engine/colabChatterboxTtsClient';

interface ColabVoiceControlsPanelProps {
  colabUrl: string;
  onChangeColabUrl: (url: string) => void;
  isCheckingGpu: boolean;
  gpuStatus: ColabHealthCheckResult | null;
  onTestGpu: () => void;
  voices: ColabReferenceVoice[];
  voicesFolder: string;
  referenceVoiceFile: string;
  onChangeReferenceVoice: (fileName: string) => void;
  isRefreshingVoices: boolean;
  onRefreshVoices: () => void;
  onPlayReferenceVoice: () => void;
  exaggeration: number;
  onChangeExaggeration: (value: number) => void;
  cfgWeight: number;
  onChangeCfgWeight: (value: number) => void;
  isGeneratingSample: boolean;
  sampleUrl: string | null;
  onGenerateSample: () => void;
  disabled: boolean;
}

export const ColabVoiceControlsPanel: React.FC<ColabVoiceControlsPanelProps> = ({
  colabUrl,
  onChangeColabUrl,
  isCheckingGpu,
  gpuStatus,
  onTestGpu,
  voices,
  voicesFolder,
  referenceVoiceFile,
  onChangeReferenceVoice,
  isRefreshingVoices,
  onRefreshVoices,
  onPlayReferenceVoice,
  exaggeration,
  onChangeExaggeration,
  cfgWeight,
  onChangeCfgWeight,
  isGeneratingSample,
  sampleUrl,
  onGenerateSample,
  disabled
}) => {
  const hasValidUrl = /^https?:\/\/.+/i.test(colabUrl.trim());
  const selectedVoiceObj = voices.find((v) => v.fileName === referenceVoiceFile);

  return (
    <>
      <div className="inspector-col">
        <label>
          <Cpu size={12} /> URL GPU Colab (<code>https://xxxx.loca.lt</code> o{' '}
          <code>trycloudflare.com</code>)
        </label>
        <div className="topic-row">
          <input
            type="url"
            style={{ flex: 1 }}
            placeholder="https://xxxx.loca.lt"
            value={colabUrl}
            onChange={(e) => onChangeColabUrl(e.target.value)}
            disabled={disabled}
          />
          <button
            type="button"
            className="btn-secondary"
            disabled={disabled || isCheckingGpu || !hasValidUrl}
            onClick={onTestGpu}
            title="Verifica /health en tu servidor de Google Colab"
          >
            {isCheckingGpu ? (
              <Loader2 size={14} className="spin-icon" />
            ) : (
              <CheckCircle2 size={14} />
            )}
            Probar GPU
          </button>
        </div>

        {gpuStatus && (
          <div
            className={gpuStatus.ok ? 'music-status-badge' : 'json-error-banner'}
            style={{ borderRadius: 7, padding: '6px 10px', marginTop: 4, fontSize: 12 }}
          >
            {gpuStatus.ok
              ? `✅ Conectado a ${gpuStatus.gpu || 'GPU Colab'} (${gpuStatus.device || 'cuda'})`
              : `❌ ${gpuStatus.error || 'No se pudo conectar con Colab.'}`}
          </div>
        )}
      </div>

      <div className="inspector-col">
        <label>
          🎙️ Audio de referencia en <code>public/voices/</code> ({voices.length} encontrados)
        </label>
        <div className="topic-row">
          <select
            style={{
              flex: 1,
              background: 'var(--bg-dark)',
              border: '1px solid var(--border)',
              color: 'var(--text-main)',
              padding: '7px 10px',
              borderRadius: 7,
              fontSize: 12.5
            }}
            value={referenceVoiceFile}
            onChange={(e) => onChangeReferenceVoice(e.target.value)}
            disabled={disabled}
          >
            {voices.length === 0 ? (
              <option value="">
                Sin audios en public/voices/ (usará voz base multilingüe)
              </option>
            ) : (
              <>
                <option value="">Voz base de Chatterbox (sin clonación)</option>
                {voices.map((v) => (
                  <option key={v.id} value={v.fileName}>
                    🗣️ {v.label} ({v.fileName})
                  </option>
                ))}
              </>
            )}
          </select>

          <button
            type="button"
            className="btn-secondary"
            disabled={disabled || isRefreshingVoices}
            onClick={onRefreshVoices}
            title={`Volver a escanear ${voicesFolder}`}
          >
            <RefreshCw size={14} className={isRefreshingVoices ? 'spin-icon' : ''} />
            Recargar
          </button>

          <button
            type="button"
            className="btn-secondary"
            disabled={disabled || !selectedVoiceObj}
            onClick={onPlayReferenceVoice}
            title="Escuchar el audio de referencia original"
          >
            <Volume2 size={14} />
            Escuchar
          </button>
        </div>
        {voices.length === 0 && (
          <small style={{ color: 'var(--text-muted)', fontSize: 11.5 }}>
            Colocá un audio limpio de 10–20s (.wav/.mp3/.m4a/.ogg/.flac) en{' '}
            <code>{voicesFolder}</code> y tocá <strong>Recargar</strong>.
          </small>
        )}
      </div>

      <div className="inspector-grid-2">
        <div className="inspector-col">
          <label>
            Expresividad (<code>exaggeration</code>): <strong>{exaggeration.toFixed(2)}</strong>
          </label>
          <input
            type="range"
            min={0.25}
            max={1.1}
            step={0.05}
            value={exaggeration}
            onChange={(e) => onChangeExaggeration(parseFloat(e.target.value))}
            disabled={disabled}
          />
          <small style={{ color: 'var(--text-muted)', fontSize: 11 }}>
            0.25 sobria · 0.55 natural (rec.) · 1.10 muy expresiva
          </small>
        </div>

        <div className="inspector-col">
          <label>
            Ritmo / Fidelidad (<code>cfgWeight</code>): <strong>{cfgWeight.toFixed(2)}</strong>
          </label>
          <input
            type="range"
            min={0.15}
            max={0.75}
            step={0.05}
            value={cfgWeight}
            onChange={(e) => onChangeCfgWeight(parseFloat(e.target.value))}
            disabled={disabled}
          />
          <small style={{ color: 'var(--text-muted)', fontSize: 11 }}>
            0.15 más ágil · 0.35 equilibrado (rec.) · 0.75 más pausado
          </small>
        </div>
      </div>

      <div className="topic-row" style={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <button
          type="button"
          className="btn-secondary"
          disabled={disabled || isGeneratingSample || !hasValidUrl}
          onClick={onGenerateSample}
          title="Clona una frase corta en Colab para probar tu voz y ajustes antes de narrar todo"
        >
          {isGeneratingSample ? (
            <Loader2 size={14} className="spin-icon" />
          ) : (
            <Wand2 size={14} />
          )}
          {isGeneratingSample ? 'Clonando muestra en GPU...' : 'Generar muestra'}
        </button>

        {sampleUrl && (
          <audio
            src={sampleUrl}
            controls
            className="mini-audio-player"
            style={{ flex: 1, minWidth: 220 }}
          />
        )}
      </div>
    </>
  );
};
