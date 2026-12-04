/**
 * Responsabilidad Única: Evaluar y dibujar el cuadro editorial clásico de subtítulos
 * (`editorial-paper`: papel crema, sombra cálida, barra lateral de tinta, resaltador orgánico
 * de palabras clave `*palabra*` y escritura progresiva letra por letra) fijado en pantalla
 * (*screen-space*) durante todo el video, incluido plano general, zoom inicial y resumen final.
 */

import {
  DslCameraKeyframe,
  DslCanvasNode,
  DslFixedSubtitlesConfig,
  DslScene,
  DslSegmentWordTimings,
  DslTimelineAction,
  YouTubeAspectPreset
} from '../dsl/dslTypes';
import { clamp } from '../shared/math';
import { isSceneLightPaper } from './backgroundRenderer';
import {
  drawOrganicHighlightStroke,
  HighlightCharRange,
  LineHighlightSpan,
  mapHighlightRangesToLines,
  parseHighlightedText
} from './keywordHighlightHelper';
import { extractSceneNarrationSegments } from './narrationExtractor';
import { fitTextToBox, measureTextWidth } from './textMeasure';
import {
  computeWordSyncedCharBudget,
  getSegmentWordTimings
} from './wordTimingEvaluator';
import { ComputedYouTubeFrameRect } from './youtubeFrameOverlay';

export interface ActiveFixedSubtitle {
  text: string;
  ranges: HighlightCharRange[];
  opacity: number;
  /** Progreso 0..1 del efecto máquina de escribir (letra por letra) */
  revealProgress: number;
  /** Si existe `WordBoundary`, cantidad exacta de caracteres hablados en `plainText` */
  syncedPlainCharCount?: number;
  accentColor: string;
  segmentIndex: number;
}

interface CompiledSubtitleCue {
  startAt: number;
  revealEndAt: number;
  endAt: number;
  text: string;
  ranges: HighlightCharRange[];
  accentColor: string;
  segmentIndex: number;
  subtitleNodeId?: string;
}

/** Margen lógico inferior reservado para el cuadro fijo (en espacio lógico 1600×900 o 900×1600) */
export function getFixedSubtitleBottomReserve(
  aspectRatio: YouTubeAspectPreset,
  config?: DslFixedSubtitlesConfig
): number {
  if (!config?.enabled) return 0;
  return aspectRatio === '9:16' ? 310 : 194;
}

/**
 * Indica si un nodo de narración larga (`editorial-paper`) debe ocultarse del lienzo
 * porque su texto ya se muestra en el cuadro fijo inferior.
 */
export function isCanvasNarrationCardHidden(
  node: DslCanvasNode,
  config?: DslFixedSubtitlesConfig
): boolean {
  return Boolean(
    config?.enabled &&
      config.hideCanvasNarrationCards !== false &&
      node.type === 'text' &&
      node.textVariant === 'editorial-paper'
  );
}

// Caché ligero por referencia de escena para evaluar subtítulos en O(log N) a 60 FPS
let cachedNodesRef: DslCanvasNode[] | null = null;
let cachedCameraRef: DslCameraKeyframe[] | null = null;
let cachedTimelineRef: DslTimelineAction[] | null = null;
let cachedWordTimingsRef: DslSegmentWordTimings[] | undefined = undefined;
let cachedLeadIn: number | null = null;
let cachedDuration: number | null = null;
let cachedCues: CompiledSubtitleCue[] = [];

function getCompiledSubtitleCues(scene: DslScene): CompiledSubtitleCue[] {
  const leadIn = Math.max(0, scene.fixedSubtitles?.introLeadInSeconds ?? 0.8);
  const wordTimingsRef = scene.audioTrack?.wordTimings;
  if (
    scene.nodes === cachedNodesRef &&
    scene.cameraTrack === cachedCameraRef &&
    scene.timeline === cachedTimelineRef &&
    wordTimingsRef === cachedWordTimingsRef &&
    leadIn === cachedLeadIn &&
    scene.duration === cachedDuration
  ) {
    return cachedCues;
  }

  const segments = extractSceneNarrationSegments(scene);
  const nodeMap = new Map(scene.nodes.map((n) => [n.id, n]));
  const typewriterByNode = new Map<string, DslTimelineAction>();
  for (const act of scene.timeline) {
    if (act.action === 'typewriter' && !typewriterByNode.has(act.targetId)) {
      typewriterByNode.set(act.targetId, act);
    }
  }

  const cues: CompiledSubtitleCue[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const srcNode = seg.subtitleNodeId ? nodeMap.get(seg.subtitleNodeId) : undefined;
    // Usar el texto crudo del nodo para preservar marcadores `*palabra clave*` (TTS recibe texto limpio)
    const rawSource = (srcNode?.text || seg.text || '').trim();
    const parsed = parseHighlightedText(rawSource, srcNode?.highlightWords);
    if (!parsed.plainText) continue;

    const tw = seg.subtitleNodeId ? typewriterByNode.get(seg.subtitleNodeId) : undefined;
    const defaultStart = seg.startAt + (i === 0 ? leadIn : 0.35);
    const speakStart =
      i === 0
        ? Math.max(defaultStart, tw ? tw.at : defaultStart)
        : tw
          ? Math.max(seg.startAt, tw.at)
          : defaultStart;

    const slotEnd = Math.max(speakStart + 0.9, seg.endAt - 0.14);
    const twDur = tw ? Math.max(1.2, tw.duration) : Math.max(2.2, (slotEnd - speakStart) * 0.72);
    const twEnd = speakStart + twDur;
    const isAutosyncedTw = tw !== undefined && seg.endAt - twEnd <= 1.25 && twEnd > speakStart + 0.5;
    let cueStart = speakStart;
    let cueEnd = isAutosyncedTw ? Math.min(slotEnd, twEnd + 0.24) : slotEnd;
    let revealEndAt = Math.min(cueEnd, twEnd);

    const segWords = getSegmentWordTimings(scene, seg.subtitleNodeId);
    if (segWords && segWords.length > 0) {
      const firstWordS = segWords[0].s;
      const lastWordE = segWords[segWords.length - 1].e;
      cueStart = Math.max(seg.startAt, Math.min(cueStart, firstWordS - 0.08));
      cueEnd = Math.min(slotEnd, Math.max(cueEnd, lastWordE + 0.2));
      revealEndAt = Math.min(cueEnd, Math.max(cueStart + 0.25, lastWordE));
    }

    cues.push({
      startAt: cueStart,
      revealEndAt,
      endAt: cueEnd,
      text: parsed.plainText,
      ranges: parsed.ranges,
      accentColor: srcNode?.color || '#2c4a3e',
      segmentIndex: seg.index,
      subtitleNodeId: seg.subtitleNodeId
    });
  }

  cachedNodesRef = scene.nodes;
  cachedCameraRef = scene.cameraTrack;
  cachedTimelineRef = scene.timeline;
  cachedWordTimingsRef = wordTimingsRef;
  cachedLeadIn = leadIn;
  cachedDuration = scene.duration;
  cachedCues = cues;
  return cues;
}

/**
 * Devuelve el cuadro de subtítulo activo, sus rangos resaltados y su progreso letra por letra.
 */
export function getActiveFixedSubtitleAtTime(
  scene: DslScene,
  timeSeconds: number
): ActiveFixedSubtitle | null {
  if (!scene.fixedSubtitles?.enabled) return null;
  const cues = getCompiledSubtitleCues(scene);
  if (cues.length === 0) return null;

  let lo = 0;
  let hi = cues.length - 1;
  let match: CompiledSubtitleCue | null = null;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid];
    if (timeSeconds < c.startAt) {
      hi = mid - 1;
    } else if (timeSeconds > c.endAt) {
      lo = mid + 1;
    } else {
      match = c;
      break;
    }
  }

  if (!match) return null;

  const fadeInDur = 0.16;
  const fadeOutDur = 0.14;
  const elapsed = timeSeconds - match.startAt;
  const remaining = match.endAt - timeSeconds;
  const opacity = Math.min(clamp(elapsed / fadeInDur, 0, 1), clamp(remaining / fadeOutDur, 0, 1));
  const revealSpan = Math.max(0.25, match.revealEndAt - match.startAt);
  const segWords = getSegmentWordTimings(scene, match.subtitleNodeId);
  let revealProgress = clamp(elapsed / revealSpan, 0, 1);
  let syncedPlainCharCount: number | undefined;

  if (segWords && segWords.length > 0) {
    syncedPlainCharCount = computeWordSyncedCharBudget(segWords, match.text.length, timeSeconds);
    revealProgress = clamp(syncedPlainCharCount / Math.max(1, match.text.length), 0, 1);
  }

  return {
    text: match.text,
    ranges: match.ranges,
    opacity,
    revealProgress,
    syncedPlainCharCount,
    accentColor: match.accentColor,
    segmentIndex: match.segmentIndex
  };
}

interface CachedFittedSubtitle {
  size: number;
  font: string;
  lines: string[];
  widestLine: number;
  lineSpans: LineHighlightSpan[];
}

let lastFittedKey = '';
let lastFittedResult: CachedFittedSubtitle | null = null;

function getCachedFittedSubtitle(
  text: string,
  ranges: HighlightCharRange[],
  baseFontSize: number,
  innerMaxW: number
): CachedFittedSubtitle {
  const rangesKey = ranges.map((r) => `${r.start}-${r.end}`).join(',');
  const key = `${text}|${rangesKey}|${baseFontSize}|${innerMaxW}`;
  if (key === lastFittedKey && lastFittedResult) {
    return lastFittedResult;
  }
  const fitted = fitTextToBox(
    text,
    (s) => `600 ${s}px "Georgia", "Inter", serif`,
    baseFontSize,
    innerMaxW,
    3,
    0.72
  );
  const widestLine = fitted.lines.reduce(
    (m, line) => Math.max(m, measureTextWidth(fitted.font, fitted.size, line)),
    0
  );
  const lineSpans = mapHighlightRangesToLines(text, fitted.lines, ranges);
  const result: CachedFittedSubtitle = { ...fitted, widestLine, lineSpans };
  lastFittedKey = key;
  lastFittedResult = result;
  return result;
}

/**
 * Dibuja el cuadro editorial clásico (`editorial-paper`) fijado abajo dentro de `ytFrame`,
 * revelando las letras con efecto `typewriter` y pintando resaltadores orgánicos detrás de `*palabras clave*`.
 */
export function renderFixedSubtitlesOverlay(
  ctx: CanvasRenderingContext2D,
  scene: DslScene,
  ytFrame: ComputedYouTubeFrameRect,
  timeSeconds: number,
  aspectRatio: YouTubeAspectPreset
): void {
  const active = getActiveFixedSubtitleAtTime(scene, timeSeconds);
  if (!active || active.opacity <= 0.01) return;

  const isVertical = aspectRatio === '9:16';
  const scale = ytFrame.scaleFactor;
  const isLightPaper = isSceneLightPaper(scene);
  const style = scene.fixedSubtitles?.style ?? 'editorial-cream';
  const highlightStyle = scene.fixedSubtitles?.highlightStyle ?? 'highlighter-yellow';

  const maxBoxW = isVertical ? 852 : 1360;
  const padX = isVertical ? 32 : 42;
  const padY = 20;
  const baseFontSize = isVertical ? 33 : 31;

  const fitted = getCachedFittedSubtitle(
    active.text,
    active.ranges,
    baseFontSize,
    Math.max(200, maxBoxW - padX * 2)
  );

  const lineHeight = fitted.size * 1.32;
  const logicalBoxW = Math.min(maxBoxW, Math.max(isVertical ? 500 : 680, fitted.widestLine + padX * 2));
  const logicalBoxH = Math.max(84, fitted.lines.length * lineHeight + padY * 2);

  const boxW = logicalBoxW * scale;
  const boxH = logicalBoxH * scale;
  const bottomSafePx = ytFrame.height * (isVertical ? 0.088 : 0.04);
  const centerX = ytFrame.centerX;
  const boxX = centerX - boxW * 0.5;
  const boxY = ytFrame.y + ytFrame.height - bottomSafePx - boxH;
  const accentInk = adaptVintageAccent(active.accentColor, isLightPaper);
  const isDarkCard = style === 'cinema-dark';

  ctx.save();
  ctx.globalAlpha = active.opacity;

  // 1. Sombra, cartulina crema (#fbf6eb), borde de archivo (#c8b79a) y barra izquierda de color
  if (isDarkCard) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
    ctx.fillRect(boxX + 6 * scale, boxY + 7 * scale, boxW, boxH);
    ctx.fillStyle = 'rgba(26, 20, 15, 0.92)';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = 'rgba(222, 198, 154, 0.48)';
    ctx.lineWidth = Math.max(1.2, 1.6 * scale);
    ctx.strokeRect(boxX, boxY, boxW, boxH);
    ctx.fillStyle = '#d4a359';
    ctx.fillRect(boxX, boxY, 8 * scale, boxH);
  } else {
    ctx.fillStyle = isLightPaper ? 'rgba(42, 28, 14, 0.22)' : 'rgba(0, 0, 0, 0.48)';
    ctx.fillRect(boxX + 6 * scale, boxY + 7 * scale, boxW, boxH);
    ctx.fillStyle = isLightPaper ? '#fbf6eb' : '#f3ead8';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = '#c8b79a';
    ctx.lineWidth = Math.max(1.2, 1.6 * scale);
    ctx.strokeRect(boxX, boxY, boxW, boxH);
    ctx.fillStyle = accentInk;
    ctx.fillRect(boxX, boxY, 8 * scale, boxH);
  }

  // 2. Calcular posiciones exactas de cada línea y pintar primero los resaltadores orgánicos detrás
  const totalChars = fitted.lines.reduce((acc, line) => acc + line.length, 0);
  const charBudget =
    active.syncedPlainCharCount !== undefined
      ? mapPlainCharCountToWrappedChars(active.text, fitted.lines, active.syncedPlainCharCount)
      : Math.max(1, Math.round(totalChars * active.revealProgress));
  const scaledFontSize = fitted.size * scale;
  const scaledLineH = lineHeight * scale;
  const firstLineY = boxY + padY * scale + scaledLineH * 0.5;

  ctx.font = `600 ${scaledFontSize}px "Georgia", "Inter", serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const lineLayouts = fitted.lines.map((fullLine, i) => {
    const fullLineW = ctx.measureText(fullLine).width;
    return {
      fullLine,
      lineLeftX: centerX - fullLineW * 0.5 + 3 * scale,
      lineCenterY: firstLineY + i * scaledLineH
    };
  });

  if (highlightStyle !== 'none' && fitted.lineSpans.length > 0) {
    const lineCharStarts: number[] = [];
    let accChars = 0;
    for (const l of fitted.lines) {
      lineCharStarts.push(accChars);
      accChars += l.length;
    }

    for (const span of fitted.lineSpans) {
      const ll = lineLayouts[span.lineIndex];
      if (!ll) continue;
      const typedInLine = clamp(charBudget - lineCharStarts[span.lineIndex], 0, ll.fullLine.length);
      const spanLen = Math.max(1, span.endInLine - span.startInLine);
      const sweepProgress = clamp((typedInLine - span.startInLine) / spanLen, 0, 1);
      if (sweepProgress <= 0.01) continue;

      const prefixW = ctx.measureText(ll.fullLine.slice(0, span.startInLine)).width;
      const wordW = ctx.measureText(ll.fullLine.slice(span.startInLine, span.endInLine)).width;

      drawOrganicHighlightStroke(
        ctx,
        ll.lineLeftX + prefixW,
        ll.lineCenterY,
        wordW,
        scaledFontSize,
        sweepProgress,
        highlightStyle,
        scale,
        active.segmentIndex * 7 + span.rangeIndex,
        isDarkCard
      );
    }
  }

  // 3. Escritura progresiva letra por letra encima del resaltador (sin saltos horizontales)
  ctx.fillStyle = isDarkCard ? '#fcf8ef' : '#1f1710';
  let remaining = charBudget;
  for (let i = 0; i < lineLayouts.length; i++) {
    if (remaining <= 0) break;
    const { fullLine, lineLeftX, lineCenterY } = lineLayouts[i];
    const visiblePart = remaining >= fullLine.length ? fullLine : fullLine.slice(0, remaining);
    remaining -= fullLine.length;
    ctx.fillText(visiblePart, lineLeftX, lineCenterY);
  }

  ctx.restore();
}

function mapPlainCharCountToWrappedChars(
  plainText: string,
  lines: string[],
  plainCharCount: number
): number {
  let cursor = 0;
  let wrappedCount = 0;
  for (const line of lines) {
    if (!line) continue;
    const foundAt = plainText.indexOf(line, cursor);
    const lineStart = foundAt >= 0 ? foundAt : cursor;
    const lineEnd = lineStart + line.length;
    if (plainCharCount <= lineStart) break;
    if (plainCharCount >= lineEnd) {
      wrappedCount += line.length;
    } else {
      wrappedCount += plainCharCount - lineStart;
      break;
    }
    cursor = lineEnd;
  }
  return Math.max(1, wrappedCount);
}

function adaptVintageAccent(rawColor: string | undefined, isLightPaper: boolean): string {
  if (!rawColor) return isLightPaper ? '#2c4a3e' : '#e0b354';
  if (!isLightPaper) return rawColor;
  const lower = rawColor.toLowerCase();
  if (['#38bdf8', '#22d3ee', '#06b6d4', '#60a5fa'].includes(lower)) return '#1d3557';
  if (['#facc15', '#fbbf24'].includes(lower)) return '#8c4a15';
  if (['#34d399', '#10b981'].includes(lower)) return '#26463b';
  if (['#818cf8', '#a855f7'].includes(lower)) return '#4a2545';
  if (['#f97316', '#f43f5e', '#ec4899'].includes(lower)) return '#8b261d';
  return rawColor;
}
