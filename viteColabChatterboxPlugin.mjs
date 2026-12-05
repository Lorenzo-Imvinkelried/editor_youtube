/**
 * Responsabilidad Única: Plugin de desarrollo de Vite que expone `/__colab-tts/*` para
 * escanear audios de referencia locales en `public/voices/` y actuar como proxy sin CORS
 * hacia el servidor FastAPI de Chatterbox Multilingual corriendo en Google Colab (GPU T4),
 * inyectando `Bypass-Tunnel-Reminder: true` y devolviendo WAV Base64 + `words[]`.
 */

import fs from 'node:fs';
import path from 'node:path';

const AUDIO_EXT_RE = /\.(wav|mp3|ogg|m4a|flac)$/i;

const MIME_BY_EXT = {
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.flac': 'audio/flac'
};

function scanVoiceReferences(workspaceRoot) {
  const dir = path.join(workspaceRoot, 'public', 'voices');
  if (!fs.existsSync(dir)) return [];
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => AUDIO_EXT_RE.test(name) && !name.startsWith('.'))
      .sort((a, b) => a.localeCompare(b, 'es'))
      .map((fileName) => ({
        id: fileName,
        fileName,
        label: fileName
          .replace(AUDIO_EXT_RE, '')
          .replace(/[_-]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
        url: `/__colab-tts/voice-file?name=${encodeURIComponent(fileName)}`
      }));
  } catch {
    return [];
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function safeParseRemoteJson(response) {
  const rawText = await response.text();
  try {
    return { parsed: JSON.parse(rawText), rawText };
  } catch {
    return { parsed: null, rawText };
  }
}

export function localColabChatterboxPlugin() {
  return {
    name: 'infinite-editor-colab-chatterbox',
    configureServer(server) {
      const workspaceRoot = server.config.root || process.cwd();

      server.middlewares.use('/__colab-tts', async (req, res, next) => {
        try {
          const urlObj = new URL(req.url || '/', 'http://localhost');
          const subPath = urlObj.pathname;

          if (subPath === '/status' && req.method === 'GET') {
            return sendJson(res, 200, {
              ok: true,
              engine: 'chatterbox-colab',
              voicesFolder: path.join(workspaceRoot, 'public', 'voices'),
              voices: scanVoiceReferences(workspaceRoot)
            });
          }

          if (subPath === '/voice-file' && req.method === 'GET') {
            const rawName = urlObj.searchParams.get('name') || '';
            const safeName = path.basename(rawName);
            if (!safeName || !AUDIO_EXT_RE.test(safeName)) {
              res.statusCode = 400;
              res.end('Archivo de voz inválido.');
              return;
            }
            const fullPath = path.join(workspaceRoot, 'public', 'voices', safeName);
            if (!fs.existsSync(fullPath)) {
              res.statusCode = 404;
              res.end('Audio de referencia no encontrado en public/voices/.');
              return;
            }
            const ext = path.extname(safeName).toLowerCase();
            const data = fs.readFileSync(fullPath);
            res.statusCode = 200;
            res.setHeader('Content-Type', MIME_BY_EXT[ext] || 'application/octet-stream');
            res.setHeader('Content-Length', String(data.length));
            res.setHeader('Cache-Control', 'no-store');
            res.end(data);
            return;
          }

          if (subPath === '/check' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const rawUrl = String(body.colabUrl || '').trim().replace(/\/+$/, '');
            if (!/^https?:\/\/.+/i.test(rawUrl)) {
              return sendJson(res, 400, {
                ok: false,
                error: 'Ingresá una URL válida de Colab (https://xxxx.loca.lt o trycloudflare.com).'
              });
            }

            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 15000);
            try {
              const healthRes = await fetch(`${rawUrl}/health`, {
                cache: 'no-store',
                headers: { 'Bypass-Tunnel-Reminder': 'true' },
                signal: controller.signal
              });
              const { parsed } = await safeParseRemoteJson(healthRes);
              if (!healthRes.ok || !parsed?.ok) {
                return sendJson(res, 502, {
                  ok: false,
                  error: `No respondió /health correctamente en Colab (HTTP ${healthRes.status}). Verificá que la Celda 3 siga corriendo.`
                });
              }
              return sendJson(res, 200, {
                ok: true,
                gpu: parsed.gpu || 'GPU Colab',
                device: parsed.device || 'cuda'
              });
            } finally {
              clearTimeout(timer);
            }
          }

          if (subPath === '/synthesize' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const text = String(body.text || '').trim();
            const colabUrl = String(body.colabUrl || '').trim().replace(/\/+$/, '');
            const refFileName = path.basename(String(body.referenceVoiceFile || '').trim());
            const exaggeration = Number(body.exaggeration ?? 0.55);
            const cfgWeight = Number(body.cfgWeight ?? 0.35);

            if (!text || text.length > 6000) {
              return sendJson(res, 400, {
                ok: false,
                error: 'El texto debe tener entre 1 y 6000 caracteres.'
              });
            }
            if (!/^https?:\/\/.+/i.test(colabUrl)) {
              return sendJson(res, 400, {
                ok: false,
                error: 'Pegá una URL activa de tu servidor GPU en Google Colab.'
              });
            }

            let referenceAudioBase64 = '';
            let effectiveRefName = 'ref.mp3';
            if (refFileName && AUDIO_EXT_RE.test(refFileName)) {
              const candidate = path.join(workspaceRoot, 'public', 'voices', refFileName);
              if (!fs.existsSync(candidate)) {
                return sendJson(res, 404, {
                  ok: false,
                  error: `No se encontró el audio de referencia "${refFileName}" en public/voices/.`
                });
              }
              referenceAudioBase64 = fs.readFileSync(candidate).toString('base64');
              effectiveRefName = refFileName;
            }

            const remoteController = new AbortController();
            const timer = setTimeout(() => remoteController.abort(), 5 * 60 * 1000);
            const onReqClose = () => remoteController.abort();
            req.once('close', onReqClose);

            try {
              const remoteRes = await fetch(`${colabUrl}/synthesize`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'Bypass-Tunnel-Reminder': 'true'
                },
                body: JSON.stringify({
                  text,
                  language: 'es',
                  exaggeration: Number.isFinite(exaggeration) ? exaggeration : 0.55,
                  cfgWeight: Number.isFinite(cfgWeight) ? cfgWeight : 0.35,
                  referenceAudioBase64,
                  referenceFileName: effectiveRefName
                }),
                signal: remoteController.signal
              });

              const { parsed: remoteJson } = await safeParseRemoteJson(remoteRes);
              if (!remoteRes.ok || !remoteJson?.ok || !remoteJson?.audioBase64) {
                return sendJson(res, 502, {
                  ok: false,
                  error:
                    remoteJson?.error ||
                    `El servidor GPU de Colab respondió HTTP ${remoteRes.status}. Verificá que el túnel siga activo.`
                });
              }

              return sendJson(res, 200, {
                ok: true,
                audioBase64: remoteJson.audioBase64,
                mimeType: remoteJson.mimeType || 'audio/wav',
                byteLength: remoteJson.byteLength || 0,
                words: Array.isArray(remoteJson.words) ? remoteJson.words : []
              });
            } finally {
              clearTimeout(timer);
              req.off('close', onReqClose);
            }
          }

          next();
        } catch (err) {
          const isAbort = err instanceof Error && err.name === 'AbortError';
          sendJson(res, isAbort ? 499 : 500, {
            ok: false,
            error: isAbort
              ? 'Solicitud cancelada o tiempo de espera agotado hacia Colab.'
              : err instanceof Error
                ? err.message
                : 'Error interno en proxy Colab Chatterbox.'
          });
        }
      });
    }
  };
}
