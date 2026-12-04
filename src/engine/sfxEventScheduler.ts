/**
 * Responsabilidad Única: Planificar de forma 100% determinista los eventos de sonido Foley
 * (`pencil` al trazar la línea guía y `paper` al caer fotos o apilar recortes en `photoStack`),
 * con variación sutil de tono (±5%) y rotación sin repetir dos muestras seguidas.
 */

import { DslCanvasNode, DslScene } from '../dsl/dslTypes';
import { clamp } from '../shared/math';
import { getIntroTourWindow } from './introTourEvaluator';
import { computePhotoStackDropTimings } from './photoStackRenderer';

export type FoleyCategory = 'pencil' | 'paper';

export interface FoleySfxEvent {
  at: number;
  category: FoleyCategory;
  /** Semilla determinista para elegir muestra distinta a la anterior */
  sampleSeed: number;
  /** Factor de pitch/velocidad (ej. 0.95 a 1.05 para ±5%) */
  pitchRate: number;
  /** Escala relativa de volumen por tipo de evento */
  gainScale: number;
  /** Duración máxima deseada (ej. duración exacta del trazo de lápiz) con fade-out suave al final */
  maxDuration?: number;
  /** Fracción determinista 0..1 para variar el punto de inicio dentro de muestras largas de lápiz */
  sliceJitter?: number;
}

const IMAGE_DROP_ACTIONS = new Set([
  'popIn',
  'paperDrop',
  'slideInLeft',
  'slideInRight',
  'slideInUp',
  'slideInDown',
  'flipIn3D',
  'zoomIn',
  'bounceIn'
]);

const MIN_GAP_SAME_CATEGORY_SECONDS = 0.24;

/**
 * Elige un índice de muestra que nunca repite el inmediatamente anterior cuando hay ≥ 2 audios.
 */
export function pickNonRepeatingSampleIndex(
  sampleCount: number,
  seed: number,
  lastIndex: number
): number {
  if (sampleCount <= 1) return 0;
  let idx = Math.abs(seed) % sampleCount;
  if (idx === lastIndex) {
    idx = (idx + 1 + (Math.abs(seed >> 3) % (sampleCount - 1))) % sampleCount;
  }
  return idx;
}

/**
 * Extrae todos los disparos Foley sincronizados con el timeline actual (incluye `AUTOSYNC`).
 */
export function extractSceneFoleyEvents(scene: DslScene): FoleySfxEvent[] {
  const cfg = scene.foleySfx;
  if (!cfg?.enabled) return [];

  const pitchVar = clamp(cfg.pitchVariation ?? 0.05, 0, 0.15);
  const rawEvents: Array<{
    at: number;
    category: FoleyCategory;
    gainScale: number;
    maxDuration?: number;
  }> = [];

  const sortedCam = [...scene.cameraTrack].sort((a, b) => a.at - b.at);
  const tourWin = getIntroTourWindow(scene.introTour, sortedCam);
  const introEndAt = tourWin ? tourWin.endAt : 0;
  const firstPencilIndex = tourWin ? Math.max(1, tourWin.landingShotIndex + 1) : 1;

  // 1. Eventos de lápiz / marcador al trazar la línea guía entre nodos (jamás durante el vuelo aéreo)
  if (cfg.pencilOnTravel !== false && scene.motionChoreography?.showGuidePath) {
    const dynamicRhythm = Boolean(scene.motionChoreography?.dynamicRhythm);
    for (let i = firstPencilIndex; i < sortedCam.length; i++) {
      const prev = sortedCam[i - 1];
      const curr = sortedCam[i];
      if (curr.at < introEndAt - 0.05) continue;
      if (curr.transitionStyle === 'stack') continue;
      const dist = Math.hypot(
        (curr.x ?? 0) - (prev.x ?? 0),
        (curr.y ?? 0) - (prev.y ?? 0)
      );
      if (dist >= 110 || curr.action === 'focusOn') {
        const isZigzagChapter = curr.transitionStyle === 'chapter-zigzag';
        const isWhip =
          !isZigzagChapter &&
          (curr.speedPreset === 'whip' ||
            curr.easing === 'whipPan' ||
            (dynamicRhythm && (i % 4 === 0 || dist > 1650)));
        const baseDur = Math.max(0.35, curr.duration || 1.1);
        const travelDur = isZigzagChapter
          ? Math.max(2.1, baseDur)
          : isWhip
            ? Math.max(0.35, baseDur * 0.62)
            : baseDur;
        rawEvents.push({
          at: Math.max(0.05, curr.at + 0.03),
          category: 'pencil',
          gainScale: isZigzagChapter ? 1.04 : 0.95,
          maxDuration: Number(
            clamp(travelDur, isZigzagChapter ? 1.9 : 0.45, isZigzagChapter ? 2.55 : 2.2).toFixed(2)
          )
        });
      }
    }
  }

  // 2. Eventos de hoja / tarjeta deslizándose al entrar fotos o caer imágenes de una pila (tras aterrizar)
  if (cfg.paperOnDrop !== false) {
    const imageNodesById = new Map<string, DslCanvasNode>();
    for (const node of scene.nodes) {
      if (node.type === 'image') {
        imageNodesById.set(node.id, node);
      }
    }

    const handledBaseNodes = new Set<string>();
    const sortedTimeline = [...scene.timeline].sort((a, b) => a.at - b.at);
    for (const act of sortedTimeline) {
      if (!IMAGE_DROP_ACTIONS.has(act.action)) continue;
      if (!imageNodesById.has(act.targetId) || handledBaseNodes.has(act.targetId)) continue;
      handledBaseNodes.add(act.targetId);
      if (act.at < introEndAt - 0.05) continue;
      rawEvents.push({
        at: Math.max(0.05, act.at + 0.05),
        category: 'paper',
        gainScale: act.action === 'paperDrop' ? 1.08 : 0.95
      });
    }

    for (const node of imageNodesById.values()) {
      if (!node.photoStack || node.photoStack.length === 0) continue;
      const drops = computePhotoStackDropTimings(node, scene);
      for (const drop of drops) {
        if (drop.dropAt < introEndAt - 0.05) continue;
        rawEvents.push({
          at: Math.max(0.05, drop.dropAt + 0.03),
          category: 'paper',
          gainScale: 1.06
        });
      }
    }
  }

  rawEvents.sort((a, b) => a.at - b.at);

  const filtered: FoleySfxEvent[] = [];
  const lastAtByCat: Record<FoleyCategory, number> = { pencil: -10, paper: -10 };

  for (let i = 0; i < rawEvents.length; i++) {
    const ev = rawEvents[i];
    if (ev.at > scene.duration - 0.08) continue;
    if (ev.at - lastAtByCat[ev.category] < MIN_GAP_SAME_CATEGORY_SECONDS) continue;
    lastAtByCat[ev.category] = ev.at;

    // Hash determinista para variación de pitch (±5%) y tramo inicial reproducible entre vista previa y MP4
    const hashUnit = deterministicHashUnit(i * 31 + Math.round(ev.at * 100) + (ev.category === 'pencil' ? 7 : 19));
    const sliceJitter = deterministicHashUnit(i * 97 + Math.round(ev.at * 131) + 43);
    const pitchRate = Number((1 + (hashUnit * 2 - 1) * pitchVar).toFixed(4));

    filtered.push({
      at: Number(ev.at.toFixed(3)),
      category: ev.category,
      sampleSeed: Math.floor(hashUnit * 9973) + i,
      pitchRate,
      gainScale: ev.gainScale,
      maxDuration: ev.maxDuration,
      sliceJitter
    });
  }

  return filtered;
}

function deterministicHashUnit(seed: number): number {
  let x = (seed ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967295;
}
