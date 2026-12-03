/**
 * Responsabilidad Única: Decodificar y mezclar las pistas de voz, música instrumental
 * (con envolvente de auto-ducking continua) y efectos Foley en un `AudioBuffer` maestro
 * estéreo a 48 kHz con limitador suave transparente, listo para codificar a AAC.
 */

import { DslAudioTrack, DslMusicTrack, DslScene } from '../dsl/dslTypes';
import { mixFoleyEventsIntoMasterPcm } from './foleySfxEngine';

export const EXPORT_AUDIO_SAMPLE_RATE = 48000;

export async function renderProjectMasterAudioMix(
  scene: DslScene,
  voiceTrack: DslAudioTrack | undefined,
  musicTrack: DslMusicTrack | undefined,
  durationSeconds: number
): Promise<AudioBuffer | null> {
  try {
    const sampleRate = EXPORT_AUDIO_SAMPLE_RATE;
    const totalFrames = Math.ceil(durationSeconds * sampleRate);
    // Decodificar y remuestrear con el filtro sinc nativo del navegador a 48 kHz exactos (estándar YouTube)
    const decodeCtx = new OfflineAudioContext(2, 128, sampleRate);

    const [voiceBuf, musicBuf] = await Promise.all([
      voiceTrack?.src ? fetchAndDecodeAudio(decodeCtx, voiceTrack.src) : Promise.resolve(null),
      musicTrack?.src ? fetchAndDecodeAudio(decodeCtx, musicTrack.src) : Promise.resolve(null)
    ]);

    const mixedLeft = new Float32Array(totalFrames);
    const mixedRight = new Float32Array(totalFrames);

    // 0. Mezclar muestras locales de lápiz y papel (public/sfx/) con pitch ±5%
    const hasFoley = await mixFoleyEventsIntoMasterPcm(
      scene,
      decodeCtx,
      mixedLeft,
      mixedRight,
      sampleRate,
      totalFrames
    );

    if (!voiceBuf && !musicBuf && !hasFoley) return null;

    // 1. Mezclar pista de música instrumental con envolvente de auto-ducking continua (0 clics)
    if (musicBuf && musicTrack) {
      const baseVol = Math.max(0, Math.min(1, musicTrack.volume ?? 0.25));
      const mLeft = musicBuf.getChannelData(0);
      const mRight = musicBuf.numberOfChannels > 1 ? musicBuf.getChannelData(1) : mLeft;
      const musicLen = Math.min(totalFrames, musicBuf.length);

      if (voiceBuf && musicTrack.duckUnderVoice !== false) {
        const duckEnvelope = computeSmoothVoiceDuckingEnvelope(
          voiceBuf,
          totalFrames,
          sampleRate,
          baseVol,
          baseVol * 0.42
        );
        for (let i = 0; i < musicLen; i++) {
          const g = duckEnvelope[i];
          mixedLeft[i] += mLeft[i] * g;
          mixedRight[i] += mRight[i] * g;
        }
      } else {
        for (let i = 0; i < musicLen; i++) {
          mixedLeft[i] += mLeft[i] * baseVol;
          mixedRight[i] += mRight[i] * baseVol;
        }
      }
    }

    // 2. Sumar pista de voz / locución limpia
    if (voiceBuf && voiceTrack) {
      const voiceVol = Math.max(0, Math.min(1, voiceTrack.volume ?? 0.85));
      const vLeft = voiceBuf.getChannelData(0);
      const vRight = voiceBuf.numberOfChannels > 1 ? voiceBuf.getChannelData(1) : vLeft;
      const voiceLen = Math.min(totalFrames, voiceBuf.length);
      for (let i = 0; i < voiceLen; i++) {
        mixedLeft[i] += vLeft[i] * voiceVol;
        mixedRight[i] += vRight[i] * voiceVol;
      }
    }

    // 3. Soft-limiter transparente (evita saturación entre muestras al codificar AAC sin distorsión)
    applyTransparentSoftLimiter(mixedLeft, mixedRight);

    const outCtx = new OfflineAudioContext(2, totalFrames, sampleRate);
    const masterBuffer = outCtx.createBuffer(2, totalFrames, sampleRate);
    masterBuffer.copyToChannel(mixedLeft, 0);
    masterBuffer.copyToChannel(mixedRight, 1);
    return masterBuffer;
  } catch {
    return null;
  }
}

async function fetchAndDecodeAudio(
  ctx: BaseAudioContext,
  audioUrl: string
): Promise<AudioBuffer | null> {
  try {
    const response = await fetch(audioUrl);
    if (!response.ok) return null;
    const arrayBuffer = await response.arrayBuffer();
    return await ctx.decodeAudioData(arrayBuffer);
  } catch {
    return null;
  }
}

/**
 * Calcula una envolvente de ganancia 100% continua muestra a muestra (sin saltos ni clics)
 * usando detección RMS con tiempo de retención (`hold`) de 350 ms para no bombear entre palabras
 * y suavizado exponencial de un polo (ataque 60 ms, liberación 550 ms).
 */
export function computeSmoothVoiceDuckingEnvelope(
  voiceBuf: { getChannelData: (ch: number) => Float32Array; length: number },
  totalFrames: number,
  sampleRate: number,
  baseVolume: number,
  duckedVolume: number
): Float32Array {
  const voiceCh = voiceBuf.getChannelData(0);
  const envelope = new Float32Array(totalFrames);

  const hopSamples = Math.max(1, Math.floor(0.01 * sampleRate)); // Ventana de 10 ms
  const holdSamples = Math.floor(0.35 * sampleRate); // Retener 350 ms en pausas cortas entre palabras
  const attackCoeff = Math.exp(-1 / (0.06 * sampleRate)); // 60 ms ataque suave
  const releaseCoeff = Math.exp(-1 / (0.55 * sampleRate)); // 550 ms retorno gradual

  let currentGain = baseVolume;
  let holdCounter = 0;
  let sampleIdx = 0;

  while (sampleIdx < totalFrames) {
    const blockEnd = Math.min(totalFrames, sampleIdx + hopSamples);
    let voiceActive = false;

    if (sampleIdx < voiceCh.length) {
      const rmsEnd = Math.min(voiceCh.length, blockEnd);
      let sumSq = 0;
      for (let i = sampleIdx; i < rmsEnd; i++) {
        sumSq += voiceCh[i] * voiceCh[i];
      }
      const rms = Math.sqrt(sumSq / Math.max(1, rmsEnd - sampleIdx));
      if (rms > 0.014) {
        voiceActive = true;
      }
    }

    if (voiceActive) {
      holdCounter = holdSamples;
    } else if (holdCounter > 0) {
      holdCounter = Math.max(0, holdCounter - (blockEnd - sampleIdx));
    }

    const targetGain = holdCounter > 0 ? duckedVolume : baseVolume;
    const coeff = targetGain < currentGain ? attackCoeff : releaseCoeff;

    for (let i = sampleIdx; i < blockEnd; i++) {
      currentGain = targetGain + (currentGain - targetGain) * coeff;
      envelope[i] = currentGain;
    }

    sampleIdx = blockEnd;
  }

  return envelope;
}

function applyTransparentSoftLimiter(left: Float32Array, right: Float32Array): void {
  const knee = 0.88;
  const ceiling = 0.96;
  const span = ceiling - knee;

  for (let i = 0; i < left.length; i++) {
    const l = left[i];
    const r = right[i];
    const absL = Math.abs(l);
    const absR = Math.abs(r);

    if (absL > knee) {
      left[i] = Math.sign(l) * (knee + span * Math.tanh((absL - knee) / span));
    }
    if (absR > knee) {
      right[i] = Math.sign(r) * (knee + span * Math.tanh((absR - knee) / span));
    }
  }
}
