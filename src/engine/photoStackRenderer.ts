/**
 * Responsabilidad Única: Renderizar pilas táctiles de fotografías (`photoStack`) que caen
 * escalonadas como recortes/fotos sobre un mismo nodo (con rotación sutil ±3°, borde blanco
 * finito y sombra suave), evitando pantallas congeladas en tomas largas sin generar solapamientos.
 */

import {
  DslCanvasNode,
  DslPhotoStackItem,
  DslScene,
  DslSegmentWordTimings
} from '../dsl/dslTypes';
import { clamp, degToRad, lerp } from '../shared/math';
import { evaluateEasing } from './easings';
import { collectEditorialNodeImageSources } from './editorialBlockRenderer';
import { getOrLoadCanvasImage, ImageSourceRef } from './imageCache';
import { getIntroTourWindow } from './introTourEvaluator';
import { drawImageCoverWithKenBurns, resolveKenBurnsParams } from './kenBurnsHelper';
import {
  estimateTriggerWordRatioInText,
  findWordTriggerTimeInScene
} from './wordTimingEvaluator';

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
    if (node.type === 'editorial') {
      sources.push(...collectEditorialNodeImageSources(node));
      continue;
    }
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
  wordTimingsRef: DslSegmentWordTimings[] | undefined;
  sortedCam: DslScene['cameraTrack'];
  firstEnterByNodeId: Map<string, number>;
  nodeById: Map<string, DslCanvasNode>;
  timingsByNode: WeakMap<DslCanvasNode, ScheduledPhotoStackDrop[]>;
}

const photoStackSceneCache = new WeakMap<DslScene, CachedPhotoStackSceneIndex>();

function getPhotoStackSceneIndex(scene: DslScene): CachedPhotoStackSceneIndex {
  const wordTimingsRef = scene.audioTrack?.wordTimings;
  const cached = photoStackSceneCache.get(scene);
  if (
    cached &&
    cached.timelineLength === scene.timeline.length &&
    cached.cameraLength === scene.cameraTrack.length &&
    cached.duration === scene.duration &&
    cached.wordTimingsRef === wordTimingsRef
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

  const nodeById = new Map<string, DslCanvasNode>(scene.nodes.map((n) => [n.id, n]));
  const sortedCam = [...scene.cameraTrack].sort((a, b) => a.at - b.at);
  const index: CachedPhotoStackSceneIndex = {
    timelineLength: scene.timeline.length,
    cameraLength: scene.cameraTrack.length,
    duration: scene.duration,
    wordTimingsRef,
    sortedCam,
    firstEnterByNodeId,
    nodeById,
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

  // En tomas con pausa de entrada (ej. `chapter-zigzag`), anclar el reparto desde que entra el nodo real
  const effectiveStart =
    firstEnterAt !== null && firstEnterAt > shotStart + 0.35
      ? Math.min(shotEnd - 1.5, firstEnterAt)
      : shotStart;
  const activeSpan = Math.max(2.6, shotEnd - effectiveStart);

  // Resolver el nodo narrativo compañero (ej. `c2-b6-visual` -> `c2-b6-subtitulo`) para `triggerWord`
  const companionSubId = node.id.endsWith('-visual')
    ? `${node.id.slice(0, -'-visual'.length)}-subtitulo`
    : undefined;
  const companionSubNode = companionSubId ? sceneIndex.nodeById.get(companionSubId) : undefined;
  const minDropAt = effectiveStart + 0.45;
  const maxDropAt = Math.max(minDropAt + 0.4, shotEnd - 0.45);
  let lastDropAt = effectiveStart;

  const drops = stack.map((item, idx) => {
    let resolvedDropAt: number | null = null;

    // 1. Prioridad máxima: palabra exacta hablada en `WordBoundary` (`triggerWord`)
    if (item.triggerWord && item.triggerWord.trim()) {
      const exactWordTime = findWordTriggerTimeInScene(scene, companionSubId, item.triggerWord);
      if (exactWordTime !== null) {
        resolvedDropAt = clamp(exactWordTime, minDropAt, maxDropAt);
      } else {
        // Respaldo inteligente antes de sintetizar voz: estimar por posición en el texto narrado
        const textRatio = estimateTriggerWordRatioInText(companionSubNode?.text, item.triggerWord);
        if (textRatio !== null) {
          resolvedDropAt = clamp(
            effectiveStart + textRatio * Math.max(2.2, activeSpan - 0.5),
            minDropAt,
            maxDropAt
          );
        }
      }
    }

    // 2. Si no hubo `triggerWord`, respetar `delay` manual o reparto proporcional automático
    if (resolvedDropAt === null) {
      const autoDelay = ((idx + 1) / (stack.length + 1)) * Math.max(2.2, activeSpan - 0.5);
      const delay =
        typeof item.delay === 'number' && Number.isFinite(item.delay)
          ? clamp(item.delay, 0.9, Math.max(1.2, activeSpan - 0.55))
          : autoDelay;
      resolvedDropAt = effectiveStart + delay;
    }

    // Evitar colisiones simultáneas si dos triggerWords aparecen muy pegados
    if (idx > 0 && resolvedDropAt < lastDropAt + 0.65) {
      resolvedDropAt = Math.min(maxDropAt, lastDropAt + 0.65);
    }
    const dropAt = Number(resolvedDropAt.toFixed(2));
    lastDropAt = dropAt;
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
      const kbParams = resolveKenBurnsParams(
        `${node.id}-stack-${drop.index}`,
        node.kenBurns,
        scene.motionChoreography?.photoKenBurns !== false
      );
      const nextDrop = scheduled[drop.index + 1];
      const kbSpan = nextDrop ? Math.max(2.2, nextDrop.dropAt - drop.dropAt) : 3.8;
      const kbProgress = clamp((timeSeconds - drop.dropAt) / kbSpan, 0, 1);

      ctx.save();
      ctx.beginPath();
      ctx.rect(photoX, photoY, photoW, photoH);
      ctx.clip();
      drawImageCoverWithKenBurns(
        ctx,
        source,
        photoX,
        photoY,
        photoW,
        photoH,
        kbProgress,
        kbParams
      );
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
