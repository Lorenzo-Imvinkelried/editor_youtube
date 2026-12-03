/**
 * Responsabilidad Única: Modal de renderizado y exportación del video a archivo `.mp4`
 * soportando guardado en streaming directo a disco (sin límite de RAM) y descarga clásica,
 * con cancelación limpia y manejo de errores de hardware WebCodecs.
 */

import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Film, HardDrive, Loader2, X } from 'lucide-react';
import { DslScene } from '../../dsl/dslTypes';
import {
  buildDefaultMp4FileName,
  Mp4ExportProgress,
  Mp4ExportResult,
  openDiskMp4WritableStream,
  renderAndExportProjectToMp4,
  supportsDirectDiskMp4Export
} from '../../engine/mp4Exporter';
import { formatTimeMmSs } from '../../shared/math';

interface Mp4ExportModalProps {
  projectId: string;
  projectName: string;
  scene: DslScene;
  onClose: () => void;
}

type ExportPhase = 'ready' | 'exporting' | 'done' | 'error';

export const Mp4ExportModal: React.FC<Mp4ExportModalProps> = ({
  projectId,
  projectName,
  scene,
  onClose
}) => {
  const [phase, setPhase] = useState<ExportPhase>('ready');
  const [exportMode, setExportMode] = useState<'disk-stream' | 'blob-download'>('disk-stream');
  const [progress, setProgress] = useState<Mp4ExportProgress>({
    percent: 0,
    currentTime: 0,
    duration: scene.duration,
    statusText: 'Listo para renderizar a 60 FPS exactos.'
  });
  const [result, setResult] = useState<Mp4ExportResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const canStreamToDisk = supportsDirectDiskMp4Export();
  const isShorts = scene.aspectRatio === '9:16';
  const resolutionLabel = isShorts ? '1080×1920 (YouTube Shorts 9:16)' : '1920×1080 (Full HD 16:9)';
  const defaultFileName = buildDefaultMp4FileName(projectId, scene);

  // Cancelar limpiamente cualquier exportación en curso al desmontar o cerrar el modal
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const startExport = async (mode: 'disk-stream' | 'blob-download') => {
    abortControllerRef.current?.abort();
    setErrorMsg(null);
    setResult(null);

    let diskHandle: Awaited<ReturnType<typeof openDiskMp4WritableStream>> = null;
    if (mode === 'disk-stream') {
      try {
        diskHandle = await openDiskMp4WritableStream(defaultFileName);
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? `No se pudo abrir el archivo de destino: ${err.message}`
            : 'No se pudo abrir el archivo de destino en disco.'
        );
        setPhase('error');
        return;
      }
      // Si el usuario cerró el diálogo "Guardar como", permanecer en estado listo sin error
      if (!diskHandle) return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setExportMode(mode);
    setPhase('exporting');
    setProgress({
      percent: 0,
      currentTime: 0,
      duration: scene.duration,
      statusText:
        mode === 'disk-stream'
          ? 'Iniciando streaming directo a disco a 60 FPS...'
          : 'Preparando motor 2.5D y pista de audio...'
    });

    try {
      const exportResult = await renderAndExportProjectToMp4(
        projectId,
        scene,
        (p) => {
          if (!controller.signal.aborted) {
            setProgress(p);
          }
        },
        controller.signal,
        diskHandle
          ? {
              writableStream: diskHandle.writableStream,
              fileName: diskHandle.fileName
            }
          : { fileName: defaultFileName }
      );
      if (!controller.signal.aborted) {
        setResult(exportResult);
        setPhase('done');
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        setErrorMsg(err instanceof Error ? err.message : 'Error inesperado al exportar MP4.');
        setPhase('error');
      }
    }
  };

  const handleClose = () => {
    abortControllerRef.current?.abort();
    onClose();
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card modal-compact">
        <div className="modal-header">
          <div className="header-group">
            <Film size={17} className="text-sky" />
            <strong>Exportar Video a MP4 — {projectName}</strong>
          </div>
          <button type="button" className="btn-icon-ghost" onClick={handleClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body export-modal-body">
          <div className="export-specs-pills">
            <span className="spec-pill">📺 {resolutionLabel}</span>
            <span className="spec-pill">⚡ 60 FPS</span>
            <span className="spec-pill">⏱ {formatTimeMmSs(scene.duration)}</span>
            {scene.musicTrack && (
              <span className="spec-pill">🎵 Música: {scene.musicTrack.name}</span>
            )}
            {scene.audioTrack && (
              <span className="spec-pill">🎙️ Voz: {scene.audioTrack.name}</span>
            )}
            {scene.foleySfx?.enabled && (
              <span className="spec-pill">🔊 Foley: Lápiz y Papel</span>
            )}
            {!scene.musicTrack && !scene.audioTrack && !scene.foleySfx?.enabled && (
              <span className="spec-pill">🔇 Sin Audio</span>
            )}
          </div>

          {phase === 'ready' && (
            <div className="export-progress-box">
              <strong>Elegí cómo guardar el archivo MP4</strong>
              <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85, lineHeight: 1.45 }}>
                {canStreamToDisk
                  ? 'El modo Streaming escribe el MP4 directo a tu disco mientras se codifica: ideal para videos largos de 10–30+ minutos sin acumular cientos de MB en RAM.'
                  : 'Renderizado determinista H.264 + AAC a 60 FPS exactos con descarga directa al terminar.'}
              </p>
              <span className="progress-subtext">{defaultFileName}</span>
            </div>
          )}

          {phase === 'error' && errorMsg && (
            <div className="json-error-banner">{errorMsg}</div>
          )}

          {phase === 'done' && (
            <div className="export-success-box">
              <CheckCircle2 size={38} className="text-emerald" />
              <h3>
                {result?.mode === 'disk-stream'
                  ? '¡Video MP4 Guardado en Disco!'
                  : '¡Video MP4 Exportado y Descargado!'}
              </h3>
              <p>
                {result?.mode === 'disk-stream' ? (
                  <>
                    El archivo <code>{result.fileName}</code> se escribió en streaming directo en la
                    carpeta que elegiste.
                  </>
                ) : (
                  <>
                    El archivo <code>{result?.fileName || defaultFileName}</code> ya se guardó en tu
                    carpeta de Descargas.
                  </>
                )}
              </p>
            </div>
          )}

          {phase === 'exporting' && (
            <div className="export-progress-box">
              <div className="export-spinner-row">
                <Loader2 size={22} className="spin-icon text-sky" />
                <strong>{progress.statusText}</strong>
              </div>
              <div className="progress-bar-outer">
                <div
                  className="progress-bar-fill"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
              <span className="progress-subtext">
                {exportMode === 'disk-stream' ? '💾 Streaming a disco · ' : '⬇ Descarga en RAM · '}
                Segundo {progress.currentTime.toFixed(1)}s de {progress.duration.toFixed(1)}s
              </span>
            </div>
          )}

          <div className="modal-footer-actions">
            <button type="button" className="btn-secondary" onClick={handleClose}>
              {phase === 'exporting' ? 'Cancelar Exportación' : 'Cerrar'}
            </button>

            {phase === 'ready' && canStreamToDisk && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void startExport('blob-download')}
                  title="Codifica el MP4 en RAM y lo baja directo a Descargas sin preguntar carpeta"
                >
                  <Download size={14} />
                  Bajar a Descargas
                </button>
                <button
                  type="button"
                  className="btn-copy-big"
                  onClick={() => void startExport('disk-stream')}
                >
                  <HardDrive size={15} />
                  Guardar en Disco (Streaming)
                </button>
              </>
            )}

            {phase === 'ready' && !canStreamToDisk && (
              <button
                type="button"
                className="btn-copy-big"
                onClick={() => void startExport('blob-download')}
              >
                <Download size={15} />
                Exportar MP4
              </button>
            )}

            {(phase === 'done' || phase === 'error') && (
              <>
                {canStreamToDisk && (
                  <button
                    type="button"
                    className="btn-copy-big"
                    onClick={() => void startExport('disk-stream')}
                  >
                    <HardDrive size={15} />
                    {phase === 'error' ? 'Reintentar en Disco' : 'Guardar Otra Copia'}
                  </button>
                )}
                <button
                  type="button"
                  className={canStreamToDisk ? 'btn-secondary' : 'btn-copy-big'}
                  onClick={() => void startExport('blob-download')}
                >
                  <Download size={15} />
                  {phase === 'error' ? 'Reintentar Descarga' : 'Descargar de Nuevo'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
