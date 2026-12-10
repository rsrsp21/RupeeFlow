// Copies SQLite's WebAssembly binary out of node_modules into public/, so the
// browser can fetch it when the assistant runs a query on the device (see
// src/lib/client/localSql.js). Runs before every dev and production build,
// which keeps it in step with the installed sql.js version; the copy itself
// is git-ignored.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const dist = dirname(require.resolve('sql.js/dist/sql-wasm-browser.wasm'));
const outDir = join(process.cwd(), 'public', 'sqljs');
mkdirSync(outDir, { recursive: true });
copyFileSync(join(dist, 'sql-wasm-browser.wasm'), join(outDir, 'sql-wasm-browser.wasm'));
