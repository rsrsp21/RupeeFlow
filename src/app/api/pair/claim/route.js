import { signJWT, jsonRes, errRes } from '@/lib/auth';
import { claimPairing } from '@/lib/records';

// The new device presents the code from the QR. Holding a live, unused code
// is the proof: it was on the signed-in device's screen moments ago.
export async function POST(request) {
  try {
    const { code } = await request.json().catch(() => ({}));
    const { user_id, email, blob } = await claimPairing(code);
    return jsonRes({ token: await signJWT({ sub: user_id, email }), email, user_id, blob });
  } catch (e) { return errRes(e); }
}
