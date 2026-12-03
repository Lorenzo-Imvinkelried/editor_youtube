# Carpeta de Sonidos Foley (`public/sfx/`)

Soltá acá tus archivos de audio (`.wav`, `.mp3`, `.ogg`, `.m4a`) con **cualquier nombre** y el editor los detecta y mezcla automáticamente (tanto en vista previa como al exportar a MP4 a 60 FPS), rotando entre muestras sin repetir dos seguidas y aplicando una variación suave de tono (**±5%**) para evitar el efecto ametralladora.

## Estructura de subcarpetas

- `public/sfx/pencil/` → **3 a 4 muestras cortas de lápiz / marcador / fibra** (suenan suavemente cuando la cámara dibuja la línea guía hacia el siguiente nodo).
- `public/sfx/paper/` → **2 a 3 muestras cortas de hoja / tarjeta / foto deslizándose** (suenan suavemente cuando entra una foto o cae una nueva imagen sobre la pila del nodo).

## Cómo probarlos al instante
1. Copiá tus archivos `.wav` o `.mp3` dentro de `pencil/` y/o `paper/`.
2. En el editor, abrí **🎬 Dirección** (abajo a la derecha) y tocá **↻ Recargar** (o presioná `F5`).
3. Ajustá el volumen suave (por defecto `20%` para acompañar la voz sin taparla).

> Nota de privacidad Git: todos los archivos `.wav`, `.mp3`, `.ogg` y `.m4a` están ignorados por `.gitignore`, así que tus muestras locales nunca se suben al repositorio.
