import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocalHost, isLocalOrigin, pickOptions, resolveOllamaUrl } from '../lib/server.js';

test('only local Host headers are accepted', () => {
  for (const host of ['localhost', 'localhost:3737', '127.0.0.1:3737', '[::1]:3737']) assert.ok(isLocalHost(host), host);
  for (const host of ['', undefined, 'evil.example', 'evil.example:3737', 'localhost.evil.example', '127.0.0.1.nip.io']) {
    assert.ok(!isLocalHost(host), String(host));
  }
});

test('only local origins may write', () => {
  assert.ok(isLocalOrigin('http://localhost:3737'));
  assert.ok(isLocalOrigin('http://127.0.0.1:3737'));
  for (const origin of ['null', 'https://evil.example', 'file://', 'chrome-extension://abc', 'not a url']) {
    assert.ok(!isLocalOrigin(origin), origin);
  }
});

test('pickOptions only passes known options within range', () => {
  assert.equal(pickOptions(undefined), undefined);
  assert.equal(pickOptions({}), undefined);
  assert.deepEqual(pickOptions({ num_ctx: 16384, num_predict: 8192, temperature: 0.7 }), {
    num_ctx: 16384,
    num_predict: 8192,
    temperature: 0.7,
  });
  assert.deepEqual(pickOptions({ num_predict: -1 }), { num_predict: -1 });
  assert.equal(pickOptions({ num_ctx: 100, num_predict: 0, temperature: 3, seed: 1, num_gpu: 99 }), undefined);
  assert.equal(pickOptions({ num_ctx: '16384' }), undefined);
});

test('resolveOllamaUrl accepts the same OLLAMA_HOST forms as Ollama', () => {
  assert.equal(resolveOllamaUrl(undefined), 'http://127.0.0.1:11434');
  assert.equal(resolveOllamaUrl(''), 'http://127.0.0.1:11434');
  assert.equal(resolveOllamaUrl('0.0.0.0'), 'http://127.0.0.1:11434');
  assert.equal(resolveOllamaUrl('0.0.0.0:11500'), 'http://127.0.0.1:11500');
  assert.equal(resolveOllamaUrl('localhost:11434'), 'http://localhost:11434');
  assert.equal(resolveOllamaUrl('192.168.1.20'), 'http://192.168.1.20:11434');
  assert.equal(resolveOllamaUrl('http://127.0.0.1:11434/'), 'http://127.0.0.1:11434');
  assert.equal(resolveOllamaUrl('https://ollama.example'), 'https://ollama.example');
  assert.equal(resolveOllamaUrl('ftp://nope'), 'http://127.0.0.1:11434');
});
