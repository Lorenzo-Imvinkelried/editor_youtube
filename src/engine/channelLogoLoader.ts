/**
 * Responsabilidad Única: Descubrir y cachear el logo circular del canal ubicado en
 * `public/channel-logo/` (vía `/__channel_logo_manifest` en dev o `/channel-logo/manifest.json`
 * en build) y exponer la versión ya procesada en O(1) para el renderizador y el exportador MP4.
 */

import { prepareChannelLogo, PreparedChannelLogo } from './channelLogoProcessor';

export type { PreparedChannelLogo };

interface ChannelLogoManifest {
  exists: boolean;
  fileName: string | null;
  url: string | null;
}

let cachedDefaultLogo: PreparedChannelLogo | null = null;
let cachedDefaultUrl: string | null = null;
let loadPromise: Promise<PreparedChannelLogo | null> | null = null;
let hasAttemptedLoad = false;

const customLogoCache = new Map<string, PreparedChannelLogo | 'loading' | 'error'>();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function subscribeToChannelLogoLoads(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function fetchChannelLogoManifest(): Promise<ChannelLogoManifest | null> {
  if (typeof fetch === 'undefined') return null;
  const endpoints = ['/__channel_logo_manifest', '/channel-logo/manifest.json'];
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, { cache: 'no-store' });
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('json')) continue;
      const data = (await res.json()) as Partial<ChannelLogoManifest>;
      if (typeof data.exists === 'boolean') {
        return {
          exists: data.exists,
          fileName: data.fileName ?? null,
          url: data.url ?? null
        };
      }
    } catch {
      // Intentar siguiente endpoint
    }
  }
  return null;
}

/**
 * Precarga y optimiza el logo del canal desde `public/channel-logo/`. Seguro en Node (devuelve `null`).
 */
export async function loadChannelLogo(forceRefresh = false): Promise<PreparedChannelLogo | null> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  if (!forceRefresh && loadPromise) {
    return loadPromise;
  }

  hasAttemptedLoad = true;
  loadPromise = (async () => {
    const manifest = await fetchChannelLogoManifest();
    if (!manifest?.exists || !manifest.url) {
      const hadLogo = cachedDefaultLogo !== null;
      cachedDefaultLogo = null;
      cachedDefaultUrl = null;
      if (hadLogo) notifyListeners();
      return null;
    }

    // El manifest incluye `?v=<mtimeMs>`, así que misma URL garantiza el mismo archivo exacto
    if (cachedDefaultLogo && cachedDefaultUrl === manifest.url) {
      return cachedDefaultLogo;
    }

    const img = await loadImageElement(manifest.url);
    const prepared = img ? prepareChannelLogo(img) : null;
    cachedDefaultLogo = prepared;
    cachedDefaultUrl = prepared ? manifest.url : null;
    notifyListeners();
    return prepared;
  })();

  return loadPromise;
}

/**
 * Devuelve síncronamente el logo del canal ya optimizado a 320×320 (O(1) por cuadro).
 */
export function getLoadedChannelLogo(customSrc?: string): PreparedChannelLogo | null {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return null;
  }

  if (customSrc && customSrc.trim()) {
    const key = customSrc.trim();
    const entry = customLogoCache.get(key);
    if (entry && entry !== 'loading' && entry !== 'error') {
      return entry;
    }
    if (!entry) {
      customLogoCache.set(key, 'loading');
      void loadImageElement(key).then((img) => {
        const prepared = img ? prepareChannelLogo(img) : null;
        customLogoCache.set(key, prepared ?? 'error');
        if (prepared) notifyListeners();
      });
    }
    return null;
  }

  if (!hasAttemptedLoad) {
    void loadChannelLogo();
  }
  return cachedDefaultLogo;
}
