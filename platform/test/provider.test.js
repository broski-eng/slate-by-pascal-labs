import test from 'node:test';
import assert from 'node:assert/strict';
import {infer, providerStatus} from '../src/slate-provider.js';

test('provider states distinguish explicit demo output from unavailable native Slate', async () => {
  const saved = {
    provider: process.env.SLATE_PROVIDER,
    checkpoint: process.env.SLATE_CHECKPOINT,
    tokenizer: process.env.SLATE_TOKENIZER,
  };
  try {
    process.env.SLATE_PROVIDER = 'demo';
    const demoStatus = await providerStatus();
    assert.deepEqual(demoStatus, {mode: 'demo', ready: true, source: 'development_demo', reason: 'Explicit development demo mode; no Slate checkpoint is used.'});
    const demoResult = await infer({messages: [{role: 'user', content: 'hello'}], maxTokens: 4, temperature: 0.7});
    assert.equal(demoResult.source, 'development_demo');
    assert.equal(demoResult.tokenCountMode, 'estimated');
    assert.match(demoResult.text, /development demo mode/i);

    process.env.SLATE_PROVIDER = 'native';
    delete process.env.SLATE_CHECKPOINT;
    delete process.env.SLATE_TOKENIZER;
    const nativeStatus = await providerStatus();
    assert.equal(nativeStatus.ready, false);
    assert.equal(nativeStatus.source, 'unavailable');
    await assert.rejects(
      infer({messages: [{role: 'user', content: 'hello'}], maxTokens: 4, temperature: 0.7}),
      error => error.code === 'slate_unavailable' && error.status === 503,
    );
  } finally {
    if (saved.provider === undefined) delete process.env.SLATE_PROVIDER; else process.env.SLATE_PROVIDER = saved.provider;
    if (saved.checkpoint === undefined) delete process.env.SLATE_CHECKPOINT; else process.env.SLATE_CHECKPOINT = saved.checkpoint;
    if (saved.tokenizer === undefined) delete process.env.SLATE_TOKENIZER; else process.env.SLATE_TOKENIZER = saved.tokenizer;
  }
});
