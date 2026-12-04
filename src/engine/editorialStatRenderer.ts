/**
 * Responsabilidad Única: Renderizar el bloque editorial `stat-callout` (número gigante animado
 * tipo documental con subrayado a mano, titular, bajada y fotografía real opcional con Ken Burns).
 */

import { DslCanvasNode, DslScene, DslStatCalloutConfig } from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import { evaluateEasing } from './easings';
import {
  drawEditorialPaperPlate,
  drawHandDrawnUnderline,
  wrapEditorialTextLines
} from './editorialCardFrame';
import { getOrLoadCanvasImage } from './imageCache';
import { drawImageCoverWithKenBurns, resolveKenBurnsParams } from './kenBurnsHelper';
import { getNodeActiveShotWindow } from './nodeTimingWindow';

function formatStatNumber(
  value: number,
  decimals: number,
  prefix = '',
  suffix = ''
): string {
  const rounded = decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
  const formatted = rounded.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${prefix}${formatted}${suffix}`;
}

export function renderStatCalloutBlock(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  config: DslStatCalloutConfig,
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
  const terracotta = '#a64b2a';
  const mainInk = isLightPaper ? '#1e1610' : '#f8fafc';
  const mutedInk = isLightPaper ? '#5c4732' : '#cbd5e1';

  const win = getNodeActiveShotWindow(node, scene);
  const elapsed = Math.max(0, timeSeconds - win.startAt);
  const countProgress = evaluateEasing('easeOutCubic', clamp((elapsed - 0.12) / 1.15, 0, 1));
  const underlineProgress = evaluateEasing('easeOutCubic', clamp((elapsed - 0.45) / 0.72, 0, 1));
  const kenBurnsProgress = clamp(elapsed / win.span, 0, 1);

  drawEditorialPaperPlate(ctx, w, h, {
    kicker: config.kicker || 'DATO BIOLÓGICO',
    accentColor: accent,
    isSelected,
    isLightPaper,
    opacity
  });

  const hasPhoto = Boolean(config.src || config.imageQuery);
  const padX = 28;
  const contentTop = -halfH + 44;
  const contentBottom = halfH - 22;
  const contentH = contentBottom - contentTop;

  // Dividir espacio si incluye fotografía real integrada al costado
  const photoGap = hasPhoto ? 22 : 0;
  const photoW = hasPhoto ? Math.round(clamp(w * 0.39, 160, 270)) : 0;
  const textAreaLeft = -halfW + padX;
  const textAreaW = w - padX * 2 - photoW - photoGap;
  const textCenterX = hasPhoto ? textAreaLeft + textAreaW * 0.5 : 0;

  ctx.save();
  ctx.globalAlpha = opacity;

  // 1. Número gigante animado (0 -> value)
  const fromVal = typeof config.fromValue === 'number' ? config.fromValue : 0;
  const currentVal = lerp(fromVal, config.value, countProgress);
  const decimals = config.decimals ?? (Number.isInteger(config.value) ? 0 : 1);
  const displayValue = formatStatNumber(currentVal, decimals, config.prefix, config.suffix);

  let numSize = Math.round(clamp(h * 0.34, 58, 98));
  ctx.font = `900 ${numSize}px "Georgia", "Playfair Display", serif`;
  const measuredFinal = ctx.measureText(
    formatStatNumber(config.value, decimals, config.prefix, config.suffix)
  ).width;
  if (measuredFinal > textAreaW - 8) {
    numSize = Math.max(40, Math.floor(numSize * ((textAreaW - 8) / measuredFinal)));
    ctx.font = `900 ${numSize}px "Georgia", "Playfair Display", serif`;
  }

  const numY = contentTop + contentH * 0.31;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  // Sombra sutil de imprenta
  if (isLightPaper) {
    ctx.fillStyle = 'rgba(255, 252, 245, 0.9)';
    ctx.fillText(displayValue, textCenterX + 2, numY + 2);
  }
  ctx.fillStyle = accent;
  ctx.fillText(displayValue, textCenterX, numY);

  // 2. Subrayado orgánico a mano debajo del número gigante
  const numHalfW = Math.min(textAreaW * 0.44, Math.max(54, ctx.measureText(displayValue).width * 0.48));
  drawHandDrawnUnderline(
    ctx,
    textCenterX - numHalfW,
    textCenterX + numHalfW,
    numY + numSize * 0.5 + 4,
    underlineProgress,
    terracotta,
    5
  );

  // 3. Titular principal debajo del subrayado
  const headlineSize = Math.round(clamp(h * 0.088, 19, 27));
  ctx.font = `800 ${headlineSize}px "Georgia", serif`;
  ctx.fillStyle = mainInk;
  const headlineLines = wrapEditorialTextLines(ctx, config.headline, textAreaW - 6, 2);
  const headlineStartY = numY + numSize * 0.5 + 28;
  const headlineLh = headlineSize * 1.22;

  for (let i = 0; i < headlineLines.length; i++) {
    ctx.fillText(headlineLines[i], textCenterX, headlineStartY + i * headlineLh, textAreaW - 4);
  }

  // 4. Bajada/contexto opcional
  if (config.caption && config.caption.trim()) {
    const capSize = Math.round(clamp(h * 0.056, 13, 17));
    ctx.font = `600 ${capSize}px "Courier New", monospace`;
    ctx.fillStyle = mutedInk;
    const capLines = wrapEditorialTextLines(ctx, config.caption, textAreaW - 8, 2);
    const capStartY = headlineStartY + headlineLines.length * headlineLh + 12;
    const capLh = capSize * 1.32;
    for (let i = 0; i < capLines.length; i++) {
      if (capStartY + i * capLh > contentBottom - 4) break;
      ctx.fillText(capLines[i], textCenterX, capStartY + i * capLh, textAreaW - 6);
    }
  }

  // 5. Fotografía real integrada con Micro Ken Burns (cuando se incluye `src`)
  if (hasPhoto && photoW > 0) {
    const photoX = halfW - padX - photoW;
    const photoY = contentTop + 4;
    const photoBoxH = contentH - 8;
    const labelH = config.imageLabel ? 26 : 0;
    const imgH = photoBoxH - labelH;

    // Marco fino interior para la fotografía
    ctx.fillStyle = isLightPaper ? '#e5dac3' : '#1e293b';
    ctx.fillRect(photoX, photoY, photoW, imgH);

    const cached = getOrLoadCanvasImage(config.src, config.imageQuery);
    const srcImg = cached?.status === 'loaded' ? cached.img : cached?.aerialThumb ?? null;
    if (srcImg) {
      const kbParams = resolveKenBurnsParams(
        `${node.id}-stat-photo`,
        node.kenBurns,
        scene.motionChoreography?.photoKenBurns !== false
      );
      ctx.save();
      ctx.beginPath();
      ctx.rect(photoX, photoY, photoW, imgH);
      ctx.clip();
      drawImageCoverWithKenBurns(ctx, srcImg, photoX, photoY, photoW, imgH, kenBurnsProgress, kbParams);
      ctx.fillStyle = 'rgba(155, 118, 68, 0.07)';
      ctx.fillRect(photoX, photoY, photoW, imgH);
      ctx.restore();
    }

    ctx.strokeStyle = isLightPaper ? 'rgba(45, 32, 18, 0.30)' : 'rgba(203, 213, 225, 0.25)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(photoX, photoY, photoW, imgH);

    if (config.imageLabel) {
      ctx.fillStyle = mutedInk;
      ctx.font = '700 12px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(config.imageLabel, photoX + photoW * 0.5, photoY + imgH + labelH * 0.55, photoW - 6);
    }
  }

  ctx.restore();
}
