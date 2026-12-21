import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {z} from 'zod';
import {query} from './src/db.js';
import {bearerToken, clearSessionCookie, createApiKey, digest, hashPassword, id, normalizeEmail, requestId, safeDigestEqual, safeLog, sessionToken, setSessionCookie, verifyPassword} from './src/security.js';
import {enforceLimits} from './src/rate-limit.js';
import {infer, ProviderError, providerStatus} from './src/slate-provider.js';
import {askManusAssistant, assistantModel} from './src/manus-ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 3000);
const MODEL_ID = process.env.SLATE_MODEL_ID || 'slate';
const MAX_BODY = process.env.MAX_BODY_BYTES || '256kb';

app.disable('x-powered-by');
app.use(helmet({contentSecurityPolicy: false, crossOriginEmbedderPolicy: false}));
app.use(cors({origin: process.env.APP_ORIGIN ? process.env.APP_ORIGIN.split(',').map(v => v.trim()) : true, credentials: true}));
app.use(express.json({limit: MAX_BODY}));
app.use((req, res, next) => { req.requestId = requestId(); res.setHeader('X-Request-ID', req.requestId); next(); });

const registrationSchema = z.object({email: z.string().email().max(320), password: z.string().min(12).max(200), display_name: z.string().trim().min(1).max(120)});
const loginSchema = z.object({email: z.string().email().max(320), password: z.string().min(1).max(200)});
const keySchema = z.object({name: z.string().trim().min(1).max(120)});
const chatSchema = z.object({
  model: z.string().trim().min(1).max(120).default(MODEL_ID),
  messages: z.array(z.object({role: z.enum(['system', 'user', 'assistant']), content: z.string().max(100000)})).min(1).max(100),
  temperature: z.number().min(0).max(2).optional().default(0.7),
  max_tokens: z.number().int().min(1).max(Number(process.env.MAX_OUTPUT_TOKENS || 2048)).optional().default(256),
  top_p: z.number().min(0).max(1).optional(),
  stream: z.boolean().optional().default(false),
});

function dbRequired(res) {
  if (!process.env.DATABASE_URL) {
    sendError(res, 503, 'database_unavailable', 'DATABASE_URL is not configured.');
    return false;
  }
  return true;
}

function sendError(res, status, code, message, details) {
  return res.status(status).json({error: {message, type: status >= 500 ? 'server_error' : 'invalid_request_error', code, ...(details ? {details} : {})}});
}

function nowSql() { return new Date(); }
function dayAgo(days) { return new Date(Date.now() - days * 86400000); }
function modelRecord(status) {
  return {id: MODEL_ID, object: 'model', owned_by: 'pascal-labs', status: status.ready ? status.mode === 'demo' ? 'development_demo' : 'ready' : 'unavailable', capabilities: {chat_completions: true, streaming: true, embeddings: false, tool_calling: false}, source: status.source, availability_reason: status.reason};
}

async function accountFromSession(req) {
  const raw = sessionToken(req);
  if (!raw) return null;
  const [rows] = await query(`SELECT a.id, a.email, a.display_name, a.role, a.requests_per_minute, a.requests_per_day, a.tokens_per_day, s.id AS session_id FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=? AND s.expires_at > UTC_TIMESTAMP(3)`, [digest(raw)]);
  return rows[0] ? {account: rows[0], sessionId: rows[0].session_id} : null;
}

async function accountFromApiKey(req) {
  const raw = bearerToken(req);
  if (!raw || !raw.startsWith('pascal_sk_')) return null;
  const prefix = raw.slice(0, 20);
  const [rows] = await query(`SELECT k.id, k.account_id, k.key_hash, k.requests_per_minute, k.requests_per_day, k.tokens_per_day, a.id AS account_id2, a.email, a.display_name, a.role, a.requests_per_minute AS account_rpm, a.requests_per_day AS account_rpd, a.tokens_per_day AS account_tpd FROM api_keys k JOIN accounts a ON a.id=k.account_id WHERE k.key_prefix=? AND k.revoked_at IS NULL`, [prefix]);
  for (const row of rows) {
    if (safeDigestEqual(row.key_hash, digest(raw))) {
      await query('UPDATE api_keys SET last_used_at=? WHERE id=?', [nowSql(), row.id]);
      return {account: {id: row.account_id2, email: row.email, display_name: row.display_name, role: row.role, requests_per_minute: row.account_rpm, requests_per_day: row.account_rpd, tokens_per_day: row.account_tpd}, apiKey: {id: row.id, requests_per_minute: row.requests_per_minute, requests_per_day: row.requests_per_day, tokens_per_day: row.tokens_per_day}};
    }
  }
  return null;
}

async function requireSession(req, res, next) {
  if (!dbRequired(res)) return;
  try {
    const identity = await accountFromSession(req);
    if (!identity) return sendError(res, 401, 'authentication_required', 'Sign in is required.');
    req.identity = identity;
    next();
  } catch (error) { safeLog('session_auth_error', {request_id: req.requestId, error: error.code || 'database_error'}); sendError(res, 503, 'database_unavailable', 'Authentication storage is temporarily unavailable.'); }
}

async function requireApiKey(req, res, next) {
  if (!dbRequired(res)) return;
  try {
    const identity = await accountFromApiKey(req);
    if (!identity) return sendError(res, 401, 'invalid_api_key', 'The API key is missing, invalid, or revoked.');
    req.identity = identity;
    next();
  } catch (error) { safeLog('api_key_auth_error', {request_id: req.requestId, error: error.code || 'database_error'}); sendError(res, 503, 'database_unavailable', 'API-key storage is temporarily unavailable.'); }
}

async function recordUsage({req, identity, model, result, status, latencyMs, errorCode = null}) {
  const inputTokens = Number(result?.inputTokens || 0);
  const outputTokens = Number(result?.outputTokens || 0);
  await query(`INSERT INTO usage_events (request_id, api_key_id, account_id, model_id, request_at, input_tokens, output_tokens, total_tokens, request_status, latency_ms, error_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [req.requestId, identity.apiKey?.id || null, identity.account.id, model, nowSql(), inputTokens, outputTokens, inputTokens + outputTokens, status, Math.max(0, Math.round(latencyMs)), errorCode]);
  return {prompt_tokens: inputTokens, completion_tokens: outputTokens, total_tokens: inputTokens + outputTokens, token_count_mode: result?.tokenCountMode || 'exact'};
}

app.get('/api/health', async (req, res) => {
  let database = 'unconfigured';
  if (process.env.DATABASE_URL) {
    try { await query('SELECT 1 AS ok'); database = 'ok'; } catch { database = 'error'; }
  }
  const provider = await providerStatus();
  res.status(database === 'error' ? 503 : 200).json({ok: database === 'ok' && provider.ready, service: 'pascal-labs-api', database, provider, request_id: req.requestId});
});

app.get('/api/auth/me', requireSession, (req, res) => res.json({account: {id: req.identity.account.id, email: req.identity.account.email, display_name: req.identity.account.display_name, role: req.identity.account.role}}));
app.post('/api/auth/register', async (req, res) => {
  if (!dbRequired(res)) return;
  const parsed = registrationSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, 'invalid_registration', 'Provide an email, a display name, and a password of at least 12 characters.');
  const email = normalizeEmail(parsed.data.email);
  try {
    const [existing] = await query('SELECT id FROM accounts WHERE email=? LIMIT 1', [email]);
    if (existing.length) return sendError(res, 409, 'email_exists', 'An account with that email already exists.');
    const accountId = id();
    await query('INSERT INTO accounts (id,email,display_name,password_hash,created_at) VALUES (?,?,?,?,?)', [accountId, email, parsed.data.display_name, await hashPassword(parsed.data.password), nowSql()]);
    const token = crypto.randomBytes(32).toString('base64url');
    await query('INSERT INTO sessions (id,account_id,token_hash,created_at,expires_at,user_agent,ip_address) VALUES (?,?,?,?,?,?,?)', [id(), accountId, digest(token), nowSql(), new Date(Date.now() + 14 * 86400000), req.get('user-agent')?.slice(0, 512) || null, req.ip?.slice(0, 64) || null]);
    setSessionCookie(res, token);
    res.status(201).json({account: {id: accountId, email, display_name: parsed.data.display_name, role: 'developer'}});
  } catch (error) { safeLog('registration_error', {request_id: req.requestId, code: error.code || 'database_error'}); sendError(res, error.code === 'ER_DUP_ENTRY' ? 409 : 503, error.code === 'ER_DUP_ENTRY' ? 'email_exists' : 'database_unavailable', error.code === 'ER_DUP_ENTRY' ? 'An account with that email already exists.' : 'Account creation is temporarily unavailable.'); }
});

app.post('/api/auth/login', async (req, res) => {
  if (!dbRequired(res)) return;
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, 'invalid_login', 'Email and password are required.');
  try {
    const [rows] = await query('SELECT * FROM accounts WHERE email=? LIMIT 1', [normalizeEmail(parsed.data.email)]);
    const account = rows[0];
    if (!account || !(await verifyPassword(parsed.data.password, account.password_hash))) return sendError(res, 401, 'invalid_credentials', 'Email or password is incorrect.');
    const token = crypto.randomBytes(32).toString('base64url');
    await query('INSERT INTO sessions (id,account_id,token_hash,created_at,expires_at,user_agent,ip_address) VALUES (?,?,?,?,?,?,?)', [id(), account.id, digest(token), nowSql(), new Date(Date.now() + 14 * 86400000), req.get('user-agent')?.slice(0, 512) || null, req.ip?.slice(0, 64) || null]);
    await query('UPDATE accounts SET last_login_at=? WHERE id=?', [nowSql(), account.id]);
    setSessionCookie(res, token);
    res.json({account: {id: account.id, email: account.email, display_name: account.display_name, role: account.role}});
  } catch (error) { safeLog('login_error', {request_id: req.requestId, code: error.code || 'database_error'}); sendError(res, 503, 'database_unavailable', 'Login is temporarily unavailable.'); }
});

app.post('/api/auth/logout', async (req, res) => {
  try { const raw = sessionToken(req); if (raw && process.env.DATABASE_URL) await query('DELETE FROM sessions WHERE token_hash=?', [digest(raw)]); } catch (error) { safeLog('logout_error', {request_id: req.requestId, code: error.code || 'database_error'}); }
  clearSessionCookie(res); res.status(204).end();
});

app.get('/api/keys', requireSession, async (req, res) => {
  try { const [rows] = await query('SELECT id,name,key_prefix,created_at,last_used_at,revoked_at FROM api_keys WHERE account_id=? ORDER BY created_at DESC', [req.identity.account.id]); res.json({keys: rows}); } catch { sendError(res, 503, 'database_unavailable', 'Key storage is temporarily unavailable.'); }
});

app.post('/api/keys', requireSession, async (req, res) => {
  const parsed = keySchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, 'invalid_key_name', 'A key name between 1 and 120 characters is required.');
  const key = createApiKey();
  try { const keyId = id(); await query('INSERT INTO api_keys (id,account_id,name,key_prefix,key_hash,created_at) VALUES (?,?,?,?,?,?)', [keyId, req.identity.account.id, parsed.data.name, key.prefix, key.hash, nowSql()]); res.status(201).json({key: {id: keyId, name: parsed.data.name, prefix: key.prefix, secret: key.plaintext, warning: 'Copy this secret now. It will not be shown again.'}}); } catch { sendError(res, 503, 'database_unavailable', 'Key creation is temporarily unavailable.'); }
});

app.post('/api/keys/:id/revoke', requireSession, async (req, res) => {
  try { const [result] = await query('UPDATE api_keys SET revoked_at=? WHERE id=? AND account_id=? AND revoked_at IS NULL', [nowSql(), req.params.id, req.identity.account.id]); if (!result.affectedRows) return sendError(res, 404, 'key_not_found', 'Active API key not found.'); res.json({revoked: true}); } catch { sendError(res, 503, 'database_unavailable', 'Key revocation is temporarily unavailable.'); }
});

app.get('/api/models', requireSession, async (req, res) => res.json({data: [modelRecord(await providerStatus())]}));
app.get('/api/usage', requireSession, async (req, res) => {
  try { const [summary] = await query('SELECT COUNT(*) AS requests, COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens, COALESCE(SUM(total_tokens),0) AS total_tokens, COALESCE(SUM(request_status != \'success\'),0) AS errors FROM usage_events WHERE account_id=?', [req.identity.account.id]); const [recent] = await query('SELECT request_id,model_id,request_at,input_tokens,output_tokens,total_tokens,request_status,latency_ms,error_code FROM usage_events WHERE account_id=? ORDER BY request_at DESC LIMIT 20', [req.identity.account.id]); res.json({summary: summary[0], recent}); } catch { sendError(res, 503, 'database_unavailable', 'Usage storage is temporarily unavailable.'); }
});
app.post('/api/assistant/chat', requireSession, async (req, res) => {
  try {
    const result = await askManusAssistant(req.body?.messages);
    res.json({assistant: result.content, model: assistantModel(), source: result.source, request_id: req.requestId, upstream_request_id: result.request_id});
  } catch (error) {
    safeLog('assistant_error', {request_id: req.requestId, code: error.code || 'manus_ai_request_failed'});
    sendError(res, error.status || 502, error.code || 'manus_ai_request_failed', error.message || 'The assistant could not respond.');
  }
});

app.get('/v1/models', requireApiKey, async (req, res) => res.json({object: 'list', data: [modelRecord(await providerStatus())]}));
app.get('/v1/models/:model_id', requireApiKey, async (req, res) => { if (req.params.model_id !== MODEL_ID) return sendError(res, 404, 'model_not_found', 'Model is not available.'); res.json(modelRecord(await providerStatus())); });
app.get('/v1/usage', requireApiKey, async (req, res) => { try { const [summary] = await query('SELECT COUNT(*) AS requests, COALESCE(SUM(input_tokens),0) AS input_tokens, COALESCE(SUM(output_tokens),0) AS output_tokens, COALESCE(SUM(total_tokens),0) AS total_tokens FROM usage_events WHERE account_id=? AND api_key_id=?', [req.identity.account.id, req.identity.apiKey.id]); res.json({object: 'usage', model: MODEL_ID, data: summary[0]}); } catch { sendError(res, 503, 'database_unavailable', 'Usage storage is temporarily unavailable.'); } });

app.post('/v1/chat/completions', requireApiKey, async (req, res) => {
  const parsed = chatSchema.safeParse(req.body);
  if (!parsed.success) return sendError(res, 400, 'invalid_chat_request', parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  const body = parsed.data;
  if (body.model !== MODEL_ID) return sendError(res, 404, 'model_not_found', `Model ${body.model} is not available.`);
  const planned = Math.max(1, Math.ceil(body.messages.reduce((n, m) => n + m.content.length, 0) / 4)) + body.max_tokens;
  try {
    const limit = await enforceLimits({query}, req.identity, planned, res);
    if (!limit.ok) return sendError(res, 429, limit.code, limit.message);
  } catch { return sendError(res, 503, 'database_unavailable', 'Rate-limit storage is temporarily unavailable.'); }
  const started = Date.now();
  let result;
  try { result = await infer({messages: body.messages, maxTokens: body.max_tokens, temperature: body.temperature}); } catch (error) {
    const providerError = error instanceof ProviderError ? error : new ProviderError('provider_error', 'Slate provider failed.', 502);
    try { await recordUsage({req, identity: req.identity, model: body.model, result: {}, status: 'error', latencyMs: Date.now() - started, errorCode: providerError.code}); } catch (usageError) { safeLog('usage_write_error', {request_id: req.requestId, code: usageError.code || 'database_error'}); }
    return sendError(res, providerError.status, providerError.code, providerError.message);
  }
  let usage;
  try { usage = await recordUsage({req, identity: req.identity, model: body.model, result, status: 'success', latencyMs: Date.now() - started}); } catch (error) { safeLog('usage_write_error', {request_id: req.requestId, code: error.code || 'database_error'}); return sendError(res, 503, 'usage_write_failed', 'The response was not returned because usage accounting could not be persisted.'); }
  const created = Math.floor(Date.now() / 1000);
  if (body.stream) {
    res.status(200).set({'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Pascal-Stream-Mode': 'buffered'});
    res.write(`data: ${JSON.stringify({id: req.requestId, object: 'chat.completion.chunk', created, model: body.model, choices: [{index: 0, delta: {role: 'assistant'}, finish_reason: null}]})}\n\n`);
    res.write(`data: ${JSON.stringify({id: req.requestId, object: 'chat.completion.chunk', created, model: body.model, choices: [{index: 0, delta: {content: result.text}, finish_reason: null}], pascal_meta: {source: result.source, stream_mode: 'buffered'}})}\n\n`);
    res.write(`data: ${JSON.stringify({id: req.requestId, object: 'chat.completion.chunk', created, model: body.model, choices: [{index: 0, delta: {}, finish_reason: 'stop'}], usage})}\n\n`);
    return res.end('data: [DONE]\n\n');
  }
  res.json({id: req.requestId, object: 'chat.completion', created, model: body.model, choices: [{index: 0, message: {role: 'assistant', content: result.text}, finish_reason: 'stop'}], usage, pascal_meta: {source: result.source, token_count_mode: result.tokenCountMode}});
});

app.use(express.static(path.join(__dirname, 'public'), {extensions: ['html']}));
app.use((req, res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.startsWith('/v1')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  next();
});

app.use((error, req, res, next) => { safeLog('unhandled_error', {request_id: req.requestId, code: error.code || 'internal_error'}); if (res.headersSent) return next(error); sendError(res, 500, 'internal_error', 'An unexpected server error occurred.'); });

if (process.env.NODE_ENV !== 'test') app.listen(PORT, '0.0.0.0', () => console.log(`Pascal Labs API listening on ${PORT}`));

export {app};
