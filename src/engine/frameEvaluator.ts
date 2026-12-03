/**
 * Responsabilidad Única: Evaluar de forma pura y determinista el estado completo
 * de un fotograma (nodos + cámara 2.5D + vista aérea de intro) para un instante `t`,
 * sirviendo como fuente única de verdad entre el visor en vivo y el exportador MP4.
 */

import { DslCanvasNode, DslScene } from '../dsl/dslTypes';
import { isSceneLightPaper } from './backgroundRenderer';
import { CameraState, evaluateCameraAtTime } from './cameraEvaluator';
import { applyIntroTourLandingVisuals } from './introTourEvaluator';
import { EvaluatedCanvasNode, evaluateNodesAtTime } from './nodeEvaluator';

export interface EvaluatedFrameState {
  evaluatedNodes: EvaluatedCanvasNode[];
  camera: CameraState;
}

export function evaluateSceneFrameAtTime(
  scene: DslScene,
  resolvedNodes: DslCanvasNode[],
  timeSeconds: number
): EvaluatedFrameState {
  const rawEvaluatedNodes = evaluateNodesAtTime(resolvedNodes, scene.timeline, timeSeconds);
  const camera = evaluateCameraAtTime(scene.cameraTrack, resolvedNodes, timeSeconds, {
    timeline: scene.timeline,
    evaluatedNodes: rawEvaluatedNodes,
    aspectRatio: scene.aspectRatio,
    isLightPaper: isSceneLightPaper(scene),
    duration: scene.duration,
    autoFillFrame: scene.autoFillFrame,
    introTour: scene.introTour,
    motionChoreography: scene.motionChoreography,
    fixedSubtitles: scene.fixedSubtitles
  });
  const evaluatedNodes = applyIntroTourLandingVisuals(
    rawEvaluatedNodes,
    camera,
    scene,
    timeSeconds
  );

  return {
    evaluatedNodes,
    camera
  };
}
