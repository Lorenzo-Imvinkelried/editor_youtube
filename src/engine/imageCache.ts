/**
 * Responsabilidad Única: Gestionar la carga asíncrona y caché en memoria de imágenes externas
 * (ya sea por link directo `src` o buscando automáticamente en internet mediante `imageQuery`),
 * asegurando compatibilidad CORS (`crossOrigin = "anonymous"`) para que la exportación a MP4 nunca falle.
 */

import {
  buildCorsSafeImageUrl,
  resolveBestInternetImageForQuery
} from './internetImageSearch';

export interface CachedImageEntry {
  img: HTMLImageElement;
  status: 'loading' | 'loaded' | 'error';
  resolvedUrl?: string;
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
  if (existing) {
    return existing;
  }

  const img = new Image();
  img.crossOrigin = 'anonymous';

  const entry: CachedImageEntry = {
    img,
    status: 'loading',
    resolvedUrl: cleanUrl
  };

  imageCache.set(cleanUrl, entry);
  let triedProxy = false;

  img.onload = () => {
    entry.status = 'loaded';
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
 * Precarga todas las fotografías de una escena en lotes controlados antes de exportar a MP4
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
