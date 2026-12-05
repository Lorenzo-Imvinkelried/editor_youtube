/**
 * Responsabilidad Única: Cliente desacoplado del motor de clonación de voz Chatterbox
 * Multilingual en Google Colab (GPU T4) a través del proxy local de Vite (`/__colab-tts/*`),
 * con persistencia en localStorage, caché doble (IndexedDB + disco), análisis PCM real
 * y ajuste exacto de `WordBoundary` (Faster-Whisper) compatible con `SynthesizedClip`.
 */

import { clamp } from '../shared/math';
import {
  getCachedTtsClipWithWords,
  saveCachedTtsClipWithWords
} from './elevenLabsClipCache';
import { SynthesizedClip } from './narrationWavAssembler';
import { analyzeAndTrimSpeechBuffer } from './speechAudioAnalyzer';
import { formatTextForNaturalSpanishTts } from './ttsPronunciationFormatter';
import {
  adjustWordBoundariesForLeadingTrim,
  RawWordBoundary
} from './wordTimingAligner';

export interface ColabReferenceVoice {
  id: string;
  fileName: string;
  label: string;
  url: string;
}

export interface ColabChatterboxConfig {
  colabUrl: string;
  referenceVoiceFile: string;
  /** Expresividad de la clonación (0.25 a 1.10, default 0.55) */
  exaggeration: number;
  /** Peso CFG / ritmo y adherencia al timbre (0.15 a 0.75, default 0.35) */
  cfgWeight: number;
}

export interface ColabStatusResponse {
  available: boolean;
  voicesFolder: string;
  voices: ColabReferenceVoice[];
  error?: string;
}

export interface ColabHealthCheckResult {
  ok: boolean;
  gpu?: string;
  device?: string;
  error?: string;
}

export const DEFAULT_COLAB_EXAGGERATION = 0.55;
export const DEFAULT_COLAB_CFG_WEIGHT = 0.35;

const STORAGE_COLAB_URL = 'infinite_editor.colab_chatterbox.url';
const STORAGE_REF_VOICE = 'infinite_editor.colab_chatterbox.ref_voice';
const STORAGE_EXAGGERATION = 'infinite_editor.colab_chatterbox.exaggeration';
const STORAGE_CFG_WEIGHT = 'infinite_editor.colab_chatterbox.cfg_weight';

function sanitizeColabUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, '');
}

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function buildColabChatterboxCacheVoiceId(config: ColabChatterboxConfig): string {
  return config.referenceVoiceFile.trim() || 'default';
}

export function buildColabChatterboxCacheModelTag(config: ColabChatterboxConfig): string {
  const refSlug =
    config.referenceVoiceFile
      .trim()
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 24) || 'default';
  const exag = clamp(config.exaggeration, 0.25, 1.1).toFixed(2);
  const cfg = clamp(config.cfgWeight, 0.15, 0.75).toFixed(2);
  return `chatterbox-colab_${refSlug}_e${exag}_c${cfg}`;
}

export function loadSavedColabChatterboxConfig(): ColabChatterboxConfig {
  const rawExag = Number(localStorage.getItem(STORAGE_EXAGGERATION));
  const rawCfg = Number(localStorage.getItem(STORAGE_CFG_WEIGHT));
  return {
    colabUrl: localStorage.getItem(STORAGE_COLAB_URL) || '',
    referenceVoiceFile: localStorage.getItem(STORAGE_REF_VOICE) || '',
    exaggeration: Number.isFinite(rawExag) && rawExag > 0
      ? clamp(rawExag, 0.25, 1.1)
      : DEFAULT_COLAB_EXAGGERATION,
    cfgWeight: Number.isFinite(rawCfg) && rawCfg > 0
      ? clamp(rawCfg, 0.15, 0.75)
      : DEFAULT_COLAB_CFG_WEIGHT
  };
}

export function saveColabChatterboxConfig(config: ColabChatterboxConfig): void {
  localStorage.setItem(STORAGE_COLAB_URL, sanitizeColabUrl(config.colabUrl));
  localStorage.setItem(STORAGE_REF_VOICE, config.referenceVoiceFile.trim());
  localStorage.setItem(
    STORAGE_EXAGGERATION,
    clamp(config.exaggeration, 0.25, 1.1).toFixed(2)
  );
  localStorage.setItem(
    STORAGE_CFG_WEIGHT,
    clamp(config.cfgWeight, 0.15, 0.75).toFixed(2)
  );
}

/**
 * Consulta el bridge local `/__colab-tts/status` para listar los audios de referencia
 * disponibles en `public/voices/` y confirmar que el proxy Vite está activo.
 */
export async function checkColabChatterboxStatus(): Promise<ColabStatusResponse> {
  try {
    const res = await fetch('/__colab-tts/status', { cache: 'no-store' });
    if (!res.ok) {
      return {
        available: false,
        voicesFolder: 'public/voices',
        voices: [],
        error: 'Proxy local de Colab no activo.'
      };
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('application/json')) {
      return {
        available: false,
        voicesFolder: 'public/voices',
        voices: [],
        error: 'Requiere ejecutar el editor con npm run dev.'
      };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      voicesFolder?: string;
      voices?: ColabReferenceVoice[];
    };
    return {
      available: Boolean(data?.ok),
      voicesFolder: data?.voicesFolder || 'public/voices',
      voices: Array.isArray(data?.voices) ? data.voices : []
    };
  } catch {
    return {
      available: false,
      voicesFolder: 'public/voices',
      voices: [],
      error: 'No se pudo conectar con /__colab-tts/status.'
    };
  }
}

/**
 * Verifica que la URL pública de Google Colab responda `/health` con GPU activa.
 */
export async function testColabGpuConnection(url: string): Promise<ColabHealthCheckResult> {
  const cleanUrl = sanitizeColabUrl(url);
  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    return { ok: false, error: 'Ingresá una URL válida (https://xxxx.loca.lt o trycloudflare.com).' };
  }

  try {
    const res = await fetch('/__colab-tts/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ colabUrl: cleanUrl })
    });
    const data = (await res.json()) as ColabHealthCheckResult;
    if (!res.ok || !data?.ok) {
      return {
        ok: false,
        error: data?.error || `Error conectando con Colab (HTTP ${res.status}).`
      };
    }
    return {
      ok: true,
      gpu: data.gpu || 'GPU Colab',
      device: data.device || 'cuda'
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo verificar la GPU de Colab.'
    };
  }
}

interface RemoteSynthJson {
  ok?: boolean;
  audioBase64?: string;
  mimeType?: string;
  byteLength?: number;
  words?: Array<{ text: string; startMs: number; durationMs: number }>;
  error?: string;
}

async function requestColabSynthesis(
  spokenText: string,
  config: ColabChatterboxConfig,
  abortSignal?: AbortSignal
): Promise<{ audioBytes: ArrayBuffer; mimeType: string; rawWords: Array<{ text: string; startMs: number; durationMs: number }> }> {
  const cleanUrl = sanitizeColabUrl(config.colabUrl);
  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    throw new Error('Pegá la URL activa de tu servidor GPU en Google Colab antes de sintetizar.');
  }

  const response = await fetch('/__colab-tts/synthesize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: spokenText,
      colabUrl: cleanUrl,
      referenceVoiceFile: config.referenceVoiceFile.trim(),
      exaggeration: clamp(config.exaggeration, 0.25, 1.1),
      cfgWeight: clamp(config.cfgWeight, 0.15, 0.75)
    }),
    signal: abortSignal
  });

  let payload: RemoteSynthJson | null = null;
  try {
    payload = (await response.json()) as RemoteSynthJson;
  } catch {
    payload = null;
  }

  if (!response.ok || !payload?.ok || !payload.audioBase64) {
    throw new Error(
      payload?.error || `Error sintetizando en Colab Chatterbox (HTTP ${response.status}).`
    );
  }

  const audioBytes = decodeBase64ToArrayBuffer(payload.audioBase64);
  if (audioBytes.byteLength === 0) {
    throw new Error('El servidor de Colab devolvió un audio WAV vacío.');
  }

  return {
    audioBytes,
    mimeType: payload.mimeType || 'audio/wav',
    rawWords: Array.isArray(payload.words) ? payload.words : []
  };
}

/**
 * Genera una frase corta de prueba clonada en la GPU de Colab para validar timbre y ritmo.
 */
export async function generateColabSampleUrl(
  config: ColabChatterboxConfig,
  sampleText = 'Hola, soy Juana. Hoy vamos a ver cinco hábitos simples que cuidan tu energía y tu salud cada mañana.'
): Promise<string> {
  const spokenSample = formatTextForNaturalSpanishTts(sampleText);
  const { audioBytes, mimeType } = await requestColabSynthesis(spokenSample, config);
  const blob = new Blob([audioBytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

/**
 * Sintetiza una escena con voz clonada en Google Colab (o la recupera al instante desde el
 * caché local IndexedDB / disco), recorta silencios muertos con `analyzeAndTrimSpeechBuffer`
 * y alinea los `words` de Faster-Whisper al PCM recortado.
 */
export async function synthesizeColabChatterboxSegment(
  text: string,
  config: ColabChatterboxConfig,
  decodeCtx: BaseAudioContext,
  abortSignal?: AbortSignal,
  projectId?: string
): Promise<SynthesizedClip> {
  const voiceKey = buildColabChatterboxCacheVoiceId(config);
  const modelTag = buildColabChatterboxCacheModelTag(config);
  const spokenText = formatTextForNaturalSpanishTts(text);

  // 1. Revisar caché local (IndexedDB + disco físico) para no repetir escenas ya clonadas
  const cached = await getCachedTtsClipWithWords(voiceKey, modelTag, spokenText, projectId);
  if (cached && cached.bytes.byteLength > 0) {
    try {
      const decoded = await decodeCtx.decodeAudioData(cached.bytes);
      const analyzed = analyzeAndTrimSpeechBuffer(decoded);
      return {
        audioBuffer: decoded,
        durationSeconds: analyzed.spokenDurationSeconds,
        rawDurationSeconds: decoded.duration,
        trimmedLeadingSeconds: analyzed.trimmedLeadingSeconds,
        trimmedPcm: analyzed.pcm,
        trimmedSampleRate: analyzed.sampleRate,
        wordBoundaries: cached.wordBoundaries,
        fromCache: true
      };
    } catch {
      // Si el registro en caché estuviera dañado, regenerar en Colab
    }
  }

  const { audioBytes, rawWords } = await requestColabSynthesis(spokenText, config, abortSignal);

  // Clonar antes de decodeAudioData porque Web Audio desconecta el ArrayBuffer original
  const bytesForCache = audioBytes.slice(0);
  const decoded = await decodeCtx.decodeAudioData(audioBytes);
  const analyzed = analyzeAndTrimSpeechBuffer(decoded);

  const adjustedWords: RawWordBoundary[] =
    rawWords.length > 0
      ? adjustWordBoundariesForLeadingTrim(
          rawWords,
          analyzed.trimmedLeadingSeconds,
          analyzed.spokenDurationSeconds
        )
      : [];

  await saveCachedTtsClipWithWords(
    voiceKey,
    modelTag,
    spokenText,
    bytesForCache,
    adjustedWords.length > 0 ? adjustedWords : undefined,
    projectId
  );

  return {
    audioBuffer: decoded,
    durationSeconds: analyzed.spokenDurationSeconds,
    rawDurationSeconds: decoded.duration,
    trimmedLeadingSeconds: analyzed.trimmedLeadingSeconds,
    trimmedPcm: analyzed.pcm,
    trimmedSampleRate: analyzed.sampleRate,
    wordBoundaries: adjustedWords.length > 0 ? adjustedWords : undefined,
    fromCache: false
  };
}
