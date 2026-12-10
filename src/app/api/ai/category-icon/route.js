// Gemini calls can exceed Vercel's 10s default — raise the ceiling.
export const maxDuration = 60;

import { requireUser, jsonRes, errRes, HttpError } from '@/lib/auth';
import { categoryIcon } from '@/lib/gemini';
import { sanitizeSvg } from '@/lib/svgSanitize';

// Draws an icon for a new category and hands it back. Saving the category is
// the device's job now: it goes into the user's encrypted category list.
export async function POST(request) {
  try {
    if (!(await requireUser(request))) throw new HttpError('Unauthorized', 401);
    const { name } = await request.json().catch(() => ({}));
    if (!name || !name.trim()) throw new HttpError('Category name required');

    const out = await categoryIcon(name.trim());
    // A rejected or malformed SVG still lets the category be created; it
    // just renders with the generic fallback icon.
    const svg = sanitizeSvg(out?.svg);
    const color = /^#[0-9a-fA-F]{3,8}$/.test(out?.color || '') ? out.color : '#9ca3af';
    return jsonRes({ name: name.trim().slice(0, 60), icon_svg: svg || '', color });
  } catch (e) { return errRes(e); }
}
