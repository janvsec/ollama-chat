import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_NUM_CTX,
  DEFAULT_SETTINGS,
  buildMessages,
  contextLimit,
  normalizeSettings,
  requestOptions,
  chatToMarkdown,
  chatToText,
  formatTokens,
  groupLabel,
  pickNumCtx,
  safeFilename,
  splitThink,
  withContext,
} from '../public/core.js';

test('splitThink separates inline reasoning', () => {
  assert.deepEqual(splitThink('hello'), { thinking: '', content: 'hello', open: false });
  assert.deepEqual(splitThink('<think>abc'), { thinking: 'abc', content: '', open: true });
  assert.deepEqual(splitThink('<think>abc</think>\n\nAnswer'), { thinking: 'abc', content: 'Answer', open: false });
  assert.equal(splitThink('x <think>no</think>').content, 'x <think>no</think>');
});

test('withContext puts attached context before the question', () => {
  assert.equal(withContext({ content: 'q' }), 'q');
  const text = withContext({
    content: 'What changed?',
    context: [
      { kind: 'file', label: 'File a.txt', text: 'alpha\n' },
      { kind: 'chat', label: 'Chat "Old"', text: 'User: hi' },
    ],
  });
  assert.match(text, /^Context attached by the user:/);
  assert.ok(text.indexOf('--- File a.txt ---\nalpha') < text.indexOf('--- Chat "Old" ---'));
  assert.ok(text.endsWith('--- end of context ---\n\nWhat changed?'));
});

test('buildMessages adds the system prompt, expands context and skips empty replies', () => {
  const chat = {
    system: ' Be brief. ',
    messages: [
      { role: 'user', content: 'hi', context: [{ kind: 'file', label: 'File x', text: 'data' }] },
      { role: 'assistant', content: '', error: 'boom' },
      { role: 'user', content: 'again' },
      { role: 'assistant', content: '' },
    ],
  };
  const out = buildMessages(chat, 3);
  assert.equal(out.length, 3);
  assert.deepEqual(out[0], { role: 'system', content: 'Be brief.' });
  assert.match(out[1].content, /File x/);
  assert.deepEqual(out[2], { role: 'user', content: 'again' });
});

test('pickNumCtx keeps the default for short chats and grows for long ones', () => {
  assert.equal(pickNumCtx([{ content: 'short' }]).numCtx, 0);
  const long = [{ content: 'x'.repeat(40_000) }];
  const r = pickNumCtx(long, 131072);
  assert.ok(r.numCtx > DEFAULT_NUM_CTX && r.numCtx % 4096 === 0);
  assert.ok(r.numCtx >= r.needed);
  const capped = pickNumCtx([{ content: 'x'.repeat(400_000) }], 8192);
  assert.equal(capped.numCtx, 8192);
  assert.ok(capped.needed > capped.limit);
});

test('chatToText and chatToMarkdown export the conversation', () => {
  const chat = {
    title: 'Plan',
    model: 'qwen3:8b',
    createdAt: '2026-05-01T00:00:00.000Z',
    messages: [
      { role: 'user', content: 'list 2 things', context: [{ kind: 'file', label: 'File todo.md', text: '...' }] },
      { role: 'assistant', content: '1. a\n2. b', model: 'qwen3:8b' },
      { role: 'assistant', content: '', error: 'failed' },
    ],
  };
  assert.equal(chatToText(chat), 'User: list 2 things\n\nAssistant: 1. a\n2. b');
  const md = chatToMarkdown(chat);
  assert.match(md, /^# Plan\n/);
  assert.match(md, /## You\n\n> Attached: File todo\.md/);
  assert.match(md, /## Assistant \(qwen3:8b\)\n\n1\. a/);
  assert.match(md, /> Error: failed\n$/);
});

test('formatTokens, safeFilename and groupLabel', () => {
  assert.equal(formatTokens(950), '950');
  assert.equal(formatTokens(1234), '1.2k');
  assert.equal(formatTokens(45_000), '45k');
  assert.equal(safeFilename('a/b:c*?'), 'a b c');
  assert.equal(safeFilename('   '), 'chat');
  const now = new Date('2026-06-15T12:00:00');
  assert.equal(groupLabel('2026-06-15T01:00:00', now), 'Today');
  assert.equal(groupLabel('2026-06-14T23:00:00', now), 'Yesterday');
  assert.equal(groupLabel('2026-06-10T10:00:00', now), 'Previous 7 days');
  assert.equal(groupLabel('2026-05-20T10:00:00', now), 'Previous 30 days');
  assert.equal(groupLabel('2025-01-05T10:00:00', now), 'January 2025');
  assert.equal(groupLabel('nonsense', now), 'Older');
});

test('normalizeSettings keeps valid values and drops the rest', () => {
  assert.deepEqual(normalizeSettings(), DEFAULT_SETTINGS);
  assert.deepEqual(normalizeSettings({ numCtx: 16384, numPredict: 8192, temperature: 0.7 }), {
    numCtx: 16384,
    numPredict: 8192,
    temperature: 0.7,
  });
  assert.deepEqual(normalizeSettings({ numCtx: '16384', numPredict: -5, temperature: 9 }), DEFAULT_SETTINGS);
  assert.equal(normalizeSettings({ temperature: 0 }).temperature, 0);
});

test('requestOptions sends only what the user set, plus auto context when needed', () => {
  const short = [{ content: 'hi' }];
  assert.deepEqual(requestOptions(DEFAULT_SETTINGS, short, 131072).options, {});

  const set = { numCtx: 16384, numPredict: 8192, temperature: 0.2 };
  assert.deepEqual(requestOptions(set, short, 131072).options, { num_ctx: 16384, num_predict: 8192, temperature: 0.2 });

  // a fixed window larger than the model supports is capped
  const capped = requestOptions({ numCtx: 65536 }, short, 8192);
  assert.equal(capped.options.num_ctx, 8192);
  assert.equal(capped.limit, 8192);
  assert.equal(capped.fixed, true);

  // auto still grows for long chats
  const long = [{ content: 'x'.repeat(40_000) }];
  assert.ok(requestOptions(DEFAULT_SETTINGS, long, 131072).options.num_ctx > DEFAULT_NUM_CTX);
});

test('contextLimit follows the setting, the model and the auto cap', () => {
  assert.equal(contextLimit(DEFAULT_SETTINGS, 131072), 32768);
  assert.equal(contextLimit(DEFAULT_SETTINGS, 8192), 8192);
  assert.equal(contextLimit({ numCtx: 65536 }, 131072), 65536);
  assert.equal(contextLimit({ numCtx: 65536 }, 0), 65536);
});
