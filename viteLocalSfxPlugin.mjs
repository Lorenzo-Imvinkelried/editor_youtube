/**
 * Responsabilidad Única: Escanear automáticamente las carpetas `public/sfx/pencil/`
 * y `public/sfx/paper/` para exponer la lista de muestras de sonido Foley en `/__sfx_manifest`
 * sin que el usuario tenga que editar código ni renombrar sus archivos `.wav`/`.mp3`/`.ogg`.
 */

import fs from 'node:fs';
import path from 'node:path';

const AUDIO_EXT_RE = /\.(wav|mp3|ogg|m4a|webm)$/i;

function scanCategoryFiles(rootDir, category) {
  const dir = path.join(rootDir, 'public', 'sfx', category);
  if (!fs.existsSync(dir)) return [];

  try {
    return fs
      .readdirSync(dir)
      .filter((name) => AUDIO_EXT_RE.test(name) && !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b))
      .map((name) => `/sfx/${category}/${encodeURIComponent(name)}`);
  } catch {
    return [];
  }
}

export function localSfxLibraryPlugin() {
  let rootDir = process.cwd();

  return {
    name: 'local-sfx-library-plugin',
    configResolved(config) {
      rootDir = config.root || process.cwd();
    },
    configureServer(server) {
      server.middlewares.use('/__sfx_manifest', (_req, res) => {
        const manifest = {
          pencil: scanCategoryFiles(rootDir, 'pencil'),
          paper: scanCategoryFiles(rootDir, 'paper')
        };
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(manifest));
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(rootDir, options.dir) : path.join(rootDir, 'dist');
      const manifestDir = path.join(outDir, 'sfx');
      try {
        fs.mkdirSync(manifestDir, { recursive: true });
        const manifest = {
          pencil: scanCategoryFiles(rootDir, 'pencil'),
          paper: scanCategoryFiles(rootDir, 'paper')
        };
        fs.writeFileSync(
          path.join(manifestDir, 'manifest.json'),
          JSON.stringify(manifest, null, 2) + '\n',
          'utf8'
        );
      } catch {
        // Ignorar si dist no es escribible
      }
    }
  };
}
