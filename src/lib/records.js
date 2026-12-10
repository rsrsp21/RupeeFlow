// Sync for encrypted records. The server stores and relays blobs it cannot
// read; the only things it can see are which kind of record it is, its id,
// and the timestamps it needs to merge edits from several devices.
//
// Last write wins, decided by the writing device's updated_at and then rev,
// exactly as before encryption. The pull cursor, though, is server_at — the
// server's own clock at the moment a row landed — so devices whose clocks
// disagree can no longer hide each other's writes from a pull.
import { q } from './db.js';
import { HttpError } from './auth.js';

const KINDS = new Set(['tx', 'doc']);
const ID_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const BLOB_RE = /^v1\.[A-Za-z0-9_-]+$/;
// A category list carries its icons (small SVGs), so a doc can run to tens of
// kilobytes; nothing legitimate comes near this.
const MAX_BLOB = 400_000;
// D1 allows at most 100 bound parameters per statement, at 7 per row.
const ROWS_PER_STATEMENT = 14;
const BYTES_PER_STATEMENT = 600_000;

function clean(r) {
  const kind = String(r?.kind || '');
  const id = String(r?.id || '');
  const blob = String(r?.blob || '');
  if (!KINDS.has(kind) || !ID_RE.test(id) || !BLOB_RE.test(blob) || blob.length > MAX_BLOB) return null;
  return {
    kind, id, blob,
    updated_at: Math.max(0, Math.round(Number(r.updated_at) || 0)),
    rev: Math.max(1, Math.round(Number(r.rev) || 1)),
  };
}

const upsert = (n) => `
INSERT INTO records (user_id, kind, id, blob, updated_at, rev, server_at)
VALUES ${Array(n).fill('(?,?,?,?,?,?,?)').join(',')}
ON CONFLICT(user_id, kind, id) DO UPDATE SET
  blob = excluded.blob, updated_at = excluded.updated_at, rev = excluded.rev, server_at = excluded.server_at
WHERE excluded.updated_at > records.updated_at
   OR (excluded.updated_at = records.updated_at AND excluded.rev > records.rev)`;

export async function pushRecords(userId, items) {
  if (!Array.isArray(items)) throw new HttpError('records must be a list');
  const rows = items.slice(0, 500).map(clean).filter(Boolean);
  const now = Date.now();
  let batch = [], bytes = 0;
  const flush = async () => {
    if (!batch.length) return;
    const params = [];
    for (const r of batch) params.push(userId, r.kind, r.id, r.blob, r.updated_at, r.rev, now);
    await q(upsert(batch.length), params);
    batch = []; bytes = 0;
  };
  for (const r of rows) {
    if (batch.length >= ROWS_PER_STATEMENT || bytes + r.blob.length > BYTES_PER_STATEMENT) await flush();
    batch.push(r); bytes += r.blob.length;
  }
  await flush();
  return { accepted: rows.length, rejected: Math.min(items.length, 500) - rows.length };
}

// Keyset pagination on (server_at, kind/id): one push stamps every row with
// the same server_at, so a plain "server_at > cursor" page boundary could
// split a batch and skip the rest of it.
const PAGE = 1000;
export async function pullRecords(userId, since, afterKey = '') {
  const at = Math.max(0, Number(since) || 0);
  const { rows } = await q(
    `SELECT kind, id, blob, updated_at, rev, server_at FROM records
      WHERE user_id = ? AND (server_at > ? OR (server_at = ? AND (kind || '/' || id) > ?))
      ORDER BY server_at ASC, kind ASC, id ASC LIMIT ${PAGE}`,
    [userId, at, at, String(afterKey || '')]);
  const last = rows[rows.length - 1];
  return {
    records: rows,
    more: rows.length === PAGE,
    next: last ? { since: last.server_at, after: `${last.kind}/${last.id}` } : null,
  };
}

// ── pairing a new device ──
const PAIR_TTL_MS = 2 * 60 * 1000;

export async function createPairing(userId, blob) {
  if (!BLOB_RE.test(String(blob || '')) || blob.length > 4000) throw new HttpError('Malformed pairing request');
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const code = Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const expires_at = Date.now() + PAIR_TTL_MS;
  await q('DELETE FROM pairings WHERE expires_at < ?', [Date.now()]);
  // One live code per user: making a new one cancels whatever was on screen.
  await q('DELETE FROM pairings WHERE user_id = ?', [userId]);
  await q('INSERT INTO pairings (code, user_id, blob, expires_at) VALUES (?,?,?,?)', [code, userId, blob, expires_at]);
  return { code, expires_at };
}

// Single use: the row is deleted as it is read, so a code photographed after
// it was scanned is already worthless.
export async function claimPairing(code) {
  if (!/^[A-Za-z0-9_-]{24}$/.test(String(code || ''))) throw new HttpError('That link is not valid', 400);
  const { rows } = await q(
    `DELETE FROM pairings WHERE code = ? AND expires_at > ?
     RETURNING user_id, blob`, [code, Date.now()]);
  const row = rows[0];
  if (!row) throw new HttpError('That code has expired or was already used. Show a new one.', 410);
  const { rows: users } = await q('SELECT id, email FROM vault_users WHERE id = ?', [row.user_id]);
  if (!users[0]) throw new HttpError('That account no longer exists', 410);
  return { user_id: users[0].id, email: users[0].email, blob: row.blob };
}

export async function cancelPairing(userId) {
  await q('DELETE FROM pairings WHERE user_id = ?', [userId]);
}
