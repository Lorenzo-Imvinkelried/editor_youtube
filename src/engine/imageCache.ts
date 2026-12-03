/**
 * Responsabilidad Única: Gestionar la carga asíncrona, precarga aérea progresiva (250px)
 * y caché en memoria de imágenes externas (por link directo `src` o búsqueda `imageQuery`),
 * asegurando compatibilidad CORS (`crossOrigin = "anonymous"`) para exportación MP4 y 60 FPS fluidos.
 */

import {
  bakeAerialThumbnailCanvas,
  buildAerialThumbnailUrl
} from './aerialThumbHelper';
import {
  buildCorsSafeImageUrl,
  resolveBestInternetImageForQuery
} from './internetImageSearch';

export interface ImageSourceRef {
  src?: string;
  imageQuery?: string;
}

export interface CachedImageEntry {
  img: HTMLImageElement;
  status: 'idle' | 'loading' | 'loaded' | 'error';
  resolvedUrl?: string;
  /** Sprite canvas pre-escalado (192×116 aspect-cover) para vista aérea a 60 FPS sin tirones */
  aerialThumb?: HTMLCanvasElement;
  aerialStatus?: 'idle' | 'loading' | 'loaded' | 'error';
}

export interface AerialPreloadOptions {
  /** Cantidad de primeras imágenes que se precargan directo en alta resolución (ej. toma inicial) */
  priorityFullResCount?: number;
  signal?: AbortSignal;
  onProgress?: (ready: number, total: number) => void;
}

const imageCache = new Map<string, CachedImageEntry>();
const pendingQueries = new Set<string>();
const listeners = new Set<() => void>();

export function subscribeToImageLoads(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

function notifyImageLoaded(): void {
  for (const cb of listeners) {
    cb();
  }
}

export function peekCachedCanvasImage(
  src: string | undefined,
  imageQuery?: string
): CachedImageEntry | null {
  const cleanSrc = src?.trim();
  if (cleanSrc) return imageCache.get(cleanSrc) ?? null;
  const cleanQuery = imageQuery?.trim();
  if (cleanQuery) return imageCache.get(`query:${cleanQuery.toLowerCase()}`) ?? null;
  return null;
}

export function getOrLoadCanvasImage(
  src: string | undefined,
  imageQuery?: string
): CachedImageEntry | null {
  const cleanSrc = src?.trim();
  const cleanQuery = imageQuery?.trim();

  if (cleanSrc) {
    return loadImageByDirectUrl(cleanSrc);
  }

  if (cleanQuery) {
    const queryCacheKey = `query:${cleanQuery.toLowerCase()}`;
    const existing = imageCache.get(queryCacheKey);
    if (existing) {
      return existing;
    }

    if (!pendingQueries.has(queryCacheKey)) {
      pendingQueries.add(queryCacheKey);
      const placeholderEntry: CachedImageEntry = {
        img: new Image(),
        status: 'loading'
      };
      imageCache.set(queryCacheKey, placeholderEntry);

      resolveBestInternetImageForQuery(cleanQuery)
        .then((foundUrl) => {
          pendingQueries.delete(queryCacheKey);
          if (!foundUrl) {
            placeholderEntry.status = 'error';
            notifyImageLoaded();
            return;
          }
          const loadedEntry = loadImageByDirectUrl(foundUrl);
          imageCache.set(queryCacheKey, loadedEntry);
          notifyImageLoaded();
        })
        .catch(() => {
          pendingQueries.delete(queryCacheKey);
          placeholderEntry.status = 'error';
          notifyImageLoaded();
        });
    }

    return imageCache.get(queryCacheKey) || null;
  }

  return null;
}

function loadImageByDirectUrl(cleanUrl: string): CachedImageEntry {
  const existing = imageCache.get(cleanUrl);
  if (existing && existing.status !== 'idle') {
    return existing;
  }

  const img = existing?.img ?? new Image();
  img.crossOrigin = 'anonymous';

  const entry: CachedImageEntry = existing ?? {
    img,
    status: 'loading',
    resolvedUrl: cleanUrl,
    aerialStatus: 'idle'
  };
  entry.status = 'loading';
  entry.resolvedUrl = cleanUrl;

  imageCache.set(cleanUrl, entry);
  let triedProxy = false;

  img.onload = () => {
    entry.status = 'loaded';
    if (!entry.aerialThumb) {
      const baked = bakeAerialThumbnailCanvas(img);
      if (baked) {
        entry.aerialThumb = baked;
        entry.aerialStatus = 'loaded';
      }
    }
    notifyImageLoaded();
  };

  img.onerror = () => {
    // Si el servidor externo bloquea CORS, reintentar vía proxy CORS (wsrv.nl) manteniendo crossOrigin='anonymous'
    // para que el Canvas 2D pueda exportarse a MP4 sin error de "Tainted Canvas".
    if (!triedProxy) {
      triedProxy = true;
      const proxiedUrl = buildCorsSafeImageUrl(cleanUrl);
      if (proxiedUrl !== cleanUrl) {
        img.crossOrigin = 'anonymous';
        img.src = proxiedUrl;
        return;
      }
    }
    entry.status = 'error';
    notifyImageLoaded();
  };

  img.src = cleanUrl;
  return entry;
}

/**
 * Carga únicamente la miniatura aérea ultraliviana (~15 KB a 250px) y hornea el sprite 192×116
 * sin descargar todavía el archivo completo de alta resolución hasta que la cámara se acerque.
 */
function loadAerialThumbnailForUrl(cleanUrl: string): CachedImageEntry {
  const aerialUrl = buildAerialThumbnailUrl(cleanUrl);
  if (aerialUrl === cleanUrl) {
    return loadImageByDirectUrl(cleanUrl);
  }

  const existing = imageCache.get(cleanUrl);
  if (existing) {
    if (existing.aerialThumb || existing.aerialStatus === 'loaded' || existing.aerialStatus === 'loading') {
      return existing;
    }
    if (existing.status === 'loaded') {
      const baked = bakeAerialThumbnailCanvas(existing.img);
      if (baked) {
        existing.aerialThumb = baked;
        existing.aerialStatus = 'loaded';
        notifyImageLoaded();
      }
      return existing;
    }
  }

  const entry: CachedImageEntry = existing ?? {
    img: new Image(),
    status: 'idle',
    resolvedUrl: cleanUrl,
    aerialStatus: 'loading'
  };
  entry.aerialStatus = 'loading';
  imageCache.set(cleanUrl, entry);

  const thumbImg = new Image();
  thumbImg.crossOrigin = 'anonymous';
  let triedFallback = false;

  thumbImg.onload = () => {
    const baked = bakeAerialThumbnailCanvas(thumbImg);
    if (baked) {
      entry.aerialThumb = baked;
      entry.aerialStatus = 'loaded';
    } else {
      entry.aerialStatus = 'error';
    }
    notifyImageLoaded();
  };

  thumbImg.onerror = () => {
    if (!triedFallback) {
      triedFallback = true;
      const fallbackUrl = buildCorsSafeImageUrl(cleanUrl);
      if (fallbackUrl !== aerialUrl) {
        thumbImg.crossOrigin = 'anonymous';
        thumbImg.src = fallbackUrl;
        return;
      }
    }
    entry.aerialStatus = 'error';
    notifyImageLoaded();
  };

  thumbImg.src = aerialUrl;
  return entry;
}

function isAerialEntrySettled(entry: CachedImageEntry | null, requireFullRes: boolean): boolean {
  if (!entry) return true;
  if (requireFullRes) {
    return entry.status === 'loaded' || entry.status === 'error';
  }
  return (
    Boolean(entry.aerialThumb) ||
    entry.status === 'loaded' ||
    entry.aerialStatus === 'loaded' ||
    entry.aerialStatus === 'error'
  );
}

/**
 * Precarga en segundo plano las miniaturas aéreas livianas (250px) de toda la escena al abrir el proyecto
 * para que desde el segundo 00:00 se vean TODAS las fotos del mapa completo, manteniendo HD inmediato
 * en la toma de aterrizaje y cero tirones a 60 FPS.
 */
export async function preloadSceneAerialThumbnails(
  imageSources: Array<{ src?: string; imageQuery?: string }>,
  options: AerialPreloadOptions = {}
): Promise<{ ready: number; total: number }> {
  const uniqueSources: Array<{ src?: string; imageQuery?: string }> = [];
  const seen = new Set<string>();

  for (const item of imageSources) {
    const key = (item.src?.trim() || `query:${item.imageQuery?.trim().toLowerCase() || ''}`).trim();
    if (!key || key === 'query:' || seen.has(key)) continue;
    seen.add(key);
    uniqueSources.push(item);
  }

  const total = uniqueSources.length;
  if (total === 0) {
    options.onProgress?.(0, 0);
    return { ready: 0, total: 0 };
  }

  const priorityCount = Math.max(0, options.priorityFullResCount ?? 3);
  const { signal, onProgress } = options;
  let ready = 0;
  let nextIdx = 0;
  const CONCURRENCY = 8;
  const PER_THUMB_TIMEOUT_MS = 10_000;

  const loadOne = (item: { src?: string; imageQuery?: string }, requireFullRes: boolean): Promise<void> =>
    new Promise((resolve) => {
      if (signal?.aborted) {
        resolve();
        return;
      }

      const cleanSrc = item.src?.trim();
      const entry =
        cleanSrc && !requireFullRes
          ? loadAerialThumbnailForUrl(cleanSrc)
          : getOrLoadCanvasImage(item.src, item.imageQuery);

      if (isAerialEntrySettled(entry, requireFullRes)) {
        ready++;
        onProgress?.(ready, total);
        resolve();
        return;
      }

      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        unsubscribe();
        signal?.removeEventListener('abort', onAbort);
        if (!signal?.aborted) {
          ready++;
          onProgress?.(ready, total);
        }
        resolve();
      };

      const onAbort = () => done();
      signal?.addEventListener('abort', onAbort, { once: true });

      const unsubscribe = subscribeToImageLoads(() => {
        const latest = peekCachedCanvasImage(item.src, item.imageQuery);
        if (isAerialEntrySettled(latest, requireFullRes)) {
          done();
        }
      });

      const timer = setTimeout(done, PER_THUMB_TIMEOUT_MS);
    });

  // Lanzar las primeras tomas prioritarias en HD inmediatamente sin bloquear el pool aéreo
  const priorityTasks: Promise<void>[] = [];
  for (let i = 0; i < Math.min(priorityCount, total); i++) {
    priorityTasks.push(loadOne(uniqueSources[i], true));
  }
  nextIdx = Math.min(priorityCount, total);

  const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, total - nextIdx)) }, async () => {
    while (nextIdx < total && !signal?.aborted) {
      const idx = nextIdx++;
      await loadOne(uniqueSources[idx], false);
    }
  });

  await Promise.all([...priorityTasks, ...workers]);
  return { ready, total };
}

/**
 * Precarga todas las fotografías de una escena en alta resolución antes de exportar a MP4
 * para garantizar que ningún fotograma salga con silueta de carga mientras corre el render offline.
 */
export async function preloadAllSceneImages(
  imageSources: Array<{ src?: string; imageQuery?: string }>,
  onProgress?: (loaded: number, total: number) => void
): Promise<{ loaded: number; failed: number }> {
  const uniqueSources: Array<{ src?: string; imageQuery?: string }> = [];
  const seen = new Set<string>();

  for (const item of imageSources) {
    const key = (item.src?.trim() || `query:${item.imageQuery?.trim().toLowerCase() || ''}`).trim();
    if (!key || key === 'query:' || seen.has(key)) continue;
    seen.add(key);
    uniqueSources.push(item);
  }

  const total = uniqueSources.length;
  if (total === 0) return { loaded: 0, failed: 0 };

  let completed = 0;
  let loaded = 0;
  let failed = 0;
  let nextIdx = 0;
  const CONCURRENCY = 6;
  const PER_IMAGE_TIMEOUT_MS = 12_000;

  const waitSingle = (item: { src?: string; imageQuery?: string }): Promise<void> =>
    new Promise((resolve) => {
      const entry = getOrLoadCanvasImage(item.src, item.imageQuery);
      if (!entry || entry.status === 'loaded' || entry.status === 'error') {
        if (entry?.status === 'loaded') loaded++;
        else failed++;
        completed++;
        onProgress?.(completed, total);
        resolve();
        return;
      }

      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        unsubscribe();
        const latest = getOrLoadCanvasImage(item.src, item.imageQuery);
        if (latest?.status === 'loaded') loaded++;
        else failed++;
        completed++;
        onProgress?.(completed, total);
        resolve();
      };

      const unsubscribe = subscribeToImageLoads(() => {
        const latest = getOrLoadCanvasImage(item.src, item.imageQuery);
        if (!latest || latest.status === 'loaded' || latest.status === 'error') {
          done();
        }
      });

      const timer = setTimeout(done, PER_IMAGE_TIMEOUT_MS);
    });

  const workers = Array.from({ length: Math.min(CONCURRENCY, total) }, async () => {
    while (nextIdx < total) {
      const idx = nextIdx++;
      await waitSingle(uniqueSources[idx]);
    }
  });

  await Promise.all(workers);
  return { loaded, failed };
}
