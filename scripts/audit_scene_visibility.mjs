#!/usr/bin/env node
/**
 * Auditor Determinista de Visibilidad, Encuadre y Completitud Escena por Escena
 * Uso:
 *   node scripts/audit_scene_visibility.mjs projects/<project-id>/scene.dsl.json [--allow-svg]
 *
 * Ejecuta el motor real de evaluación (`layoutResolver`, `sceneOverlapSolver`,
 * `nodeEvaluator`, `cameraEvaluator`, `narrationExtractor`) sobre CADA toma del video
 * (en 16:9, 9:16 y tras simular auto-sincronización de voz) y falla con código 1 si:
 *  1) Existe cualquier acción de timeline no soportada o `targetId` inexistente.
 *  2) Algún nodo nunca se vuelve visible (`opacity >= 0.9 && scale >= 0.85`) en todo el video.
 *  3) En alguna toma falta el título, falta la imagen o algún nodo del bloque queda oculto.
 *  4) Existe cualquier solapamiento entre nodos o desborde fuera de la pantalla (16:9 o 9:16).
 */

import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const args = process.argv.slice(2);
const sceneArg = args.find((a) => !a.startsWith('--'));
const allowSvg = args.includes('--allow-svg');

if (!sceneArg) {
  console.error(
    'Uso: npm run audit:scene -- projects/<project-id>/scene.dsl.json [--allow-svg]'
  );
  process.exit(1);
}

const scenePath = path.resolve(sceneArg);
if (!fs.existsSync(scenePath)) {
  console.error(`No se encontró el archivo: ${scenePath}`);
  process.exit(1);
}

const repoRoot = process.cwd();
const toPosix = (p) => p.replace(/\\/g, '/');

const runnerSource = `
import fs from 'node:fs';
import { resolveSceneLayout } from '${toPosix(path.join(repoRoot, 'src/dsl/layoutResolver.ts'))}';
import { resolveSceneOverlaps } from '${toPosix(path.join(repoRoot, 'src/engine/sceneOverlapSolver.ts'))}';
import { evaluateNodesAtTime } from '${toPosix(path.join(repoRoot, 'src/engine/nodeEvaluator.ts'))}';
import { evaluateCameraAtTime } from '${toPosix(path.join(repoRoot, 'src/engine/cameraEvaluator.ts'))}';
import { getLogicalViewportSize } from '${toPosix(path.join(repoRoot, 'src/engine/cameraAutoFramer.ts'))}';
import { isSceneLightPaper } from '${toPosix(path.join(repoRoot, 'src/engine/backgroundRenderer.ts'))}';
import { getActiveFixedSubtitleAtTime, getFixedSubtitleBottomReserve, isCanvasNarrationCardHidden } from '${toPosix(path.join(repoRoot, 'src/engine/fixedSubtitleRenderer.ts'))}';
import { getNodeLocalExtents } from '${toPosix(path.join(repoRoot, 'src/engine/nodeBounds.ts'))}';
import { extractSceneNarrationSegments, retimeSceneToSpokenDurations } from '${toPosix(path.join(repoRoot, 'src/engine/narrationExtractor.ts'))}';
import { degToRad } from '${toPosix(path.join(repoRoot, 'src/shared/math.ts'))}';

const SUPPORTED_ACTIONS = new Set([
  'popIn', 'popOut', 'fadeIn', 'bounceIn', 'zoomIn', 'paperDrop',
  'slideInLeft', 'slideInRight', 'slideInUp', 'slideInDown',
  'flipIn3D', 'unfoldWidth', 'blurFadeIn', 'spiralIn',
  'moveTo', 'rotateTo', 'scaleTo',
  'float', 'orbit', 'pendulum', 'neonFlicker', 'wiggle', 'pulse', 'spin',
  'typewriter'
]);

const CLUSTER_RADIUS_X = 980;
const CLUSTER_RADIUS_Y = 660;

function boxOverlapArea(a, b) {
  const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const oy = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return ox > 2 && oy > 2 ? ox * oy : 0;
}

function getWorldBox(item, isLightPaper) {
  const ext = getNodeLocalExtents(item.node, isLightPaper);
  const sx = item.scale * (item.scaleX ?? 1);
  const sy = item.scale * (item.scaleY ?? 1);
  const rad = degToRad(item.rotation);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corners = [
    [ext.left * sx, ext.top * sy],
    [ext.right * sx, ext.top * sy],
    [ext.right * sx, ext.bottom * sy],
    [ext.left * sx, ext.bottom * sy]
  ];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [lx, ly] of corners) {
    const wx = item.x + lx * cos - ly * sin;
    const wy = item.y + lx * sin + ly * cos;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
  }
  return { minX, maxX, minY, maxY };
}

function getMaxOverflowPx(item, cam, aspectRatio, isLightPaper, fixedSubtitles) {
  const { width: logicalW, height: logicalH } = getLogicalViewportSize(aspectRatio);
  const bottomSafeLimit = logicalH - getFixedSubtitleBottomReserve(aspectRatio, fixedSubtitles);
  const ext = getNodeLocalExtents(item.node, isLightPaper);
  const sx = item.scale * (item.scaleX ?? 1);
  const sy = item.scale * (item.scaleY ?? 1);
  const parallaxFactor = item.node.z * 0.1;
  const rx = item.x + (cam.x - item.x) * -parallaxFactor;
  const ry = item.y + (cam.y - item.y) * -parallaxFactor;
  const nRad = degToRad(item.rotation);
  const nCos = Math.cos(nRad);
  const nSin = Math.sin(nRad);
  const cRad = degToRad(-cam.rotation);
  const cCos = Math.cos(cRad);
  const cSin = Math.sin(cRad);
  const corners = [
    [ext.left * sx, ext.top * sy],
    [ext.right * sx, ext.top * sy],
    [ext.right * sx, ext.bottom * sy],
    [ext.left * sx, ext.bottom * sy]
  ];
  let maxOut = 0;
  for (const [lx, ly] of corners) {
    const wx = rx + lx * nCos - ly * nSin - cam.x;
    const wy = ry + lx * nSin + ly * nCos - cam.y;
    const cx = (wx * cCos - wy * cSin) * cam.zoom + logicalW * 0.5;
    const cy = (wx * cSin + wy * cCos) * cam.zoom + logicalH * 0.5;
    maxOut = Math.max(maxOut, -cx, cx - logicalW, -cy, cy - bottomSafeLimit);
  }
  return Math.max(0, maxOut);
}

function auditSinglePass(scene, label, allowSvgFlag) {
  const errors = [];
  const nodeMap = new Map(scene.nodes.map((n) => [n.id, n]));

  // 1. Verificar acciones válidas y targetIds existentes
  for (const act of scene.timeline) {
    if (!SUPPORTED_ACTIONS.has(act.action)) {
      errors.push(\`[\${label}] Acción no soportada "\${act.action}" en "\${act.id}" (target="\${act.targetId}")\`);
    }
    if (!nodeMap.has(act.targetId)) {
      errors.push(\`[\${label}] Acción "\${act.id}" apunta a targetId inexistente "\${act.targetId}"\`);
    }
  }
  for (const kf of scene.cameraTrack) {
    if (kf.targetId && !nodeMap.has(kf.targetId)) {
      errors.push(\`[\${label}] CameraKeyframe en t=\${kf.at}s apunta a targetId inexistente "\${kf.targetId}"\`);
    }
  }

  // 2. Verificar cero SVGs prohibidos (salvo --allow-svg)
  if (!allowSvgFlag) {
    const svgs = scene.nodes.filter((n) => n.type === 'svg');
    if (svgs.length > 0) {
      errors.push(\`[\${label}] Hay \${svgs.length} nodos SVG prohibidos: \${svgs.map((s) => s.id).join(', ')}\`);
    }
  }

  const resolvedNodes = resolveSceneOverlaps(scene, resolveSceneLayout(scene.nodes));
  const isLightPaper = isSceneLightPaper(scene);
  const sortedCam = [...scene.cameraTrack].sort((a, b) => a.at - b.at);
  const everVisible = new Set();

  let takesChecked = 0;
  let totalOverlaps = 0;
  let maxOverflow16 = 0;
  let maxOverflow9 = 0;

  for (let i = 0; i < sortedCam.length; i++) {
    const kf = sortedCam[i];
    const nextAt = i + 1 < sortedCam.length ? sortedCam[i + 1].at : scene.duration;
    const span = Math.max(0.4, nextAt - kf.at);
    // Evaluar en punto asentado (tras completar animaciones de entrada y transición de cámara)
    const sampleT = Math.min(nextAt - 0.15, kf.at + Math.max(kf.duration + 0.5, span * 0.58));
    if (sampleT < 0 || sampleT > scene.duration) continue;

    takesChecked++;
    const evaluated = evaluateNodesAtTime(resolvedNodes, scene.timeline, sampleT);
    const cam16 = evaluateCameraAtTime(scene.cameraTrack, resolvedNodes, sampleT, {
      timeline: scene.timeline,
      evaluatedNodes: evaluated,
      aspectRatio: '16:9',
      isLightPaper,
      duration: scene.duration,
      autoFillFrame: scene.autoFillFrame,
      motionChoreography: scene.motionChoreography,
      fixedSubtitles: scene.fixedSubtitles
    });
    const cam9 = evaluateCameraAtTime(scene.cameraTrack, resolvedNodes, sampleT, {
      timeline: scene.timeline,
      evaluatedNodes: evaluated,
      aspectRatio: '9:16',
      isLightPaper,
      duration: scene.duration,
      autoFillFrame: scene.autoFillFrame,
      motionChoreography: scene.motionChoreography,
      fixedSubtitles: scene.fixedSubtitles
    });

    const isVisible = (ev) =>
      ev.opacity >= 0.9 &&
      ev.scale >= 0.85 &&
      (ev.scaleX ?? 1) >= 0.85 &&
      (ev.scaleY ?? 1) >= 0.85;

    for (const ev of evaluated) {
      if (isVisible(ev)) {
        everVisible.add(ev.node.id);
      }
    }

    const isOverview = (kf.zoom ?? 1) < 0.45 && kf.action !== 'focusOn';
    if (isOverview) continue;

    // Nodos que pertenecen espacialmente a esta toma
    const anchorX = typeof kf.x === 'number' ? kf.x : cam16.x;
    const anchorY = typeof kf.y === 'number' ? kf.y : cam16.y;
    const cluster = evaluated.filter(
      (ev) =>
        Math.abs(ev.node.x - anchorX) <= CLUSTER_RADIUS_X &&
        Math.abs(ev.node.y - anchorY) <= CLUSTER_RADIUS_Y
    );

    const renderedCluster = cluster.filter(
      (ev) => !isCanvasNarrationCardHidden(ev.node, scene.fixedSubtitles)
    );
    const visibleInCluster = renderedCluster.filter((ev) => isVisible(ev));
    const hiddenInCluster = renderedCluster.filter((ev) => !isVisible(ev));

    for (const h of hiddenInCluster) {
      // Permitir si el nodo fue deliberadamente sacado con popOut antes de sampleT
      const poppedOut = scene.timeline.some(
        (a) => a.targetId === h.node.id && a.action === 'popOut' && a.at <= sampleT
      );
      if (!poppedOut) {
        errors.push(
          \`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): nodo "\${h.node.id}" (\${h.node.type}) INVISIBLE (opacity=\${h.opacity.toFixed(2)}, scale=\${h.scale.toFixed(2)})\`
        );
      }
    }

    const visibleVisuals = visibleInCluster.filter(
      (ev) =>
        ev.node.type === 'image' ||
        ev.node.type === 'editorial' ||
        (allowSvgFlag && ev.node.type === 'svg')
    );
    const visibleTexts = visibleInCluster.filter(
      (ev) => ev.node.type === 'text' && Boolean((ev.node.text || ev.node.label || '').trim())
    );
    const visibleTitles = visibleTexts.filter((ev) => ev.node.textVariant !== 'editorial-paper');
    const activeFixedSub = scene.fixedSubtitles?.enabled
      ? getActiveFixedSubtitleAtTime(scene, sampleT)
      : null;

    if (visibleVisuals.length === 0) {
      errors.push(\`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): SIN IMAGEN VISIBLE en pantalla\`);
    }
    if (scene.fixedSubtitles?.enabled && (!activeFixedSub || !activeFixedSub.text.trim())) {
      errors.push(\`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): SUBTÍTULO FIJO VACÍO en pantalla\`);
    }
    if (visibleTitles.length === 0 && visibleTexts.length === 0) {
      errors.push(\`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): SIN TÍTULO NI TEXTO VISIBLE en pantalla\`);
    } else if (
      renderedCluster.some((ev) => ev.node.type === 'text' && ev.node.textVariant !== 'editorial-paper') &&
      visibleTitles.length === 0
    ) {
      errors.push(\`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): TÍTULO INVISIBLE en pantalla\`);
    }

    // Verificar 0 solapamientos dentro de la toma
    const boxes = visibleInCluster.map((ev) => ({ ev, box: getWorldBox(ev, isLightPaper) }));
    for (let a = 0; a < boxes.length; a++) {
      for (let b = a + 1; b < boxes.length; b++) {
        if (boxes[a].ev.node.allowOverlap || boxes[b].ev.node.allowOverlap) continue;
        if (boxOverlapArea(boxes[a].box, boxes[b].box) > 0) {
          totalOverlaps++;
          errors.push(
            \`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): SOLAPAMIENTO entre "\${boxes[a].ev.node.id}" y "\${boxes[b].ev.node.id}"\`
          );
        }
      }
    }

    // Verificar continuidad de cámara tras el aterrizaje (cero saltos/glitches por guardFrameBounds)
    const settleProbeStart = kf.at + Math.min(span * 0.5, Math.max(0.35, kf.duration * 0.58));
    const settleProbeEnd = Math.min(nextAt - 0.12, settleProbeStart + 1.15);
    let prevSettledCam = null;
    for (let pt = settleProbeStart; pt <= settleProbeEnd; pt += 0.08) {
      const pEvs = evaluateNodesAtTime(resolvedNodes, scene.timeline, pt);
      const pCam = evaluateCameraAtTime(scene.cameraTrack, resolvedNodes, pt, {
        timeline: scene.timeline,
        evaluatedNodes: pEvs,
        aspectRatio: '16:9',
        isLightPaper,
        duration: scene.duration,
        autoFillFrame: scene.autoFillFrame,
        motionChoreography: scene.motionChoreography,
        fixedSubtitles: scene.fixedSubtitles
      });
      if (prevSettledCam && (pCam.travelProgress ?? 0) >= 0.999 && (prevSettledCam.travelProgress ?? 0) >= 0.999) {
        const jumpDist = Math.hypot(pCam.x - prevSettledCam.x, pCam.y - prevSettledCam.y);
        const jumpZoom = Math.abs(pCam.zoom - prevSettledCam.zoom);
        if (jumpDist > 12 || jumpZoom > 0.02) {
          errors.push(
            \`[\${label}] Toma #\${i + 1} (t=\${pt.toFixed(2)}s): GLITCH/SALTO DE CÁMARA asentada (Δpos=\${jumpDist.toFixed(0)}px, Δzoom=\${jumpZoom.toFixed(3)})\`
          );
          break;
        }
      }
      prevSettledCam = pCam;
    }

    // Verificar 0 desbordes de encuadre en 16:9 y 9:16 (respetando la franja de subtítulos fijos)
    for (const ev of visibleInCluster) {
      const out16 = getMaxOverflowPx(ev, cam16, '16:9', isLightPaper, scene.fixedSubtitles);
      const out9 = getMaxOverflowPx(ev, cam9, '9:16', isLightPaper, scene.fixedSubtitles);
      if (out16 > maxOverflow16) maxOverflow16 = out16;
      if (out9 > maxOverflow9) maxOverflow9 = out9;
      if (out16 > 2) {
        errors.push(
          \`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): DESBORDE 16:9 (\${out16.toFixed(1)}px) en "\${ev.node.id}"\`
        );
      }
      if (out9 > 2) {
        errors.push(
          \`[\${label}] Toma #\${i + 1} (t=\${sampleT.toFixed(2)}s): DESBORDE 9:16 (\${out9.toFixed(1)}px) en "\${ev.node.id}"\`
        );
      }
    }
  }

  // 3. Verificar que ningún nodo del proyecto sea un "fantasma" permanentemente invisible
  for (const node of scene.nodes) {
    if (!everVisible.has(node.id)) {
      errors.push(\`[\${label}] Nodo huérfano SIEMPRE INVISIBLE en todo el video: "\${node.id}" (\${node.type})\`);
    }
  }

  return {
    takesChecked,
    totalNodes: scene.nodes.length,
    visibleNodesCount: everVisible.size,
    totalOverlaps,
    maxOverflow16,
    maxOverflow9,
    errors
  };
}

export function runAudit(sceneFilePath, allowSvgFlag) {
  const scene = JSON.parse(fs.readFileSync(sceneFilePath, 'utf8'));
  const baseRes = auditSinglePass(scene, 'BASE', allowSvgFlag);

  // Simular también re-sincronización de voz con duraciones habladas variables (3.5s a 10.5s)
  const segments = extractSceneNarrationSegments(scene);
  let retimeRes = null;
  if (segments.length > 0) {
    const simulatedDurations = segments.map((s, idx) => {
      const words = s.text.split(/\\s+/).filter(Boolean).length;
      return Math.max(3.2, Number((words / 2.6 + (idx % 3) * 0.45).toFixed(2)));
    });
    const retimed = retimeSceneToSpokenDurations(scene, segments, simulatedDurations, 0.5);
    retimeRes = auditSinglePass(retimed.updatedScene, 'AUTOSYNC', allowSvgFlag);
  }

  return { baseRes, retimeRes, version: scene.version, duration: scene.duration };
}
`;

async function main() {
  const built = await esbuild.build({
    stdin: {
      contents: runnerSource,
      resolveDir: repoRoot,
      loader: 'ts'
    },
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    logLevel: 'silent'
  });

  const code = built.outputFiles[0].text;
  const dataUrl = `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
  const mod = await import(dataUrl);
  const { baseRes, retimeRes, version, duration } = mod.runAudit(scenePath, allowSvg);

  console.log(`\n=== AUDITORÍA DE VISIBILIDAD Y ENCUADRE: ${sceneArg} (v${version}, ${duration}s) ===`);
  console.log(
    `[BASE]     Tomas: ${baseRes.takesChecked} | Nodos visibles: ${baseRes.visibleNodesCount}/${baseRes.totalNodes} | Solapamientos: ${baseRes.totalOverlaps} | MaxOut 16:9: ${baseRes.maxOverflow16.toFixed(1)}px | MaxOut 9:16: ${baseRes.maxOverflow9.toFixed(1)}px`
  );
  if (retimeRes) {
    console.log(
      `[AUTOSYNC] Tomas: ${retimeRes.takesChecked} | Nodos visibles: ${retimeRes.visibleNodesCount}/${retimeRes.totalNodes} | Solapamientos: ${retimeRes.totalOverlaps} | MaxOut 16:9: ${retimeRes.maxOverflow16.toFixed(1)}px | MaxOut 9:16: ${retimeRes.maxOverflow9.toFixed(1)}px`
    );
  }

  const allErrors = [...baseRes.errors, ...(retimeRes ? retimeRes.errors : [])];
  if (allErrors.length > 0) {
    console.error(`\nFALLARON ${allErrors.length} CONTROLES DE VISIBILIDAD:`);
    for (const err of allErrors.slice(0, 40)) {
      console.error(`  - ${err}`);
    }
    if (allErrors.length > 40) {
      console.error(`  ... y ${allErrors.length - 40} errores más.`);
    }
    process.exit(1);
  }

  console.log(
    `\nOK: 100% de las tomas muestran título, imagen y texto visibles sin solapamientos ni desbordes (BASE + AUTOSYNC).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
