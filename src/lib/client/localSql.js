// Runs the assistant's query on the device, so the ledger never has to leave
// it to answer "what did chicken cost in August".
//
// SQLite compiled to WebAssembly (sql.js), the same dialect the model writes
// for. It is about 700 KB, so it is fetched only the first time a question
// needs a query, and the service worker keeps it for offline use after that.
// The .wasm file is copied into public/sqljs by scripts/copy-sql-wasm.mjs.
import { validateSql, txViewRows, limitedSql, TX_COLUMNS } from '../askSql';

let sqlPromise;
function loadSql() {
  if (!sqlPromise) {
    sqlPromise = import('sql.js/dist/sql-wasm-browser.js')
      .then((m) => (m.default || m)({ locateFile: (file) => `/sqljs/${file}` }))
      .catch((e) => { sqlPromise = null; throw e; });
  }
  return sqlPromise;
}

// A fresh in-memory database per question, holding only this user's own
// entries, thrown away straight after. Returns plain objects, at most 200.
export async function runLocalQuery(sql, ledger) {
  const check = validateSql(sql);
  if (!check.ok) throw new Error(`query rejected: ${check.reason}`);
  const SQL = await loadSql();
  const db = new SQL.Database();
  try {
    db.run(`CREATE TABLE tx (type TEXT, rupees REAL, category TEXT, note TEXT, project TEXT,
      account TEXT, to_account TEXT, source TEXT, day TEXT, month TEXT, year TEXT, occurred_at INTEGER)`);
    const insert = db.prepare(`INSERT INTO tx (${TX_COLUMNS.join(',')}) VALUES (${TX_COLUMNS.map(() => '?').join(',')})`);
    db.run('BEGIN');
    for (const row of txViewRows(ledger)) insert.run(row);
    db.run('COMMIT');
    insert.free();
    const res = db.exec(limitedSql(check.sql));
    if (!res.length) return [];
    const { columns, values } = res[0];
    return values.map((v) => Object.fromEntries(columns.map((c, i) => [c, v[i]])));
  } finally {
    db.close();
  }
}
