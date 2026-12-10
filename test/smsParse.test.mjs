// Bank SMS import reads messages on the device with rules, not AI, so every
// template a bank actually sends gets pinned here. The costly failures are a
// balance read as the amount, a refund or bill payment booked as spending,
// and an OTP or reminder turned into an entry — each one quietly corrupts the
// ledger the user trusts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSms, splitMessages, importId, matchAccount, findDate, cleanPayee, redactSms, isNotPayment, isSharedBankSms } from '../src/lib/smsParse.mjs';

const day = (t) => new Date(t).toISOString().slice(0, 10);
const local = (y, m, d) => new Date(y, m - 1, d, 12).getTime();

test('HDFC UPI debit', () => {
  const p = parseSms('Rs.450.00 debited from a/c **1234 on 11-12-26 to VPA swiggy@icici (UPI Ref No 434512345678). Not you? Call 18002586161');
  assert.equal(p.type, 'expense');
  assert.equal(p.amount, 45000);
  assert.equal(p.payee, 'Swiggy');
  assert.equal(p.ref, '434512345678');
  assert.equal(p.last4, '1234');
  assert.equal(p.date, local(2026, 12, 11));
});

test('HDFC "Sent Rs" format', () => {
  const p = parseSms('Sent Rs.250.00\nFrom HDFC Bank A/C *1234\nTo ZOMATO\nOn 11/12/26\nRef 434512345679\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808');
  assert.equal(p.type, 'expense');
  assert.equal(p.amount, 25000);
  assert.equal(p.payee, 'Zomato');
  assert.equal(p.bank, 'HDFC');
});

test('SBI debit with no currency sign', () => {
  const p = parseSms('Dear UPI user A/C X1234 debited by 120.0 on date 11Dec26 trf to RAPIDO Refno 434512345670. If not u? call 1800111109. -SBI');
  assert.equal(p.type, 'expense');
  assert.equal(p.amount, 12000);
  assert.equal(p.payee, 'Rapido');
  assert.equal(p.date, local(2026, 12, 11));
  assert.equal(p.bank, 'SBI');
});

test('SBI credit', () => {
  const p = parseSms('Dear SBI UPI User, ur A/cX1234 credited by Rs500 on 11Dec26 by (Ref no 434512345671)');
  assert.equal(p.type, 'income');
  assert.equal(p.amount, 50000);
});

test('ICICI: "debited ...; MERCHANT credited" is a debit, payee is the merchant', () => {
  const p = parseSms('ICICI Bank Acct XX123 debited for Rs 1,250.00 on 11-Dec-26; AMAZON credited. UPI:434512345672. Call 18002662 for dispute.');
  assert.equal(p.type, 'expense');
  assert.equal(p.amount, 125000);
  assert.equal(p.payee, 'Amazon');
  assert.equal(p.ref, '434512345672');
});

test('credit card spend ignores the available limit', () => {
  const p = parseSms('INR 2,499.00 spent using ICICI Bank Card XX9876 on 11-Dec-26 on AMAZON. Avl Limit: INR 1,20,000.00. If not you, call 1800 2662.');
  assert.equal(p.type, 'expense');
  assert.equal(p.amount, 249900);
  assert.equal(p.card, true);
  assert.equal(p.last4, '9876');
  assert.equal(p.payee, 'Amazon');
});

test('amount written as "Rupees"', () => {
  const p = parseSms('Your A/C 5678 has a debit of Rupees 1,200 on 09/12/2026 towards ELECTRICITY BOARD TS. Thank you');
  assert.equal(p.type, 'expense');
  assert.equal(p.amount, 120000);
  assert.equal(p.payee, 'Electricity Board Ts');
});

test('Axis UPI/P2M reference format', () => {
  const p = parseSms('INR 300.00 debited\nA/c no. XX1234\n11-12-26, 10:15:12\nUPI/P2M/434512345673/BLINKIT\nNot you? SMS BLOCKUPI Cust ID to 919951860002\nAxis Bank');
  assert.equal(p.amount, 30000);
  assert.equal(p.payee, 'Blinkit');
  assert.equal(p.ref, '434512345673');
  assert.equal(p.bank, 'Axis');
});

test('salary credit reads the amount, not the balance', () => {
  const p = parseSms('Avl Bal Rs 1,00,000.00. Rs 50,000.00 credited to a/c XX1234 on 01-12-26 by NEFT from ACME TECHNOLOGIES PVT LTD');
  assert.equal(p.type, 'income');
  assert.equal(p.amount, 5000000);
  assert.equal(p.payee, 'Acme Technologies Pvt Ltd');
});

test('ATM withdrawal is flagged so it can become a transfer to cash', () => {
  const p = parseSms('Rs.2000 withdrawn at ATM SBI MG ROAD from A/c XX1234 on 10-12-26. Avl bal Rs 5,000');
  assert.equal(p.atm, true);
  assert.equal(p.amount, 200000);
  assert.equal(p.payee, '');
});

test('refund counts as money in', () => {
  const p = parseSms('Refund of Rs 499.00 from FLIPKART has been credited to your a/c XX1234 on 09-12-26.');
  assert.equal(p.type, 'income');
  assert.equal(p.amount, 49900);
});

test('messages that are not payments are skipped', () => {
  for (const sms of [
    '123456 is your OTP for txn of Rs 450.00 at SWIGGY. Do not share it with anyone.',
    'Rs 1,500.00 will be debited from your a/c XX1234 on 15-12-26 towards NETFLIX mandate.',
    'Your credit card bill of Rs 12,000 is due on 20-12-26. Minimum amount due Rs 600.',
    'Payment of Rs 5,000.00 has been received on your ICICI Bank Credit Card XX9876. Thank you.',
    'Txn of Rs 999.00 on card XX9876 declined due to insufficient balance.',
    'Ramesh has requested money from you. Rs 200 will be debited on approval.',
    'Congratulations! You are pre-approved for a loan up to Rs 5,00,000. Apply now.',
    'Your a/c XX1234 balance is Rs 10,000 as on 11-12-26.',
  ]) assert.equal(parseSms(sms), null, sms);
});

test('dates in every shape banks use', () => {
  assert.equal(day(findDate('on 11-12-2026')), '2026-12-11');
  assert.equal(day(findDate('on 2026-12-11')), '2026-12-11');
  assert.equal(day(findDate('on 11 Dec 2026')), '2026-12-11');
  assert.equal(day(findDate('Dec 11, 2026')), '2026-12-11');
  assert.equal(findDate('on 31-02-26'), null);
  assert.equal(findDate('no date here'), null);
});

test('payee cleanup drops numbers and QR codes', () => {
  assert.equal(cleanPayee('swiggy@icici'), 'Swiggy');
  assert.equal(cleanPayee('paytmqr2810050501011@paytm'), '');
  assert.equal(cleanPayee('9876543210@ybl'), '');
  assert.equal(cleanPayee('your'), '');
});

test('splits several pasted messages', () => {
  const pasted = [
    'Rs.450.00 debited from a/c **1234 on 11-12-26 to VPA swiggy@icici (UPI Ref No 434512345678).',
    '',
    'Sent Rs.250.00',
    'From HDFC Bank A/C *1234',
    'To ZOMATO',
    'Rs.120 debited from a/c **1234 on 11-12-26 to VPA uber@axis.',
  ].join('\n');
  const msgs = splitMessages(pasted);
  assert.equal(msgs.length, 3);
  assert.match(msgs[1], /^Sent Rs\.250\.00 From HDFC Bank A\/C \*1234 To ZOMATO$/);
});

test('import id: same message twice gives the same id; ref wins', () => {
  const a = parseSms('Rs.450.00 debited from a/c **1234 on 11-12-26 to VPA swiggy@icici (UPI Ref No 434512345678).');
  const b = parseSms('Rs.450.00 debited from a/c **1234 on 11-12-26 to VPA swiggy@icici (UPI Ref No 434512345678).');
  assert.equal(importId(a), importId(b));
  assert.equal(importId(a), 'sms:ref:434512345678');
  const c = parseSms('Rs.80 debited from a/c **1234 on 11-12-26 to VPA chai@okaxis.');
  assert.match(importId(c), /^sms:expense:8000:2026-12-11:1234:chai$/);
});

test('matches the right account', () => {
  const accounts = [
    { name: 'Cash', type: 'Cash' },
    { name: 'HDFC Savings', type: 'Bank' },
    { name: 'ICICI Card', type: 'Credit Card' },
    { name: 'SBI 4321', type: 'Bank' },
  ];
  assert.equal(matchAccount({ last4: '4321', bank: 'SBI' }, accounts), 'SBI 4321');
  assert.equal(matchAccount({ last4: '1234', bank: 'HDFC' }, accounts), 'HDFC Savings');
  assert.equal(matchAccount({ last4: '9876', bank: 'ICICI', card: true }, accounts), 'ICICI Card');
  assert.equal(matchAccount({ last4: '', bank: 'Kotak' }, accounts), '');
});

test('what goes to the AI has no account digits, balances or reference numbers', () => {
  const r = redactSms('Rs.450.00 debited from a/c **1234 on 11-12-26 to VPA swiggy@icici (UPI Ref No 434512345678). Avl Bal Rs 12,345.67. Call 18002586161');
  assert.doesNotMatch(r, /1234\b|12,345|434512345678|18002586161/);
  assert.match(r, /Rs\.450\.00/);
  assert.match(r, /swiggy@icici/);
  assert.match(r, /11-12-26/);
  const card = redactSms('INR 2,499.00 spent using ICICI Bank Card XX9876 on 11-Dec-26 on AMAZON. Avl Limit: INR 1,20,000.00');
  assert.doesNotMatch(card, /9876|1,20,000/);
  assert.match(card, /2,499\.00/);
  const shortIds = redactSms('Rs.100 debited from account 8721345 to Metro. Ref No: AX123456. UPI/P2M/987654/Metro');
  assert.doesNotMatch(shortIds, /8721345|AX123456|987654/);
  assert.match(shortIds, /Metro/);
  assert.doesNotMatch(redactSms('SBI: ur A/cX1234 credited by Rs500'), /1234/);
});

test('Android shares route bank messages to local review, including messages to skip', () => {
  assert.equal(isSharedBankSms('Rs 200 debited from A/cX1234 to Metro'), true);
  assert.equal(isSharedBankSms('Your OTP for this transaction is 246810.'), true);
  assert.equal(isSharedBankSms('Payment of INR 300 failed. Please try again.'), true);
  assert.equal(isSharedBankSms('A/cX1234: Avl Bal Rs 12,500.'), true);
  assert.equal(isSharedBankSms('Lunch 450 and auto home 120'), false);
});

test('isNotPayment flags OTPs and reminders but not real debits', () => {
  assert.equal(isNotPayment('123456 is your OTP for txn of Rs 450.00'), true);
  assert.equal(isNotPayment('Rs.450.00 debited from a/c **1234 to VPA swiggy@icici'), false);
});
