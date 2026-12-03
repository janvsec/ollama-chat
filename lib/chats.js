import { readFile, writeFile, readdir, rename, unlink, mkdir } from 'node:fs/promises';
import path from 'node:path';

export const ID_RE = /^[a-zA-Z0-9-]{8,64}$/;

const CONTEXT_KINDS = new Set(['chat', 'message', 'file']);
const MAX_TEXT = 2_000_000;
const MAX_CONTEXT_TEXT = 400_000;
const MAX_CONTEXT_ITEMS = 20;

export function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

const str = (value, max) => (typeof value === 'string' ? value : value == null ? '' : String(value)).slice(0, max);
const isoDate = (value) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : '');

function numbers(obj, keys) {
  const out = {};
  for (const k of keys) if (Number.isFinite(obj[k])) out[k] = obj[k];
  return out;
}

function normalizeMessage(m) {
  const out = { role: m.role === 'assistant' ? 'assistant' : 'user', content: str(m.content, MAX_TEXT) };
  if (isoDate(m.createdAt)) out.createdAt = m.createdAt;
  if (m.thinking) out.thinking = str(m.thinking, MAX_TEXT);
  if (m.model) out.model = str(m.model, 200);
  if (m.stats && typeof m.stats === 'object') out.stats = numbers(m.stats, ['tokens', 'tps', 'seconds', 'thinkSeconds']);
  if (m.error) out.error = str(m.error, 2000);
  if (m.stopped) out.stopped = true;
  if (m.cutOff) out.cutOff = true;
  if (Array.isArray(m.context)) {
    const context = m.context
      .filter((c) => c && CONTEXT_KINDS.has(c.kind))
      .slice(0, MAX_CONTEXT_ITEMS)
      .map((c) => ({ kind: c.kind, label: str(c.label, 300), text: str(c.text, MAX_CONTEXT_TEXT) }));
    if (context.length) out.context = context;
  }
  return out;
}

// Turns whatever the browser sent into the exact shape stored on disk.
export function normalizeChat(id, chat, now = new Date()) {
  if (!chat || typeof chat !== 'object' || !Array.isArray(chat.messages)) throw httpError(400, 'Invalid chat');
  const keepTime = chat.touch === false && isoDate(chat.updatedAt);
  return {
    id,
    title: str(chat.title, 200).trim() || 'New chat',
    model: str(chat.model, 200),
    system: str(chat.system, 100_000),
    pinned: chat.pinned === true,
    createdAt: isoDate(chat.createdAt) || now.toISOString(),
    updatedAt: keepTime ? chat.updatedAt : now.toISOString(),
    messages: chat.messages.filter((m) => m && typeof m === 'object').map(normalizeMessage),
  };
}

// One JSON file per chat. Writes go to a temp file first so a crash never leaves a half-written chat.
export function createChatStore(dir) {
  const fileFor = (id) => {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw httpError(400, 'Bad id');
    return path.join(dir, `${id}.json`);
  };

  async function readAll() {
    await mkdir(dir, { recursive: true });
    const files = (await readdir(dir)).filter((f) => f.endsWith('.json'));
    const chats = [];
    for (const f of files) {
      try {
        const chat = JSON.parse(await readFile(path.join(dir, f), 'utf8'));
        if (chat && Array.isArray(chat.messages)) chats.push(chat);
      } catch {
        // skip unreadable or hand-edited broken files
      }
    }
    return chats;
  }

  return {
    async list(query) {
      const q = query?.trim().toLowerCase();
      const chats = [];
      for (const chat of await readAll()) {
        if (q) {
          const hay = [chat.title, ...chat.messages.map((m) => m.content)].join('\n').toLowerCase();
          if (!hay.includes(q)) continue;
        }
        chats.push({
          id: chat.id,
          title: chat.title,
          model: chat.model,
          pinned: chat.pinned === true,
          updatedAt: chat.updatedAt,
        });
      }
      return chats.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
    },

    async get(id) {
      const file = fileFor(id);
      try {
        return JSON.parse(await readFile(file, 'utf8'));
      } catch {
        throw httpError(404, 'Not found');
      }
    },

    async save(id, chat) {
      const file = fileFor(id);
      const clean = normalizeChat(id, chat);
      await mkdir(dir, { recursive: true });
      const tmp = `${file}.${Date.now()}-${Math.random().toString(36).slice(2)}.tmp`;
      await writeFile(tmp, JSON.stringify(clean, null, 2));
      try {
        await rename(tmp, file);
      } catch (err) {
        await unlink(tmp).catch(() => {});
        throw err;
      }
      return clean;
    },

    async remove(id) {
      await unlink(fileFor(id)).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
    },

    // Every prompt you have sent, newest first, without duplicates.
    async prompts(query, limit = 300) {
      const q = query?.trim().toLowerCase();
      const items = [];
      for (const chat of await readAll()) {
        chat.messages.forEach((m, i) => {
          if (m.role !== 'user' || !m.content?.trim()) return;
          items.push({ text: m.content, chatId: chat.id, chatTitle: chat.title, at: m.createdAt || chat.updatedAt || '', i });
        });
      }
      items.sort((a, b) => b.at.localeCompare(a.at) || b.i - a.i);
      const seen = new Set();
      const out = [];
      for (const it of items) {
        const key = it.text.trim();
        if (seen.has(key) || (q && !key.toLowerCase().includes(q))) continue;
        seen.add(key);
        out.push({ text: it.text, chatId: it.chatId, chatTitle: it.chatTitle });
        if (out.length >= limit) break;
      }
      return out;
    },
  };
}
