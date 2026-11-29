# Regla Obligatoria de Coherencia Visual y Visibilidad Real (`visual-coherence.md`)

Cada escena de un video debe mostrar simultáneamente **título visible, fotografía real directamente relacionada con lo narrado y texto narrativo visible**. Está estrictamente prohibido publicar o entregar un proyecto donde en alguna escena falte el título, falte la imagen, existan nodos ocultos por acciones no soportadas o haya imágenes "de relleno" fuera de tema.

## 1. Principio de Correspondencia Literal y Visibilidad Completa
- **Visibilidad garantizada 100% del tiempo**:
  - Todo nodo con `initialOpacity: 0` o `initialScale: 0` DEBE tener una acción de entrada soportada por `src/engine/nodeEvaluator.ts` (`popIn`, `fadeIn`, `bounceIn`, `zoomIn`, `slideInLeft`, `slideInRight`, `slideInUp`, `slideInDown`, `flipIn3D`, `unfoldWidth`, `blurFadeIn`, `spiralIn`, `typewriter`).
  - Cada toma de cámara debe mostrar su título, su fotografía y su texto asentados (`opacity >= 0.9`, `scale >= 0.85`) tanto en la línea base como tras `Auto-sincronizar tiempos`.
- **Si la voz habla de un ingrediente, acción o concepto concreto, la imagen DEBE mostrar exactamente ese ingrediente, acción o concepto**:
  - ✅ Voz: *"si hierves el repollo durante media hora pierdes vitamina C"* → Foto de **repollo cocinándose/cortándose**, nunca un pimiento rojo.
  - ✅ Voz: *"evita tomar té o café justo con las lentejas"* → Foto de **taza de té o café**, nunca naranjas.
  - ✅ Voz: *"añade las lentejas remojadas a la olla"* → Foto de **lentejas cocinándose en olla**, nunca una cebolla sola.
  - ✅ Voz: *"agrega el repollo en tiras los últimos cinco minutos"* → Foto de **repollo en tiras / salteándose**, nunca zanahorias.
- **PROHIBIDO usar imágenes de laboratorio, metales crudos, ampollas clínicas o artículos engañosos de Wikipedia** en videos de nutrición/cocina cotidiana (ej.: cubos de hierro electrolítico, trozos de potasio metálico, cristales de yodo, ampollas hospitalarias, hojas de arce japonés para "antocianinas", enfermedades de plantas como *Black rot*, insectos/orugas o diagramas moleculares 3D).
- **Cero SVGs personalizados**: el 100% de los nodos visuales siguen siendo `type: "image"` con fotografías reales o láminas editoriales/botánicas limpias.
- **Calidad antes que variedad artificial**: si hace falta mostrar un ingrediente en varias escenas, buscar fotografías distintas y auténticas de ese ingrediente/plato real, **jamás meter un ingrediente ajeno** solo por no repetir tema.

## 2. Flujo de Auditoría Obligatoria Antes de Entregar Cualquier Video
Antes de dar por terminado un `scene.dsl.json` nuevo o editado, el agente DEBE ejecutar los 4 pasos siguientes sin excepción:

1. **Correr el auditor automático de visibilidad, completitud y encuadre**:
   ```bash
   npm run audit:scene -- projects/<project-id>/scene.dsl.json
   ```
   El script evalúa con el motor real (`nodeEvaluator`, `cameraEvaluator`, `sceneOverlapSolver`, `narrationExtractor`) **todas y cada una de las tomas** tanto en tiempo base como tras simular `AUTOSYNC` de voz, exigiendo **0 errores**:
   - **100% de las tomas con título visible, imagen visible y texto visible** (`opacity >= 0.9`, `scale >= 0.85`, `scaleX/Y >= 0.85`).
   - **0 acciones de timeline no soportadas** por `src/engine/nodeEvaluator.ts` y **0 nodos huérfanos invisibles** en todo el proyecto.
   - **0 nodos SVG**, **0 solapamientos** y **0 desbordes** en `16:9` y `9:16`.
2. **Correr el auditor automático de imágenes y generar hojas de contacto**:
   ```bash
   npm run audit:images -- projects/<project-id>/scene.dsl.json --sheets <carpeta-temporal>
   ```
   El script verifica `0` SVGs, `HTTP 200`, dimensiones válidas, banderas rojas de nombre de archivo, coherencia semántica bilingüe (ES/EN) contra el texto hablado de cada escena y genera **hojas de contacto visuales (`sheet_01.jpg`, `sheet_02.jpg`, ...)** con el texto hablado debajo de cada foto.
3. **Inspección visual real con visión multimodal (`read_file`)**:
   - El agente DEBE abrir y revisar visualmente **TODAS las hojas de contacto generadas** con `read_file`.
   - Para cada celda, comprobar con los propios ojos: *(a)* ¿la imagen muestra realmente lo que dice la narración?, *(b)* ¿se ve apetitosa, nítida, sin marcas de agua, sin texto gigante en otro idioma ni imágenes desagradables/fuera de contexto?
4. **Reemplazo y re-verificación**:
   - Toda escena marcada con error de visibilidad, `MISMATCH`, `WARN` no justificado o rechazada visualmente en las hojas de contacto debe ser corregida y **re-auditada** hasta lograr **0 errores en `audit:scene` y 100% de coherencia texto-imagen**.
