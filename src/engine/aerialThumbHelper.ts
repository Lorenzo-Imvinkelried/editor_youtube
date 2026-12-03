/**
 * Responsabilidad Única: Derivar URLs ultralivianas de miniatura aérea (ej. 250px estándar
 * de Wikimedia Commons) y hornear un `<canvas>` aspect-cover pequeño (192×116) una sola vez
 * por imagen para que la vista de mapa completo muestre el 100% de las fotos a 60 FPS sin tirones.
 */

import { buildCorsSafeImageUrl } from './internetImageSearch';

export const AERIAL_THUMB_WIDTH = 192;
export const AERIAL_THUMB_HEIGHT = 116;

const WIKIMEDIA_THUMB_SIZE_REGEX = /\/(\d+)px-([^/]+)$/;

/**
 * Convierte una URL fotográfica a su variante ligera (~15 KB) para vista aérea del mapa.
 * Usa el escalón oficial `250px` de Wikimedia Commons (CORS `*`, HTTP 200 garantizado).
 */
export function buildAerialThumbnailUrl(rawUrl: string): string {
  const clean = rawUrl.trim();
  if (!clean || clean.startsWith('data:') || clean.startsWith('blob:')) {
    return clean;
  }

  if (clean.includes('wikimedia.org')) {
    if (clean.includes('/thumb/') && WIKIMEDIA_THUMB_SIZE_REGEX.test(clean)) {
      return clean.replace(WIKIMEDIA_THUMB_SIZE_REGEX, '/250px-$2');
    }
    return clean;
  }

  if (clean.includes('wsrv.nl')) {
    return clean.replace(/([?&])w=\d+/, '$1w=250');
  }

  const proxied = buildCorsSafeImageUrl(clean);
  if (proxied.includes('wsrv.nl')) {
    return proxied.replace(/([?&])w=\d+/, '$1w=250');
  }
  return clean;
}

/**
 * Hornea una miniatura `192×116` con recorte aspect-cover idéntico al marco Polaroid principal
 * (priorizando el tercio superior `0.20`), evitando re-escalar texturas HD en cada cuadro de zoom.
 */
export function bakeAerialThumbnailCanvas(
  img: HTMLImageElement,
  targetW = AERIAL_THUMB_WIDTH,
  targetH = AERIAL_THUMB_HEIGHT
): HTMLCanvasElement | undefined {
  if (typeof document === 'undefined') {
    return undefined;
  }

  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (iw <= 0 || ih <= 0) {
    return undefined;
  }

  try {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'medium';

    const imgRatio = iw / Math.max(1, ih);
    const boxRatio = targetW / Math.max(1, targetH);

    let sx = 0;
    let sy = 0;
    let sw = iw;
    let sh = ih;

    if (imgRatio > boxRatio) {
      sw = ih * boxRatio;
      sx = (iw - sw) * 0.5;
    } else {
      sh = iw / boxRatio;
      sy = (ih - sh) * 0.2;
    }

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
    return canvas;
  } catch {
    return undefined;
  }
}
