import {access} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';

const projectRoot = path.resolve(process.env.SLATE_ROOT || '/home/ubuntu/mycoder');
const workerPath = process.env.SLATE_WORKER || path.join(process.cwd(), 'slate_worker.py');

export class ProviderError extends Error {
  constructor(code, message, status = 503) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

async function exists(file) {
  try { await access(file); return true; } catch { return false; }
}

export async function providerStatus() {
  const mode = process.env.SLATE_PROVIDER || 'native';
  if (mode === 'demo') return {mode: 'demo', ready: true, source: 'development_demo', reason: 'Explicit development demo mode; no Slate checkpoint is used.'};
  if (mode !== 'native') return {mode, ready: false, source: 'unavailable', reason: `Unsupported SLATE_PROVIDER=${mode}.`};
  const checkpoint = process.env.SLATE_CHECKPOINT;
  const tokenizer = process.env.SLATE_TOKENIZER;
  if (!checkpoint || !tokenizer) return {mode: 'native', ready: false, source: 'unavailable', reason: 'SLATE_CHECKPOINT and SLATE_TOKENIZER are required.'};
  const [checkpointExists, tokenizerExists, workerExists] = await Promise.all([exists(checkpoint), exists(tokenizer), exists(workerPath)]);
  if (!checkpointExists || !tokenizerExists || !workerExists) return {mode: 'native', ready: false, source: 'unavailable', reason: `Missing ${!checkpointExists ? 'checkpoint ' : ''}${!tokenizerExists ? 'tokenizer ' : ''}${!workerExists ? 'worker' : ''}`.trim()};
  return {mode: 'native', ready: true, source: 'slate_native', reason: 'Native Slate checkpoint bridge is configured.'};
}

export async function infer({messages, maxTokens, temperature, topK = 40}) {
  const status = await providerStatus();
  if (!status.ready) throw new ProviderError('slate_unavailable', status.reason, 503);
  if (status.mode === 'demo') {
    return {
      text: 'Development demo mode is enabled. No Slate checkpoint was used for this response.',
      inputTokens: estimateMessages(messages), outputTokens: 14, tokenCountMode: 'estimated', source: 'development_demo',
    };
  }
  const payload = JSON.stringify({
    messages, max_new: maxTokens, temperature, top_k: topK,
    checkpoint: process.env.SLATE_CHECKPOINT, tokenizer: process.env.SLATE_TOKENIZER,
    config_path: process.env.SLATE_CONFIG || path.join(path.dirname(process.env.SLATE_CHECKPOINT || ''), 'config.json'),
    slate_root: projectRoot,
  });
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.PYTHON_BIN || 'python3', [workerPath], {
      cwd: projectRoot,
      env: {...process.env, PYTHONUNBUFFERED: '1'},
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    let error = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new ProviderError('slate_timeout', 'Slate inference timed out.', 504));
    }, Number(process.env.SLATE_TIMEOUT_MS || 120000));
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { error += chunk.toString().slice(-2000); });
    child.on('error', err => { clearTimeout(timer); reject(new ProviderError('slate_process_error', `Slate process could not start: ${err.message}`, 503)); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) return reject(new ProviderError('slate_inference_failed', `Slate inference failed${error ? `: ${error.trim()}` : '.'}`, 502));
      try {
        const result = JSON.parse(output);
        if (!result.ok) return reject(new ProviderError(result.code || 'slate_inference_failed', result.error || 'Slate inference failed.', 502));
        resolve({text: result.completion, inputTokens: result.input_tokens, outputTokens: result.output_tokens, tokenCountMode: 'exact', source: 'slate_native'});
      } catch {
        reject(new ProviderError('slate_invalid_worker_response', 'Slate provider returned an invalid response.', 502));
      }
    });
    child.stdin.end(payload);
  });
}

function estimateMessages(messages) {
  return Math.max(1, Math.ceil(messages.map(m => m.content).join(' ').length / 4));
}
