// The encryption every stored record goes through. These run on Node's own
// WebCrypto, the same API the browser uses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveFromPassword, deriveFromRecoveryCode, newRecoveryCode, normalizeRecoveryCode,
  newDataKey, exportDataKey, wrapDataKey, unwrapDataKey, encryptRecord, decryptRecord,
  newPairingKey, sealForPairing, openFromPairing,
} from '../src/lib/vault.mjs';

// Fewer rounds than production purely to keep the suite fast; the maths is
// identical.
const ITER = 1000;

test('password: same email and password give the same keys on any device', async () => {
  const a = await deriveFromPassword('Me@Example.com ', 'Secret123', ITER);
  const b = await deriveFromPassword('me@example.com', 'Secret123', ITER);
  assert.equal(a.authKey, b.authKey);
  const dk = await newDataKey();
  const locked = await wrapDataKey(dk, a.wrapKey);
  const back = await unwrapDataKey(locked, b.wrapKey);
  assert.deepEqual(await exportDataKey(back), await exportDataKey(dk));
});

test('password: the login proof is not the unlock key', async () => {
  const { authKey, wrapKey } = await deriveFromPassword('a@b.co', 'Secret123', ITER);
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw',
    await globalThis.crypto.subtle.importKey('raw',
      Uint8Array.from(atob(authKey.replace(/-/g, '+').replace(/_/g, '/') + '='), (c) => c.charCodeAt(0)),
      { name: 'AES-GCM' }, true, ['encrypt'])));
  // A server holding the proof can't use it as the unlock key.
  const dk = await newDataKey();
  const locked = await wrapDataKey(dk, wrapKey);
  const fake = await globalThis.crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['decrypt']);
  await assert.rejects(unwrapDataKey(locked, fake));
});

test('password: a wrong password cannot unlock the data key', async () => {
  const right = await deriveFromPassword('a@b.co', 'Secret123', ITER);
  const wrong = await deriveFromPassword('a@b.co', 'Secret124', ITER);
  assert.notEqual(right.authKey, wrong.authKey);
  const locked = await wrapDataKey(await newDataKey(), right.wrapKey);
  await assert.rejects(unwrapDataKey(locked, wrong.wrapKey));
});

test('recovery code: round-trips, and tolerates how people copy it back', async () => {
  const code = newRecoveryCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{5}-){7}[0-9A-HJKMNP-TV-Z]{5}$/);
  const sloppy = code.toLowerCase().replace(/-/g, ' ');
  assert.equal(normalizeRecoveryCode(sloppy), code.replace(/-/g, ''));
  const a = await deriveFromRecoveryCode('a@b.co', code);
  const b = await deriveFromRecoveryCode('A@B.co', sloppy);
  assert.equal(a.authKey, b.authKey);
  const dk = await newDataKey();
  const back = await unwrapDataKey(await wrapDataKey(dk, a.wrapKey), b.wrapKey);
  assert.deepEqual(await exportDataKey(back), await exportDataKey(dk));
});

test('recovery code: an incomplete code is refused, not guessed at', async () => {
  assert.equal(normalizeRecoveryCode('ABCDE-12345'), null);
  await assert.rejects(deriveFromRecoveryCode('a@b.co', 'ABCDE'));
});

test('records: open only in the slot they were sealed for', async () => {
  const dk = await newDataKey();
  const tx = { id: 't1', amount: 12550, note: 'chicken' };
  const blob = await encryptRecord(dk, 'user-1', 'tx', 't1', tx);
  assert.ok(!blob.includes('chicken'));
  assert.deepEqual(await decryptRecord(dk, 'user-1', 'tx', 't1', blob), tx);
  // Moved to another record, or to another user, it no longer decrypts.
  await assert.rejects(decryptRecord(dk, 'user-1', 'tx', 't2', blob));
  await assert.rejects(decryptRecord(dk, 'user-2', 'tx', 't1', blob));
  // And any change to the stored bytes is caught.
  const tampered = blob.slice(0, -4) + (blob.endsWith('A') ? 'BBBB' : 'AAAA');
  await assert.rejects(decryptRecord(dk, 'user-1', 'tx', 't1', tampered));
});

test('records: the same value encrypts differently every time', async () => {
  const dk = await newDataKey();
  const a = await encryptRecord(dk, 'u', 'doc', 'accounts', [1]);
  const b = await encryptRecord(dk, 'u', 'doc', 'accounts', [1]);
  assert.notEqual(a, b);
});

test('pairing: only the holder of the QR key can open the hand-off', async () => {
  const key = newPairingKey();
  const blob = await sealForPairing(key, { k: 'secret-key-bytes' });
  assert.deepEqual(await openFromPairing(key, blob), { k: 'secret-key-bytes' });
  await assert.rejects(openFromPairing(newPairingKey(), blob));
});
