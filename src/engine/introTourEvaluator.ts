/**
 * Responsabilidad Única: Calcular la secuencia cinematográfica "Intro Flythrough"
 * (Visual Roadmap) sobre el Canvas Infinito 2.5D:
 * 1) Encuadra automáticamente el bounding box de TODOS los nodos del proyecto (toma Overview).
 * 2) Recorre suavemente hitos muestreados en curva Catmull-Rom (en orden inverso, directo o picada)
 *    sin marear y sincronizado con la duración configurada o la toma de aterrizaje.
 * 3) Aterriza con física spring suave directo en el encuadre exacto de la toma destino.
 */

import {
  DslCameraKeyframe,
  DslCanvasNode,
  DslFixedSubtitlesConfig,
  DslIntroTourConfig,
  YouTubeAspectPreset
} from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import { getLogicalViewportSize } from './cameraAutoFramer';
import { evaluateEasing } from './easings';
import {
  getFixedSubtitleBottomReserve,
  isCanvasNarrationCardHidden
} from './fixedSubtitleRenderer';
import { getNodeLocalExtents } from './nodeBounds';
import { EvaluatedCanvasNode } from './nodeEvaluator';

export interface IntroTourCameraResult {
  active: boolean;
  x: number;
  y: number;
  zoom: number;
  rotation: number;
  /** Progreso global 0..1 del vuelo introductorio */
  progress: number;
  /** Opacidad sugerida (0..1) para previsualizar el mapa de nodos durante el vuelo */
  mapRevealOpacity: number;
  /** Velocidad normalizada (0..1) para motion blur direccional suave */
  motionSpeed: number;
  /** Ángulo de desplazamiento en radianes */
  motionAngleRad: number;
  /** Índice y centro de la toma destino donde aterrizará la cámara */
  landingShotIndex: number;
  landingX: number;
  landingY: number;
}

interface TourPoint {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
}

/**
 * Calcula el bounding box exacto de TODOS los nodos del mapa para encuadrar la toma Overview.
 */
export function computeFullMapOverview(
  nodes: DslCanvasNode[],
  aspectRatio: YouTubeAspectPreset,
  isLightPaper: boolean,
  fixedSubtitles?: DslFixedSubtitlesConfig
): TourPoint {
  const visibleNodes = nodes.filter((n) => !isCanvasNarrationCardHidden(n, fixedSubtitles));
  const pool = visibleNodes.length > 0 ? visibleNodes : nodes;
  if (pool.length === 0) {
    return { x: 0, y: 0, zoom: 0.4, rotation: 0 };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (const node of pool) {
    const ext = getNodeLocalExtents(node, isLightPaper);
    minX = Math.min(minX, node.x + ext.left);
    maxX = Math.max(maxX, node.x + ext.right);
    minY = Math.min(minY, node.y + ext.top);
    maxY = Math.max(maxY, node.y + ext.bottom);
  }

  const centerX = (minX + maxX) * 0.5;
  let centerY = (minY + maxY) * 0.5;
  const spanW = Math.max(400, maxX - minX);
  const spanH = Math.max(300, maxY - minY);

  const { width: logicalW, height: logicalH } = getLogicalViewportSize(aspectRatio);
  const subReserve = getFixedSubtitleBottomReserve(aspectRatio, fixedSubtitles);
  const safeW = logicalW * 0.88;
  const safeH = Math.max(240, (logicalH - subReserve) * 0.86);
  const zoom = clamp(Math.min(safeW / spanW, safeH / spanH), 0.02, 0.95);

  if (subReserve > 0) {
    centerY += (subReserve * 0.5) / zoom;
  }

  return { x: centerX, y: centerY, zoom, rotation: 0 };
}

/**
 * Evalúa si el Intro Flythrough está activo en `timeSeconds` y devuelve el estado de cámara.
 * Retorna `null` cuando el vuelo está desactivado o ya terminó.
 */
export function evaluateIntroTourCamera(
  config: DslIntroTourConfig | undefined,
  framedTrack: DslCameraKeyframe[],
  nodes: DslCanvasNode[],
  timeSeconds: number,
  aspectRatio: YouTubeAspectPreset,
  isLightPaper: boolean,
  fixedSubtitles?: DslFixedSubtitlesConfig
): IntroTourCameraResult | null {
  if (!config?.enabled || framedTrack.length === 0 || nodes.length === 0) {
    return null;
  }

  const landingIdx = clamp(
    Math.floor(config.landOnShotIndex ?? 0),
    0,
    framedTrack.length - 1
  );
  const landingKf = framedTrack[landingIdx];
  const startAt = Math.max(0, config.startAt ?? 0);

  let endAt: number;
  if (config.syncToLandingShot && landingIdx > 0 && landingKf.at > startAt + 0.8) {
    endAt = landingKf.at;
  } else {
    const dur = Math.max(2.0, config.duration ?? 7.2);
    endAt = startAt + dur;
  }

  if (timeSeconds < startAt || timeSeconds >= endAt) {
    return null;
  }

  const totalDur = Math.max(0.5, endAt - startAt);
  const u = clamp((timeSeconds - startAt) / totalDur, 0, 1);

  const overview = computeFullMapOverview(nodes, aspectRatio, isLightPaper, fixedSubtitles);
  const landingPoint: TourPoint = {
    x: typeof landingKf.x === 'number' ? landingKf.x : overview.x,
    y: typeof landingKf.y === 'number' ? landingKf.y : overview.y,
    zoom: typeof landingKf.zoom === 'number' ? landingKf.zoom : 1,
    rotation: typeof landingKf.rotation === 'number' ? landingKf.rotation : 0
  };

  const direction = config.direction ?? 'overview-dive';
  const maxBlur = clamp(
    config.motionBlurStrength ?? (direction === 'overview-dive' ? 0 : 0.45),
    0,
    1
  );

  const sampleAt = (progress: number): TourPoint => {
    const p = clamp(progress, 0, 1);

    if (direction === 'overview-dive' || framedTrack.length <= 2) {
      // Una sola curva C2 continua (smootherstep de Perlin: aceleración y tirón = 0 en inicio y final).
      // Arranca acercándose suavemente desde t=0 mientras ya habla la voz, sin escalones ni cambios bruscos.
      const zoomT = smootherstep(p);
      // XY adelanta con suavidad al zoom para llegar centrado al Nodo 1 sin deslizar de costado al final
      const xyT = smootherstep(Math.pow(p, 0.72));
      return {
        x: lerp(overview.x, landingPoint.x, xyT),
        y: lerp(overview.y, landingPoint.y, xyT),
        zoom: lerpExp(overview.zoom * 0.98, landingPoint.zoom, zoomT),
        rotation: lerp(-0.35, landingPoint.rotation, zoomT)
      };
    }

    // Construir hitos suaves (3 a 8 paradas espaciadas por capítulos para evitar zig-zag mareante)
    const waypointCount = clamp(Math.round(config.waypoints ?? 6), 3, 8);
    const flyZoom = clamp(
      Math.max(overview.zoom * 2.2, Math.min(0.42, landingPoint.zoom * 0.34)),
      overview.zoom * 1.35,
      0.55
    );
    const waypoints = sampleTourWaypoints(framedTrack, direction, waypointCount, landingIdx, flyZoom);

    // Fase 1 (0..0.24): Toma Overview del mapa completo con respiración sutil
    if (p < 0.24) {
      const t1 = evaluateEasing('easeInOutCubic', p / 0.24);
      return {
        x: lerp(overview.x, waypoints[0].x, t1 * 0.22),
        y: lerp(overview.y, waypoints[0].y, t1 * 0.22),
        zoom: lerpExp(overview.zoom * 0.96, overview.zoom * 1.18, t1),
        rotation: lerp(-0.9, 0.5, t1)
      };
    }

    // Fase 2 (0.24..0.78): Vuelo fluido Catmull-Rom sobre los hitos del mapa
    if (p < 0.78) {
      const t2 = evaluateEasing('smoothCinematic', (p - 0.24) / 0.54);
      const startPt: TourPoint = {
        x: lerp(overview.x, waypoints[0].x, 0.22),
        y: lerp(overview.y, waypoints[0].y, 0.22),
        zoom: overview.zoom * 1.18,
        rotation: 0.5
      };
      const pathPts = [startPt, ...waypoints];
      return evaluateCatmullRomChain(pathPts, t2);
    }

    // Fase 3 (0.78..1.0): Aterrizaje sedoso spring directo al encuadre exacto de la toma destino
    const lastFly = waypoints[waypoints.length - 1];
    const t3 = evaluateEasing('springSmooth', (p - 0.78) / 0.22, 1.03);
    return {
      x: lerp(lastFly.x, landingPoint.x, t3),
      y: lerp(lastFly.y, landingPoint.y, t3),
      zoom: lerpExp(lastFly.zoom, landingPoint.zoom, t3),
      rotation: lerp(lastFly.rotation, landingPoint.rotation, t3)
    };
  };

  const curr = sampleAt(u);
  const dt = 0.008;
  const prev = sampleAt(Math.max(0, u - dt));
  const dx = curr.x - prev.x;
  const dy = curr.y - prev.y;
  const screenDist = Math.hypot(dx, dy) * curr.zoom;
  const normalizedVel = clamp((screenDist / (dt * totalDur * 1400)) * maxBlur, 0, 1);

  // Revelado del mapa: todas las fotos visibles con nitidez desde t=0 y se desvanecen suave en el último tercio
  let mapRevealOpacity = 0.96;
  if (u > 0.62) {
    mapRevealOpacity = lerp(0.96, 0, smootherstep(clamp((u - 0.62) / 0.32, 0, 1)));
  }

  return {
    active: true,
    x: curr.x,
    y: curr.y,
    zoom: curr.zoom,
    rotation: curr.rotation,
    progress: u,
    mapRevealOpacity,
    motionSpeed: normalizedVel,
    motionAngleRad: Math.atan2(dy, dx),
    landingShotIndex: landingIdx,
    landingX: landingPoint.x,
    landingY: landingPoint.y
  };
}

/**
 * Ilumina suavemente los nodos futuros del mapa durante el Intro Flythrough para que
 * el espectador vea el Visual Roadmap completo, y los oculta de nuevo al aterrizar en la toma destino.
 */
export function applyIntroTourNodePreview(
  evaluatedNodes: EvaluatedCanvasNode[],
  tourActive: boolean | undefined,
  mapRevealOpacity: number | undefined,
  landingX?: number,
  landingY?: number
): EvaluatedCanvasNode[] {
  if (!tourActive || !mapRevealOpacity || mapRevealOpacity <= 0.02) {
    return evaluatedNodes;
  }

  const lX = landingX ?? 0;
  const lY = landingY ?? 0;

  return evaluatedNodes.map((item) => {
    const isLandingCluster =
      Math.abs(item.node.x - lX) <= 980 && Math.abs(item.node.y - lY) <= 660;

    if (isLandingCluster) {
      return {
        ...item,
        opacity: Math.max(item.opacity, Math.min(1, mapRevealOpacity + 0.15)),
        scale: item.scale < 0.05 ? 1 : item.scale,
        textRevealProgress: Math.max(item.textRevealProgress, 1)
      };
    }

    if (item.opacity >= mapRevealOpacity && item.scale >= 0.9) {
      return item;
    }

    return {
      ...item,
      opacity: Math.max(item.opacity, mapRevealOpacity),
      scale: item.scale < 0.05 ? 1 : item.scale,
      textRevealProgress: Math.max(item.textRevealProgress, 1)
    };
  });
}

function sampleTourWaypoints(
  framedTrack: DslCameraKeyframe[],
  direction: 'reverse' | 'forward',
  count: number,
  landingIdx: number,
  flyZoom: number
): TourPoint[] {
  const total = framedTrack.length;
  const rawIndices: number[] = [];
  for (let i = 0; i < count; i++) {
    const frac = count === 1 ? 0 : i / (count - 1);
    const idx = Math.round(frac * (total - 1));
    if (rawIndices[rawIndices.length - 1] !== idx) {
      rawIndices.push(idx);
    }
  }

  const ordered = direction === 'reverse' ? [...rawIndices].reverse() : rawIndices;
  // Evitar duplicar el punto final si ya coincide exactamente con el destino
  if (ordered.length > 1 && ordered[ordered.length - 1] === landingIdx) {
    ordered.pop();
  }

  return ordered.map((idx, i) => {
    const kf = framedTrack[idx];
    return {
      x: typeof kf.x === 'number' ? kf.x : 0,
      y: typeof kf.y === 'number' ? kf.y : 0,
      zoom: flyZoom * (i % 2 === 0 ? 0.94 : 1.08),
      rotation: i % 2 === 0 ? -1.4 : 1.4
    };
  });
}

function evaluateCatmullRomChain(points: TourPoint[], t: number): TourPoint {
  if (points.length === 1) return points[0];
  const segCount = points.length - 1;
  const scaled = clamp(t, 0, 1) * segCount;
  const segIdx = Math.min(segCount - 1, Math.floor(scaled));
  const localT = scaled - segIdx;

  const p0 = points[Math.max(0, segIdx - 1)];
  const p1 = points[segIdx];
  const p2 = points[Math.min(points.length - 1, segIdx + 1)];
  const p3 = points[Math.min(points.length - 1, segIdx + 2)];

  return {
    x: catmullRom(p0.x, p1.x, p2.x, p3.x, localT),
    y: catmullRom(p0.y, p1.y, p2.y, p3.y, localT),
    zoom: Math.max(0.02, catmullRom(p0.zoom, p1.zoom, p2.zoom, p3.zoom, localT)),
    rotation: catmullRom(p0.rotation, p1.rotation, p2.rotation, p3.rotation, localT)
  };
}

function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/** Polinomio smootherstep de Ken Perlin (C2 continuo: velocidad y aceleración = 0 en ambos extremos) */
function smootherstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** Interpolación geométrica de zoom para que el acercamiento perciba velocidad visual constante */
function lerpExp(z0: number, z1: number, t: number): number {
  const safe0 = Math.max(0.005, z0);
  const safe1 = Math.max(0.005, z1);
  return safe0 * Math.pow(safe1 / safe0, clamp(t, 0, 1));
}
