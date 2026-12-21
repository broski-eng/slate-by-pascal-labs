import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { serialize, parse } from 'cookie';

export function id() {
  return crypto.randomUUID();
}

export function requestId() {
  return `req_${crypto.randomBytes(16).toString('hex')}`;
}

export function randomSecret(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function digest(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function digestHex(value) {
  return digest(value).toString('hex');
}

export function safeDigestEqual(a, b) {
  const left = Buffer.isBuffer(a) ? a : Buffer.from(a);
  const right = Buffer.isBuffer(b) ? b : Buffer.from(b);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

export function createApiKey() {
  const plaintext = `pascal_sk_${randomSecret(32)}`;
  return {
    plaintext,
    prefix: plaintext.slice(0, 20),
    hash: digest(plaintext),
  };
}

export async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

export function bearerToken(req) {
  const value = req.get('authorization') || '';
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function sessionCookieOptions() {
  const secure = process.env.COOKIE_SECURE !== 'false';
  return {
    httpOnly: true,
    secure,
    sameSite: 'none',
    path: '/',
    maxAge: 60 * 60 * 24 * 14,
  };
}

export function setSessionCookie(res, token) {
  res.setHeader('Set-Cookie', serialize('pascal_session', token, sessionCookieOptions()));
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', serialize('pascal_session', '', {...sessionCookieOptions(), maxAge: 0}));
}

export function sessionToken(req) {
  const cookies = parse(req.headers.cookie || '');
  return cookies.pascal_session || null;
}

export function safeLog(event, details = {}) {
  const forbidden = /key|token|password|secret|authorization|cookie/i;
  const safe = Object.fromEntries(Object.entries(details).filter(([key]) => !forbidden.test(key)));
  console.log(JSON.stringify({event, ...safe}));
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}
