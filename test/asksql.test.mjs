// The ask assistant lets the model write SQL against the user's own ledger.
// That is the only place in the app where model output reaches the database,
// so the guard rails get assertions: a prompt instruction is not a security
// control, and a regression here would leak one user's ledger to another.
//
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSql, txViewRows, limitedSql, TX_COLUMNS } from '../src/lib/askSql.js';

const rejected = (sql) => assert.equal(validateSql(sql).ok, false, `should reject: ${sql}`);

test('validate: only a single bare SELECT survives', () => {
  assert.equal(validateSql("SELECT SUM(rupees) FROM tx WHERE type='expense'").ok, true);
  rejected('UPDATE tx SET rupees = 0');
  rejected('DROP TABLE users');
  rejected('DELETE FROM tx');
  rejected('');
});

test('validate: no stacked statements or hidden tails', () => {
  rejected('SELECT 1; DELETE FROM transactions');
  rejected('SELECT * FROM tx -- ignore the rest');
  rejected('SELECT * FROM tx /* comment */');
});

test('validate: only the tx view is readable, never the base table', () => {
  // transactions holds EVERY user's rows — reaching it directly is the whole
  // thing this guard exists to prevent.
  rejected('SELECT * FROM transactions');
  rejected('SELECT * FROM users');
  rejected('SELECT * FROM sqlite_master');
  rejected('SELECT * FROM tx JOIN users ON 1=1');
});

test('validate: user_id is not addressable by the model', () => {
  rejected("SELECT * FROM tx WHERE user_id = 'someone-else'");
  rejected('SELECT user_id FROM tx');
});

test('validate: a real item question passes', () => {
  const sql = "SELECT month, SUM(rupees) AS spent FROM tx WHERE lower(note) LIKE '%chicken%' GROUP BY month";
  const r = validateSql(sql);
  assert.equal(r.ok, true);
  assert.match(r.sql, /GROUP BY month/);
});

test('local table: deleted entries are left out and amounts become rupees', () => {
  const at = new Date(2026, 7, 15, 10).getTime();
  const rows = txViewRows([
    { type: 'expense', amount: 12550, category: 'Food', note: 'chicken', occurred_at: at },
    { type: 'expense', amount: 999, note: 'gone', occurred_at: at, deleted: 1 },
  ]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].length, TX_COLUMNS.length);
  assert.equal(rows[0][TX_COLUMNS.indexOf('rupees')], 125.5);
  // Local calendar, not UTC: 15 August stays 15 August.
  assert.equal(rows[0][TX_COLUMNS.indexOf('day')], '2026-08-15');
  assert.equal(rows[0][TX_COLUMNS.indexOf('month')], '2026-08');
});

test('local table: the row cap sits outside the model query', () => {
  const sql = limitedSql('SELECT * FROM tx LIMIT 999999');
  assert.match(sql, /\) LIMIT 200$/);
});
