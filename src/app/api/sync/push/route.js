// A large offline backlog, or a first sync on a new device, can outrun
// Vercel's default serverless timeout — raise the ceiling the same way the
// AI routes do.
export const maxDuration = 60;

import { requireUser, jsonRes, errRes, HttpError } from '@/lib/auth';
import { pushRecords } from '@/lib/records';

// Encrypted records from the device's outbox. Stored as-is; never opened.
export async function POST(request) {
  try {
    const userId = await requireUser(request);
    if (!userId) throw new HttpError('Unauthorized', 401);
    const body = await request.json().catch(() => ({}));
    return jsonRes(await pushRecords(userId, body?.records));
  } catch (e) { return errRes(e); }
}
