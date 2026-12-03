/**
 * Responsabilidad Única: Panel flotante discreto en la esquina del visor para activar
 * y probar en vivo las directivas cinematográficas del DSL (`introTour`, subtítulos fijos
 * con resaltador de palabras clave, línea guía con viajero, macro-zoom, tilt y Foley local).
 */

import React, { useEffect, useState } from 'react';
import { Clapperboard, Play, RefreshCw, X } from 'lucide-react';
import {
  DslFixedSubtitlesConfig,
  DslFoleySfxConfig,
  DslIntroTourConfig,
  DslMotionChoreography,
  DslScene,
  FixedSubtitleStyle,
  GuideTravelerStyle,
  IntroTourDirection,
  KeywordHighlightStyle
} from '../../dsl/dslTypes';
import {
  getFoleyLibraryStatus,
  loadFoleySfxLibrary,
  previewFoleySample,
  subscribeToFoleyStatus
} from '../../engine/foleySfxEngine';

interface CameraChoreographyPopoverProps {
  scene: DslScene;
  onUpdateCameraDirectives: (
    introTour: DslIntroTourConfig | undefined,
    motionChoreography: DslMotionChoreography | undefined,
    fixedSubtitles?: DslFixedSubtitlesConfig,
    foleySfx?: DslFoleySfxConfig
  ) => void;
  onPlayFromStart: () => void;
}

export const CameraChoreographyPopover: React.FC<CameraChoreographyPopoverProps> = ({
  scene,
  onUpdateCameraDirectives,
  onPlayFromStart
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [foleyStatus, setFoleyStatus] = useState(() => getFoleyLibraryStatus());
  const [isReloadingSfx, setIsReloadingSfx] = useState(false);

  useEffect(() => {
    const unsubscribe = subscribeToFoleyStatus(() => {
      setFoleyStatus(getFoleyLibraryStatus());
    });
    if (isOpen && !getFoleyLibraryStatus().loaded) {
      void loadFoleySfxLibrary();
    }
    return unsubscribe;
  }, [isOpen]);

  const introTour: DslIntroTourConfig = scene.introTour ?? {
    enabled: false,
    direction: 'overview-dive',
    duration: 7.2,
    startAt: 0,
    landOnShotIndex: 0,
    syncToLandingShot: false,
    waypoints: 6,
    motionBlurStrength: 0
  };

  const choreo: DslMotionChoreography = scene.motionChoreography ?? {
    showGuidePath: false,
    guideTraveler: 'pencil',
    macroContextZoom: false,
    dynamicRhythm: false,
    subtleTilt: false,
    defaultSpeedPreset: 'smooth'
  };

  const fixedSubtitles: DslFixedSubtitlesConfig = scene.fixedSubtitles ?? {
    enabled: false,
    hideCanvasNarrationCards: true,
    introLeadInSeconds: 0.8,
    style: 'editorial-cream',
    highlightStyle: 'highlighter-yellow'
  };

  const foleySfx: DslFoleySfxConfig = scene.foleySfx ?? {
    enabled: false,
    volume: 0.35,
    pitchVariation: 0.05,
    pencilOnTravel: true,
    paperOnDrop: true
  };

  const activeFeaturesCount = [
    introTour.enabled,
    fixedSubtitles.enabled,
    choreo.showGuidePath,
    choreo.macroContextZoom,
    choreo.dynamicRhythm,
    choreo.subtleTilt,
    foleySfx.enabled
  ].filter(Boolean).length;

  const patchIntro = (patch: Partial<DslIntroTourConfig>) => {
    onUpdateCameraDirectives({ ...introTour, ...patch }, choreo, fixedSubtitles, foleySfx);
  };

  const patchChoreo = (patch: Partial<DslMotionChoreography>) => {
    onUpdateCameraDirectives(introTour, { ...choreo, ...patch }, fixedSubtitles, foleySfx);
  };

  const patchSubtitles = (patch: Partial<DslFixedSubtitlesConfig>) => {
    onUpdateCameraDirectives(introTour, choreo, { ...fixedSubtitles, ...patch }, foleySfx);
  };

  const patchFoley = (patch: Partial<DslFoleySfxConfig>) => {
    onUpdateCameraDirectives(introTour, choreo, fixedSubtitles, { ...foleySfx, ...patch });
  };

  const handleReloadSfxFolder = async () => {
    setIsReloadingSfx(true);
    try {
      const next = await loadFoleySfxLibrary(true);
      setFoleyStatus(next);
    } finally {
      setIsReloadingSfx(false);
    }
  };

  const hasIntroPresentation = scene.cameraTrack.length >= 3;

  return (
    <div className="choreo-popover-wrap">
      {isOpen && (
        <div
          className="choreo-popover-card"
          style={{ maxHeight: '78vh', overflowY: 'auto' }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="choreo-popover-header">
            <span>🎬 Dirección de Cámara</span>
            <button
              type="button"
              className="choreo-close-btn"
              onClick={() => setIsOpen(false)}
              title="Cerrar panel"
            >
              <X size={13} />
            </button>
          </div>

          <label className="choreo-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(introTour.enabled)}
              onChange={(e) => patchIntro({ enabled: e.target.checked })}
            />
            <span>
              <strong>Intro Flythrough</strong> (Visual Roadmap)
            </span>
          </label>

          {introTour.enabled && (
            <div className="choreo-subpanel">
              <div className="choreo-field">
                <span>Recorrido</span>
                <select
                  value={introTour.direction ?? 'overview-dive'}
                  onChange={(e) =>
                    patchIntro({ direction: e.target.value as IntroTourDirection })
                  }
                >
                  <option value="overview-dive">Mapa completo → Nodo 1 (suave)</option>
                  <option value="forward">Barrido directo (Inicio → Fin)</option>
                  <option value="reverse">Barrido inverso (Fin → Nodo 1)</option>
                </select>
              </div>

              <div className="choreo-field">
                <span>Velocidad / Aterrizaje</span>
                <select
                  value={
                    introTour.syncToLandingShot && (introTour.landOnShotIndex ?? 0) > 0
                      ? 'sync-c1'
                      : String(introTour.duration ?? 7.2)
                  }
                  onChange={(e) => {
                    if (e.target.value === 'sync-c1') {
                      patchIntro({
                        landOnShotIndex: 2,
                        syncToLandingShot: true
                      });
                    } else {
                      patchIntro({
                        landOnShotIndex: 0,
                        syncToLandingShot: false,
                        duration: Number(e.target.value)
                      });
                    }
                  }}
                >
                  <option value="5.5">Nodo 1 (5.5s moderado)</option>
                  <option value="7.2">Nodo 1 (7.2s lento mientras habla)</option>
                  <option value="9">Nodo 1 (9.0s muy pausado)</option>
                  {hasIntroPresentation && (
                    <option value="sync-c1">Sincronizar al fin de Presentación → Cap. 1</option>
                  )}
                </select>
              </div>
            </div>
          )}

          <label className="choreo-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(fixedSubtitles.enabled)}
              onChange={(e) => patchSubtitles({ enabled: e.target.checked })}
            />
            <span>
              <strong>Subtítulos fijos</strong> siempre visibles
            </span>
          </label>

          {fixedSubtitles.enabled && (
            <div className="choreo-subpanel">
              <label className="choreo-toggle-row" style={{ margin: 0 }}>
                <input
                  type="checkbox"
                  checked={fixedSubtitles.hideCanvasNarrationCards !== false}
                  onChange={(e) =>
                    patchSubtitles({ hideCanvasNarrationCards: e.target.checked })
                  }
                />
                <span>Ocultar párrafos del lienzo (agrandar fotos)</span>
              </label>

              <div className="choreo-field">
                <span>Estilo / Respiro</span>
                <select
                  value={`${fixedSubtitles.style ?? 'editorial-cream'}|${fixedSubtitles.introLeadInSeconds ?? 0.8}`}
                  onChange={(e) => {
                    const [style, lead] = e.target.value.split('|');
                    patchSubtitles({
                      style: style as FixedSubtitleStyle,
                      introLeadInSeconds: Number(lead)
                    });
                  }}
                >
                  <option value="editorial-cream|0.8">Cuadro papel clásico · 0.8s respiro</option>
                  <option value="editorial-cream|0">Cuadro papel clásico · 0.0s inmediato</option>
                  <option value="cinema-dark|0.8">Oscuro editorial · 0.8s respiro</option>
                  <option value="cinema-dark|0">Oscuro editorial · 0.0s inmediato</option>
                </select>
              </div>

              <div className="choreo-field">
                <span>Resaltar *palabras clave*</span>
                <select
                  value={fixedSubtitles.highlightStyle ?? 'highlighter-yellow'}
                  onChange={(e) =>
                    patchSubtitles({
                      highlightStyle: e.target.value as KeywordHighlightStyle
                    })
                  }
                >
                  <option value="highlighter-yellow">Resaltador amarillo cálido</option>
                  <option value="highlighter-sky">Resaltador celeste editorial</option>
                  <option value="hand-underline">Subrayado trazo a mano</option>
                  <option value="none">Sin resaltado</option>
                </select>
              </div>
            </div>
          )}

          <label className="choreo-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(choreo.showGuidePath)}
              onChange={(e) => patchChoreo({ showGuidePath: e.target.checked })}
            />
            <span>Línea guía punteada animada</span>
          </label>

          {choreo.showGuidePath && (
            <div className="choreo-subpanel">
              <div className="choreo-field">
                <span>Viajero en la punta</span>
                <select
                  value={choreo.guideTraveler ?? 'pencil'}
                  onChange={(e) =>
                    patchChoreo({ guideTraveler: e.target.value as GuideTravelerStyle })
                  }
                >
                  <option value="pencil">✏️ Lápiz dibujando</option>
                  <option value="paper-plane">✈️ Avioncito de papel</option>
                  <option value="glow-dot">✨ Punto luminoso</option>
                  <option value="arrow">➤ Flecha clásica</option>
                </select>
              </div>
            </div>
          )}

          <label className="choreo-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(choreo.macroContextZoom)}
              onChange={(e) => patchChoreo({ macroContextZoom: e.target.checked })}
            />
            <span>Zoom de contexto (Macro ↔ Micro)</span>
          </label>

          <label className="choreo-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(choreo.dynamicRhythm)}
              onChange={(e) => patchChoreo({ dynamicRhythm: e.target.checked })}
            />
            <span>Ritmo dinámico (Suave + Whip-Pan)</span>
          </label>

          <label className="choreo-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(choreo.subtleTilt)}
              onChange={(e) => patchChoreo({ subtleTilt: e.target.checked })}
            />
            <span>Inclinación sutil orgánica (Tilt ±2.4°)</span>
          </label>

          <label className="choreo-toggle-row">
            <input
              type="checkbox"
              checked={Boolean(foleySfx.enabled)}
              onChange={(e) => {
                patchFoley({ enabled: e.target.checked });
                if (e.target.checked) void loadFoleySfxLibrary();
              }}
            />
            <span>
              <strong>Sonidos lápiz y papel</strong> (±5% pitch)
            </span>
          </label>

          {foleySfx.enabled && (
            <div className="choreo-subpanel">
              <div className="choreo-field">
                <span>Volumen mezcla</span>
                <select
                  value={String(foleySfx.volume ?? 0.35)}
                  onChange={(e) => patchFoley({ volume: Number(e.target.value) })}
                >
                  <option value="0.2">Suave bajo voz (20%)</option>
                  <option value="0.35">Equilibrado (35%)</option>
                  <option value="0.55">Presente (55%)</option>
                  <option value="0.8">Fuerte (80%)</option>
                </select>
              </div>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 6,
                  fontSize: 11,
                  color: '#94a3b8'
                }}
              >
                <span title="Soltá tus .wav/.mp3 en public/sfx/pencil/ y public/sfx/paper/">
                  public/sfx: {foleyStatus.pencilCount} lápiz · {foleyStatus.paperCount} papel
                </span>
                <div style={{ display: 'flex', gap: 4 }}>
                  <button
                    type="button"
                    className="choreo-close-btn"
                    style={{ width: 'auto', padding: '0 6px', fontSize: 10 }}
                    onClick={() => void previewFoleySample('pencil', foleySfx.volume ?? 0.35)}
                    disabled={foleyStatus.pencilCount === 0}
                    title="Escuchar una muestra de lápiz ahora"
                  >
                    🔊 Lápiz
                  </button>
                  <button
                    type="button"
                    className="choreo-close-btn"
                    style={{ width: 'auto', padding: '0 6px', fontSize: 10 }}
                    onClick={() => void previewFoleySample('paper', foleySfx.volume ?? 0.35)}
                    disabled={foleyStatus.paperCount === 0}
                    title="Escuchar una muestra de papel ahora"
                  >
                    🔊 Papel
                  </button>
                  <button
                    type="button"
                    className="choreo-close-btn"
                    onClick={() => void handleReloadSfxFolder()}
                    title="Volver a escanear public/sfx/pencil/ y public/sfx/paper/"
                    disabled={isReloadingSfx}
                  >
                    <RefreshCw size={11} />
                  </button>
                </div>
              </div>
            </div>
          )}

          <button
            type="button"
            className="choreo-play-btn"
            onClick={() => {
              onPlayFromStart();
              setIsOpen(false);
            }}
          >
            <Play size={12} />
            Probar desde 00:00
          </button>
        </div>
      )}

      <button
        type="button"
        className={`corner-pill-btn ${activeFeaturesCount > 0 ? 'active' : ''}`}
        onClick={() => setIsOpen((p) => !p)}
        title="Configurar Intro Flythrough, subtítulos con resaltador, viajero, macro-zoom y sonidos Foley"
      >
        <Clapperboard size={12} />
        Dirección{activeFeaturesCount > 0 ? ` (${activeFeaturesCount})` : ''}
      </button>
    </div>
  );
};
