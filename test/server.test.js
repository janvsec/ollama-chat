import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocalHost, isLocalOrigin } from '../lib/server.js';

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
