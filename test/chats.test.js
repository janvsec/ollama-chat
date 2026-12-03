import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createChatStore, normalizeChat } from '../lib/chats.js';

const ID_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const ID_B = 'bbbbbbbb-0000-4000-8000-000000000002';
const ID_C = 'cccccccc-0000-4000-8000-000000000003';

async function tempStore(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ollama-chat-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: createChatStore(dir) };
}

const chat = (title, messages = [], extra = {}) => ({ title, model: 'llama3.2', messages, ...extra });

test('save then get returns the normalized chat', async (t) => {
  const { store } = await tempStore(t);
  const saved = await store.save(ID_A, chat('Hello', [{ role: 'user', content: 'hi', junk: 1 }]));
  const loaded = await store.get(ID_A);
  assert.deepEqual(loaded, saved);
  assert.equal(loaded.id, ID_A);
  assert.deepEqual(loaded.messages, [{ role: 'user', content: 'hi' }]);
  assert.equal(loaded.pinned, false);
});

test('save leaves no temp files behind', async (t) => {
  const { dir, store } = await tempStore(t);
  await store.save(ID_A, chat('One'));
  await store.save(ID_A, chat('Two'));
  assert.deepEqual(await readdir(dir), [`${ID_A}.json`]);
});

test('list is sorted newest first and includes pinned', async (t) => {
  const { store } = await tempStore(t);
  await store.save(ID_A, chat('Old', [], { touch: false, updatedAt: '2026-01-01T00:00:00.000Z', pinned: true }));
  await store.save(ID_B, chat('New', [], { touch: false, updatedAt: '2026-06-01T00:00:00.000Z' }));
  const list = await store.list();
  assert.deepEqual(list.map((c) => c.title), ['New', 'Old']);
  assert.equal(list[1].pinned, true);
});

test('list filters by title and message text', async (t) => {
  const { store } = await tempStore(t);
  await store.save(ID_A, chat('Recipes', [{ role: 'user', content: 'pasta with garlic' }]));
  await store.save(ID_B, chat('Code', [{ role: 'user', content: 'a bash loop' }]));
  assert.deepEqual((await store.list('GARLIC')).map((c) => c.id), [ID_A]);
  assert.deepEqual((await store.list('code')).map((c) => c.id), [ID_B]);
  assert.equal((await store.list('nothing like this')).length, 0);
});

test('list skips broken files', async (t) => {
  const { dir, store } = await tempStore(t);
  await store.save(ID_A, chat('Fine'));
  await writeFile(path.join(dir, `${ID_B}.json`), '{ not json');
  assert.deepEqual((await store.list()).map((c) => c.id), [ID_A]);
});

test('remove deletes the chat and a missing chat is a 404', async (t) => {
  const { store } = await tempStore(t);
  await store.save(ID_A, chat('Bye'));
  await store.remove(ID_A);
  await store.remove(ID_A); // removing twice is fine
  await assert.rejects(store.get(ID_A), { status: 404 });
});

test('ids that could escape the folder are rejected', async (t) => {
  const { store } = await tempStore(t);
  for (const id of ['../secrets', '..\\..\\x', 'short', 'a/b/c/d/e/f']) {
    await assert.rejects(store.get(id), { status: 400 });
    await assert.rejects(store.save(id, chat('x')), { status: 400 });
  }
});

test('prompts are unique, newest first and searchable', async (t) => {
  const { store } = await tempStore(t);
  await store.save(ID_A, chat('First', [
    { role: 'user', content: 'explain tcp', createdAt: '2026-01-01T10:00:00.000Z' },
    { role: 'assistant', content: 'TCP is…' },
    { role: 'user', content: 'and udp?', createdAt: '2026-01-01T10:01:00.000Z' },
  ]));
  await store.save(ID_B, chat('Second', [{ role: 'user', content: 'explain tcp', createdAt: '2026-02-01T10:00:00.000Z' }]));
  await store.save(ID_C, chat('Empty', [{ role: 'user', content: '   ' }]));
  const prompts = await store.prompts();
  assert.deepEqual(prompts.map((p) => p.text), ['explain tcp', 'and udp?']);
  assert.equal(prompts[0].chatTitle, 'Second');
  assert.deepEqual((await store.prompts('UDP')).map((p) => p.text), ['and udp?']);
});

test('normalizeChat keeps valid context and drops the rest', () => {
  const clean = normalizeChat(ID_A, {
    title: '  ',
    messages: [
      {
        role: 'user',
        content: 'summarise',
        context: [
          { kind: 'file', label: 'File notes.md', text: 'notes', extra: true },
          { kind: 'evil', label: 'x', text: 'y' },
        ],
      },
      { role: 'system', content: 'becomes user' },
      { role: 'assistant', content: 'ok', stats: { tps: 12.5, tokens: 3, bad: 'x' }, stopped: true },
      null,
    ],
  });
  assert.equal(clean.title, 'New chat');
  assert.deepEqual(clean.messages[0].context, [{ kind: 'file', label: 'File notes.md', text: 'notes' }]);
  assert.equal(clean.messages[1].role, 'user');
  assert.deepEqual(clean.messages[2].stats, { tokens: 3, tps: 12.5 });
  assert.equal(clean.messages[2].stopped, true);
  assert.equal(clean.messages.length, 3);
});

test('normalizeChat rejects input without messages', () => {
  assert.throws(() => normalizeChat(ID_A, { title: 'x' }), { status: 400 });
  assert.throws(() => normalizeChat(ID_A, null), { status: 400 });
});

test('updatedAt is kept only when touch is false', () => {
  const at = '2026-03-03T03:03:03.000Z';
  assert.equal(normalizeChat(ID_A, { messages: [], touch: false, updatedAt: at }).updatedAt, at);
  assert.notEqual(normalizeChat(ID_A, { messages: [], updatedAt: at }).updatedAt, at);
});
