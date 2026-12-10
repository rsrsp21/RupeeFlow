# End-to-end encryption — design notes

**Status: built.** Every account is end-to-end encrypted; there is no
readable mode. This file records how it works, what it costs, and what is
still open. Update it if any of this changes.

## The promise

*"Nobody but you can read your entries. We store only data we can't open,
and the AI provider doesn't train on any of it."*

The threat this is built against is the server side: whoever runs the app,
whoever gets the database, whoever reads the logs. The user's own device is
trusted — it keeps a readable copy of their ledger, because that is what makes
the app fast and usable offline.

## How it works

### Keys (`src/lib/vault.mjs`)

```
password ──PBKDF2-SHA256, 600k rounds, salt = SHA-256("rupeeflow:" + email)──▶ master
master ──HKDF "rupeeflow auth"──▶ authKey   sent at login; server stores PBKDF2(authKey)
master ──HKDF "rupeeflow wrap"──▶ wrapKey   never leaves the device

dataKey   random AES-256-GCM key, made once at sign-up; encrypts every record
```

The server stores `dataKey` twice, locked: once with `wrapKey` (the password)
and once with a key derived from the recovery code. It can open neither.

- **Salt from the email**, not from the server, so login needs no extra round
  trip and a server can't hand out a fake salt. The cost: changing an email
  address would mean re-deriving everything (there is no email change today).
- **The password never reaches the server**, so password rules are checked on
  the device only.

### Records (`src/lib/records.js`, the sync engine in `store.jsx`)

One table, `records (user_id, kind, id, blob, updated_at, rev, server_at)`.

- `kind = 'tx'` — one per ledger entry.
- `kind = 'doc'` — one per list: `accounts`, `holdings`, `budgets`,
  `categories`, `profile`. Each list is replaced whole on change.

`blob` is `v1.` + base64url(12-byte nonce ‖ AES-GCM ciphertext). The associated
data is `rec|<user_id>|<kind>|<id>`, so a blob only decrypts in the slot it was
written for — the server can't move records between users or swap two records
without decryption failing.

Sync is last-write-wins on (`updated_at`, `rev`), decided by the server without
opening anything. The pull cursor is `server_at`, the server's own clock, which
fixed the old clock-skew problem where one device's writes could hide behind
another device's cursor.

The outbox holds records **already encrypted**, so the service worker's
background sync can send them without ever touching the key.

### Recovery code

25 random bytes shown as 40 Crockford base32 characters in groups of five
(no I, L, O or U; common confusions are corrected on input). Shown once after
sign-up behind an "I've saved it" check, and regenerable from Settings (which
voids the old one).

"Forgot password" takes email + recovery code + new password: the device
proves it holds the code, unlocks `dataKey` with it, and locks it again under
the new password. The code itself never reaches the server.

### Linking a device by QR code

On a signed-in device, Settings → Link a device:

1. It makes a one-off pairing key, seals `{dataKey, name}` with it, and parks
   the sealed blob on the server (`/api/pair`), getting back a random code.
2. The QR code is a link: `/pair#<code>.<pairingKey>`. Browsers never send the
   part after `#` to a server, so the server has the blob but not the key.
3. The new device opens the link, taps **Link this device**, claims the blob
   (`/api/pair/claim` — single use, deleted as it is read, expires after two
   minutes), opens it, and is signed in.

Anyone who photographs a live code can link a device — the same trade-off as
WhatsApp Web. The two-minute window and single use limit it.

### AI without storage

AI routes are stateless: they get what one feature needs, call Gemini, and
return. Nothing is written to the database and nothing is logged.

Gemini runs on a **paid plan**, under which Google doesn't use prompts to
train its models. Google may still hold a request briefly to detect abuse,
so the promise is "we store nothing, and it isn't trained on" — never
"nothing exists anywhere". On the free tier Google may use prompts to
improve its products; switching to it would break the promise.

**Ask** sends only the question (plus the user's category names) to have a
query written. The query runs **on the device**, in a throwaway in-memory
SQLite (sql.js, loaded on first use) holding only that user's entries. To
write the answer, Gemini receives a financial summary and any query results.
For entry capture, the chat also supplies recent notes and account, category,
holding and group names to match what the user typed.

Other features send the summary they always did (totals, item names, account
names) for that request only.

### Notifications and the widget

The cron route knows only who is subscribed, their notification settings, and
whether any encrypted entry arrived today (from `server_at`, never content).
It sends just the slot name; the service worker writes the actual message from
the device's own IndexedDB copy. The Windows widget reads the same local copy.

## What the server can still see

- Email addresses, and when each account was created.
- How many records an account has, of which kind, and when each last changed.
- Notification settings and push subscription endpoints.
- During an AI request only: what that request sends (never stored).

## What this costs (accepted, not negotiable)

1. **No one can reset a password for a user.** Lose both the password and the
   recovery code, and the data is gone — for the user and for us.
2. **No support by looking.** A wrong balance can't be debugged by reading the
   database; a user would have to export and share their own data.
3. **No server-side queries over user data.** No server CSV export, no
   server-computed notification figures, no admin reports over amounts.
4. **Old accounts did not carry over.** The move to encryption started from an
   empty database; users restore from a JSON export if they have one.

## Still open

- **Password change** while signed in isn't built (only reset via the
  recovery code). It would re-lock `dataKey` under the new password; no
  records need re-encrypting.
- **Sign-out keeps the readable local copy** (so signing back in is instant)
  and forgets the key. A "remove this device's data" option on sign-out would
  suit shared devices.
- **iPhone home-screen apps** keep storage separate from Safari, so a QR link
  opened by the camera signs in Safari, not the installed app. Signing in with
  the password inside the installed app works.
- **Pseudonymising the AI summary** (account names as "Account A") would
  shrink what AI requests carry further.
