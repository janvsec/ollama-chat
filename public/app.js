import {
  DEFAULT_SETTINGS,
  buildMessages,
  chatToMarkdown,
  chatToText,
  estimateTokens,
  formatTokens,
  contextLimit,
  groupLabel,
  normalizeSettings,
  requestOptions,
  safeFilename,
  splitThink,
} from './core.js';

const $ = (sel) => document.querySelector(sel);

const els = {
  app: $('#app'),
  main: $('#main'),
  list: $('#chat-list'),
  search: $('#search'),
  newChat: $('#new-chat'),
  status: $('#status'),
  statusText: $('#status-text'),
  toggleSidebar: $('#toggle-sidebar'),
  collapseSidebar: $('#collapse-sidebar'),
  newChatTop: $('#new-chat-top'),
  modelBtn: $('#model-btn'),
  modelName: $('#model-name'),
  title: $('#chat-title'),
  systemBtn: $('#system-btn'),
  systemPanel: $('#system-panel'),
  systemInput: $('#system-input'),
  menuBtn: $('#menu-btn'),
  messages: $('#messages'),
  thread: $('#thread'),
  jump: $('#jump'),
  composer: $('#composer'),
  tray: $('#context-tray'),
  input: $('#input'),
  attach: $('#attach-btn'),
  model: $('#model-select'),
  thinkToggle: $('#think-toggle'),
  think: $('#think-input'),
  ctxMeter: $('#ctx-meter'),
  send: $('#send-btn'),
  menu: $('#menu'),
  picker: $('#picker'),
  pickerTitle: $('#picker-title'),
  pickerClose: $('#picker-close'),
  pickerSearch: $('#picker-search'),
  pickerList: $('#picker-list'),
  fileInput: $('#file-input'),
  drop: $('#drop-overlay'),
  toast: $('#toast'),
  settingsBtn: $('#settings-btn'),
  settings: $('#settings'),
  settingsClose: $('#settings-close'),
  settingsReset: $('#settings-reset'),
  setNumCtx: $('#set-num-ctx'),
  setNumPredict: $('#set-num-predict'),
  setTemperature: $('#set-temperature'),
  ctxNote: $('#ctx-note'),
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
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // storage unavailable
    }
  },
};

const state = {
  online: false,
  version: '',
  models: [],
  chats: [],
  cache: new Map(), // id -> full chat
  current: null,
  gens: new Map(), // chatId -> { msg, controller }
  tray: [], // context waiting to be sent with the next message
  prompts: [], // earlier prompts, newest first
  recall: -1,
  settings: normalizeSettings(store.get('settings', DEFAULT_SETTINGS)),
};

const msgEls = new WeakMap();
const MAX_FILE_BYTES = 1024 * 1024;

const svg = (body) =>
  `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const ICON = {
  copy: svg('<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 3.5V3A1.5 1.5 0 0 0 9 1.5H4A1.5 1.5 0 0 0 2.5 3v5A1.5 1.5 0 0 0 4 9.5h.5"/>'),
  check: svg('<path d="M3 8.5 6.5 12 13 4.5" stroke-width="1.6"/>'),
  retry: svg('<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.8h-2.8"/>'),
  sliders: svg('<path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/>'),
  edit: svg('<path d="M10.5 2.5 13.5 5.5 6 13H3v-3z"/>'),
  trash: svg('<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>'),
  pin: svg('<path d="M6 2.5h4M6.5 2.5v4L4.5 9.5h7l-2-3v-4M8 9.5v4"/>'),
  branch: svg('<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 2.5-3 3-6 4.2"/>'),
  context: svg('<path d="M9.5 2.5H4.5a1.5 1.5 0 0 0-1.5 1.5v8a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5V6z"/><path d="M8 7.5v4M6 9.5h4"/>'),
  file: svg('<path d="M9.5 2.5H4.5a1.5 1.5 0 0 0-1.5 1.5v8a1.5 1.5 0 0 0 1.5 1.5h7a1.5 1.5 0 0 0 1.5-1.5V6z"/><path d="M9.5 2.5V6H13M5.5 9h5M5.5 11h3"/>'),
  chat: svg('<path d="M2.5 4a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 13.5 4v5.5A1.5 1.5 0 0 1 12 11H7l-3 2.5V11a1.5 1.5 0 0 1-1.5-1.5z"/>'),
  message: svg('<path d="M3 4h10M3 7h10M3 10h6"/>'),
  prompt: svg('<path d="M3 4.5 6 7.5l-3 3M8 11.5h5"/>'),
  download: svg('<path d="M8 2.5v8M4.5 7 8 10.5 11.5 7M3 13.5h10"/>'),
  x: svg('<path d="M4 4l8 8M12 4l-8 8" stroke-width="1.6"/>'),
  more: '<svg viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.2" fill="currentColor"/><circle cx="8" cy="8" r="1.2" fill="currentColor"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor"/></svg>',
};
const KIND_ICON = { chat: 'chat', message: 'message', file: 'file' };

// ---------- small helpers ----------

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

let toastTimer = 0;
function toast(text) {
  els.toast.textContent = text;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 2200);
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast('Could not copy. The browser blocked clipboard access.');
    return;
  }
  if (button?.classList.contains('icon-btn')) {
    button.innerHTML = ICON.check;
    setTimeout(() => { button.innerHTML = ICON.copy; }, 1200);
  } else if (button) {
    const label = button.textContent;
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = label; }, 1200);
  } else {
    toast('Copied to clipboard');
  }
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fmtSec = (s) => (s < 60 ? `${s.toFixed(1)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`);
const fmtSize = (bytes) => (bytes ? `${(bytes / 1e9).toFixed(1)} GB` : '');
const now = () => new Date().toISOString();

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function autoResize(ta) {
  ta.style.height = 'auto';
  const max = parseFloat(getComputedStyle(ta).maxHeight) || Infinity;
  ta.style.height = Math.min(ta.scrollHeight, max) + 'px';
  ta.style.overflowY = ta.scrollHeight > max ? 'auto' : 'hidden';
}

function setInput(text) {
  els.input.value = text;
  autoResize(els.input);
  updateComposer();
  els.input.focus();
  els.input.setSelectionRange(text.length, text.length);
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
    } catch {
      // leave it unhighlighted
    }
  });
}

// ---------- menu ----------

let menuAnchor = null;

function openMenu(anchor, items) {
  if (!els.menu.hidden && menuAnchor === anchor) return closeMenu();
  closeMenu();
  els.menu.innerHTML = '';
  for (const it of items) {
    if (it === '-') {
      els.menu.append(h('div', 'menu-sep'));
      continue;
    }
    const b = h('button', `menu-item${it.danger ? ' danger' : ''}`);
    b.type = 'button';
    b.setAttribute('role', it.checked === undefined ? 'menuitem' : 'menuitemradio');
    if (it.checked !== undefined) b.setAttribute('aria-checked', String(it.checked));
    b.disabled = !!it.disabled;
    b.innerHTML = it.icon ? ICON[it.icon] : '';
    const text = h('span', 'menu-text');
    text.append(h('span', 'menu-label', it.label));
    if (it.sub) text.append(h('span', 'menu-sub', it.sub));
    b.append(text);
    if (it.checked) {
      const check = h('span', 'menu-check');
      check.innerHTML = ICON.check;
      b.append(check);
    }
    b.addEventListener('click', () => {
      closeMenu();
      it.onClick();
    });
    els.menu.append(b);
  }
  els.menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = els.menu.offsetWidth;
  const mh = els.menu.offsetHeight;
  // Open towards the middle of the screen: left-aligned for anchors on the left, right-aligned otherwise.
  let left = r.left < innerWidth / 2 ? r.left : r.right - mw;
  left = Math.max(8, Math.min(left, innerWidth - mw - 8));
  let top = r.bottom + 4;
  if (top + mh > innerHeight - 8) top = r.top - mh - 4;
  els.menu.style.left = `${left}px`;
  els.menu.style.top = `${Math.max(8, top)}px`;
  menuAnchor = anchor;
  anchor.setAttribute('aria-expanded', 'true');
  anchor.closest('.chat-item')?.classList.add('menu-open');
  (els.menu.querySelector('[aria-checked="true"]') || els.menu.querySelector('button:not(:disabled)'))?.focus();
}

function closeMenu() {
  if (els.menu.hidden) return;
  els.menu.hidden = true;
  menuAnchor?.setAttribute('aria-expanded', 'false');
  menuAnchor?.closest('.chat-item')?.classList.remove('menu-open');
  menuAnchor = null;
}

els.menu.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = [...els.menu.querySelectorAll('button:not(:disabled)')];
  const i = items.indexOf(document.activeElement);
  items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
});
document.addEventListener('pointerdown', (e) => {
  if (!els.menu.hidden && !els.menu.contains(e.target) && !menuAnchor?.contains(e.target)) closeMenu();
});
window.addEventListener('resize', closeMenu);
els.list.addEventListener('scroll', closeMenu);

// ---------- models & status ----------

const modelInfo = (name) => state.models.find((m) => m.name === name);
const modelLimit = (name) => contextLimit(state.settings, modelInfo(name)?.contextLength);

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

  els.status.classList.toggle('err', !state.online);
  els.statusText.textContent = state.online
    ? `Ollama ${state.version}, ${state.models.length} model${state.models.length === 1 ? '' : 's'}`
    : 'Ollama is not running';

  populateModelSelect();
  if (state.current && !state.current.messages.length) renderThread();
}

function populateModelSelect() {
  const chat = state.current;
  const wanted = chat?.model || store.get('model', '');
  els.model.innerHTML = '';
  for (const m of state.models) {
    const opt = h('option', '', m.name);
    opt.title = [m.parameterSize, fmtSize(m.size)].filter(Boolean).join(', ');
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
  updateModelButton();
  updateThinkToggle();
  updateComposer();
}

function updateModelButton() {
  const name = els.model.value;
  els.modelName.textContent = name || (state.online ? 'No models installed' : 'Ollama is not running');
  const info = modelInfo(name);
  els.modelBtn.title = info ? [info.parameterSize, fmtSize(info.size)].filter(Boolean).join(', ') : 'Switch model';
}

function selectModel(name) {
  if (name === els.model.value) return;
  els.model.value = name;
  els.model.dispatchEvent(new Event('change'));
}

function openModelMenu() {
  const items = state.models.map((m) => ({
    label: m.name,
    sub: [m.parameterSize, fmtSize(m.size), m.capabilities?.includes('thinking') ? 'can think' : ''].filter(Boolean).join(', '),
    checked: m.name === els.model.value,
    onClick: () => selectModel(m.name),
  }));
  if (!items.length) {
    items.push({ label: state.online ? 'No models installed' : 'Ollama is not running', disabled: true, onClick() {} });
  }
  items.push(
    '-',
    { label: 'Model settings', icon: 'sliders', onClick: openSettings },
    { label: 'Refresh model list', icon: 'retry', onClick: loadModels },
  );
  openMenu(els.modelBtn, items);
}

function updateThinkToggle() {
  els.thinkToggle.hidden = !modelInfo(els.model.value)?.capabilities?.includes('thinking');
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

function renderList() {
  closeMenu();
  els.list.innerHTML = '';
  if (!state.chats.length) {
    els.list.append(h('div', 'list-empty', listQuery ? 'No chats match.' : 'No saved chats yet.'));
    return;
  }
  const pinned = state.chats.filter((c) => c.pinned);
  const rest = state.chats.filter((c) => !c.pinned);
  if (pinned.length) {
    els.list.append(h('div', 'group-label', 'Pinned'));
    pinned.forEach((c) => els.list.append(chatItem(c)));
  }
  let lastGroup = '';
  for (const c of rest) {
    const group = groupLabel(c.updatedAt);
    if (group !== lastGroup) {
      els.list.append(h('div', 'group-label', group));
      lastGroup = group;
    }
    els.list.append(chatItem(c));
  }
}

function chatItem(c) {
  const item = h('div', 'chat-item');
  item.tabIndex = 0;
  item.title = c.title;
  if (state.current?.id === c.id) item.classList.add('active');
  item.append(h('span', 'title', c.title));
  if (state.gens.has(c.id)) item.append(h('span', 'spinner'));
  const more = iconButton('more', 'Chat options', (e) => {
    e.stopPropagation();
    openMenu(more, [
      { label: c.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', onClick: () => setPinned(c.id, !c.pinned) },
      { label: 'Rename', icon: 'edit', onClick: () => renameChat(c.id) },
      { label: 'Use as context', icon: 'context', onClick: () => addChatToContext(c.id) },
      '-',
      { label: 'Delete', icon: 'trash', danger: true, onClick: () => deleteChat(c.id, c.title) },
    ]);
  });
  more.classList.add('item-more');
  item.append(more);
  item.addEventListener('click', () => openChat(c.id));
  item.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target === item) openChat(c.id);
  });
  return item;
}

// ---------- chats ----------

function newChat() {
  state.current = {
    id: crypto.randomUUID(),
    title: 'New chat',
    model: els.model.value || store.get('model', ''),
    system: '',
    pinned: false,
    createdAt: now(),
    messages: [],
    saved: false,
  };
  showChat();
}

async function getChat(id) {
  let chat = state.cache.get(id);
  if (chat) return chat;
  try {
    chat = { ...(await api(`/api/chats/${id}`)), saved: true };
  } catch {
    toast('That chat could not be loaded.');
    loadList();
    return null;
  }
  state.cache.set(id, chat);
  return chat;
}

async function openChat(id) {
  const chat = await getChat(id);
  if (!chat) return;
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

// Saves run one after another per chat, so an older save never overwrites a newer one.
const saveQueue = new Map();

function saveChat(chat, { touch = true } = {}) {
  state.cache.set(chat.id, chat);
  const run = async () => {
    try {
      const saved = await api(`/api/chats/${chat.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          title: chat.title,
          model: chat.model,
          system: chat.system,
          pinned: chat.pinned,
          createdAt: chat.createdAt,
          updatedAt: chat.updatedAt,
          touch,
          messages: chat.messages,
        }),
      });
      chat.saved = true;
      chat.updatedAt = saved.updatedAt;
    } catch (err) {
      toast(`Could not save the chat: ${err.message}`);
    }
  };
  const p = (saveQueue.get(chat.id) || Promise.resolve()).then(run);
  saveQueue.set(chat.id, p);
  p.then(() => {
    if (saveQueue.get(chat.id) === p) saveQueue.delete(chat.id);
    loadList();
  });
  return p;
}

async function setPinned(id, pinned) {
  const chat = await getChat(id);
  if (!chat) return;
  chat.pinned = pinned;
  await saveChat(chat, { touch: false });
  toast(pinned ? 'Pinned to the top' : 'Unpinned');
}

async function renameChat(id) {
  if (state.current?.id !== id) await openChat(id);
  els.title.focus();
  els.title.select();
}

async function deleteChat(id, title) {
  if (!confirm(`Delete "${title}"? This cannot be undone.`)) return;
  state.gens.get(id)?.controller.abort();
  try {
    await api(`/api/chats/${id}`, { method: 'DELETE' });
  } catch (err) {
    toast(`Could not delete: ${err.message}`);
    return;
  }
  state.cache.delete(id);
  state.prompts = state.prompts.filter((p) => p.chatId !== id);
  if (state.current?.id === id) newChat();
  loadList();
}

async function branchFrom(chat, index) {
  const copy = {
    id: crypto.randomUUID(),
    title: `${chat.title} (branch)`.slice(0, 200),
    model: chat.model,
    system: chat.system,
    pinned: false,
    createdAt: now(),
    messages: structuredClone(chat.messages.slice(0, index + 1)),
    saved: false,
  };
  state.current = copy;
  showChat();
  await saveChat(copy);
  toast('Branched into a new chat');
}

// ---------- context tray ----------

function chatContext(chat) {
  return { kind: 'chat', key: `c:${chat.id}`, label: `Chat "${chat.title}"`, text: chatToText(chat) };
}

function messageContext(chat, msg) {
  return {
    kind: 'message',
    key: `m:${chat.id}:${chat.messages.indexOf(msg)}`,
    label: `${msg.role === 'user' ? 'Prompt' : 'Response'} from "${chat.title}"`,
    text: msg.content,
  };
}

function addToTray(item) {
  if (!item.text?.trim()) return toast('There is nothing to add.');
  if (state.tray.some((c) => c.key === item.key)) return toast('Already added.');
  state.tray.push(item);
  renderTray();
  toast('Added. It will be sent with your next message.');
  els.input.focus();
}

async function addChatToContext(id) {
  const chat = await getChat(id);
  if (chat) addToTray(chatContext(chat));
}

async function addFiles(files) {
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) {
      toast(`${file.name} is larger than 1 MB.`);
      continue;
    }
    let text;
    try {
      text = await file.text();
    } catch {
      toast(`Could not read ${file.name}.`);
      continue;
    }
    if (text.includes('\u0000')) {
      toast(`${file.name} is not a text file.`);
      continue;
    }
    addToTray({ kind: 'file', key: `f:${file.name}:${file.size}:${file.lastModified}`, label: `File ${file.name}`, text });
  }
}

// The same card is used in the composer tray and above sent messages.
function fillAttachment(el, c) {
  el.classList.add('attachment');
  const icon = h('span', 'att-icon');
  icon.innerHTML = ICON[KIND_ICON[c.kind]] || ICON.file;
  const body = h('span', 'att-body');
  body.append(h('span', 'att-name', c.label), h('span', 'att-sub', `${formatTokens(estimateTokens(c.text))} tokens`));
  el.append(icon, body);
  return el;
}

function renderTray() {
  els.tray.innerHTML = '';
  els.tray.hidden = !state.tray.length;
  for (const c of state.tray) {
    const card = fillAttachment(h('div'), c);
    card.title = c.text.length > 400 ? `${c.text.slice(0, 400)}…` : c.text;
    const remove = iconButton('x', `Remove ${c.label}`, () => {
      state.tray = state.tray.filter((t) => t !== c);
      renderTray();
      els.input.focus();
    });
    remove.className = 'att-remove';
    card.append(remove);
    els.tray.append(card);
  }
  updateComposer();
}

function contextList(items) {
  const wrap = h('div', 'msg-context');
  for (const c of items) {
    const d = h('details', 'ctx-item');
    const s = fillAttachment(h('summary'), c);
    s.title = 'Show what was attached';
    const preview = c.text.length > 20000 ? `${c.text.slice(0, 20000)}\n…` : c.text;
    d.append(s, h('pre', 'ctx-text', preview));
    wrap.append(d);
  }
  return wrap;
}

// ---------- picker (previous chats / prompts) ----------

let pickerMode = '';
let pickerItems = [];
let pickerIndex = 0;
let pickerToken = 0;

function openPicker(mode) {
  pickerMode = mode;
  els.pickerTitle.textContent = mode === 'chats' ? 'Add a previous chat as context' : 'Insert an earlier prompt';
  els.pickerSearch.placeholder = mode === 'chats' ? 'Search chats' : 'Search your prompts';
  els.pickerSearch.value = '';
  els.picker.showModal();
  els.pickerSearch.focus();
  refreshPicker();
}

async function refreshPicker() {
  const token = ++pickerToken;
  const q = els.pickerSearch.value.trim();
  let items;
  if (pickerMode === 'chats') {
    const list = await api(`/api/chats${q ? `?q=${encodeURIComponent(q)}` : ''}`).catch(() => []);
    items = list.map((c) => ({
      title: c.title,
      sub: `${groupLabel(c.updatedAt)}${c.model ? `, ${c.model}` : ''}`,
      run: () => addChatToContext(c.id),
    }));
  } else {
    const lower = q.toLowerCase();
    items = state.prompts
      .filter((p) => !lower || p.text.toLowerCase().includes(lower))
      .slice(0, 150)
      .map((p) => ({ title: p.text, sub: p.chatTitle, run: () => setInput(p.text) }));
  }
  if (token !== pickerToken) return;
  pickerItems = items;
  pickerIndex = 0;
  renderPicker();
}

function renderPicker() {
  els.pickerList.innerHTML = '';
  if (!pickerItems.length) {
    els.pickerList.append(h('div', 'picker-empty', pickerMode === 'chats' ? 'No chats found.' : 'No prompts found.'));
    return;
  }
  pickerItems.forEach((it, i) => {
    const b = h('button', `picker-item${i === pickerIndex ? ' selected' : ''}`);
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.append(h('div', 'picker-title', it.title));
    if (it.sub) b.append(h('div', 'picker-sub', it.sub));
    b.addEventListener('click', () => choosePicker(i));
    els.pickerList.append(b);
  });
}

function choosePicker(i) {
  const it = pickerItems[i];
  if (!it) return;
  els.picker.close();
  it.run();
}

let pickerTimer = 0;
els.pickerSearch.addEventListener('input', () => {
  clearTimeout(pickerTimer);
  pickerTimer = setTimeout(refreshPicker, 150);
});
els.pickerSearch.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (!pickerItems.length) return;
    pickerIndex = (pickerIndex + (e.key === 'ArrowDown' ? 1 : -1) + pickerItems.length) % pickerItems.length;
    els.pickerList.querySelectorAll('.picker-item').forEach((b, i) => b.classList.toggle('selected', i === pickerIndex));
    els.pickerList.children[pickerIndex]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    e.preventDefault();
    choosePicker(pickerIndex);
  }
});
els.pickerClose.addEventListener('click', () => els.picker.close());
els.picker.addEventListener('click', (e) => {
  if (e.target === els.picker) els.picker.close();
});
els.picker.addEventListener('close', () => els.input.focus());

// ---------- thread rendering ----------

const nearBottom = () => els.messages.scrollHeight - els.messages.scrollTop - els.messages.clientHeight < 90;
const scrollToBottom = () => { els.messages.scrollTop = els.messages.scrollHeight; };

function renderThread({ keepScroll = false } = {}) {
  const chat = state.current;
  const top = els.messages.scrollTop;
  els.thread.innerHTML = '';
  els.main.classList.toggle('is-empty', !chat.messages.length);
  if (!chat.messages.length) {
    els.thread.append(emptyState());
    els.jump.hidden = true;
    return;
  }
  chat.messages.forEach((msg, i) => {
    const el = msg.role === 'user' ? userEl(chat, msg, i) : assistantEl(chat, msg, i);
    msgEls.set(msg, el);
    els.thread.append(el);
  });
  if (keepScroll) els.messages.scrollTop = top;
  else scrollToBottom();
  updateJump();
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
    p.append('Pull one first, for example ', h('code', '', 'ollama pull llama3.2'));
    box.append(p);
  } else {
    box.append(h('h1', '', 'What are you working on?'));
  }
  return box;
}

function userEl(chat, msg, index) {
  const el = h('div', 'msg user');
  if (msg.context?.length) el.append(contextList(msg.context));
  const bubble = h('div', 'bubble', msg.content);
  const actions = h('div', 'msg-actions');
  actions.append(iconButton('copy', 'Copy', (e) => copyText(msg.content, e.currentTarget)));
  if (!state.gens.has(chat.id)) {
    actions.append(iconButton('edit', 'Edit and resend', () => startEdit(chat, index, el, bubble, actions)));
  }
  actions.append(iconButton('context', 'Use as context', () => addToTray(messageContext(chat, msg))));
  el.append(bubble, actions);
  return el;
}

function startEdit(chat, index, el, bubble, actions) {
  if (state.gens.has(chat.id)) return;
  const msg = chat.messages[index];
  const box = h('div', 'edit-box');
  const ta = h('textarea');
  ta.rows = 1;
  ta.value = msg.content;
  const row = h('div', 'edit-row');
  const hint = h('span', 'edit-hint', index < chat.messages.length - 2 ? 'Sending replaces this message and everything after it.' : '');
  const cancel = h('button', 'btn', 'Cancel');
  cancel.type = 'button';
  const send = h('button', 'btn primary', 'Send');
  send.type = 'button';
  row.append(hint, cancel, send);
  box.append(ta, row);
  bubble.replaceWith(box);
  actions.remove();
  el.classList.add('editing');

  const close = () => renderThread({ keepScroll: true });
  const submit = () => {
    const text = ta.value.trim();
    if (!text || state.gens.has(chat.id)) return;
    chat.messages.splice(index);
    chat.messages.push({ role: 'user', content: text, createdAt: now(), ...(msg.context ? { context: msg.context } : {}) });
    rememberPrompt(chat, text);
    renderThread();
    saveChat(chat);
    streamReply(chat);
  };
  cancel.addEventListener('click', close);
  send.addEventListener('click', submit);
  ta.addEventListener('input', () => autoResize(ta));
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  });
  autoResize(ta);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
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
  el.classList.toggle('last', isLast);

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
    body.innerHTML = streaming && !msg.thinking ? '<span class="caret" aria-label="Writing"></span>' : '';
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
  if (streaming) return;
  const actions = h('div', 'msg-actions');
  if (msg.content) actions.append(iconButton('copy', 'Copy response', (e) => copyText(msg.content, e.currentTarget)));
  if (isLast && !msg.error) actions.append(iconButton('retry', 'Regenerate', () => regenerate(chat)));
  if (msg.content) {
    actions.append(
      iconButton('context', 'Use as context', () => addToTray(messageContext(chat, msg))),
      iconButton('branch', 'Branch into a new chat from here', () => branchFrom(chat, index)),
    );
  }
  const s = msg.stats || {};
  const meta = h('span', 'meta');
  for (const part of [
    msg.model,
    s.tps ? `${s.tps.toFixed(1)} tokens/s` : '',
    s.seconds ? fmtSec(s.seconds) : '',
    msg.stopped ? 'Stopped' : '',
    msg.cutOff ? 'Reached the max response length' : '',
  ]) {
    if (part) meta.append(h('span', '', part));
  }
  metaRow.append(actions, meta);
}

let pending = new Set();
let frame = 0;

function scheduleUpdate(msg) {
  pending.add(msg);
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const stick = nearBottom();
    const chat = state.current;
    for (const m of pending) {
      const el = msgEls.get(m);
      const i = chat.messages.indexOf(m);
      if (el && i >= 0) updateAssistant(el, chat, m, i);
    }
    pending = new Set();
    if (stick) scrollToBottom();
    updateJump();
  });
}

function updateJump() {
  els.jump.hidden = !state.current.messages.length || nearBottom();
}

// ---------- sending ----------

function updateComposer() {
  const generating = state.current && state.gens.has(state.current.id);
  els.send.classList.toggle('stop', !!generating);
  els.send.setAttribute('aria-label', generating ? 'Stop' : 'Send');
  els.send.title = generating ? 'Stop (Esc)' : 'Send (Enter)';
  els.send.disabled = !generating && (!els.input.value.trim() || !els.model.value || !state.online);

  const tokens = state.tray.reduce((n, c) => n + estimateTokens(c.text), 0);
  els.ctxMeter.hidden = !tokens;
  if (tokens) {
    const limit = modelLimit(els.model.value);
    els.ctxMeter.textContent = `${formatTokens(tokens)} tokens of context`;
    els.ctxMeter.classList.toggle('warn', tokens > limit * 0.8);
    els.ctxMeter.title = `${els.model.value} reads about ${formatTokens(limit)} tokens per request in this app.`;
  }
}

function rememberPrompt(chat, text) {
  state.prompts = [{ text, chatId: chat.id, chatTitle: chat.title }, ...state.prompts.filter((p) => p.text.trim() !== text.trim())];
  state.recall = -1;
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
  const context = state.tray.map(({ kind, label, text: t }) => ({ kind, label, text: t }));
  chat.messages.push({ role: 'user', content: text, createdAt: now(), ...(context.length ? { context } : {}) });
  state.tray = [];
  renderTray();
  rememberPrompt(chat, text);
  els.input.value = '';
  autoResize(els.input);
  renderThread();
  saveChat(chat);
  await streamReply(chat);
}

async function streamReply(chat) {
  const msg = { role: 'assistant', content: '', model: chat.model, createdAt: now() };
  chat.messages.push(msg);
  const controller = new AbortController();
  state.gens.set(chat.id, { msg, controller });
  state.cache.set(chat.id, chat);
  if (chat === state.current) renderThread();
  updateComposer();
  renderList();

  const messages = buildMessages(chat, chat.messages.length - 1);
  const info = modelInfo(chat.model);
  const payload = { model: chat.model, messages };
  if (info?.capabilities?.includes('thinking')) payload.think = els.think.checked;
  const { options, needed, limit, fixed } = requestOptions(state.settings, messages, info?.contextLength);
  if (Object.keys(options).length) payload.options = options;
  if (needed > limit) {
    toast(
      `This request is about ${formatTokens(needed)} tokens but the model reads ${formatTokens(limit)}, so the oldest part is cut off.` +
        (fixed && limit < (info?.contextLength || Infinity) ? ' You can raise the context window in Settings.' : ''),
    );
  }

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
          if (data.done_reason === 'length') msg.cutOff = true;
          const evalSec = (data.eval_duration || 0) / 1e9;
          msg.stats = {
            tokens: data.eval_count || 0,
            tps: evalSec ? (data.eval_count || 0) / evalSec : 0,
            seconds: (data.total_duration || 0) / 1e9,
            ...(thinkStart ? { thinkSeconds: ((thinkEnd || performance.now()) - thinkStart) / 1000 } : {}),
          };
        }
        if (chat === state.current) scheduleUpdate(msg);
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') msg.stopped = true;
    else msg.error = err.message || String(err);
  } finally {
    if (thinkStart && !msg.stats) msg.stats = { thinkSeconds: ((thinkEnd || performance.now()) - thinkStart) / 1000 };
    state.gens.delete(chat.id);
    if (chat === state.current) {
      renderThread({ keepScroll: !nearBottom() });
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

function copyLastResponse() {
  const last = [...state.current.messages].reverse().find((m) => m.role === 'assistant' && m.content);
  if (last) copyText(last.content);
  else toast('No response to copy yet.');
}

// ---------- sidebar ----------

const narrow = () => matchMedia('(max-width: 760px)').matches;

function toggleSidebar() {
  if (narrow()) {
    els.app.classList.toggle('sidebar-open');
    return;
  }
  const collapsed = !els.app.classList.contains('sidebar-collapsed');
  els.app.classList.toggle('sidebar-collapsed', collapsed);
  store.set('sidebarCollapsed', collapsed);
}

els.app.classList.toggle('sidebar-collapsed', store.get('sidebarCollapsed', false));

// ---------- events ----------

els.composer.addEventListener('submit', (e) => {
  e.preventDefault();
  if (state.gens.has(state.current.id)) stopGeneration();
  else sendMessage();
});

els.input.addEventListener('input', () => {
  state.recall = -1;
  autoResize(els.input);
  updateComposer();
});

els.input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    if (!state.gens.has(state.current.id)) sendMessage();
    return;
  }
  // Arrow up/down in an empty box walks through earlier prompts, like a terminal.
  if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
    const ta = els.input;
    const recalling = state.recall >= 0 && ta.value === state.prompts[state.recall]?.text;
    if (e.key === 'ArrowUp' && (ta.value === '' || recalling)) {
      if (recalling && ta.value.slice(0, ta.selectionStart).includes('\n')) return;
      const next = state.prompts[state.recall + 1];
      if (!next) return;
      e.preventDefault();
      state.recall += 1;
      setInput(next.text);
    } else if (e.key === 'ArrowDown' && recalling) {
      if (ta.value.slice(ta.selectionEnd).includes('\n')) return;
      e.preventDefault();
      state.recall -= 1;
      setInput(state.recall >= 0 ? state.prompts[state.recall].text : '');
    }
  }
});

els.input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (files.length) {
    e.preventDefault();
    addFiles(files);
  }
});

els.attach.addEventListener('click', () => {
  openMenu(els.attach, [
    { label: 'Upload text files…', icon: 'file', onClick: () => els.fileInput.click() },
    { label: 'Add a previous chat…', icon: 'chat', onClick: () => openPicker('chats') },
    { label: 'Insert an earlier prompt…', icon: 'prompt', disabled: !state.prompts.length, onClick: () => openPicker('prompts') },
  ]);
});

els.fileInput.addEventListener('change', () => {
  addFiles([...els.fileInput.files]);
  els.fileInput.value = '';
});

let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  dragDepth += 1;
  els.drop.hidden = false;
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) els.drop.hidden = true;
});
window.addEventListener('dragover', (e) => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  els.drop.hidden = true;
  addFiles([...e.dataTransfer.files]);
});

els.modelBtn.addEventListener('click', openModelMenu);

els.model.addEventListener('change', () => {
  store.set('model', els.model.value);
  state.current.model = els.model.value;
  updateModelButton();
  updateThinkToggle();
  updateComposer();
  if (!state.current.messages.length) renderThread();
  else if (state.current.saved) saveChat(state.current, { touch: false });
});

els.think.checked = store.get('think', true);
els.think.addEventListener('change', () => store.set('think', els.think.checked));

els.title.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === 'Escape') {
    if (e.key === 'Escape') els.title.value = state.current.title;
    e.stopPropagation();
    els.title.blur();
  }
});
els.title.addEventListener('change', () => {
  const chat = state.current;
  chat.title = els.title.value.trim().slice(0, 200) || 'New chat';
  els.title.value = chat.title;
  if (chat.messages.length) saveChat(chat, { touch: false });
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
  if (chat.messages.length) systemTimer = setTimeout(() => saveChat(chat, { touch: false }), 600);
});

els.menuBtn.addEventListener('click', () => {
  const chat = state.current;
  const has = chat.messages.length > 0;
  const name = safeFilename(chat.title);
  openMenu(els.menuBtn, [
    { label: chat.pinned ? 'Unpin' : 'Pin to top', icon: 'pin', disabled: !chat.saved, onClick: () => setPinned(chat.id, !chat.pinned) },
    { label: 'Use chat as context', icon: 'context', disabled: !has, onClick: () => addToTray(chatContext(chat)) },
    { label: 'Copy last response', icon: 'copy', disabled: !has, onClick: copyLastResponse },
    { label: 'Copy chat as Markdown', icon: 'copy', disabled: !has, onClick: () => copyText(chatToMarkdown(chat)) },
    '-',
    { label: 'Download as Markdown', icon: 'download', disabled: !has, onClick: () => download(`${name}.md`, chatToMarkdown(chat), 'text/markdown') },
    {
      label: 'Download as JSON',
      icon: 'download',
      disabled: !has,
      onClick: () => {
        const { saved, ...data } = chat;
        download(`${name}.json`, JSON.stringify(data, null, 2), 'application/json');
      },
    },
    '-',
    { label: 'Delete chat', icon: 'trash', danger: true, disabled: !chat.saved, onClick: () => deleteChat(chat.id, chat.title) },
  ]);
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
els.newChatTop.addEventListener('click', newChat);
els.toggleSidebar.addEventListener('click', toggleSidebar);
els.collapseSidebar.addEventListener('click', toggleSidebar);

// ---------- settings ----------

const fmtInt = (n) => n.toLocaleString('en-US');

function renderSettings() {
  const s = state.settings;
  els.setNumCtx.value = String(s.numCtx);
  els.setNumPredict.value = String(s.numPredict);
  els.setTemperature.value = s.temperature === null ? '' : String(s.temperature);

  const info = modelInfo(els.model.value);
  const max = info?.contextLength;
  let note = '';
  if (info && max) {
    note = `${info.name} supports up to ${fmtInt(max)} tokens.`;
    if (s.numCtx > max) note += ` Your setting is capped at ${fmtInt(max)} for this model.`;
  }
  els.ctxNote.textContent = note;
  els.ctxNote.hidden = !note;
}

function saveSettings(next) {
  state.settings = normalizeSettings(next);
  store.set('settings', state.settings);
  renderSettings();
  updateComposer();
}

function openSettings() {
  closeMenu();
  renderSettings();
  els.settings.showModal();
  els.setNumCtx.focus();
}

els.settingsBtn.addEventListener('click', openSettings);
els.settingsClose.addEventListener('click', () => els.settings.close());
els.settings.addEventListener('click', (e) => {
  if (e.target === els.settings) els.settings.close();
});
els.settings.addEventListener('close', () => els.input.focus());
els.settingsReset.addEventListener('click', () => saveSettings(DEFAULT_SETTINGS));
els.setNumCtx.addEventListener('change', () => saveSettings({ ...state.settings, numCtx: Number(els.setNumCtx.value) }));
els.setNumPredict.addEventListener('change', () => saveSettings({ ...state.settings, numPredict: Number(els.setNumPredict.value) }));
els.setTemperature.addEventListener('change', () => {
  const v = els.setTemperature.value;
  saveSettings({ ...state.settings, temperature: v === '' ? null : Number(v) });
});
// On phones the sidebar slides over the page; tapping outside it closes it.
els.main.addEventListener('click', (e) => {
  if (els.app.classList.contains('sidebar-open') && !e.target.closest('#toggle-sidebar')) {
    els.app.classList.remove('sidebar-open');
  }
});
els.messages.addEventListener('scroll', () => {
  updateJump();
  closeMenu();
});
els.jump.addEventListener('click', () => els.messages.scrollTo({ top: els.messages.scrollHeight, behavior: 'smooth' }));

document.addEventListener('keydown', (e) => {
  if (els.picker.open || els.settings.open) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  if (mod && !e.shiftKey && e.key === ',') {
    e.preventDefault();
    openSettings();
    return;
  }
  if (mod && !e.shiftKey && key === 'k') {
    e.preventDefault();
    newChat();
    return;
  }
  if (mod && e.shiftKey && key === 's') {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (e.key === 'Escape') {
    if (!els.menu.hidden) {
      const anchor = menuAnchor;
      closeMenu();
      anchor?.focus();
    } else if (state.gens.has(state.current?.id)) {
      stopGeneration();
    }
    return;
  }
  // Start typing anywhere to write a message.
  const t = e.target;
  const typing = t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t.isContentEditable;
  if (!typing && e.key.length === 1 && !mod && !e.altKey && els.menu.hidden) els.input.focus();
});

let lastModelCheck = 0;
window.addEventListener('focus', () => {
  if (Date.now() - lastModelCheck < 5000 || document.activeElement === els.model) return;
  lastModelCheck = Date.now();
  loadModels();
});

// ---------- start ----------

newChat();
await Promise.all([
  loadModels(),
  loadList(),
  api('/api/prompts').then((p) => { state.prompts = p; }).catch(() => {}),
]);
lastModelCheck = Date.now();
