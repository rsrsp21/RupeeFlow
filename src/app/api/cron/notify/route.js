// Scheduled push sender. Four daily slots, driven by ?slot= on the same
// endpoint, each hit by its own external cron trigger with the CRON_SECRET
// bearer:
//   morning   (9:00 IST)   recap of yesterday
//   afternoon (14:00 IST)  a check-in on today so far against your usual day
//   evening   (20:30 IST)  today's summary or a first nudge, plus budget,
//                          weekly (Sundays) and mid-month alerts
//   late      (22:30 IST)  a last nudge, only if still nothing logged today
//
// Everything a user records is end-to-end encrypted, so this server cannot
// see a single amount. It sends only WHICH slot fired and the user's
// notification settings; the phone's service worker writes the actual
// message from its own copy of the data (see the push handler in sw.js).
//
// The one thing decided here is "has this user logged anything today", from
// sync timestamps alone (when an encrypted entry last arrived) — never from
// what it says.
export const runtime = 'nodejs';
export const maxDuration = 60;

import { jsonRes, errRes, HttpError } from '@/lib/auth';
import { sendToUser } from '@/lib/push';
import { q } from '@/lib/db';

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export async function POST(request) {
  try {
    const secret = process.env.CRON_SECRET;
    const auth = request.headers.get('authorization') || '';
    if (!secret || auth !== `Bearer ${secret}`) throw new HttpError('Unauthorized', 401);

    const slot = new URL(request.url).searchParams.get('slot') || 'evening';
    if (!['morning', 'afternoon', 'evening', 'late'].includes(slot)) {
      throw new HttpError('slot must be morning, afternoon, evening, or late');
    }

    const nowIst = new Date(Date.now() + IST_OFFSET_MS);
    const dayStart = Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate()) - IST_OFFSET_MS;

    const [subs, loggedToday] = await Promise.all([
      q(`SELECT DISTINCT p.user_id, u.notify_summary, u.notify_missed, u.notify_budget, u.notify_weekly, u.notify_midmonth
           FROM push_subscriptions p JOIN vault_users u ON p.user_id = u.id`),
      q(`SELECT DISTINCT user_id FROM records WHERE kind = 'tx' AND server_at >= ?`, [dayStart]),
    ]);
    const active = new Set(loggedToday.rows.map((r) => r.user_id));

    let sent = 0;
    for (const u of subs.rows) {
      const prefs = {
        summary: u.notify_summary !== 0, missed: u.notify_missed !== 0, budget: u.notify_budget !== 0,
        weekly: u.notify_weekly !== 0, midmonth: u.notify_midmonth !== 0,
      };
      const isActive = active.has(u.user_id);
      // Skip pushes that would have nothing to say. A push the phone then
      // shows nothing for counts against the browser's patience with silent
      // pushes, so this filters on everything known here.
      const worth = slot === 'morning' ? prefs.summary
        : slot === 'afternoon' ? prefs.missed
        : slot === 'evening' ? (prefs.summary || prefs.budget || prefs.weekly || prefs.midmonth || (prefs.missed && !isActive))
        : prefs.missed && !isActive;
      if (!worth) continue;
      sent += await sendToUser(u.user_id, { slot, prefs, active: isActive, tag: `slot-${slot}` });
    }
    return jsonRes({ ok: true, slot, candidates: subs.rows.length, sent });
  } catch (e) { return errRes(e); }
}

// Vercel Cron issues GET requests; same handler, same auth check.
export const GET = POST;
