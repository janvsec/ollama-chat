import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChatStore, httpError } from './chats.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MAX_BODY = 20 * 1024 * 1024;

// Only these folders of node_modules are served to the browser.
const VENDOR = {
  marked: 'node_modules/marked/lib',
  dompurify: 'node_modules/dompurify/dist',
  hljs: 'node_modules/@highlightjs/cdn-assets',
  jbmono: 'node_modules/@fontsource/jetbrains-mono',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const LOCAL_NAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

// The Host header must name this machine. This blocks DNS-rebinding pages from reading your chats.
export function isLocalHost(host) {
  if (!host) return false;
  try {
    return LOCAL_NAMES.has(new URL(`http://${host}`).hostname);
  } catch {
    return false;
  }
}

// Writes are only accepted from pages served by this machine.
export function isLocalOrigin(origin) {
  try {
    const u = new URL(origin);
    return (u.protocol === 'http:' || u.protocol === 'https:') && LOCAL_NAMES.has(u.hostname);
  } catch {
    return false;
  }
}

// Accepts OLLAMA_HOST the way Ollama itself does: "host", "host:port", "0.0.0.0", or a full URL.
// A bind-all address is turned into 127.0.0.1 so we can connect to it.
export function resolveOllamaUrl(value) {
  const fallback = 'http://127.0.0.1:11434';
  let v = String(value ?? '').trim().replace(/\/+$/, '');
  if (!v) return fallback;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(v);
  if (!hasScheme) v = `http://${v}`;
  let u;
  try {
    u = new URL(v);
  } catch {
    return fallback;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return fallback;
  if (!hasScheme && !u.port) u.port = '11434';
  if (u.hostname === '0.0.0.0' || u.hostname === '[::]') u.hostname = '127.0.0.1';
  return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
}

// Only these Ollama options can be set from the browser, each within a sane range.
export function pickOptions(input) {
  if (!input || typeof input !== 'object') return undefined;
  const int = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  const out = {};
  if (int(input.num_ctx, 512, 1_048_576)) out.num_ctx = input.num_ctx;
  if (int(input.num_predict, -2, 1_000_000) && input.num_predict !== 0) out.num_predict = input.num_predict;
  const t = input.temperature;
  if (typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= 2) out.temperature = t;
  return Object.keys(out).length ? out : undefined;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { ...BASE_HEADERS, 'content-type': type, 'cache-control': 'no-store' });
  res.end(data);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw httpError(413, 'Body too large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw httpError(400, 'Invalid JSON');
  }
}

async function serveFile(res, baseDir, relPath, cache) {
  const base = path.resolve(ROOT, baseDir);
  const file = path.resolve(base, '.' + path.posix.normalize('/' + relPath));
  if (file !== base && !file.startsWith(base + path.sep)) return send(res, 403, { error: 'Forbidden' });
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      ...BASE_HEADERS,
      'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': cache,
    });
    res.end(data);
  } catch {
    send(res, 404, { error: 'Not found' });
  }
}

// ---------- Ollama ----------

function contextLength(info) {
  const entry = Object.entries(info?.model_info || {}).find(([k]) => k.endsWith('.context_length'));
  return Number.isFinite(entry?.[1]) ? entry[1] : 0;
}

// Listing models should never hang the page if Ollama is stuck.
const LIST_TIMEOUT_MS = 10_000;

async function listModels(ollama) {
  const post = (p, body) =>
    fetch(ollama + p, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
    });
  const tags = await (await fetch(ollama + '/api/tags', { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) })).json();
  const models = await Promise.all(
    (tags.models || []).map(async (m) => {
      let info = {};
      try {
        info = await (await post('/api/show', { model: m.name })).json();
      } catch {
        // details are optional
      }
      return {
        name: m.name,
        size: m.size,
        parameterSize: m.details?.parameter_size || '',
        family: m.details?.family || '',
        capabilities: info.capabilities || [],
        contextLength: contextLength(info),
      };
    }),
  );
  return models.sort((a, b) => a.name.localeCompare(b.name));
}

async function proxyChat(req, res, ollama) {
  const body = await readBody(req);
  if (typeof body.model !== 'string' || !Array.isArray(body.messages)) throw httpError(400, 'model and messages are required');
  const payload = {
    model: body.model,
    messages: body.messages
      .filter((m) => m && typeof m === 'object')
      .map((m) => ({ role: String(m.role), content: String(m.content ?? '') })),
    stream: true,
  };
  if (typeof body.think === 'boolean') payload.think = body.think;
  const options = pickOptions(body.options);
  if (options) payload.options = options;

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    upstream = await fetch(ollama + '/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch {
    if (controller.signal.aborted) return;
    return send(res, 502, { error: `Cannot reach Ollama at ${ollama}` });
  }

  if (!upstream.ok) {
    const text = await upstream.text();
    let message = text;
    try {
      message = JSON.parse(text).error || text;
    } catch {
      // plain-text error
    }
    return send(res, upstream.status, { error: message });
  }

  res.writeHead(200, { ...BASE_HEADERS, 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
  try {
    for await (const chunk of upstream.body) res.write(chunk);
  } catch {
    // the user stopped the generation
  }
  res.end();
}

// ---------- server ----------

export function createServer({ chatsDir, ollamaUrl, publicDir = path.join(ROOT, 'public') }) {
  const ollama = resolveOllamaUrl(ollamaUrl);
  const chats = createChatStore(chatsDir);

  return http.createServer(async (req, res) => {
    try {
      if (!isLocalHost(req.headers.host)) return send(res, 403, { error: 'Forbidden host' });
      const origin = req.headers.origin;
      if (req.method !== 'GET' && req.method !== 'HEAD' && origin && !isLocalOrigin(origin)) {
        return send(res, 403, { error: 'Forbidden origin' });
      }

      const url = new URL(req.url, 'http://localhost');
      let p;
      try {
        p = decodeURIComponent(url.pathname);
      } catch {
        return send(res, 400, { error: 'Bad path' });
      }

      if (p === '/api/models' && req.method === 'GET') {
        try {
          const [models, version] = await Promise.all([
            listModels(ollama),
            fetch(ollama + '/api/version', { signal: AbortSignal.timeout(LIST_TIMEOUT_MS) })
              .then((r) => r.json())
              .then((v) => v.version)
              .catch(() => ''),
          ]);
          return send(res, 200, { ok: true, version, models });
        } catch {
          return send(res, 200, { ok: false, host: ollama, models: [] });
        }
      }

      if (p === '/api/chat' && req.method === 'POST') return await proxyChat(req, res, ollama);
      if (p === '/api/chats' && req.method === 'GET') return send(res, 200, await chats.list(url.searchParams.get('q')));
      if (p === '/api/prompts' && req.method === 'GET') return send(res, 200, await chats.prompts(url.searchParams.get('q')));

      const m = p.match(/^\/api\/chats\/([^/]+)$/);
      if (m) {
        if (req.method === 'GET') return send(res, 200, await chats.get(m[1]));
        if (req.method === 'PUT') return send(res, 200, await chats.save(m[1], await readBody(req)));
        if (req.method === 'DELETE') {
          await chats.remove(m[1]);
          return send(res, 200, { ok: true });
        }
        return send(res, 405, { error: 'Method not allowed' });
      }

      if (p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });

      if (p.startsWith('/vendor/')) {
        const [, , name, ...rest] = p.split('/');
        if (!Object.hasOwn(VENDOR, name)) return send(res, 404, { error: 'Not found' });
        return await serveFile(res, VENDOR[name], rest.join('/'), 'public, max-age=86400');
      }

      if (req.method === 'GET') return await serveFile(res, publicDir, p === '/' ? 'index.html' : p, 'no-cache');

      send(res, 405, { error: 'Method not allowed' });
    } catch (err) {
      if (!res.headersSent) send(res, err.status || 500, { error: err.status ? err.message : 'Server error' });
      else res.end();
      if (!err.status) console.error(err);
    }
  });
}
