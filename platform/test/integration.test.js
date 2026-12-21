import test, {before, after} from 'node:test';
import assert from 'node:assert/strict';
import mysql from 'mysql2/promise';

const baseUrl = process.env.MANUS_WEBDEV_TEST_BASE_URL || 'http://127.0.0.1:3000';
const isolated = process.env.MANUS_WEBDEV_TEST_ACTIVE === '1';
const runId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const accountA = {email: `alpha-${runId}@example.test`, password: 'correct horse battery staple', display_name: 'Alpha Developer'};
const accountB = {email: `beta-${runId}@example.test`, password: 'another secure password', display_name: 'Beta Developer'};
let db;
let sessionA;
let sessionB;
let keyA;
let keyB;

function cookieFrom(response) {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie, 'expected a session cookie');
  return setCookie.split(';', 1)[0];
}

async function request(path, init = {}) {
  const headers = new Headers(init.headers || {});
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(`${baseUrl}${path}`, {...init, headers});
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return {response, body};
}

before(async () => {
  if (!isolated) return;
  assert.equal(process.env.SLATE_PROVIDER || 'native', 'native');
  db = await mysql.createConnection(process.env.DATABASE_URL);
});

after(async () => {
  if (db) await db.end();
});

test('registration, login, session authorization, and account ownership work', {skip: !isolated}, async () => {
  let result = await request('/api/auth/me');
  assert.equal(result.response.status, 401);
  assert.equal(result.body.error.code, 'authentication_required');

  result = await request('/api/auth/register', {method: 'POST', body: JSON.stringify(accountA)});
  assert.equal(result.response.status, 201);
  sessionA = cookieFrom(result.response);
  assert.equal(result.body.account.email, accountA.email);

  result = await request('/api/auth/register', {method: 'POST', body: JSON.stringify(accountA)});
  assert.equal(result.response.status, 409);
  assert.equal(result.body.error.code, 'email_exists');

  result = await request('/api/auth/register', {method: 'POST', body: JSON.stringify(accountB)});
  assert.equal(result.response.status, 201);
  sessionB = cookieFrom(result.response);

  result = await request('/api/auth/login', {method: 'POST', body: JSON.stringify({email: accountB.email, password: 'wrong password'})});
  assert.equal(result.response.status, 401);
  assert.equal(result.body.error.code, 'invalid_credentials');

  result = await request('/api/auth/login', {method: 'POST', body: JSON.stringify({email: accountB.email, password: accountB.password})});
  assert.equal(result.response.status, 200);
  sessionB = cookieFrom(result.response);

  result = await request('/api/auth/me', {headers: {cookie: sessionA}});
  assert.equal(result.response.status, 200);
  assert.equal(result.body.account.email, accountA.email);

  result = await request('/api/keys', {method: 'POST', headers: {cookie: sessionA}, body: JSON.stringify({name: 'alpha-key'})});
  assert.equal(result.response.status, 201);
  keyA = result.body.key;
  assert.match(keyA.secret, /^pascal_sk_[A-Za-z0-9_-]{43}$/);

  result = await request('/api/keys', {method: 'POST', headers: {cookie: sessionB}, body: JSON.stringify({name: 'beta-key'})});
  assert.equal(result.response.status, 201);
  keyB = result.body.key;

  result = await request('/api/keys', {headers: {cookie: sessionA}});
  assert.equal(result.response.status, 200);
  assert.equal(result.body.keys.length, 1);
  assert.equal(result.body.keys[0].id, keyA.id);
  assert.equal(JSON.stringify(result.body).includes(keyA.secret), false);

  result = await request('/api/keys', {headers: {authorization: `Bearer ${keyA.secret}`}});
  assert.equal(result.response.status, 401);
  assert.equal(result.body.error.code, 'authentication_required');

  result = await request(`/api/keys/${keyA.id}/revoke`, {method: 'POST', headers: {cookie: sessionB}});
  assert.equal(result.response.status, 404);
  assert.equal(result.body.error.code, 'key_not_found');
});

test('API key authentication, model availability, and failed inference are truthful', {skip: !isolated}, async () => {
  let result = await request('/v1/models', {headers: {authorization: `Bearer ${keyA.secret}`}});
  assert.equal(result.response.status, 200);
  assert.equal(result.body.data[0].status, 'unavailable');
  assert.equal(result.body.data[0].source, 'unavailable');

  result = await request('/v1/models', {headers: {authorization: 'Bearer pascal_sk_invalid'}});
  assert.equal(result.response.status, 401);
  assert.equal(result.body.error.code, 'invalid_api_key');

  result = await request('/v1/models', {headers: {authorization: `Bearer ${keyB.secret}`}});
  assert.equal(result.response.status, 200);

  result = await request('/v1/chat/completions', {
    method: 'POST',
    headers: {authorization: `Bearer ${keyA.secret}`},
    body: JSON.stringify({model: 'slate', messages: [{role: 'user', content: 'Hello Slate'}], max_tokens: 8}),
  });
  assert.equal(result.response.status, 503);
  assert.equal(result.body.error.code, 'slate_unavailable');
  assert.equal(JSON.stringify(result.body).includes('Development demo'), false);

  result = await request('/api/usage', {headers: {cookie: sessionA}});
  assert.equal(result.response.status, 200);
  assert.equal(Number(result.body.summary.requests), 1);
  assert.equal(Number(result.body.summary.errors), 1);
  assert.equal(Number(result.body.summary.total_tokens), 0);

  const [events] = await db.query('SELECT request_status, error_code, input_tokens, output_tokens FROM usage_events WHERE api_key_id=? ORDER BY id DESC LIMIT 5', [keyA.id]);
  assert.equal(events.length, 1);
  assert.equal(events[0].request_status, 'error');
  assert.equal(events[0].error_code, 'slate_unavailable');
  assert.equal(events[0].input_tokens, 0);
  assert.equal(events[0].output_tokens, 0);
});

test('key limits return standard headers and revoked keys stop working', {skip: !isolated}, async () => {
  await db.query('UPDATE api_keys SET requests_per_minute=1 WHERE id=?', [keyB.id]);

  let result = await request('/v1/chat/completions', {
    method: 'POST',
    headers: {authorization: `Bearer ${keyB.secret}`},
    body: JSON.stringify({messages: [{role: 'user', content: 'first'}], max_tokens: 2}),
  });
  assert.equal(result.response.status, 503);
  assert.equal(result.response.headers.get('ratelimit-limit'), '1');

  result = await request('/v1/chat/completions', {
    method: 'POST',
    headers: {authorization: `Bearer ${keyB.secret}`},
    body: JSON.stringify({messages: [{role: 'user', content: 'second'}], max_tokens: 2}),
  });
  assert.equal(result.response.status, 429);
  assert.equal(result.body.error.code, 'rate_limit_exceeded');
  assert.equal(result.response.headers.get('retry-after'), '60');

  result = await request(`/api/keys/${keyA.id}/revoke`, {method: 'POST', headers: {cookie: sessionA}});
  assert.equal(result.response.status, 200);
  assert.equal(result.body.revoked, true);

  result = await request('/v1/models', {headers: {authorization: `Bearer ${keyA.secret}`}});
  assert.equal(result.response.status, 401);
  assert.equal(result.body.error.code, 'invalid_api_key');

  const [stored] = await db.query('SELECT key_hash, revoked_at FROM api_keys WHERE id=?', [keyA.id]);
  assert.equal(stored.length, 1);
  assert.equal(Buffer.isBuffer(stored[0].key_hash), true);
  assert.equal(stored[0].key_hash.toString('utf8').includes(keyA.secret), false);
  assert.ok(stored[0].revoked_at);

  result = await request('/v1/usage', {headers: {authorization: `Bearer ${keyB.secret}`}});
  assert.equal(result.response.status, 200);
  assert.equal(Number(result.body.data.requests), 1);
});
