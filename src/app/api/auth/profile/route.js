import { requireUser, deleteAccount, jsonRes, errRes, HttpError } from '@/lib/auth';

// The name now lives in the user's encrypted profile record, so the only
// thing left to do here is delete the account.
export async function DELETE(request) {
  try {
    const userId = await requireUser(request);
    if (!userId) throw new HttpError('Unauthorized', 401);
    await deleteAccount(userId);
    return jsonRes({ ok: true });
  } catch (e) { return errRes(e); }
}
