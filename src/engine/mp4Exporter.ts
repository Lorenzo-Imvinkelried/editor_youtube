/**
 * Responsabilidad Única: Renderizar y exportar el proyecto a `.mp4` a 60.00 FPS matemáticos
 * constantes usando WebCodecs (`VideoEncoder`/`AudioEncoder`) + `mp4-muxer`, con propagación
 * estricta de errores de hardware y soporte nativo de streaming directo a disco vía
 * File System Access API (`FileSystemWritableFileStreamTarget`) para videos largos.
 */

import {
  ArrayBufferTarget,
  FileSystemWritableFileStreamTarget,
  Muxer
} from 'mp4-muxer';
import { DslScene } from '../dsl/dslTypes';
import { resolveSceneLayout } from '../dsl/layoutResolver';
import { renderInfiniteCanvasFrame } from './canvasRenderer';
import { loadChannelLogo } from './channelLogoLoader';
import { evaluateSceneFrameAtTime } from './frameEvaluator';
import { preloadAllSceneImages } from './imageCache';
import {
  computeSmoothVoiceDuckingEnvelope,
  renderProjectMasterAudioMix
} from './mp4AudioMasterMix';
import { collectAllSceneImageSources } from './photoStackRenderer';
import { resolveSceneOverlaps } from './sceneOverlapSolver';

export { computeSmoothVoiceDuckingEnvelope };

export interface Mp4ExportProgress {
  percent: number;
  currentTime: number;
  duration: number;
  statusText: string;
}

export interface Mp4ExportOptions {
  /** Stream abierto con `openDiskMp4WritableStream()` para escribir directo a disco sin usar RAM para el MP4 */
  writableStream?: FileSystemWritableFileStream;
  /** Nombre final elegido por el usuario (solo para reportes de progreso/UI) */
  fileName?: string;
}

export interface Mp4ExportResult {
  mode: 'disk-stream' | 'blob-download';
  fileName: string;
}

export interface DiskMp4StreamHandle {
  writableStream: FileSystemWritableFileStream;
  fileName: string;
}

interface SaveFilePickerWindow {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<FileSystemFileHandle>;
}

const EXPORT_AUDIO_BITRATE = 192_000;
const DISK_STREAM_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MiB por volcado a disco

export function buildDefaultMp4FileName(projectId: string, scene: DslScene): string {
  const isShorts = scene.aspectRatio === '9:16';
  const targetWidth = isShorts ? 1080 : 1920;
  const targetHeight = isShorts ? 1920 : 1080;
  return `${projectId}-${targetWidth}x${targetHeight}-60fps.mp4`;
}

export function supportsDirectDiskMp4Export(): boolean {
  if (typeof window === 'undefined') return false;
  const pickerWin = window as unknown as SaveFilePickerWindow;
  return (
    typeof pickerWin.showSaveFilePicker === 'function' &&
    typeof FileSystemWritableFileStream !== 'undefined'
  );
}

/**
 * Abre el selector nativo del sistema para streamear el MP4 directo al disco.
 * Debe invocarse desde un clic directo del usuario. Devuelve `null` si el usuario canceló el diálogo.
 */
export async function openDiskMp4WritableStream(
  suggestedFileName: string
): Promise<DiskMp4StreamHandle | null> {
  const pickerWin = window as unknown as SaveFilePickerWindow;
  if (typeof pickerWin.showSaveFilePicker !== 'function') {
    return null;
  }

  try {
    const fileHandle = await pickerWin.showSaveFilePicker({
      suggestedName: suggestedFileName,
      types: [
        {
          description: 'Video MP4 (H.264 + AAC)',
          accept: { 'video/mp4': ['.mp4'] }
        }
      ]
    });
    const writableStream = await fileHandle.createWritable();
    return {
      writableStream,
      fileName: fileHandle.name || suggestedFileName
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    throw err;
  }
}

export async function renderAndExportProjectToMp4(
  projectId: string,
  scene: DslScene,
  onProgress: (progress: Mp4ExportProgress) => void,
  abortSignal?: AbortSignal,
  options?: Mp4ExportOptions
): Promise<Mp4ExportResult> {
  const isShorts = scene.aspectRatio === '9:16';
  const targetWidth = isShorts ? 1080 : 1920;
  const targetHeight = isShorts ? 1920 : 1080;
  const fps = 60;
  const duration = Math.max(1, scene.duration);
  const totalFrames = Math.ceil(duration * fps);
  const fileName = options?.fileName || buildDefaultMp4FileName(projectId, scene);

  if (typeof VideoEncoder === 'undefined') {
    await safeAbortWritableStream(options?.writableStream);
    throw new Error(
      'Tu navegador no soporta WebCodecs VideoEncoder para exportación MP4 determinista.'
    );
  }

  const offscreenCanvas = document.createElement('canvas');
  offscreenCanvas.width = targetWidth;
  offscreenCanvas.height = targetHeight;
  const ctx = offscreenCanvas.getContext('2d', { alpha: false });
  if (!ctx) {
    await safeAbortWritableStream(options?.writableStream);
    throw new Error('No se pudo inicializar el contexto gráfico 2D para exportar.');
  }

  const resolvedNodes = resolveSceneOverlaps(scene, resolveSceneLayout(scene.nodes));

  return exportDeterministicWebCodecsMp4({
    fileName,
    scene,
    resolvedNodes,
    ctx,
    offscreenCanvas,
    targetWidth,
    targetHeight,
    fps,
    duration,
    totalFrames,
    onProgress,
    abortSignal,
    writableStream: options?.writableStream
  });
}

interface DeterministicExportParams {
  fileName: string;
  scene: DslScene;
  resolvedNodes: ReturnType<typeof resolveSceneLayout>;
  ctx: CanvasRenderingContext2D;
  offscreenCanvas: HTMLCanvasElement;
  targetWidth: number;
  targetHeight: number;
  fps: number;
  duration: number;
  totalFrames: number;
  onProgress: (progress: Mp4ExportProgress) => void;
  abortSignal?: AbortSignal;
  writableStream?: FileSystemWritableFileStream;
}

interface EncoderErrorChannel {
  reportError: (label: string, err: unknown) => void;
  getError: () => Error | null;
  promise: Promise<never>;
}

function createEncoderErrorChannel(): EncoderErrorChannel {
  let captured: Error | null = null;
  let rejectFn: ((reason: Error) => void) | null = null;

  const promise = new Promise<never>((_, reject) => {
    rejectFn = reject;
  });
  // Evitar rechazo no manejado si el error se captura primero vía `getError()`
  promise.catch(() => {});

  return {
    reportError: (label: string, err: unknown) => {
      if (captured) return;
      const baseMsg = err instanceof Error ? err.message : String(err);
      captured = new Error(`${label}: ${baseMsg}`);
      console.error(`[mp4Exporter] ${label}:`, err);
      rejectFn?.(captured);
    },
    getError: () => captured,
    promise
  };
}

function throwIfAborted(abortSignal?: AbortSignal): void {
  if (abortSignal?.aborted) {
    throw new Error('Exportación cancelada por el usuario.');
  }
}

function safeCloseEncoder(encoder: { state: string; close: () => void } | null): void {
  if (!encoder || encoder.state === 'closed') return;
  try {
    encoder.close();
  } catch {
    // El codificador ya pudo haberse cerrado tras un error de hardware
  }
}

async function safeAbortWritableStream(
  writableStream?: FileSystemWritableFileStream
): Promise<void> {
  if (!writableStream) return;
  try {
    await writableStream.abort();
  } catch {
    // El stream ya estaba cerrado o abortado
  }
}

async function exportDeterministicWebCodecsMp4(
  params: DeterministicExportParams
): Promise<Mp4ExportResult> {
  const {
    fileName,
    scene,
    resolvedNodes,
    ctx,
    offscreenCanvas,
    targetWidth,
    targetHeight,
    fps,
    duration,
    totalFrames,
    onProgress,
    abortSignal,
    writableStream
  } = params;

  const isDiskStream = Boolean(writableStream);
  let videoEncoder: VideoEncoder | null = null;
  let streamClosedNormally = false;

  try {
    throwIfAborted(abortSignal);

    // 0. Precargar el logo del canal (si aplica) y el 100% de las fotografías reales antes del cuadro 0
    if (scene.nodes.some((n) => n.showChannelLogo)) {
      await loadChannelLogo(true);
    }
    const allImageSources = collectAllSceneImageSources(scene);
    if (allImageSources.length > 0) {
      onProgress({
        percent: 0,
        currentTime: 0,
        duration,
        statusText: `Precargando ${allImageSources.length} fotografías reales antes de codificar...`
      });
      await preloadAllSceneImages(allImageSources, (done, total) => {
        if (abortSignal?.aborted) return;
        onProgress({
          percent: 0,
          currentTime: 0,
          duration,
          statusText: `Precargando fotografías reales (${done}/${total})...`
        });
      });
    }

    throwIfAborted(abortSignal);

    // 1. Si hay pista de voz, música o sonidos Foley locales, decodificar y mezclar a 48 kHz
    let decodedAudioBuffer: AudioBuffer | null = null;
    if (scene.audioTrack?.src || scene.musicTrack?.src || scene.foleySfx?.enabled) {
      onProgress({
        percent: 0,
        currentTime: 0,
        duration,
        statusText: 'Mezclando pistas de voz, música y sonidos Foley del proyecto...'
      });
      decodedAudioBuffer = await renderProjectMasterAudioMix(
        scene,
        scene.audioTrack,
        scene.musicTrack,
        duration
      );
    }

    throwIfAborted(abortSignal);

    const canEncodeAudio = Boolean(decodedAudioBuffer && typeof AudioEncoder !== 'undefined');
    const muxerTarget: ArrayBufferTarget | FileSystemWritableFileStreamTarget = writableStream
      ? new FileSystemWritableFileStreamTarget(writableStream, {
          chunkSize: DISK_STREAM_CHUNK_BYTES
        })
      : new ArrayBufferTarget();

    const muxer = new Muxer({
      target: muxerTarget,
      video: {
        codec: 'avc',
        width: targetWidth,
        height: targetHeight
      },
      audio: canEncodeAudio
        ? {
            codec: 'aac',
            numberOfChannels: 2,
            sampleRate: decodedAudioBuffer!.sampleRate
          }
        : undefined,
      // En streaming directo a disco desactivamos in-memory para mantener uso constante de RAM
      fastStart: isDiskStream ? false : 'in-memory'
    });

    const videoErrorChannel = createEncoderErrorChannel();

    // 2. Configurar codificador H.264 High Profile (Level 4.2 soporta 1920x1080 @ 60fps)
    videoEncoder = new VideoEncoder({
      output: (chunk, meta) => {
        try {
          muxer.addVideoChunk(chunk, meta);
        } catch (err) {
          videoErrorChannel.reportError('Error al multiplexar chunk de video', err);
        }
      },
      error: (err) => videoErrorChannel.reportError('Error en VideoEncoder (H.264)', err)
    });

    videoEncoder.configure({
      codec: 'avc1.64002a',
      width: targetWidth,
      height: targetHeight,
      bitrate: 10_000_000,
      framerate: fps
    });

    // 3. Codificar audio AAC si está disponible
    if (canEncodeAudio && decodedAudioBuffer) {
      onProgress({
        percent: 0,
        currentTime: 0,
        duration,
        statusText: 'Codificando pista maestra de audio AAC a 48 kHz...'
      });
      await encodeAudioBufferToMuxer(decodedAudioBuffer, muxer, abortSignal);
    }

    // 4. Bucle determinista frame por frame (garantiza 60.00 FPS exactos)
    const frameDurationMicros = Math.round(1_000_000 / fps);

    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      throwIfAborted(abortSignal);
      const encErr = videoErrorChannel.getError();
      if (encErr) throw encErr;

      const timeSeconds = frameIndex / fps;
      const { evaluatedNodes, camera } = evaluateSceneFrameAtTime(
        scene,
        resolvedNodes,
        timeSeconds
      );

      renderInfiniteCanvasFrame(
        ctx,
        targetWidth,
        targetHeight,
        scene,
        evaluatedNodes,
        camera,
        null,
        { panX: 0, panY: 0, zoomMultiplier: 1 },
        {
          aspectRatio: scene.aspectRatio === '9:16' ? '9:16' : '16:9',
          dimOutsideFrame: false,
          showPlayerChrome: false,
          isExportRender: true,
          currentTime: timeSeconds,
          duration,
          projectTitle: ''
        }
      );

      const timestampMicros = Math.round(timeSeconds * 1_000_000);
      const videoFrame = new VideoFrame(offscreenCanvas, {
        timestamp: timestampMicros,
        duration: frameDurationMicros
      });

      const isKeyFrame = frameIndex % 60 === 0;
      try {
        videoEncoder.encode(videoFrame, { keyFrame: isKeyFrame });
      } finally {
        videoFrame.close();
      }

      // Evitar saturar la cola interna del codificador de hardware y actualizar progreso
      if (videoEncoder.encodeQueueSize > 10) {
        await waitForQueueDrain(videoEncoder, 4, 4, videoErrorChannel, abortSignal);
      }

      if (frameIndex % 6 === 0 || frameIndex === totalFrames - 1) {
        const percent = Math.round(((frameIndex + 1) / totalFrames) * 100);
        const modeTag = isDiskStream ? 'directo a disco' : 'en memoria';
        onProgress({
          percent,
          currentTime: timeSeconds,
          duration,
          statusText: `Codificando MP4 (${modeTag}) 60 FPS: Cuadro ${frameIndex + 1}/${totalFrames} (${percent}%)`
        });
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    throwIfAborted(abortSignal);
    await Promise.race([videoEncoder.flush(), videoErrorChannel.promise]);
    const finalEncErr = videoErrorChannel.getError();
    if (finalEncErr) throw finalEncErr;

    safeCloseEncoder(videoEncoder);
    videoEncoder = null;

    muxer.finalize();

    if (writableStream) {
      onProgress({
        percent: 100,
        currentTime: duration,
        duration,
        statusText: 'Cerrando y guardando archivo MP4 en disco...'
      });
      await writableStream.close();
      streamClosedNormally = true;
      return { mode: 'disk-stream', fileName };
    }

    const bufferTarget = muxerTarget as ArrayBufferTarget;
    const mp4Blob = new Blob([bufferTarget.buffer], { type: 'video/mp4' });
    const downloadUrl = URL.createObjectURL(mp4Blob);
    const a = document.createElement('a');
    a.href = downloadUrl;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(downloadUrl), 15_000);

    return { mode: 'blob-download', fileName };
  } catch (err) {
    safeCloseEncoder(videoEncoder);
    if (writableStream && !streamClosedNormally) {
      await safeAbortWritableStream(writableStream);
    }
    throw err;
  }
}

async function encodeAudioBufferToMuxer(
  audioBuffer: AudioBuffer,
  muxer: Muxer<ArrayBufferTarget | FileSystemWritableFileStreamTarget>,
  abortSignal?: AbortSignal
): Promise<void> {
  const sampleRate = audioBuffer.sampleRate;
  const totalFrames = audioBuffer.length;
  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;

  const audioErrorChannel = createEncoderErrorChannel();
  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      try {
        muxer.addAudioChunk(chunk, meta);
      } catch (err) {
        audioErrorChannel.reportError('Error al multiplexar chunk de audio AAC', err);
      }
    },
    error: (err) => audioErrorChannel.reportError('Error en AudioEncoder (AAC)', err)
  });

  try {
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      numberOfChannels: 2,
      sampleRate,
      bitrate: EXPORT_AUDIO_BITRATE
    });

    // 3072 muestras = 3 tramas AAC exactas (64.000 µs enteros exactos a 48 kHz, sin jitter de redondeo)
    const chunkSize = 3072;
    const aacFrameSize = 1024;

    for (let offset = 0; offset < totalFrames; offset += chunkSize) {
      throwIfAborted(abortSignal);
      const encErr = audioErrorChannel.getError();
      if (encErr) throw encErr;

      const remaining = Math.min(chunkSize, totalFrames - offset);
      // Rellenar el último bloque con silencio hasta múltiplo de 1024 para evitar chasquidos al final
      const paddedLength =
        remaining < chunkSize
          ? Math.ceil(remaining / aacFrameSize) * aacFrameSize
          : chunkSize;

      const planarData = new Float32Array(paddedLength * 2);
      planarData.set(left.subarray(offset, offset + remaining), 0);
      planarData.set(right.subarray(offset, offset + remaining), paddedLength);

      const timestampMicros = Math.round((offset * 1_000_000) / sampleRate);
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: paddedLength,
        numberOfChannels: 2,
        timestamp: timestampMicros,
        data: planarData
      });

      try {
        audioEncoder.encode(audioData);
      } finally {
        audioData.close();
      }

      // Control de cola (backpressure) para que el codificador AAC no descarte paquetes en videos largos
      if (audioEncoder.encodeQueueSize > 8) {
        await waitForQueueDrain(audioEncoder, 4, 2, audioErrorChannel, abortSignal);
      }
    }

    throwIfAborted(abortSignal);
    await Promise.race([audioEncoder.flush(), audioErrorChannel.promise]);
    const finalErr = audioErrorChannel.getError();
    if (finalErr) throw finalErr;
  } finally {
    safeCloseEncoder(audioEncoder);
  }
}

function waitForQueueDrain(
  encoder: { encodeQueueSize: number; state: string },
  targetQueueSize: number,
  pollMs: number,
  errorChannel: EncoderErrorChannel,
  abortSignal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const encErr = errorChannel.getError();
      if (encErr) {
        reject(encErr);
        return;
      }
      if (abortSignal?.aborted) {
        reject(new Error('Exportación cancelada por el usuario.'));
        return;
      }
      if (encoder.state === 'closed') {
        reject(new Error('El codificador multimedia se cerró inesperadamente durante el render.'));
        return;
      }
      if (encoder.encodeQueueSize <= targetQueueSize) {
        resolve();
        return;
      }
      setTimeout(check, pollMs);
    };
    check();
  });
}
