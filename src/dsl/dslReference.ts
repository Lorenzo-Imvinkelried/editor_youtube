/**
 * Responsabilidad Única: Documentar la gramática del lenguaje interno (DSL) para que tanto
 * el usuario como cualquier LLM entiendan las primitivas disponibles (incluyendo textos y marco YouTube).
 */

export const DSL_LANGUAGE_REFERENCE = `
# Especificación del Lenguaje Interno (MotionCanvas-DSL v1.1)

El editor utiliza un lenguaje declarativo JSON diseñado específicamente para ser escrito por LLMs:

1. **Formato de Pantalla YouTube (\`aspectRatio\`)**:
   - \`"16:9"\`: Formato estándar de YouTube horizontal (1920x1080).
   - \`"9:16"\`: Formato vertical para YouTube Shorts / Reels (1080x1920).

2. **Nodos en el Canvas Infinito (\`nodes[]\`)**:
   - \`id\`: Identificador único semántico (ej. \`"titulo-principal"\`, \`"foto-infusion"\`).
   - \`type\`: Usar SIEMPRE \`"text"\` para textos y \`"image"\` (con \`src\` verificado o \`imageQuery\` preciso y coherente con lo narrado) para todos los elementos visuales. **NO generar nodos \`"svg"\` ni íconos vectoriales personalizados.**
   - \`fontFamily\` (para \`type: "text"\`):
     - \`"display"\` (Impact / Montserrat Black — titulares de YouTube)
     - \`"serif"\` (Georgia / Editorial — estilo ensayo)
     - \`"mono"\` (Fira Code — estilo código / técnico)
     - \`"handwritten"\` (Manuscrita / apuntes sobre lienzo)
     - \`"sans"\` (Inter — limpia y moderna)
   - \`textVariant\` (formas visuales de texto):
     - \`"3d-pop"\` (Texto 3D extruido con borde grueso)
     - \`"highlight-box"\` (Cinta resaltadora estilo documental Vox)
     - \`"neon-glow"\` (Texto neón luminoso)
     - \`"curved-arc"\` (Texto curvo en arco)
     - \`"outline-hollow"\` (Texto hueco con contorno)
     - \`"pill-badge"\` (Cápsula redondeada)
   - \`relativeTo\`: \`{ targetId, direction: "rightOf" | "leftOf" | "above" | "below", gap, align?: "anchor" | "keepAxis" }\` (resuelto con cajas reales medidas para evitar solapamientos).
   - \`autoAvoidOverlap\`: \`true\` por defecto en la raíz de la escena (el motor separa automáticamente cualquier texto que invada una imagen).
   - \`autoFillFrame\`: \`true\` por defecto en la raíz de la escena (auto-zoom inteligente que llena la pantalla 16:9 o 9:16 sin desbordar jamás el borde).

3. **Acciones de Línea de Tiempo (\`timeline[]\`)**:
   - **Entradas soportadas** (OBLIGATORIO usar solo acciones válidas; cualquier nodo con \`initialOpacity: 0\` debe recibir una entrada explícita): \`popIn\`, \`fadeIn\`, \`bounceIn\`, \`zoomIn\`, \`paperDrop\` (apilado táctil sobre escritorio), \`slideInLeft\`, \`slideInRight\`, \`slideInUp\`, \`slideInDown\`, \`flipIn3D\`, \`unfoldWidth\`, \`blurFadeIn\`, \`spiralIn\`.
   - \`typewriter\`: Escritura progresiva letra por letra para nodos de texto narrativo.
   - **Movimiento / salida**: \`float\`, \`orbit\`, \`pendulum\`, \`wiggle\`, \`pulse\`, \`neonFlicker\`, \`spin\`, \`moveTo\`, \`scaleTo\`, \`rotateTo\`, \`popOut\`.
   - **Dirección de cámara cinematográfica (opcional en la raíz de la escena)**:
     - \`introTour\`: \`{ enabled: true, direction: "reverse" | "forward" | "overview-dive", duration: 7.2, landOnShotIndex: 0, syncToLandingShot?: boolean }\` (Visual Roadmap completo con aterrizaje suave).
     - \`motionChoreography\`: \`{ showGuidePath: true, guideTraveler: "pencil" | "paper-plane" | "glow-dot" | "arrow", macroContextZoom: true, dynamicRhythm: true, subtleTilt: true, defaultSpeedPreset: "smooth" | "whip" }\`.
     - \`fixedSubtitles\`: \`{ enabled: true, hideCanvasNarrationCards: true, introLeadInSeconds: 0.8, style: "editorial-cream" | "cinema-dark", highlightStyle: "highlighter-yellow" | "highlighter-sky" | "hand-underline" | "none" }\`. Marcá palabras clave en cualquier texto con \`*palabra clave*\` o \`highlightWords: [...]\` para pintar un resaltador orgánico de izquierda a derecha (los \`*\` se quitan automáticamente antes del TTS).
     - \`photoStack\` (en nodos \`type: "image"\`): arreglo \`[{ src, label?, delay?, rotation? }]\` para apilar 2–3 fotos con borde blanco, sombra suave y rotación \`±3°\` sobre el mismo nodo cada 3–4s.
     - \`foleySfx\`: \`{ enabled: true, volume: 0.2, pitchVariation: 0.05, pencilOnTravel: true, paperOnDrop: true }\` (usa muestras de \`public/sfx/pencil/\` y \`public/sfx/paper/\`).
     - Por toma en \`cameraTrack[]\`: \`speedPreset: "smooth" | "whip"\` y \`transitionStyle: "travel" | "macro-bridge" | "stack"\`.
   - **Locución TTS clara:** las letras sueltas (como \`vitamina C\`, \`vitamina K\`, \`B12\`, \`D3\`) y siglas (\`LDL\`, \`HDL\`, \`ADN\`, \`EGCG\`) se pausan fonéticamente en \`ttsPronunciationFormatter\`, y las preguntas \`¿...?\` deben tener idealmente \`≤ 12\` palabras (planteo breve + \`.\` + pregunta corta) para conservar siempre la elevación natural al final.
`.trim();
