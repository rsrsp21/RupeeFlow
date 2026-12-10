// Reads Indian bank and card SMS into ledger entries, entirely on the device.
//
// No AI and no network on purpose: a bank SMS carries the account number's
// last digits, the balance and every payee, which is exactly what the
// end-to-end encryption promise says never leaves the phone. Rules are
// enough — banks send a handful of fixed templates, and anything these rules
// don't recognise is reported as skipped rather than guessed at.
//
// Pure functions over strings so the test suite can pin every template down
// (test/smsParse.test.mjs).

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };

// Banks named in SMS, longest first so "Yes Bank" wins over a stray "Bank".
// `match` is what an account the user named after that bank would contain.
export const BANKS = [
  ['Bank of Baroda', /\b(bank of baroda|bob)\b/i, /baroda|\bbob\b/i],
  ['Paytm Payments Bank', /\bpaytm (payments )?bank\b/i, /paytm/i],
  ['Airtel Payments Bank', /\bairtel payments bank\b/i, /airtel/i],
  ['Union Bank', /\bunion bank\b/i, /union/i],
  ['IndusInd', /\bindusind\b/i, /indusind/i],
  ['IDFC First', /\bidfc\b/i, /idfc/i],
  ['Yes Bank', /\byes ?bank\b/i, /\byes\b/i],
  ['Federal', /\bfederal bank\b/i, /federal/i],
  ['Canara', /\bcanara\b/i, /canara/i],
  ['Kotak', /\bkotak\b/i, /kotak/i],
  ['HDFC', /\bhdfc\b/i, /hdfc/i],
  ['ICICI', /\bicici\b/i, /icici/i],
  ['Axis', /\baxis\b/i, /axis/i],
  ['PNB', /\b(pnb|punjab national)\b/i, /\bpnb\b|punjab/i],
  ['SBI', /\b(sbi|state bank)\b/i, /\bsbi\b|state bank/i],
  ['RBL', /\brbl\b/i, /\brbl\b/i],
  ['AU Bank', /\bau (small finance )?bank\b/i, /\bau\b/i],
];

const DEBIT = /\b(debited|debit of|spent|sent|paid|withdrawn|withdrawal|deducted|charged|purchase|txn of|transferred to)\b/i;
const CREDIT = /\b(credited|received|deposited|refund(?:ed)?|reversed|reversal|cashback)\b/i;

// Messages that mention money but record nothing that happened.
const NOT_A_PAYMENT = [
  /\b(otp|one[- ]time password|verification code)\b/i,
  /\b(will be (debited|deducted|charged)|is scheduled|due (on|date|by)|is due|amount due|min(imum)?\.? (amt|amount) due|payment reminder|overdue)\b/i,
  /\b(has requested|requested money|collect request|request of)\b/i,
  /\b(declined|failed|unsuccessful|insufficient (funds|balance)|could not be processed)\b/i,
  /\b(pre-?approved|loan (of|up ?to)|apply now|offer|up ?to rs|upto rs|win |congratulations)\b/i,
  // A card bill payment arrives as "payment received on your card": the money
  // already left the bank account in that bank's own debit SMS, so counting
  // this one too would book the same rupees twice.
  /\bpayment (of .{0,25})?(has been |is )?received\b.{0,60}\bcard\b|\bcard\b.{0,60}\bpayment (of .{0,25})?(has been |is )?received\b/i,
  /\bmandate\b|\bautopay (set ?up|registered|created)\b|\be-?mandate\b/i,
];

const AMOUNT = /(?:₹|\brs\.?|\binr|\brupees)\s*([\d,]+(?:\.\d{1,2})?)/gi;
// SBI-style "debited by 120.0" names no currency at all.
const BARE_AMOUNT = /\b(?:debited|credited|withdrawn|spent|sent|paid)\s+(?:by|for|of|with)?\s*([\d,]+(?:\.\d{1,2})?)\b/i;
// An amount right after one of these is a balance or a limit, not the payment.
const NOT_THE_AMOUNT = /(bal(ance)?|avl|available|limit|lmt|due|outstanding|o\/s)[^0-9]{0,18}$/i;

const toPaise = (s) => {
  const n = Number(String(s).replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

function findAmount(text) {
  for (const m of text.matchAll(AMOUNT)) {
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    if (NOT_THE_AMOUNT.test(before)) continue;
    const p = toPaise(m[1]);
    if (p) return p;
  }
  const bare = text.match(BARE_AMOUNT);
  return bare ? toPaise(bare[1]) : 0;
}

function direction(text) {
  const d = text.search(DEBIT), c = text.search(CREDIT);
  if (d < 0 && c < 0) return null;
  if (d < 0) return 'income';
  if (c < 0) return 'expense';
  // ICICI writes "Acct XX123 debited ...; AMAZON credited": whichever comes
  // first describes your account; the other describes the payee's.
  return d < c ? 'expense' : 'income';
}

function makeDate(y, mo, d) {
  if (y < 100) y += 2000;
  const t = new Date(y, mo, d, 12).getTime();
  const back = new Date(t);
  return back.getDate() === d && back.getMonth() === mo ? t : null;
}

// Banks write dates every way there is. Returns local noon, or null.
export function findDate(text) {
  let m = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b/);
  if (m) return makeDate(+m[3], +m[2] - 1, +m[1]);
  m = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (m) return makeDate(+m[1], +m[2] - 1, +m[3]);
  m = text.match(/\b(\d{1,2})[-\s]?([a-z]{3,4})[-\s,]*(\d{2,4})\b/i);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) return makeDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]);
  m = text.match(/\b([a-z]{3,4})\s+(\d{1,2}),?\s+(\d{4})\b/i);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) return makeDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  return null;
}

export function findRef(text) {
  const m = text.match(/\b(?:upi\s*ref(?:\.|erence)?(?:\s*no)?|ref(?:erence)?\s*(?:no|num(?:ber)?)?|refno|utr(?:\s*no)?|txn\s*id|upi)[\s:.#-]*(\d{6,})/i)
    || text.match(/\bupi\/[a-z0-9]+\/(\d{6,})/i);
  return m ? m[1] : '';
}

export function findLast4(text) {
  const m = text.match(/\b(?:a\/?c|acct|account|card)\b(?:\s*(?:no|number)\.?)?(?:\s*ending(?:\s*(?:with|in))?)?[\s:]*[x*#.]*\s*(\d{3,4})\b/i);
  return m ? m[1] : '';
}

const STOP = /^(your|you|ur|a\/?c|acct|account|the|my|self|bank|card|vpa|upi|beneficiary|rs\.?|inr|on|via)$/i;

// "swiggy@icici" → "Swiggy"; "paytmqr2810050@paytm" → "" (no name in it).
export function cleanPayee(raw) {
  let s = String(raw || '').trim().replace(/^(vpa|upi|m\/s|ms)\s+/i, '');
  if (s.includes('@')) s = s.split('@')[0];
  s = s.replace(/[._-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || STOP.test(s)) return '';
  // Mostly digits (a phone number or a QR merchant code) says nothing useful.
  const digits = (s.match(/\d/g) || []).length;
  if (digits >= 6 || digits > s.length / 2) return '';
  if (/^(paytmqr|bharatpe|q\d)/i.test(s)) return '';
  s = s.replace(/\d{4,}/g, '').trim();
  if (s.length < 2) return '';
  return s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()).slice(0, 40);
}

const PAYEE_END = '(?=\\s+(?:on|ref|refno|upi|via|using|avl|avbl|bal|if|not|at|from|for|thru|through|txn|info|dated)\\b|\\s*[.(;,]|\\s+\\d|$)';

function findPayee(text, type) {
  const tries = [
    /\bupi\/p2[ma]\/\d+\/([^/\s]+)/i,
    /;\s*([a-z0-9 .&'@-]{2,40}?)\s+credited\b/i,
    /\binfo[:\s]+(?:upi\/)?(?:p2[ma]\/)?(?:\d+\/)?([a-z0-9 .&'@-]{2,40}?)(?=\/|\s*[.;]|$)/i,
  ];
  // "on AMAZON" is how card SMS name the shop; "on 10-Dec" is rejected below.
  const towards = new RegExp(`\\b(?:to|at|towards|paid to|trf to|on)\\s+(?:vpa\\s+)?([a-z][a-z0-9 .&'@_-]{1,39}?)${PAYEE_END}`, 'gi');
  const from = new RegExp(`\\b(?:from|by)\\s+(?:vpa\\s+)?([a-z][a-z0-9 .&'@_-]{1,39}?)${PAYEE_END}`, 'gi');
  if (type === 'income') tries.push(from, towards); else tries.push(towards, from);
  // Every candidate, not just the first: "by NEFT from ACME LTD" has to get
  // past "NEFT" to reach the name.
  for (const re of tries) {
    const found = re.global ? [...text.matchAll(re)] : [text.match(re)].filter(Boolean);
    for (const m of found) {
      const cand = m[1];
      // "to your a/c XX1234", "from HDFC Bank A/C": that's the account, not who.
      if (/\b(a\/?c|acct|account|card)\b|\bx{2,}\d|\*{2,}\d/i.test(cand)) continue;
      if (/^(neft|imps|rtgs|upi|cash|atm|date|approval|request)$/i.test(cand.trim())) continue;
      if (MONTHS[cand.trim().slice(0, 3).toLowerCase()] !== undefined && /\d/.test(cand)) continue;
      const clean = cleanPayee(cand);
      if (clean) return clean;
    }
  }
  return '';
}

export function findBank(text) {
  for (const [name, re] of BANKS) if (re.test(text)) return name;
  return '';
}

/** True for messages that mention money but record nothing (OTP, reminder, offer…). */
export function isNotPayment(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ');
  return NOT_A_PAYMENT.some((re) => re.test(text));
}

// A shared OTP or failed payment still belongs in the local SMS reader,
// where it can be skipped before any message is sent for AI suggestions.
export function isSharedBankSms(text) {
  return splitMessages(text).some((message) =>
    parseSms(message) || /\b(?:otp|one[- ]time password)\b/i.test(message)
    || (isNotPayment(message) && /(?:₹|\b(?:rs|inr|rupees|card|bank|upi|a\/c|acct|account)\b)/i.test(message))
    || /\b(?:a\/?c|acct|account|card)\s*[x*]+\d{2,}/i.test(message));
}

/**
 * What may leave the device when the AI is asked to help: the message with
 * account and card digits, balances, limits, phone numbers and reference
 * numbers taken out. The AI needs who was paid and how much, never which
 * account it came from or what is left in it.
 */
export function redactSms(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim()
    .replace(/\b(a\/?c|acct|account|card)[x*]+\d+/gi, '$1 XXXX')
    .replace(/((?:avl|avbl|available|a\/c|acct|total|current|clear|closing)\.?\s*)?(?:bal(?:ance)?|limit|lmt)\b[^0-9₹]{0,20}(?:₹|rs\.?|inr)?\s*[\d,]+(?:\.\d+)?/gi, '[balance hidden]')
    .replace(/\b((?:a\/?c|acct|account|card)\b(?:\s*(?:no|number)\.?)?(?:\s*ending(?:\s*(?:with|in))?)?[\s:]*)[x*#.]*\s*\d{3,19}\b/gi, '$1XXXX')
    .replace(/\b(?:ref(?:erence)?(?:\s*(?:no|number))?|utr|txn\s*id)[\s.:#-]*[a-z0-9-]*\d[a-z0-9-]*/gi, '[reference hidden]')
    .replace(/(\bupi\/p2[ma]\/)\d+/gi, '$1#')
    .replace(/[x*]{2,}\d{2,6}\b/gi, 'XXXX')
    .replace(/\b\d{9,}\b/g, '#')
    .slice(0, 600);
}

/**
 * Reads one message. Returns null when it isn't a completed payment in or
 * out (an OTP, a reminder, a failed payment, an offer, a balance alert).
 */
export function parseSms(raw) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (text.length < 15) return null;
  if (NOT_A_PAYMENT.some((re) => re.test(text))) return null;
  const type = direction(text);
  if (!type) return null;
  const amount = findAmount(text);
  if (!amount) return null;
  const atm = /\b(atm|cash withdrawal|withdrawn at)\b/i.test(text);
  return {
    type,
    amount,
    date: findDate(text),
    payee: atm ? '' : findPayee(text, type),
    ref: findRef(text),
    last4: findLast4(text),
    bank: findBank(text),
    card: /\bcredit card\b|\bcard\b.{0,20}\b(spent|used)\b|\b(spent|used)\b.{0,30}\bcard\b/i.test(text),
    atm,
    text,
  };
}

/**
 * Splits pasted text into messages. People paste one SMS, several separated
 * by blank lines, or a run copied line by line; a line that doesn't mention
 * money on its own is treated as the tail of the message above it.
 */
export function splitMessages(raw) {
  const lines = String(raw || '').split(/\r?\n/).map((l) => l.trim());
  const out = [];
  let cur = '';
  let gap = true;
  for (const line of lines) {
    if (!line) { gap = true; continue; }
    const startsNew = /(?:₹|\brs\.?|\binr)\s*[\d,]/i.test(line) && (DEBIT.test(line) || CREDIT.test(line));
    if (cur && (gap || startsNew)) { out.push(cur); cur = ''; }
    cur = cur ? `${cur} ${line}` : line;
    gap = false;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * A stable fingerprint, so importing the same SMS twice (or on two devices)
 * adds it once. The bank's reference number when there is one; otherwise
 * what the message says about amount, day, account and direction.
 */
export function importId(p) {
  if (p.ref) return `sms:ref:${p.ref}`;
  const day = p.date ? new Date(p.date).toISOString().slice(0, 10) : 'nodate';
  return `sms:${p.type}:${p.amount}:${day}:${p.last4 || '-'}:${(p.payee || '').toLowerCase()}`;
}

/**
 * Which of the user's accounts a message is about: one whose name holds the
 * last digits, else one named after the bank (a credit card message prefers
 * a Credit Card account of that bank). '' when nothing fits.
 */
export function matchAccount(p, accounts) {
  const list = accounts || [];
  if (p.last4) {
    const hit = list.find((a) => a.name.includes(p.last4));
    if (hit) return hit.name;
  }
  const bank = BANKS.find(([name]) => name === p.bank);
  if (bank) {
    const named = list.filter((a) => bank[2].test(a.name));
    const pick = p.card ? named.find((a) => a.type === 'Credit Card') || named[0]
      : named.find((a) => a.type !== 'Credit Card') || named[0];
    if (pick) return pick.name;
  }
  if (p.card) {
    const cards = list.filter((a) => a.type === 'Credit Card');
    if (cards.length === 1) return cards[0].name;
  }
  return '';
}
