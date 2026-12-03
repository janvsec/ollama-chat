const $ = (sel) => document.querySelector(sel);

const els = {
  app: $('#app'),
  list: $('#chat-list'),
  search: $('#search'),
  newChat: $('#new-chat'),
  status: $('#status'),
  statusText: $('#status-text'),
  chatCount: $('#chat-count'),
  title: $('#chat-title'),
  systemBtn: $('#system-btn'),
  systemPanel: $('#system-panel'),
  systemInput: $('#system-input'),
  messages: $('#messages'),
  thread: $('#thread'),
  composer: $('#composer'),
  input: $('#input'),
  model: $('#model-select'),
  thinkToggle: $('#think-toggle'),
  think: $('#think-input'),
  send: $('#send-btn'),
  toggleSidebar: $('#toggle-sidebar'),
};

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
  },
};

const state = {
  online: false,
  version: '',
  models: [],
  chats: [],
  cache: new Map(),
  current: null,
  gens: new Map(), // chatId -> { msg, controller }
};

const msgEls = new WeakMap();

const ICON = {
  copy: '<svg viewBox="0 0 16 16"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" stroke-width="1.3" fill="none"/><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>',
  check: '<svg viewBox="0 0 16 16"><path d="M3 8.5 6.5 12 13 4.5" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  retry: '<svg viewBox="0 0 16 16"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.8h-2.8" stroke="currentColor" stroke-width="1.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 16 16"><path d="M10.5 2.5 13.5 5.5 6 13H3v-3z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

// ---------- helpers ----------

function h(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function iconButton(icon, title, onClick) {
  const b = h('button', 'icon-btn');
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = ICON[icon];
  b.addEventListener('click', onClick);
  return b;
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    return;
  }
  if (!button) return;
  if (button.classList.contains('icon-btn')) {
    button.innerHTML = ICON.check;
    setTimeout(() => { button.innerHTML = ICON.copy; }, 1200);
  } else {
    const label = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = label; }, 1200);
  }
}

const fmtSec = (s) => (s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
const fmtSize = (bytes) => (bytes ? `${(bytes / 1e9).toFixed(1)} GB` : '');

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- markdown ----------

marked.setOptions({ gfm: true, breaks: true });
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

function renderMarkdown(el, text, final) {
  el.innerHTML = DOMPurify.sanitize(marked.parse(text || ''));
  el.querySelectorAll('pre > code').forEach((code) => {
    const pre = code.parentElement;
    const lang = (code.className.match(/language-([\w+#.-]+)/) || [])[1] || '';
    const block = h('div', 'code-block');
    const head = h('div', 'code-head');
    const copy = h('button', '', 'Copy');
    copy.type = 'button';
    copy.addEventListener('click', () => copyText(code.textContent, copy));
    head.append(h('span', '', lang || 'code'), copy);
    pre.replaceWith(block);
    block.append(head, pre);
    try {
      if (lang && hljs.getLanguage(lang)) {
        code.innerHTML = hljs.highlight(code.textContent, { language: lang, ignoreIllegals: true }).value;
        code.classList.add('hljs');
      } else if (final) {
        hljs.highlightElement(code);
      }
    } catch { /* leave unhighlighted */ }
  });
}

// Some models put their reasoning inline as <think>…</think> instead of a separate field.
function splitThink(raw) {
  const m = raw.match(/^\s*<think>([\s\S]*?)(<\/think>|$)/);
  if (!m) return { thinking: '', content: raw, open: false };
  return { thinking: m[1].trim(), content: raw.slice(m[0].length).replace(/^\s+/, ''), open: !m[2] };
}

// ---------- models & status ----------

const modelInfo = (name) => state.models.find((m) => m.name === name);

async function loadModels() {
  let data;
  try {
    data = await api('/api/models');
  } catch {
    data = { ok: false, models: [] };
  }
  state.online = data.ok;
  state.version = data.version || '';
  state.models = data.models || [];

  els.status.classList.toggle('ok', state.online);
  els.status.classList.toggle('err', !state.online);
  els.statusText.textContent = state.online
    ? `Ollama ${state.version} · ${state.models.length} model${state.models.length === 1 ? '' : 's'}`
    : 'Ollama offline';

  populateModelSelect();
  if (state.current && !state.current.messages.length) renderThread();
}

function populateModelSelect() {
  const chat = state.current;
  const wanted = chat?.model || store.get('model', '');
  els.model.innerHTML = '';
  for (const m of state.models) {
    const opt = h('option', '', [m.name, m.parameterSize, fmtSize(m.size)].filter(Boolean).join('  ·  '));
    opt.value = m.name;
    els.model.append(opt);
  }
  if (wanted && !modelInfo(wanted) && chat?.messages.length) {
    const opt = h('option', '', `${wanted} (not installed)`);
    opt.value = wanted;
    opt.disabled = true;
    els.model.append(opt);
  }
  const pick = modelInfo(wanted) ? wanted : state.models[0]?.name || '';
  els.model.value = pick;
  if (chat && !chat.messages.length) chat.model = pick;
  updateThinkToggle();
  updateComposer();
}

function updateThinkToggle() {
  const info = modelInfo(els.model.value);
  els.thinkToggle.hidden = !info?.capabilities?.includes('thinking');
}

// ---------- chat list ----------

let listQuery = '';

async function loadList() {
  try {
    state.chats = await api(`/api/chats${listQuery ? `?q=${encodeURIComponent(listQuery)}` : ''}`);
  } catch {
    state.chats = [];
  }
  renderList();
}

function groupLabel(iso) {
  const d = new Date(iso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((today - day) / 864e5);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return 'Previous 7 days';
  if (diff < 30) return 'Previous 30 days';
  return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function renderList() {
  els.list.innerHTML = '';
  els.chatCount.textContent = listQuery ? `${state.chats.length} found` : `${state.chats.length} chat${state.chats.length === 1 ? '' : 's'}`;
  if (!state.chats.length) {
    els.list.append(h('div', 'list-empty', listQuery ? 'No chats match.' : 'No saved chats yet.'));
    return;
  }
  let lastGroup = '';
  for (const c of state.chats) {
    const group = groupLabel(c.updatedAt);
    if (group !== lastGroup) {
      els.list.append(h('div', 'group-label', group));
      lastGroup = group;
    }
    const item = h('div', 'chat-item');
    item.tabIndex = 0;
    item.title = c.title;
    if (state.current?.id === c.id) item.classList.add('active');
    item.append(h('span', 'title', c.title));
    if (state.gens.has(c.id)) item.append(h('span', 'spinner'));
    const del = iconButton('trash', 'Delete chat', (e) => {
      e.stopPropagation();
      deleteChat(c.id, c.title);
    });
    del.classList.add('del');
    item.append(del);
    item.addEventListener('click', () => openChat(c.id));
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter') openChat(c.id); });
    els.list.append(item);
  }
}

// ---------- chats ----------

function newChat() {
  state.current = {
    id: crypto.randomUUID(),
    title: 'New chat',
    model: els.model.value || store.get('model', ''),
    system: '',
    createdAt: new Date().toISOString(),
    messages: [],
    saved: false,
  };
  showChat();
}

async function openChat(id) {
  let chat = state.cache.get(id);
  if (!chat) {
    try {
      chat = { ...(await api(`/api/chats/${id}`)), saved: true };
    } catch {
      loadList();
      return;
    }
    state.cache.set(id, chat);
  }
  state.current = chat;
  showChat();
}

function showChat() {
  const chat = state.current;
  els.title.value = chat.title;
  els.systemInput.value = chat.system || '';
  els.systemBtn.classList.toggle('active', !!chat.system?.trim());
  if (!chat.system?.trim()) els.systemPanel.hidden = true;
  populateModelSelect();
  renderThread();
  renderList();
  els.app.classList.remove('sidebar-open');
  els.input.focus();
}

async function saveChat(chat) {
  state.cache.set(chat.id, chat);
  try {
    await api(`/api/chats/${chat.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: chat.title,
        model: chat.model,
        system: chat.system,
        createdAt: chat.createdAt,
        messages: chat.messages,
      }),
    });
    chat.saved = true;
  } catch (err) {
    console.error('Could not save chat', err);
  }
  loadList();
}

async function deleteChat(id, title) {
  if (!confirm(`Delete "${title}"?`)) return;
  state.gens.get(id)?.controller.abort();
  await api(`/api/chats/${id}`, { method: 'DELETE' }).catch(() => {});
  state.cache.delete(id);
  if (state.current?.id === id) newChat();
  else loadList();
}

// ---------- thread rendering ----------

const nearBottom = () => els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 90;
const scrollToBottom = () => { els.messages.scrollTop = els.messages.scrollHeight; };

function renderThread() {
  const chat = state.current;
  els.thread.innerHTML = '';
  if (!chat.messages.length) {
    els.thread.append(emptyState());
    return;
  }
  chat.messages.forEach((msg, i) => {
    const el = msg.role === 'user' ? userEl(chat, msg, i) : assistantEl(chat, msg, i);
    msgEls.set(msg, el);
    els.thread.append(el);
  });
  scrollToBottom();
}

function emptyState() {
  const box = h('div', 'empty');
  if (!state.online) {
    box.classList.add('offline');
    box.append(h('h1', '', 'Ollama is not running'));
    const p = h('p');
    p.append('Start Ollama (or run ', h('code', '', 'ollama serve'), '), then retry.');
    const retry = h('button', 'btn retry', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', loadModels);
    box.append(p, retry);
  } else if (!state.models.length) {
    box.append(h('h1', '', 'No models installed'));
    const p = h('p');
    p.append('Pull one first, e.g. ', h('code', '', 'ollama pull llama3.2'));
    box.append(p);
  } else {
    box.append(h('h1', '', 'New chat'));
    const p = h('p');
    p.append('Talking to ', h('span', 'model-name', els.model.value));
    box.append(p);
  }
  return box;
}

function userEl(chat, msg, index) {
  const el = h('div', 'msg user');
  el.append(h('div', 'bubble', msg.content));
  const actions = h('div', 'msg-actions');
  actions.append(iconButton('copy', 'Copy', (e) => copyText(msg.content, e.currentTarget)));
  const lastUser = chat.messages.map((m) => m.role).lastIndexOf('user');
  if (index === lastUser && !state.gens.has(chat.id)) {
    actions.append(iconButton('edit', 'Edit and resend', () => editMessage(chat, index)));
  }
  el.append(actions);
  return el;
}

function assistantEl(chat, msg, index) {
  const el = h('div', 'msg assistant');
  const think = h('details', 'thinking');
  const summary = h('summary');
  const thinkText = h('div', 'thinking-text');
  summary.addEventListener('click', () => { think.dataset.userToggled = '1'; });
  think.append(summary, thinkText);
  const body = h('div', 'md');
  const error = h('div', 'error-box');
  const metaRow = h('div', 'meta-row');
  el.append(think, body, error, metaRow);
  el._parts = { think, summary, thinkText, body, error, metaRow };
  updateAssistant(el, chat, msg, index);
  return el;
}

function updateAssistant(el, chat, msg, index) {
  const { think, summary, thinkText, body, error, metaRow } = el._parts;
  const streaming = state.gens.get(chat.id)?.msg === msg;
  const isLast = index === chat.messages.length - 1;

  think.hidden = !msg.thinking;
  if (msg.thinking) {
    thinkText.textContent = msg.thinking;
    const stillThinking = streaming && !msg.content;
    summary.textContent = stillThinking
      ? 'Thinking…'
      : msg.stats?.thinkSeconds ? `Thought for ${fmtSec(msg.stats.thinkSeconds)}` : 'Thoughts';
    if (!think.dataset.userToggled) think.open = stillThinking;
    if (stillThinking) thinkText.scrollTop = thinkText.scrollHeight;
  }

  if (msg.content) {
    renderMarkdown(body, msg.content, !streaming);
  } else {
    body.innerHTML = streaming && !msg.thinking ? '<span class="typing"><i></i><i></i><i></i></span>' : '';
  }

  error.hidden = !msg.error;
  error.innerHTML = '';
  if (msg.error) {
    error.append(h('span', '', msg.error));
    if (isLast && !streaming) {
      const retry = h('button', 'btn', 'Retry');
      retry.type = 'button';
      retry.addEventListener('click', () => regenerate(chat));
      error.append(retry);
    }
  }

  metaRow.innerHTML = '';
  if (!streaming) {
    const actions = h('div', 'msg-actions');
    if (msg.content) actions.append(iconButton('copy', 'Copy', (e) => copyText(msg.content, e.currentTarget)));
    if (isLast && !msg.error) actions.append(iconButton('retry', 'Regenerate', () => regenerate(chat)));
    const s = msg.stats || {};
    const meta = [
      msg.model,
      s.tps ? `${s.tps.toFixed(1)} tok/s` : '',
      s.seconds ? fmtSec(s.seconds) : '',
      msg.stopped ? 'stopped' : '',
    ].filter(Boolean).join(' · ');
    metaRow.append(actions, h('span', 'meta', meta));
  }
}

let pending = new Set();
let frame = 0;

function scheduleUpdate(chat, msg) {
  pending.add({ chat, msg });
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const stick = nearBottom();
    for (const { chat: c, msg: m } of pending) {
      if (c !== state.current) continue;
      const el = msgEls.get(m);
      if (el) updateAssistant(el, c, m, c.messages.indexOf(m));
    }
    pending = new Set();
    if (stick) scrollToBottom();
  });
}

// ---------- sending ----------

function updateComposer() {
  const generating = state.current && state.gens.has(state.current.id);
  els.send.classList.toggle('stop', !!generating);
  els.send.setAttribute('aria-label', generating ? 'Stop' : 'Send');
  els.send.title = generating ? 'Stop (Esc)' : 'Send (Enter)';
  els.send.disabled = !generating && (!els.input.value.trim() || !els.model.value || !state.online);
}

function autoResize() {
  const ta = els.input;
  ta.style.height = 'auto';
  const max = parseFloat(getComputedStyle(ta).maxHeight);
  ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
  ta.style.overflowY = ta.scrollHeight > max ? 'auto' : 'hidden';
}

async function sendMessage() {
  const chat = state.current;
  const text = els.input.value.trim();
  if (!text || !els.model.value || state.gens.has(chat.id)) return;

  chat.model = els.model.value;
  if (!chat.messages.length && chat.title === 'New chat') {
    chat.title = text.replace(/\s+/g, ' ').slice(0, 60);
    els.title.value = chat.title;
  }
  chat.messages.push({ role: 'user', content: text });
  els.input.value = '';
  autoResize();
  renderThread();
  saveChat(chat);
  await streamReply(chat);
}

async function streamReply(chat) {
  const msg = { role: 'assistant', content: '', model: chat.model };
  chat.messages.push(msg);
  const controller = new AbortController();
  state.gens.set(chat.id, { msg, controller });
  state.cache.set(chat.id, chat);
  if (chat === state.current) renderThread();
  updateComposer();
  renderList();

  const history = chat.messages
    .slice(0, -1)
    .filter((m) => m.content)
    .map((m) => ({ role: m.role, content: m.content }));
  const payload = {
    model: chat.model,
    messages: chat.system?.trim() ? [{ role: 'system', content: chat.system.trim() }, ...history] : history,
  };
  if (modelInfo(chat.model)?.capabilities?.includes('thinking')) payload.think = els.think.checked;

  let raw = '';
  let thinkStart = 0;
  let thinkEnd = 0;

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const data = JSON.parse(line);
        if (data.error) throw new Error(data.error);

        const thought = data.message?.thinking;
        if (thought) {
          thinkStart ||= performance.now();
          msg.thinking = (msg.thinking || '') + thought;
        }
        const piece = data.message?.content;
        if (piece) {
          raw += piece;
          const split = splitThink(raw);
          if (split.thinking) {
            thinkStart ||= performance.now();
            msg.thinking = split.thinking;
            if (!split.open) thinkEnd ||= performance.now();
          } else if (thinkStart) {
            thinkEnd ||= performance.now();
          }
          msg.content = split.content;
        }
        if (data.done) {
          const evalSec = (data.eval_duration || 0) / 1e9;
          msg.stats = {
            tokens: data.eval_count || 0,
            tps: evalSec ? (data.eval_count || 0) / evalSec : 0,
            seconds: (data.total_duration || 0) / 1e9,
            ...(thinkStart ? { thinkSeconds: ((thinkEnd || performance.now()) - thinkStart) / 1000 } : {}),
          };
        }
        scheduleUpdate(chat, msg);
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') msg.stopped = true;
    else msg.error = err.message || String(err);
  } finally {
    if (thinkStart && !msg.stats) msg.stats = { thinkSeconds: ((thinkEnd || performance.now()) - thinkStart) / 1000 };
    state.gens.delete(chat.id);
    if (chat === state.current) {
      renderThread();
      els.input.focus();
    }
    updateComposer();
    saveChat(chat);
  }
}

function stopGeneration() {
  state.gens.get(state.current?.id)?.controller.abort();
}

function regenerate(chat) {
  if (state.gens.has(chat.id)) return;
  if (chat.messages.at(-1)?.role === 'assistant') chat.messages.pop();
  if (!chat.messages.length) return;
  if (modelInfo(els.model.value)) chat.model = els.model.value;
  streamReply(chat);
}

function editMessage(chat, index) {
  els.input.value = chat.messages[index].content;
  chat.messages.splice(index);
  renderThread();
  saveChat(chat);
  autoResize();
  updateComposer();
  els.input.focus();
  els.input.setSelectionRange(els.input.value.length, els.input.value.length);
}

// ---------- events ----------

els.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.gens.has(state.current.id)) stopGeneration();
  else sendMessage();
});

els.input.addEventListener('input', () => {
  autoResize();
  updateComposer();
});

els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!state.gens.has(state.current.id)) sendMessage();
  }
});

els.model.addEventListener('change', () => {
  store.set('model', els.model.value);
  state.current.model = els.model.value;
  updateThinkToggle();
  updateComposer();
  if (!state.current.messages.length) renderThread();
  else if (state.current.saved) saveChat(state.current);
});

els.think.checked = store.get('think', true);
els.think.addEventListener('change', () => store.set('think', els.think.checked));

els.title.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === 'Escape') {
    if (e.key === 'Escape') els.title.value = state.current.title;
    els.title.blur();
  }
});
els.title.addEventListener('change', () => {
  const chat = state.current;
  chat.title = els.title.value.trim().slice(0, 200) || 'New chat';
  els.title.value = chat.title;
  if (chat.messages.length) saveChat(chat);
});

els.systemBtn.addEventListener('click', () => {
  els.systemPanel.hidden = !els.systemPanel.hidden;
  if (!els.systemPanel.hidden) els.systemInput.focus();
});

let systemTimer = 0;
els.systemInput.addEventListener('input', () => {
  const chat = state.current;
  chat.system = els.systemInput.value;
  els.systemBtn.classList.toggle('active', !!chat.system.trim());
  clearTimeout(systemTimer);
  if (chat.messages.length) systemTimer = setTimeout(() => saveChat(chat), 600);
});

let searchTimer = 0;
els.search.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    listQuery = els.search.value.trim();
    loadList();
  }, 200);
});

els.newChat.addEventListener('click', newChat);
els.toggleSidebar.addEventListener('click', () => els.app.classList.toggle('sidebar-open'));
els.messages.addEventListener('click', () => els.app.classList.remove('sidebar-open'));

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    newChat();
    return;
  }
  if (e.key === 'Escape' && state.gens.has(state.current?.id)) {
    stopGeneration();
    return;
  }
  // Start typing anywhere to write a message.
  const t = e.target;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable;
  if (!typing && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) els.input.focus();
});

let lastModelCheck = 0;
window.addEventListener('focus', () => {
  if (Date.now() - lastModelCheck < 5000 || document.activeElement === els.model) return;
  lastModelCheck = Date.now();
  loadModels();
});

// ---------- start ----------

newChat();
await Promise.all([loadModels(), loadList()]);
lastModelCheck = Date.now();
