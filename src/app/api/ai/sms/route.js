// Gemini calls can exceed Vercel's 10s default — raise the ceiling.
export const maxDuration = 60;

import { requireUser, jsonRes, errRes, HttpError } from '@/lib/auth';
import { readBankSms } from '@/lib/gemini';

// Stateless like every AI route: the redacted messages are read, answered
// and forgotten. Nothing is stored or logged.
export async function POST(request) {
  try {
    if (!(await requireUser(request))) throw new HttpError('Unauthorized', 401);
    const { messages, customCategories, history, today } = await request.json().catch(() => ({}));
    if (!Array.isArray(messages) || !messages.length) throw new HttpError('Messages required');
    if (messages.length > 40) throw new HttpError('At most 40 messages at a time');
    const clean = messages.map((m) => ({ i: Number(m?.i) || 0, text: String(m?.text || '').slice(0, 600) }))
      .filter((m) => m.text.trim());
    const out = await readBankSms(clean,
      Array.isArray(customCategories) ? customCategories.slice(0, 100).map(String) : [],
      Array.isArray(history) ? history.slice(0, 60) : [],
      typeof today === 'string' ? today : '');
    return jsonRes({ items: Array.isArray(out?.items) ? out.items : [] });
  } catch (e) { return errRes(e); }
}
