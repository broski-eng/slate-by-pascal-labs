import test from 'node:test';
import assert from 'node:assert/strict';
import {askManusAssistant, assistantModel} from '../src/manus-ai.js';

test('assistant uses the requested built-in Manus model and preserves credentials server-side', async () => {
  const savedUrl = process.env.BUILT_IN_FORGE_API_URL;
  const savedKey = process.env.BUILT_IN_FORGE_API_KEY;
  const savedFetch = globalThis.fetch;
  let observed;
  process.env.BUILT_IN_FORGE_API_URL = 'https://manus.test';
  process.env.BUILT_IN_FORGE_API_KEY = 'server-only-test-key';
  globalThis.fetch = async (url, options) => {
    observed = {url, options};
    return new Response(JSON.stringify({id: 'upstream_test', choices: [{message: {content: 'Use the API keys page.'}}], usage: {total_tokens: 12}}), {status: 200, headers: {'content-type': 'application/json'}});
  };
  try {
    const result = await askManusAssistant([{role: 'user', content: 'How do I create a key?'}]);
    assert.equal(assistantModel(), 'gpt-6.3-astra');
    assert.equal(result.content, 'Use the API keys page.');
    assert.equal(result.source, 'manus_builtin');
    assert.equal(observed.url, 'https://manus.test/v1/chat/completions');
    assert.equal(observed.options.headers.Authorization, 'Bearer server-only-test-key');
    const body = JSON.parse(observed.options.body);
    assert.equal(body.model, 'gpt-6.3-astra');
    assert.equal(body.max_completion_tokens, 512);
    assert.equal(body.messages[0].role, 'system');
    assert.equal(body.messages[1].content, 'How do I create a key?');
  } finally {
    globalThis.fetch = savedFetch;
    if (savedUrl === undefined) delete process.env.BUILT_IN_FORGE_API_URL; else process.env.BUILT_IN_FORGE_API_URL = savedUrl;
    if (savedKey === undefined) delete process.env.BUILT_IN_FORGE_API_KEY; else process.env.BUILT_IN_FORGE_API_KEY = savedKey;
  }
});

test('assistant reports a structured unavailable error when Manus credentials are absent', async () => {
  const savedUrl = process.env.BUILT_IN_FORGE_API_URL;
  const savedKey = process.env.BUILT_IN_FORGE_API_KEY;
  delete process.env.BUILT_IN_FORGE_API_URL;
  delete process.env.BUILT_IN_FORGE_API_KEY;
  try {
    await assert.rejects(
      askManusAssistant([{role: 'user', content: 'hello'}]),
      error => error.code === 'manus_ai_unavailable' && error.status === 503,
    );
  } finally {
    if (savedUrl === undefined) delete process.env.BUILT_IN_FORGE_API_URL; else process.env.BUILT_IN_FORGE_API_URL = savedUrl;
    if (savedKey === undefined) delete process.env.BUILT_IN_FORGE_API_KEY; else process.env.BUILT_IN_FORGE_API_KEY = savedKey;
  }
});

test('assistant explains when the requested model requires project membership', async () => {
  const savedUrl = process.env.BUILT_IN_FORGE_API_URL;
  const savedKey = process.env.BUILT_IN_FORGE_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.BUILT_IN_FORGE_API_URL = 'https://manus.test';
  process.env.BUILT_IN_FORGE_API_KEY = 'server-only-test-key';
  globalThis.fetch = async () => new Response(JSON.stringify({code: 'model_membership_required'}), {status: 403});
  try {
    await assert.rejects(
      askManusAssistant([{role: 'user', content: 'hello'}]),
      error => error.code === 'model_membership_required' && error.status === 503 && /not enabled for this project/.test(error.message),
    );
  } finally {
    globalThis.fetch = savedFetch;
    if (savedUrl === undefined) delete process.env.BUILT_IN_FORGE_API_URL; else process.env.BUILT_IN_FORGE_API_URL = savedUrl;
    if (savedKey === undefined) delete process.env.BUILT_IN_FORGE_API_KEY; else process.env.BUILT_IN_FORGE_API_KEY = savedKey;
  }
});
