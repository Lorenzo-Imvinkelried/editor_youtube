/**
 * Responsabilidad Única: Cargar automáticamente los archivos de audio locales desde
 * `public/sfx/pencil/` y `public/sfx/paper/`, recortar silencio muerto inicial y
 * normalizar su volumen a un nivel parejo (-3 dBFS), reproducirlos en vivo vía Web Audio API
 * con variación de pitch (±5%) sin repetir muestras y mezclarlos con precisión exacta en MP4.
 */

import { DslScene } from '../dsl/dslTypes';
import { clamp } from '../shared/math';
import {
  extractSceneFoleyEvents,
  FoleyCategory,
  FoleySfxEvent,
  pickNonRepeatingSampleIndex
} from './sfxEventScheduler';

export interface FoleyLibraryStatus {
  loaded: boolean;
  pencilCount: number;
  paperCount: number;
  pencilFiles: string[];
  paperFiles: string[];
}

interface SfxManifestPayload {
  pencil?: string[];
  paper?: string[];
}

const TARGET_NORMALIZED_PEAK = 0.72; // -2.8 dBFS para que todas las muestras suenen parejas
const MAX_NORMALIZE_GAIN = 28; // Hasta +29 dB para muestras generadas muy bajitas (-35 dB)
const statusListeners = new Set<() => void>();

let liveAudioCtx: AudioContext | null = null;
let unlockListenersInstalled = false;
let loadPromise: Promise<FoleyLibraryStatus> | null = null;
let libraryStatus: FoleyLibraryStatus = {
  loaded: false,
  pencilCount: 0,
  paperCount: 0,
  pencilFiles: [],
  paperFiles: []
};

const decodedLiveBuffers: Record<FoleyCategory, AudioBuffer[]> = {
  pencil: [],
  paper: []
};

let lastSampleIndexByCat: Record<FoleyCategory, number> = {
  pencil: -1,
  paper: -1
};

// Caché de eventos por escena para no recalcular en cada tick de 60 FPS
let cachedSceneNodesRef: unknown = null;
let cachedSceneCamRef: unknown = null;
let cachedSceneTimelineRef: unknown = null;
let cachedSceneFoleyKey = '';
let cachedSceneEvents: FoleySfxEvent[] = [];

let lastSyncedTime = -1;
let wasPlayingPrev = false;

function notifyStatusChange(): void {
  for (const cb of statusListeners) cb();
}

export function subscribeToFoleyStatus(callback: () => void): () => void {
  statusListeners.add(callback);
  return () => statusListeners.delete(callback);
}

export function getFoleyLibraryStatus(): FoleyLibraryStatus {
  return libraryStatus;
}

async function fetchSfxManifest(): Promise<SfxManifestPayload> {
  for (const endpoint of ['/__sfx_manifest', '/sfx/manifest.json']) {
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      if (res.ok) {
        return (await res.json()) as SfxManifestPayload;
      }
    } catch {
      // Probar siguiente ruta
    }
  }
  return { pencil: [], paper: [] };
}

function getOrCreateLiveAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!liveAudioCtx) {
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;
    liveAudioCtx = new AudioCtxCtor();
  }
  return liveAudioCtx;
}

/**
 * Desbloquea el AudioContext de Chrome/Edge dentro de un gesto real del usuario (clic o tecla)
 * para que las muestras Foley suenen desde el primer Play sin quedar silenciadas en `suspended`.
 */
export function unlockFoleyAudioContext(): void {
  const ctx = getOrCreateLiveAudioContext();
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
}

export function installFoleyAutoUnlock(): void {
  if (typeof window === 'undefined' || unlockListenersInstalled) return;
  unlockListenersInstalled = true;

  const onGesture = () => {
    unlockFoleyAudioContext();
    if (!libraryStatus.loaded && !loadPromise) {
      void loadFoleySfxLibrary();
    }
  };

  window.addEventListener('pointerdown', onGesture, { passive: true });
  window.addEventListener('keydown', onGesture, { passive: true });
}

/**
 * Recorta el silencio muerto inicial (conservando 6 ms de rampa suave) y normaliza la ganancia
 * de la muestra a -2.8 dBFS para compensar archivos generados a -35 dB sin distorsionar.
 */
function normalizeAndTrimSfxBuffer(ctx: BaseAudioContext, raw: AudioBuffer): AudioBuffer {
  const numCh = raw.numberOfChannels;
  const len = raw.length;
  if (len <= 64) return raw;

  let peak = 0;
  for (let ch = 0; ch < numCh; ch++) {
    const data = raw.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      const a = Math.abs(data[i]);
      if (a > peak) peak = a;
    }
  }

  if (peak < 1e-5) return raw;

  // Encontrar primer instante útil (> 4% del pico) y dejar 6 ms previos para ataque limpio
  const threshold = peak * 0.04;
  let firstActive = 0;
  outer: for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      if (Math.abs(raw.getChannelData(ch)[i]) >= threshold) {
        firstActive = i;
        break outer;
      }
    }
  }

  const leadFrames = Math.floor(raw.sampleRate * 0.006);
  const trimStart = Math.max(0, firstActive - leadFrames);
  const newLen = Math.max(64, len - trimStart);
  const gain = Math.min(MAX_NORMALIZE_GAIN, TARGET_NORMALIZED_PEAK / peak);
  const fadeIn = Math.min(Math.floor(raw.sampleRate * 0.005), Math.floor(newLen * 0.1));

  const out = ctx.createBuffer(numCh, newLen, raw.sampleRate);
  for (let ch = 0; ch < numCh; ch++) {
    const src = raw.getChannelData(ch);
    const dst = out.getChannelData(ch);
    for (let i = 0; i < newLen; i++) {
      let s = src[trimStart + i] * gain;
      if (fadeIn > 0 && i < fadeIn) {
        s *= i / fadeIn;
      }
      dst[i] = clamp(s, -0.98, 0.98);
    }
  }

  return out;
}

/**
 * Escanea `public/sfx/pencil/` y `public/sfx/paper/` y decodifica + normaliza todas las muestras.
 */
export async function loadFoleySfxLibrary(forceReload = false): Promise<FoleyLibraryStatus> {
  if (!forceReload && loadPromise) {
    return loadPromise;
  }

  loadPromise = (async () => {
    const manifest = await fetchSfxManifest();
    const pencilUrls = Array.isArray(manifest.pencil) ? manifest.pencil : [];
    const paperUrls = Array.isArray(manifest.paper) ? manifest.paper : [];

    const ctx = getOrCreateLiveAudioContext();
    const decodeList = async (urls: string[]): Promise<AudioBuffer[]> => {
      if (!ctx || urls.length === 0) return [];
      const results = await Promise.all(
        urls.map(async (url) => {
          try {
            const res = await fetch(url);
            if (!res.ok) return null;
            const decoded = await ctx.decodeAudioData(await res.arrayBuffer());
            return normalizeAndTrimSfxBuffer(ctx, decoded);
          } catch {
            return null;
          }
        })
      );
      return results.filter((b): b is AudioBuffer => b !== null);
    };

    const [pencilBuffers, paperBuffers] = await Promise.all([
      decodeList(pencilUrls),
      decodeList(paperUrls)
    ]);

    decodedLiveBuffers.pencil = pencilBuffers;
    decodedLiveBuffers.paper = paperBuffers;
    libraryStatus = {
      loaded: true,
      pencilCount: pencilBuffers.length,
      paperCount: paperBuffers.length,
      pencilFiles: pencilUrls.map((u) => decodeURIComponent(u.split('/').pop() || u)),
      paperFiles: paperUrls.map((u) => decodeURIComponent(u.split('/').pop() || u))
    };
    notifyStatusChange();
    return libraryStatus;
  })();

  return loadPromise;
}

/**
 * Audiciona inmediatamente una muestra de `pencil` o `paper` con variación ±5% (botón Probar en UI).
 */
export async function previewFoleySample(
  category: FoleyCategory,
  volume = 0.35
): Promise<boolean> {
  unlockFoleyAudioContext();
  if (!libraryStatus.loaded) {
    await loadFoleySfxLibrary();
  }
  const pool = decodedLiveBuffers[category];
  const ctx = getOrCreateLiveAudioContext();
  if (!ctx || pool.length === 0) return false;
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => undefined);
  }

  const seed = Math.floor(performance.now());
  const sampleIdx = pickNonRepeatingSampleIndex(pool.length, seed, lastSampleIndexByCat[category]);
  lastSampleIndexByCat[category] = sampleIdx;
  const buffer = pool[sampleIdx];
  const pitchRate = 0.95 + Math.random() * 0.1;

  triggerLiveBuffer(ctx, buffer, {
    at: 0,
    category,
    sampleSeed: seed,
    pitchRate,
    gainScale: 1,
    maxDuration: category === 'pencil' ? 1.15 : undefined,
    sliceJitter: Math.random()
  }, clamp(volume, 0.05, 1));
  return true;
}

function triggerLiveBuffer(
  ctx: AudioContext,
  buffer: AudioBuffer,
  ev: FoleySfxEvent,
  masterVol: number
): void {
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.buffer = buffer;
  source.playbackRate.value = ev.pitchRate;

  const targetGain = clamp(masterVol * ev.gainScale, 0.001, 1.0);
  const nowCtx = ctx.currentTime;
  const effectiveBufDur = buffer.duration / ev.pitchRate;
  const playDur = ev.maxDuration ? Math.min(effectiveBufDur, ev.maxDuration) : effectiveBufDur;
  const slackSrc = Math.max(0, buffer.duration - playDur * ev.pitchRate - 0.08);
  const startOffset =
    ev.category === 'pencil' && slackSrc > 0.2
      ? (ev.sliceJitter ?? 0) * Math.min(slackSrc, 0.95)
      : 0;

  if (startOffset > 0.01) {
    gain.gain.setValueAtTime(0.001, nowCtx);
    gain.gain.linearRampToValueAtTime(targetGain, nowCtx + 0.035);
  } else {
    gain.gain.setValueAtTime(targetGain, nowCtx);
  }

  if (ev.maxDuration && effectiveBufDur > ev.maxDuration + 0.05) {
    const fadeOut = Math.min(0.14, playDur * 0.25);
    gain.gain.setValueAtTime(targetGain, nowCtx + Math.max(0.04, playDur - fadeOut));
    gain.gain.linearRampToValueAtTime(0.0001, nowCtx + playDur);
  }

  source.connect(gain);
  gain.connect(ctx.destination);
  source.start(nowCtx, startOffset, playDur * ev.pitchRate + 0.03);
}

function getCachedEventsForScene(scene: DslScene): FoleySfxEvent[] {
  const foleyKey = JSON.stringify({
    f: scene.foleySfx ?? null,
    g: Boolean(scene.motionChoreography?.showGuidePath),
    d: scene.duration
  });
  if (
    scene.nodes === cachedSceneNodesRef &&
    scene.cameraTrack === cachedSceneCamRef &&
    scene.timeline === cachedSceneTimelineRef &&
    foleyKey === cachedSceneFoleyKey
  ) {
    return cachedSceneEvents;
  }
  cachedSceneNodesRef = scene.nodes;
  cachedSceneCamRef = scene.cameraTrack;
  cachedSceneTimelineRef = scene.timeline;
  cachedSceneFoleyKey = foleyKey;
  cachedSceneEvents = extractSceneFoleyEvents(scene);
  return cachedSceneEvents;
}

export function resetFoleyPlaybackCursor(timeSeconds = -1): void {
  lastSyncedTime = timeSeconds;
  lastSampleIndexByCat = { pencil: -1, paper: -1 };
}

/**
 * Sincroniza la reproducción en vivo de los sonidos de lápiz y papel con el reloj del timeline.
 */
export function syncFoleyWithTimeline(
  scene: DslScene,
  isPlaying: boolean,
  currentTime: number
): void {
  if (!scene.foleySfx?.enabled || !isPlaying) {
    wasPlayingPrev = false;
    lastSyncedTime = currentTime;
    return;
  }

  if (!libraryStatus.loaded && !loadPromise) {
    void loadFoleySfxLibrary();
  }

  if (!wasPlayingPrev) {
    wasPlayingPrev = true;
    lastSyncedTime = Math.max(-0.01, currentTime - 0.03);
  }

  const dt = currentTime - lastSyncedTime;
  if (dt <= 0 || dt > 0.35) {
    lastSyncedTime = currentTime;
    return;
  }

  const events = getCachedEventsForScene(scene);
  if (events.length === 0) {
    lastSyncedTime = currentTime;
    return;
  }

  const ctx = getOrCreateLiveAudioContext();
  if (!ctx) {
    lastSyncedTime = currentTime;
    return;
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }

  const masterVol = clamp(scene.foleySfx.volume ?? 0.35, 0, 1.0);

  for (const ev of events) {
    if (ev.at <= lastSyncedTime) continue;
    if (ev.at > currentTime) break;

    const pool = decodedLiveBuffers[ev.category];
    if (pool.length === 0) continue;

    const sampleIdx = pickNonRepeatingSampleIndex(
      pool.length,
      ev.sampleSeed,
      lastSampleIndexByCat[ev.category]
    );
    lastSampleIndexByCat[ev.category] = sampleIdx;
    triggerLiveBuffer(ctx, pool[sampleIdx], ev, masterVol);
  }

  lastSyncedTime = currentTime;
}

/**
 * Mezcla directamente todos los eventos Foley normalizados (con rotación no repetitiva y ±5% pitch)
 * sobre los buffers PCM maestros de 48 kHz durante la exportación determinista a MP4.
 */
export async function mixFoleyEventsIntoMasterPcm(
  scene: DslScene,
  decodeCtx: BaseAudioContext,
  mixedLeft: Float32Array,
  mixedRight: Float32Array,
  sampleRate: number,
  totalFrames: number
): Promise<boolean> {
  if (!scene.foleySfx?.enabled) return false;
  const events = extractSceneFoleyEvents(scene);
  if (events.length === 0) return false;

  const manifest = await fetchSfxManifest();
  const pencilUrls = Array.isArray(manifest.pencil) ? manifest.pencil : [];
  const paperUrls = Array.isArray(manifest.paper) ? manifest.paper : [];
  if (pencilUrls.length === 0 && paperUrls.length === 0) return false;

  const decodeAll = async (urls: string[]): Promise<AudioBuffer[]> => {
    const out = await Promise.all(
      urls.map(async (u) => {
        try {
          const r = await fetch(u);
          if (!r.ok) return null;
          const decoded = await decodeCtx.decodeAudioData(await r.arrayBuffer());
          return normalizeAndTrimSfxBuffer(decodeCtx, decoded);
        } catch {
          return null;
        }
      })
    );
    return out.filter((b): b is AudioBuffer => b !== null);
  };

  const pools: Record<FoleyCategory, AudioBuffer[]> = {
    pencil: await decodeAll(pencilUrls),
    paper: await decodeAll(paperUrls)
  };
  if (pools.pencil.length === 0 && pools.paper.length === 0) return false;

  const masterVol = clamp(scene.foleySfx.volume ?? 0.35, 0, 1.0);
  const lastIdx: Record<FoleyCategory, number> = { pencil: -1, paper: -1 };
  let mixedAny = false;

  for (const ev of events) {
    const pool = pools[ev.category];
    if (pool.length === 0) continue;

    const sampleIdx = pickNonRepeatingSampleIndex(pool.length, ev.sampleSeed, lastIdx[ev.category]);
    lastIdx[ev.category] = sampleIdx;
    const buf = pool[sampleIdx];

    const srcL = buf.getChannelData(0);
    const srcR = buf.numberOfChannels > 1 ? buf.getChannelData(1) : srcL;
    const startFrame = Math.floor(ev.at * sampleRate);
    if (startFrame >= totalFrames) continue;

    const gain = masterVol * ev.gainScale;
    const step = (buf.sampleRate / sampleRate) * ev.pitchRate;
    const effectiveBufDur = buf.duration / ev.pitchRate;
    const playDur = ev.maxDuration ? Math.min(effectiveBufDur, ev.maxDuration) : effectiveBufDur;
    const slackSrc = Math.max(0, buf.duration - playDur * ev.pitchRate - 0.08);
    const startOffsetSec =
      ev.category === 'pencil' && slackSrc > 0.2
        ? (ev.sliceJitter ?? 0) * Math.min(slackSrc, 0.95)
        : 0;
    const startSrcSample = startOffsetSec * buf.sampleRate;
    const maxPlayFrames = Math.floor(playDur * sampleRate);
    const availFrames = Math.floor((buf.length - 1 - startSrcSample) / step);
    const outLen = Math.min(totalFrames - startFrame, maxPlayFrames, Math.max(0, availFrames));
    const fadeInFrames = startOffsetSec > 0.01 ? Math.floor(0.035 * sampleRate) : 0;
    const fadeOutFrames =
      ev.maxDuration && effectiveBufDur > ev.maxDuration + 0.05
        ? Math.min(Math.floor(0.14 * sampleRate), Math.floor(outLen * 0.25))
        : 0;

    for (let i = 0; i < outLen; i++) {
      const pos = startSrcSample + i * step;
      const idx0 = Math.floor(pos);
      const frac = pos - idx0;
      const idx1 = Math.min(buf.length - 1, idx0 + 1);
      let env = 1;
      if (fadeInFrames > 0 && i < fadeInFrames) {
        env *= i / fadeInFrames;
      }
      if (fadeOutFrames > 0 && i >= outLen - fadeOutFrames) {
        env *= (outLen - i) / fadeOutFrames;
      }
      const sL = srcL[idx0] + (srcL[idx1] - srcL[idx0]) * frac;
      const sR = srcR[idx0] + (srcR[idx1] - srcR[idx0]) * frac;
      mixedLeft[startFrame + i] += sL * gain * env;
      mixedRight[startFrame + i] += sR * gain * env;
    }
    mixedAny = true;
  }

  return mixedAny;
}
