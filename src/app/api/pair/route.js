import { requireUser, jsonRes, errRes, HttpError } from '@/lib/auth';
import { createPairing, cancelPairing } from '@/lib/records';

// A signed-in device parks a sealed copy of its key here for two minutes.
// The key that opens it is only in the QR code, never sent to the server.
export async function POST(request) {
  try {
    const userId = await requireUser(request);
    if (!userId) throw new HttpError('Unauthorized', 401);
    const { blob } = await request.json().catch(() => ({}));
    return jsonRes(await createPairing(userId, blob));
  } catch (e) { return errRes(e); }
}

export async function DELETE(request) {
  try {
    const userId = await requireUser(request);
    if (!userId) throw new HttpError('Unauthorized', 401);
    await cancelPairing(userId);
    return jsonRes({ ok: true });
  } catch (e) { return errRes(e); }
}
