import http from 'node:http';
import { readFile, writeFile, readdir, rename, unlink, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3737;
const HOST = '127.0.0.1';
const OLLAMA = (process.env.OLLAMA_HOST || 'http://127.0.0.1:11434').replace(/\/$/, '');
const CHATS_DIR = path.join(ROOT, 'data', 'chats');
const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_BODY = 20 * 1024 * 1024;

// Only these folders of node_modules are served to the browser.
const VENDOR = {
  marked: 'node_modules/marked/lib',
  dompurify: 'node_modules/dompurify/dist',
  hljs: 'node_modules/@highlightjs/cdn-assets',
  inter: 'node_modules/@fontsource/inter',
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

const ID_RE = /^[a-zA-Z0-9-]{8,64}$/;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(data);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw Object.assign(new Error('Body too large'), { status: 413 });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw Object.assign(new Error('Invalid JSON'), { status: 400 });
  }
}

async function serveFile(res, baseDir, relPath) {
  const base = path.resolve(ROOT, baseDir);
  const file = path.resolve(base, '.' + path.posix.normalize('/' + relPath));
  if (file !== base && !file.startsWith(base + path.sep)) return send(res, 403, { error: 'Forbidden' });
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': baseDir === PUBLIC_DIR ? 'no-cache' : 'public, max-age=86400',
    });
    res.end(data);
  } catch {
    send(res, 404, { error: 'Not found' });
  }
}

// ---------- chat history (one JSON file per chat) ----------

const chatPath = (id) => path.join(CHATS_DIR, `${id}.json`);

async function listChats(query) {
  await mkdir(CHATS_DIR, { recursive: true });
  const files = (await readdir(CHATS_DIR)).filter((f) => f.endsWith('.json'));
  const q = query?.trim().toLowerCase();
  const chats = [];
  for (const f of files) {
    try {
      const chat = JSON.parse(await readFile(path.join(CHATS_DIR, f), 'utf8'));
      if (q) {
        const hay = [chat.title, ...(chat.messages || []).map((m) => m.content)].join('\n').toLowerCase();
        if (!hay.includes(q)) continue;
      }
      chats.push({ id: chat.id, title: chat.title, model: chat.model, updatedAt: chat.updatedAt });
    } catch {
      // skip unreadable file
    }
  }
  return chats.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

async function saveChat(id, chat) {
  if (!chat || !Array.isArray(chat.messages)) throw Object.assign(new Error('Invalid chat'), { status: 400 });
  await mkdir(CHATS_DIR, { recursive: true });
  const clean = {
    id,
    title: String(chat.title || 'New chat').slice(0, 200),
    model: String(chat.model || ''),
    system: String(chat.system || ''),
    createdAt: chat.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    messages: chat.messages.map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content ?? ''),
      ...(m.thinking ? { thinking: String(m.thinking) } : {}),
      ...(m.model ? { model: String(m.model) } : {}),
      ...(m.stats ? { stats: m.stats } : {}),
      ...(m.error ? { error: String(m.error) } : {}),
      ...(m.stopped ? { stopped: true } : {}),
    })),
  };
  const tmp = `${chatPath(id)}.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, JSON.stringify(clean, null, 2));
  await rename(tmp, chatPath(id));
  return clean;
}

// ---------- Ollama ----------

async function ollama(pathname, init) {
  return fetch(OLLAMA + pathname, { ...init, headers: { 'content-type': 'application/json' } });
}

async function listModels() {
  const tags = await (await ollama('/api/tags')).json();
  const models = await Promise.all(
    (tags.models || []).map(async (m) => {
      let capabilities = [];
      try {
        const info = await (await ollama('/api/show', { method: 'POST', body: JSON.stringify({ model: m.name }) })).json();
        capabilities = info.capabilities || [];
      } catch {
        // capabilities are optional
      }
      return {
        name: m.name,
        size: m.size,
        parameterSize: m.details?.parameter_size || '',
        family: m.details?.family || '',
        capabilities,
      };
    }),
  );
  return models.sort((a, b) => a.name.localeCompare(b.name));
}

async function proxyChat(req, res) {
  const body = await readBody(req);
  const payload = {
    model: body.model,
    messages: (body.messages || []).map((m) => ({ role: m.role, content: m.content })),
    stream: true,
  };
  if (typeof body.think === 'boolean') payload.think = body.think;

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let upstream;
  try {
    upstream = await fetch(OLLAMA + '/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (controller.signal.aborted) return;
    return send(res, 502, { error: `Cannot reach Ollama at ${OLLAMA}` });
  }

  if (!upstream.ok) {
    const text = await upstream.text();
    let message = text;
    try { message = JSON.parse(text).error || text; } catch { /* plain text */ }
    return send(res, upstream.status, { error: message });
  }

  res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
  try {
    for await (const chunk of upstream.body) res.write(chunk);
  } catch {
    // client stopped the generation
  }
  res.end();
}

// ---------- routes ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || HOST}`);
  const p = url.pathname;
  try {
    if (p === '/api/models' && req.method === 'GET') {
      try {
        const [models, version] = await Promise.all([
          listModels(),
          ollama('/api/version').then((r) => r.json()).then((v) => v.version).catch(() => ''),
        ]);
        return send(res, 200, { ok: true, version, models });
      } catch {
        return send(res, 200, { ok: false, host: OLLAMA, models: [] });
      }
    }

    if (p === '/api/chat' && req.method === 'POST') return await proxyChat(req, res);

    if (p === '/api/chats' && req.method === 'GET') return send(res, 200, await listChats(url.searchParams.get('q')));

    const m = p.match(/^\/api\/chats\/([^/]+)$/);
    if (m) {
      const id = m[1];
      if (!ID_RE.test(id)) return send(res, 400, { error: 'Bad id' });
      if (req.method === 'GET') {
        try {
          return send(res, 200, JSON.parse(await readFile(chatPath(id), 'utf8')));
        } catch {
          return send(res, 404, { error: 'Not found' });
        }
      }
      if (req.method === 'PUT') return send(res, 200, await saveChat(id, await readBody(req)));
      if (req.method === 'DELETE') {
        await unlink(chatPath(id)).catch(() => {});
        return send(res, 200, { ok: true });
      }
    }

    if (p.startsWith('/vendor/')) {
      const [, , name, ...rest] = p.split('/');
      if (!VENDOR[name]) return send(res, 404, { error: 'Not found' });
      return await serveFile(res, VENDOR[name], rest.join('/'));
    }

    if (req.method === 'GET') return await serveFile(res, PUBLIC_DIR, p === '/' ? 'index.html' : p);

    send(res, 404, { error: 'Not found' });
  } catch (err) {
    if (!res.headersSent) send(res, err.status || 500, { error: err.message || 'Server error' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Ollama Chat running at http://localhost:${PORT}`);
  console.log(`Using Ollama at ${OLLAMA}`);
  console.log(`History saved in ${CHATS_DIR}`);
});
