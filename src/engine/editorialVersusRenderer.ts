/**
 * Responsabilidad Única: Renderizar el bloque editorial `versus-split` (comparación A vs. B
 * lado a lado con dos fotografías reales con Micro Ken Burns, divisor central dibujado a lápiz,
 * sello circular "VS" y sellos animados verde ✓ / terracota ✕).
 */

import {
  DslCanvasNode,
  DslScene,
  DslVersusSide,
  DslVersusSplitConfig,
  VersusVerdict
} from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import { evaluateEasing } from './easings';
import {
  drawCenteredPill,
  drawEditorialPaperPlate,
  drawHandDrawnCheckmark,
  drawHandDrawnCross
} from './editorialCardFrame';
import { getOrLoadCanvasImage } from './imageCache';
import { drawImageCoverWithKenBurns, resolveKenBurnsParams } from './kenBurnsHelper';
import { getNodeActiveShotWindow } from './nodeTimingWindow';

function getVerdictPalette(verdict: VersusVerdict | undefined): {
  bg: string;
  border: string;
  text: string;
  symbol: 'check' | 'cross' | 'none';
} {
  if (verdict === 'good') {
    return { bg: '#2c4a3e', border: '#1d352b', text: '#fcf8ef', symbol: 'check' };
  }
  if (verdict === 'bad') {
    return { bg: '#a64b2a', border: '#7f351b', text: '#fcf8ef', symbol: 'cross' };
  }
  return { bg: '#6e5840', border: '#4e3d2b', text: '#fcf8ef', symbol: 'none' };
}

function drawVersusPanel(
  ctx: CanvasRenderingContext2D,
  side: DslVersusSide,
  panelX: number,
  panelY: number,
  panelW: number,
  panelH: number,
  seedKey: string,
  node: DslCanvasNode,
  scene: DslScene,
  kenBurnsProgress: number,
  stampProgress: number,
  isLightPaper: boolean,
  opacity: number
): void {
  const palette = getVerdictPalette(side.verdict);
  const textZoneH = side.subtitle ? 64 : 44;
  const imgH = Math.max(90, panelH - textZoneH - 8);

  ctx.save();
  ctx.globalAlpha = opacity;

  // 1. Fondo y fotografía real con Micro Ken Burns
  ctx.fillStyle = isLightPaper ? '#e5dac3' : '#1e293b';
  ctx.fillRect(panelX, panelY, panelW, imgH);

  const cached = getOrLoadCanvasImage(side.src, side.imageQuery);
  const photoSrc = cached?.status === 'loaded' ? cached.img : cached?.aerialThumb ?? null;
  if (photoSrc) {
    const kbParams = resolveKenBurnsParams(
      seedKey,
      node.kenBurns,
      scene.motionChoreography?.photoKenBurns !== false
    );
    ctx.save();
    ctx.beginPath();
    ctx.rect(panelX, panelY, panelW, imgH);
    ctx.clip();
    drawImageCoverWithKenBurns(
      ctx,
      photoSrc,
      panelX,
      panelY,
      panelW,
      imgH,
      kenBurnsProgress,
      kbParams
    );
    ctx.fillStyle =
      side.verdict === 'bad'
        ? 'rgba(130, 56, 32, 0.12)'
        : side.verdict === 'good'
          ? 'rgba(34, 72, 54, 0.06)'
          : 'rgba(155, 118, 68, 0.08)';
    ctx.fillRect(panelX, panelY, panelW, imgH);
    ctx.restore();
  }

  // Marco interior con tinte según veredicto
  ctx.strokeStyle =
    side.verdict === 'good'
      ? 'rgba(44, 74, 62, 0.65)'
      : side.verdict === 'bad'
        ? 'rgba(166, 75, 42, 0.65)'
        : isLightPaper
          ? 'rgba(92, 71, 50, 0.35)'
          : 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 2.2;
  ctx.strokeRect(panelX, panelY, panelW, imgH);

  // 2. Píldora / sello de veredicto animado en esquina superior de la foto
  if (stampProgress > 0.01 && (side.badge || palette.symbol !== 'none')) {
    const badgeScale = evaluateEasing('springBouncy', clamp(stampProgress, 0, 1));
    const badgeText = (side.badge || (side.verdict === 'good' ? 'RECOMENDADO' : 'EVITAR')).toUpperCase();
    ctx.font = '800 12px "Courier New", monospace';
    const textW = Math.min(panelW - 44, ctx.measureText(badgeText).width);
    const pillW = Math.min(panelW - 16, textW + (palette.symbol !== 'none' ? 36 : 22));
    const pillH = 28;
    const pillCx = panelX + panelW * 0.5;
    const pillCy = panelY + 22;

    ctx.save();
    ctx.translate(pillCx, pillCy);
    ctx.scale(badgeScale, badgeScale);
    drawCenteredPill(ctx, pillW, pillH, palette.bg, palette.border);

    const lx = -pillW * 0.5;
    const symbolOffset = palette.symbol !== 'none' ? 11 : 0;
    if (palette.symbol === 'check') {
      drawHandDrawnCheckmark(ctx, lx + 16, 0, 13, clamp(stampProgress * 1.35, 0, 1), '#fcf8ef');
    } else if (palette.symbol === 'cross') {
      drawHandDrawnCross(ctx, lx + 16, 0, 12, clamp(stampProgress * 1.35, 0, 1), '#fcf8ef');
    }

    ctx.fillStyle = palette.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, symbolOffset * 0.5, 0.5, pillW - 26);
    ctx.restore();
  }

  // 3. Título y subtítulo del lado A / B
  const titleY = panelY + imgH + 22;
  ctx.fillStyle = isLightPaper ? '#1e1610' : '#f8fafc';
  ctx.font = '800 18px "Georgia", serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(side.title, panelX + panelW * 0.5, titleY, panelW - 10);

  if (side.subtitle) {
    ctx.fillStyle = isLightPaper ? '#5c4732' : '#cbd5e1';
    ctx.font = '600 13px "Courier New", monospace';
    ctx.fillText(side.subtitle, panelX + panelW * 0.5, titleY + 23, panelW - 10);
  }

  ctx.restore();
}

export function renderVersusSplitBlock(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  config: DslVersusSplitConfig,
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

  const win = getNodeActiveShotWindow(node, scene);
  const elapsed = Math.max(0, timeSeconds - win.startAt);
  const kbProgress = clamp(elapsed / win.span, 0, 1);
  const dividerProgress = evaluateEasing('easeOutCubic', clamp((elapsed - 0.15) / 0.65, 0, 1));
  const vsPop = evaluateEasing('springBouncy', clamp((elapsed - 0.35) / 0.55, 0, 1));
  const leftStamp = clamp((elapsed - 0.45) / 0.55, 0, 1);
  const rightStamp = clamp((elapsed - 1.05) / 0.55, 0, 1);

  drawEditorialPaperPlate(ctx, w, h, {
    kicker: config.kicker || 'COMPARACIÓN DIRECTA',
    accentColor: '#2c4a3e',
    isSelected,
    isLightPaper,
    opacity
  });

  const padX = 22;
  const topY = -halfH + 42;
  const bottomY = halfH - 18;
  const panelH = bottomY - topY;
  const centerGap = 32;
  const panelW = (w - padX * 2 - centerGap) * 0.5;

  drawVersusPanel(
    ctx,
    config.left,
    -halfW + padX,
    topY,
    panelW,
    panelH,
    `${node.id}-vs-left`,
    node,
    scene,
    kbProgress,
    leftStamp,
    isLightPaper,
    opacity
  );

  drawVersusPanel(
    ctx,
    config.right,
    centerGap * 0.5,
    topY,
    panelW,
    panelH,
    `${node.id}-vs-right`,
    node,
    scene,
    kbProgress,
    rightStamp,
    isLightPaper,
    opacity
  );

  // Línea divisoria punteada trazada a lápiz en el centro
  ctx.save();
  ctx.globalAlpha = opacity;
  if (dividerProgress > 0.01) {
    const lineEndY = lerp(topY + 4, bottomY - 8, dividerProgress);
    ctx.strokeStyle = isLightPaper ? 'rgba(92, 71, 50, 0.55)' : 'rgba(203, 213, 225, 0.45)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 6]);
    ctx.beginPath();
    ctx.moveTo(0, topY + 4);
    ctx.lineTo(0, lineEndY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Sello circular "VS" en el centro de la comparativa
  if (vsPop > 0.01) {
    const vsCy = topY + (panelH - 54) * 0.5;
    const vsR = 23;
    ctx.save();
    ctx.translate(0, vsCy);
    ctx.scale(vsPop, vsPop);

    ctx.fillStyle = isLightPaper ? '#fcf8ef' : '#0f172a';
    ctx.beginPath();
    ctx.arc(0, 0, vsR + 2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#2c4a3e';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, vsR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#a64b2a';
    ctx.font = '900 15px "Georgia", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText((config.vsLabel || 'VS').toUpperCase(), 0, 1);
    ctx.restore();
  }
  ctx.restore();
}
