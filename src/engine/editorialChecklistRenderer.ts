/**
 * Responsabilidad Única: Renderizar el bloque editorial `checklist-card` (hoja de apuntes
 * rayada sobre papel antiguo cuyos ítems se revelan y se tildan a mano progresivamente
 * en sincronía con la duración real de la toma).
 */

import { DslCanvasNode, DslChecklistCardConfig, DslScene } from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import { evaluateEasing } from './easings';
import {
  drawEditorialPaperPlate,
  drawHandDrawnCheckmark,
  drawHandDrawnCross
} from './editorialCardFrame';
import { getNodeActiveShotWindow } from './nodeTimingWindow';

export function renderChecklistCardBlock(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  config: DslChecklistCardConfig,
  scene: DslScene,
  timeSeconds: number,
  isSelected: boolean,
  isLightPaper: boolean,
  opacity: number
): void {
  const w = node.width;
  const h = node.height;
  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const accent = config.accentColor || node.color || '#2c4a3e';
  const mainInk = isLightPaper ? '#1e1610' : '#f8fafc';
  const mutedInk = isLightPaper ? '#5c4732' : '#cbd5e1';

  const win = getNodeActiveShotWindow(node, scene);
  const elapsed = Math.max(0, timeSeconds - win.startAt);

  drawEditorialPaperPlate(ctx, w, h, {
    kicker: config.kicker || 'LISTA PRÁCTICA',
    accentColor: accent,
    isSelected,
    isLightPaper,
    opacity
  });

  ctx.save();
  ctx.globalAlpha = opacity;

  // Línea vertical clásica de cuaderno editorial a la izquierda
  const marginX = -halfW + 52;
  ctx.strokeStyle = isLightPaper ? 'rgba(166, 75, 42, 0.25)' : 'rgba(248, 113, 113, 0.22)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(marginX, -halfH + 14);
  ctx.lineTo(marginX, halfH - 14);
  ctx.stroke();

  let cursorY = -halfH + 48;

  // Encabezado opcional interno de la lista
  if (config.title && config.title.trim()) {
    ctx.fillStyle = mainInk;
    ctx.font = '800 22px "Georgia", serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(config.title.trim(), marginX + 16, cursorY, w - 88);
    cursorY += 26;

    if (config.subtitle && config.subtitle.trim()) {
      ctx.fillStyle = mutedInk;
      ctx.font = '600 13px "Courier New", monospace';
      ctx.fillText(config.subtitle.trim(), marginX + 16, cursorY, w - 88);
      cursorY += 20;
    }

    // Regla separadora bajo el encabezado
    ctx.strokeStyle = isLightPaper ? 'rgba(44, 74, 62, 0.32)' : 'rgba(148, 163, 184, 0.28)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-halfW + 22, cursorY + 2);
    ctx.lineTo(halfW - 22, cursorY + 2);
    ctx.stroke();
    cursorY += 16;
  }

  const items = config.items.slice(0, 6);
  const availH = Math.max(90, halfH - 22 - cursorY);
  const rowH = availH / Math.max(1, items.length);
  const boxSize = Math.round(clamp(rowH * 0.44, 18, 26));
  const textSize = Math.round(clamp(rowH * 0.34, 15, 21));
  const detailSize = Math.round(clamp(rowH * 0.24, 12, 14));
  const textMaxW = halfW - 26 - (marginX + 18);

  // Reparto temporal proporcional a la toma real (100% compatible con AUTOSYNC)
  const revealSpan = Math.max(1.4, Math.min(win.span - 1.1, items.length * 1.15));

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const rowTop = cursorY + i * rowH;
    const rowCy = rowTop + rowH * 0.48;

    // Renglón sutil de libreta
    ctx.strokeStyle = isLightPaper ? 'rgba(130, 108, 76, 0.16)' : 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-halfW + 20, rowTop + rowH - 2);
    ctx.lineTo(halfW - 20, rowTop + rowH - 2);
    ctx.stroke();

    const defaultDelay = 0.2 + (i / Math.max(1, items.length)) * revealSpan;
    const itemDelay =
      typeof item.delay === 'number' && Number.isFinite(item.delay)
        ? clamp(item.delay, 0, Math.max(0.2, win.span - 0.6))
        : defaultDelay;

    const itemEnter = evaluateEasing('easeOutCubic', clamp((elapsed - itemDelay) / 0.38, 0, 1));
    const checkProgress = evaluateEasing(
      'easeOutCubic',
      clamp((elapsed - (itemDelay + 0.24)) / 0.42, 0, 1)
    );

    if (itemEnter <= 0.01) continue;

    const slideX = lerp(-12, 0, itemEnter);
    const isGood = item.checked !== false;

    ctx.save();
    ctx.globalAlpha = opacity * itemEnter;

    // Casilla de verificación editorial a la izquierda de la línea de margen
    const boxCx = -halfW + 31;
    const boxHalf = boxSize * 0.5;
    ctx.fillStyle =
      checkProgress > 0.2
        ? isGood
          ? 'rgba(44, 74, 62, 0.12)'
          : 'rgba(166, 75, 42, 0.12)'
        : isLightPaper
          ? '#faf4e6'
          : '#1e293b';
    ctx.strokeStyle = isGood ? accent : '#a64b2a';
    ctx.lineWidth = 1.8;
    ctx.fillRect(boxCx - boxHalf, rowCy - boxHalf, boxSize, boxSize);
    ctx.strokeRect(boxCx - boxHalf, rowCy - boxHalf, boxSize, boxSize);

    if (isGood) {
      drawHandDrawnCheckmark(ctx, boxCx, rowCy, boxSize * 0.85, checkProgress, accent);
    } else {
      drawHandDrawnCross(ctx, boxCx, rowCy, boxSize * 0.78, checkProgress, '#a64b2a');
    }

    // Texto principal y detalle opcional
    const tx = marginX + 16 + slideX;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    if (item.detail && item.detail.trim() && rowH >= 46) {
      ctx.fillStyle = mainInk;
      ctx.font = `700 ${textSize}px "Georgia", serif`;
      ctx.fillText(item.text, tx, rowCy - detailSize * 0.58, textMaxW);

      ctx.fillStyle = mutedInk;
      ctx.font = `600 ${detailSize}px "Courier New", monospace`;
      ctx.fillText(item.detail.trim(), tx, rowCy + textSize * 0.52, textMaxW);
    } else {
      ctx.fillStyle = mainInk;
      ctx.font = `700 ${textSize}px "Georgia", serif`;
      ctx.fillText(item.text, tx, rowCy, textMaxW);
    }

    ctx.restore();
  }

  ctx.restore();
}
