/**
 * Responsabilidad Única: Despachar el renderizado, el LOD aéreo y la recolección de imágenes
 * de los nodos editoriales (`type: "editorial"`) hacia su renderizador especializado por variante.
 */

import { DslCanvasNode, DslScene } from '../dsl/dslTypes';
import { renderChecklistCardBlock } from './editorialChecklistRenderer';
import { renderEditorialChartBlock } from './editorialChartRenderer';
import { renderStatCalloutBlock } from './editorialStatRenderer';
import { renderVersusSplitBlock } from './editorialVersusRenderer';
import { ImageSourceRef } from './imageCache';

/**
 * Extrae las referencias de fotografías reales embebidas dentro de un nodo editorial
 * (`stat-callout` o `versus-split`) para precarga aérea, precarga MP4 y auditoría de imágenes.
 */
export function collectEditorialNodeImageSources(node: DslCanvasNode): ImageSourceRef[] {
  if (node.type !== 'editorial' || !node.editorial) return [];
  const refs: ImageSourceRef[] = [];
  const cfg = node.editorial;

  if (cfg.variant === 'stat-callout' && (cfg.src || cfg.imageQuery)) {
    refs.push({ src: cfg.src, imageQuery: cfg.imageQuery });
  } else if (cfg.variant === 'versus-split') {
    if (cfg.left.src || cfg.left.imageQuery) {
      refs.push({ src: cfg.left.src, imageQuery: cfg.left.imageQuery });
    }
    if (cfg.right.src || cfg.right.imageQuery) {
      refs.push({ src: cfg.right.src, imageQuery: cfg.right.imageQuery });
    }
  }

  return refs;
}

/**
 * Renderiza el bloque editorial correspondiente en espacio local centrado `(0, 0)`.
 */
export function renderEditorialBlockNode(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  scene: DslScene,
  timeSeconds: number,
  isSelected: boolean,
  isLightPaper: boolean,
  opacity: number
): void {
  const cfg = node.editorial;
  if (!cfg) return;

  switch (cfg.variant) {
    case 'stat-callout':
      renderStatCalloutBlock(ctx, node, cfg, scene, timeSeconds, isSelected, isLightPaper, opacity);
      break;
    case 'versus-split':
      renderVersusSplitBlock(ctx, node, cfg, scene, timeSeconds, isSelected, isLightPaper, opacity);
      break;
    case 'checklist-card':
      renderChecklistCardBlock(ctx, node, cfg, scene, timeSeconds, isSelected, isLightPaper, opacity);
      break;
    case 'editorial-chart':
      renderEditorialChartBlock(ctx, node, cfg, scene, timeSeconds, isSelected, isLightPaper, opacity);
      break;
  }
}

/**
 * Miniatura ultraliviana (<0.05ms) para representar bloques editoriales durante el vuelo aéreo.
 */
export function drawAerialEditorialLOD(
  ctx: CanvasRenderingContext2D,
  node: DslCanvasNode,
  isLightPaper: boolean,
  opacity: number
): void {
  const halfW = node.width * 0.5;
  const halfH = node.height * 0.5;

  ctx.save();
  ctx.globalAlpha = opacity;
  ctx.fillStyle = isLightPaper ? 'rgba(36, 24, 12, 0.22)' : 'rgba(0, 0, 0, 0.36)';
  ctx.fillRect(-halfW + 12, -halfH + 14, node.width, node.height);

  ctx.fillStyle = isLightPaper ? '#fcf8ef' : '#111827';
  ctx.fillRect(-halfW, -halfH, node.width, node.height);

  // Franja decorativa superior y cinta kraft
  ctx.fillStyle = '#2c4a3e';
  ctx.fillRect(-halfW + 18, -halfH + 22, node.width * 0.38, 14);
  ctx.fillStyle = 'rgba(166, 75, 42, 0.72)';
  ctx.fillRect(-halfW + 18, -halfH + 52, node.width * 0.62, 18);
  ctx.fillStyle = 'rgba(222, 196, 145, 0.85)';
  ctx.fillRect(-56, -halfH - 11, 112, 22);
  ctx.restore();
}
