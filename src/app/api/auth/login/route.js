import { login, jsonRes, errRes } from '@/lib/auth';

export async function POST(request) {
  try {
    return jsonRes(await login(await request.json().catch(() => ({}))));
  } catch (e) { return errRes(e); }
}
