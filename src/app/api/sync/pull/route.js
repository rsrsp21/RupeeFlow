// A large offline backlog, or a first sync on a new device, can outrun
// Vercel's default serverless timeout — raise the ceiling the same way the
// AI routes do.
export const maxDuration = 60;

import { requireUser, jsonRes, errRes, HttpError } from '@/lib/auth';
import { pullRecords } from '@/lib/records';

export async function GET(request) {
  try {
    const userId = await requireUser(request);
    if (!userId) throw new HttpError('Unauthorized', 401);
    const sp = new URL(request.url).searchParams;
    // Read before the query, so a row landing while it runs is still inside
    // the next pull's window rather than behind the cursor.
    const serverTime = Date.now();
    const page = await pullRecords(userId, sp.get('since'), sp.get('after') || '');
    return jsonRes({ ...page, serverTime });
  } catch (e) { return errRes(e); }
}
