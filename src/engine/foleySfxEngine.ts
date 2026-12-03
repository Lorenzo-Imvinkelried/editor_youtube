/**
 * Responsabilidad Única: Cargar automáticamente los archivos de audio locales desde
 * `public/sfx/pencil/` y `public/sfx/paper/`, reproducirlos en vivo vía Web Audio API
 * con variación de pitch (±5%) sin repetir muestras y mezclarlos con precisión exacta
 * en el PCM maestro al exportar a MP4.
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

const statusListeners = new Set<() => void>();

let liveAudioCtx: AudioContext | null = null;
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
 * Escanea `public/sfx/pencil/` y `public/sfx/paper/` y decodifica en memoria todas las muestras encontradas.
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
            const buf = await res.arrayBuffer();
            return await ctx.decodeAudioData(buf);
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
    lastSyncedTime = Math.max(0, currentTime - 0.02);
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

  const masterVol = clamp(scene.foleySfx.volume ?? 0.2, 0, 0.85);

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

    const buffer = pool[sampleIdx];
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = ev.pitchRate;
    gain.gain.value = masterVol * ev.gainScale;
    source.connect(gain);
    gain.connect(ctx.destination);
    source.start(0);
  }

  lastSyncedTime = currentTime;
}

/**
 * Mezcla directamente todos los eventos Foley (con la misma rotación no repetitiva y ±5% pitch)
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
          return await decodeCtx.decodeAudioData(await r.arrayBuffer());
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

  const masterVol = clamp(scene.foleySfx.volume ?? 0.2, 0, 0.85);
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
    const outLen = Math.min(totalFrames - startFrame, Math.floor((buf.length - 1) / step));

    for (let i = 0; i < outLen; i++) {
      const pos = i * step;
      const idx0 = Math.floor(pos);
      const frac = pos - idx0;
      const idx1 = Math.min(buf.length - 1, idx0 + 1);
      const sL = srcL[idx0] + (srcL[idx1] - srcL[idx0]) * frac;
      const sR = srcR[idx0] + (srcR[idx1] - srcR[idx0]) * frac;
      mixedLeft[startFrame + i] += sL * gain;
      mixedRight[startFrame + i] += sR * gain;
    }
    mixedAny = true;
  }

  return mixedAny;
}
