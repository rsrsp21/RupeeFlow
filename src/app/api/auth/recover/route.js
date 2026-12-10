import { recover, jsonRes, errRes } from '@/lib/auth';

// Forgotten password, using the recovery code. See recover() in lib/auth.js.
export async function POST(request) {
  try {
    return jsonRes(await recover(await request.json().catch(() => ({}))));
  } catch (e) { return errRes(e); }
}
