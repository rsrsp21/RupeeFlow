// RupeeFlow service worker — offline-first for the Next.js app shell.
// Runtime caching: pages network-first (cache fallback), static assets
// stale-while-revalidate, CDN libs cache-first. API calls skip the SW —
// the app itself queues mutations in IndexedDB while offline.
const CACHE = 'rupeeflow-next-v8';

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE)
            // Every screen is its own route now, so each needs its own shell —
      // falling all of them back to '/' offline would serve the dashboard's
      // markup under, say, /ledger and hydrate against the wrong page.
      .then((c) => c.addAll([
        '/', '/ledger', '/money', '/budgets', '/insights', '/settings',
        '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png',
      ]))
      .catch(() => {})   // a missing optional asset must not block install
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Share Target (POST multipart, see manifest.webmanifest): another app
  // shared text and/or a receipt photo into us. Stash it in IndexedDB and
  // redirect to the app, which picks it up on boot.
  if (e.request.method === 'POST' && url.pathname === '/share-target') {
    e.respondWith((async () => {
      try {
        const form = await e.request.formData();
        const text = ['share_title', 'share_text', 'share_url']
          .map((k) => form.get(k)).filter(Boolean).join(' ').trim();
        const image = form.getAll('share_files').find((f) => f && f.size && f.type.startsWith('image/'));
        const db = await idbOpen();
        await idbPut(db, 'meta', { k: 'shared', v: { text, image: image || null, at: Date.now() } });
      } catch {}
      return Response.redirect(new URL('/?share=1', self.location.origin).href, 303);
    })());
    return;
  }

  if (e.request.method !== 'GET') return;
  if (url.pathname.startsWith('/api/')) return;

  // CDN (jsPDF etc.): cache-first after first load
  if (url.origin !== location.origin) {
    e.respondWith(
      caches.match(e.request).then((hit) => hit ||
        fetch(e.request).then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
          return res;
        }))
    );
    return;
  }

  // Page navigations: network-first, fall back to cached shell when offline
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).then((res) => {
        const copy = res.clone();
        // Cache under the requested path, not always '/', so each route keeps
        // its own shell.
        caches.open(CACHE).then((c) => c.put(new URL(e.request.url).pathname, copy));
        return res;
      }).catch(() => caches.match(new URL(e.request.url).pathname).then((hit) => hit || caches.match('/')))
    );
    return;
  }

  // React Server Component payloads (Next fetches these as `?_rsc=…` on every
  // client navigation). Network-first, never stale-while-revalidate: serving
  // a stale payload makes the router bail out to a full page reload, the
  // exact sluggishness caching was meant to avoid. Keeping a copy still
  // matters though — without one, navigating offline fails the fetch and
  // falls back to a hard reload per screen, remounting the store each time.
  if (url.searchParams.has('_rsc')) {
    e.respondWith(
      fetch(e.request).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      }).catch(() => caches.match(e.request))
    );
    return;
  }

  // Static assets (_next/static is content-hashed → safe to cache hard)
  e.respondWith(
    caches.match(e.request).then((hit) => {
      const net = fetch(e.request).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

// ── Background Sync: push the offline outbox even if the app got closed
// before reconnecting. Mirrors just enough of lib/client/idb.js's schema
// (plain vanilla IndexedDB — this file isn't bundled, so no ES imports) to
// read the auth token and the queued records, and to clear them on success.
// Outbox records are encrypted when they're queued, so this never needs, or
// touches, the key.
// Version and stores must match DB_VERSION in src/lib/client/idb.js. If the
// worker happens to open the database before the page ever has, it creates
// the same empty stores, so the page finds what it expects.
const DB_VERSION = 2;
function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('rupeeflow', DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of [...db.objectStoreNames]) db.deleteObjectStore(name);
      db.createObjectStore('tx', { keyPath: 'id' });
      db.createObjectStore('outbox', { keyPath: 'id' });
      db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function idbGetAll(db, store) {
  return new Promise((resolve) => {
    const r = db.transaction(store).objectStore(store).getAll();
    r.onsuccess = () => resolve(r.result || []);
  });
}
function idbClearStore(db, store) {
  return new Promise((resolve) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).clear();
    t.oncomplete = resolve;
  });
}
function idbPut(db, store, val) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(val);
    t.oncomplete = resolve; t.onerror = () => reject(t.error);
  });
}

function idbDeleteIfSame(db, store, item) {
  return new Promise((resolve) => {
    const t = db.transaction(store, 'readwrite');
    const os = t.objectStore(store);
    const r = os.get(item.id);
    r.onsuccess = () => { if (r.result && r.result.blob === item.blob) os.delete(item.id); };
    t.oncomplete = resolve; t.onerror = resolve;
  });
}

async function pushOutbox() {
  const db = await idbOpen();
  const [metas, outbox] = await Promise.all([idbGetAll(db, 'meta'), idbGetAll(db, 'outbox')]);
  const token = metas.find((m) => m.k === 'token')?.v;
  if (!token || !outbox.length) return;

  for (let i = 0; i < outbox.length; i += 200) {
    const chunk = outbox.slice(i, i + 200);
    const res = await fetch('/api/sync/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        records: chunk.map((o) => ({ kind: o.kind, id: o.rid, blob: o.blob, updated_at: o.updated_at, rev: o.rev })),
      }),
    });
    if (!res.ok) throw new Error(`sync failed: ${res.status}`); // rejecting re-queues the sync for a later retry
    // Only what was sent: an entry rewritten meanwhile goes out next time.
    for (const o of chunk) await idbDeleteIfSame(db, 'outbox', o);
  }
}

self.addEventListener('sync', (e) => {
  if (e.tag === 'sync-outbox') e.waitUntil(pushOutbox());
});

// ── Push notifications ───────────────────────────────────────────────────
//
// The server can't read anyone's data, so a push carries only which daily
// slot fired, the user's notification settings, and whether anything synced
// today. The message itself is written here, from this device's own readable
// copy of the ledger in IndexedDB — figures in a notification never pass
// through the server.

const DAY_MS = 24 * 60 * 60 * 1000;
const rupees = (paise) => `₹${Math.round(paise / 100).toLocaleString('en-IN')}`;

// Deterministic per user+day, not Math.random(): the same slot firing twice
// in one day lands on the same line rather than a different one each time.
function pickLine(seed, pool) {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return pool[Math.abs(h) % pool.length];
}

// {amt} is replaced with a formatted rupee figure after a line is picked.
function fill(line, amt) { return line.replace('{amt}', amt); }

const MORNING_LINES = {
  // Yesterday had real spending — the normal case.
  spent: [
    'Yesterday in numbers: {amt} spent. Let’s see what today brings.',
    '{amt} went out yesterday. Fresh day, fresh ledger.',
    'Closing the books on yesterday: {amt}. On to today.',
    'Yesterday’s total: {amt}. Tap in for the full breakdown.',
  ],
  // Nothing logged at all yesterday.
  quiet: [
    'Nothing logged yesterday — a clean slate, or one to catch up on?',
    'A no-spend day yesterday, at least on paper. Nice.',
    'Yesterday’s ledger is empty. Starting today fresh either way.',
  ],
};

const EVENING_LINES = {
  // Something was logged today.
  summary: [
    'Today’s tally: {amt}. See where it went.',
    'You logged {amt} today. Take a look before the day wraps up.',
    '{amt} on the books today. One tap for the full picture.',
    'Day’s spending so far: {amt}. Worth a quick glance.',
  ],
  // Nothing logged yet, first nudge of the day.
  missed: [
    'Nothing logged today yet — a few seconds is all it takes.',
    'Your ledger’s waiting on today’s entries. Quick catch-up?',
    'Haven’t heard from you today. What did the day actually cost?',
    'Today’s a blank page so far. Fill it in before you forget.',
  ],
};

const LATE_LINES = [
  'Still nothing logged today. One last chance before it becomes tomorrow’s problem.',
  'The day’s almost done and the ledger’s still empty. Quick, before you forget everything.',
  'Last call — log today before it blurs into "I don’t even remember."',
  'One more chance to log today. Future you will thank present you.',
];

const AFTERNOON_LINES = {
  // Afternoon, nothing logged yet today.
  quiet: [
    'Suspiciously quiet today. Either you’re broke already or you’re "forgetting" again.',
    'Zero entries so far. Bold strategy — let’s see how it pans out by tonight.',
    'Not one rupee logged today. We both know that’s not actually true.',
    'Radio silence since midnight. Your wallet, however, has probably been busy.',
  ],
  // Logged something, comfortably under your usual daily pace.
  light: [
    'Look at you, being responsible. Who are you and what have you done with your card?',
    'Under your usual pace today. Suspicious levels of self-control detected.',
    'Quiet spending day. Either great discipline or you just haven’t left the house yet.',
  ],
  // Logged something, roughly around your usual daily pace.
  onPace: [
    'Right on your usual pace. Consistency is a virtue, apparently, even in overspending.',
    'Tracking exactly like every other day. Predictable. Almost impressively so.',
  ],
  // Already past your usual FULL DAY average, and it's not even evening.
  over: [
    'Already past your typical full-day spend — and there’s still half the day left. Ambitious.',
    'You’ve out-spent an average entire day before lunch was even a memory. Bold.',
    'Today is apparently trying to break records. Not the good kind.',
  ],
};

const pad2 = (n) => String(n).padStart(2, '0');
const monthKeyOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;

async function localLedger() {
  const db = await idbOpen();
  const [txs, metas] = await Promise.all([idbGetAll(db, 'tx'), idbGetAll(db, 'meta')]);
  const live = txs.filter((t) => t && !t.deleted);
  const budgets = metas.find((m) => m.k === 'doc:budgets')?.v?.v || [];
  const uid = metas.find((m) => m.k === 'lastUserId')?.v || 'me';
  return { live, budgets, uid };
}

function spendBetween(live, from, to) {
  let sum = 0;
  for (const t of live) {
    const at = Number(t.occurred_at);
    if (t.type === 'expense' && at >= from && at < to) sum += Number(t.amount) || 0;
  }
  return sum;
}

// Every notification this push should produce, as [title, options] pairs.
async function composeSlot({ slot, prefs = {}, active }) {
  const { live, budgets, uid } = await localLedger();
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dateKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
  const seed = (s) => `${uid}:${dateKey}:${s}`;
  const out = [];
  const add = (title, body, tag, url) => out.push([title, { body, tag, data: { url } }]);
  const loggedToday = active || live.some((t) => Number(t.created_at) >= dayStart);
  const today = spendBetween(live, dayStart, dayStart + DAY_MS);

  if (slot === 'morning' && prefs.summary !== false) {
    const amt = spendBetween(live, dayStart - DAY_MS, dayStart);
    add('Yesterday', amt > 0
      ? fill(pickLine(seed('morning'), MORNING_LINES.spent), rupees(amt))
      : pickLine(seed('morning'), MORNING_LINES.quiet), 'yesterday-recap', '/ledger');
  }

  if (slot === 'afternoon' && prefs.missed !== false) {
    // Against this person's own trailing 14-day daily average, so "over"
    // means unusual for them, not just big.
    const avg = spendBetween(live, dayStart - 14 * DAY_MS, dayStart) / 14;
    const bucket = today <= 0 ? 'quiet' : avg <= 0 ? 'onPace'
      : today < avg * 0.5 ? 'light' : today <= avg ? 'onPace' : 'over';
    add(bucket === 'over' ? 'Uh oh' : 'Afternoon check-in',
      pickLine(seed('afternoon'), AFTERNOON_LINES[bucket]), 'afternoon-checkin', '/ledger');
  }

  if (slot === 'evening') {
    const mk = monthKeyOf(now);
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1).getTime();

    if (prefs.budget !== false) {
      const byCat = {}; let total = 0;
      for (const t of live) {
        const at = Number(t.occurred_at);
        if (t.type !== 'expense' || at < monthStart || at >= monthEnd) continue;
        byCat[t.category || ''] = (byCat[t.category || ''] || 0) + (Number(t.amount) || 0);
        total += Number(t.amount) || 0;
      }
      const breach = budgets.filter((b) => b.month === mk).map((b) => {
        const spent = b.category ? (byCat[b.category] || 0) : total;
        return { label: b.category || 'Monthly budget', budget: Number(b.amount) || 0, spent };
      }).find((b) => b.budget > 0 && b.spent > b.budget);
      if (breach) {
        add(`Over budget: ${breach.label}`,
          `You're ${rupees(breach.spent - breach.budget)} past your ${rupees(breach.budget)} budget this month.`,
          'budget-alert', '/budgets');
      }
    }
    if (now.getDate() === 15 && prefs.midmonth !== false) {
      const spent = spendBetween(live, monthStart, monthEnd);
      if (spent > 0) add('Mid-Month Check', `Halfway through the month! You've spent ${rupees(spent)} so far.`, 'midmonth-check', '/insights');
    }
    if (now.getDay() === 0 && prefs.weekly !== false) {
      const week = spendBetween(live, dayStart - 7 * DAY_MS, dayStart);
      if (week > 0) add('Weekly Review', `You spent ${rupees(week)} in the last 7 days. Tap to review.`, 'weekly-review', '/insights');
    }
    if (today > 0) {
      if (prefs.summary !== false) {
        add('Daily Summary', fill(pickLine(seed('evening'), EVENING_LINES.summary), rupees(today)), 'daily-summary', '/ledger');
      }
    } else if (prefs.missed !== false && !loggedToday) {
      add('Log today’s expenses', pickLine(seed('evening'), EVENING_LINES.missed), 'daily-reminder', '/?action=add');
    }
  }

  if (slot === 'late' && prefs.missed !== false && !loggedToday && today === 0) {
    add('Last call for today', pickLine(seed('late'), LATE_LINES), 'daily-reminder-late', '/?action=add');
  }
  return out;
}

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { body: e.data && e.data.text() }; }
  const opts = { icon: '/icon-192.png', badge: '/icon-192.png' };
  e.waitUntil((async () => {
    let list = [];
    if (data.slot) {
      try { list = await composeSlot(data); } catch { list = []; }
    } else if (data.title || data.body) {
      list = [[data.title || 'RupeeFlow', { body: data.body || '', tag: data.tag || 'rupeeflow', data: { url: data.url || '/' } }]];
    }
    // Every push must show something, or the browser shows its own generic
    // notice instead. The server already skips slots with nothing to say, so
    // this only covers a device whose local data disagrees with it.
    if (!list.length) list = [['RupeeFlow', { body: 'Tap to see today in your ledger.', tag: 'rupeeflow', data: { url: '/ledger' } }]];
    // Same tag replaces, never stacks duplicates.
    await Promise.all(list.map(([title, o]) => self.registration.showNotification(title, { ...opts, ...o })));
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const target = e.notification.data && e.notification.data.url ? e.notification.data.url : '/';
  e.waitUntil((async () => {
    const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of clients) {
      if ('focus' in c) { try { await c.navigate(target); } catch {} return c.focus(); }
    }
    return self.clients.openWindow(target);
  })());
});

// ── Windows 11 widget (see `widgets` in the manifest) ────────────────────
//
// The Widgets Board asks the service worker to fill the Adaptive Card, so
// without these handlers a widget installs and then renders nothing at all.
// Four events matter: install and resume (populate it), periodic refresh
// (keep it current), and click (open the app).
//
// The figure comes from this device's own copy of the ledger, not the
// server: the server only holds encrypted data and has no figure to give.
// That also means it counts entries still waiting to sync.
async function renderWidget(widget) {
  if (!widget || !self.widgets) return;
  let payload = null;
  try {
    const db = await idbOpen();
    const token = (await idbGetAll(db, 'meta')).find((m) => m.k === 'token')?.v;
    if (token) {
      const { live } = await localLedger();
      const now = new Date();
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const todays = live.filter((t) => t.type === 'expense' && Number(t.occurred_at) >= start && Number(t.occurred_at) < start + DAY_MS);
      const paise = todays.reduce((a, t) => a + (Number(t.amount) || 0), 0);
      const n = todays.length;
      payload = {
        spentToday: rupees(paise),
        subtitle: n === 0 ? 'Nothing logged yet' : `${n} ${n === 1 ? 'entry' : 'entries'}`,
        paise, entries: n,
      };
    }
  } catch {
    payload = null; // signed out, or no local db yet
  }
  // A placeholder rather than a stale figure: a number with no way to tell
  // how old it is would be worse than an honest dash.
  const data = payload || { spentToday: '—', subtitle: 'Open RupeeFlow to sync' };
  try {
    const template = await (await fetch(widget.definition.msAcTemplate)).text();
    await self.widgets.updateByTag(widget.definition.tag, {
      template,
      data: JSON.stringify(data),
    });
  } catch { /* the board may have removed it since */ }
}

self.addEventListener('widgetinstall', (e) => {
  e.waitUntil(renderWidget(e.widget));
});
// Fires when the board is reopened — the card may have been evicted from
// memory, so it has to be filled again rather than assumed still present.
self.addEventListener('widgetresume', (e) => {
  e.waitUntil(renderWidget(e.widget));
});
self.addEventListener('periodicsync', (e) => {
  if (e.tag !== 'rupeeflow-today') return;
  e.waitUntil((async () => {
    const widget = await self.widgets?.getByTag?.('rupeeflow-today');
    if (widget) await renderWidget(widget);
  })());
});
self.addEventListener('widgetclick', (e) => {
  // Actions on the card are Action.OpenUrl, which the host opens itself; this
  // covers a click on the card body.
  e.waitUntil(self.clients.openWindow('/'));
});
