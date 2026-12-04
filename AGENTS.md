# Guía Maestro del Proyecto para Agentes de IA (`AGENTS.md`)

Bienvenido al repositorio del **Editor de Videos / Animador de Imágenes en Canvas Infinito impulsado por IA**.
Este archivo sirve como mapa mental rápido para que cualquier IA comprenda de inmediato cómo está organizado el proyecto y qué reglas debe respetar.

## 1. Reglas Obligatorias (`.agents/rules/`)
- **[Convención de Git](./.agents/rules/git-commits.md)**: Todos los commits y pushes DEBEN escribirse en **español en modo IMPERATIVO** (`Agrega`, `Refacciona`, `Corrige`, `Actualiza`, `Elimina`) e incluir obligatoriamente un **body explicando el porqué** de la decisión.
- **[Arquitectura y SRP](./.agents/rules/architecture.md)**: Cada archivo tiene **una única responsabilidad**. Está prohibido mezclar motor de renderizado, gramática del DSL, gestión de proyectos y componentes React en un mismo archivo.
- **[Coherencia Visual y Visibilidad Real](./.agents/rules/visual-coherence.md)**: Toda escena debe mostrar simultáneamente **título visible, fotografía real coherente con lo narrado y texto visible** (cero escenas en blanco, cero acciones de timeline no soportadas, cero relleno ni imágenes fuera de tema). Antes de entregar cualquier video, el agente DEBE correr **ambos auditores**:
  1. `npm run audit:scene -- projects/<id>/scene.dsl.json` (verifica cuadro a cuadro en `BASE` y tras `AUTOSYNC` que el 100% de las tomas muestren título + imagen + texto con `opacity >= 0.9`, `0` acciones sin soporte, `0` nodos invisibles, `0` solapamientos y `0` desbordes en `16:9` y `9:16`).
  2. `npm run audit:images -- projects/<id>/scene.dsl.json --sheets <dir>` e inspeccionar visualmente **todas las hojas de contacto** con `read_file`.

## 2. Stack Tecnológico Elegido y Justificación
- **Lenguaje**: **TypeScript (Strict Mode)** — Garantiza contratos exactos entre el lenguaje interno (DSL) que genera la IA y el motor de animación.
- **Bundler / Entorno**: **Vite + React** — Para la interfaz de usuario del editor (paneles, línea de tiempo, chat de IA, explorador de proyectos aislados).
- **Motor Gráfico (`src/engine/`)**: **Canvas 2D acelerado con Cámara Virtual 2.5D y Físicas Spring deterministas** (desacoplado de React). Evalúa cualquier instante `t` (en segundos) de forma pura `renderFrame(scene, t)`, lo que permite tanto previsualizar a 60 FPS como exportar video frame a frame con precisión matemática.
- **Lenguaje Interno (`src/dsl/`)**: **JSON Declarativo Tipado (MotionCanvas-DSL)** con posicionamiento absoluto/relativo (`rightOf`, `below`, `center`), cámara virtual (`focusOn`, `moveTo`, `zoomTo`, `shake`) y primitivas de animación de alto nivel (`popIn`, `popOut`, `float`, `wiggle`, `pulse`, `orbit`, `typewriter`).

## 3. Mapa de Directorios

```text
EDITOR/
├── .agents/
│   └── rules/
│       ├── git-commits.md               # Regla: Español Imperativo + Body con el "porqué"
│       └── architecture.md              # Regla: SRP y aislamiento por proyecto de video
├── projects/                            # Contenedor raíz de proyectos de video aislados
│   └── <project-id>/                    # Cada video tiene su carpeta 100% independiente
│       ├── project.manifest.json        # Configuración del video (FPS, resolución, autor, fechas)
│       ├── scene.dsl.json               # Escena del canvas infinito y línea de tiempo en DSL
│       ├── chat.history.json            # Historial de prompts de IA exclusivo de este video
│       ├── assets/                      # Recursos multimedia exclusivos de este proyecto
│       │   ├── images/
│       │   ├── svgs/
│       │   └── audio/
│       └── exports/                     # Videos/snapshots renderizados de este proyecto
└── src/
    ├── shared/                          # Utilidades puras sin estado
    │   ├── math.ts                      # Interpolación, vectores, matrices 2.5D
    │   └── id.ts                        # Generador de identificadores únicos
    ├── dsl/                             # Lenguaje interno del editor (lo que lee/escribe la IA)
    │   ├── dslTypes.ts                  # Contratos TypeScript de nodos, cámara y acciones
    │   ├── dslValidator.ts              # Validación y sanitización del DSL generado por IA
    │   ├── layoutResolver.ts            # Resuelve posiciones relativas (rightOf, below, etc.)
    │   └── dslReference.ts              # Especificación del lenguaje para el System Prompt del LLM
    ├── engine/                          # Motor determinista del Canvas Infinito (0% React)
    │   ├── easings.ts                   # Curvas cubic-bezier y físicas de resorte (spring pop-up)
    │   ├── svgIcons.ts                  # Íconos vectoriales nativos dibujados en Canvas 2D
    │   ├── textMeasure.ts               # Medición y salto de línea automático para ajuste de textos
    │   ├── textLayout.ts                # Cálculo de cajas tipográficas y extensión real dibujada
    │   ├── textRenderer.ts              # Renderiza textos editoriales y sellos vintage dentro de su caja
    │   ├── nodeBounds.ts                # Calcula cajas envolventes (bounding boxes) con rotación y animaciones
    │   ├── sceneOverlapSolver.ts        # Resuelve relativeTo exacto y elimina solapamientos entre texto e imagen
    │   ├── cameraAutoFramer.ts          # Encuadra y centra automáticamente cada toma dentro del margen seguro
    │   ├── cameraEvaluator.ts           # Calcula posición (x,y), zoom, rotación y parallax 2.5D
    │   ├── nodeEvaluator.ts             # Calcula estado visual de cada imagen/SVG/texto en el segundo t
    │   ├── backgroundRenderer.ts        # Fondos de papel antiguo con grano procedural y viñeta
    │   ├── imageCache.ts                # Carga asíncrona y caché CORS-safe de imágenes externas
    │   ├── internetImageSearch.ts       # Búsqueda de imágenes en Wikipedia/Wikimedia y proxy CORS
    │   ├── audioController.ts           # Sincronización multipista (voz + música) con el reloj del timeline
    │   ├── localDiskAudioVault.ts       # Cliente HTTP local para guardar/restaurar WAV y clips MP3 en disco
    │   ├── audioPersistenceStore.ts     # Persistencia doble (disco físico + IndexedDB) para sobrevivir reinicios
    │   ├── musicLoopBuilder.ts          # Motor DSP de bucle instrumental inteligente (trim, crossfade, fades)
    │   ├── youtubeFrameOverlay.ts       # Simulador de pantalla YouTube 16:9 y Shorts 9:16 con HUD
    │   ├── narrationExtractor.ts        # Extrae guion por escena y re-sincroniza tiempos a la voz real
    │   ├── speechAudioAnalyzer.ts       # Analiza PCM real, recorta silencios y blinda cero solapamientos
    │   ├── elevenLabsClipCache.ts       # Caché IndexedDB por frase/voz para no repetir gasto de tokens
    │   ├── narrationWavAssembler.ts     # Ensamblador WAV 44.1 kHz con barrera anti-solapamiento y parches
    │   ├── ttsPronunciationFormatter.ts # Preprocesador fonético TTS para pausar letras sueltas (vitamina C, K, LDL)
    │   ├── freeNeuralTtsClient.ts       # Cliente TTS neuronal gratuito ilimitado (edge-tts local en D:)
    │   ├── elevenLabsClient.ts          # Cliente TTS de ElevenLabs y catálogo de voces premade gratis
    │   ├── mp4Exporter.ts               # Codificador determinista 60 FPS a MP4 con WebCodecs y audio
    │   └── canvasRenderer.ts            # Dibuja fotografías en papel, láminas de patente y recorte de cuadro
    ├── projects/                        # Gestión aislada de cada proyecto de video
    │   ├── projectTypes.ts              # Estructura de un paquete de proyecto aislado
    │   ├── defaultProjects.ts           # Proyectos semilla autocontenidos
    │   └── projectRepository.ts         # Repositorio de proyectos (aislamiento, exportación JSON/bundle)
    ├── ai/                              # Cerebro de IA que traduce prompts al lenguaje DSL
    │   ├── systemPromptBuilder.ts       # Construye el contexto exacto del proyecto actual para el LLM
    │   ├── masterPromptTemplate.ts      # Generador de Prompt Maestro para copiar/pegar en LLMs externos
    │   └── promptToDslEngine.ts         # Intérprete local + conector API LLM para editar la escena por chat
    └── ui/                              # Interfaz profesional del editor dividida por panel y modal
        ├── project-switcher/            # Selector y creador de proyectos aislados
        ├── canvas-viewport/             # Visor interactivo del canvas cuasi infinito
        ├── ai-chat-panel/               # Chat de IA que modifica el DSL del proyecto activo
        ├── ai-prompt-modal/             # Modal de Prompt Maestro e importación/exportación JSON
        ├── audio-modal/                 # Gestor de pista de audio y narrador automático ElevenLabs
        ├── export-modal/                # Modal de renderizado y descarga de video MP4 a 60 FPS
        ├── image-search-modal/          # Buscador visual de imágenes de archivo en internet
        ├── dsl-code-panel/              # Editor en vivo del lenguaje interno (DSL)
        ├── timeline-panel/              # Línea de tiempo multipista y controles de reproducción
        └── inspector-panel/             # Propiedades del nodo seleccionado y carpeta de assets del proyecto
```

## 4. Flujo Obligatorio al Crear Nuevos Proyectos de Video
Antes de generar el `scene.dsl.json` de cualquier proyecto de video nuevo, el agente DEBE preguntar al usuario cómo quiere armar la **introducción** (además del tono, estética y variante de español):
- Si desea incluir una **intro de presentación del canal/personaje** (ej. *"Hola, soy Juana, nutrióloga, aunque aquí todos me llaman Juana La Sana..."* — **NO mencionar Nueva Zelanda ni acento extranjero**, ya que ahora el canal usa voces neuronales nativas en español) o arrancar directo con el gancho del tema.
- Qué orden y duración prefiere para los primeros segundos (ej. gancho del tema en `00:00–00:07` + presentación breve en `00:07–00:15`), asegurando que los nodos de intro usen prefijo `intro-*`, que el título del primer nodo visual lleve `showChannelLogo: true` (muestra automáticamente en círculo 1:1 el logo ubicado en `public/channel-logo/`, carpeta privada ignorada por Git) y que el Capítulo 1 no repita el saludo.

### Regla Obligatoria de Locución Clara para Letras Sueltas, Siglas y Preguntas (TTS)
- **Letras sueltas y siglas**: al escribir guiones en español para cualquier video nuevo (y en el motor TTS automático `src/engine/ttsPronunciationFormatter.ts`), **NUNCA dejar letras solas pegadas sin respiro** donde el sintetizador las diga apuradas y confusas (por ejemplo `vitamina C` dicha como un "ce" inaudible de 140 ms, o `la K y la A`, `B9`, `B12`, `D3`, `colesterol LDL`). En el texto visible del `scene.dsl.json`, conservar la ortografía editorial limpia (`vitamina C`, `vitamina K`, `colesterol LDL`); y `formatTextForNaturalSpanishTts()` convierte automáticamente antes de sintetizar en `edge-tts` y `ElevenLabs` cada letra suelta a su pausa fonética clara (`vitamina C` → `vitamina, Ce,`, `vitamina K` → `vitamina, Ka,`, `como la K y la A` → `como la, Ka, y la, A`, `LDL` → `L, D, L`).
- **Preguntas `¿...?` con entonación ascendente natural (`≤ 12 palabras`)**: las voces neuronales en español pierden la subida tonal al final cuando una sola pregunta supera ~14 palabras. Al redactar guiones, **NUNCA escribir preguntas largas de 16–25 palabras dentro de un solo `¿...?`**. Usar siempre el patrón de 2 tiempos: **planteo breve + punto `.` + pregunta directa de máximo 12 palabras** (ej.: *"Combinar algo tan humilde como repollo o col con lentejas guarda un secreto. ¿Sabías que multiplica lo que tu cuerpo absorbe en una sola comida?"*). Como red de seguridad adicional, `formatTextForNaturalSpanishTts()` también segmenta automáticamente preguntas largas (`> 14` palabras) antes de enviarlas al motor TTS.

### Regla Obligatoria de Privacidad en Git (Videos y Proyectos Personales)
- **NUNCA subir a GitHub** los proyectos de video privados del usuario (canal *Juana La Sana* u otros canales propios bajo `projects/<project-id>/`) ni archivos de video/audio (`*.mp4`, `*.webm`, `*.mov`, `*.wav`, `*.mp3`, `exports/`, `assets/audio/`).
- `.gitignore` ignora por defecto todo `projects/*` salvo los 3 demos públicos del portfolio (`historia-nikola-tesla-10m`, `explicacion-ia-cerebro`, `lanzamiento-startup-fintech`).
- `src/projects/defaultProjects.ts` descubre automáticamente cualquier proyecto presente en disco mediante `import.meta.glob`, por lo que al crear nuevos videos en `projects/<id>/` quedan disponibles al instante en local sin editar `src/` y sin riesgo de filtrarlos en GitHub. **Prohibido usar `git add -f`** sobre carpetas de proyectos privados.

### Regla Obligatoria de Ritmo Visual Multi-Foto, Intro Aérea y Separación de Temas (`chapter-zigzag`)
- **Intro aérea limpia (`landOnShotIndex: 1`, `syncToLandingShot: true`)**: cuando el video usa `introTour`, la Toma 0 (`at: 0`, `zoom: 0.25`) debe ser una **intro aérea pura sin imágenes propias** (solo vuelo sobre el mapa + voz y subtítulo fijo del gancho). Durante el vuelo no se dibujan trazos de lápiz ni caen `photoStack`; en el nodo de aterrizaje el **título queda firme** y el espacio de la foto muestra un **marco editorial de líneas punteadas** hasta que aterriza la cámara y arranca la narración de ese nodo.
- **Cadencia visual de 2 a 3 imágenes por nodo según longitud del texto (`photoStack`)**: para que el espectador no se aburra nunca, cada nodo debe mostrar una fotografía nueva aproximadamente cada **2.3–3.2 segundos**:
  - Escenas cortas (`< 18` palabras): **2 fotografías** (imagen base + 1 en `photoStack`).
  - Escenas medias o largas (`≥ 18` palabras, el estándar de documentales de 10 min): **3 fotografías** (imagen base + 2 en `photoStack`), usando **`triggerWord`** (la palabra clave exacta que nombra ese ingrediente/concepto en la narración, ej. `triggerWord: "zanahoria"`, `triggerWord: "mango"`) para que al sintetizar con `edge-tts` (`WordBoundary`) la foto y su sonido de papel caigan al milisegundo real en que Juana pronuncia esa palabra (y dejando `delay` libre para reparto proporcional si no aplica `triggerWord`).
  - **Coherencia estricta:** las 2 o 3 fotos de cada nodo deben coincidir literalmente con los conceptos/ingredientes mencionados en cada tramo de la frase (y todas pasan por `audit:images --sheets` e inspección visual).
- **Separación de capítulos / nuevo tema con lápiz en zig-zag (`transitionStyle: "chapter-zigzag"`)**: siempre que se cierra un bloque temático o frase puente (ej. *"Vamos a recorrer cada mecanismo..."*, inicio de cada capítulo `C1..C10` o paso al Tablero Resumen), el keyframe de cámara del primer nodo del nuevo tema DEBE usar:
  - `transitionStyle: "chapter-zigzag"`, `speedPreset: "smooth"`, `easing: "smoothCinematic"`, `duration: 2.35` (y ranura base extendida ~`+1.8 s`, con entrada de imagen en `at + 1.65`, título en `at + 1.82` y `typewriter` en `at + 2.05`).
  - El motor dibuja el **lápiz zig-zagueando más lento** entre temas con zoom-out suave, sincroniza el audio Foley de lápiz largo (`2.35 s`) y `narrationExtractor.ts` preserva la **pausa narrativa de `2.05 s`** automáticamente incluso después de correr `AUTOSYNC` con voz real.

- **Criterio de Dirección Visual Automática y Composiciones Multi-Tarjeta ("no solo nodos uno a uno")**:
  - Cuando el usuario entregue una idea o tema de video nuevo, el agente actúa como **director editorial** y elige automáticamente el ritmo y el tipo de bloque más útil para cada momento del guion sin necesidad de que el usuario lo pida toma por toma:
    - **~75–80% columna vertebral fotográfica**: nodos `type: "image"` con 2–3 fotografías reales (`photoStack` + Micro Ken Burns automático).
    - **4 a 6 bloques `type: "editorial"` (cada ~60–100 s)** usados *solo* donde potencian la comprensión:
      - `stat-callout`: cifra, porcentaje o multiplicador potente (*"70% de tus defensas"*, *"400% más absorción"*).
      - `versus-split`: contraste directo A vs. B con 2 fotos reales verificadas (`good` ✓ / `bad` ✕).
      - `editorial-chart`: curvas de evolución, picos, caídas o comparativas numéricas (`mode: "curve"` o `mode: "bars"`).
      - `checklist-card`: pasos accionables, listas de compra o cierres prácticos tildados a mano.
    - **1 a 2 composiciones espaciales multi-tarjeta por video** para aprovechar el Canvas Infinito 2.5D y romper la sensación de diapositivas 1 a 1:
      - **Estación Macro → Detalle 1 → Detalle 2 → Detalle 3 → Macro** (ej. *"Los 3 desayunos reales"* o *"Los 3 pilares"*): agrupar 3 tarjetas juntas sobre la mesa, presentarlas en plano abierto (`zoom ~0.68`), deslizar en primer plano sobre cada una con recorridos cortos y cerrar viéndolas juntas.
      - **Tira cronológica horizontal** (ej. `07:00 → 08:00 → 13:00 → 22:00`): 3–4 nodos alineados en una misma fila con paneo horizontal suave siguiendo el hilo del día o proceso.
      - **Causa → Consecuencia en encuadre compartido**: presentar un gráfico o foto y revelar inmediatamente a su lado o debajo (`relativeTo`) el `stat-callout` o `checklist-card` que responde a esa premisa.
  - Todas las fotografías (`type: "image"`, `photoStack` y fotos embebidas en bloques editoriales) llevan **Micro Ken Burns interno determinista** (`src/engine/kenBurnsHelper.ts`, activo por defecto vía `motionChoreography.photoKenBurns !== false`).
  - Cualquier fotografía embebida en `stat-callout` o `versus-split` es auditada automáticamente por `audit:images --sheets` y precargada antes del cuadro 0 en MP4.

### Regla Obligatoria de Recursos Visuales (Cero SVGs Personalizados y Auditoría Visual Real)
- **PROHIBIDO crear nodos `type: "svg"` o dibujar íconos/vectores personalizados** (como `brain`, `sparkles`, `chart`, `bolt`, `globe`, `star`, `rocket`, etc.).
- **100% de los elementos visuales deben ser `type: "image"`** (fotografías reales/láminas históricas verificadas) o **`type: "editorial"`** (bloques editoriales nativos del motor: `stat-callout`, `versus-split`, `checklist-card`, `editorial-chart`).
- **Auditoría obligatoria de visibilidad escena por escena (`npm run audit:scene`)**: antes de entregar cualquier video nuevo o editado, el agente DEBE ejecutar `npm run audit:scene -- projects/<id>/scene.dsl.json` y confirmar **0 errores** (100% de las tomas con título visible + imagen visible + texto visible tanto en la línea base como tras `AUTOSYNC`, cero acciones desconocidas/no soportadas en `nodeEvaluator.ts`, cero nodos huérfanos invisibles, cero solapamientos y cero desbordes en `16:9` y `9:16`). **Nunca se puede entregar un video si en alguna toma falta el título o falta la imagen.**
- **Coherencia temática estricta + inspección visual obligatoria (ver [`.agents/rules/visual-coherence.md`](./.agents/rules/visual-coherence.md))**: antes de dar por listo cualquier `scene.dsl.json`, el agente DEBE ejecutar `npm run audit:images -- projects/<id>/scene.dsl.json --sheets <carpeta-temporal>` y **mirar con visión (`read_file`) todas las hojas de contacto generadas** para confirmar con sus propios ojos que cada imagen corresponde exactamente a la frase hablada (reemplazando cualquier foto de relleno, química/metálica, distorsionada o fuera de tema y volviendo a auditar).
