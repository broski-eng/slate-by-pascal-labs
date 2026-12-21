import test from 'node:test';
import assert from 'node:assert/strict';

const isolated = process.env.MANUS_WEBDEV_TEST_ACTIVE === '1';
const baseUrl = process.env.MANUS_WEBDEV_TEST_BASE_URL || 'http://127.0.0.1:3000';
const runId = `${Date.now()}-${Math.random().toString(16).slice(2)}`;

async function request(path, init = {}) {
  const headers = new Headers(init.headers || {});
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(`${baseUrl}${path}`, {...init, headers});
  const text = await response.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return {response, body};
}

function cookieFrom(response) {
  const setCookie = response.headers.get('set-cookie');
  assert.ok(setCookie);
  return setCookie.split(';', 1)[0];
}

test('streaming returns buffered SSE chunks and labels development demo output', {skip: !isolated}, async () => {
  assert.equal(process.env.SLATE_PROVIDER, 'demo');
  let result = await request('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({email: `stream-${runId}@example.test`, password: 'streaming test password', display_name: 'Stream Tester'}),
  });
  assert.equal(result.response.status, 201);
  const cookie = cookieFrom(result.response);

  result = await request('/api/keys', {method: 'POST', headers: {cookie}, body: JSON.stringify({name: 'stream-key'})});
  assert.equal(result.response.status, 201);
  const secret = result.body.key.secret;

  result = await request('/v1/chat/completions', {
    method: 'POST',
    headers: {authorization: `Bearer ${secret}`},
    body: JSON.stringify({model: 'slate', stream: true, messages: [{role: 'user', content: 'stream a test'}], max_tokens: 8}),
  });
  assert.equal(result.response.status, 200);
  assert.match(result.response.headers.get('content-type'), /^text\/event-stream/);
  assert.equal(result.response.headers.get('x-pascal-stream-mode'), 'buffered');
  assert.match(result.body, /development_demo/);
  assert.match(result.body, /\[DONE\]/);
});
