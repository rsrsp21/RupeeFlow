// End-to-end encryption for everything a user stores.
//
// The server only ever holds ciphertext it cannot open. Every key that can
// decrypt anything is made on the user's device and never sent anywhere:
//
//   password ──PBKDF2──▶ master ──HKDF──▶ authKey   sent at login; the server
//                                │                  only checks it, and it
//                                │                  cannot be turned back into
//                                │                  the other key
//                                └─HKDF──▶ wrapKey  stays on the device;
//                                                   unlocks the data key
//
//   dataKey   random, made once at signup, encrypts every record. The server
//             stores two locked copies of it: one locked with wrapKey (the
//             password) and one with the recovery code. It can open neither.
//
// So a new device needs only the email and password (or the recovery code, or
// a QR code from a device that is already signed in) to rebuild the same key.
//
// Plain WebCrypto, no dependencies, and no browser-only APIs, so the same file
// runs in the browser and in the Node test runner.

const subtle = globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();

// OWASP's current figure for PBKDF2-SHA256. Roughly half a second on a phone,
// once per sign-in; it is what makes guessing passwords from a stolen
// database slow.
export const PBKDF2_ITERATIONS = 600_000;
const FORMAT = 'v1';

// ── encoding ──
export function b64u(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unb64u(str) {
  const s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

// ── key derivation ──
// The salt comes from the email, not from the server, so signing in needs no
// extra round trip to fetch one, and the server cannot hand out a fake salt.
// Lower-cased and trimmed so "Me@x.com " and "me@x.com" derive the same keys.
async function emailSalt(email) {
  const norm = String(email || '').trim().toLowerCase();
  return new Uint8Array(await subtle.digest('SHA-256', te.encode(`rupeeflow:${norm}`)));
}

async function hkdfBytes(ikm, info, salt = new Uint8Array(0)) {
  const base = await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: te.encode(info) }, base, 256));
}

const aesKey = (raw, extractable = false) =>
  subtle.importKey('raw', raw, { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);

// From email + password: the login proof (a string, safe to send) and the
// key that opens the locked data key (never leaves the device).
export async function deriveFromPassword(email, password, iterations = PBKDF2_ITERATIONS) {
  const base = await subtle.importKey('raw', te.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  const master = new Uint8Array(await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: await emailSalt(email), iterations }, base, 256));
  return {
    authKey: b64u(await hkdfBytes(master, 'rupeeflow auth')),
    wrapKey: await aesKey(await hkdfBytes(master, 'rupeeflow wrap')),
  };
}

// ── recovery code ──
// 25 random bytes shown as 40 characters in groups of five. Crockford base32
// leaves out I, L, O and U, so nothing on paper reads as two different
// characters, and a mistyped one is caught rather than silently wrong.
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newRecoveryCode() {
  const bytes = random(25);
  let bits = 0, value = 0, out = '';
  for (const b of bytes) {
    value = (value << 8) | b; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  return out.match(/.{5}/g).join('-');
}

// Accepts the code however it was copied back: any case, with or without
// dashes and spaces, and with the letters people commonly confuse for digits.
export function normalizeRecoveryCode(code) {
  const s = String(code || '').toUpperCase()
    .replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  if (!/^[0-9A-HJKMNP-TV-Z]{40}$/.test(s)) return null;
  return s;
}

function recoveryBytes(code) {
  const s = normalizeRecoveryCode(code);
  if (!s) throw new Error('That recovery code is not complete. It has 40 letters and numbers.');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return new Uint8Array(out);
}

// The code is already 200 random bits, so it needs no slow stretching the way
// a password does; HKDF only separates the login proof from the unlock key.
export async function deriveFromRecoveryCode(email, code) {
  const ikm = recoveryBytes(code);
  const salt = await emailSalt(email);
  return {
    authKey: b64u(await hkdfBytes(ikm, 'rupeeflow recovery auth', salt)),
    wrapKey: await aesKey(await hkdfBytes(ikm, 'rupeeflow recovery wrap', salt)),
  };
}

// ── the data key ──
// Extractable, because a signed-in device has to be able to hand it to a new
// one over a QR code. It only ever leaves the device inside another layer of
// encryption.
export async function newDataKey() {
  return aesKey(random(32), true);
}
export async function exportDataKey(key) {
  return new Uint8Array(await subtle.exportKey('raw', key));
}
export async function importDataKey(raw) {
  return aesKey(raw instanceof Uint8Array ? raw : unb64u(raw), true);
}

// ── sealing ──
// AES-GCM with a fresh 12-byte nonce per message. The "context" string is
// bound in as associated data, so a blob only opens in the slot it was made
// for: the server cannot move one user's record onto another, or swap two
// records, without decryption failing.
async function seal(key, bytes, context) {
  const iv = random(12);
  const ct = new Uint8Array(await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode(context) }, key, bytes));
  const packed = new Uint8Array(iv.length + ct.length);
  packed.set(iv); packed.set(ct, iv.length);
  return `${FORMAT}.${b64u(packed)}`;
}

async function open(key, blob, context) {
  const [ver, body] = String(blob || '').split('.');
  if (ver !== FORMAT || !body) throw new Error('Unknown encrypted format');
  const packed = unb64u(body);
  try {
    return new Uint8Array(await subtle.decrypt(
      { name: 'AES-GCM', iv: packed.subarray(0, 12), additionalData: te.encode(context) },
      key, packed.subarray(12)));
  } catch {
    throw new Error('Could not decrypt');
  }
}

export async function wrapDataKey(dataKey, wrapKey, context = 'datakey') {
  return seal(wrapKey, await exportDataKey(dataKey), context);
}
export async function unwrapDataKey(blob, wrapKey, context = 'datakey') {
  return importDataKey(await open(wrapKey, blob, context));
}

const recordContext = (userId, kind, id) => `rec|${userId}|${kind}|${id}`;

export async function encryptRecord(dataKey, userId, kind, id, value) {
  return seal(dataKey, te.encode(JSON.stringify(value)), recordContext(userId, kind, id));
}
export async function decryptRecord(dataKey, userId, kind, id, blob) {
  return JSON.parse(td.decode(await open(dataKey, blob, recordContext(userId, kind, id))));
}

// ── device pairing ──
// The pairing key travels only inside the QR code (in the part of a URL after
// "#", which browsers never send to a server). The server relays the sealed
// blob without being able to open it.
export function newPairingKey() {
  return b64u(random(32));
}
export async function sealForPairing(pairingKey, payload) {
  return seal(await aesKey(unb64u(pairingKey)), te.encode(JSON.stringify(payload)), 'pair');
}
export async function openFromPairing(pairingKey, blob) {
  return JSON.parse(td.decode(await open(await aesKey(unb64u(pairingKey)), blob, 'pair')));
}
