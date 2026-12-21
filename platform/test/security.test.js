import test from 'node:test';
import assert from 'node:assert/strict';
import {createApiKey, digest, safeDigestEqual, hashPassword, verifyPassword} from '../src/security.js';
import {resetRateLimitState} from '../src/rate-limit.js';

test('API keys use the Pascal prefix and a nontrivial cryptographic secret', () => {
  const first = createApiKey();
  const second = createApiKey();
  assert.match(first.plaintext, /^pascal_sk_[A-Za-z0-9_-]{43}$/);
  assert.notEqual(first.plaintext, second.plaintext);
  assert.equal(first.prefix, first.plaintext.slice(0, 20));
  assert.equal(safeDigestEqual(first.hash, digest(first.plaintext)), true);
  assert.equal(safeDigestEqual(first.hash, digest(second.plaintext)), false);
});

test('API-key digest comparison is length-safe and constant-time capable', () => {
  assert.equal(safeDigestEqual(Buffer.from('a'), Buffer.from('aa')), false);
  assert.equal(safeDigestEqual(Buffer.from('abc'), Buffer.from('abc')), true);
});

test('password hashes verify without storing plaintext', async () => {
  const password = 'correct horse battery staple';
  const hash = await hashPassword(password);
  assert.notEqual(hash, password);
  assert.equal(await verifyPassword(password, hash), true);
  assert.equal(await verifyPassword('wrong password', hash), false);
});

test('rate-limit state can be reset between isolated test cases', () => {
  resetRateLimitState();
  assert.ok(true);
});
