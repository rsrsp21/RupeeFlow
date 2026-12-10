'use client';
// Central store: auth, ledger state, and the offline-first sync engine.
//
// Everything the user records is end-to-end encrypted. The device keeps its
// own readable copy (IndexedDB) and works from that; anything sent to the
// server is sealed first with a key only the user's devices hold (see
// src/lib/vault.mjs). The server stores and relays blobs it cannot open.
//
// Two kinds of record sync, both last-write-wins on (updated_at, rev):
//   tx   one per ledger entry
//   doc  one per list: accounts, holdings, budgets, categories, and the
//        profile (the user's name) — each list is replaced whole on change
import { createContext, useContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { idbPut, idbAll, idbClear, idbGet, idbDelete, idbDeleteIf } from './idb';
import { monthKey, ACCOUNTS as DEFAULT_ACCOUNTS } from './constants';
import { buildNoteHistory, normalizeNote, normalizeGroup } from '../noteMatch';
import {
  deriveFromPassword, deriveFromRecoveryCode, newRecoveryCode, newDataKey, exportDataKey, importDataKey,
  wrapDataKey, unwrapDataKey, encryptRecord, decryptRecord, newPairingKey, sealForPairing, openFromPairing, b64u,
} from '../vault.mjs';
// The money math lives outside React so it can be tested directly — see
// test/money.test.mjs. These wrappers only supply current state.
import {
  computeTotals, computeAccountBalances, computeHoldingBalances,
  computeHoldingContributed, computeNetWorth, isNewerTx,
  activeHoldings, shadowedHoldingNames,
} from '../money.mjs';

const Ctx = createContext(null);
export const useStore = () => useContext(Ctx);

// Accounts used to be plain strings; migrate anything saved before the
// type/name split (a plain string, or an object missing type) by matching
// against the known default names, falling back to 'Other'.
function normalizeAccount(raw) {
  // 'Savings' used to be an account type. It isn't any more — savings and
  // investments are holdings now (see HOLDING_TYPES), not spendable accounts —
  // so anything still carrying it lands on the closest surviving type.
  const fixType = (t) => (t === 'Savings' ? 'Bank' : t || 'Other');
  if (raw && typeof raw === 'object' && raw.name) {
    return {
      name: String(raw.name).trim(), type: fixType(raw.type),
      opening_balance: Number(raw.opening_balance) || 0,
      limit_amount: Math.max(0, Number(raw.limit_amount) || 0),
    };
  }
  const name = String(raw || '').trim();
  const known = DEFAULT_ACCOUNTS.find((d) => d.name.toLowerCase() === name.toLowerCase());
  return { name, type: known ? known.type : 'Other', opening_balance: 0, limit_amount: 0 };
}

function normalizeHolding(raw) {
  return {
    name: String(raw?.name || '').trim(),
    kind: raw?.kind || 'Other',
    opening_balance: Number(raw?.opening_balance) || 0,
    // What it's worth, and as of when. valued_at = 0 means the user has never
    // stated a value, so the balance falls back to what they put in.
    current_value: Number(raw?.current_value) || 0,
    valued_at: Number(raw?.valued_at) || 0,
  };
}

// The user id is the JWT's subject. It is bound into every sealed record (see
// encryptRecord), so it has to be known without a server round trip.
function tokenUserId(token) {
  try {
    const part = String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part + '==='.slice((part.length + 3) % 4))).sub || null;
  } catch { return null; }
}

// The device's own calendar date. toISOString() is UTC, which for an IST user
// is still yesterday until 5:30 in the morning.
const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// This interval fires a real API call for every open, visible tab, whether or
// not anything changed. It exists only to notice edits made on ANOTHER device
// while this tab sits idle; your own edits sync straight away, and focus and
// reconnect trigger a sync too. Kept long so the serverless functions aren't
// hammered by a steady drumbeat of calls per user.
const POLL_MS = 60000;

// How far back each pull rewinds. The cursor is the server's own clock now,
// so this only has to cover a write that landed while the previous pull was
// running, not clock differences between devices.
const PULL_OVERLAP_MS = 5 * 60 * 1000;

const DOC_IDS = ['accounts', 'holdings', 'budgets', 'categories', 'profile'];
const isNewerStamp = (a, b) => !b
  || a.updated_at > b.updated_at
  || (a.updated_at === b.updated_at && (a.rev || 0) > (b.rev || 0));

export function StoreProvider({ children }) {
  const [token, setToken] = useState(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [booted, setBooted] = useState(false);
  const [txs, setTxs] = useState({});           // id → transaction
  const [budgets, setBudgets] = useState([]);
  // Starts empty rather than defaulting to Cash/Bank/UPI/... — a genuinely
  // new user picks their own first account (see AddAccountModal) instead of
  // being handed five they may not all use.
  const [accounts, setAccounts] = useState([]);
  const [customCategories, setCustomCategories] = useState([]); // [{name, icon_svg, color}]
  const [holdings, setHoldings] = useState([]); // [{name, kind, opening_balance}]
  const [syncState, setSyncState] = useState('offline'); // offline|pending|online|error
  const [lastSync, setLastSync] = useState(0);
  // Flips true once the first sync attempt (success or failure) resolves —
  // an existing user on a fresh device has zero *local* accounts until their
  // history arrives, so onboarding must wait for this rather than judging
  // "zero accounts" off the pre-sync instant.
  const [firstSyncDone, setFirstSyncDone] = useState(false);
  const [toastMsg, setToastMsg] = useState('');
  const cursor = useRef(0);
  const txsRef = useRef({});
  const tokenRef = useRef(null);
  const accountsRef = useRef([]);
  const holdingsRef = useRef([]);
  const budgetsRef = useRef([]);
  const categoriesRef = useRef([]);
  // The data key (a CryptoKey) and the user id it is bound to. Never in
  // React state: nothing renders from them, and they must not end up in a
  // devtools snapshot by accident.
  const keyRef = useRef(null);
  const uidRef = useRef(null);
  // updated_at/rev of each list as this device last saw or wrote it.
  const docStamps = useRef({});
  txsRef.current = txs;
  tokenRef.current = token;
  accountsRef.current = accounts;
  holdingsRef.current = holdings;
  budgetsRef.current = budgets;
  categoriesRef.current = customCategories;

  const toast = useCallback((msg) => {
    setToastMsg(msg);
    clearTimeout(toast._h);
    toast._h = setTimeout(() => setToastMsg(''), 2600);
  }, []);

  // ── API helper ──
  const api = useCallback(async (path, opts = {}) => {
    // AI endpoints need the network; fail with a clear message instead of a raw fetch error
    if (typeof navigator !== 'undefined' && !navigator.onLine && path.startsWith('/ai/')) {
      throw new Error('AI features need an internet connection');
    }
    const res = await fetch(`/api${path}`, {
      ...opts,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenRef.current}`, ...(opts.headers || {}) },
    });
    if (res.status === 401) { logout(); throw new Error('Session expired'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Shows a list's value in the UI. Shared by local saves and by pulls.
  const showDoc = useCallback((id, value) => {
    if (id === 'accounts') setAccounts((Array.isArray(value) ? value : []).map(normalizeAccount));
    else if (id === 'holdings') setHoldings((Array.isArray(value) ? value : []).map(normalizeHolding));
    else if (id === 'budgets') setBudgets(Array.isArray(value) ? value : []);
    else if (id === 'categories') setCustomCategories(Array.isArray(value) ? value : []);
    else if (id === 'profile') {
      const n = String(value?.name || '').slice(0, 80);
      setName(n);
      localStorage.setItem('rf_name', n);
    }
  }, []);

  // ── sync engine ──
  const syncing = useRef(false);
  const syncNow = useCallback(async () => {
    if (!tokenRef.current || !keyRef.current || syncing.current) return;
    syncing.current = true;
    setSyncState('pending');
    try {
      // Outbox entries are sealed when they are queued, so this (and the
      // service worker's background sync) can send them without the key.
      const outbox = await idbAll('outbox');
      for (let i = 0; i < outbox.length; i += 200) {
        const chunk = outbox.slice(i, i + 200);
        await api('/sync/push', {
          method: 'POST',
          body: JSON.stringify({
            records: chunk.map((o) => ({ kind: o.kind, id: o.rid, blob: o.blob, updated_at: o.updated_at, rev: o.rev })),
          }),
        });
        for (const o of chunk) await idbDeleteIf('outbox', o.id, (cur) => cur.blob === o.blob);
      }

      const key = keyRef.current, uid = uidRef.current;
      let since = Math.max(0, cursor.current - PULL_OVERLAP_MS), after = '';
      let serverTime = 0;
      const incoming = [];
      // Pages until the server says there is no more. Capped so a server
      // fault can't spin this forever.
      for (let page = 0; page < 200; page++) {
        const res = await api(`/sync/pull?since=${since}&after=${encodeURIComponent(after)}`);
        if (!serverTime) serverTime = res.serverTime;
        for (const r of res.records || []) {
          try {
            incoming.push({ kind: r.kind, id: r.id, value: await decryptRecord(key, uid, r.kind, r.id, r.blob) });
          } catch { /* not ours to read, or damaged: skip rather than stop syncing */ }
        }
        if (!res.more || !res.next) break;
        since = res.next.since; after = res.next.after;
      }

      const txIn = incoming.filter((r) => r.kind === 'tx').map((r) => r.value);
      if (txIn.length) {
        setTxs((prev) => {
          const next = { ...prev };
          for (const t of txIn) {
            // Same rule the server applies: updated_at, then rev as the
            // tiebreak. A blanket >= would let a same-millisecond server row
            // overwrite a newer local delete and resurrect it.
            if (t?.id && isNewerTx(t, next[t.id])) { next[t.id] = t; idbPut('tx', t); }
          }
          return next;
        });
      }
      for (const r of incoming) {
        if (r.kind !== 'doc' || !DOC_IDS.includes(r.id) || !r.value) continue;
        if (!isNewerStamp(r.value, docStamps.current[r.id])) continue;
        docStamps.current[r.id] = r.value;
        idbPut('meta', { k: `doc:${r.id}`, v: r.value });
        showDoc(r.id, r.value.v);
      }

      cursor.current = serverTime || cursor.current;
      await idbPut('meta', { k: 'cursor', v: cursor.current });
      setLastSync(serverTime || Date.now());
      setSyncState('online');
    } catch {
      setSyncState(typeof navigator !== 'undefined' && navigator.onLine ? 'error' : 'offline');
    } finally { syncing.current = false; setFirstSyncDone(true); }
  }, [api, showDoc]);

  const syncTimer = useRef(null);
  const syncSoon = useCallback(() => {
    clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(syncNow, 400);
  }, [syncNow]);

  // Seals a record and queues it. Also registers a Background Sync tag
  // (Chrome/Android) so the service worker still sends it if the app is
  // closed before reconnecting — syncSoon() only helps while this page is open.
  const enqueue = useCallback(async (kind, id, value, updatedAt, rev) => {
    if (!keyRef.current || !uidRef.current) return;
    const blob = await encryptRecord(keyRef.current, uidRef.current, kind, id, value);
    await idbPut('outbox', { id: `${kind}:${id}`, kind, rid: id, blob, updated_at: updatedAt, rev });
    syncSoon();
    // Not awaited: serviceWorker.ready never settles on a device where the
    // worker didn't register, and every save would hang behind it.
    navigator.serviceWorker?.ready
      .then((reg) => reg?.sync?.register('sync-outbox'))
      .catch(() => {});
  }, [syncSoon]);

  // Save locally (instant UI + offline queue), then sync.
  const saveTx = useCallback(async (t) => {
    setTxs((prev) => ({ ...prev, [t.id]: t }));
    await idbPut('tx', t);
    await enqueue('tx', t.id, t, Number(t.updated_at) || Date.now(), Number(t.rev) || 1);
  }, [enqueue]);

  // Replaces one whole list. Stamped one past whatever this device last saw,
  // so a save always wins over the copy it was made from.
  const saveDoc = useCallback(async (id, value) => {
    const prev = docStamps.current[id];
    const doc = {
      v: value,
      updated_at: Math.max(Date.now(), (prev?.updated_at || 0) + 1),
      rev: (prev?.rev || 0) + 1,
    };
    docStamps.current[id] = doc;
    showDoc(id, value);
    await idbPut('meta', { k: `doc:${id}`, v: doc });
    await enqueue('doc', id, doc, doc.updated_at, doc.rev);
  }, [enqueue, showDoc]);

  // ── budgets ──
  // Applied locally at once; the outbox carries them when there's a network.
  const saveBudget = useCallback((b) => {
    const prev = budgetsRef.current;
    const i = prev.findIndex((x) => x.month === b.month && x.category === b.category);
    const next = i >= 0 ? prev.map((x, j) => (j === i ? b : x)) : [...prev, b];
    budgetsRef.current = next;
    saveDoc('budgets', next);
  }, [saveDoc]);

  const deleteBudget = useCallback((month, category) => {
    const next = budgetsRef.current.filter((x) => !(x.month === month && x.category === category));
    budgetsRef.current = next;
    saveDoc('budgets', next);
  }, [saveDoc]);

  // Loads whatever's already on this device: entries, every list, and the
  // sync cursor. Shared by boot and sign-in, so an existing user signing in
  // sees their cached data at once instead of an empty screen until the
  // first pull lands.
  const hydrateFromCache = useCallback(async () => {
    const all = await idbAll('tx');
    const map = {};
    for (const tx of all) map[tx.id] = tx;
    setTxs(map);
    const metas = await idbAll('meta');
    cursor.current = metas.find((m) => m.k === 'cursor')?.v || 0;
    docStamps.current = {};
    for (const id of DOC_IDS) {
      const doc = metas.find((m) => m.k === `doc:${id}`)?.v;
      if (doc) docStamps.current[id] = doc;
      showDoc(id, doc ? doc.v : (id === 'profile' ? { name: localStorage.getItem('rf_name') || '' } : []));
    }
  }, [showDoc]);

  // ── auth ──
  // Common to every way in: password, recovery code, and QR pairing.
  const finishSignIn = useCallback(async ({ token: tok, email: em, user_id: uid, dataKey, name: nm }) => {
    // IndexedDB isn't namespaced per user, and sign-out leaves it in place (so
    // signing back in as the same user is instant). If a DIFFERENT account was
    // cached here, wipe it rather than load it: otherwise this session would
    // inherit their entries and their sync cursor.
    const prior = await idbGet('meta', 'lastUserId');
    if (prior?.v && prior.v !== uid) {
      await idbClear('tx'); await idbClear('outbox'); await idbClear('meta');
      cursor.current = 0;
    }
    keyRef.current = dataKey;
    uidRef.current = uid;
    // A CryptoKey survives IndexedDB as-is (structured clone), so the next
    // launch needs no password.
    await idbPut('meta', { k: 'dataKey', v: dataKey });
    await idbPut('meta', { k: 'lastUserId', v: uid });
    localStorage.setItem('rf_token', tok);
    localStorage.setItem('rf_email', em);
    if (nm !== undefined) localStorage.setItem('rf_name', nm || '');
    // Mirrored into IndexedDB — the service worker can't reach localStorage,
    // but needs the token to push the outbox during a Background Sync event.
    await idbPut('meta', { k: 'token', v: tok });
    await hydrateFromCache();
    setToken(tok); setEmail(em);
  }, [hydrateFromCache]);

  const postAuth = async (path, body) => {
    const res = await fetch(`/api/auth/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Failed');
    return data;
  };

  const login = useCallback(async (emailIn, password) => {
    const { authKey, wrapKey } = await deriveFromPassword(emailIn, password);
    const data = await postAuth('login', { email: emailIn, auth_key: authKey });
    let dataKey;
    try { dataKey = await unwrapDataKey(data.wrapped_key, wrapKey); }
    catch { throw new Error('Signed in, but this device could not unlock your data. Try your password again.'); }
    await finishSignIn({ ...data, dataKey });
  }, [finishSignIn]);

  // Creates the account and returns its recovery code WITHOUT signing in yet:
  // the sign-up screen shows the code first, and calls finish() once the user
  // has saved it. Signing in straight away would swap the screen out from
  // under the only moment the code is ever shown.
  const register = useCallback(async (emailIn, password, nameIn) => {
    const pw = await deriveFromPassword(emailIn, password);
    const dataKey = await newDataKey();
    const recoveryCode = newRecoveryCode();
    const rec = await deriveFromRecoveryCode(emailIn, recoveryCode);
    const data = await postAuth('register', {
      email: emailIn,
      auth_key: pw.authKey,
      wrapped_key: await wrapDataKey(dataKey, pw.wrapKey),
      recovery_auth: rec.authKey,
      recovery_wrapped_key: await wrapDataKey(dataKey, rec.wrapKey),
    });
    const cleanName = String(nameIn || '').trim().slice(0, 80) || data.email.split('@')[0];
    return {
      recoveryCode,
      finish: async () => {
        await finishSignIn({ ...data, dataKey, name: cleanName });
        await saveDoc('profile', { name: cleanName });
      },
    };
  }, [finishSignIn, saveDoc]);

  // Forgotten password: the recovery code unlocks the data key, which is then
  // locked again under the new password.
  const recoverAccount = useCallback(async (emailIn, code, newPassword) => {
    const rec = await deriveFromRecoveryCode(emailIn, code);
    const { recovery_wrapped_key } = await postAuth('recover', { email: emailIn, recovery_auth: rec.authKey });
    const dataKey = await unwrapDataKey(recovery_wrapped_key, rec.wrapKey);
    const pw = await deriveFromPassword(emailIn, newPassword);
    const data = await postAuth('recover', {
      email: emailIn, recovery_auth: rec.authKey,
      auth_key: pw.authKey, wrapped_key: await wrapDataKey(dataKey, pw.wrapKey),
    });
    await finishSignIn({ ...data, dataKey });
  }, [finishSignIn]);

  // A new recovery code, from a device that already holds the key. The old
  // code stops working the moment the server accepts this one.
  const regenerateRecoveryCode = useCallback(async () => {
    if (!keyRef.current) throw new Error('This device is not unlocked');
    const code = newRecoveryCode();
    const rec = await deriveFromRecoveryCode(email, code);
    await api('/auth/recovery', {
      method: 'PUT',
      body: JSON.stringify({ recovery_auth: rec.authKey, recovery_wrapped_key: await wrapDataKey(keyRef.current, rec.wrapKey) }),
    });
    return code;
  }, [api, email]);

  // ── linking another device by QR code ──
  // This device seals its key with a one-off pairing key and parks the sealed
  // copy on the server for two minutes. The pairing key rides only in the QR
  // code's link, after the "#", which browsers never send to a server, so the
  // server relays something it cannot open.
  const createPairingLink = useCallback(async () => {
    if (!keyRef.current) throw new Error('This device is not unlocked');
    const pairingKey = newPairingKey();
    const blob = await sealForPairing(pairingKey, { k: b64u(await exportDataKey(keyRef.current)), name });
    const { code, expires_at } = await api('/pair', { method: 'POST', body: JSON.stringify({ blob }) });
    return { url: `${window.location.origin}/pair#${code}.${pairingKey}`, expires_at };
  }, [api, name]);

  const cancelPairingLink = useCallback(() => api('/pair', { method: 'DELETE' }).catch(() => {}), [api]);

  // The new device's side: the code and pairing key come from the QR link.
  const claimPairing = useCallback(async (code, pairingKey) => {
    const res = await fetch('/api/pair/claim', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not link this device');
    let payload;
    try { payload = await openFromPairing(pairingKey, data.blob); }
    catch { throw new Error('That QR code is damaged. Show a new one and scan again.'); }
    await finishSignIn({ ...data, dataKey: await importDataKey(payload.k), name: payload.name || '' });
  }, [finishSignIn]);

  // Kept for callers that still say authenticate('login', ...).
  const authenticate = useCallback((mode, emailIn, password) => {
    if (mode !== 'login') throw new Error('Use register() to create an account');
    return login(emailIn, password);
  }, [login]);

  const saveName = useCallback(async (nameIn) => {
    await saveDoc('profile', { name: (nameIn || '').trim().slice(0, 80) });
  }, [saveDoc]);

  // Signing out forgets the key and the session. The readable copy of the
  // ledger stays on this device so signing back in is instant; it is wiped if
  // a different account signs in here.
  const logout = useCallback(() => {
    localStorage.removeItem('rf_token');
    localStorage.removeItem('rf_email');
    localStorage.removeItem('rf_name');
    keyRef.current = null;
    Promise.all([
      idbPut('meta', { k: 'token', v: null }),
      idbDelete('meta', 'dataKey'),
    ]).finally(() => window.location.reload());
  }, []);

  // Permanent: erases the account and every record server-side, then wipes
  // this device too.
  const deleteAccount = useCallback(async () => {
    await api('/auth/profile', { method: 'DELETE' });
    localStorage.removeItem('rf_token');
    localStorage.removeItem('rf_email');
    localStorage.removeItem('rf_name');
    localStorage.removeItem('rf_view');
    await idbClear('tx'); await idbClear('outbox'); await idbClear('meta');
    window.location.reload();
  }, [api]);

  // ── boot: restore session + hydrate from IndexedDB (works fully offline) ──
  useEffect(() => {
    (async () => {
      const t = localStorage.getItem('rf_token');
      const keyRow = t ? await idbGet('meta', 'dataKey').catch(() => null) : null;
      if (t && keyRow?.v) {
        keyRef.current = keyRow.v;
        uidRef.current = tokenUserId(t);
        setToken(t);
        setEmail(localStorage.getItem('rf_email') || '');
        setName(localStorage.getItem('rf_name') || '');
        idbPut('meta', { k: 'token', v: t }); // keep the SW's mirror in sync too
        // Doing this before setBooted(true), with nothing else awaited in
        // between, matters: React batches the setState calls inside it into
        // the same commit as booted flipping, so the app never renders a
        // moment where booted is true but the lists are still empty.
        await hydrateFromCache();
      } else if (t) {
        // A session with no key (site data partly cleared): nothing here can
        // be decrypted, so start again at sign-in.
        localStorage.removeItem('rf_token');
      }
      setBooted(true);
    })();
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, [hydrateFromCache]);

  // Escape hatch for a device that drifted out of sync: re-fetch everything.
  // The merge overwrites every stale local row with the server's version.
  // Deliberately does NOT clear local data first, so a failed pull can't
  // leave the device empty.
  const resync = useCallback(async () => {
    cursor.current = 0;
    await idbPut('meta', { k: 'cursor', v: 0 });
    await syncNow();
  }, [syncNow]);

  // ── near-real-time: poll while visible, sync on focus/online ──
  useEffect(() => {
    if (!token) return;
    syncNow();
    const iv = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, POLL_MS);
    const onFocus = () => syncNow();
    const onOnline = () => syncNow();
    const onOffline = () => setSyncState('offline');
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      clearInterval(iv);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [token, syncNow]);

  // ── derived helpers (always recomputed from ledger — integrity by design) ──
  const live = useCallback(() => Object.values(txsRef.current).filter((t) => !t.deleted), []);

  const totals = (list) => computeTotals(list);

  const inMonth = (t, mk = monthKey()) => monthKey(new Date(Number(t.occurred_at))) === mk;
  const catSpend = (mk = monthKey()) => {
    const map = {};
    // '(uncategorised)' rather than '' — an empty key renders as a blank
    // slice label on the dashboard donut.
    for (const t of live()) {
      if (t.type !== 'expense' || !inMonth(t, mk)) continue;
      const cat = t.category || '(uncategorised)';
      map[cat] = (map[cat] || 0) + t.amount;
    }
    return map;
  };
  const effectiveBudget = (category, mk) => {
    const b = budgets.find((x) => x.month === mk && x.category === category);
    if (!b) return null;
    let amt = Number(b.amount);
    if (b.carry_forward) {
      const [y, m] = mk.split('-').map(Number);
      const prevMk = monthKey(new Date(y, m - 2, 1));
      const prevB = budgets.find((x) => x.month === prevMk && x.category === category);
      if (prevB) {
        const prevSpent = category
          ? (catSpend(prevMk)[category] || 0)
          : totals(live().filter((t) => inMonth(t, prevMk))).exp;
        amt += Math.max(0, Number(prevB.amount) - prevSpent);
      }
    }
    return amt;
  };
  const noteHistory = () => buildNoteHistory(live());

  // Groups (e.g. "Goa Trip", "Wedding") let several entries across different
  // categories/accounts be tied to one event, so "what did the trip cost
  // altogether" has an answer. Stored in the transactions table's existing
  // `project` column — present in the schema and synced end to end already,
  // just never surfaced in the UI — so this needed no migration at all.
  //
  // A group has no ID of its own — matching is by text alone, so "Goa Trip"
  // and "goa trip" would otherwise silently fork one trip into two unrelated
  // totals purely from a casing slip. Deduped on normalizeGroup(); the
  // DISPLAY label shown is whichever casing was used most recently, since
  // that reflects what the user is currently calling it.
  // Sorted by most-recently-used first, which is also the natural order for
  // an autocomplete list of your own groups.
  const groupNames = () => {
    const last = new Map(); // normalized key -> { label, at }
    for (const t of live()) {
      const g = (t.project || '').trim();
      if (!g) continue;
      const key = normalizeGroup(g);
      const seen = last.get(key);
      if (!seen || t.occurred_at > seen.at) last.set(key, { label: g, at: t.occurred_at });
    }
    return [...last.values()].sort((a, b) => b.at - a.at).map((v) => v.label);
  };

  // ── accounts ──
  // One encrypted list, replaced whole on any add/rename/remove.
  const saveAccounts = useCallback(async (list) => {
    const seen = new Set();
    const clean = [];
    for (const raw of list) {
      const a = normalizeAccount(raw);
      if (!a.name || seen.has(a.name.toLowerCase())) continue;
      seen.add(a.name.toLowerCase());
      clean.push(a);
    }
    accountsRef.current = clean;
    await saveDoc('accounts', clean);
  }, [saveDoc]);

  // What icon an account (by name, as stored on a transaction) should use —
  // 'Other' for anything renamed/removed since the transaction was recorded.
  const accountType = (name) => accounts.find((a) => a.name === name)?.type || 'Other';

  // ── custom categories ──
  // The server only draws the icon; the category itself goes into the user's
  // encrypted category list. Returns the saved record so the caller (TxModal)
  // can select it immediately.
  const addCustomCategory = useCallback(async (nameIn) => {
    const saved = await api('/ai/category-icon', { method: 'POST', body: JSON.stringify({ name: nameIn }) });
    const next = [...categoriesRef.current.filter((c) => c.name !== saved.name), saved];
    categoriesRef.current = next;
    await saveDoc('categories', next);
    return saved;
  }, [api, saveDoc]);

  // Deleting a category can't just drop it — any transaction still tagged
  // with it would point at a category with no definition/icon, and any
  // budget for it would silently stop tracking anything. Reassign those
  // transactions to uncategorised and drop budgets for it first.
  const removeCustomCategory = useCallback(async (nameIn) => {
    const affected = Object.values(txsRef.current).filter((t) => !t.deleted && t.category === nameIn);
    for (const t of affected) {
      await saveTx({ ...t, category: '', updated_at: Date.now(), rev: (t.rev || 0) + 1 });
    }
    for (const b of budgetsRef.current.filter((x) => x.category === nameIn)) {
      deleteBudget(b.month, b.category);
    }
    const next = categoriesRef.current.filter((c) => c.name !== nameIn);
    categoriesRef.current = next;
    await saveDoc('categories', next);
    return affected.length;
  }, [saveTx, deleteBudget, saveDoc]);

  // Balance per account, derived from the ledger: income in, expense out,
  // transfers move between the two named accounts.
  const accountBalances = useCallback(
    () => computeAccountBalances(accounts, live()),
    [accounts, txs]); // eslint-disable-line react-hooks/exhaustive-deps

  // Holdings a transfer can actually reach. A holding whose name is also an
  // account name is shadowed by that account (see activeHoldings) — it stays
  // visible and editable on the Savings screen so the user can rename it, but
  // it must not claim transfers that were made between accounts.
  const realHoldings = useMemo(
    () => activeHoldings(accounts, holdings), [accounts, holdings]);
  const nameClashes = useMemo(
    () => shadowedHoldingNames(accounts, holdings), [accounts, holdings]);
  const isHoldingName = useCallback(
    (n) => realHoldings.some((h) => h.name === n), [realHoldings]);

  const holdingBalances = useCallback(
    () => computeHoldingBalances(realHoldings, live()),
    [realHoldings, txs]); // eslint-disable-line react-hooks/exhaustive-deps

  const holdingContributed = useCallback(
    () => computeHoldingContributed(realHoldings, live()),
    [realHoldings, txs]); // eslint-disable-line react-hooks/exhaustive-deps

  const netWorth = () => computeNetWorth(accounts, holdings, live());

  // Transactions reference accounts, holdings and categories by NAME, so a
  // rename that only touched the definition would orphan every entry using
  // it — the balance would reset to its opening value and the old name would
  // linger on each row. This rewrites the affected transactions as ordinary
  // versioned edits, so the change syncs like any other.
  const renameTxField = useCallback(async (field, oldName, newName) => {
    const affected = Object.values(txsRef.current).filter((t) => !t.deleted && t[field] === oldName);
    for (const t of affected) {
      await saveTx({ ...t, [field]: newName, updated_at: Date.now(), rev: (t.rev || 0) + 1 });
    }
    return affected.length;
  }, [saveTx]);

  const saveHoldings = useCallback(async (list) => {
    const seen = new Set();
    const clean = [];
    for (const raw of list) {
      const h = normalizeHolding(raw);
      if (!h.name || seen.has(h.name.toLowerCase())) continue;
      seen.add(h.name.toLowerCase());
      clean.push(h);
    }
    holdingsRef.current = clean;
    await saveDoc('holdings', clean);
  }, [saveDoc]);

  // Repoints the ledger only — it deliberately does NOT write the account
  // list. The caller is editing other fields in the same action and holds
  // the list it wants; if this saved a renamed list too, the caller's own
  // save would follow with an array captured before the rename and quietly
  // put the old name back.
  const renameAccountRefs = useCallback(async (oldName, newName) => {
    const clean = String(newName || '').trim();
    if (!clean || clean === oldName) return 0;
    const moved = await renameTxField('account', oldName, clean);
    const moved2 = await renameTxField('to_account', oldName, clean);
    return moved + moved2;
  }, [renameTxField]);

  // Ledger only, for the same reason as renameAccountRefs above.
  const renameHoldingRefs = useCallback(async (oldName, newName) => {
    const clean = String(newName || '').trim();
    if (!clean || clean === oldName) return 0;
    const moved = await renameTxField('account', oldName, clean);
    const moved2 = await renameTxField('to_account', oldName, clean);
    return moved + moved2;
  }, [renameTxField]);

  // A rename keeps the icon instead of burning another AI generation on it,
  // then repoints every entry that used the old name.
  const renameCustomCategory = useCallback(async (oldName, newName) => {
    const clean = String(newName || '').trim();
    if (!clean || clean === oldName) return 0;
    const list = categoriesRef.current;
    if (list.some((c) => c.name.toLowerCase() === clean.toLowerCase())) {
      throw new Error('A category with that name already exists');
    }
    const next = list.map((c) => (c.name === oldName ? { ...c, name: clean } : c));
    categoriesRef.current = next;
    await saveDoc('categories', next);
    return renameTxField('category', oldName, clean);
  }, [saveDoc, renameTxField]);

  // Restore from a JSON export. Deliberately a MERGE, not a wipe-and-replace:
  // the same file is used to move to a new device (where merging is a
  // restore) and to pull old data into a live account (where replacing would
  // destroy what's already there). Transactions keep their original ids and
  // timestamps so the normal last-write-wins rules decide every conflict —
  // an entry edited or deleted since the backup stays edited or deleted.
  // Accounts, holdings and categories are unioned by name with the existing
  // ones winning, so a restore can't quietly rewrite current setup.
  const importBackup = useCallback(async (data) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('That file is not a RupeeFlow backup');
    }
    const incoming = Array.isArray(data.transactions) ? data.transactions : null;
    if (!incoming) throw new Error('No transactions found in that file');

    const counts = { entries: 0, accounts: 0, holdings: 0, budgets: 0, categories: 0, skipped: 0 };

    const byName = (list) => new Set(list.map((x) => String(x.name || '').toLowerCase()));
    if (Array.isArray(data.accounts) && data.accounts.length) {
      const have = byName(accountsRef.current);
      const add = data.accounts.map(normalizeAccount)
        .filter((a) => a.name && !have.has(a.name.toLowerCase()));
      if (add.length) { await saveAccounts([...accountsRef.current, ...add]); counts.accounts = add.length; }
    }
    if (Array.isArray(data.holdings) && data.holdings.length) {
      const have = byName(holdingsRef.current);
      const add = data.holdings.map(normalizeHolding)
        .filter((h) => h.name && !have.has(h.name.toLowerCase()));
      if (add.length) { await saveHoldings([...holdingsRef.current, ...add]); counts.holdings = add.length; }
    }
    if (Array.isArray(data.categories)) {
      const have = new Set(categoriesRef.current.map((c) => c.name.toLowerCase()));
      const added = [];
      for (const c of data.categories) {
        const cname = String(c?.name || '').trim().slice(0, 60);
        if (!cname || have.has(cname.toLowerCase())) continue;
        have.add(cname.toLowerCase());
        added.push({ name: cname, icon_svg: String(c.icon_svg || ''), color: c.color || '#9ca3af' });
      }
      if (added.length) {
        const next = [...categoriesRef.current, ...added];
        categoriesRef.current = next;
        await saveDoc('categories', next);
        counts.categories = added.length;
      }
    }
    if (Array.isArray(data.budgets)) {
      for (const b of data.budgets) {
        if (!/^\d{4}-\d{2}$/.test(String(b?.month || ''))) continue;
        saveBudget({
          month: b.month, category: b.category || '',
          amount: Math.max(0, Math.round(Number(b.amount) || 0)),
          carry_forward: b.carry_forward ? 1 : 0,
        });
        counts.budgets++;
      }
    }

    for (const t of incoming) {
      const id = String(t?.id || '');
      const amount = Math.round(Number(t?.amount));
      if (!id || !Number.isFinite(amount) || amount < 0 || !['expense', 'income', 'transfer'].includes(t?.type)) {
        counts.skipped++;
        continue;
      }
      const local = txsRef.current[id];
      // Anything already here and newer stays — the backup is older by
      // definition, so it must never undo a later edit or delete.
      const incomingAt = Number(t.updated_at) || 0;
      if (local && (Number(local.updated_at) || 0) >= incomingAt) { counts.skipped++; continue; }
      await saveTx({
        id, type: t.type, amount,
        category: String(t.category ?? ''),
        note: String(t.note || ''),
        account: String(t.account || ''),
        to_account: String(t.to_account || ''),
        occurred_at: Number(t.occurred_at) || Date.now(),
        created_at: Number(t.created_at) || Date.now(),
        updated_at: incomingAt || Date.now(),
        rev: Math.max(1, Number(t.rev) || 1),
        deleted: t.deleted ? 1 : 0,
        source: ['manual', 'voice', 'receipt'].includes(t.source) ? t.source : 'manual',
      });
      counts.entries++;
    }
    await syncNow();
    return counts;
  }, [saveAccounts, saveHoldings, saveBudget, saveTx, syncNow, saveDoc]);



  // AI summary for insights/Q&A — built from real ledger data
  // Everything the AI features reason over. This used to be spending only —
  // no balances, no holdings, no debt — so the coach scored "financial
  // health" blind to savings rate and card dues, and Ask-anything genuinely
  // could not answer "how much do I have?" while the app displayed it on
  // screen. Amounts are rupees (not paise) because the model reasons about
  // them as money, and a stray 100x is the kind of error it can't catch.
  const buildSummary = (daysBack = 35) => {
    const cut = Date.now() - daysBack * 86400000;
    const all = live();
    const list = all.filter((t) => t.occurred_at >= cut);
    const mk = monthKey();
    const rup = (paise) => Math.round(Number(paise) || 0) / 100;

    const byCat = {}, byWeek = { thisWeek: 0, lastWeek: 0 };
    const weekStart = Date.now() - 7 * 86400000, prevStart = Date.now() - 14 * 86400000;
    for (const t of list) {
      if (t.type !== 'expense') continue;
      byCat[t.category] = (byCat[t.category] || 0) + t.amount / 100;
      if (t.occurred_at >= weekStart) byWeek.thisWeek += t.amount / 100;
      else if (t.occurred_at >= prevStart) byWeek.lastWeek += t.amount / 100;
    }

    const monthTx = all.filter((t) => inMonth(t));
    const mt = totals(monthTx);

    // Salaries commonly land on the last working day, so on the 1st or 2nd a
    // calendar-month income of zero is normal, not a month without pay. A
    // trailing 30-day window catches the credit whichever side of the month
    // boundary it falls on, and the last income entry is surfaced outright so
    // nothing has to infer it.
    const since30 = Date.now() - 30 * 86400000;
    const income30 = all
      .filter((t) => t.type === 'income' && t.occurred_at >= since30)
      .reduce((a, t) => a + t.amount, 0);
    const lastIncomeTx = all.filter((t) => t.type === 'income')
      .sort((a, b) => b.occurred_at - a.occurred_at)[0];

    const worth = netWorth();
    const acctBal = accountBalances();
    const hBal = holdingBalances();
    const hPut = holdingContributed();
    const holdingNames = new Set(realHoldings.map((h) => h.name));
    const accountNames = new Set(accounts.map((a) => a.name));

    // Money that left a spendable account this month without being spent —
    // invested, or moved somewhere outside the tracked accounts entirely.
    let investedPaise = 0, movedOutPaise = 0;
    for (const t of monthTx) {
      if (t.type !== 'transfer') continue;
      if (holdingNames.has(t.to_account)) investedPaise += t.amount;
      if (accountNames.has(t.account) && !accountNames.has(t.to_account)) movedOutPaise += t.amount;
    }

    // The same trailing-30-day window income uses. Pay landing on the 31st is
    // usually saved the same day, so a calendar-month figure counts the salary
    // (via income30) but not the transfer it funded — which read as "you saved
    // nothing this month" on the 1st. Both sides of the ratio have to cover
    // the same period or the rate is meaningless.
    let invested30Paise = 0;
    for (const t of all) {
      if (t.type !== 'transfer' || t.occurred_at < since30) continue;
      if (holdingNames.has(t.to_account)) invested30Paise += t.amount;
    }

    // A note seen in two or more distinct months is a commitment, not a
    // one-off — the difference between "you could cut this" and "you can't".
    const sinceMonths = Date.now() - 186 * 86400000;
    const seen = {};
    for (const t of all) {
      if (t.type !== 'expense' || !t.note || t.occurred_at < sinceMonths) continue;
      const k = normalizeNote(t.note);
      if (!k) continue;
      if (!seen[k]) seen[k] = { note: t.note.trim(), category: t.category, months: new Set(), total: 0 };
      seen[k].months.add(monthKey(new Date(Number(t.occurred_at))));
      seen[k].total += t.amount;
    }
    const recurring_commitments = Object.values(seen)
      .filter((r) => r.months.size >= 2)
      .sort((a, b) => b.total - a.total).slice(0, 8)
      .map((r) => ({
        note: r.note, category: r.category,
        months_seen: r.months.size, total_rupees: rup(r.total),
      }));

    // Per-item spend, split by month. Everything else here is pre-aggregated
    // by category, which left "what did I spend on chicken in August" flatly
    // unanswerable — the model could only see a Groceries total and would
    // correctly say so, which reads as the assistant being useless when the
    // notes were there all along. normalizeNote() collapses "chicken 1kg" and
    // "chicken 500g" onto one key, so quantity phrasing doesn't fork an item.
    // Monthly buckets (rather than one lifetime total) are what make a
    // question scoped to a named month answerable.
    const itemAgg = {};
    for (const t of list) {
      if (t.type !== 'expense' || !t.note) continue;
      const k = normalizeNote(t.note);
      if (!k) continue;
      if (!itemAgg[k]) itemAgg[k] = { label: t.note.trim(), category: t.category, total: 0, count: 0, months: {}, last: 0 };
      const it = itemAgg[k];
      it.total += t.amount; it.count++;
      const m = monthKey(new Date(Number(t.occurred_at)));
      it.months[m] = (it.months[m] || 0) + t.amount;
      // most recent spelling wins the label, matching how groups are handled
      if (t.occurred_at > it.last) { it.last = t.occurred_at; it.label = t.note.trim(); it.category = t.category; }
    }
    const items = Object.values(itemAgg)
      .sort((a, b) => b.total - a.total).slice(0, 40)
      .map((it) => ({
        item: it.label, category: it.category,
        times: it.count, total_rupees: rup(it.total),
        by_month_rupees: Object.fromEntries(
          Object.entries(it.months).sort(([a], [b]) => a.localeCompare(b)).map(([m, v]) => [m, rup(v)])),
      }));

    const daysAgo = (ts) => (ts ? Math.round((Date.now() - ts) / 86400000) : null);

    // Groups tie several entries to one event ("Goa Trip") across whatever
    // categories/accounts they actually used, so "what did the trip cost
    // altogether" has an answer a single category never could. Full history,
    // not the daysBack-trimmed `list` — a trip predating the window (or
    // spanning past it) should still total correctly when asked about later.
    // Keyed by normalizeGroup() so a casing difference can't fork one trip's
    // total into two — see the comment on groupNames() for why.
    const groupTotals = {};
    for (const t of all) {
      const g = (t.project || '').trim();
      if (!g || t.type !== 'expense') continue;
      const key = normalizeGroup(g);
      if (!groupTotals[key]) groupTotals[key] = { label: g, total: 0, count: 0, first: t.occurred_at, last: t.occurred_at };
      const gr = groupTotals[key];
      gr.total += t.amount; gr.count++;
      if (t.occurred_at < gr.first) gr.first = t.occurred_at;
      if (t.occurred_at > gr.last) { gr.last = t.occurred_at; gr.label = g; } // most recent casing wins the label
    }
    const groups = Object.values(groupTotals)
      .sort((a, b) => b.total - a.total).slice(0, 12)
      .map((g) => ({
        name: g.label, entries: g.count, total_rupees: rup(g.total),
        from: new Date(g.first).toISOString().slice(0, 10),
        to: new Date(g.last).toISOString().slice(0, 10),
      }));

    return {
      month_income_rupees: rup(mt.inc), month_expense_rupees: rup(mt.exp),
      spend_by_category_rupees: byCat,
      week_compare_rupees: byWeek,
      budgets: budgets.filter((b) => b.month === mk).map((b) => ({
        category: b.category || 'overall', budget_rupees: Number(b.amount) / 100,
      })),
      biggest_recent_expenses: list.filter((t) => t.type === 'expense')
        .sort((a, b) => b.amount - a.amount).slice(0, 5)
        .map((t) => ({ note: t.note || t.category, category: t.category, rupees: rup(t.amount) })),
      entry_count: list.length,

      net_worth_rupees: {
        spendable: rup(worth.spendable),
        invested: rup(worth.invested),
        card_dues: rup(worth.dues),
        // Omitting this made the four figures fail to add up, and the coach
        // would "correct" the discrepancy by inventing an explanation.
        owed_to_you: rup(worth.owed),
        total: rup(worth.total),
      },
      accounts: accounts.map((a) => {
        const bal = acctBal[a.name] || 0;
        const row = { name: a.name, type: a.type, balance_rupees: rup(bal) };
        if (a.type === 'Credit Card') {
          row.owed_rupees = rup(Math.max(0, -bal));
          if (a.limit_amount > 0) {
            row.limit_rupees = rup(a.limit_amount);
            row.utilisation_pct = Math.round((Math.max(0, -bal) / a.limit_amount) * 100);
          }
        }
        return row;
      }),
      holdings: holdings.map((h) => {
        const value = hBal[h.name] || 0, put = hPut[h.name] || 0;
        const gain = h.valued_at ? value - put : 0;
        return {
          name: h.name, kind: h.kind,
          value_rupees: rup(value), contributed_rupees: rup(put),
          gain_rupees: rup(gain),
          gain_pct: h.valued_at && put > 0 ? Math.round((gain / put) * 1000) / 10 : null,
          // How stale the value is, so the model can flag it instead of
          // quoting a months-old figure as current fact.
          valued_days_ago: daysAgo(h.valued_at),
        };
      }),
      month_invested_rupees: rup(investedPaise),
      invested_last_30d_rupees: rup(invested30Paise),
      month_transfers_out_rupees: rup(movedOutPaise),
      income_last_30d_rupees: rup(income30),
      last_income: lastIncomeTx ? {
        rupees: rup(lastIncomeTx.amount),
        category: lastIncomeTx.category,
        note: lastIncomeTx.note || lastIncomeTx.category,
        days_ago: Math.round((Date.now() - Number(lastIncomeTx.occurred_at)) / 86400000),
      } : null,
      // Measured against the trailing window, so a month-end payday doesn't
      // make this read as null (or absurd) for the first days of a month.
      savings_rate_pct: income30 > 0 ? Math.round((invested30Paise / income30) * 1000) / 10 : null,
      recurring_commitments,
      groups,
      items,
      // The window the item/category figures cover, so a question about a
      // month outside it gets "that's before your data here" instead of a
      // confidently wrong zero.
      covers_from: new Date(cut).toISOString().slice(0, 10),
      covers_to: new Date().toISOString().slice(0, 10),
    };
  };

  // The assistant, without the ledger leaving the device. The question goes
  // up and comes back as a query; the query runs here, on this device's own
  // copy; only its result rows go back up to be put into words. Questions a
  // query can't answer (balances, net worth) use the on-device summary.
  // If anything in the query path fails, the summary answer is the fallback.
  const askAI = useCallback(async (question) => {
    const today = localDay();
    const summary = buildSummary(120);
    const ledger = live();
    // The categories actually in use, most used first, so the model can
    // narrow "chicken" to the grocery kind rather than the restaurant kind.
    const used = {};
    for (const t of ledger) if (t.category) used[t.category] = (used[t.category] || 0) + 1;
    const categories = Object.keys(used).sort((a, b) => used[b] - used[a]).slice(0, 40);

    let rows = null;
    try {
      const { sql } = await api('/ai/ask', {
        method: 'POST', body: JSON.stringify({ stage: 'plan', question, today, categories }),
      });
      if (sql) {
        const { runLocalQuery } = await import('./localSql');
        rows = await runLocalQuery(sql, ledger);
      }
    } catch { rows = null; }

    const { answer } = await api('/ai/ask', {
      method: 'POST',
      body: JSON.stringify({ question, summary, today, ...(rows ? { rows } : {}) }),
    });
    return answer;
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  const value = {
    token, email, name, booted, txs, budgets, accounts, holdings, realHoldings, nameClashes, isHoldingName, customCategories, syncState, lastSync, firstSyncDone, toastMsg,
    api, toast, syncNow, resync, importBackup, saveTx, saveBudget, deleteBudget, saveAccounts, authenticate, saveName, logout, deleteAccount,
    login, register, recoverAccount, regenerateRecoveryCode, createPairingLink, cancelPairingLink, claimPairing, askAI,
    live, totals, inMonth, catSpend, effectiveBudget, noteHistory, groupNames, accountBalances, holdingBalances, holdingContributed, netWorth, saveHoldings, accountType, buildSummary,
    renameAccountRefs, renameHoldingRefs, renameCustomCategory,
    addCustomCategory, removeCustomCategory,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
