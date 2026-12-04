/**
 * Responsabilidad Única: Descubrir automáticamente el logo circular del canal ubicado en
 * `public/channel-logo/`, exponer su metadata en `/__channel_logo_manifest` y servir su
 * archivo binario en `/__channel_logo_file` con cache-busting por `mtimeMs` para que
 * cualquier cambio de logo se refleje al instante en el visor y el exportador MP4.
 */

import fs from 'node:fs';
import path from 'node:path';

const IMAGE_EXT_RE = /\.(png|jpe?g|jfif|webp|avif)$/i;

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif'
};

function findChannelLogoFile(rootDir) {
  const dir = path.join(rootDir, 'public', 'channel-logo');
  if (!fs.existsSync(dir)) return null;

  try {
    const candidates = fs
      .readdirSync(dir)
      .filter((name) => IMAGE_EXT_RE.test(name) && !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b));
    if (candidates.length === 0) return null;

    const fileName = candidates[0];
    const fullPath = path.join(dir, fileName);
    const stat = fs.statSync(fullPath);
    return { fileName, fullPath, mtimeMs: Math.round(stat.mtimeMs) };
  } catch {
    return null;
  }
}

export function localBrandLogoPlugin() {
  let rootDir = process.cwd();

  return {
    name: 'local-brand-logo-plugin',
    configResolved(config) {
      rootDir = config.root || process.cwd();
    },
    configureServer(server) {
      server.middlewares.use('/__channel_logo_manifest', (_req, res) => {
        const found = findChannelLogoFile(rootDir);
        const payload = found
          ? {
              exists: true,
              fileName: found.fileName,
              url: `/__channel_logo_file?v=${found.mtimeMs}`
            }
          : { exists: false, fileName: null, url: null };

        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(payload));
      });

      server.middlewares.use('/__channel_logo_file', (_req, res) => {
        try {
          const found = findChannelLogoFile(rootDir);
          if (!found) {
            res.statusCode = 404;
            res.end('Logo del canal no encontrado en public/channel-logo/');
            return;
          }

          const ext = path.extname(found.fileName).toLowerCase();
          const data = fs.readFileSync(found.fullPath);
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
          res.setHeader('Content-Length', String(data.length));
          res.setHeader('Cache-Control', 'no-store');
          res.end(data);
        } catch {
          res.statusCode = 500;
          res.end('Error al leer el logo del canal');
        }
      });
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(rootDir, options.dir) : path.join(rootDir, 'dist');
      const targetDir = path.join(outDir, 'channel-logo');
      try {
        fs.mkdirSync(targetDir, { recursive: true });
        const found = findChannelLogoFile(rootDir);
        const payload = found
          ? {
              exists: true,
              fileName: found.fileName,
              url: `/channel-logo/${encodeURIComponent(found.fileName)}`
            }
          : { exists: false, fileName: null, url: null };
        fs.writeFileSync(
          path.join(targetDir, 'manifest.json'),
          JSON.stringify(payload, null, 2) + '\n',
          'utf8'
        );
      } catch {
        // Ignorar si dist no es escribible
      }
    }
  };
}
