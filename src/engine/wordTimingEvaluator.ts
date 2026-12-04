/**
 * Responsabilidad Única: Evaluar en O(log W) las marcas temporales reales por palabra (`WordBoundary`)
 * de una escena para sincronizar al milisegundo:
 *   1) el presupuesto de caracteres (`charBudget`) del subtítulo fijo y del resaltador orgánico;
 *   2) el instante exacto de caída de fotos en `photoStack` mediante `triggerWord`.
 */

import { DslScene, DslSegmentWordTimings, DslWordTiming } from '../dsl/dslTypes';
import { clamp, lerp } from '../shared/math';
import { stripHighlightMarkup } from './keywordHighlightHelper';
import { normalizeAlignmentWord } from './wordTimingAligner';

interface SceneWordIndex {
  wordTimingsRef: DslSegmentWordTimings[];
  byNodeId: Map<string, DslWordTiming[]>;
}

const sceneWordIndexCache = new WeakMap<DslScene, SceneWordIndex>();

function getSceneWordIndex(scene: DslScene): SceneWordIndex | null {
  const timings = scene.audioTrack?.wordTimings;
  if (!timings || timings.length === 0) return null;

  const cached = sceneWordIndexCache.get(scene);
  if (cached && cached.wordTimingsRef === timings) {
    return cached;
  }

  const byNodeId = new Map<string, DslWordTiming[]>();
  for (const seg of timings) {
    if (seg.subtitleNodeId && Array.isArray(seg.words) && seg.words.length > 0) {
      byNodeId.set(seg.subtitleNodeId, seg.words);
    }
  }

  const index: SceneWordIndex = { wordTimingsRef: timings, byNodeId };
  sceneWordIndexCache.set(scene, index);
  return index;
}

/** Devuelve el arreglo de `DslWordTiming` de un nodo de narración si existe `WordBoundary`. */
export function getSegmentWordTimings(
  scene: DslScene,
  subtitleNodeId: string | undefined
): DslWordTiming[] | null {
  if (!subtitleNodeId) return null;
  const idx = getSceneWordIndex(scene);
  if (!idx) return null;
  const words = idx.byNodeId.get(subtitleNodeId);
  return words && words.length > 0 ? words : null;
}

/**
 * Calcula el presupuesto exacto de caracteres visibles (`0..totalPlainChars`) en `timeSeconds`
 * usando los timestamps reales por palabra. Avanza suavemente dentro de cada palabra hablada
 * y hace pausa natural entre palabras cuando Juana respira.
 */
export function computeWordSyncedCharBudget(
  words: DslWordTiming[],
  totalPlainChars: number,
  timeSeconds: number
): number {
  if (words.length === 0 || totalPlainChars <= 0) return totalPlainChars;

  if (timeSeconds <= words[0].s) {
    return Math.min(totalPlainChars, Math.max(1, Math.min(3, words[0].cs + 1)));
  }

  const last = words[words.length - 1];
  if (timeSeconds >= last.e) {
    return totalPlainChars;
  }

  let lo = 0;
  let hi = words.length - 1;
  let idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].s <= timeSeconds) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const w = words[idx];
  if (timeSeconds >= w.e) {
    const nextStart = idx + 1 < words.length ? words[idx + 1].cs : totalPlainChars;
    return clamp(Math.min(nextStart, w.ce + 1), 1, totalPlainChars);
  }

  const span = Math.max(0.025, w.e - w.s);
  const wordProgress = clamp((timeSeconds - w.s) / span, 0, 1);
  const charPos = Math.round(lerp(w.cs, w.ce, wordProgress));
  return clamp(Math.max(1, charPos), 1, totalPlainChars);
}

function tokenMatchesTrigger(wordNorm: string, triggerNorm: string): boolean {
  if (!wordNorm || !triggerNorm) return false;
  if (wordNorm === triggerNorm) return true;
  // Tolerar singular/plural y raíces cercanas (ej. "zanahoria" <-> "zanahorias")
  if (triggerNorm.length >= 4 && wordNorm.startsWith(triggerNorm)) return true;
  if (wordNorm.length >= 4 && triggerNorm.startsWith(wordNorm)) return true;
  return false;
}

/**
 * Busca el segundo exacto en el que la voz pronuncia `triggerWord` (1 o varias palabras)
 * dentro de un segmento narrado, aplicando un ligero anticipo visual (`anticipationSec = 0.08s`)
 * para que el movimiento de caída de la foto aterrice justo sobre la sílaba hablada.
 */
export function findWordTriggerTimeInScene(
  scene: DslScene,
  subtitleNodeId: string | undefined,
  triggerWord: string | undefined,
  anticipationSec = 0.08
): number | null {
  if (!triggerWord || !triggerWord.trim()) return null;
  const triggerTokens = triggerWord
    .trim()
    .split(/\s+/)
    .map(normalizeAlignmentWord)
    .filter(Boolean);
  if (triggerTokens.length === 0) return null;

  const words = getSegmentWordTimings(scene, subtitleNodeId);
  if (!words) return null;

  for (let i = 0; i <= words.length - triggerTokens.length; i++) {
    let allMatch = true;
    for (let j = 0; j < triggerTokens.length; j++) {
      if (!tokenMatchesTrigger(words[i + j].w, triggerTokens[j])) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      return Math.max(0, Number((words[i].s - anticipationSec).toFixed(2)));
    }
  }

  return null;
}

/**
 * Estimación de respaldo (antes de sintetizar voz con `edge-tts`): devuelve la proporción `0..1`
 * aproximada donde aparece `triggerWord` dentro del texto de la narración.
 */
export function estimateTriggerWordRatioInText(
  narrationText: string | undefined,
  triggerWord: string | undefined
): number | null {
  if (!narrationText || !triggerWord) return null;
  const cleanText = normalizeForSubstringSearch(stripHighlightMarkup(narrationText));
  const cleanNeedle = normalizeForSubstringSearch(triggerWord);
  if (!cleanText || !cleanNeedle) return null;

  const pos = cleanText.indexOf(cleanNeedle);
  if (pos < 0) return null;
  return clamp(pos / Math.max(1, cleanText.length), 0.12, 0.88);
}

function normalizeForSubstringSearch(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
