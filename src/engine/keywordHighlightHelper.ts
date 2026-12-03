/**
 * Responsabilidad Única: Parsear palabras clave marcadas con `*palabra clave*` o `highlightWords[]`,
 * limpiar los asteriscos para TTS/texto plano y dibujar en Canvas 2D un resaltador orgánico
 * (amarillo/celeste tipo marcador biselado sobre papel) o subrayado a mano pintándose de izquierda a derecha.
 */

import { KeywordHighlightStyle } from '../dsl/dslTypes';
import { clamp } from '../shared/math';

export interface HighlightCharRange {
  start: number;
  end: number;
}

export interface ParsedHighlightedText {
  plainText: string;
  ranges: HighlightCharRange[];
}

export interface LineHighlightSpan {
  lineIndex: number;
  startInLine: number;
  endInLine: number;
  rangeIndex: number;
}

/**
 * Quita los marcadores `*...*` dejando el texto 100% limpio para locución TTS o layout plano.
 */
export function stripHighlightMarkup(raw: string): string {
  if (!raw || !raw.includes('*')) return raw;
  return raw.replace(/\*([^*\n]+)\*/g, '$1');
}

/**
 * Extrae el texto limpio sin asteriscos y los rangos de caracteres `[start, end)` resaltables
 * combinando marcas inline `*frase*` y el arreglo opcional `extraWords` (`highlightWords`).
 */
export function parseHighlightedText(
  rawText: string,
  extraWords?: string[]
): ParsedHighlightedText {
  const normalized = rawText.replace(/\s+/g, ' ').trim();
  const ranges: HighlightCharRange[] = [];
  let plainText = '';
  let lastIndex = 0;

  const markerRe = /\*([^*\n]+)\*/g;
  let match: RegExpExecArray | null;
  while ((match = markerRe.exec(normalized)) !== null) {
    plainText += normalized.slice(lastIndex, match.index);
    const start = plainText.length;
    const inner = match[1];
    plainText += inner;
    const end = plainText.length;
    if (end > start) {
      ranges.push({ start, end });
    }
    lastIndex = match.index + match[0].length;
  }
  plainText += normalized.slice(lastIndex);

  if (extraWords && extraWords.length > 0 && plainText.length > 0) {
    const lowerPlain = plainText.toLowerCase();
    for (const rawWord of extraWords) {
      const target = rawWord.trim().toLowerCase();
      if (target.length < 2) continue;
      let searchFrom = 0;
      while (searchFrom < lowerPlain.length) {
        const foundAt = lowerPlain.indexOf(target, searchFrom);
        if (foundAt === -1) break;
        ranges.push({ start: foundAt, end: foundAt + target.length });
        searchFrom = foundAt + target.length;
      }
    }
  }

  return {
    plainText,
    ranges: mergeRanges(ranges)
  };
}

function mergeRanges(ranges: HighlightCharRange[]): HighlightCharRange[] {
  if (ranges.length <= 1) return ranges;
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: HighlightCharRange[] = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/**
 * Mapea cada rango resaltado de `plainText` a sus segmentos exactos por línea envuelta (`lines[]`).
 */
export function mapHighlightRangesToLines(
  plainText: string,
  lines: string[],
  ranges: HighlightCharRange[]
): LineHighlightSpan[] {
  if (ranges.length === 0 || lines.length === 0) return [];

  const lineBounds: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  for (const line of lines) {
    while (cursor < plainText.length && plainText[cursor] === ' ') {
      cursor++;
    }
    const idx = plainText.indexOf(line, cursor);
    const start = idx >= 0 ? idx : cursor;
    const end = start + line.length;
    lineBounds.push({ start, end });
    cursor = end;
  }

  const spans: LineHighlightSpan[] = [];
  for (let rIdx = 0; rIdx < ranges.length; rIdx++) {
    const r = ranges[rIdx];
    for (let lIdx = 0; lIdx < lineBounds.length; lIdx++) {
      const lb = lineBounds[lIdx];
      const ovStart = Math.max(r.start, lb.start);
      const ovEnd = Math.min(r.end, lb.end);
      if (ovEnd > ovStart) {
        spans.push({
          lineIndex: lIdx,
          startInLine: ovStart - lb.start,
          endInLine: ovEnd - lb.start,
          rangeIndex: rIdx
        });
      }
    }
  }
  return spans;
}

/**
 * Dibuja detrás (o debajo) de una palabra clave un trazo orgánico de resaltador o subrayado a mano
 * que se pinta progresivamente de izquierda a derecha (`progress` de 0 a 1).
 */
export function drawOrganicHighlightStroke(
  ctx: CanvasRenderingContext2D,
  x: number,
  centerY: number,
  fullWidth: number,
  fontSize: number,
  progress: number,
  style: KeywordHighlightStyle,
  scale: number,
  seed: number,
  isDarkCard = false
): void {
  if (style === 'none' || fullWidth <= 2 || progress <= 0.01) return;

  const p = clamp(progress, 0, 1);
  const easedP = 1 - Math.pow(1 - p, 2.2);
  const padX = Math.max(3, 5 * scale);
  const startX = x - padX;
  const totalW = fullWidth + padX * 2;
  const sweepW = totalW * easedP;
  const tilt = ((seed % 3) - 1) * 0.012;

  ctx.save();

  if (style === 'hand-underline') {
    const baseY = centerY + fontSize * 0.44;
    const wave = ((seed % 2 === 0 ? 1 : -1) * 2.2) * scale;
    const endX = startX + sweepW;
    const midX = startX + sweepW * 0.52;

    ctx.strokeStyle = isDarkCard ? 'rgba(250, 204, 21, 0.85)' : 'rgba(176, 52, 34, 0.78)';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.8, 3.1 * scale);
    ctx.beginPath();
    ctx.moveTo(startX, baseY + wave * 0.35);
    ctx.quadraticCurveTo(midX, baseY - wave, endX, baseY + wave * 0.2);
    ctx.stroke();

    // Segundo trazo más fino ligeramente desplazado para sensación genuina de marcador a mano
    ctx.globalAlpha *= 0.48;
    ctx.lineWidth = Math.max(1.1, 1.5 * scale);
    ctx.beginPath();
    ctx.moveTo(startX + 2 * scale, baseY + 2.4 * scale);
    ctx.quadraticCurveTo(midX, baseY + 1.1 * scale - wave * 0.5, endX, baseY + 2.2 * scale);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Resaltador semitransparente estilo Stabilo biselado pintado detrás del texto
  const barH = fontSize * 0.96;
  const topY = centerY - barH * 0.48;
  const slant = 4.5 * scale;
  const wobble = ((seed % 2 === 0 ? 1 : -1) * 1.4) * scale;

  ctx.translate(startX + sweepW * 0.5, centerY);
  ctx.rotate(tilt);
  ctx.translate(-(startX + sweepW * 0.5), -centerY);

  if (style === 'highlighter-sky') {
    ctx.fillStyle = isDarkCard
      ? 'rgba(56, 189, 248, 0.34)'
      : 'rgba(125, 211, 252, 0.52)';
  } else {
    // Amarillo resaltador cálido sobre papel crema
    ctx.fillStyle = isDarkCard
      ? 'rgba(250, 204, 21, 0.34)'
      : 'rgba(248, 214, 72, 0.56)';
  }

  ctx.beginPath();
  ctx.moveTo(startX + slant * 0.4, topY + wobble * 0.4);
  ctx.quadraticCurveTo(
    startX + sweepW * 0.5,
    topY - wobble,
    startX + sweepW,
    topY + wobble * 0.3
  );
  ctx.lineTo(startX + sweepW - slant * 0.5, topY + barH - wobble * 0.3);
  ctx.quadraticCurveTo(
    startX + sweepW * 0.48,
    topY + barH + wobble,
    startX - slant * 0.2,
    topY + barH - wobble * 0.2
  );
  ctx.closePath();
  ctx.fill();

  ctx.restore();
}
