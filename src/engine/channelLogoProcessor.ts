/**
 * Responsabilidad Única: Procesar cualquier imagen de logo del canal (incluso archivos 2048×2048
 * con márgenes amplios de papel crema o transparencia) en un mipmap nítido de 320×320 recortado
 * al emblema circular real, evitando pixelado y dobles bordes sobre papel vintage.
 */

export interface PreparedChannelLogo {
  source: CanvasImageSource;
  width: number;
  height: number;
  /** true si el logo ya tiene transparencia o si se extrajo su fondo de papel uniforme */
  isTransparentEmblem: boolean;
}

const TARGET_MIPMAP_SIZE = 320;
const ANALYSIS_MAX_SIZE = 1024;

function createCanvas2d(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/**
 * Reducción progresiva por mitades para evitar aliasing en aros/trazos finos al pasar de 2048px a 320px.
 */
function downscaleProgressively(
  source: CanvasImageSource,
  srcX: number,
  srcY: number,
  srcSize: number,
  targetSize: number
): HTMLCanvasElement | null {
  let currentSize = Math.max(1, Math.round(srcSize));
  const initialStep = currentSize > targetSize * 2 ? Math.ceil(currentSize / 2) : targetSize;
  const first = createCanvas2d(initialStep, initialStep);
  if (!first) return null;
  first.ctx.drawImage(source, srcX, srcY, srcSize, srcSize, 0, 0, initialStep, initialStep);

  let currentCanvas = first.canvas;
  currentSize = initialStep;

  while (currentSize > targetSize) {
    const nextSize = currentSize > targetSize * 2 ? Math.ceil(currentSize / 2) : targetSize;
    const next = createCanvas2d(nextSize, nextSize);
    if (!next) return currentCanvas;
    next.ctx.drawImage(currentCanvas, 0, 0, currentSize, currentSize, 0, 0, nextSize, nextSize);
    currentCanvas = next.canvas;
    currentSize = nextSize;
  }

  return currentCanvas;
}

function sampleCornerPatch(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number
): { r: number; g: number; b: number; a: number } {
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let count = 0;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const px = Math.max(0, Math.min(w - 1, cx + dx));
      const py = Math.max(0, Math.min(h - 1, cy + dy));
      const idx = (py * w + px) * 4;
      r += data[idx];
      g += data[idx + 1];
      b += data[idx + 2];
      a += data[idx + 3];
      count++;
    }
  }
  return { r: r / count, g: g / count, b: b / count, a: a / count };
}

function removeUniformPaperBackground(
  canvas: HTMLCanvasElement,
  bgR: number,
  bgG: number,
  bgB: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imgData.data;

  // Rampa suave: distancia <=14 -> transparente, >=52 -> opaco 100%, con de-fringe de bordes
  const low = 14;
  const high = 52;
  const span = high - low;

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const dist = Math.hypot(d[i] - bgR, d[i + 1] - bgG, d[i + 2] - bgB);

    if (dist <= low) {
      d[i + 3] = 0;
      continue;
    }
    if (dist >= high) continue;

    const t = (dist - low) / span;
    const smooth = t * t * (3 - 2 * t);
    const alpha = Math.max(1, Math.min(254, Math.round(smooth * 255)));
    const af = alpha / 255;

    d[i] = Math.max(0, Math.min(255, Math.round((d[i] - bgR * (1 - af)) / af)));
    d[i + 1] = Math.max(0, Math.min(255, Math.round((d[i + 1] - bgG * (1 - af)) / af)));
    d[i + 2] = Math.max(0, Math.min(255, Math.round((d[i + 2] - bgB * (1 - af)) / af)));
    d[i + 3] = Math.round((d[i + 3] / 255) * alpha);
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Optimiza el logo del canal para renderizado 60 FPS: auto-recorta márgenes vacíos, genera
 * mipmap progresivo de 320×320 y vuelve transparente un fondo de papel uniforme si corresponde.
 */
export function prepareChannelLogo(img: HTMLImageElement): PreparedChannelLogo {
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const fallbackSide = Math.min(iw, ih);
  const fallback: PreparedChannelLogo = {
    source: img,
    width: iw,
    height: ih,
    isTransparentEmblem: false
  };

  try {
    const scale = Math.min(1, ANALYSIS_MAX_SIZE / Math.max(iw, ih));
    const aw = Math.max(32, Math.round(iw * scale));
    const ah = Math.max(32, Math.round(ih * scale));
    const work = createCanvas2d(aw, ah);
    if (!work) return fallback;
    work.ctx.drawImage(img, 0, 0, aw, ah);

    const data = work.ctx.getImageData(0, 0, aw, ah).data;
    const margin = Math.max(4, Math.round(Math.min(aw, ah) * 0.015));
    const corners = [
      sampleCornerPatch(data, aw, ah, margin, margin),
      sampleCornerPatch(data, aw, ah, aw - 1 - margin, margin),
      sampleCornerPatch(data, aw, ah, margin, ah - 1 - margin),
      sampleCornerPatch(data, aw, ah, aw - 1 - margin, ah - 1 - margin)
    ];

    const avgA = corners.reduce((s, c) => s + c.a, 0) / 4;
    const avgR = corners.reduce((s, c) => s + c.r, 0) / 4;
    const avgG = corners.reduce((s, c) => s + c.g, 0) / 4;
    const avgB = corners.reduce((s, c) => s + c.b, 0) / 4;
    const cornerSpread = Math.max(
      ...corners.map((c) => Math.hypot(c.r - avgR, c.g - avgG, c.b - avgB))
    );
    const cornerLum = 0.299 * avgR + 0.587 * avgG + 0.114 * avgB;

    const hasTransparentCorners = avgA < 200;
    const hasUniformLightPaperBg = !hasTransparentCorners && cornerSpread < 22 && cornerLum > 205;

    let minX = aw;
    let maxX = -1;
    let minY = ah;
    let maxY = -1;

    if (hasTransparentCorners || hasUniformLightPaperBg) {
      const step = aw > 512 ? 2 : 1;
      for (let y = 0; y < ah; y += step) {
        for (let x = 0; x < aw; x += step) {
          const idx = (y * aw + x) * 4;
          const isForeground = hasTransparentCorners
            ? data[idx + 3] > 20
            : data[idx + 3] > 20 &&
              Math.hypot(data[idx] - avgR, data[idx + 1] - avgG, data[idx + 2] - avgB) > 26;
          if (isForeground) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    }

    let cropX = (iw - fallbackSide) * 0.5;
    let cropY = (ih - fallbackSide) * 0.5;
    let cropSide = fallbackSide;
    let isEmblemOnLightPaper = false;

    if (maxX > minX && maxY > minY) {
      const contentW = maxX - minX + 1;
      const contentH = maxY - minY + 1;
      const spanRatio = Math.max(contentW, contentH) / Math.min(aw, ah);
      const shouldCrop =
        (hasTransparentCorners && spanRatio < 0.94 && spanRatio > 0.18) ||
        (hasUniformLightPaperBg && spanRatio < 0.88 && spanRatio > 0.18);

      if (shouldCrop) {
        const pad = Math.max(contentW, contentH) * 0.04;
        const sideWork = Math.min(Math.min(aw, ah), Math.max(contentW, contentH) + pad * 2);
        const cx = (minX + maxX) * 0.5;
        const cy = (minY + maxY) * 0.5;
        cropSide = Math.min(fallbackSide, sideWork / scale);
        cropX = Math.max(0, Math.min(iw - cropSide, cx / scale - cropSide * 0.5));
        cropY = Math.max(0, Math.min(ih - cropSide, cy / scale - cropSide * 0.5));
        isEmblemOnLightPaper = hasUniformLightPaperBg;
      }
    }

    const mipmap = downscaleProgressively(img, cropX, cropY, cropSide, TARGET_MIPMAP_SIZE);
    if (!mipmap) return fallback;

    if (isEmblemOnLightPaper) {
      removeUniformPaperBackground(mipmap, avgR, avgG, avgB);
    }

    return {
      source: mipmap,
      width: mipmap.width,
      height: mipmap.height,
      isTransparentEmblem: hasTransparentCorners || isEmblemOnLightPaper
    };
  } catch {
    return fallback;
  }
}
