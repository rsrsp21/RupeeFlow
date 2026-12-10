// Cloudflare D1 over its HTTP REST API — works from any host (Vercel, Render,
// local dev), no Workers runtime needed. Tables auto-create on first request,
// so deploys need only the three CLOUDFLARE_* env vars.
// Encrypted storage: the server never holds anything it can read.
//
// vault_users  who can sign in. auth_hash checks a login proof derived on the
//              device from the password; the password itself never arrives.
//              wrapped_key / recovery_wrapped_key are the user's data key,
//              locked by their password and by their recovery code — keys
//              the server never sees, so it cannot open either copy.
// records      every entry, account list, budget list, category list and
//              profile, as one AES-GCM blob each. Only the sync bookkeeping
//              (kind, id, timestamps, revision) is in the clear, because the
//              server needs it to merge edits from several devices.
// pairings     short-lived sealed hand-offs for signing in a new device with
//              a QR code. Single use, gone after two minutes.
//
// New table names on purpose (vault_users, records), so this schema can never
// collide with the old readable tables while they still exist.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS vault_users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  auth_hash TEXT NOT NULL,
  auth_salt TEXT NOT NULL,
  wrapped_key TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  recovery_salt TEXT NOT NULL,
  recovery_wrapped_key TEXT NOT NULL,
  notify_summary INTEGER NOT NULL DEFAULT 1,
  notify_missed INTEGER NOT NULL DEFAULT 1,
  notify_budget INTEGER NOT NULL DEFAULT 1,
  notify_weekly INTEGER NOT NULL DEFAULT 1,
  notify_midmonth INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS records (
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  blob TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  rev INTEGER NOT NULL DEFAULT 1,
  server_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, id)
);
CREATE INDEX IF NOT EXISTS idx_records_user_server ON records(user_id, server_at);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_user ON push_subscriptions(user_id);
CREATE TABLE IF NOT EXISTS pairings (
  code TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  blob TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);`;

function endpoint() {
  const acct = process.env.CLOUDFLARE_ACCOUNT_ID;
  const dbId = process.env.CLOUDFLARE_DATABASE_ID;
  if (!acct || !dbId || !process.env.CLOUDFLARE_D1_TOKEN) {
    throw new Error('Missing CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_DATABASE_ID / CLOUDFLARE_D1_TOKEN env vars');
  }
  const base = process.env.CLOUDFLARE_API_BASE || 'https://api.cloudflare.com';
  return `${base}/client/v4/accounts/${acct}/d1/database/${dbId}/query`;
}

async function rawQuery(sql, params = []) {
  const res = await fetch(endpoint(), {
    method: 'POST',
    headers: {
      authorization: `Bearer ${process.env.CLOUDFLARE_D1_TOKEN}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ sql, params }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.success) {
    const msg = data?.errors?.[0]?.message || `D1 API ${res.status}`;
    throw new Error(`D1 query failed: ${msg}`);
  }
  // Multi-statement requests return one result per statement; return the last.
  const results = data.result || [];
  return results[results.length - 1] || { results: [], meta: {} };
}

let schemaRun;
function ensureSchema() {
  if (!schemaRun) {
    schemaRun = (async () => {
      await rawQuery(SCHEMA);
    })().catch((e) => { schemaRun = null; throw e; });
  }
  return schemaRun;
}

// q(sql, params) → { rows, meta } — SQLite dialect, `?` placeholders.
//
// Serverless-friendly: we do NOT pre-check the schema on every cold start
// (that would add a round-trip to each new instance). Instead we run the
// query directly and only create tables if the database says they're missing.
export async function q(sql, params = []) {
  try {
    const r = await rawQuery(sql, params);
    return { rows: r.results || [], meta: r.meta || {} };
  } catch (e) {
    if (!/no such table|no such column/i.test(e.message)) throw e;
    await ensureSchema();
    const r = await rawQuery(sql, params);
    return { rows: r.results || [], meta: r.meta || {} };
  }
}
