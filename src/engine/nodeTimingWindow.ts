/**
 * Responsabilidad Única: Calcular y cachear en O(1) (mediante WeakMap) la ventana temporal
 * activa `[startAt, endAt]` de cada nodo dentro de la escena, respetando `introTour`,
 * separadores `chapter-zigzag` y re-sincronización `AUTOSYNC`.
 */

import { DslCanvasNode, DslScene } from '../dsl/dslTypes';
import { getIntroTourWindow } from './introTourEvaluator';

export interface NodeShotWindow {
  startAt: number;
  endAt: number;
  span: number;
}

interface SceneTimingIndex {
  timelineLength: number;
  cameraLength: number;
  duration: number;
  sortedCam: DslScene['cameraTrack'];
  firstEnterByNodeId: Map<string, number>;
  windowByNode: WeakMap<DslCanvasNode, NodeShotWindow>;
}

const sceneTimingCache = new WeakMap<DslScene, SceneTimingIndex>();

function getSceneTimingIndex(scene: DslScene): SceneTimingIndex {
  const cached = sceneTimingCache.get(scene);
  if (
    cached &&
    cached.timelineLength === scene.timeline.length &&
    cached.cameraLength === scene.cameraTrack.length &&
    cached.duration === scene.duration
  ) {
    return cached;
  }

  const firstEnterByNodeId = new Map<string, number>();
  for (let i = 0; i < scene.timeline.length; i++) {
    const act = scene.timeline[i];
    const prev = firstEnterByNodeId.get(act.targetId);
    if (prev === undefined || act.at < prev) {
      firstEnterByNodeId.set(act.targetId, act.at);
    }
  }

  const sortedCam = [...scene.cameraTrack].sort((a, b) => a.at - b.at);
  const index: SceneTimingIndex = {
    timelineLength: scene.timeline.length,
    cameraLength: scene.cameraTrack.length,
    duration: scene.duration,
    sortedCam,
    firstEnterByNodeId,
    windowByNode: new WeakMap()
  };
  sceneTimingCache.set(scene, index);
  return index;
}

/**
 * Devuelve la ventana temporal activa `[startAt, endAt]` de un nodo en O(1) amortizado.
 */
export function getNodeActiveShotWindow(node: DslCanvasNode, scene: DslScene): NodeShotWindow {
  const index = getSceneTimingIndex(scene);
  const cached = index.windowByNode.get(node);
  if (cached) return cached;

  const firstEnterAt = index.firstEnterByNodeId.get(node.id) ?? null;
  const sortedCam = index.sortedCam;
  let shotStart = firstEnterAt ?? 0;
  let shotEnd = scene.duration;

  if (sortedCam.length > 0) {
    const refT = (firstEnterAt ?? 0) + 0.2;
    let matchedIdx = 0;
    for (let i = 0; i < sortedCam.length; i++) {
      if (sortedCam[i].at <= refT) {
        matchedIdx = i;
      } else {
        break;
      }
    }
    shotStart = sortedCam[matchedIdx].at;
    shotEnd = matchedIdx + 1 < sortedCam.length ? sortedCam[matchedIdx + 1].at : scene.duration;
  }

  const tourWin = getIntroTourWindow(scene.introTour, sortedCam);
  if (tourWin && shotStart < tourWin.endAt) {
    shotStart = tourWin.endAt;
  }

  const startAt =
    firstEnterAt !== null && firstEnterAt > shotStart + 0.25
      ? Math.min(shotEnd - 0.8, firstEnterAt)
      : shotStart;
  const span = Math.max(1.8, shotEnd - startAt);
  const win: NodeShotWindow = { startAt, endAt: shotEnd, span };
  index.windowByNode.set(node, win);
  return win;
}
