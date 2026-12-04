/**
 * Responsabilidad Única: Renderizar el bloque editorial `editorial-chart` (gráfico de curvas
 * suaves trazadas a tinta progresivamente o barras editoriales con achurado sobre papel
 * milimetrado vintage, leyenda compacta y etiqueta animada en el pico/cierre).
 */

import {
  DslCanvasNode,
  DslEditorialChartConfig,
  DslEditorialChartSeries,
  DslScene
} from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import { evaluateEasing } from './easings';
import { drawEditorialPaperPlate } from './editorialCardFrame';
import { buildSmoothCurveSamples, PlotRect, sampleSeriesRange } from './editorialChartMath';
import { getNodeActiveShotWindow } from './nodeTimingWindow';

const DEFAULT_SERIES_COLORS = ['#a64b2a', '#2c4a3e', '#b5832b'];

function drawCurveSeries(
  ctx: CanvasRenderingContext2D,
  series: DslEditorialChartSeries,
  color: string,
  plot: PlotRect,
  minV: number,
  maxV: number,
  drawProgress: number,
  isLightPaper: boolean,
  opacity: number
): void {
  const samples = buildSmoothCurveSamples(series.points, plot, minV, maxV);
  if (samples.length < 2 || drawProgress <= 0.01) return;

  const floatIdx = clamp(drawProgress, 0, 1) * (samples.length - 1);
  const fullCount = Math.floor(floatIdx);
  const frac = floatIdx - fullCount;
  const lastSample =
    fullCount < samples.length - 1
      ? {
          x: lerp(samples[fullCount].x, samples[fullCount + 1].x, frac),
          y: lerp(samples[fullCount].y, samples[fullCount + 1].y, frac)
        }
      : samples[samples.length - 1];

  ctx.save();
  // Área teñida muy suave bajo la curva
  ctx.beginPath();
  ctx.moveTo(samples[0].x, plot.y + plot.h);
  for (let i = 0; i <= fullCount; i++) {
    ctx.lineTo(samples[i].x, samples[i].y);
  }
  ctx.lineTo(lastSample.x, lastSample.y);
  ctx.lineTo(lastSample.x, plot.y + plot.h);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.globalAlpha = opacity * (isLightPaper ? 0.1 : 0.16);
  ctx.fill();

  // Trazo principal de tinta
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = color;
  ctx.lineWidth = 3.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (series.dashed) ctx.setLineDash([8, 6]);
  ctx.beginPath();
  ctx.moveTo(samples[0].x, samples[0].y);
  for (let i = 1; i <= fullCount; i++) {
    ctx.lineTo(samples[i].x, samples[i].y);
  }
  ctx.lineTo(lastSample.x, lastSample.y);
  ctx.stroke();
  ctx.setLineDash([]);

  // Punto vivo en la punta del trazado
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(lastSample.x, lastSample.y, 4.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isLightPaper ? '#fcf8ef' : '#0f172a';
  ctx.beginPath();
  ctx.arc(lastSample.x, lastSample.y, 2, 0, Math.PI * 2);
  ctx.fill();

  // Etiqueta flotante limpia en el punto pico o final una vez trazada la curva
  if (series.callout && drawProgress > 0.72) {
    const tagAlpha = clamp((drawProgress - 0.72) / 0.25, 0, 1);
    let anchor = samples[samples.length - 1];
    let peak = samples[0];
    for (const pt of samples) {
      if (pt.y < peak.y) peak = pt;
    }
    if (peak.y < anchor.y - 24) anchor = peak;

    ctx.globalAlpha = opacity * tagAlpha;
    ctx.font = '800 12px "Courier New", monospace';
    const tw = ctx.measureText(series.callout).width + 16;
    const th = 22;
    const tx = clamp(anchor.x - tw * 0.5, plot.x + 4, plot.x + plot.w - tw - 4);
    const ty = clamp(anchor.y - th - 10, plot.y + 2, plot.y + plot.h - th - 4);

    ctx.fillStyle = color;
    ctx.fillRect(tx, ty, tw, th);
    ctx.fillStyle = '#fcf8ef';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(series.callout, tx + tw * 0.5, ty + th * 0.5 + 0.5, tw - 6);
  }

  ctx.restore();
}

function drawBarSeries(
  ctx: CanvasRenderingContext2D,
  series: DslEditorialChartSeries,
  color: string,
  plot: PlotRect,
  minV: number,
  maxV: number,
  elapsed: number,
  isLightPaper: boolean,
  opacity: number
): void {
  const count = series.points.length;
  if (count === 0) return;
  const slotW = plot.w / count;
  const barW = Math.min(58, slotW * 0.58);

  ctx.save();
  for (let i = 0; i < count; i++) {
    const grow = evaluateEasing('easeOutCubic', clamp((elapsed - (0.2 + i * 0.16)) / 0.65, 0, 1));
    const norm = clamp((series.points[i] - minV) / Math.max(0.0001, maxV - minV), 0.04, 1);
    const bh = norm * plot.h * grow;
    const bx = plot.x + i * slotW + (slotW - barW) * 0.5;
    const by = plot.y + plot.h - bh;

    ctx.globalAlpha = opacity * 0.88;
    ctx.fillStyle = color;
    ctx.fillRect(bx, by, barW, bh);

    ctx.globalAlpha = opacity;
    ctx.strokeStyle = isLightPaper ? '#1e1610' : '#f8fafc';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(bx, by, barW, bh);

    if (grow > 0.6) {
      ctx.fillStyle = isLightPaper ? '#1e1610' : '#f8fafc';
      ctx.font = '800 13px "Courier New", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(String(Math.round(series.points[i])), bx + barW * 0.5, by - 5);
    }
  }
  ctx.restore();
}

export function renderEditorialChartBlock(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  config: DslEditorialChartConfig,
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
  const mainInk = isLightPaper ? '#1e1610' : '#f8fafc';
  const mutedInk = isLightPaper ? '#5c4732' : '#cbd5e1';

  const win = getNodeActiveShotWindow(node, scene);
  const elapsed = Math.max(0, timeSeconds - win.startAt);

  drawEditorialPaperPlate(ctx, w, h, {
    kicker: config.kicker || 'GRÁFICO DE COMPORTAMIENTO',
    accentColor: '#2c4a3e',
    isSelected,
    isLightPaper,
    opacity
  });

  ctx.save();
  ctx.globalAlpha = opacity;

  // Título y leyenda compacta superior
  let headerBottom = -halfH + 46;
  if (config.title && config.title.trim()) {
    ctx.fillStyle = mainInk;
    ctx.font = '800 19px "Georgia", serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(config.title.trim(), -halfW + 24, headerBottom, w * 0.58);
    headerBottom += 24;
  }

  // Leyenda arriba a la derecha
  const legendItems = config.series.slice(0, 3);
  let legX = halfW - 24;
  ctx.font = '700 11px "Courier New", monospace';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = legendItems.length - 1; i >= 0; i--) {
    const s = legendItems[i];
    const col = s.color || DEFAULT_SERIES_COLORS[i % DEFAULT_SERIES_COLORS.length];
    const tw = Math.min(140, ctx.measureText(s.label).width);
    ctx.fillStyle = mutedInk;
    ctx.fillText(s.label, legX, -halfH + 46, 140);
    ctx.fillStyle = col;
    ctx.fillRect(legX - tw - 14, -halfH + 41, 10, 10);
    legX -= tw + 26;
  }

  // Área de trazado con cuadrícula milimetrada sutil
  const plot: PlotRect = {
    x: -halfW + 56,
    y: headerBottom + 6,
    w: w - 84,
    h: halfH - 46 - (headerBottom + 6)
  };

  ctx.strokeStyle = isLightPaper ? 'rgba(130, 108, 76, 0.18)' : 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 1;
  for (let r = 0; r <= 4; r++) {
    const gy = plot.y + (plot.h * r) / 4;
    ctx.beginPath();
    ctx.moveTo(plot.x, gy);
    ctx.lineTo(plot.x + plot.w, gy);
    ctx.stroke();
  }

  // Ejes principales X e Y
  ctx.strokeStyle = isLightPaper ? '#3a2b1d' : '#cbd5e1';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(plot.x, plot.y - 4);
  ctx.lineTo(plot.x, plot.y + plot.h);
  ctx.lineTo(plot.x + plot.w + 4, plot.y + plot.h);
  ctx.stroke();

  // Etiquetas de ejes y ticks del eje X
  if (config.yLabel) {
    ctx.save();
    ctx.translate(plot.x - 32, plot.y + plot.h * 0.5);
    ctx.rotate(-Math.PI * 0.5);
    ctx.fillStyle = mutedInk;
    ctx.font = '700 11px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(config.yLabel, 0, 0, plot.h);
    ctx.restore();
  }

  const ticks = config.xTicks ?? [];
  if (ticks.length > 0) {
    ctx.fillStyle = mutedInk;
    ctx.font = '700 11px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i < ticks.length; i++) {
      const tx =
        config.mode === 'bars'
          ? plot.x + ((i + 0.5) / ticks.length) * plot.w
          : plot.x + (ticks.length === 1 ? 0.5 : i / (ticks.length - 1)) * plot.w;
      ctx.fillText(ticks[i], tx, plot.y + plot.h + 7, 70);
    }
  } else if (config.xLabel) {
    ctx.fillStyle = mutedInk;
    ctx.font = '700 11px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(config.xLabel, plot.x + plot.w * 0.5, plot.y + plot.h + 8, plot.w);
  }

  // Renderizado de series (barras o curvas progresivas escalonadas)
  const { min, max } = sampleSeriesRange(legendItems);
  if (config.mode === 'bars') {
    const first = legendItems[0];
    if (first) {
      drawBarSeries(
        ctx,
        first,
        first.color || '#2c4a3e',
        plot,
        min,
        max,
        elapsed,
        isLightPaper,
        opacity
      );
    }
  } else {
    for (let i = 0; i < legendItems.length; i++) {
      const s = legendItems[i];
      const col = s.color || DEFAULT_SERIES_COLORS[i % DEFAULT_SERIES_COLORS.length];
      const delay = 0.2 + i * 0.65;
      const drawP = evaluateEasing('easeOutCubic', clamp((elapsed - delay) / 1.45, 0, 1));
      drawCurveSeries(ctx, s, col, plot, min, max, drawP, isLightPaper, opacity);
    }
  }

  ctx.restore();
}
