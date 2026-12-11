<div align="center">

<img src="public/icon.svg" width="72" height="72" alt="RupeeFlow logo" />

# RupeeFlow

**Effortless money tracking.**

An end-to-end encrypted, offline-first expense tracker built for India. Speak, scan, type or paste a bank SMS to log an expense, get AI categorization and weekly insights, and stay in sync across every device, while nobody but you, not even the server, can read your data.

**[Live demo → rupeeflowindia.vercel.app](https://rupeeflowindia.vercel.app)**

[![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)](https://nextjs.org)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=white)](https://react.dev)
[![Gemini](https://img.shields.io/badge/AI-Google%20Gemini-4285F4?logo=googlegemini&logoColor=white)](https://ai.google.dev)
[![Cloudflare D1](https://img.shields.io/badge/DB-Cloudflare%20D1-F38020?logo=cloudflare&logoColor=white)](https://developers.cloudflare.com/d1/)
[![PWA](https://img.shields.io/badge/PWA-installable-5A0FC8?logo=pwa&logoColor=white)](#)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

</div>

---

## Contents

- [Features](#features)
- [Privacy: end-to-end encryption](#privacy-end-to-end-encryption)
- [Tech stack](#tech-stack)
- [Folder structure](#folder-structure)
- [Cloudflare D1 Setup](#cloudflare-d1-setup)
- [Moving from the readable database](#moving-from-the-readable-database)
- [Gemini configuration](#gemini-configuration)
- [Run locally](#run-locally)
- [Why it works on serverless](#why-it-works-on-serverless)
- [How sync stays correct](#how-sync-stays-correct)
- [License](#license)

## Features

**Capture, fast**
- **Speak an expense**: "450 lunch with client, 120 auto to office" becomes two correctly categorized ledger entries in one shot (Gemini transcribes and parses; understands Hinglish). Dates and accounts you mention are honoured, so "yesterday, 300 from HDFC" lands on yesterday in HDFC rather than today in your default account.
- **Scan a receipt**: a photo fills in merchant, total (post-GST/discounts), date, and category; you just confirm.
- **Quick add by text**: type a sentence instead of a form. Voice and text both understand withdrawals, transfers and transfer categories, not just spending.
- **Import bank SMS**: paste one or many bank, card or UPI messages (or, on Android, share one straight from the Messages app) and review them as ready-made entries. Amounts, dates and reference numbers are read **on the device** by rules (`src/lib/smsParse.mjs`), so the AI can never invent a number. The AI only names the payee, picks a category from your own list, and reads formats the rules don't know, and it sees each message with account numbers, balances and reference numbers stripped first. OTPs, reminders, offers, failed payments and card-bill credits are skipped, ATM withdrawals become transfers to cash, and the same SMS imported twice is caught as a duplicate.
- **Share straight into the app**: share a receipt image from your gallery to RupeeFlow (PWA share target) and it opens ready to scan; share a bank SMS and it opens in the SMS importer.
- **Home-screen shortcuts and a widget**: long-press the installed app for Add / Speak / Scan / Ledger, and on Windows add a "Spent today" widget with quick add.
- **Note-history autofill**: typing a note surfaces matching past entries (quantity and units are ignored, so "chicken 300g" and "chicken 300 grams" match), reuses your past wording, and fills category, account, and amount from what you picked last time.
- **AI auto-categorize**: instant keyword rules as you type, with a one-tap AI fallback for anything new, primed with your own categorization history so it stays consistent.
- **Custom categories with AI icons**: name a new category and Gemini draws a matching icon for it (sanitised SVG).
- **Groups for trips and events**: tag entries with a group like "Goa Trip"; groups are matched case-insensitively so the same trip never splits in two.
- **Indian number formatting** everywhere: amounts group as ₹1,23,456 as you type and in every figure.

**Insights, in three tabs**
- **Overview, Breakdown, Coach**: one Insights screen, with the period selector pinned above the tabs because it scopes all of them.
- **Analyse any period**: a single month, a quarter, a half-year or a full year, not just "this month".
- **Computed locally, no API call**: month-over-month change, category shares and deltas, month-end projection, weekday patterns, price drift on things you buy often, recurring bills that haven't shown up yet, outliers, a 6-month trend, per-account spending and credit-card health (utilisation, dues). All of it lives in `src/lib/analytics.mjs` and works offline.
- **Every category's spend and share**, alongside the money that only moved; tap a category to open its own entries in the Ledger.
- **Where you stand**: spendable, invested, card dues, savings rate, and runway — how many days your balance covers at your recent burn rate.
- **Financial health score and coaching cards** (save / risk / win / watch / debt), citing your real numbers. The AI sees the whole balance sheet — net worth, per-account balances, card utilisation, holdings with gains, savings rate, recurring commitments — and income is measured over a trailing 30 days so a month-end salary isn't read as "no income this month".
- **Weekly AI review** grounded in your actual data.

**Ask, the assistant**
- A chat sheet reachable from every Insights tab, with **voice both ways**: speak your question, and have any answer read aloud.
- **Answers questions about your ledger**, including “what did chicken cost in August?” and “which shop do I spend most at on weekends?”. Gemini uses the question and category names to plan a read-only query. The app validates it and **runs it on your device** in a temporary SQLite database (`src/lib/askSql.js`, `src/lib/client/localSql.js`). Gemini receives a financial summary and any query results to write its answer.
- **Records entries from the chat**: "add 200 for coffee" becomes a ledger entry, and the assistant asks only for what's missing (date, account) instead of guessing.

**Savings, investments, and a real balance sheet**
- **Holdings are not accounts.** Mutual funds, stocks, FDs, or cash kept at home live in their own list, so an FD never looks like money you can spend. Funding one is recorded as a transfer out of a real account: it leaves your spendable balance without ever counting as spending.
- **Withdraw from a holding** right in the entry form. A partial withdrawal takes out the right share of cost basis, and a later valuation can't resurrect money already withdrawn.
- **Market value, tracked honestly.** Each holding carries what it's worth and when you last said so, kept separate from cost basis, so gains and losses show as `value − contributed` and selling for more than you put in doesn't make the profit vanish. Stale valuations are flagged rather than quoted as fact.
- **Credit cards are liabilities.** A card's balance is what you owe, its limit is stored separately and never counted as money, and net worth reads as spendable + invested − card dues.
- **IOU accounts** track money you've fronted for others: it counts as owed to you, not as cash you can spend, and lending is reported separately from ordinary transfers.
- Accounts can be **reordered**, one marked **primary**, and each account **reconciled** from its edit sheet.

**Budgets and bulletproof math**
- **Budgets with carry-forward**, per-category or overall, editable and deletable any time; unused budget rolls into next month.
- **AI budget suggestions** built from your real month-by-month history (not one blended total), treating recurring commitments and investment contributions as fixed rather than things to trim.
- Every amount is stored as **integer paise**. Balances are always recomputed from the ledger, so adding, editing, or deleting any entry mid-history can never corrupt totals.
- Transfers between accounts (Cash/Bank/UPI/Credit Card/IOU/Other) are first-class entries, not a workaround, and can carry their own category (kept behind a button so a spending category never leaks onto a transfer).
- **Uncategorised is a real state**, stored as an empty category rather than `Other`, so "show me what still needs a category" works and a deliberate "Other" stays distinct.
- **Renaming an account, holding, or category rewrites every entry that referenced it**, so nothing is ever left pointing at a name that no longer exists.

**Cross-device sync, offline-first**
- Offline outbox plus incremental pull with last-write-wins merge; your own edits sync instantly, plus a periodic background pull (to pick up changes from another device) and immediate sync on focus/reconnect.
- Installable PWA with an install banner until it's actually installed; works fully offline via IndexedDB.
- A view crash shows a recoverable inline error instead of taking down the whole app.

**Search, filter, export**
- **Ledger filters match the export's**: free text, type (expense / income / transfer / invest / withdraw / lending), category (including uncategorised), account, group, amount and date — and every filter takes several values at once. Works offline.
- Each day shows the balance as of that day alongside the current balance.
- Search spans your whole history rather than the period tab you happen to be on, because that's what a search box is for.
- **Export builder**: CSV (a spreadsheet-ready ledger), a formatted PDF report, or a JSON backup, for any preset range or a custom from/to date, narrowed to any mix of accounts, types, categories or groups, with your choice of columns. Real dates (not "this month") are printed in the document and filename so it still makes sense whenever you open it later.
- The PDF carries your **position**, not just the ledger — spendable, invested, card dues, net worth and a per-holding value/contributed/gain table — and its summary splits **spending** from **money moved** (transfers, investments, lending), since money moved into savings is neither income nor spending. The JSON backup includes accounts, holdings, budgets and categories, so balances can actually be rebuilt from it.
- **Reconcile against your bank.** Enter what the account actually shows and the gap is recorded as a dated adjustment entry, instead of editing the opening balance until the total looks right — which silently rewrites every past day's running total and makes figures agree by construction rather than because each entry is correct.
- **Restore from a JSON backup** — a merge, not a wipe: entries keep their original ids and timestamps, so the same last-write-wins rules apply and anything edited or deleted since the backup stays that way. Accounts, holdings and categories union by name, so restoring can't overwrite your current setup.

**Notifications**
- Four daily push slots, each saying something different: a **morning** recap of yesterday, an **afternoon** check-in with a bit of personality (today so far vs your own average), an **evening** summary with budget alerts (plus a weekly review on Sundays and a mid-month check), and a **late** nudge only if nothing has been logged since the evening one.
- One toggle in Settings, and a gentle prompt after login to turn them on. Tapping a notification deep-links to the right screen.
- The server only says which slot fired; each phone writes the message from its own data, so no amount ever passes through a notification server.

**Privacy you can check**
- End-to-end encryption, sign-in on any device, QR device linking and a recovery code: see [Privacy](#privacy-end-to-end-encryption).
- A plain-language [privacy policy](https://rupeeflowindia.vercel.app/privacy) and [terms](https://rupeeflowindia.vercel.app/terms) (`/privacy`, `/terms`) listing exactly what the server and the AI provider see, written for India's DPDP Act.

**Glass UI**
- Dark mode (default) and light, frosted-glass panels over a soft colour field, a floating sidebar and phone tab bar, floating dialogs (the Ask assistant included), tabular numerals, spring animations, donut and trend charts. Tokens and components live in `src/app/globals.css`.
- Every screen is a real route, so browser back and Android's swipe-back walk the screens you visited instead of closing the app, and back dismisses an open sheet before leaving the screen.

## Privacy: end-to-end encryption

Nobody but the user can read what they record, including whoever runs the
server. Everything is encrypted on the device before it syncs, and the server
stores only blobs it has no key for.

- **Keys are made on the device.** The password is stretched with PBKDF2
  (600,000 rounds) into two keys: a login proof, which is all the server ever
  receives, and an unlock key, which never leaves the device. A random data
  key encrypts every record with AES-GCM; the server holds it only in locked
  form. See `src/lib/vault.mjs`.
- **Any device, same data.** Signing in anywhere with the same email and
  password rebuilds the same keys. A device that is already signed in can
  also hand its key to a new one with a **QR code** (Settings → Link a
  device): the key travels inside the code, never through the server, and the
  code works once, for two minutes.
- **Recovery code.** Shown once at sign-up (and on demand in Settings). It is
  the only way back in after a forgotten password: nobody can reset a password
  for you, because nobody else can unlock your data.
- **AI without storing anything.** AI features run on the server only for the
  length of the request, get only what that feature needs, and nothing is
  written to the database or logged. Ask sends the question, not the ledger
  (see above), and bank SMS are sent with account numbers, balances and
  reference numbers removed. Run Gemini on a paid plan (paid API key or Vertex AI): on the
  free tier Google may use what's sent to improve its products, which would
  break this promise.
- **Notifications and the widget are written on the phone.** The server only
  says which daily slot fired; the service worker writes the message from the
  device's own copy, so amounts never pass through the server.

What the server can still see: email addresses, how many records an account
has and when they changed (needed to sync), and the notification settings.
The trade-offs are in [privacy-design.md](privacy-design.md).

## Tech stack

| Layer | Choice |
|---|---|
| Framework | [Next.js](https://nextjs.org) 15 (App Router); frontend and API routes in one deploy |
| UI | React 19, [Framer Motion](https://www.framer.com/motion/), [Lucide](https://lucide.dev) icons, hand-written CSS (no UI kit) |
| Database | [Cloudflare D1](https://developers.cloudflare.com/d1/) (SQLite) over its HTTP API, no driver needed, works from any host |
| AI | [Google Gemini](https://ai.google.dev) (paid plan, so prompts aren't used for training) for speech/text parsing, receipt OCR, insights, coaching, the Ask assistant, and category icons |
| Auth & encryption | Device-side PBKDF2 + HKDF + AES-GCM (Web Crypto), stateless HS256 JWTs, zero crypto dependencies |
| Offline | IndexedDB outbox of encrypted records, incremental last-write-wins sync |
| Push | Web Push (VAPID) via `web-push`, sent from a cron route hit by an external scheduler |
| Hosting | [Vercel](https://vercel.com) or [Render](https://render.com), genuinely serverless, no persistent connections anywhere |

## Folder structure

```
├── src/
│   ├── app/
│   │   ├── layout.jsx             # root layout, theme bootstrap
│   │   ├── (app)/                 # one shared shell, one route per screen
│   │   │   ├── layout.jsx         # store + nav + FAB + modals + auth gate
│   │   │   └── {page,ledger,money,budgets,insights,settings}/…
│   │   ├── pair/page.jsx          # where a "Link a device" QR code lands
│   │   ├── privacy/page.jsx       # privacy policy
│   │   ├── terms/page.jsx         # terms of use
│   │   ├── share-target/route.js  # fallback for the PWA share target (the SW handles it first)
│   │   ├── globals.css            # design system (dark/light tokens)
│   │   └── api/                   # backend (route handlers)
│   │       ├── auth/{register,login,recover,recovery,profile}/route.js
│   │       ├── sync/{push,pull}/route.js # encrypted records, last-write-wins
│   │       ├── pair/route.js             # park a sealed key for "Link a device"
│   │       ├── pair/claim/route.js       # the new device collects it
│   │       ├── push/{key,subscribe}/route.js
│   │       ├── settings/notifications/route.js
│   │       ├── cron/notify/route.js      # ?slot=morning|afternoon|evening|late
│   │       ├── health/route.js
│   │       └── ai/{voice,parse,receipt,categorize,category-icon,insights,coach,
│   │              budget-suggest,ask,chat-entry,sms}/route.js
│   ├── lib/
│   │   ├── db.js                  # Cloudflare D1 HTTP client + auto schema creation
│   │   ├── vault.mjs              # end-to-end encryption: keys, recovery code, sealing (tested)
│   │   ├── auth.js                # login-proof checks + JWT (Web Crypto, no deps)
│   │   ├── records.js             # encrypted record sync + device pairing
│   │   ├── passwordRules.js
│   │   ├── money.mjs              # pure balance math + sync merge rule (tested)
│   │   ├── analytics.mjs          # local insights: trends, breakdowns, drift, outliers (tested)
│   │   ├── askSql.js              # allowlist validator + on-device table for assistant SQL (tested)
│   │   ├── gemini.js              # all AI prompts/calls
│   │   ├── push.js                # web-push sender
│   │   ├── svgSanitize.js         # cleans AI-drawn category icons
│   │   ├── noteMatch.js           # note normalization + history matching (shared client/server)
│   │   ├── smsParse.mjs           # on-device bank SMS reader + redaction before AI (tested)
│   │   └── client/                # browser-side
│   │       ├── store.jsx          # React context: state, sign-in, encrypted sync engine
│   │       ├── idb.js             # IndexedDB (readable local copy + encrypted outbox + key)
│   │       ├── localSql.js        # runs the assistant's query on the device (sql.js)
│   │       ├── applyParsed.js     # turns parsed voice/text/receipt output into entries
│   │       ├── exporters.js       # CSV/PDF/JSON export engine
│   │       ├── period.js          # day/week/month/year ranges
│   │       ├── speech.js          # speech in and out for the assistant
│   │       ├── shareTarget.js     # picks up images and text shared into the app
│   │       ├── dailyCache.js
│   │       ├── pushClient.js      # push subscription helpers
│   │       └── constants.js       # categories, account types, money utils
│   └── components/
│       ├── App.jsx  Nav.jsx  Landing.jsx  AuthView.jsx  ErrorBoundary.jsx
│       ├── TxItem.jsx  FilterRow.jsx  AmountInput.jsx  InsightCarousel.jsx  Markdown.jsx
│       ├── InstallPrompt.jsx  NotifyNudge.jsx  SyncBadge.jsx  ThemeToggle.jsx
│       ├── AccountsSummary.jsx  BudgetsPanel.jsx  CategoriesPanel.jsx
│       ├── AccountIcon.jsx  CategoryIcon.jsx  HoldingIcon.jsx
│       ├── views/    Dashboard · Ledger · Money · Budgets · Insights · Settings
│       ├── money/    AccountsPanel · SavingsPanel
│       ├── modals/   TxModal · VoiceModal · PromptModal · BudgetModal · ExportModal
│       │             AccountModal · AddAccountModal · HoldingModal · ReconcileModal · ConfirmModal
│       │             LinkDeviceModal · ImportSmsModal
│       ├── legal/    LegalPage (shared frame for /privacy and /terms)
│       └── charts/   Donut · TrendBars · CategoryBars · Bars
├── test/                          # money · analytics · asksql · vault · smsParse (node:test)
├── scripts/copy-sql-wasm.mjs      # copies SQLite's wasm into public/ before dev/build
├── public/                        # PWA: manifest (shortcuts, share target, widget), sw.js, icons
├── privacy-design.md              # how the end-to-end encryption works, and what it costs
└── start-rupeeflow.bat            # Windows: install deps, open the browser, run dev
```

## Cloudflare D1 Setup

1. **Create the database**: Cloudflare dashboard → Storage & Databases → D1 → Create, or run:
   ```bash
   npx wrangler d1 create rupeeflow-db
   ```
   Note the **database id**.
2. **Get your account id**, shown in the dashboard's right sidebar on any page.
3. **Create an API token**: My Profile → API Tokens → Create Token → Custom token with permission **Account · D1 · Edit**.

Tables auto-create on the app's first request, so there's no migration step.

## Moving from the readable database

The encrypted version uses new tables (`vault_users`, `records`, `pairings`)
and never reads the old readable ones, so existing accounts can't carry over:
everyone signs up again. Users who want their history can export a JSON
backup from Settings first and restore it into the new account.

Once the new version is deployed, delete the old tables in the D1 console
(Cloudflare dashboard → D1 → your database → Console):

```sql
DROP TABLE IF EXISTS transactions;
DROP TABLE IF EXISTS budgets;
DROP TABLE IF EXISTS categories;
DROP TABLE IF EXISTS holdings;
DROP TABLE IF EXISTS accounts;
DROP TABLE IF EXISTS users;
DELETE FROM push_subscriptions;
```

`push_subscriptions` is emptied rather than dropped: the new version keeps the
same table, but every row belongs to a user who no longer exists.

## Gemini configuration

By default, RupeeFlow calls Gemini through AI Studio using `GEMINI_API_KEY`.
Create an API key at [Google AI Studio](https://aistudio.google.com/apikey)
and keep `GEMINI_USE_VERTEX` unset or set it to `false`. An AI Studio API key
is not a service-account credential.

To use Vertex AI instead, set `GEMINI_USE_VERTEX=true` and provide
`GOOGLE_CREDENTIALS_BASE64` as the base64 encoding of the **complete service
account JSON file** downloaded from Google Cloud; it must include the
credentials such as `client_email` and `private_key`. Set `GOOGLE_CLOUD_PROJECT`
to the project ID, or leave it blank to use `project_id` from that JSON file.
Set `GOOGLE_CLOUD_LOCATION` to the Vertex AI location, or leave it blank to use
`global`. `GEMINI_MODEL` continues to select the model for either provider.

Newer Flash models "think" before every answer, which adds seconds to each call,
and features like chat entry make several calls in a row. So the app dials it
down: off for `gemini-2.5-flash`, and the `low` level for `gemini-3` and later.
If a model rejects that setting, the app retries without it and leaves the
model at its default from then on, so a wrong guess costs one extra call rather
than breaking AI features. Override it with `GEMINI_THINKING_LEVEL` (3-series
models) or `GEMINI_THINKING_BUDGET` (2.5; `-1` lets the model decide).

Keep all of these values in server-side environment configuration (for example
the deployment's server environment or local `.env`), never in `NEXT_PUBLIC_*`
variables. See `.env.example` for the variable list.

## Run locally

```bash
npm install
cp .env.example .env    # fill in the CLOUDFLARE_* vars, JWT_SECRET, and Gemini configuration
npm run dev              # http://localhost:3000
npm test                 # money math, sync merge, analytics, Ask SQL guard, encryption, SMS reader (node:test)
```

On Windows, double-click `start-rupeeflow.bat` instead: it installs dependencies, opens the browser and starts the dev server.

The balance math and the sync merge rule live in `src/lib/money.mjs` as pure
functions over plain data, deliberately outside React so they can be asserted
on directly. Every case in `test/money.test.mjs` is a bug that actually
shipped — a deleted entry resurrected by its own pre-delete copy, a transfer
to a non-existent account cancelling its own outflow, an investment counted
as spending, a sale for more than cost basis losing the profit. Those are the
failures that lose trust permanently, so they get assertions rather than
vigilance. The same goes for `test/analytics.test.mjs` (the local insights),
`test/asksql.test.mjs`, which checks that assistant-written SQL can never
write anything or reach beyond its one table, and `test/vault.test.mjs`, which
checks that a record only decrypts with the right key, for the right user, in
the slot it was written for. `test/smsParse.test.mjs` pins real bank SMS
templates (HDFC, SBI, ICICI, Axis, cards, salary, refunds, ATM) and checks that
a balance is never read as the amount, that OTPs and reminders never become
entries, and that what goes to the AI has no account digits or balances.

Push notifications are optional. Leave the `VAPID_*` and `CRON_SECRET` vars blank to skip that setup (see `.env.example` for what each one does). To turn them on, generate keys with `npx web-push generate-vapid-keys`, then point four triggers from any external cron service at `/api/cron/notify?slot=morning`, `afternoon`, `evening` and `late`, each sending `Authorization: Bearer <CRON_SECRET>`. The server sends only which slot fired; each phone writes the actual message from its own data. Set `NEXT_PUBLIC_SITE_URL` to your deployed origin so shared images and link previews resolve.

## Why it works on serverless

Serverless normally breaks database apps because each invocation is a fresh, short-lived instance, so traditional Postgres connection pools get exhausted. RupeeFlow avoids that entirely:

- **No persistent connections.** D1 is reached over its HTTP API with `fetch`, so there's no pool to exhaust and nothing to keep warm.
- **Stateless auth.** Sessions are HS256 JWTs verified from the secret, so any instance can serve any request with no shared memory or session store.
- **Lazy schema.** Tables are created only if a query reports them missing, so cold starts don't pay an extra round-trip.
- **Generous timeouts where they're needed.** Every AI route and the sync routes set `maxDuration = 60`, since Vercel's default is 10s, which Gemini vision/audio calls (and syncing a large offline backlog) can exceed.

Verified with an empty database: cold start auto-creates tables, warm paths add no extra calls, and concurrent writes all apply cleanly.

## How sync stays correct

Everything syncs as encrypted records of two kinds: one per ledger entry, and
one per list (accounts, holdings, budgets, categories, profile). Each has an
id, `updated_at` and `rev` in the clear, and its content sealed. Offline edits
queue in an IndexedDB outbox, already encrypted; on reconnect they push in a
batch and the server applies **last-write-wins** per record without opening
it. Deletes are soft (`deleted` inside the entry) so they propagate to every
device instead of resurrecting. Your own edits sync right away; a longer
background poll while the tab is visible (plus immediate sync on
focus/reconnect) catches edits made on another device. Balances are never
stored; they're always derived, so no edit can ever corrupt history.

Two details matter more than they look:

- **The client mirrors the server's LWW rule exactly** (`updated_at`, then `rev` as the tiebreak). A looser comparison let a same-millisecond server row overwrite a newer local one — which, for a just-deleted entry, pulled the pre-delete version straight back in.
- **The pull cursor is the server's clock, not the device's.** Every record is stamped with `server_at` when it lands, and devices pull by that. Device clocks that disagree can no longer hide one device's writes from another, which a cursor on the writing device's `updated_at` used to allow.

## License

[MIT](LICENSE). Use it, fork it, ship your own version.
