/**
 * Responsabilidad Única: Renderizar pilas táctiles de fotografías (`photoStack`) que caen
 * escalonadas como recortes/fotos sobre un mismo nodo (con rotación sutil ±3°, borde blanco
 * finito y sombra suave), evitando pantallas congeladas en tomas largas sin generar solapamientos.
 */

import { DslCanvasNode, DslPhotoStackItem, DslScene } from '../dsl/dslTypes';
import { clamp, degToRad, lerp } from '../shared/math';
import { evaluateEasing } from './easings';
import { getOrLoadCanvasImage, ImageSourceRef } from './imageCache';
import { getIntroTourWindow } from './introTourEvaluator';

export interface ScheduledPhotoStackDrop {
  item: DslPhotoStackItem;
  index: number;
  dropAt: number;
  rotationDeg: number;
  offsetX: number;
  offsetY: number;
}

const DEFAULT_STACK_ROTATIONS = [-2.5, 2.2, -1.8, 2.7, -2.1];
const DEFAULT_STACK_OFFSETS: Array<[number, number]> = [
  [10, -6],
  [-11, 8],
  [8, 10],
  [-9, -8],
  [12, 4]
];

/**
 * Recolecta el 100% de las URLs de imágenes de la escena, incluyendo tanto cada nodo `image`
 * como todas las fotos adicionales dentro de `node.photoStack`, para precarga aérea y MP4.
 */
export function collectAllSceneImageSources(scene: DslScene): ImageSourceRef[] {
  const sources: ImageSourceRef[] = [];
  for (const node of scene.nodes) {
    if (node.type !== 'image') continue;
    if (node.src || node.imageQuery) {
      sources.push({ src: node.src, imageQuery: node.imageQuery });
    }
    if (node.photoStack && node.photoStack.length > 0) {
      for (const item of node.photoStack) {
        if (item.src || item.imageQuery) {
          sources.push({ src: item.src, imageQuery: item.imageQuery });
        }
      }
    }
  }
  return sources;
}

interface CachedPhotoStackSceneIndex {
  timelineLength: number;
  cameraLength: number;
  duration: number;
  sortedCam: DslScene['cameraTrack'];
  firstEnterByNodeId: Map<string, number>;
  timingsByNode: WeakMap<DslCanvasNode, ScheduledPhotoStackDrop[]>;
}

const photoStackSceneCache = new WeakMap<DslScene, CachedPhotoStackSceneIndex>();

function getPhotoStackSceneIndex(scene: DslScene): CachedPhotoStackSceneIndex {
  const cached = photoStackSceneCache.get(scene);
  if (
    cached &&
    cached.timelineLength === scene.timeline.length &&
    cached.cameraLength === scene.cameraTrack.length &&
    cached.duration === scene.duration
  ) {
    return cached;
  }

  const firstEnterByNodeId = new Map<string, number>();
  for (let i = 0; i < scene.timeline.length; i++) {
    const act = scene.timeline[i];
    const prev = firstEnterByNodeId.get(act.targetId);
    if (prev === undefined || act.at < prev) {
      firstEnterByNodeId.set(act.targetId, act.at);
    }
  }

  const sortedCam = [...scene.cameraTrack].sort((a, b) => a.at - b.at);
  const index: CachedPhotoStackSceneIndex = {
    timelineLength: scene.timeline.length,
    cameraLength: scene.cameraTrack.length,
    duration: scene.duration,
    sortedCam,
    firstEnterByNodeId,
    timingsByNode: new WeakMap()
  };
  photoStackSceneCache.set(scene, index);
  return index;
}

/**
 * Calcula los tiempos deterministas de caída de cada foto en `node.photoStack`,
 * adaptándose automáticamente si el usuario ejecutó `AUTOSYNC` de voz.
 */
export function computePhotoStackDropTimings(
  node: DslCanvasNode,
  scene: DslScene
): ScheduledPhotoStackDrop[] {
  const stack = node.photoStack;
  if (!stack || stack.length === 0) return [];

  const sceneIndex = getPhotoStackSceneIndex(scene);
  const cachedDrops = sceneIndex.timingsByNode.get(node);
  if (cachedDrops) {
    return cachedDrops;
  }

  const firstEnterAt = sceneIndex.firstEnterByNodeId.get(node.id) ?? null;
  const sortedCam = sceneIndex.sortedCam;
  let shotStart = firstEnterAt ?? 0;
  let shotEnd = scene.duration;

  if (sortedCam.length > 0) {
    const refT = (firstEnterAt ?? 0) + 0.2;
    let matchedIdx = 0;
    for (let i = 0; i < sortedCam.length; i++) {
      if (sortedCam[i].at <= refT) {
        matchedIdx = i;
      } else {
        break;
      }
    }
    shotStart = sortedCam[matchedIdx].at;
    shotEnd = matchedIdx + 1 < sortedCam.length ? sortedCam[matchedIdx + 1].at : scene.duration;
  }

  const tourWin = getIntroTourWindow(scene.introTour, sortedCam);
  if (tourWin && shotStart < tourWin.endAt) {
    // Nunca programar caídas de `photoStack` antes de que la cámara termine el vuelo aéreo de intro
    shotStart = tourWin.endAt;
  }

  const shotSpan = Math.max(3.0, shotEnd - shotStart);

  const drops = stack.map((item, idx) => {
    const autoDelay = ((idx + 1) / (stack.length + 1)) * Math.max(2.6, shotSpan - 0.7);
    const delay =
      typeof item.delay === 'number' && Number.isFinite(item.delay)
        ? clamp(item.delay, 0.9, Math.max(1.2, shotSpan - 0.6))
        : autoDelay;
    const dropAt = Number((shotStart + delay).toFixed(2));
    const [defOx, defOy] = DEFAULT_STACK_OFFSETS[idx % DEFAULT_STACK_OFFSETS.length];

    return {
      item,
      index: idx,
      dropAt,
      rotationDeg:
        typeof item.rotation === 'number'
          ? clamp(item.rotation, -3.5, 3.5)
          : DEFAULT_STACK_ROTATIONS[idx % DEFAULT_STACK_ROTATIONS.length],
      offsetX: typeof item.offsetX === 'number' ? item.offsetX : defOx,
      offsetY: typeof item.offsetY === 'number' ? item.offsetY : defOy
    };
  });

  sceneIndex.timingsByNode.set(node, drops);
  return drops;
}

/**
 * Dibuja las fotos apiladas (`photoStack`) que ya cayeron sobre la tarjeta base en `timeSeconds`,
 * con borde blanco limpio, sombra suave superpuesta y animación táctil `paperDrop`.
 */
export function renderNodePhotoStackOverlay(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  scene: DslScene,
  timeSeconds: number,
  parentOpacity: number
): void {
  const scheduled = computePhotoStackDropTimings(node, scene);
  if (scheduled.length === 0) return;

  const dropDuration = 0.54;
  const halfW = node.width * 0.5;
  const halfH = node.height * 0.5;

  for (const drop of scheduled) {
    // Precargar la foto de la pila apenas la cámara está cerca del nodo base
    const cached = getOrLoadCanvasImage(drop.item.src, drop.item.imageQuery);
    if (timeSeconds < drop.dropAt) continue;

    const rawP = clamp((timeSeconds - drop.dropAt) / dropDuration, 0, 1);
    const eased = evaluateEasing('springSmooth', rawP, 1.08);
    const itemOpacity = parentOpacity * clamp(rawP * 3.4, 0, 1);
    const itemScale = lerp(1.22, 1.0, eased);
    const dropLiftY = (1 - eased) * -40;
    const tiltDeg = drop.rotationDeg + (1 - eased) * (drop.index % 2 === 0 ? 4.2 : -4.2);

    ctx.save();
    ctx.globalAlpha = itemOpacity;
    ctx.translate(drop.offsetX, drop.offsetY + dropLiftY);
    ctx.rotate(degToRad(tiltDeg));
    ctx.scale(itemScale, itemScale);

    // Sombra suave más profunda al estar cayendo y asentada sobre la foto inferior
    const shadowShift = 7 + (1 - eased) * 14;
    ctx.fillStyle = `rgba(28, 20, 12, ${0.24 + (1 - eased) * 0.08})`;
    ctx.fillRect(-halfW + shadowShift, -halfH + shadowShift + 3, node.width, node.height);

    // Borde blanco finito de fotografía impresa sobre papel
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-halfW, -halfH, node.width, node.height);
    ctx.strokeStyle = '#d6cbb8';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(-halfW, -halfH, node.width, node.height);

    const padSide = 12;
    const padTop = 12;
    const padBottom = drop.item.label ? 44 : 14;
    const photoX = -halfW + padSide;
    const photoY = -halfH + padTop;
    const photoW = node.width - padSide * 2;
    const photoH = node.height - padTop - padBottom;

    ctx.fillStyle = '#e5dac3';
    ctx.fillRect(photoX, photoY, photoW, photoH);

    const source =
      cached && cached.status === 'loaded'
        ? cached.img
        : cached?.aerialThumb ?? null;

    if (source) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(photoX, photoY, photoW, photoH);
      ctx.clip();
      drawStackCoverImage(ctx, source, photoX, photoY, photoW, photoH);
      ctx.fillStyle = 'rgba(155, 118, 68, 0.07)';
      ctx.fillRect(photoX, photoY, photoW, photoH);
      ctx.strokeStyle = 'rgba(45, 32, 18, 0.22)';
      ctx.lineWidth = 1.6;
      ctx.strokeRect(photoX, photoY, photoW, photoH);
      ctx.restore();
    }

    if (drop.item.label) {
      ctx.fillStyle = '#261c14';
      ctx.font = '700 15px "Courier New", "Georgia", serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(drop.item.label, 0, halfH - padBottom * 0.5 - 1, Math.max(60, node.width - 28));
    }

    ctx.restore();
  }
}

function drawStackCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const iw = (img instanceof HTMLImageElement ? img.naturalWidth : img.width) || img.width || w;
  const ih = (img instanceof HTMLImageElement ? img.naturalHeight : img.height) || img.height || h;
  const imgRatio = iw / Math.max(1, ih);
  const boxRatio = w / Math.max(1, h);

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

  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}
