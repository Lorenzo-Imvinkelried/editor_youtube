/**
 * Responsabilidad Única: Ajustar automáticamente cada toma de `cameraTrack` (y resguardar
 * cada fotograma en vivo) para garantizar que todos los textos, fotos y tarjetas de la escena
 * queden siempre bien centrados y 100% dentro de los márgenes seguros del video (16:9 o 9:16).
 */

import {
  DslCameraKeyframe,
  DslCanvasNode,
  DslFixedSubtitlesConfig,
  DslTimelineAction,
  YouTubeAspectPreset
} from '../dsl/dslTypes';
import { clamp, degToRad } from '../shared/math';
import {
  getFixedSubtitleBottomReserve,
  isCanvasNarrationCardHidden
} from './fixedSubtitleRenderer';
import { EvaluatedCanvasNode, evaluateNodesAtTime } from './nodeEvaluator';
import { computeNodeWorldBoundsInWindow, getNodeLocalExtents } from './nodeBounds';

export interface FramingContext {
  aspectRatio: YouTubeAspectPreset;
  isLightPaper: boolean;
  duration: number;
  /** Cuando es true (por defecto), acerca la cámara hasta llenar la pantalla sin pasarse del borde */
  autoFillFrame?: boolean;
  /** Cuando los subtítulos fijos están activos, reserva la franja inferior y excluye tarjetas editorial-paper ocultas */
  fixedSubtitles?: DslFixedSubtitlesConfig;
}

const SAFE_MARGIN_X = 24;
const SAFE_MARGIN_TOP = 20;
const SAFE_MARGIN_BOTTOM = 26;
const MAX_SMART_FILL_ZOOM = 2.45;

const CLUSTER_RADIUS_X = 980;
const CLUSTER_RADIUS_Y = 660;

const TRANSIENT_ENTRANCE_ACTIONS = new Set([
  'popIn',
  'bounceIn',
  'zoomIn',
  'fadeIn',
  'paperDrop',
  'slideInLeft',
  'slideInRight',
  'slideInUp',
  'slideInDown',
  'flipIn3D',
  'unfoldWidth',
  'blurFadeIn',
  'spiralIn'
]);

export function getLogicalViewportSize(aspectRatio: YouTubeAspectPreset): {
  width: number;
  height: number;
} {
  return aspectRatio === '9:16'
    ? { width: 900, height: 1600 }
    : { width: 1600, height: 900 };
}

/**
 * Re-encuadra de forma determinista todas las tomas de `cameraTrack` calculando el centro
 * óptico exacto del grupo de nodos activos y limitando el `zoom` para que ningún borde se corte.
 */
export function autoFrameCameraKeyframes(
  rawTrack: DslCameraKeyframe[],
  resolvedNodes: DslCanvasNode[],
  timeline: DslTimelineAction[],
  context: FramingContext
): DslCameraKeyframe[] {
  if (resolvedNodes.length === 0) return rawTrack;

  const nodeMap = new Map(resolvedNodes.map((n) => [n.id, n]));
  const actionsByNode = new Map<string, DslTimelineAction[]>();
  for (const act of timeline) {
    const list = actionsByNode.get(act.targetId) ?? [];
    list.push(act);
    actionsByNode.set(act.targetId, list);
  }

  const baseTrack: DslCameraKeyframe[] =
    rawTrack.length > 0
      ? [...rawTrack].sort((a, b) => a.at - b.at)
      : [
          {
            at: 0,
            duration: 0.8,
            action: 'moveTo',
            x: resolvedNodes[0].x,
            y: resolvedNodes[0].y,
            zoom: 1,
            rotation: 0,
            easing: 'easeOutCubic'
          }
        ];

  const { width: logicalW, height: logicalH } = getLogicalViewportSize(context.aspectRatio);
  const subtitleReserveBottom = getFixedSubtitleBottomReserve(
    context.aspectRatio,
    context.fixedSubtitles
  );
  const effectiveMarginBottom = SAFE_MARGIN_BOTTOM + subtitleReserveBottom;
  const safeW = Math.max(200, logicalW - SAFE_MARGIN_X * 2);
  const safeH = Math.max(200, logicalH - SAFE_MARGIN_TOP - effectiveMarginBottom);
  // Desplaza el centro óptico hacia arriba para dejar 100% despejada la franja fija de subtítulos
  const opticalBiasY = (effectiveMarginBottom - SAFE_MARGIN_TOP) * 0.5;

  let prevX = 0;
  let prevY = 0;
  let prevZoom = 1;

  return baseTrack.map((kf, idx) => {
    const nextKfAt = idx + 1 < baseTrack.length ? baseTrack[idx + 1].at : context.duration;
    const windowStart = kf.at;
    const windowEnd = Math.max(windowStart + Math.max(0.2, kf.duration), nextKfAt - 0.05);
    // Evaluar visibilidad cuando las animaciones de entrada ya se asentaron en la toma
    const sampleTime = Math.min(
      windowEnd,
      Math.max(windowStart + Math.min(1.1, kf.duration + 0.35), (windowStart + windowEnd) * 0.5)
    );

    let anchorX = prevX;
    let anchorY = prevY;
    if (kf.action === 'focusOn' && kf.targetId) {
      const tNode = nodeMap.get(kf.targetId);
      if (tNode) {
        anchorX = typeof kf.x === 'number' ? kf.x : tNode.x;
        anchorY = typeof kf.y === 'number' ? kf.y : tNode.y;
      }
    } else {
      if (typeof kf.x === 'number') anchorX = kf.x;
      if (typeof kf.y === 'number') anchorY = kf.y;
    }

    const requestedZoom = typeof kf.zoom === 'number' ? kf.zoom : prevZoom;
    const isOverviewShot = requestedZoom < 0.45 && kf.action !== 'focusOn';

    // Detectar qué nodos están visibles durante esta toma
    const sampledAtMid = evaluateNodesAtTime(resolvedNodes, timeline, sampleTime);
    const sampledAtEnd = evaluateNodesAtTime(resolvedNodes, timeline, windowEnd);
    const visibleIds = new Set<string>();
    for (const s of [...sampledAtMid, ...sampledAtEnd]) {
      if (s.opacity > 0.08 && s.scale > 0.08) {
        visibleIds.add(s.node.id);
      }
    }

    // Filtrar los nodos visibles que pertenecen espacialmente a esta escena (excluyendo párrafos ocultos por subtítulos fijos)
    let clusterNodes = resolvedNodes.filter((n) => {
      if (!visibleIds.has(n.id)) return false;
      if (isCanvasNarrationCardHidden(n, context.fixedSubtitles)) return false;
      if (isOverviewShot) return true;
      return (
        Math.abs(n.x - anchorX) <= CLUSTER_RADIUS_X &&
        Math.abs(n.y - anchorY) <= CLUSTER_RADIUS_Y
      );
    });

    // Si es focusOn y el nodo objetivo existe, garantizar que siempre esté incluido
    if (kf.action === 'focusOn' && kf.targetId) {
      const target = nodeMap.get(kf.targetId);
      if (target && !clusterNodes.some((n) => n.id === target.id)) {
        clusterNodes = [target, ...clusterNodes];
      }
    }

    if (clusterNodes.length === 0) {
      prevX = anchorX;
      prevY = anchorY;
      prevZoom = requestedZoom;
      return kf;
    }

    const nodeBoundsList = clusterNodes.map((node) => ({
      node,
      bounds: computeNodeWorldBoundsInWindow(
        node,
        actionsByNode.get(node.id) ?? [],
        windowStart,
        windowEnd,
        context.isLightPaper
      )
    }));

    let roughMinX = Infinity;
    let roughMaxX = -Infinity;
    let roughMinY = Infinity;
    let roughMaxY = -Infinity;
    for (const { bounds: b } of nodeBoundsList) {
      if (b.minX < roughMinX) roughMinX = b.minX;
      if (b.maxX > roughMaxX) roughMaxX = b.maxX;
      if (b.minY < roughMinY) roughMinY = b.minY;
      if (b.maxY > roughMaxY) roughMaxY = b.maxY;
    }

    // Proyección exacta de esquinas en espacio de cámara (paralaje propio de cada nodo + rotación real)
    let centerX = (roughMinX + roughMaxX) * 0.5;
    let centerY = (roughMinY + roughMaxY) * 0.5;
    const camRotRad = degToRad(-(kf.rotation ?? 0));
    const cos = Math.cos(camRotRad);
    const sin = Math.sin(camRotRad);
    const invCos = Math.cos(-camRotRad);
    const invSin = Math.sin(-camRotRad);

    let minCamX = Infinity;
    let maxCamX = -Infinity;
    let minCamY = Infinity;
    let maxCamY = -Infinity;

    // Dos iteraciones convergen el centro óptico exacto considerando el desplazamiento de paralaje por nodo
    for (let iter = 0; iter < 2; iter++) {
      minCamX = Infinity;
      maxCamX = -Infinity;
      minCamY = Infinity;
      maxCamY = -Infinity;

      for (const { node, bounds: b } of nodeBoundsList) {
        const parallax = node.z * 0.1;
        const shiftX = (node.x - centerX) * parallax;
        const shiftY = (node.y - centerY) * parallax;

        const corners: Array<[number, number]> = [
          [b.minX + shiftX - centerX, b.minY + shiftY - centerY],
          [b.maxX + shiftX - centerX, b.minY + shiftY - centerY],
          [b.maxX + shiftX - centerX, b.maxY + shiftY - centerY],
          [b.minX + shiftX - centerX, b.maxY + shiftY - centerY]
        ];

        for (const [wx, wy] of corners) {
          const rx = wx * cos - wy * sin;
          const ry = wx * sin + wy * cos;
          if (rx < minCamX) minCamX = rx;
          if (rx > maxCamX) maxCamX = rx;
          if (ry < minCamY) minCamY = ry;
          if (ry > maxCamY) maxCamY = ry;
        }
      }

      const midCamX = (minCamX + maxCamX) * 0.5;
      const midCamY = (minCamY + maxCamY) * 0.5;
      centerX += midCamX * invCos - midCamY * invSin;
      centerY += midCamX * invSin + midCamY * invCos;
    }

    const exactSpanW = Math.max(80, maxCamX - minCamX);
    const exactSpanH = Math.max(80, maxCamY - minCamY);

    // Zoom máximo seguro que llena la pantalla de YouTube hasta el margen mínimo sin pasarse jamás
    const maxSafeZoom = Math.min(safeW / exactSpanW, safeH / exactSpanH);
    const shouldAutoFill = context.autoFillFrame !== false && !isOverviewShot;
    const targetZoom = shouldAutoFill
      ? Math.min(maxSafeZoom, MAX_SMART_FILL_ZOOM)
      : Math.min(requestedZoom, maxSafeZoom);
    const fittedZoom = clamp(targetZoom, 0.005, 2.5);

    // Pequeño ajuste vertical en espacio de cámara para centrar entre margen superior e inferior
    const biasCamY = opticalBiasY / fittedZoom;
    centerX += -biasCamY * invSin;
    centerY += biasCamY * invCos;

    prevX = centerX;
    prevY = centerY;
    prevZoom = fittedZoom;

    return {
      ...kf,
      action: 'moveTo',
      x: centerX,
      y: centerY,
      zoom: fittedZoom
    };
  });
}

/**
 * Resguardo por fotograma en tiempo real: cuando la cámara no está en pleno viaje entre dos escenas
 * lejanas, verifica que ningún nodo asentado de la toma actual sobresalga del cuadro del video.
 */
export function guardFrameBounds(
  camX: number,
  camY: number,
  camZoom: number,
  camRotationDeg: number,
  evaluatedNodes: EvaluatedCanvasNode[],
  aspectRatio: YouTubeAspectPreset,
  isLightPaper: boolean,
  isCameraTransitioning: boolean,
  fixedSubtitles?: DslFixedSubtitlesConfig
): { x: number; y: number; zoom: number } {
  if (isCameraTransitioning || evaluatedNodes.length === 0) {
    return { x: camX, y: camY, zoom: camZoom };
  }

  const { width: logicalW, height: logicalH } = getLogicalViewportSize(aspectRatio);
  const padX = 16;
  const padTop = 14;
  const padBottom = 18 + getFixedSubtitleBottomReserve(aspectRatio, fixedSubtitles);
  const safeW = logicalW - padX * 2;
  const safeH = Math.max(200, logicalH - padTop - padBottom);

  // Evaluar todos los nodos visibles del bloque local. Si CUALQUIER nodo del bloque está
  // todavía ejecutando una animación de entrada transitoria (slideIn, blurFadeIn, popIn, etc.),
  // NO sobrescribir el encuadre estable precalculado por autoFrameCameraKeyframes: esto elimina
  // por completo los saltos/teletransportes de 1–5 cuadros al aterrizar en un nodo.
  const localCluster = evaluatedNodes.filter((item) => {
    if (isCanvasNarrationCardHidden(item.node, fixedSubtitles)) return false;
    if (camZoom < 0.35) return item.opacity > 0.05;
    return (
      Math.abs(item.node.x - camX) <= CLUSTER_RADIUS_X &&
      Math.abs(item.node.y - camY) <= CLUSTER_RADIUS_Y
    );
  });

  if (
    localCluster.some(
      (item) =>
        (item.placeholderFrameOpacity ?? 0) > 0.01 ||
        item.activeActions.some((act) => TRANSIENT_ENTRANCE_ACTIONS.has(act))
    )
  ) {
    return { x: camX, y: camY, zoom: camZoom };
  }

  const localSettled = localCluster.filter(
    (item) => item.opacity >= 0.85 && item.scale >= 0.5
  );

  if (localSettled.length === 0) {
    return { x: camX, y: camY, zoom: camZoom };
  }

  const rotRad = degToRad(-camRotationDeg);
  const cos = Math.cos(rotRad);
  const sin = Math.sin(rotRad);

  let minRelX = Infinity;
  let maxRelX = -Infinity;
  let minRelY = Infinity;
  let maxRelY = -Infinity;

  for (const item of localSettled) {
    const ext = getNodeLocalExtents(item.node, isLightPaper);
    const sx = item.scale * (item.scaleX ?? 1);
    const sy = item.scale * (item.scaleY ?? 1);
    const parallaxFactor = item.node.z * 0.1;
    const worldRenderX = item.x + (camX - item.x) * -parallaxFactor;
    const worldRenderY = item.y + (camY - item.y) * -parallaxFactor;

    const nodeRot = degToRad(item.rotation);
    const nCos = Math.cos(nodeRot);
    const nSin = Math.sin(nodeRot);

    const corners: Array<[number, number]> = [
      [ext.left * sx, ext.top * sy],
      [ext.right * sx, ext.top * sy],
      [ext.right * sx, ext.bottom * sy],
      [ext.left * sx, ext.bottom * sy]
    ];

    for (const [ lx, ly ] of corners) {
      const wx = worldRenderX + lx * nCos - ly * nSin - camX;
      const wy = worldRenderY + lx * nSin + ly * nCos - camY;
      // Rotar al espacio alineado de la cámara
      const cx = wx * cos - wy * sin;
      const cy = wx * sin + wy * cos;
      if (cx < minRelX) minRelX = cx;
      if (cx > maxRelX) maxRelX = cx;
      if (cy < minRelY) minRelY = cy;
      if (cy > maxRelY) maxRelY = cy;
    }
  }

  const tolWorld = 3 / Math.max(0.05, camZoom);
  const halfSafeW = safeW / (2 * camZoom) + tolWorld;
  const halfSafeTop = (logicalH * 0.5 - padTop) / camZoom + tolWorld;
  const halfSafeBottom = (logicalH * 0.5 - padBottom) / camZoom + tolWorld;

  const fitsHorizontally = minRelX >= -halfSafeW && maxRelX <= halfSafeW;
  const fitsVertically = minRelY >= -halfSafeTop && maxRelY <= halfSafeBottom;

  if (fitsHorizontally && fitsVertically) {
    return { x: camX, y: camY, zoom: camZoom };
  }

  // Si algún elemento recién editado o con rebote excede el margen seguro, recentrar y ajustar zoom suavemente
  const spanW = Math.max(100, maxRelX - minRelX);
  const spanH = Math.max(100, maxRelY - minRelY);
  const neededZoom = Math.min(camZoom, safeW / spanW, safeH / spanH);

  const offsetCamSpaceX = (minRelX + maxRelX) * 0.5;
  const offsetCamSpaceY = (minRelY + maxRelY) * 0.5 + (padBottom - padTop) / (2 * neededZoom);

  // Des-rotar corrección al espacio del mundo
  const invCos = Math.cos(-rotRad);
  const invSin = Math.sin(-rotRad);
  const deltaWorldX = offsetCamSpaceX * invCos - offsetCamSpaceY * invSin;
  const deltaWorldY = offsetCamSpaceX * invSin + offsetCamSpaceY * invCos;

  return {
    x: camX + deltaWorldX,
    y: camY + deltaWorldY,
    zoom: clamp(neededZoom, 0.005, 2.5)
  };
}
