/**
 * Responsabilidad Única: Escanear automáticamente `public/sfx/pencil/` y `public/sfx/paper/`,
 * exponer el listado en `/__sfx_manifest` y servir los binarios de audio en `/__sfx_file`
 * soportando cualquier nombre de archivo (incluidos `#`, espacios, tildes y paréntesis).
 */

import fs from 'node:fs';
import path from 'node:path';

const AUDIO_EXT_RE = /\.(wav|mp3|ogg|m4a|webm)$/i;
const VALID_CATEGORIES = new Set(['pencil', 'paper']);

const MIME_BY_EXT = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.webm': 'audio/webm'
};

function scanCategoryFilenames(rootDir, category) {
  const dir = path.join(rootDir, 'public', 'sfx', category);
  if (!fs.existsSync(dir)) return [];

  try {
    return fs
      .readdirSync(dir)
      .filter((name) => AUDIO_EXT_RE.test(name) && !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b));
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
      // 1. Listado dinámico en vivo de muestras en public/sfx/pencil/ y public/sfx/paper/
      server.middlewares.use('/__sfx_manifest', (_req, res) => {
        const makeUrls = (cat) =>
          scanCategoryFilenames(rootDir, cat).map(
            (name) => `/__sfx_file?cat=${cat}&name=${encodeURIComponent(name)}`
          );

        const manifest = {
          pencil: makeUrls('pencil'),
          paper: makeUrls('paper')
        };
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(manifest));
      });

      // 2. Servir el archivo binario exacto por query param (evita que Vite SPA rompa nombres con `#`)
      server.middlewares.use('/__sfx_file', (req, res) => {
        try {
          const parsedUrl = new URL(req.url || '', 'http://localhost');
          const cat = parsedUrl.searchParams.get('cat') || '';
          const rawName = parsedUrl.searchParams.get('name') || '';
          const safeName = path.basename(rawName);

          if (!VALID_CATEGORIES.has(cat) || !safeName || !AUDIO_EXT_RE.test(safeName)) {
            res.statusCode = 400;
            res.end('Parámetros SFX inválidos');
            return;
          }

          const fullPath = path.join(rootDir, 'public', 'sfx', cat, safeName);
          if (!fs.existsSync(fullPath)) {
            res.statusCode = 404;
            res.end('Archivo SFX no encontrado');
            return;
          }

          const ext = path.extname(safeName).toLowerCase();
          const data = fs.readFileSync(fullPath);
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
          res.setHeader('Content-Length', String(data.length));
          res.setHeader('Cache-Control', 'no-store');
          res.end(data);
        } catch {
          res.statusCode = 500;
          res.end('Error al leer archivo SFX');
        }
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(rootDir, options.dir) : path.join(rootDir, 'dist');
      const manifestDir = path.join(outDir, 'sfx');
      try {
        fs.mkdirSync(manifestDir, { recursive: true });
        const manifest = {
          pencil: scanCategoryFilenames(rootDir, 'pencil').map(
            (name) => `/sfx/pencil/${encodeURIComponent(name)}`
          ),
          paper: scanCategoryFilenames(rootDir, 'paper').map(
            (name) => `/sfx/paper/${encodeURIComponent(name)}`
          )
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
