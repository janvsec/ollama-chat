// Pure helpers shared by the browser app and the tests. No DOM access in this file.

export const DEFAULT_NUM_CTX = 4096;
export const MAX_AUTO_NUM_CTX = 32768;
const REPLY_ROOM = 1024;

// Rough estimate: about 3.5 characters per token for English text and code.
export function estimateTokens(text) {
  return Math.ceil(String(text || '').length / 3.5);
}

export function formatTokens(n) {
  if (n < 1000) return String(n);
  return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
}

// Some models write their reasoning inline as <think>…</think> instead of a separate field.
export function splitThink(raw) {
  const m = raw.match(/^\s*<think>([\s\S]*?)(<\/think>|$)/);
  if (!m) return { thinking: '', content: raw, open: false };
  return { thinking: m[1].trim(), content: raw.slice(m[0].length).replace(/^\s+/, ''), open: !m[2] };
}

export function chatToText(chat) {
  return (chat.messages || [])
    .filter((m) => m.content && !m.error)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n\n');
}

// The text the model actually receives for a user message with attached context.
export function withContext(msg) {
  if (!msg.context?.length) return msg.content;
  const blocks = msg.context.map((c) => `--- ${c.label} ---\n${String(c.text).trim()}`);
  return `Context attached by the user:\n\n${blocks.join('\n\n')}\n\n--- end of context ---\n\n${msg.content}`;
}

export function buildMessages(chat, count = chat.messages.length) {
  const out = [];
  const system = chat.system?.trim();
  if (system) out.push({ role: 'system', content: system });
  for (const m of chat.messages.slice(0, count)) {
    if (!m.content) continue;
    out.push({ role: m.role, content: m.role === 'user' ? withContext(m) : m.content });
  }
  return out;
}

// Ollama uses a small context window by default. Raise it only when the conversation needs more.
export function pickNumCtx(messages, modelMax = 0) {
  const needed = messages.reduce((n, m) => n + estimateTokens(m.content) + 4, 0) + REPLY_ROOM;
  const limit = Math.min(modelMax || MAX_AUTO_NUM_CTX, MAX_AUTO_NUM_CTX);
  if (needed <= DEFAULT_NUM_CTX) return { numCtx: 0, needed, limit };
  const numCtx = Math.min(Math.max(8192, Math.ceil(needed / 4096) * 4096), limit);
  return { numCtx, needed, limit };
}

// ---------- user settings (Settings dialog) ----------

// 0 / null mean "leave it to Ollama or to the automatic choice".
export const DEFAULT_SETTINGS = Object.freeze({ numCtx: 0, numPredict: 0, temperature: null });

const intIn = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : 0);

export function normalizeSettings(s = {}) {
  const t = s?.temperature;
  return {
    numCtx: intIn(s?.numCtx, 512, 1_048_576),
    numPredict: intIn(s?.numPredict, 1, 1_000_000),
    temperature: typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= 2 ? t : null,
  };
}

// How many tokens the model will read for one request.
export function contextLimit(settings, modelMax = 0) {
  const { numCtx } = normalizeSettings(settings);
  if (numCtx) return modelMax ? Math.min(numCtx, modelMax) : numCtx;
  return Math.min(modelMax || MAX_AUTO_NUM_CTX, MAX_AUTO_NUM_CTX);
}

// The Ollama "options" object for a chat request.
export function requestOptions(settings, messages, modelMax = 0) {
  const s = normalizeSettings(settings);
  const auto = pickNumCtx(messages, modelMax);
  const limit = contextLimit(s, modelMax);
  const options = {};
  const numCtx = s.numCtx ? limit : auto.numCtx;
  if (numCtx) options.num_ctx = numCtx;
  if (s.numPredict) options.num_predict = s.numPredict;
  if (s.temperature !== null) options.temperature = s.temperature;
  return { options, needed: auto.needed, limit, fixed: !!s.numCtx };
}

const quote = (text) => text.split('\n').map((l) => `> ${l}`).join('\n');

export function chatToMarkdown(chat) {
  const lines = [`# ${chat.title}`, ''];
  const meta = [chat.model && `Model: ${chat.model}`, chat.createdAt && `Started: ${chat.createdAt.slice(0, 10)}`].filter(Boolean);
  if (meta.length) lines.push(meta.join(' · '), '');
  if (chat.system?.trim()) lines.push('**System prompt**', '', quote(chat.system.trim()), '');
  for (const m of chat.messages) {
    if (!m.content && !m.error) continue;
    lines.push(m.role === 'user' ? '## You' : `## Assistant${m.model ? ` (${m.model})` : ''}`, '');
    if (m.context?.length) lines.push(...m.context.map((c) => `> Attached: ${c.label}`), '');
    if (m.content) lines.push(m.content, '');
    if (m.error) lines.push(`> Error: ${m.error}`, '');
  }
  return lines.join('\n').trimEnd() + '\n';
}

export function safeFilename(title) {
  return (
    String(title || '')
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80) || 'chat'
  );
}

export function groupLabel(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Older';
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today - day) / 864e5);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return 'Previous 7 days';
  if (diff < 30) return 'Previous 30 days';
  return d.toLocaleDateString('en', { month: 'long', year: 'numeric' });
}
