'use client';
// Paste or share bank SMS → review → add. Two readers work together:
//   - on the device, rules (lib/smsParse.mjs) read the amount, date, type and
//     the bank's reference number. Those are the facts, and rules can't
//     invent a number the way a model can.
//   - the AI suggests a payee and a category for recognised payments. It only ever sees
//     the message with account digits, balances and reference numbers
//     removed (redactSms).
// If the AI is unreachable, the device's reading is used on its own.
import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { MessageSquareText, ArrowLeft, ShieldCheck } from 'lucide-react';
import { useStore } from '@/lib/client/store';
import { CATEGORIES, AUTO_RULES, rupees } from '@/lib/client/constants';
import { todayISO } from '@/lib/client/period';
import {
  splitMessages, parseSms, redactSms, importId, matchAccount,
} from '@/lib/smsParse.mjs';
import { backdropMotion, panelMotion } from './TxModal';

const AI_BATCH = 40;
const DAY = 86400000;

function guessCategory(text) {
  for (const [re, cat] of AUTO_RULES) if (re.test(text)) return cat;
  return '';
}

function fmtDay(t) {
  return new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

export default function ImportSmsModal({ onClose, initialText = '' }) {
  const store = useStore();
  const [text, setText] = useState(initialText);
  const [rows, setRows] = useState(null);
  const [skipped, setSkipped] = useState(0);
  const [busy, setBusy] = useState(false);
  const [aiNote, setAiNote] = useState('');
  const [fallbackAccount] = useState(() => {
    const a = store.accounts;
    return (a.find((x) => x.type === 'Bank') || a.find((x) => x.type === 'UPI') || a[0])?.name || '';
  });

  const categoryNames = useMemo(
    () => [...Object.keys(CATEGORIES), ...store.customCategories.map((c) => c.name)],
    [store.customCategories]);
  const cashAccount = store.accounts.find((a) => a.type === 'Cash')?.name || '';

  // Anything imported before, including entries since deleted: deleting an
  // imported entry is a decision, and re-pasting the same SMS shouldn't undo it.
  const imported = useMemo(() => new Set(
    Object.values(store.txs || {}).map((t) => t.import_id).filter(Boolean)), [store.txs]);

  function knownCategory(name) {
    const n = String(name || '').trim().toLowerCase();
    if (!n) return '';
    return categoryNames.find((c) => c.toLowerCase() === n) || '';
  }

  async function read() {
    const msgs = splitMessages(text);
    if (!msgs.length || busy) return;
    setBusy(true); setAiNote('');

    // 1. On the device.
    const local = msgs.map((m) => ({ text: m, p: parseSms(m) }));

    // 2. The AI, on redacted text, only for payments identified on the device.
    const ai = new Map();
    const ask = local.flatMap((x, i) => x.p ? [{ i, text: redactSms(x.text) }] : []);
    try {
      for (let k = 0; k < ask.length; k += AI_BATCH) {
        const out = await store.api('/ai/sms', {
          method: 'POST',
          body: JSON.stringify({
            messages: ask.slice(k, k + AI_BATCH).map(({ i, text: t }) => ({ i, text: t })),
            customCategories: store.customCategories.map((c) => c.name),
            history: store.noteHistory().slice(0, 40),
            today: todayISO(),
          }),
        });
        for (const it of out.items || []) ai.set(Number(it.i), it);
      }
    } catch {
      setAiNote('The AI couldn’t be reached, so these were read on this device only. Check the categories.');
    }

    // 3. Enrich each local payment with the suggested name and category.
    const now = Date.now();
    const seen = new Set();
    let skip = 0;
    const out = [];
    local.forEach((x, i) => {
      const a = ai.get(i);
      const p = x.p;
      if (!p) { skip++; return; }

      const payee = String(a?.payee || '').trim().slice(0, 60) || p.payee;
      const id = importId(p);
      const dup = imported.has(id) || seen.has(id);
      seen.add(id);
      // A date in the future is a misread year, not a prediction.
      const when = p.date && p.date <= now + DAY ? p.date : now;
      const account = matchAccount(p, store.accounts) || fallbackAccount;
      const atm = p.atm && p.type === 'expense';
      out.push({
        key: `${i}-${id}`,
        txId: crypto.randomUUID(),
        id,
        include: !dup && !(atm && !cashAccount),
        dup,
        atm,
        type: atm ? 'transfer' : p.type,
        amount: p.amount,
        when,
        note: atm ? 'ATM withdrawal' : (payee || (p.type === 'income' ? 'Money received' : 'Payment')),
        account,
        category: atm ? '' : (knownCategory(a?.category) || guessCategory(`${payee} ${p.text}`)),
        text: p.text,
      });
    });
    setSkipped(skip);
    setRows(out);
    setBusy(false);
  }

  const update = (key, patch) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const chosen = (rows || []).filter((r) => r.include && !r.dup);
  const total = chosen.reduce((s, r) => s + (r.type === 'income' ? r.amount : r.type === 'expense' ? -r.amount : 0), 0);

  async function add() {
    if (!chosen.length || busy) return;
    setBusy(true);
    const now = Date.now();
    try {
      for (const r of chosen) {
        await store.saveTx({
          id: r.txId,
          type: r.type,
          amount: r.amount,
          category: r.category,
          note: r.note.slice(0, 200),
          account: r.account || store.accounts[0]?.name || 'Cash',
          to_account: r.atm ? cashAccount : '',
          project: '',
          occurred_at: r.when,
          created_at: now, updated_at: now, rev: 1, deleted: 0,
          source: 'sms',
          import_id: r.id,
        });
        update(r.key, { include: false, dup: true });
      }
    } catch {
      setBusy(false);
      store.toast('Couldn’t save all entries. Retry the remaining selection.');
      return;
    }
    store.toast(`Added ${chosen.length} ${chosen.length > 1 ? 'entries' : 'entry'} from SMS ✓`);
    onClose();
  }

  return (
    <motion.div className="modal-backdrop" {...backdropMotion}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <motion.div className="modal sms-modal" {...panelMotion}>
        <div className="modal-head">
          <h3>
            {rows && (
              <button className="icon-btn sms-back" onClick={() => setRows(null)} aria-label="Back"><ArrowLeft size={15} /></button>
            )}
            <MessageSquareText size={15} style={{ verticalAlign: '-2px' }} /> Import bank SMS
          </h3>
          <button className="icon-btn" onClick={onClose}>✕</button>
        </div>

        {!rows ? (
          <>
            <textarea autoFocus rows={6} value={text} onChange={(e) => setText(e.target.value)}
              placeholder={'Paste one or more bank SMS here.\n\nRs.450.00 debited from a/c **1234 on 11-12-26 to VPA swiggy@icici…'} />
            <p className="muted small" style={{ marginTop: 8 }}>
              Copy messages from your SMS app and paste them here, as many as you like. On Android you can also
              long-press a bank message, tap Share, and pick RupeeFlow.
            </p>
            <p className="sms-privacy">
              <ShieldCheck size={12} /> Amounts and dates are read on this phone. To name payees and pick
              categories, the AI sees each message with account numbers, balances and reference numbers removed.
              Nothing is stored.
            </p>
            <button className="btn primary" onClick={read} disabled={busy || !text.trim()} style={{ marginTop: 14 }}>
              {busy ? 'Reading…' : 'Read messages'}
            </button>
          </>
        ) : (
          <>
            {aiNote && <p className="sms-note">{aiNote}</p>}
            {!rows.length ? (
              <p className="muted small">No payments found in that. OTPs, reminders, offers and balance alerts are skipped.</p>
            ) : (
              <div className="sms-list">
                {rows.map((r) => (
                  <div key={r.key} className={`sms-row ${r.include && !r.dup ? '' : 'off'}`}>
                    <input type="checkbox" checked={r.include && !r.dup} disabled={r.dup || (r.atm && !cashAccount)}
                      onChange={(e) => update(r.key, { include: e.target.checked })} aria-label={`Include ${r.note}`} />
                    <div className="sms-main">
                      <input className="sms-note-input" value={r.note} maxLength={200}
                        onChange={(e) => update(r.key, { note: e.target.value })} aria-label="Note" />
                      <div className="sms-meta">
                        <span>{fmtDay(r.when)}</span>
                        {!r.atm && store.accounts.length <= 1 && r.account && <span>{r.account}</span>}
                        {r.atm && <span>{r.account} → {cashAccount || 'no cash account'}</span>}
                        {r.dup && <span className="sms-tag">Already added</span>}
                        {r.atm && !cashAccount && <span className="sms-tag">Add a Cash account to track this</span>}
                      </div>
                      {!r.atm && store.accounts.length > 1 && (
                        <select className="sms-cat" value={r.account} onChange={(e) => update(r.key, { account: e.target.value })}
                          aria-label="Account" disabled={r.dup}>
                          {store.accounts.map((a) => <option key={a.name} value={a.name}>{a.name}</option>)}
                        </select>
                      )}
                      {!r.atm && (
                        <select className="sms-cat" value={r.category} onChange={(e) => update(r.key, { category: e.target.value })}
                          aria-label="Category" disabled={r.dup}>
                          <option value="">Uncategorised</option>
                          {categoryNames.map((c) => <option key={c} value={c}>{c}</option>)}
                        </select>
                      )}
                    </div>
                    <div className={`sms-amt ${r.type}`}>{r.type === 'income' ? '+' : r.type === 'expense' ? '−' : ''}{rupees(r.amount)}</div>
                  </div>
                ))}
              </div>
            )}
            {skipped > 0 && (
              <p className="muted small" style={{ marginTop: 10 }}>
                Skipped {skipped} {skipped > 1 ? 'messages' : 'message'} we couldn’t identify as a completed payment.
              </p>
            )}
            <button className="btn primary" onClick={add} disabled={busy || !chosen.length} style={{ marginTop: 14 }}>
              {busy ? 'Adding…' : chosen.length
                ? `Add ${chosen.length} ${chosen.length > 1 ? 'entries' : 'entry'} · ${total < 0 ? '−' : ''}${rupees(Math.abs(total))}`
                : 'Nothing selected'}
            </button>
          </>
        )}
      </motion.div>
    </motion.div>
  );
}
