/**
 * Responsabilidad Única: Definir los tipos y contratos del Lenguaje Interno (DSL) del editor.
 * Cualquier IA que genere o modifique una escena debe producir estructuras que cumplan este contrato.
 */

import type {
  DslEditorialBlockConfig,
  DslKenBurnsConfig
} from './editorialTypes';

export type {
  DslChecklistCardConfig,
  DslChecklistItem,
  DslEditorialBlockConfig,
  DslEditorialChartConfig,
  DslEditorialChartSeries,
  DslKenBurnsConfig,
  DslStatCalloutConfig,
  DslVersusSide,
  DslVersusSplitConfig,
  EditorialBlockVariant,
  VersusVerdict
} from './editorialTypes';

export type EasingName =
  | 'linear'
  | 'easeInCubic'
  | 'easeOutCubic'
  | 'easeInOutCubic'
  | 'smoothCinematic'
  | 'whipPan'
  | 'springBouncy'
  | 'springSmooth';

export type CameraSpeedPreset = 'smooth' | 'whip';

export type CameraTransitionStyle = 'travel' | 'macro-bridge' | 'stack' | 'chapter-zigzag';

export type IntroTourDirection = 'reverse' | 'forward' | 'overview-dive';

export interface DslIntroTourConfig {
  enabled: boolean;
  /** Dirección del vuelo inicial: 'reverse' (Fin -> Nodo 1), 'forward' o 'overview-dive' */
  direction?: IntroTourDirection;
  /** Duración en segundos del flythrough (por defecto 4.2s). Si syncToLandingShot es true, se ajusta al inicio de la toma destino. */
  duration?: number;
  /** Segundo de inicio del vuelo (por defecto 0) */
  startAt?: number;
  /** Índice de la toma en cameraTrack sobre la que aterriza (0 = Nodo 1, 2 = C1 tras presentación) */
  landOnShotIndex?: number;
  /** Si es true y landOnShotIndex > 0, sincroniza la duración al segundo exacto de llegada de esa toma (incluso tras Auto-Sync de voz) */
  syncToLandingShot?: boolean;
  /** Cantidad de hitos intermedios muestreados en el mapa para un vuelo fluido sin mareo (3 a 8) */
  waypoints?: number;
  /** Intensidad de estela direccional / motion blur suave en vuelo rápido (0 a 1) */
  motionBlurStrength?: number;
}

export type GuideTravelerStyle = 'pencil' | 'paper-plane' | 'glow-dot' | 'arrow';

export interface DslMotionChoreography {
  /** Dibuja una línea punteada editorial animada conectando el recorrido entre nodos */
  showGuidePath?: boolean;
  /** Color opcional para la línea guía animada */
  guidePathColor?: string;
  /** Elemento animado que recorre la punta de la línea guía ('pencil', 'paper-plane', 'glow-dot', 'arrow') */
  guideTraveler?: GuideTravelerStyle;
  /** Hace zoom-out de contexto (Macro vs Micro) durante viajes entre escenas para mostrar relación espacial */
  macroContextZoom?: boolean;
  /** Alterna ritmo dinámico automático (suave, whip-pan en remates y micro-pausas) para evitar monotonía */
  dynamicRhythm?: boolean;
  /** Agrega una inclinación orgánica sutil (-2.4° a +2.4°) tipo recortes sobre mesa de trabajo */
  subtleTilt?: boolean;
  /** Velocidad predeterminada de cámara ('smooth' suave o 'whip' rápido/seco) */
  defaultSpeedPreset?: CameraSpeedPreset;
  /** Activa Micro Ken Burns interno sutil (zoom/paneo suave dentro del marco) en todas las fotos (default true) */
  photoKenBurns?: boolean;
}

export type FixedSubtitleStyle = 'cinema-dark' | 'editorial-cream';

export type KeywordHighlightStyle =
  | 'highlighter-yellow'
  | 'highlighter-sky'
  | 'hand-underline'
  | 'none';

export interface DslFixedSubtitlesConfig {
  /** Muestra subtítulos fijos en screen-space durante todo el video (plano general, zoom y nodos) */
  enabled: boolean;
  /** Oculta las tarjetas largas editorial-paper en el lienzo para evitar duplicación y agrandar fotos (default true) */
  hideCanvasNarrationCards?: boolean;
  /** Respiro visual inicial en segundos antes de la primera palabra y subtítulo (ej. 0.8s) */
  introLeadInSeconds?: number;
  /** Estilo visual del zócalo fijo inferior */
  style?: FixedSubtitleStyle;
  /** Estilo de resaltado animado (de izq. a der.) para palabras marcadas con *palabra* o highlightWords */
  highlightStyle?: KeywordHighlightStyle;
}

export interface DslFoleySfxConfig {
  /** Activa sonidos foley variados desde public/sfx/pencil y public/sfx/paper */
  enabled: boolean;
  /** Volumen suave en mezcla (default 0.20 para acompañar la voz sin taparla) */
  volume?: number;
  /** Variación de pitch ±% (default 0.05 = ±5%) para evitar el efecto ametralladora */
  pitchVariation?: number;
  /** Dispara muestra de lápiz/marcador cuando la cámara traza la línea guía */
  pencilOnTravel?: boolean;
  /** Dispara muestra de papel/tarjeta al caer fotos o apilar imágenes en un nodo */
  paperOnDrop?: boolean;
}

export interface DslPhotoStackItem {
  /** URL directa verificada de la fotografía adicional que caerá sobre la pila */
  src: string;
  /** Epígrafe opcional impreso en el borde inferior de la nueva foto */
  label?: string;
  /** Consulta descriptiva opcional */
  imageQuery?: string;
  /** Segundos desde el inicio de la toma hasta que cae esta foto (si se omite, se espacia cada ~3.5s) */
  delay?: number;
  /** Palabra o frase corta de la narración que dispara la caída de esta foto al milisegundo exacto (`WordBoundary`) */
  triggerWord?: string;
  /** Rotación sutil aleatoria/determinista sobre el papel (-3° a +3°) */
  rotation?: number;
  /** Desplazamiento horizontal/vertical sutil (px) para efecto pila de fotos real */
  offsetX?: number;
  offsetY?: number;
}

export type RelativeDirection = 'rightOf' | 'leftOf' | 'above' | 'below';

export interface RelativePlacement {
  targetId: string;
  direction: RelativeDirection;
  gap: number;
  /** 'anchor' alinea el eje perpendicular al ancla; 'keepAxis' conserva x/y propio del nodo */
  align?: 'anchor' | 'keepAxis';
}

export type CanvasNodeType = 'image' | 'editorial' | 'svg' | 'text' | 'badge' | 'shape';

export type BuiltinSvgIcon =
  | 'brain'
  | 'cpu'
  | 'sparkles'
  | 'rocket'
  | 'globe'
  | 'chart'
  | 'camera'
  | 'code'
  | 'star'
  | 'bolt'
  | 'portrait';

/** Familias tipográficas semánticas para el DSL */
export type TextFontFamily =
  | 'display'      // Impactante / Titulares estilo YouTube (Arial Black / Montserrat / Bebas)
  | 'sans'         // Moderna y limpia (Inter / System UI)
  | 'serif'        // Editorial / Ensayo cinematográfico (Georgia / Playfair Display)
  | 'mono'         // Código / Datos técnicos (Cascadia Code / Fira Code)
  | 'handwritten'; // Apuntes manuscritos sobre el canvas (Segoe Print / Caveat / Comic Sans)

/** Formas y estilos visuales para nodos de texto */
export type TextShapeVariant =
  | 'editorial-paper' // Tira o recorte de papel antiguo con tinta de imprenta/máquina de escribir
  | 'vintage-stamp'   // Sello de archivo / patente clásica con doble recuadro de tinta
  | 'clean-subtitle'  // Título editorial limpio + fecha/subtítulo debajo
  | 'highlight-box'   // Cinta resaltadora ocre/papel estilo documental
  | '3d-pop'          // Titular con sombra sólida de imprenta
  | 'curved-arc'      // Texto dispuesto en arco clásico
  | 'outline-hollow'  // Texto calado en tinta
  | 'neon-glow'       // Resplandor luminoso (para temas modernos)
  | 'pill-badge';     // Etiqueta de papel/cápsula

export type YouTubeAspectPreset = '16:9' | '9:16';

/** Estilos de fondo con predominio de Arte en Papel Vintage y Documental */
export type BackgroundPresetStyle =
  | 'vintage-paper'     // Papel antiguo crema/hueso con textura de fibra, motas sepia y viñeta cálida (Por defecto)
  | 'sepia-parchment'   // Pergamino sepia cálido estilo patente de 1890
  | 'newsprint-aged'    // Papel de diario / imprenta histórica
  | 'walnut-archive'    // Mesa de archivo de madera oscura cálida (resalta fotos en papel crema)
  | 'midnight-bohr'     // Azul noche profundo radial
  | 'obsidian-clean'    // Negro obsidiana minimalista
  | 'custom-solid';     // Color personalizado

export interface DslCanvasNode {
  id: string;
  label: string;
  /** Subtítulo opcional (ej. años "1856–1943" al costado o debajo estilo Niels Bohr) */
  subtitle?: string;
  type: CanvasNodeType;
  /** Ruta o URL directa de imagen en internet (https://...) */
  src?: string;
  /** Término de búsqueda para que el motor descargue automáticamente una imagen real de internet */
  imageQuery?: string;
  /** Ícono vectorial integrado cuando type === 'svg' */
  icon?: BuiltinSvgIcon;
  /** Contenido textual cuando type === 'text' o 'badge' */
  text?: string;
  /** Fuente tipográfica para nodos de texto */
  fontFamily?: TextFontFamily;
  /** Forma o estilo visual del texto */
  textVariant?: TextShapeVariant;
  /** Tamaño de fuente en píxeles del espacio del canvas */
  fontSize?: number;
  /** Alineación del texto ('center' | 'left' | 'right') */
  textAlign?: 'center' | 'left' | 'right';
  color: string;
  accentColor?: string;
  /** Coordenadas en el canvas cuasi infinito */
  x: number;
  y: number;
  /** Profundidad Z (-0.5 a +0.8) para efecto Parallax 2.5D al mover la cámara */
  z: number;
  width: number;
  height: number;
  /** Posicionamiento semántico opcional para evitar que el LLM pise elementos */
  relativeTo?: RelativePlacement;
  /** Si es true, permite superponer intencionalmente este nodo sin que el motor lo separe */
  allowOverlap?: boolean;
  /** Pila opcional de fotografías adicionales que caen escalonadas (cada 3–4s) sobre la misma tarjeta */
  photoStack?: DslPhotoStackItem[];
  /** Configuración de bloque visual editorial cuando type === 'editorial' */
  editorial?: DslEditorialBlockConfig;
  /** Ajuste opcional de Micro Ken Burns interno en nodos fotográficos */
  kenBurns?: DslKenBurnsConfig;
  /** Lista opcional de palabras/frases clave a resaltar con marcador orgánico (además de *palabra* en el texto) */
  highlightWords?: string[];
  /** Muestra el logo circular del canal (`public/channel-logo/`) a la izquierda de este título */
  showChannelLogo?: boolean;
  /** URL opcional para usar un logo circular distinto al de `public/channel-logo/` */
  channelLogoSrc?: string;
  initialOpacity?: number;
  initialScale?: number;
  initialRotation?: number;
}

export type NodeActionType =
  | 'popIn'
  | 'popOut'
  | 'fadeIn'
  | 'bounceIn'
  | 'zoomIn'
  | 'paperDrop'
  | 'slideInLeft'
  | 'slideInRight'
  | 'slideInUp'
  | 'slideInDown'
  | 'flipIn3D'
  | 'unfoldWidth'
  | 'blurFadeIn'
  | 'spiralIn'
  | 'moveTo'
  | 'rotateTo'
  | 'scaleTo'
  | 'float'
  | 'orbit'
  | 'pendulum'
  | 'neonFlicker'
  | 'wiggle'
  | 'pulse'
  | 'spin'
  | 'typewriter';

export interface DslTimelineAction {
  id: string;
  at: number;
  duration: number;
  targetId: string;
  action: NodeActionType;
  easing?: EasingName;
  params?: {
    x?: number;
    y?: number;
    scale?: number;
    degrees?: number;
    amplitude?: number;
    speed?: number;
    angle?: number;
    overshoot?: number;
    scaleAmount?: number;
    radius?: number;
  };
}

export type CameraActionType = 'focusOn' | 'moveTo' | 'zoomTo';

export interface DslCameraKeyframe {
  at: number;
  duration: number;
  action: CameraActionType;
  targetId?: string;
  x?: number;
  y?: number;
  zoom?: number;
  rotation?: number;
  easing?: EasingName;
  /** Perfil de velocidad para esta toma: 'smooth' (suave/explicativo) o 'whip' (rápido/impacto) */
  speedPreset?: CameraSpeedPreset;
  /** Estilo de transición: 'travel' (paneo normal), 'macro-bridge' (zoom-out de contexto), 'chapter-zigzag' (pausa temática larga con lápiz en zig-zag) o 'stack' (apilar sin mover cámara) */
  transitionStyle?: CameraTransitionStyle;
}

export interface DslWordTiming {
  /** Palabra visible normalizada en el subtítulo */
  w: string;
  /** Inicio absoluto en segundos sobre la pista de voz maestra */
  s: number;
  /** Fin absoluto en segundos sobre la pista de voz maestra */
  e: number;
  /** Índice inicial de carácter en el plainText visible del subtítulo */
  cs: number;
  /** Índice final exclusivo de carácter en el plainText visible del subtítulo */
  ce: number;
}

export interface DslSegmentWordTimings {
  subtitleNodeId: string;
  words: DslWordTiming[];
}

export interface DslAudioTrack {
  /** URL del audio (ObjectURL local, DataURL o link https://...mp3) */
  src: string;
  /** Nombre legible del archivo o pista de audio */
  name: string;
  /** Volumen de reproducción y exportación (0.0 a 1.0) */
  volume: number;
  /** Marcas temporales reales por palabra (`WordBoundary` de edge-tts) para subtítulos, resaltador y `photoStack.triggerWord` */
  wordTimings?: DslSegmentWordTimings[];
}

export interface DslMusicTrack {
  /** URL de la pista instrumental ya procesada en bucle inteligente (Blob URL / link) */
  src: string;
  /** Nombre legible de la canción instrumental */
  name: string;
  /** Volumen base de la música de fondo (0.0 a 1.0) */
  volume: number;
  /** Duración original de la canción en segundos */
  sourceDuration?: number;
  /** Segundos de crossfade igual-potencia en cada empalme inicio-fin */
  crossfadeSeconds?: number;
  /** Fade-in suave al inicio del video */
  fadeInSeconds?: number;
  /** Fade-out suave al final exacto del video */
  fadeOutSeconds?: number;
  /** Recortar silencios muertos al inicio y final antes de empalmar */
  trimSilence?: boolean;
  /** Cantidad de repeticiones calculadas para cubrir todo el video */
  loopCount?: number;
  /** Segundo donde ocurre el primer empalme (para audicionar rápido en el modal) */
  firstSeamAtSeconds?: number;
  /** Atenuar suavemente la música cuando existe narración activa */
  duckUnderVoice?: boolean;
}

export interface DslChapterMarker {
  /** Etiqueta breve mostrada en la barra de saltos del timeline (ej. "C1: Cold Brew") */
  label: string;
  /** Segundo exacto donde inicia el capítulo */
  time: number;
}

export interface DslScene {
  version: string;
  duration: number;
  aspectRatio?: YouTubeAspectPreset;
  /** Estilo de fondo sin líneas (por defecto 'midnight-bohr') */
  backgroundStyle?: BackgroundPresetStyle;
  /** Color central o primario de fondo */
  background: string;
  /** Color exterior del degradado radial */
  backgroundSecondary?: string;
  /** Mostrar líneas de grilla (por defecto false para estética limpia estilo Niels Bohr) */
  showGrid?: boolean;
  /** Activa separación automática anti-solapamiento entre textos e imágenes (por defecto true) */
  autoAvoidOverlap?: boolean;
  /** Escala automáticamente el zoom de cada toma para llenar la pantalla sin desbordar (por defecto true) */
  autoFillFrame?: boolean;
  /** Secuencia opcional de Intro Flythrough / Visual Roadmap mostrando el mapa completo antes de aterrizar */
  introTour?: DslIntroTourConfig;
  /** Directivas opcionales de coreografía de cámara (línea guía, macro-zoom, tilt y ritmo dinámico) */
  motionChoreography?: DslMotionChoreography;
  /** Configuración opcional de subtítulos fijos en pantalla (screen-space) durante todo el video */
  fixedSubtitles?: DslFixedSubtitlesConfig;
  /** Configuración opcional de sonidos foley (lápiz y papel variados con variación de pitch ±5%) */
  foleySfx?: DslFoleySfxConfig;
  gridColor: string;
  audioTrack?: DslAudioTrack;
  /** Pista independiente de música instrumental en bucle inteligente (se mezcla con la voz) */
  musicTrack?: DslMusicTrack;
  /** Marcadores de capítulos opcionales para navegación rápida en videos largos */
  chapters?: DslChapterMarker[];
  nodes: DslCanvasNode[];
  cameraTrack: DslCameraKeyframe[];
  timeline: DslTimelineAction[];
}
