// Thin IndexedDB wrapper: the device's own readable copy of the ledger, the
// outbox of already-encrypted records waiting to sync, and meta (settings,
// the sync cursor, and the data key).
//
// Version 2 is the move to end-to-end encryption. The upgrade drops whatever
// version 1 held rather than migrating it: that data belonged to accounts on
// the old, readable server, which no longer exist.
// Keep DB_VERSION in step with public/sw.js, which opens the same database.
export const DB_VERSION = 2;
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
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
  return dbPromise;
}

export async function idbPut(store, val) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).put(val);
    t.oncomplete = res; t.onerror = () => rej(t.error);
  });
}

export async function idbAll(store) {
  const db = await open();
  return new Promise((res) => {
    const r = db.transaction(store).objectStore(store).getAll();
    r.onsuccess = () => res(r.result || []);
  });
}

export async function idbDelete(store, key) {
  const db = await open();
  return new Promise((res) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).delete(key);
    t.oncomplete = res;
  });
}

export async function idbClear(store) {
  const db = await open();
  return new Promise((res) => {
    const t = db.transaction(store, 'readwrite');
    t.objectStore(store).clear();
    t.oncomplete = res;
  });
}

export async function idbGet(store, key) {
  const db = await open();
  return new Promise((res) => {
    const r = db.transaction(store).objectStore(store).get(key);
    r.onsuccess = () => res(r.result);
    r.onerror = () => res(undefined);
  });
}

// Deletes a record only if it is still the one that was read earlier — so an
// outbox entry rewritten while a push was in flight survives to the next
// push, instead of being cleared along with the version that was sent.
export async function idbDeleteIf(store, key, stillSame) {
  const db = await open();
  return new Promise((res) => {
    const t = db.transaction(store, 'readwrite');
    const os = t.objectStore(store);
    const r = os.get(key);
    r.onsuccess = () => { if (r.result && stillSame(r.result)) os.delete(key); };
    t.oncomplete = res; t.onerror = res;
  });
}
