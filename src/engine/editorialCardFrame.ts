/**
 * Responsabilidad Única: Proveer las primitivas gráficas compartidas de lámina editorial en papel
 * antiguo (cartulina con sombra y cinta kraft, píldora redondeada, trazos orgánicos a mano y
 * salto de línea tipográfico) para los bloques visuales de documental.
 */

import { clamp, lerp } from '../shared/math';

export interface EditorialPlateOptions {
  kicker?: string;
  accentColor: string;
  isSelected: boolean;
  isLightPaper: boolean;
  opacity: number;
  showKraftTape?: boolean;
}

/**
 * Dibuja la lámina editorial base en papel crema (o pizarra elegante en temas oscuros)
 * con sombra sobre escritorio, marco fino interior y cinta kraft superior opcional.
 */
export function drawEditorialPaperPlate(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: EditorialPlateOptions
): void {
  const halfW = width * 0.5;
  const halfH = height * 0.5;
  const { kicker, accentColor, isSelected, isLightPaper, opacity, showKraftTape = true } = options;

  ctx.save();

  ctx.fillStyle = isLightPaper ? 'rgba(36, 24, 12, 0.23)' : 'rgba(0, 0, 0, 0.42)';
  ctx.fillRect(-halfW + 8, -halfH + 11, width, height);

  ctx.globalAlpha = opacity;
  ctx.fillStyle = isLightPaper ? '#fcf8ef' : '#111827';
  ctx.fillRect(-halfW, -halfH, width, height);

  ctx.strokeStyle = isSelected ? '#9b2226' : isLightPaper ? '#cbbba0' : '#334155';
  ctx.lineWidth = isSelected ? 3.5 : 1.8;
  ctx.strokeRect(-halfW, -halfH, width, height);

  ctx.strokeStyle = isLightPaper ? 'rgba(130, 108, 76, 0.28)' : 'rgba(148, 163, 184, 0.24)';
  ctx.lineWidth = 1;
  ctx.strokeRect(-halfW + 9, -halfH + 9, width - 18, height - 18);

  if (showKraftTape) {
    ctx.save();
    ctx.translate(0, -halfH - 2);
    ctx.rotate(-0.025);
    ctx.fillStyle = 'rgba(222, 196, 145, 0.78)';
    ctx.fillRect(-56, -11, 112, 22);
    ctx.strokeStyle = 'rgba(148, 118, 74, 0.34)';
    ctx.lineWidth = 1;
    ctx.strokeRect(-56, -11, 112, 22);
    ctx.restore();
  }

  if (kicker && kicker.trim()) {
    ctx.fillStyle = accentColor;
    ctx.globalAlpha = opacity * 0.85;
    ctx.font = '700 12px "Courier New", monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`▪ ${kicker.trim().toUpperCase()}`, -halfW + 22, -halfH + 24, width - 44);
  }

  ctx.restore();
}

/** Dibuja una cápsula/píldora centrada en `(0, 0)` lista para sellos de veredicto o etiquetas. */
export function drawCenteredPill(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  fillStyle: string,
  strokeStyle: string
): void {
  const r = height * 0.5;
  const lx = -width * 0.5;
  ctx.beginPath();
  ctx.moveTo(lx + r, -r);
  ctx.lineTo(lx + width - r, -r);
  ctx.arc(lx + width - r, 0, r, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.lineTo(lx + r, r);
  ctx.arc(lx + r, 0, r, Math.PI * 0.5, Math.PI * 1.5);
  ctx.closePath();
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

/** Dibuja un subrayado orgánico ligeramente ondulado trazado progresivamente de izquierda a derecha. */
export function drawHandDrawnUnderline(
  ctx: CanvasRenderingContext2D,
  x0: number,
  x1: number,
  y: number,
  progress: number,
  color: string,
  lineWidth = 4.5
): void {
  const p = clamp(progress, 0, 1);
  if (p <= 0.01) return;

  const endX = lerp(x0, x1, p);
  const steps = Math.max(8, Math.round(Math.abs(endX - x0) / 14));

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const px = lerp(x0, endX, t);
    const py = y + Math.sin(t * Math.PI * 2.4) * 2.1 - Math.sin(t * Math.PI) * 1.4;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.restore();
}

/** Dibuja una tilde orgánica (✓) animada trazo por trazo con acabado de lápiz/marcador. */
export function drawHandDrawnCheckmark(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  progress: number,
  color: string
): void {
  const p = clamp(progress, 0, 1);
  if (p <= 0.01) return;

  const x0 = cx - size * 0.44;
  const y0 = cy + size * 0.04;
  const x1 = cx - size * 0.1;
  const y1 = cy + size * 0.38;
  const x2 = cx + size * 0.48;
  const y2 = cy - size * 0.42;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.6, size * 0.17);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x0, y0);

  if (p <= 0.36) {
    const leg1 = p / 0.36;
    ctx.lineTo(lerp(x0, x1, leg1), lerp(y0, y1, leg1));
  } else {
    ctx.lineTo(x1, y1);
    const leg2 = (p - 0.36) / 0.64;
    ctx.lineTo(lerp(x1, x2, leg2), lerp(y1, y2, leg2));
  }
  ctx.stroke();
  ctx.restore();
}

/** Dibuja una cruz orgánica (✕) animada en dos trazos rápidos. */
export function drawHandDrawnCross(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  progress: number,
  color: string
): void {
  const p = clamp(progress, 0, 1);
  if (p <= 0.01) return;
  const r = size * 0.36;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(2.6, size * 0.17);
  ctx.lineCap = 'round';

  const s1 = clamp(p / 0.5, 0, 1);
  ctx.beginPath();
  ctx.moveTo(cx - r, cy - r);
  ctx.lineTo(lerp(cx - r, cx + r, s1), lerp(cy - r, cy + r, s1));
  ctx.stroke();

  if (p > 0.5) {
    const s2 = clamp((p - 0.5) / 0.5, 0, 1);
    ctx.beginPath();
    ctx.moveTo(cx + r, cy - r);
    ctx.lineTo(lerp(cx + r, cx - r, s2), lerp(cy - r, cy + r, s2));
    ctx.stroke();
  }
  ctx.restore();
}

/** Envuelve texto en un máximo de líneas respetando `maxWidth` para evitar desbordes dentro de tarjetas. */
export function wrapEditorialTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines - 1) {
        const rest = [current, ...words.slice(i + 1)].join(' ');
        lines.push(rest);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines.slice(0, maxLines);
}
