import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './lib/config.js';
import { handleApi } from './lib/api.js';
import { fileCache } from './lib/cache.js';

// Local server. On Netlify the same API runs from netlify/functions/api.mjs and the files in public/ are served by the CDN.

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
const cache = fileCache(path.join(ROOT, '.cache')); // saved to files, so finished months survive a restart

function json(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function serveStatic(url, res) {
  const rel = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR)) return json(res, 403, { error: 'forbidden' });
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(body);
  } catch {
    json(res, 404, { error: 'not found' });
  }
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    try {
      const result = await handleApi(url.pathname, url.searchParams, { cache });
      if (result) json(res, result.status, result.body);
      else await serveStatic(url, res);
    } catch (err) {
      console.error(err);
      json(res, 500, { error: err.message });
    }
  })
  .listen(config.port, () => console.log(`Mattress Funnel Dashboard running at http://localhost:${config.port}`));
