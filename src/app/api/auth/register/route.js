import { register, jsonRes, errRes } from '@/lib/auth';

export async function POST(request) {
  try {
    return jsonRes(await register(await request.json().catch(() => ({}))));
  } catch (e) { return errRes(e); }
}
