// Sign-in for an end-to-end encrypted app.
//
// The server never receives a password. The device turns the password into
// two keys (see src/lib/vault.mjs): a login proof, sent here, and an unlock
// key, which never leaves the device. This file only checks the proof and
// hands back the user's locked data key, which it has no way to open.
//
// HS256 JWTs and PBKDF2 hashing on Web Crypto — zero dependencies.
import { q } from './db.js';

const te = new TextEncoder();
const td = new TextDecoder();
// The login proof is already the output of 600,000 PBKDF2 rounds on the
// device, so this second hash is defence in depth, not the main barrier.
const PBKDF2_ITERS = 100_000;

const b64u = (buf) =>
  Buffer.from(buf instanceof ArrayBuffer ? new Uint8Array(buf) : buf)
    .toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uDecode = (str) => new Uint8Array(Buffer.from(str.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));

export async function hashSecret(secret, saltB64) {
  const salt = saltB64 ? b64uDecode(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', te.encode(secret), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERS }, key, 256);
  return { hash: b64u(bits), salt: b64u(salt) };
}

// Constant-time, so how long a comparison takes says nothing about how many
// leading characters of a guess were right.
function sameString(a, b) {
  const x = te.encode(String(a)), y = te.encode(String(b));
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}

async function hmacKey() {
  return crypto.subtle.importKey('raw', te.encode(process.env.JWT_SECRET),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signJWT(payload, days = 90) {
  const header = b64u(te.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64u(te.encode(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + days * 86400 })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(), te.encode(`${header}.${body}`));
  return `${header}.${body}.${b64u(sig)}`;
}

export async function verifyJWT(token) {
  try {
    const [h, b, s] = token.split('.');
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(), b64uDecode(s), te.encode(`${h}.${b}`));
    if (!ok) return null;
    const payload = JSON.parse(td.decode(b64uDecode(b)));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch { return null; }
}

// Returns userId or null for an App Router Request
export async function requireUser(request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token) return null;
  const payload = await verifyJWT(token);
  return payload?.sub || null;
}

// What the device sends is base64url of a 32-byte key, or a "v1." sealed
// blob. Anything else is a malformed request, not a wrong password.
const KEY_RE = /^[A-Za-z0-9_-]{43}$/;
const BLOB_RE = /^v1\.[A-Za-z0-9_-]{40,400}$/;
function need(cond, msg) { if (!cond) throw new HttpError(msg, 400); }
const cleanEmail = (email) => String(email || '').trim().toLowerCase();

export async function register({ email, auth_key, wrapped_key, recovery_auth, recovery_wrapped_key }) {
  email = cleanEmail(email);
  need(/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email), 'Valid email required');
  // The password rules are checked on the device, the only place the
  // password exists. The server can only check the shape of what it gets.
  need(KEY_RE.test(auth_key || '') && KEY_RE.test(recovery_auth || ''), 'Malformed sign-up request');
  need(BLOB_RE.test(wrapped_key || '') && BLOB_RE.test(recovery_wrapped_key || ''), 'Malformed sign-up request');

  const { rows } = await q('SELECT id FROM vault_users WHERE email = ?', [email]);
  if (rows.length) throw new HttpError('An account with this email already exists', 409);

  const id = crypto.randomUUID();
  const auth = await hashSecret(auth_key);
  const rec = await hashSecret(recovery_auth);
  await q(`INSERT INTO vault_users (id, email, auth_hash, auth_salt, wrapped_key,
      recovery_hash, recovery_salt, recovery_wrapped_key, created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`,
  [id, email, auth.hash, auth.salt, wrapped_key, rec.hash, rec.salt, recovery_wrapped_key, Date.now()]);
  return { token: await signJWT({ sub: id, email }), email, user_id: id };
}

export async function login({ email, auth_key }) {
  email = cleanEmail(email);
  if (!email || !auth_key) throw new HttpError('Email and password required', 400);
  const { rows } = await q('SELECT id, email, auth_hash, auth_salt, wrapped_key FROM vault_users WHERE email = ?', [email]);
  const user = rows[0];
  if (!user) throw new HttpError('Invalid email or password', 401);
  const { hash } = await hashSecret(auth_key, user.auth_salt);
  if (!sameString(hash, user.auth_hash)) throw new HttpError('Invalid email or password', 401);
  return {
    token: await signJWT({ sub: user.id, email: user.email }),
    email: user.email, user_id: user.id, wrapped_key: user.wrapped_key,
  };
}

// Forgotten password. Two calls, because the device needs the locked data
// key before it can lock it again under a new password:
//   1. { email, recovery_auth }            → { recovery_wrapped_key }
//   2. { ..., auth_key, wrapped_key }      → signed in with the new password
// Both prove possession of the recovery code. Nothing here can unlock data;
// the code itself never reaches the server.
export async function recover({ email, recovery_auth, auth_key, wrapped_key }) {
  email = cleanEmail(email);
  need(email && KEY_RE.test(recovery_auth || ''), 'Email and recovery code required');
  const { rows } = await q(
    'SELECT id, email, recovery_hash, recovery_salt, recovery_wrapped_key FROM vault_users WHERE email = ?', [email]);
  const user = rows[0];
  const bad = () => new HttpError('That email and recovery code do not match', 401);
  if (!user) throw bad();
  const { hash } = await hashSecret(recovery_auth, user.recovery_salt);
  if (!sameString(hash, user.recovery_hash)) throw bad();

  if (!auth_key) return { recovery_wrapped_key: user.recovery_wrapped_key };

  need(KEY_RE.test(auth_key) && BLOB_RE.test(wrapped_key || ''), 'Malformed request');
  const auth = await hashSecret(auth_key);
  await q('UPDATE vault_users SET auth_hash = ?, auth_salt = ?, wrapped_key = ? WHERE id = ?',
    [auth.hash, auth.salt, wrapped_key, user.id]);
  return { token: await signJWT({ sub: user.id, email: user.email }), email: user.email, user_id: user.id };
}

// A fresh recovery code from a signed-in device, which already holds the
// data key. The old code stops working the moment this lands.
export async function replaceRecovery(userId, { recovery_auth, recovery_wrapped_key }) {
  need(KEY_RE.test(recovery_auth || '') && BLOB_RE.test(recovery_wrapped_key || ''), 'Malformed request');
  const rec = await hashSecret(recovery_auth);
  await q('UPDATE vault_users SET recovery_hash = ?, recovery_salt = ?, recovery_wrapped_key = ? WHERE id = ?',
    [rec.hash, rec.salt, recovery_wrapped_key, userId]);
  return { ok: true };
}

// Permanently erases the account and everything tied to it. The user row
// goes last, so a crash partway through never leaves someone unable to sign
// in and retry the delete.
export async function deleteAccount(userId) {
  await q('DELETE FROM records WHERE user_id = ?', [userId]);
  await q('DELETE FROM pairings WHERE user_id = ?', [userId]);
  await q('DELETE FROM push_subscriptions WHERE user_id = ?', [userId]);
  await q('DELETE FROM vault_users WHERE id = ?', [userId]);
}

export class HttpError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// Small helpers shared by route handlers
export const jsonRes = (data, status = 200) => Response.json(data, { status });
export const errRes = (e) =>
  Response.json({ error: e.message || 'Server error' }, { status: e.status || 500 });
