/**
 * Responsabilidad Única: Dibujar en Canvas 2D la línea guía punteada y el elemento viajero
 * animado (punta de lápiz dibujando, avioncito de papel origami, punto luminoso o flecha)
 * que conecta un nodo con el siguiente mientras la cámara viaja por el Canvas Infinito 2.5D.
 */

import { DslCameraKeyframe, DslScene, GuideTravelerStyle } from '../dsl/dslTypes';
import { clamp } from '../shared/math';
import { isSceneLightPaper } from './backgroundRenderer';
import { CameraState } from './cameraEvaluator';
import { getIntroTourWindow } from './introTourEvaluator';

const MIN_TRAVEL_DIST_FOR_GUIDE = 110;

interface SegmentGeometry {
  x0: number;
  y0: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
}

/**
 * Renderiza el trazado punteado de conexión debajo de las tarjetas del canvas.
 * - Durante el vuelo aéreo de intro (`introTourActive`) NO dibuja ningún trazo de lápiz,
 *   porque el recorrido todavía no pasó por esos nodos.
 * - Al aterrizar y avanzar de un nodo al siguiente, los tramos recorridos quedan como rastro
 *   sutil y el tramo activo se dibuja en vivo liderado por el lápiz/viajero.
 */
export function renderAnimatedGuidePath(
  ctx: CanvasRenderingContext2D,
  framedTrack: DslCameraKeyframe[],
  camera: CameraState,
  scene: DslScene
): void {
  if (camera.introTourActive) {
    return;
  }
  const showPath = Boolean(scene.motionChoreography?.showGuidePath);
  if (!showPath || framedTrack.length < 2) {
    return;
  }

  const isLight = isSceneLightPaper(scene);
  const strokeColor =
    scene.motionChoreography?.guidePathColor ||
    (isLight ? '#7c5c3e' : '#38bdf8');
  const travelerStyle: GuideTravelerStyle =
    scene.motionChoreography?.guideTraveler ?? 'pencil';

  const zoom = Math.max(0.02, camera.zoom);
  const baseLineWidth = clamp(3.4 / Math.pow(zoom, 0.35), 2.2, 18);
  const dashOn = baseLineWidth * 3.6;
  const dashOff = baseLineWidth * 2.8;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Dibujar únicamente tramos a partir del primer nodo visual donde aterrizó la intro aérea
  const tourWin = getIntroTourWindow(scene.introTour, framedTrack);
  const firstSegmentIndex = tourWin ? Math.max(1, tourWin.landingShotIndex + 1) : 1;
  const activeIdx = camera.activeShotIndex ?? 0;
  const travelProgress = clamp(camera.travelProgress ?? 1, 0, 1);

  for (let i = firstSegmentIndex; i <= Math.min(activeIdx, framedTrack.length - 1); i++) {
    const prevKf = framedTrack[i - 1];
    const currKf = framedTrack[i];
    if (currKf.transitionStyle === 'stack') continue;

    const seg = buildSegment(prevKf, currKf, i);
    if (!seg) continue;

    const isZigzagChapter = currKf.transitionStyle === 'chapter-zigzag';
    const isCurrentSegment = i === activeIdx;
    const drawFraction = isCurrentSegment ? travelProgress : 1;
    if (drawFraction <= 0.01) continue;

    ctx.strokeStyle = strokeColor;
    ctx.globalAlpha = isCurrentSegment ? (isZigzagChapter ? 0.78 : 0.68) : 0.24;
    ctx.lineWidth = isCurrentSegment
      ? baseLineWidth * (isZigzagChapter ? 1.15 : 1)
      : baseLineWidth * 0.85;
    ctx.setLineDash([dashOn, dashOff]);

    const head = isZigzagChapter
      ? strokePartialChapterZigzag(ctx, seg, i, drawFraction)
      : strokePartialQuadratic(ctx, seg, drawFraction);

    if (isCurrentSegment && drawFraction > 0.03 && drawFraction < 0.996) {
      drawGuideTraveler(
        ctx,
        travelerStyle,
        head.x,
        head.y,
        head.angle,
        baseLineWidth,
        strokeColor,
        drawFraction,
        isLight
      );
    } else if (isCurrentSegment && drawFraction >= 0.996) {
      ctx.setLineDash([]);
      ctx.fillStyle = strokeColor;
      ctx.globalAlpha = 0.35;
      ctx.beginPath();
      ctx.arc(seg.x1, seg.y1, baseLineWidth * 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawGuideTraveler(
  ctx: CanvasRenderingContext2D,
  style: GuideTravelerStyle,
  x: number,
  y: number,
  angle: number,
  baseLineWidth: number,
  strokeColor: string,
  progress: number,
  isLightPaper: boolean
): void {
  if (style === 'pencil') {
    drawDrawingPencilTip(ctx, x, y, angle, baseLineWidth * 9.5, progress);
    return;
  }
  if (style === 'paper-plane') {
    drawOrigamiPaperPlane(ctx, x, y, angle, baseLineWidth * 7.8, isLightPaper);
    return;
  }
  if (style === 'glow-dot') {
    drawGlowingInkDot(ctx, x, y, baseLineWidth * 3.4, isLightPaper ? '#c68a2b' : '#38bdf8');
    return;
  }
  drawLeadArrowhead(ctx, x, y, angle, baseLineWidth * 3.4, strokeColor);
}

/**
 * Dibuja un lápiz de madera editorial inclinado cuya punta de grafito toca exactamente `(x, y)`
 * con una micro-vibración orgánica simulando el trazo a mano sobre el papel.
 */
function drawDrawingPencilTip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  progress: number
): void {
  const s = clamp(length, 28, 86);
  const w = s * 0.24;
  // Mantener el lápiz erguido en ángulo natural de escritura (hacia arriba-derecha) con sutil vaivén
  const wobble = Math.sin(progress * 42) * 0.055;
  const tiltRad = -Math.PI * 0.32 + Math.cos(angle) * 0.14 + wobble;

  ctx.save();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.96;
  ctx.translate(x, y);

  // Sombra suave proyectada sobre el papel
  ctx.save();
  ctx.translate(s * 0.08, s * 0.14);
  ctx.rotate(tiltRad);
  ctx.fillStyle = 'rgba(28, 20, 12, 0.22)';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(s * 0.28, -w * 0.5);
  ctx.lineTo(s, -w * 0.5);
  ctx.lineTo(s, w * 0.5);
  ctx.lineTo(s * 0.28, w * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.rotate(tiltRad);

  // Cono de madera afilada
  ctx.fillStyle = '#e8cba0';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(s * 0.29, -w * 0.52);
  ctx.lineTo(s * 0.29, w * 0.52);
  ctx.closePath();
  ctx.fill();

  // Punta de grafito tocando exactamente la línea punteada
  ctx.fillStyle = '#231e1a';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(s * 0.11, -w * 0.2);
  ctx.lineTo(s * 0.11, w * 0.2);
  ctx.closePath();
  ctx.fill();

  // Cuerpo hexagonal del lápiz (verde botánico / ocre editorial con luz lateral)
  ctx.fillStyle = '#2f5446';
  ctx.fillRect(s * 0.28, -w * 0.52, s * 0.54, w * 1.04);
  ctx.fillStyle = 'rgba(255, 252, 240, 0.22)';
  ctx.fillRect(s * 0.28, -w * 0.52, s * 0.54, w * 0.32);

  // Virola metálica de latón
  ctx.fillStyle = '#d9b566';
  ctx.fillRect(s * 0.82, -w * 0.54, s * 0.09, w * 1.08);
  ctx.strokeStyle = 'rgba(72, 52, 22, 0.45)';
  ctx.lineWidth = Math.max(1, s * 0.02);
  ctx.strokeRect(s * 0.82, -w * 0.54, s * 0.09, w * 1.08);

  // Goma de borrar coral vintage
  ctx.fillStyle = '#d77a6f';
  ctx.fillRect(s * 0.91, -w * 0.5, s * 0.11, w);

  // Contorno fino general para lectura impecable en movimiento
  ctx.strokeStyle = 'rgba(30, 22, 16, 0.55)';
  ctx.lineWidth = Math.max(1.1, s * 0.024);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(s * 0.29, -w * 0.52);
  ctx.lineTo(s * 1.02, -w * 0.5);
  ctx.lineTo(s * 1.02, w * 0.5);
  ctx.lineTo(s * 0.29, w * 0.52);
  ctx.closePath();
  ctx.stroke();

  ctx.restore();
}

/**
 * Dibuja un avioncito de papel origami sobrevolando el trazo con sombra de altura 2.5D.
 */
function drawOrigamiPaperPlane(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  isLightPaper: boolean
): void {
  const s = clamp(size, 24, 72);
  ctx.save();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.96;
  ctx.translate(x, y);

  // Sombra desplazada hacia abajo para ilusión de vuelo sobre la mesa
  ctx.save();
  ctx.translate(s * 0.18, s * 0.28);
  ctx.rotate(angle);
  ctx.fillStyle = 'rgba(30, 22, 14, 0.20)';
  ctx.beginPath();
  ctx.moveTo(s * 0.65, 0);
  ctx.lineTo(-s * 0.55, -s * 0.48);
  ctx.lineTo(-s * 0.28, 0);
  ctx.lineTo(-s * 0.55, s * 0.48);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  ctx.rotate(angle);

  // Ala superior iluminada
  ctx.fillStyle = '#fcf8ef';
  ctx.beginPath();
  ctx.moveTo(s * 0.68, 0);
  ctx.lineTo(-s * 0.56, -s * 0.5);
  ctx.lineTo(-s * 0.26, -s * 0.04);
  ctx.closePath();
  ctx.fill();

  // Pliegue interior sombreado
  ctx.fillStyle = isLightPaper ? '#dfd2b7' : '#cbd5e1';
  ctx.beginPath();
  ctx.moveTo(s * 0.68, 0);
  ctx.lineTo(-s * 0.26, -s * 0.04);
  ctx.lineTo(-s * 0.38, s * 0.14);
  ctx.closePath();
  ctx.fill();

  // Ala inferior
  ctx.fillStyle = '#f4ead4';
  ctx.beginPath();
  ctx.moveTo(s * 0.68, 0);
  ctx.lineTo(-s * 0.38, s * 0.14);
  ctx.lineTo(-s * 0.56, s * 0.5);
  ctx.closePath();
  ctx.fill();

  // Trazos de pliegue origami
  ctx.strokeStyle = 'rgba(44, 34, 24, 0.62)';
  ctx.lineWidth = Math.max(1.2, s * 0.032);
  ctx.beginPath();
  ctx.moveTo(s * 0.68, 0);
  ctx.lineTo(-s * 0.56, -s * 0.5);
  ctx.lineTo(-s * 0.26, -s * 0.04);
  ctx.lineTo(-s * 0.38, s * 0.14);
  ctx.lineTo(-s * 0.56, s * 0.5);
  ctx.closePath();
  ctx.stroke();

  ctx.restore();
}

/**
 * Dibuja un punto brillante cálido con halo radial siguiendo la curva.
 */
function drawGlowingInkDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: string
): void {
  const r = clamp(radius, 8, 28);
  ctx.save();
  ctx.setLineDash([]);
  const grad = ctx.createRadialGradient(x, y, r * 0.15, x, y, r * 1.9);
  grad.addColorStop(0, color);
  grad.addColorStop(0.45, color);
  grad.addColorStop(1, 'rgba(255, 220, 120, 0)');
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r * 1.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = 1;
  ctx.fillStyle = '#fffdf6';
  ctx.beginPath();
  ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function buildSegment(
  prev: DslCameraKeyframe,
  curr: DslCameraKeyframe,
  index: number
): SegmentGeometry | null {
  const x0 = typeof prev.x === 'number' ? prev.x : 0;
  const y0 = typeof prev.y === 'number' ? prev.y : 0;
  const x1 = typeof curr.x === 'number' ? curr.x : x0;
  const y1 = typeof curr.y === 'number' ? curr.y : y0;

  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist < MIN_TRAVEL_DIST_FOR_GUIDE) return null;

  const midX = (x0 + x1) * 0.5;
  const midY = (y0 + y1) * 0.5;
  const bend = Math.min(220, dist * 0.14) * (index % 2 === 0 ? 1 : -1);
  const nx = -dy / dist;
  const ny = dx / dist;

  return {
    x0,
    y0,
    cx: midX + nx * bend,
    cy: midY + ny * bend,
    x1,
    y1
  };
}

function strokePartialQuadratic(
  ctx: CanvasRenderingContext2D,
  seg: SegmentGeometry,
  fraction: number
): { x: number; y: number; angle: number } {
  const steps = Math.max(8, Math.round(28 * fraction));
  ctx.beginPath();
  ctx.moveTo(seg.x0, seg.y0);

  let prevX = seg.x0;
  let prevY = seg.y0;
  let lastX = seg.x0;
  let lastY = seg.y0;

  for (let s = 1; s <= steps; s++) {
    const t = (s / steps) * fraction;
    const inv = 1 - t;
    const px = inv * inv * seg.x0 + 2 * inv * t * seg.cx + t * t * seg.x1;
    const py = inv * inv * seg.y0 + 2 * inv * t * seg.cy + t * t * seg.y1;
    ctx.lineTo(px, py);
    prevX = lastX;
    prevY = lastY;
    lastX = px;
    lastY = py;
  }

  ctx.stroke();
  return {
    x: lastX,
    y: lastY,
    angle: Math.atan2(lastY - prevY, lastX - prevX)
  };
}

/**
 * Traza una curva orgánica en zig-zag suave (4 vaivenes amortiguados con envolvente `sin(π·t)`)
 * para separar visualmente capítulos o cambios de tema con una pausa deliberada del lápiz.
 */
function strokePartialChapterZigzag(
  ctx: CanvasRenderingContext2D,
  seg: SegmentGeometry,
  index: number,
  fraction: number
): { x: number; y: number; angle: number } {
  const dx = seg.x1 - seg.x0;
  const dy = seg.y1 - seg.y0;
  const dist = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / dist;
  const ny = dx / dist;
  const sign = index % 2 === 0 ? 1 : -1;
  const zigzagAmp = clamp(dist * 0.155, 190, 520) * sign;

  const steps = Math.max(24, Math.round(76 * fraction));
  ctx.beginPath();
  ctx.moveTo(seg.x0, seg.y0);

  let prevX = seg.x0;
  let prevY = seg.y0;
  let lastX = seg.x0;
  let lastY = seg.y0;

  for (let s = 1; s <= steps; s++) {
    const t = (s / steps) * fraction;
    const env = Math.pow(Math.sin(t * Math.PI), 0.65);
    const wave = Math.sin(t * Math.PI * 4) * env * zigzagAmp;
    const px = seg.x0 + dx * t + nx * wave;
    const py = seg.y0 + dy * t + ny * wave;
    ctx.lineTo(px, py);
    prevX = lastX;
    prevY = lastY;
    lastX = px;
    lastY = py;
  }

  ctx.stroke();
  return {
    x: lastX,
    y: lastY,
    angle: Math.atan2(lastY - prevY, lastX - prevX)
  };
}

function drawLeadArrowhead(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  size: number,
  color: string
): void {
  ctx.save();
  ctx.setLineDash([]);
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.82;
  ctx.beginPath();
  ctx.moveTo(size * 0.65, 0);
  ctx.lineTo(-size * 0.55, -size * 0.45);
  ctx.lineTo(-size * 0.28, 0);
  ctx.lineTo(-size * 0.55, size * 0.45);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
