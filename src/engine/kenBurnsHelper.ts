/**
 * Responsabilidad Única: Calcular y dibujar un efecto Micro Ken Burns determinista (zoom interno
 * y paneo ultra sutil dentro del recorte del marco) para dar vida documental a fotografías fijas
 * sin mover su caja externa ni generar solapamientos a 60 FPS.
 */

import { DslKenBurnsConfig } from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';

export interface ResolvedKenBurnsParams {
  enabled: boolean;
  zoomFrom: number;
  zoomTo: number;
  panX: number;
  panY: number;
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

/**
 * Resuelve parámetros deterministas de Micro Ken Burns según el `nodeId` (alternando zoom-in
 * suave, zoom-out suave y dirección diagonal mínima) para evitar sensación de fotos congeladas.
 */
export function resolveKenBurnsParams(
  seedKey: string,
  nodeConfig?: DslKenBurnsConfig,
  sceneEnabled = true
): ResolvedKenBurnsParams {
  const enabled =
    nodeConfig?.enabled !== undefined ? nodeConfig.enabled : sceneEnabled !== false;
  if (!enabled) {
    return { enabled: false, zoomFrom: 1, zoomTo: 1, panX: 0, panY: 0 };
  }

  const hash = hashSeed(seedKey);
  const zoomIn = hash % 2 === 0;
  const defaultFrom = zoomIn ? 1.0 : 1.06;
  const defaultTo = zoomIn ? 1.06 : 1.0;
  const dirX = ((hash >> 3) % 3) - 1; // -1, 0, +1
  const dirY = ((hash >> 6) % 3) - 1;

  return {
    enabled: true,
    zoomFrom: clamp(nodeConfig?.zoomFrom ?? defaultFrom, 1.0, 1.18),
    zoomTo: clamp(nodeConfig?.zoomTo ?? defaultTo, 1.0, 1.18),
    panX: clamp(nodeConfig?.panX ?? dirX * 0.32, -0.85, 0.85),
    panY: clamp(nodeConfig?.panY ?? dirY * 0.24, -0.85, 0.85)
  };
}

/**
 * Dibuja una imagen en modo `object-fit: cover` aplicando Micro Ken Burns determinista
 * (zoom suave + paneo mínimo) estrictamente contenido dentro del rectángulo `(dx, dy, dw, dh)`.
 * Se asume que el llamador ya aplicó `ctx.clip()` sobre esa ventana fotográfica.
 */
export function drawImageCoverWithKenBurns(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  progress: number,
  params: ResolvedKenBurnsParams
): void {
  const iw = img instanceof HTMLImageElement ? img.naturalWidth || img.width : img.width;
  const ih = img instanceof HTMLImageElement ? img.naturalHeight || img.height : img.height;
  if (!iw || !ih || dw <= 0 || dh <= 0) return;

  const imgRatio = iw / ih;
  const boxRatio = dw / dh;

  let baseW = dw;
  let baseH = dh;
  if (imgRatio > boxRatio) {
    baseH = dh;
    baseW = dh * imgRatio;
  } else {
    baseW = dw;
    baseH = dw / imgRatio;
  }

  const p = clamp(progress, 0, 1);
  // Curva sinusoidal muy suave para que arranque y frene con naturalidad orgánica
  const smoothP = 0.5 - 0.5 * Math.cos(Math.PI * p);
  const scale = params.enabled ? lerp(params.zoomFrom, params.zoomTo, smoothP) : 1;

  const drawW = baseW * scale;
  const drawH = baseH * scale;
  const slackX = Math.max(0, (drawW - dw) * 0.5);
  const slackY = Math.max(0, (drawH - dh) * 0.5);

  const shiftFactor = params.enabled ? (smoothP - 0.5) * 2 : 0;
  const offsetX = -slackX + slackX * params.panX * shiftFactor;
  const offsetY = -slackY + slackY * params.panY * shiftFactor;

  ctx.drawImage(img, dx + offsetX, dy + offsetY, drawW, drawH);
}
