/**
 * Responsabilidad Única: Alinear los eventos `WordBoundary` crudos de `edge-tts` (ajustados por
 * recorte de silencio inicial y reescrituras fonéticas del TTS como `vitamina, Ce,` → `vitamina C`)
 * con los índices exactos `[cs, ce]` del texto visible del subtítulo y los tiempos absolutos del WAV.
 */

import { DslSegmentWordTimings, DslWordTiming } from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import { stripHighlightMarkup } from './keywordHighlightHelper';
import { RetimedSceneWindow, SceneNarrationSegment } from './narrationExtractor';

export interface RawWordBoundary {
  text: string;
  /** Inicio relativo al audio crudo o recortado (segundos) */
  startSec: number;
  /** Fin relativo al audio crudo o recortado (segundos) */
  endSec: number;
}

interface VisibleToken {
  raw: string;
  norm: string;
  charStart: number;
  charEnd: number;
}

const PHONETIC_LETTER_TO_CHAR: Record<string, string> = {
  ce: 'c',
  ka: 'k',
  be: 'b',
  de: 'd',
  efe: 'f',
  ge: 'g',
  hache: 'h',
  jota: 'j',
  ele: 'l',
  eme: 'm',
  ene: 'n',
  pe: 'p',
  cu: 'q',
  erre: 'r',
  ese: 's',
  te: 't',
  uve: 'v',
  equis: 'x',
  zeta: 'z',
  i: 'y'
};

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function normalizeAlignmentWord(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function tokenizeVisibleText(plainText: string): VisibleToken[] {
  const tokens: VisibleToken[] = [];
  const re = /[\p{L}\p{N}]+/gu;
  let match: RegExpExecArray | null;
  while ((match = re.exec(plainText)) !== null) {
    const raw = match[0];
    const norm = normalizeAlignmentWord(raw);
    if (!norm) continue;
    tokens.push({
      raw,
      norm,
      charStart: match.index,
      charEnd: match.index + raw.length
    });
  }
  return tokens;
}

function wordsMatch(visibleNorm: string, spokenNorm: string): boolean {
  if (!visibleNorm || !spokenNorm) return false;
  if (visibleNorm === spokenNorm) return true;
  if (PHONETIC_LETTER_TO_CHAR[spokenNorm] === visibleNorm) return true;
  if (visibleNorm.length >= 4 && spokenNorm.length >= 4) {
    if (visibleNorm.startsWith(spokenNorm) || spokenNorm.startsWith(visibleNorm)) return true;
  }
  return false;
}

/**
 * Desplaza los tiempos crudos de `edge-tts` restando el silencio inicial recortado por
 * `analyzeAndTrimSpeechBuffer`, para que coincidan al milisegundo con el PCM ensamblado en el WAV.
 */
export function adjustWordBoundariesForLeadingTrim(
  rawWords: Array<{ text: string; startMs: number; durationMs: number }>,
  trimmedLeadingSeconds: number,
  spokenDurationSeconds: number
): RawWordBoundary[] {
  const lead = Math.max(0, trimmedLeadingSeconds || 0);
  const maxEnd = Math.max(0.1, spokenDurationSeconds);
  const out: RawWordBoundary[] = [];

  for (const w of rawWords) {
    const text = (w.text || '').trim();
    if (!text) continue;
    const rawStart = Math.max(0, (w.startMs || 0) / 1000);
    const rawEnd = Math.max(rawStart + 0.03, rawStart + Math.max(10, w.durationMs || 60) / 1000);
    const startSec = clamp(rawStart - lead, 0, Math.max(0, maxEnd - 0.03));
    const endSec = clamp(rawEnd - lead, startSec + 0.03, maxEnd);
    out.push({ text, startSec: round3(startSec), endSec: round3(endSec) });
  }

  return out;
}

/**
 * Alinea las palabras habladas (`clipWords`) sobre el texto visible limpio (`plainText`),
 * resolviendo expansiones fonéticas (`Ce → C`, `L D L → LDL`) e interpolando suavemente
 * cualquier palabra no emparejada para garantizar un flujo monótono sin saltos.
 */
export function alignWordBoundariesToVisibleText(
  rawVisibleText: string,
  clipWords: RawWordBoundary[],
  absoluteStartSec: number,
  clipDurationSec: number
): DslWordTiming[] {
  const plainText = stripHighlightMarkup(rawVisibleText).replace(/\s+/g, ' ').trim();
  const visible = tokenizeVisibleText(plainText);
  if (visible.length === 0 || clipWords.length === 0) return [];

  const spokenNorms = clipWords.map((cw) => normalizeAlignmentWord(cw.text));
  const matched: Array<{ start: number; end: number } | null> = new Array(visible.length).fill(null);

  let sCursor = 0;
  for (let vIdx = 0; vIdx < visible.length; vIdx++) {
    const vNorm = visible[vIdx].norm;
    let found = false;

    // 1. Coincidencia directa o fonética en ventana corta hacia adelante
    const lookaheadEnd = Math.min(clipWords.length, sCursor + 5);
    for (let sIdx = sCursor; sIdx < lookaheadEnd; sIdx++) {
      if (wordsMatch(vNorm, spokenNorms[sIdx])) {
        matched[vIdx] = {
          start: clipWords[sIdx].startSec,
          end: clipWords[sIdx].endSec
        };
        sCursor = sIdx + 1;
        found = true;
        break;
      }
    }
    if (found) continue;

    // 2. Siglas deletreadas en varias palabras por el TTS (ej. "L", "D", "L" -> "ldl")
    if (vNorm.length >= 2 && vNorm.length <= 5 && sCursor < clipWords.length) {
      let combined = '';
      for (let len = 1; len <= Math.min(5, clipWords.length - sCursor); len++) {
        const piece = spokenNorms[sCursor + len - 1];
        combined += PHONETIC_LETTER_TO_CHAR[piece] || piece;
        if (combined === vNorm) {
          matched[vIdx] = {
            start: clipWords[sCursor].startSec,
            end: clipWords[sCursor + len - 1].endSec
          };
          sCursor += len;
          break;
        }
      }
    }
  }

  // 3. Interpolar monótonamente las palabras visibles que no tuvieron match directo
  const result: DslWordTiming[] = [];
  for (let i = 0; i < visible.length; i++) {
    let startRel = matched[i]?.start;
    let endRel = matched[i]?.end;

    if (startRel === undefined || endRel === undefined) {
      let prevIdx = i - 1;
      while (prevIdx >= 0 && !matched[prevIdx]) prevIdx--;
      let nextIdx = i + 1;
      while (nextIdx < visible.length && !matched[nextIdx]) nextIdx++;

      const prevTime = prevIdx >= 0 ? matched[prevIdx]!.end : 0;
      const nextTime = nextIdx < visible.length ? matched[nextIdx]!.start : clipDurationSec;
      const spanSteps = Math.max(1, nextIdx - prevIdx);
      const t0 = (i - prevIdx - 1) / spanSteps;
      const t1 = (i - prevIdx) / spanSteps;
      startRel = lerp(prevTime, Math.max(prevTime, nextTime), clamp(t0, 0, 1));
      endRel = lerp(prevTime, Math.max(prevTime + 0.04, nextTime), clamp(t1, 0, 1));
    }

    const absStart = round3(absoluteStartSec + Math.max(0, startRel));
    const absEnd = round3(Math.max(absStart + 0.03, absoluteStartSec + Math.max(startRel, endRel)));
    result.push({
      w: visible[i].norm,
      s: absStart,
      e: absEnd,
      cs: visible[i].charStart,
      ce: visible[i].charEnd
    });
  }

  return result;
}

/**
 * Construye o combina las marcas temporales por palabra de toda la escena tras ensamblar el WAV,
 * preservando (y desplazando si aplica) los segmentos previos cuando se parchean solo unos nodos.
 */
export function buildSceneWordTimingsFromClips(
  segments: SceneNarrationSegment[],
  clips: Array<{ durationSeconds: number; wordBoundaries?: RawWordBoundary[] }>,
  actualStartOffsets: number[],
  existingWordTimings?: DslSegmentWordTimings[],
  retimedWindows?: RetimedSceneWindow[]
): DslSegmentWordTimings[] {
  const byNodeId = new Map<string, DslSegmentWordTimings>();

  // Preservar timings previos de escenas no regeneradas, ajustando su desplazamiento si hubo AUTOSYNC
  if (existingWordTimings && existingWordTimings.length > 0) {
    const lastWin =
      retimedWindows && retimedWindows.length > 0
        ? retimedWindows[retimedWindows.length - 1]
        : null;
    const tailShift = lastWin ? lastWin.newEnd - lastWin.oldEnd : 0;

    for (const prev of existingWordTimings) {
      if (!prev.subtitleNodeId || !Array.isArray(prev.words) || prev.words.length === 0) continue;
      if (Math.abs(tailShift) > 0.005 && lastWin) {
        const firstStart = prev.words[0].s;
        const shifted =
          firstStart >= lastWin.oldEnd - 0.05
            ? prev.words.map((w) => ({
                ...w,
                s: round3(Math.max(0, w.s + tailShift)),
                e: round3(Math.max(0.03, w.e + tailShift))
              }))
            : prev.words;
        byNodeId.set(prev.subtitleNodeId, { subtitleNodeId: prev.subtitleNodeId, words: shifted });
      } else {
        byNodeId.set(prev.subtitleNodeId, prev);
      }
    }
  }

  // Sobrescribir con los timings exactos recién sintetizados
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const clip = clips[i];
    if (!seg.subtitleNodeId || !clip?.wordBoundaries || clip.wordBoundaries.length === 0) {
      continue;
    }
    const startSec = actualStartOffsets[i] ?? seg.startAt;
    const aligned = alignWordBoundariesToVisibleText(
      seg.text,
      clip.wordBoundaries,
      startSec,
      clip.durationSeconds
    );
    if (aligned.length > 0) {
      byNodeId.set(seg.subtitleNodeId, {
        subtitleNodeId: seg.subtitleNodeId,
        words: aligned
      });
    }
  }

  return Array.from(byNodeId.values());
}
