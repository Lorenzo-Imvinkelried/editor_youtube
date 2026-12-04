/**
 * Responsabilidad Única: Calcular el estado exacto de la Cámara Virtual 2.5D
 * (posición x, y, nivel de zoom y ángulo de rotación) en cualquier segundo `t`,
 * integrando Intro Flythrough (Visual Roadmap), encuadre seguro automático (`cameraAutoFramer`),
 * zoom-out de contexto (Macro vs Micro), perfiles de velocidad (`smooth` vs `whip-pan`)
 * y telemetría para línea guía animada y motion blur sutil.
 */

import {
  DslCameraKeyframe,
  DslCanvasNode,
  DslFixedSubtitlesConfig,
  DslIntroTourConfig,
  DslMotionChoreography,
  DslTimelineAction,
  EasingName,
  YouTubeAspectPreset
} from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import {
  autoFrameCameraKeyframes,
  FramingContext,
  guardFrameBounds
} from './cameraAutoFramer';
import { evaluateEasing } from './easings';
import { evaluateIntroTourCamera, getIntroTourWindow } from './introTourEvaluator';
import { EvaluatedCanvasNode } from './nodeEvaluator';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
  rotation: number;
  activeTargetId?: string;
  /** Velocidad normalizada (0..1) durante vuelos rápidos o whip-pans para estela anti-mareo */
  motionSpeed?: number;
  /** Dirección de desplazamiento en radianes */
  motionAngleRad?: number;
  /** Índice de toma activa y progreso (0..1) del viaje actual para animar la línea guía */
  activeShotIndex?: number;
  travelProgress?: number;
  /** Estado del Intro Flythrough / Visual Roadmap */
  introTourActive?: boolean;
  introTourMapReveal?: number;
  introTourLandingX?: number;
  introTourLandingY?: number;
  /** Pista ya auto-encuadrada (reutilizada en O(1) por guidePathRenderer sin recalcular por frame) */
  framedTrack?: DslCameraKeyframe[];
}

export interface CameraEvaluationOptions {
  timeline?: DslTimelineAction[];
  evaluatedNodes?: EvaluatedCanvasNode[];
  aspectRatio?: YouTubeAspectPreset;
  isLightPaper?: boolean;
  duration?: number;
  autoFillFrame?: boolean;
  introTour?: DslIntroTourConfig;
  motionChoreography?: DslMotionChoreography;
  fixedSubtitles?: DslFixedSubtitlesConfig;
}

interface CachedNodeLookup {
  length: number;
  firstRef: DslCanvasNode | undefined;
  lastRef: DslCanvasNode | undefined;
  map: Map<string, DslCanvasNode>;
}

const nodeLookupCache = new WeakMap<DslCanvasNode[], CachedNodeLookup>();

function getNodeLookupMap(nodes: DslCanvasNode[]): Map<string, DslCanvasNode> {
  const len = nodes.length;
  const firstRef = len > 0 ? nodes[0] : undefined;
  const lastRef = len > 0 ? nodes[len - 1] : undefined;
  const cached = nodeLookupCache.get(nodes);
  if (
    cached &&
    cached.length === len &&
    cached.firstRef === firstRef &&
    cached.lastRef === lastRef
  ) {
    return cached.map;
  }

  const map = new Map<string, DslCanvasNode>();
  for (let i = 0; i < len; i++) {
    map.set(nodes[i].id, nodes[i]);
  }
  nodeLookupCache.set(nodes, { length: len, firstRef, lastRef, map });
  return map;
}

let lastTrackRef: DslCameraKeyframe[] | null = null;
let lastNodesRef: DslCanvasNode[] | null = null;
let lastTimelineRef: DslTimelineAction[] | null = null;
let lastAspect: YouTubeAspectPreset | null = null;
let lastLight: boolean | null = null;
let lastAutoFill: boolean | null = null;
let lastSubtleTilt: boolean | null = null;
let lastFixedSubKey: string | null = null;
let cachedFramedTrack: DslCameraKeyframe[] = [];

/**
 * Devuelve la pista de cámara auto-encuadrada y cacheada (también usada por `guidePathRenderer`).
 */
export function getAutoFramedCameraTrack(
  cameraTrack: DslCameraKeyframe[],
  nodes: DslCanvasNode[],
  timeline: DslTimelineAction[],
  ctx: FramingContext,
  subtleTilt = false
): DslCameraKeyframe[] {
  const autoFill = ctx.autoFillFrame !== false;
  const fixedSubKey = `${Boolean(ctx.fixedSubtitles?.enabled)}|${ctx.fixedSubtitles?.hideCanvasNarrationCards !== false}`;
  if (
    cameraTrack === lastTrackRef &&
    nodes === lastNodesRef &&
    timeline === lastTimelineRef &&
    ctx.aspectRatio === lastAspect &&
    ctx.isLightPaper === lastLight &&
    autoFill === lastAutoFill &&
    subtleTilt === lastSubtleTilt &&
    fixedSubKey === lastFixedSubKey
  ) {
    return cachedFramedTrack;
  }

  const preparedTrack = subtleTilt
    ? applySubtleOrganicTilt(cameraTrack)
    : cameraTrack;

  cachedFramedTrack = autoFrameCameraKeyframes(preparedTrack, nodes, timeline, ctx);
  lastTrackRef = cameraTrack;
  lastNodesRef = nodes;
  lastTimelineRef = timeline;
  lastAspect = ctx.aspectRatio;
  lastLight = ctx.isLightPaper;
  lastAutoFill = autoFill;
  lastSubtleTilt = subtleTilt;
  lastFixedSubKey = fixedSubKey;
  return cachedFramedTrack;
}

export function evaluateCameraAtTime(
  cameraTrack: DslCameraKeyframe[],
  nodes: DslCanvasNode[],
  timeSeconds: number,
  options?: CameraEvaluationOptions
): CameraState {
  const aspectRatio: YouTubeAspectPreset = options?.aspectRatio === '9:16' ? '9:16' : '16:9';
  const isLightPaper = options?.isLightPaper ?? true;
  const timeline = options?.timeline ?? [];
  const duration = options?.duration ?? 10;
  const choreo = options?.motionChoreography;

  const state: CameraState = {
    x: 0,
    y: 0,
    zoom: 1,
    rotation: 0,
    motionSpeed: 0,
    motionAngleRad: 0,
    activeShotIndex: 0,
    travelProgress: 1
  };

  if (nodes.length === 0 && cameraTrack.length === 0) {
    return state;
  }

  const framedTrack = getAutoFramedCameraTrack(
    cameraTrack,
    nodes,
    timeline,
    {
      aspectRatio,
      isLightPaper,
      duration,
      autoFillFrame: options?.autoFillFrame !== false,
      fixedSubtitles: options?.fixedSubtitles
    },
    Boolean(choreo?.subtleTilt)
  );

  if (!framedTrack.length) {
    return state;
  }

  // 1. Evaluar primero si la secuencia de Intro Flythrough (Visual Roadmap) está activa en `t`
  const tour = evaluateIntroTourCamera(
    options?.introTour,
    framedTrack,
    nodes,
    timeSeconds,
    aspectRatio,
    isLightPaper,
    options?.fixedSubtitles
  );
  if (tour) {
    return {
      x: tour.x,
      y: tour.y,
      zoom: tour.zoom,
      rotation: tour.rotation,
      motionSpeed: tour.motionSpeed,
      motionAngleRad: tour.motionAngleRad,
      activeShotIndex: tour.landingShotIndex,
      travelProgress: tour.progress,
      introTourActive: true,
      introTourMapReveal: tour.mapRevealOpacity,
      introTourLandingX: tour.landingX,
      introTourLandingY: tour.landingY,
      framedTrack
    };
  }

  state.framedTrack = framedTrack;

  const nodeMap = getNodeLookupMap(nodes);
  const tourWin = getIntroTourWindow(options?.introTour, framedTrack);
  const handedOffFromAerial = Boolean(
    tourWin &&
      tourWin.syncToLandingShot &&
      tourWin.landingShotIndex > 0 &&
      timeSeconds >= tourWin.endAt
  );
  const startIdx = handedOffFromAerial && tourWin ? tourWin.landingShotIndex : 0;
  const firstKf = framedTrack[startIdx];
  if (firstKf) {
    const firstPos = resolveKeyframeTargetPosition(firstKf, nodeMap, 0, 0);
    state.x = firstPos.x;
    state.y = firstPos.y;
    state.zoom = handedOffFromAerial ? (firstKf.zoom ?? 1) : (firstKf.zoom ?? 1) * 0.985;
    state.rotation = firstKf.rotation ?? 0;
    state.activeTargetId = firstKf.targetId ?? firstPos.activeTargetId;
    state.activeShotIndex = startIdx;
    state.travelProgress = 1;
  }

  let isCameraTransitioning = false;

  for (let i = startIdx; i < framedTrack.length; i++) {
    const keyframe = framedTrack[i];
    if (timeSeconds < keyframe.at) break;

    const prevX = state.x;
    const prevY = state.y;
    const prevZoom = state.zoom;
    const prevRot = state.rotation;

    const resolved = resolveKeyframeTargetPosition(keyframe, nodeMap, prevX, prevY);
    const targetZoom = typeof keyframe.zoom === 'number' ? keyframe.zoom : prevZoom;
    const targetRotation =
      typeof keyframe.rotation === 'number' ? keyframe.rotation : prevRot;

    const isZigzagChapter = keyframe.transitionStyle === 'chapter-zigzag';
    const dist = Math.hypot(resolved.x - prevX, resolved.y - prevY);
    const speedPreset = isZigzagChapter
      ? 'smooth'
      : resolveShotSpeedPreset(keyframe, i, dist, choreo);
    const effectiveEasing = isZigzagChapter
      ? 'smoothCinematic'
      : resolveShotEasing(keyframe, speedPreset);

    // En whip-pan acortamos la duración; en chapter-zigzag damos una pausa más larga y solemne
    const baseDur = Math.max(0.05, keyframe.duration);
    const kfDuration = isZigzagChapter
      ? Math.max(2.1, baseDur)
      : speedPreset === 'whip'
        ? Math.max(0.32, baseDur * 0.62)
        : baseDur;
    const rawProgress = clamp((timeSeconds - keyframe.at) / kfDuration, 0, 1);
    const eased = evaluateEasing(effectiveEasing, rawProgress);

    const isStackShot = i === startIdx || keyframe.transitionStyle === 'stack' || dist < 18;
    const hasZoomTransition = i > startIdx && Math.abs(targetZoom - prevZoom) > 0.08;
    const inTransit = i > startIdx && rawProgress > 0 && rawProgress < 1 && !isStackShot;
    const inZoomTransit = hasZoomTransition && rawProgress > 0 && rawProgress < 1;
    if (inTransit || inZoomTransit) {
      isCameraTransitioning = true;
    }

    let nextX = lerp(prevX, resolved.x, eased);
    let nextY = lerp(prevY, resolved.y, eased);
    if (inTransit && isZigzagChapter && dist > 110) {
      // Acompañamiento suave (26%) del zig-zag del lápiz para mantener la punta centrada sin marear
      const nx = -(resolved.y - prevY) / dist;
      const ny = (resolved.x - prevX) / dist;
      const sign = i % 2 === 0 ? 1 : -1;
      const swayAmp = clamp(dist * 0.155, 190, 520) * 0.26 * sign;
      const env = Math.pow(Math.sin(eased * Math.PI), 0.65);
      const sway = Math.sin(eased * Math.PI * 4) * env * swayAmp;
      nextX += nx * sway;
      nextY += ny * sway;
    }

    state.x = nextX;
    state.y = nextY;
    state.rotation = lerp(prevRot, targetRotation, eased);
    state.activeTargetId = keyframe.targetId ?? resolved.activeTargetId;
    state.activeShotIndex = i;
    state.travelProgress = i === startIdx || (isStackShot && !hasZoomTransition) ? 1 : eased;

    // Zoom de contexto (Macro vs Micro): al viajar entre escenas separadas, hace un zoom-out
    // parabólico sutil que muestra ambos nodos en contexto y vuelve exactamente a targetZoom al aterrizar.
    let nextZoom = lerp(prevZoom, targetZoom, eased);
    if (inTransit && shouldApplyMacroBridge(keyframe, i, dist, choreo)) {
      const dip = Math.sin(Math.PI * eased);
      const isStrongBridge =
        isZigzagChapter || keyframe.transitionStyle === 'macro-bridge' || dist > 1400;
      const bridgeFactor = isZigzagChapter ? 0.36 : isStrongBridge ? 0.42 : 0.24;
      nextZoom *= 1 - bridgeFactor * dip;
    }
    state.zoom = Math.max(0.02, nextZoom);

    // Telemetría de velocidad instantánea para estela direccional sutil (solo durante whip-pan o salto largo)
    if (inTransit) {
      const peakCurve = Math.sin(Math.PI * rawProgress);
      const velocityBoost = isZigzagChapter
        ? 0.14
        : speedPreset === 'whip'
          ? 1.0
          : dist > 1400
            ? 0.52
            : 0.22;
      state.motionSpeed = clamp(peakCurve * velocityBoost, 0, 1);
      state.motionAngleRad = Math.atan2(resolved.y - prevY, resolved.x - prevX);
    } else {
      state.motionSpeed = 0;
    }
  }

  // Resguardo en vivo por si el usuario edita o agrega nodos manualmente fuera de un keyframe
  if (options?.evaluatedNodes) {
    const guarded = guardFrameBounds(
      state.x,
      state.y,
      state.zoom,
      state.rotation,
      options.evaluatedNodes,
      aspectRatio,
      isLightPaper,
      isCameraTransitioning,
      options?.fixedSubtitles
    );
    state.x = guarded.x;
    state.y = guarded.y;
    state.zoom = guarded.zoom;
  }

  return state;
}

function applySubtleOrganicTilt(track: DslCameraKeyframe[]): DslCameraKeyframe[] {
  // Secuencia determinista entre -2.4° y +2.4° (nunca aleatoria para mantener exportación 100% reproducible)
  const tiltPattern = [0, 1.8, -1.6, 2.2, -2.1, 1.3, -2.4, 1.9, -1.2];
  return track.map((kf, idx) => {
    if (idx === 0) return kf;
    const tilt = tiltPattern[idx % tiltPattern.length];
    return {
      ...kf,
      rotation: tilt
    };
  });
}

function resolveShotSpeedPreset(
  kf: DslCameraKeyframe,
  shotIndex: number,
  dist: number,
  choreo?: DslMotionChoreography
): 'smooth' | 'whip' {
  if (kf.speedPreset) return kf.speedPreset;
  if (kf.easing === 'whipPan') return 'whip';
  if (choreo?.dynamicRhythm && shotIndex > 0) {
    // Ritmo dinámico: cada 4ta toma o salto grande de capítulo aplica un whip-pan ágil
    if (shotIndex % 4 === 0 || dist > 1650) {
      return 'whip';
    }
  }
  return choreo?.defaultSpeedPreset ?? 'smooth';
}

function resolveShotEasing(
  kf: DslCameraKeyframe,
  speedPreset: 'smooth' | 'whip'
): EasingName {
  if (kf.speedPreset === 'whip') return 'whipPan';
  if (kf.speedPreset === 'smooth') return 'smoothCinematic';
  if (speedPreset === 'whip') return 'whipPan';
  return kf.easing || 'easeInOutCubic';
}

function shouldApplyMacroBridge(
  kf: DslCameraKeyframe,
  shotIndex: number,
  dist: number,
  choreo?: DslMotionChoreography
): boolean {
  if (kf.transitionStyle === 'stack') return false;
  if (kf.transitionStyle === 'chapter-zigzag') return dist > 180;
  if (kf.transitionStyle === 'macro-bridge') return dist > 260;
  if (choreo?.macroContextZoom && dist > 420) return true;
  if (choreo?.dynamicRhythm && dist > 900 && shotIndex % 3 === 0) return true;
  return false;
}

function resolveKeyframeTargetPosition(
  keyframe: DslCameraKeyframe,
  nodeMap: Map<string, DslCanvasNode>,
  fallbackX: number,
  fallbackY: number
): { x: number; y: number; activeTargetId?: string } {
  if (keyframe.action === 'focusOn' && keyframe.targetId) {
    const targetNode = nodeMap.get(keyframe.targetId);
    if (targetNode) {
      return {
        x: typeof keyframe.x === 'number' ? keyframe.x : targetNode.x,
        y: typeof keyframe.y === 'number' ? keyframe.y : targetNode.y,
        activeTargetId: targetNode.id
      };
    }
  }

  return {
    x: typeof keyframe.x === 'number' ? keyframe.x : fallbackX,
    y: typeof keyframe.y === 'number' ? keyframe.y : fallbackY,
    activeTargetId: undefined
  };
}
