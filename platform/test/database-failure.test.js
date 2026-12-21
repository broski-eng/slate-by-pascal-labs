import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';

const enabled = process.env.RUN_DB_FAILURE_TEST === '1';

test('database-backed auth routes return a truthful service error when storage is unavailable', {skip: !enabled}, async () => {
  const savedDatabaseUrl = process.env.DATABASE_URL;
  const savedNodeEnv = process.env.NODE_ENV;
  delete process.env.DATABASE_URL;
  process.env.NODE_ENV = 'test';
  let server;
  try {
    const {app} = await import(`../server.js?db-failure=${Date.now()}`);
    server = createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const {port} = server.address();

    let response = await fetch(`http://127.0.0.1:${port}/api/auth/me`);
    let body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error.code, 'database_unavailable');

    response = await fetch(`http://127.0.0.1:${port}/api/auth/register`, {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify({email: 'db-failure@example.test', password: 'long enough test password', display_name: 'DB Failure'}),
    });
    body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.error.code, 'database_unavailable');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (savedDatabaseUrl === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = savedDatabaseUrl;
    if (savedNodeEnv === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = savedNodeEnv;
  }
});
