/**
 * Responsabilidad Única: Renderizar un fotograma completo del Canvas Cuasi Infinito
 * con estética de Arte en Papel Vintage (fotografías impresas grandes con marco crema,
 * cinta de papel kraft, grabados de patente en tinta y recortes editoriales) a 60 FPS.
 */

import { DslCanvasNode, DslScene } from '../dsl/dslTypes';
import { clamp, degToRad } from '../shared/math';
import {
  isSceneLightPaper,
  renderCinematicBackground
} from './backgroundRenderer';
import { CameraState } from './cameraEvaluator';
import {
  collectEditorialNodeImageSources,
  drawAerialEditorialLOD,
  renderEditorialBlockNode
} from './editorialBlockRenderer';
import { getNodeActiveShotWindow } from './nodeTimingWindow';
import {
  isCanvasNarrationCardHidden,
  renderFixedSubtitlesOverlay
} from './fixedSubtitleRenderer';
import { renderAnimatedGuidePath } from './guidePathRenderer';
import { getOrLoadCanvasImage, peekCachedCanvasImage } from './imageCache';
import { drawImageCoverWithKenBurns, resolveKenBurnsParams } from './kenBurnsHelper';
import { getNodeLocalExtents } from './nodeBounds';
import { EvaluatedCanvasNode } from './nodeEvaluator';
import { renderNodePhotoStackOverlay } from './photoStackRenderer';
import { drawBuiltinVectorIcon } from './svgIcons';
import { drawRichTextNode } from './textRenderer';
import {
  computeYouTubeFrameRect,
  renderYouTubeScreenOverlay,
  YouTubeOverlayOptions
} from './youtubeFrameOverlay';

export interface ViewportTransformOverride {
  panX: number;
  panY: number;
  zoomMultiplier: number;
}

export function renderInfiniteCanvasFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scene: DslScene,
  evaluatedNodes: EvaluatedCanvasNode[],
  camera: CameraState,
  selectedNodeId: string | null,
  manualOverride: ViewportTransformOverride,
  youtubeOptions: YouTubeOverlayOptions
): void {
  ctx.save();

  const ytFrame = computeYouTubeFrameRect(
    width,
    height,
    youtubeOptions.aspectRatio,
    Boolean(youtubeOptions.isExportRender)
  );

  const effectiveZoom = camera.zoom * manualOverride.zoomMultiplier * ytFrame.scaleFactor;
  const effectiveCamX = camera.x - manualOverride.panX / effectiveZoom;
  const effectiveCamY = camera.y - manualOverride.panY / effectiveZoom;
  const lightPaper = isSceneLightPaper(scene);

  // Cuando la máscara del reproductor está activa, rellenar el exterior oscuro y recortar (clip)
  // estrictamente al rectángulo del video para que nada sobresalga jamás fuera del límite.
  const clipToVideoFrame = !youtubeOptions.isExportRender && youtubeOptions.dimOutsideFrame;
  if (clipToVideoFrame) {
    ctx.fillStyle = '#070a12';
    ctx.fillRect(0, 0, width, height);
  }

  ctx.save();
  if (clipToVideoFrame) {
    ctx.beginPath();
    ctx.rect(ytFrame.x, ytFrame.y, ytFrame.width, ytFrame.height);
    ctx.clip();
  }

  // 1. Fondo de papel antiguo con textura de fibra y viñeta cálida
  renderCinematicBackground(
    ctx,
    width,
    height,
    ytFrame.centerX,
    ytFrame.centerY,
    effectiveCamX,
    effectiveCamY,
    scene
  );

  // 2. Transformación de espacio de cámara centrada exactamente en el marco YouTube
  ctx.save();
  ctx.translate(ytFrame.centerX, ytFrame.centerY);
  ctx.scale(effectiveZoom, effectiveZoom);
  ctx.rotate(degToRad(-camera.rotation));
  ctx.translate(-effectiveCamX, -effectiveCamY);

  // 2.5 Línea guía punteada animada (desactivada durante el vuelo aéreo de intro porque aún no recorrió el mapa)
  if (
    !camera.introTourActive &&
    scene.motionChoreography?.showGuidePath &&
    camera.framedTrack &&
    camera.framedTrack.length >= 2
  ) {
    renderAnimatedGuidePath(ctx, camera.framedTrack, camera, scene);
  }

  // 3. Ordenar por profundidad Z para Parallax 2.5D suave con Frustum Culling y LOD rápido en vista aérea
  const sortedByDepth = [...evaluatedNodes].sort((a, b) => a.node.z - b.node.z);
  const cullRadiusWorldX = (width / effectiveZoom) * 0.85 + 750;
  const cullRadiusWorldY = (height / effectiveZoom) * 0.85 + 750;
  const isAerialOverview =
    (Boolean(camera.introTourActive) && effectiveZoom < 0.42) || effectiveZoom < 0.22;
  const landX = camera.introTourLandingX ?? 0;
  const landY = camera.introTourLandingY ?? 0;

  for (const item of sortedByDepth) {
    // Ocultar tarjetas largas editorial-paper cuando el modo de subtítulos fijos está activo (evita duplicar texto)
    if (isCanvasNarrationCardHidden(item.node, scene.fixedSubtitles)) {
      continue;
    }

    const isLandingCluster =
      Boolean(camera.introTourActive) &&
      isAerialOverview &&
      Math.abs(item.node.x - landX) <= 980 &&
      Math.abs(item.node.y - landY) <= 660;

    if (
      (!camera.introTourActive || isLandingCluster) &&
      (item.node.type === 'image' || item.node.type === 'editorial') &&
      Math.abs(item.x - effectiveCamX) < 4200 &&
      Math.abs(item.y - effectiveCamY) < 3200
    ) {
      if (item.node.type === 'image') {
        getOrLoadCanvasImage(item.node.src, item.node.imageQuery);
        if (item.node.photoStack) {
          for (const stacked of item.node.photoStack) {
            getOrLoadCanvasImage(stacked.src, stacked.imageQuery);
          }
        }
      } else {
        for (const ref of collectEditorialNodeImageSources(item.node)) {
          getOrLoadCanvasImage(ref.src, ref.imageQuery);
        }
      }
    }

    // Marco editorial punteado reservando el espacio exacto de la fotografía durante el aterrizaje
    if (item.node.type === 'image' && (item.placeholderFrameOpacity ?? 0) > 0.01) {
      const baseParallax = item.node.z * 0.1;
      const baseX = item.node.x + (effectiveCamX - item.node.x) * -baseParallax;
      const baseY = item.node.y + (effectiveCamY - item.node.y) * -baseParallax;
      if (
        Math.abs(baseX - effectiveCamX) <= cullRadiusWorldX &&
        Math.abs(baseY - effectiveCamY) <= cullRadiusWorldY
      ) {
        drawDashedPhotoPlaceholderFrame(
          ctx,
          item.node,
          baseX,
          baseY,
          item.placeholderFrameOpacity ?? 0.92,
          lightPaper
        );
      }
    }

    if (item.hidePhotoContent || item.opacity <= 0.01 || item.scale <= 0.01) continue;

    const parallaxFactor = item.node.z * 0.1;
    const parallaxOffsetX = (effectiveCamX - item.x) * -parallaxFactor;
    const parallaxOffsetY = (effectiveCamY - item.y) * -parallaxFactor;
    const finalX = item.x + parallaxOffsetX;
    const finalY = item.y + parallaxOffsetY;

    if (
      Math.abs(finalX - effectiveCamX) > cullRadiusWorldX ||
      Math.abs(finalY - effectiveCamY) > cullRadiusWorldY
    ) {
      continue;
    }

    // Nivel de Detalle (LOD) en vista de mapa completo: dibuja miniaturas vectoriales limpias en <0.3ms
    // para los nodos lejanos (evita 164 measureText + 82 clips por cuadro y elimina todo tirón al hacer zoom)
    const screenW = item.node.width * effectiveZoom * item.scale;
    if (isAerialOverview && !isLandingCluster && screenW < 220) {
      drawAerialMiniNodeLOD(ctx, item, finalX, finalY, lightPaper);
      continue;
    }

    drawSingleCanvasNode(
      ctx,
      item,
      finalX,
      finalY,
      item.node.id === selectedNodeId,
      lightPaper,
      scene,
      youtubeOptions.currentTime,
      !camera.introTourActive
    );
  }
  ctx.restore();

  // 3.5 Estela direccional suave anti-mareo durante vuelos rápidos (Intro Flythrough o Whip-Pan)
  if ((camera.motionSpeed ?? 0) > 0.16) {
    renderSubtleMotionStreaks(
      ctx,
      ytFrame,
      camera.motionSpeed ?? 0,
      camera.motionAngleRad ?? 0,
      lightPaper
    );
  }

  // 3.6 Subtítulos editoriales fijos en pantalla (screen-space): siempre legibles en vista previa y MP4
  if (scene.fixedSubtitles?.enabled) {
    renderFixedSubtitlesOverlay(
      ctx,
      scene,
      ytFrame,
      youtubeOptions.currentTime,
      youtubeOptions.aspectRatio
    );
  }

  ctx.restore();

  // 4. Simulador de Pantalla de YouTube encima del canvas infinito (se omite al exportar MP4)
  if (!youtubeOptions.isExportRender) {
    renderYouTubeScreenOverlay(
      ctx,
      width,
      height,
      ytFrame,
      clipToVideoFrame ? { ...youtubeOptions, dimOutsideFrame: false } : youtubeOptions
    );
  }

  ctx.restore();
}

/**
 * Dibuja un marco editorial vintage de líneas punteadas con esquineros sutiles en la posición
 * de reposo de la fotografía, reservando su espacio mientras aterriza la cámara antes de que
 * comience la narración y entre la imagen real.
 */
function drawDashedPhotoPlaceholderFrame(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  renderX: number,
  renderY: number,
  opacity: number,
  isLightPaper: boolean
): void {
  const halfW = node.width * 0.5;
  const halfH = node.height * 0.5;
  const rot = node.initialRotation ?? 0;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(renderX, renderY);
  if (Math.abs(rot) > 0.05) {
    ctx.rotate(degToRad(rot));
  }

  // Suave veladura de espacio reservado sobre el papel antiguo
  ctx.fillStyle = isLightPaper
    ? 'rgba(155, 134, 102, 0.08)'
    : 'rgba(148, 163, 184, 0.08)';
  ctx.fillRect(-halfW, -halfH, node.width, node.height);

  // Marco exterior en línea punteada estilo recorte de archivo
  ctx.strokeStyle = isLightPaper
    ? 'rgba(92, 72, 48, 0.72)'
    : 'rgba(203, 213, 225, 0.72)';
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.setLineDash([12, 9]);
  ctx.strokeRect(-halfW, -halfH, node.width, node.height);

  // Borde interior sutil evocando la ventana de la Polaroid
  const padSide = 15;
  const padTop = 15;
  const padBottom = node.label ? 48 : 18;
  ctx.strokeStyle = isLightPaper
    ? 'rgba(92, 72, 48, 0.24)'
    : 'rgba(203, 213, 225, 0.24)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([6, 7]);
  ctx.strokeRect(
    -halfW + padSide,
    -halfH + padTop,
    Math.max(20, node.width - padSide * 2),
    Math.max(20, node.height - padTop - padBottom)
  );

  // Cuatro esquineros sólidos tipo álbum fotográfico de archivo
  const cornerLen = 22;
  ctx.setLineDash([]);
  ctx.strokeStyle = isLightPaper
    ? 'rgba(84, 62, 38, 0.85)'
    : 'rgba(226, 232, 240, 0.85)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  // Superior izquierda
  ctx.moveTo(-halfW, -halfH + cornerLen);
  ctx.lineTo(-halfW, -halfH);
  ctx.lineTo(-halfW + cornerLen, -halfH);
  // Superior derecha
  ctx.moveTo(halfW - cornerLen, -halfH);
  ctx.lineTo(halfW, -halfH);
  ctx.lineTo(halfW, -halfH + cornerLen);
  // Inferior derecha
  ctx.moveTo(halfW, halfH - cornerLen);
  ctx.lineTo(halfW, halfH);
  ctx.lineTo(halfW - cornerLen, halfH);
  // Inferior izquierda
  ctx.moveTo(-halfW + cornerLen, halfH);
  ctx.lineTo(-halfW, halfH);
  ctx.lineTo(-halfW, halfH - cornerLen);
  ctx.stroke();

  ctx.restore();
}

function drawAerialMiniNodeLOD(
  ctx: CanvasRenderingContext2D,
  evaluated: EvaluatedCanvasNode,
  renderX: number,
  renderY: number,
  isLightPaper: boolean
): void {
  const { node, scale, rotation, opacity } = evaluated;
  const halfW = node.width * 0.5;
  const halfH = node.height * 0.5;
  const accent = resolveVintageInkColor(node.color);

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(renderX, renderY);
  if (Math.abs(rotation) > 0.05) ctx.rotate(degToRad(rotation));
  if (Math.abs(scale - 1) > 0.01) ctx.scale(scale, scale);

  if (node.type === 'image') {
    // Miniatura Polaroid ultraliviana (si la imagen ya está en caché la dibuja directo, si no usa tono editorial)
    ctx.fillStyle = 'rgba(36, 24, 12, 0.22)';
    ctx.fillRect(-halfW + 14, -halfH + 16, node.width, node.height);
    ctx.fillStyle = '#fcf8ef';
    ctx.fillRect(-halfW, -halfH, node.width, node.height);

    const pad = 22;
    const innerW = node.width - pad * 2;
    const innerH = node.height - pad * 2 - 36;
    const cached = peekCachedCanvasImage(node.src, node.imageQuery);
    if (cached?.aerialThumb) {
      // Sprite pre-horneado 192×116 aspect-cover: dibuja 80+ fotos reales en <0.5ms sin tirones
      ctx.drawImage(cached.aerialThumb, -halfW + pad, -halfH + pad, innerW, innerH);
    } else if (cached && cached.status === 'loaded') {
      drawImageCover(ctx, cached.img, -halfW + pad, -halfH + pad, innerW, innerH);
    } else {
      ctx.fillStyle = '#dfd3ba';
      ctx.fillRect(-halfW + pad, -halfH + pad, innerW, innerH);
    }
    // Cinta kraft superior
    ctx.fillStyle = 'rgba(222, 196, 145, 0.85)';
    ctx.fillRect(-62, -halfH - 12, 124, 24);
  } else if (node.type === 'editorial') {
    drawAerialEditorialLOD(ctx, node, isLightPaper, opacity);
  } else if (node.textVariant === 'editorial-paper') {
    // Recorte editorial miniatura sin medir texto línea por línea
    ctx.fillStyle = isLightPaper ? '#fbf6ea' : 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(-halfW, -halfH, node.width, node.height);
    ctx.fillStyle = accent;
    ctx.fillRect(-halfW, -halfH, 10, node.height);
    ctx.globalAlpha = opacity * 0.32;
    ctx.fillStyle = isLightPaper ? '#2d241a' : '#cbd5e1';
    ctx.fillRect(-halfW + 34, -14, node.width * 0.72, 12);
    ctx.fillRect(-halfW + 34, 8, node.width * 0.56, 12);
  } else {
    // Bloque titular limpio sin re-rasterizar fuentes a escala minúscula
    ctx.fillStyle = accent;
    ctx.globalAlpha = opacity * 0.82;
    ctx.fillRect(-halfW * 0.82, -26, node.width * 0.82, 26);
    ctx.globalAlpha = opacity * 0.38;
    ctx.fillRect(-halfW * 0.58, 12, node.width * 0.58, 16);
  }

  ctx.restore();
}

function drawSingleCanvasNode(
  ctx: CanvasRenderingContext2D,
  evaluated: EvaluatedCanvasNode,
  renderX: number,
  renderY: number,
  isSelected: boolean,
  isLightPaper: boolean,
  scene: DslScene,
  timeSeconds: number,
  allowPhotoStack: boolean
): void {
  const { node, scale, scaleX, scaleY, rotation, opacity, textRevealProgress } = evaluated;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.translate(renderX, renderY);
  ctx.rotate(degToRad(rotation));
  ctx.scale(scale * (scaleX ?? 1), scale * (scaleY ?? 1));

  if (node.type === 'text') {
    drawRichTextNode(ctx, node, textRevealProgress, isSelected, isLightPaper);
  } else if (node.type === 'image') {
    drawVintagePrintedPhotograph(ctx, node, isSelected, opacity, scene, timeSeconds);
    if (allowPhotoStack && node.photoStack && node.photoStack.length > 0) {
      renderNodePhotoStackOverlay(ctx, node, scene, timeSeconds, opacity);
    }
  } else if (node.type === 'editorial') {
    renderEditorialBlockNode(ctx, node, scene, timeSeconds, isSelected, isLightPaper, opacity);
  } else {
    drawVintagePatentSketchCard(ctx, node, isSelected, opacity);
  }

  ctx.restore();
}

/**
 * Dibuja una fotografía impresa en papel antiguo / marco Polaroid de archivo grande,
 * con sombra de papel sobre la mesa, encuadre aspect-cover sin deformar rostros,
 * veladura cálida vintage y cinta adhesiva de papel kraft arriba.
 */
function drawVintagePrintedPhotograph(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  isSelected: boolean,
  opacity: number,
  scene: DslScene,
  timeSeconds: number
): void {
  const halfW = node.width / 2;
  const halfH = node.height / 2;
  const cached = getOrLoadCanvasImage(node.src, node.imageQuery);

  ctx.save();

  // 1. Sombra cálida de fotografía de papel apoyada sobre la mesa
  ctx.fillStyle = 'rgba(36, 24, 12, 0.26)';
  ctx.fillRect(-halfW + 9, -halfH + 12, node.width, node.height);

  // 2. Papel fotográfico crema antiguo (#fcf8ef)
  ctx.globalAlpha = opacity;
  ctx.fillStyle = '#fcf8ef';
  ctx.fillRect(-halfW, -halfH, node.width, node.height);

  // Borde sutil de cartulina fotográfica envejecida
  ctx.strokeStyle = isSelected ? '#9b2226' : '#cbbba0';
  ctx.lineWidth = isSelected ? 3.5 : 1.8;
  ctx.strokeRect(-halfW, -halfH, node.width, node.height);

  // Ventana interior de la foto (margen tipo copia revelada de archivo)
  const padSide = 15;
  const padTop = 15;
  const padBottom = node.label ? 48 : 18;
  const photoX = -halfW + padSide;
  const photoY = -halfH + padTop;
  const photoW = node.width - padSide * 2;
  const photoH = node.height - padTop - padBottom;

  // Fondo sepia suave dentro de la ventana fotográfica
  ctx.fillStyle = '#e5dac3';
  ctx.fillRect(photoX, photoY, photoW, photoH);

  const photoSource =
    cached && cached.status === 'loaded'
      ? cached.img
      : cached?.aerialThumb ?? null;

  if (photoSource) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(photoX, photoY, photoW, photoH);
    ctx.clip();

    const win = getNodeActiveShotWindow(node, scene);
    const kbProgress = clamp((timeSeconds - win.startAt) / win.span, 0, 1);
    const kbParams = resolveKenBurnsParams(
      node.id,
      node.kenBurns,
      scene.motionChoreography?.photoKenBurns !== false
    );
    drawImageCoverWithKenBurns(ctx, photoSource, photoX, photoY, photoW, photoH, kbProgress, kbParams);

    // Veladura cálida de archivo histórico + viñeta interna sutil
    ctx.fillStyle = 'rgba(155, 118, 68, 0.09)';
    ctx.fillRect(photoX, photoY, photoW, photoH);

    ctx.strokeStyle = 'rgba(45, 32, 18, 0.28)';
    ctx.lineWidth = 2;
    ctx.strokeRect(photoX, photoY, photoW, photoH);
    ctx.restore();
  } else {
    // Mientras descarga la foto de internet, mostrar grabado de retrato clásico en tinta sepia
    drawBuiltinVectorIcon(
      ctx,
      node.icon || 'portrait',
      Math.min(photoW, photoH) * 0.68,
      '#5c4328'
    );
  }

  // 3. Cinta adhesiva de papel kraft / masking tape pegada arriba de la foto
  drawKraftMaskingTape(ctx, 0, -halfH - 2, 118, 24, -0.035);

  // 4. Epígrafe impreso estilo máquina de escribir en el margen inferior blanco de la foto (ajustado al ancho)
  if (node.label) {
    ctx.fillStyle = '#261c14';
    ctx.font = '700 15px "Courier New", "Georgia", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(node.label, 0, halfH - padBottom / 2 - 1, Math.max(60, node.width - 32));
  }

  ctx.restore();
}

/**
 * Dibuja tarjetas de vectores/diagramas como Láminas de Patente / Grabados en Tinta sobre Pergamino.
 */
function drawVintagePatentSketchCard(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  isSelected: boolean,
  opacity: number
): void {
  const halfW = node.width / 2;
  const halfH = node.height / 2;
  const inkColor = resolveVintageInkColor(node.color);

  ctx.save();

  // Sombra de papel pergamino sobre la mesa
  ctx.fillStyle = 'rgba(38, 25, 12, 0.23)';
  ctx.fillRect(-halfW + 8, -halfH + 10, node.width, node.height);

  // Papel pergamino técnico (#f0e5ce)
  ctx.globalAlpha = opacity;
  ctx.fillStyle = '#f0e5ce';
  ctx.fillRect(-halfW, -halfH, node.width, node.height);

  // Doble recuadro de lámina de patente del siglo XIX
  ctx.strokeStyle = isSelected ? '#9b2226' : inkColor;
  ctx.lineWidth = isSelected ? 3.2 : 2.2;
  ctx.strokeRect(-halfW + 8, -halfH + 8, node.width - 16, node.height - 16);

  ctx.lineWidth = 1;
  ctx.strokeRect(-halfW + 14, -halfH + 14, node.width - 28, node.height - 28);

  // Encabezado pequeño estilo "FIG. PATENT ARCHIVE"
  ctx.fillStyle = inkColor;
  ctx.globalAlpha = opacity * 0.72;
  ctx.font = '700 11px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('• ARCHIVO HISTÓRICO / LÁMINA •', 0, -halfH + 28);

  ctx.globalAlpha = opacity;
  const maxInnerTextW = Math.max(60, node.width - 44);
  if (node.type === 'badge') {
    ctx.fillStyle = inkColor;
    ctx.font = '800 20px "Georgia", serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(node.text || node.label, 0, -6, maxInnerTextW);

    ctx.fillStyle = '#5c4732';
    ctx.font = '600 13px "Courier New", monospace';
    ctx.fillText(node.label, 0, 24, maxInnerTextW);
  } else {
    drawBuiltinVectorIcon(
      ctx,
      node.icon || 'portrait',
      Math.min(node.width, node.height) * 0.58,
      inkColor
    );

    if (node.label) {
      ctx.fillStyle = '#231911';
      ctx.font = '700 15px "Georgia", serif';
      ctx.textAlign = 'center';
      ctx.fillText(node.label, 0, halfH - 26, maxInnerTextW);
    }
  }

  // Cinta adhesiva kraft arriba
  drawKraftMaskingTape(ctx, 0, -halfH - 1, 104, 22, 0.03);

  ctx.restore();
}

function renderSubtleMotionStreaks(
  ctx: CanvasRenderingContext2D,
  ytFrame: { x: number; y: number; width: number; height: number; centerX: number; centerY: number },
  speed: number,
  angleRad: number,
  isLightPaper: boolean
): void {
  const intensity = Math.min(1, Math.max(0, (speed - 0.16) / 0.84));
  if (intensity <= 0.01) return;

  ctx.save();
  ctx.beginPath();
  ctx.rect(ytFrame.x, ytFrame.y, ytFrame.width, ytFrame.height);
  ctx.clip();

  // Suavizado periférico tipo túnel cinético para reducir fatiga ocular en paneos rápidos
  const vignette = ctx.createRadialGradient(
    ytFrame.centerX,
    ytFrame.centerY,
    Math.min(ytFrame.width, ytFrame.height) * 0.25,
    ytFrame.centerX,
    ytFrame.centerY,
    Math.max(ytFrame.width, ytFrame.height) * 0.62
  );
  vignette.addColorStop(0, 'rgba(0,0,0,0)');
  vignette.addColorStop(
    1,
    isLightPaper
      ? `rgba(125, 98, 66, ${(intensity * 0.16).toFixed(3)})`
      : `rgba(14, 165, 233, ${(intensity * 0.14).toFixed(3)})`
  );
  ctx.fillStyle = vignette;
  ctx.fillRect(ytFrame.x, ytFrame.y, ytFrame.width, ytFrame.height);

  // Líneas de velocidad direccionales muy tenues alineadas al vector real de viaje
  ctx.translate(ytFrame.centerX, ytFrame.centerY);
  ctx.rotate(angleRad);
  ctx.strokeStyle = isLightPaper
    ? `rgba(110, 84, 52, ${(intensity * 0.11).toFixed(3)})`
    : `rgba(186, 230, 253, ${(intensity * 0.13).toFixed(3)})`;
  ctx.lineWidth = 1.6;
  const span = Math.max(ytFrame.width, ytFrame.height) * 0.6;
  const streakLen = span * (0.28 + intensity * 0.35);

  for (let i = -3; i <= 3; i++) {
    if (i === 0) continue;
    const offsetY = i * (ytFrame.height * 0.13);
    const shiftX = ((i * 97) % 140) - 70;
    ctx.beginPath();
    ctx.moveTo(shiftX - streakLen * 0.5, offsetY);
    ctx.lineTo(shiftX + streakLen * 0.5, offsetY);
    ctx.stroke();
  }
  ctx.restore();
}

function drawKraftMaskingTape(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  angleRad: number
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad);
  ctx.fillStyle = 'rgba(222, 196, 145, 0.78)';
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.strokeStyle = 'rgba(160, 132, 86, 0.45)';
  ctx.lineWidth = 1;
  ctx.strokeRect(-w / 2, -h / 2, w, h);
  ctx.restore();
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number
): void {
  const iw = (img instanceof HTMLImageElement ? img.naturalWidth : img.width) || img.width || w;
  const ih = (img instanceof HTMLImageElement ? img.naturalHeight : img.height) || img.height || h;
  const imgRatio = iw / Math.max(1, ih);
  const boxRatio = w / Math.max(1, h);

  let sx = 0;
  let sy = 0;
  let sw = iw;
  let sh = ih;

  if (imgRatio > boxRatio) {
    sw = ih * boxRatio;
    sx = (iw - sw) * 0.5;
  } else {
    sh = iw / boxRatio;
    // Priorizar el tercio superior (0.20) para no cortar frentes/cabezas en retratos históricos
    sy = (ih - sh) * 0.2;
  }

  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function resolveVintageInkColor(rawColor: string | undefined): string {
  if (!rawColor) return '#2b2118';
  const lower = rawColor.toLowerCase();
  if (lower === '#38bdf8' || lower === '#22d3ee' || lower === '#06b6d4' || lower === '#60a5fa') {
    return '#1d3557'; // Azul de Prusia
  }
  if (lower === '#facc15' || lower === '#fbbf24' || lower === '#f59e0b') {
    return '#7f4f24'; // Sepia cobre
  }
  if (lower === '#34d399' || lower === '#10b981') {
    return '#26463b'; // Verde imprenta
  }
  if (lower === '#818cf8' || lower === '#a855f7') {
    return '#4a2545'; // Ciruela antiguo
  }
  if (lower === '#f97316' || lower === '#f43f5e' || lower === '#ec4899') {
    return '#8b261d'; // Rojo lacre
  }
  return rawColor;
}

export function hitTestCanvasNode(
  screenX: number,
  screenY: number,
  viewportWidth: number,
  viewportHeight: number,
  evaluatedNodes: EvaluatedCanvasNode[],
  camera: CameraState,
  manualOverride: ViewportTransformOverride,
  aspectRatio: '16:9' | '9:16' = '16:9'
): DslCanvasNode | null {
  const ytFrame = computeYouTubeFrameRect(viewportWidth, viewportHeight, aspectRatio);
  const effectiveZoom = camera.zoom * manualOverride.zoomMultiplier * ytFrame.scaleFactor;
  const effectiveCamX = camera.x - manualOverride.panX / effectiveZoom;
  const effectiveCamY = camera.y - manualOverride.panY / effectiveZoom;

  const worldX = (screenX - ytFrame.centerX) / effectiveZoom + effectiveCamX;
  const worldY = (screenY - ytFrame.centerY) / effectiveZoom + effectiveCamY;

  for (let i = evaluatedNodes.length - 1; i >= 0; i--) {
    const item = evaluatedNodes[i];
    if (item.opacity <= 0.05) continue;
    const ext = getNodeLocalExtents(item.node, true);
    const sx = item.scale * (item.scaleX ?? 1);
    const sy = item.scale * (item.scaleY ?? 1);
    if (
      worldX >= item.x + ext.left * sx &&
      worldX <= item.x + ext.right * sx &&
      worldY >= item.y + ext.top * sy &&
      worldY <= item.y + ext.bottom * sy
    ) {
      return item.node;
    }
  }
  return null;
}
