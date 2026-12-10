// Gemini calls can exceed Vercel's 10s default — raise the ceiling.
export const maxDuration = 60;

import { requireUser, jsonRes, errRes, HttpError } from '@/lib/auth';
import { askQuestion, writeSqlForQuestion, answerFromRows } from '@/lib/gemini';
import { validateSql, SQL_SCHEMA_NOTE } from '@/lib/askSql';

// The assistant answers questions without the ledger ever leaving the phone.
//
//   stage "plan"    the question (plus the user's category names) goes to the
//                   model, which writes a query. No entries are sent.
//   (on device)     the query runs against the phone's own copy of the ledger.
//   stage "answer"  only the query's result rows come back here to be put
//                   into words — or, for balance-type questions that need no
//                   query, the on-device summary does.
//
// The server keeps none of it: nothing here touches the database, and nothing
// is logged.
export async function POST(request) {
  try {
    if (!(await requireUser(request))) throw new HttpError('Unauthorized', 401);
    const { stage, question, summary, today, categories, rows } = await request.json().catch(() => ({}));
    if (!question) throw new HttpError('Question required');

    if (stage === 'plan') {
      const categoryList = (Array.isArray(categories) ? categories : [])
        .map((c) => String(c).slice(0, 60)).slice(0, 40).join(', ');
      try {
        const plan = await writeSqlForQuestion(question, SQL_SCHEMA_NOTE, categoryList, today || '');
        if (!plan?.need_sql || !plan.sql) return jsonRes({ sql: null });
        // Checked here and again on the device before it runs. A rejected
        // query is never repaired: the answer falls back to the summary.
        const check = validateSql(plan.sql);
        return jsonRes({ sql: check.ok ? check.sql : null });
      } catch {
        return jsonRes({ sql: null });
      }
    }

    if (Array.isArray(rows)) {
      return jsonRes({ answer: (await answerFromRows(question, rows.slice(0, 200), summary)).trim() });
    }
    return jsonRes({ answer: (await askQuestion(question, summary)).trim() });
  } catch (e) { return errRes(e); }
}
