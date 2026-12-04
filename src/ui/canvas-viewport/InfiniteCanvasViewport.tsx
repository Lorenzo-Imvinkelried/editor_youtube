/**
 * Responsabilidad Única: Visor central del Canvas Cuasi Infinito con Simulador de Pantalla de YouTube
 * perfectamente centrado y redimensionado automáticamente con ResizeObserver.
 * Se suscribe directamente a `PlaybackClock` para dibujar a 60 FPS sin re-renderizar React.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Image as ImageIcon, Lock, RotateCcw, Unlock } from 'lucide-react';
import {
  DslCanvasNode,
  DslFixedSubtitlesConfig,
  DslFoleySfxConfig,
  DslIntroTourConfig,
  DslMotionChoreography,
  DslScene,
  YouTubeAspectPreset
} from '../../dsl/dslTypes';
import {
  hitTestCanvasNode,
  renderInfiniteCanvasFrame,
  ViewportTransformOverride
} from '../../engine/canvasRenderer';
import { subscribeToChannelLogoLoads } from '../../engine/channelLogoLoader';
import { EvaluatedFrameState, evaluateSceneFrameAtTime } from '../../engine/frameEvaluator';
import {
  preloadSceneAerialThumbnails,
  subscribeToImageLoads
} from '../../engine/imageCache';
import { collectAllSceneImageSources } from '../../engine/photoStackRenderer';
import { PlaybackClock } from '../../engine/playbackClock';
import { CameraChoreographyPopover } from './CameraChoreographyPopover';

interface InfiniteCanvasViewportProps {
  projectTitle: string;
  playbackClock: PlaybackClock;
  scene: DslScene;
  resolvedNodes: DslCanvasNode[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string | null) => void;
  onUpdateCameraDirectives: (
    introTour: DslIntroTourConfig | undefined,
    motionChoreography: DslMotionChoreography | undefined,
    fixedSubtitles?: DslFixedSubtitlesConfig,
    foleySfx?: DslFoleySfxConfig
  ) => void;
  onPlayFromStart: () => void;
}

const CANVAS_LOCK_STORAGE_KEY = 'infinite_editor.canvas_locked';

function readInitialCanvasLock(): boolean {
  try {
    const saved = localStorage.getItem(CANVAS_LOCK_STORAGE_KEY);
    return saved === null ? true : saved === 'true';
  } catch {
    return true;
  }
}

export const InfiniteCanvasViewport: React.FC<InfiniteCanvasViewportProps> = ({
  projectTitle,
  playbackClock,
  scene,
  resolvedNodes,
  selectedNodeId,
  onSelectNode,
  onUpdateCameraDirectives,
  onPlayFromStart
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lastFrameRef = useRef<EvaluatedFrameState | null>(null);

  const [viewportSize, setViewportSize] = useState({ width: 1200, height: 700 });
  const [imageLoadTick, setImageLoadTick] = useState(0);
  const [aerialProgress, setAerialProgress] = useState<{ ready: number; total: number }>({
    ready: 0,
    total: 0
  });
  const [manualOverride, setManualOverride] = useState<ViewportTransformOverride>({
    panX: 0,
    panY: 0,
    zoomMultiplier: 1
  });
  const [dimOutsideFrame, setDimOutsideFrame] = useState<boolean>(true);
  const [showPlayerChrome, setShowPlayerChrome] = useState<boolean>(true);
  const [isCanvasLocked, setIsCanvasLocked] = useState<boolean>(readInitialCanvasLock);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });

  const aspectRatio: YouTubeAspectPreset = scene.aspectRatio === '9:16' ? '9:16' : '16:9';

  // Mantener los parámetros de dibujo siempre frescos sin re-suscribir el reloj 60 FPS
  const renderInputsRef = useRef({
    viewportSize,
    scene,
    resolvedNodes,
    selectedNodeId,
    manualOverride,
    aspectRatio,
    dimOutsideFrame,
    showPlayerChrome,
    projectTitle
  });
  renderInputsRef.current = {
    viewportSize,
    scene,
    resolvedNodes,
    selectedNodeId,
    manualOverride,
    aspectRatio,
    dimOutsideFrame,
    showPlayerChrome,
    projectTitle
  };

  const drawFrameAtTime = useCallback((timeSeconds: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const inputs = renderInputsRef.current;
    const frameState = evaluateSceneFrameAtTime(inputs.scene, inputs.resolvedNodes, timeSeconds);
    lastFrameRef.current = frameState;

    const dpr = window.devicePixelRatio || 1;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderInfiniteCanvasFrame(
      ctx,
      inputs.viewportSize.width,
      inputs.viewportSize.height,
      inputs.scene,
      frameState.evaluatedNodes,
      frameState.camera,
      inputs.selectedNodeId,
      inputs.manualOverride,
      {
        aspectRatio: inputs.aspectRatio,
        dimOutsideFrame: inputs.dimOutsideFrame,
        showPlayerChrome: inputs.showPlayerChrome,
        currentTime: timeSeconds,
        duration: inputs.scene.duration,
        projectTitle: inputs.projectTitle
      }
    );
    ctx.restore();
  }, []);

  // Observar cambios de tamaño del contenedor para mantener el cuadro de YouTube 100% centrado
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateDimensions = () => {
      const rect = container.getBoundingClientRect();
      setViewportSize({ width: rect.width, height: rect.height });
    };

    updateDimensions();
    const observer = new ResizeObserver(updateDimensions);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // Re-renderizar en lotes suaves (~110ms) cuando llegan imágenes/miniaturas o el logo del canal
  useEffect(() => {
    let batchTimer: number | null = null;
    const scheduleTick = () => {
      if (batchTimer !== null) return;
      batchTimer = window.setTimeout(() => {
        batchTimer = null;
        setImageLoadTick((t) => t + 1);
      }, 110);
    };
    const unsubImages = subscribeToImageLoads(scheduleTick);
    const unsubLogo = subscribeToChannelLogoLoads(scheduleTick);
    return () => {
      unsubImages();
      unsubLogo();
      if (batchTimer !== null) {
        window.clearTimeout(batchTimer);
      }
    };
  }, []);

  // Precargar miniaturas aéreas livianas (250px) de toda la escena al abrir/cambiar de proyecto
  // para que el mapa completo muestre el 100% de las fotos desde 00:00 sin tirones al hacer zoom
  const sceneImageSources = useMemo(
    () => collectAllSceneImageSources(scene),
    [scene]
  );

  const sceneImageSignature = useMemo(
    () => sceneImageSources.map((s) => s.src || s.imageQuery || '').join('|'),
    [sceneImageSources]
  );

  useEffect(() => {
    if (sceneImageSources.length === 0) {
      setAerialProgress({ ready: 0, total: 0 });
      return;
    }

    const controller = new AbortController();
    let lastProgressUpdateMs = 0;
    setAerialProgress({ ready: 0, total: sceneImageSources.length });

    void preloadSceneAerialThumbnails(sceneImageSources, {
      priorityFullResCount: 3,
      signal: controller.signal,
      onProgress: (ready, total) => {
        if (controller.signal.aborted) return;
        const now = performance.now();
        if (ready >= total || now - lastProgressUpdateMs >= 160) {
          lastProgressUpdateMs = now;
          setAerialProgress({ ready, total });
        }
      }
    }).then(() => {
      if (!controller.signal.aborted) {
        setAerialProgress((prev) => ({ ready: prev.total, total: prev.total }));
        setImageLoadTick((t) => t + 1);
      }
    });

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneImageSignature]);

  // Redimensionar la textura física del canvas SOLO cuando cambia el tamaño del contenedor (evita tirones a 60 FPS)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.round(viewportSize.width * dpr));
    const targetH = Math.max(1, Math.round(viewportSize.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
  }, [viewportSize]);

  // Suscripción imperativa al reloj de 60 FPS (cero re-renders de React durante la reproducción)
  useEffect(() => {
    return playbackClock.subscribe(drawFrameAtTime);
  }, [playbackClock, drawFrameAtTime]);

  // Redibujar inmediatamente cuando cambia la escena, el tamaño, una imagen o controles estando en pausa
  useEffect(() => {
    drawFrameAtTime(playbackClock.getTime());
  }, [
    playbackClock,
    drawFrameAtTime,
    viewportSize,
    imageLoadTick,
    scene,
    resolvedNodes,
    selectedNodeId,
    manualOverride,
    aspectRatio,
    dimOutsideFrame,
    showPlayerChrome,
    projectTitle
  ]);

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isCanvasLocked) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const clickY = e.clientY - rect.top;

    const frameState =
      lastFrameRef.current ??
      evaluateSceneFrameAtTime(scene, resolvedNodes, playbackClock.getTime());

    const hit = hitTestCanvasNode(
      clickX,
      clickY,
      rect.width,
      rect.height,
      frameState.evaluatedNodes,
      frameState.camera,
      manualOverride,
      aspectRatio
    );

    onSelectNode(hit ? hit.id : null);

    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: manualOverride.panX,
      panY: manualOverride.panY
    };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (isCanvasLocked || !isDragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setManualOverride((prev) => ({
      ...prev,
      panX: dragStartRef.current.panX + dx,
      panY: dragStartRef.current.panY + dy
    }));
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (isCanvasLocked) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    setManualOverride((prev) => ({
      ...prev,
      zoomMultiplier: Math.max(0.25, Math.min(4, prev.zoomMultiplier * factor))
    }));
  };

  const toggleCanvasLock = () => {
    setIsCanvasLocked((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(CANVAS_LOCK_STORAGE_KEY, String(next));
      } catch {
        // Ignorar si el almacenamiento del navegador está lleno o restringido
      }
      if (next) {
        setIsDragging(false);
        onSelectNode(null);
      }
      return next;
    });
  };

  const resetFreeCamera = () => {
    setIsDragging(false);
    setManualOverride({ panX: 0, panY: 0, zoomMultiplier: 1 });
    setDimOutsideFrame(true);
    onSelectNode(null);
  };

  const hasManualOffset =
    manualOverride.panX !== 0 ||
    manualOverride.panY !== 0 ||
    manualOverride.zoomMultiplier !== 1 ||
    !dimOutsideFrame;

  return (
    <div className="canvas-viewport-container" ref={containerRef}>
      <canvas
        ref={canvasRef}
        className={`infinite-canvas-element ${isCanvasLocked ? 'locked' : ''}`}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
      />

      {/* Controles flotantes discretos abajo a la derecha sin tapar ni descentrar el cuadro */}
      <div className="viewport-corner-controls">
        {aerialProgress.total > 0 && aerialProgress.ready < aerialProgress.total && (
          <span
            className="corner-pill-btn"
            style={{ cursor: 'default', opacity: 0.9 }}
            title="Precargando miniaturas aéreas de todo el mapa visual"
          >
            <ImageIcon size={12} />
            Mapa {aerialProgress.ready}/{aerialProgress.total}
          </span>
        )}
        <CameraChoreographyPopover
          scene={scene}
          onUpdateCameraDirectives={onUpdateCameraDirectives}
          onPlayFromStart={onPlayFromStart}
        />
        <button
          type="button"
          className={`corner-pill-btn ${isCanvasLocked ? 'locked' : 'active'}`}
          onClick={toggleCanvasLock}
          title={
            isCanvasLocked
              ? 'Pantalla fija (traba canvas, selección y zoom). Tocá para destrabar'
              : 'Canvas y zoom destrabados. Tocá para fijar la pantalla'
          }
        >
          {isCanvasLocked ? <Lock size={12} /> : <Unlock size={12} />}
          {isCanvasLocked ? 'Pantalla Fija' : 'Canvas Libre'}
        </button>
        <button
          type="button"
          className={`corner-pill-btn ${hasManualOffset ? 'warning' : ''}`}
          onClick={resetFreeCamera}
          title="Restaurar zoom, encuadre y posición original de la pantalla"
        >
          <RotateCcw size={12} />
          Resetear Vista
        </button>
        <button
          type="button"
          className={`corner-pill-btn ${showPlayerChrome ? 'active' : ''}`}
          onClick={() => setShowPlayerChrome((p) => !p)}
        >
          ▶ Barra YouTube
        </button>
        <button
          type="button"
          className={`corner-pill-btn ${dimOutsideFrame ? 'active' : ''}`}
          onClick={() => setDimOutsideFrame((p) => !p)}
        >
          <Eye size={12} />
          {dimOutsideFrame ? 'Máscara Recorte' : 'Ver Lienzo Completo'}
        </button>
      </div>
    </div>
  );
};
