import { requireUser, replaceRecovery, jsonRes, errRes, HttpError } from '@/lib/auth';

// Swap in a new recovery code from a signed-in device.
export async function PUT(request) {
  try {
    const userId = await requireUser(request);
    if (!userId) throw new HttpError('Unauthorized', 401);
    return jsonRes(await replaceRecovery(userId, await request.json().catch(() => ({}))));
  } catch (e) { return errRes(e); }
}
