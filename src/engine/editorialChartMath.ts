/**
 * Responsabilidad Única: Calcular rangos numéricos y muestreo suave de curvas (Catmull-Rom)
 * en coordenadas de gráfico editorial, 100% puro y desacoplado del dibujado en Canvas 2D.
 */

import { DslEditorialChartSeries } from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';

export interface PlotRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ChartSamplePoint {
  x: number;
  y: number;
  value: number;
}

export function sampleSeriesRange(series: DslEditorialChartSeries[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const s of series) {
    for (const v of s.points) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: 0, max: 100 };
  const lo = Math.min(0, min);
  const hi = max <= lo ? lo + 10 : max * 1.12;
  return { min: lo, max: hi };
}

export function buildSmoothCurveSamples(
  points: number[],
  plot: PlotRect,
  minV: number,
  maxV: number,
  samplesPerSeg = 14
): ChartSamplePoint[] {
  if (points.length === 0) return [];
  const coords: ChartSamplePoint[] = points.map((v, idx) => {
    const t = points.length === 1 ? 0.5 : idx / (points.length - 1);
    const normY = clamp((v - minV) / Math.max(0.0001, maxV - minV), 0, 1);
    return {
      x: plot.x + t * plot.w,
      y: plot.y + plot.h - normY * plot.h,
      value: v
    };
  });
  if (coords.length <= 2) return coords;

  const out: ChartSamplePoint[] = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];

    for (let s = 0; s < samplesPerSeg; s++) {
      const t = s / samplesPerSeg;
      const t2 = t * t;
      const t3 = t2 * t;
      const x =
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);
      const rawY =
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);
      out.push({
        x,
        y: clamp(rawY, plot.y + 4, plot.y + plot.h - 2),
        value: lerp(p1.value, p2.value, t)
      });
    }
  }
  out.push(coords[coords.length - 1]);
  return out;
}
