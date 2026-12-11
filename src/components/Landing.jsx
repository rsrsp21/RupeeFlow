'use client';
// Marketing landing page shown to signed-out visitors. The page is built
// around one idea: the same ledger seen from two places. The hero shows your
// phone's readable copy beside the scrambled copy our server keeps, and each
// new entry seals itself on the way across. Sign-in/sign-up opens as a modal.
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Mic, ScanLine, MessageSquareText, Sparkles, Target, WifiOff, QrCode, ArrowRight,
  Lock, EyeOff, Smartphone, Eye, KeyRound, Server, ShieldCheck, Check,
} from 'lucide-react';
import { TAGLINE } from '@/lib/client/constants';
import { backdropMotion, panelMotion } from './modals/TxModal';
import AuthView from './AuthView';
import ThemeToggle from './ThemeToggle';

// Demo entries for the hero. Synthetic: nobody's real ledger.
const ENTRIES = [
  { note: 'Lunch with client', cat: 'Food & Dining', amt: -450, time: '13:12' },
  { note: 'Auto to office', cat: 'Transport', amt: -120, time: '09:41' },
  { note: 'Salary · Acme', cat: 'Income', amt: 85000, time: '09:02' },
  { note: 'Swiggy', cat: 'Food & Dining', amt: -386, time: '21:30' },
  { note: 'Electricity bill', cat: 'Bills & Utilities', amt: -1200, time: '18:05' },
  { note: 'Chai', cat: 'Food & Dining', amt: -30, time: '16:48' },
  { note: 'Amazon', cat: 'Shopping', amt: -2499, time: '11:26' },
];
const VISIBLE = 4;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// A deterministic stand-in for a sealed record, so the server render and the
// browser render agree. It only has to look like what the server stores.
function sealed(text, len = 30) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  let out = '';
  for (let i = 0; i < len; i++) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    out += B64[(h >>> 0) % 64];
  }
  return out;
}
const recId = (e) => sealed(e.note + e.time, 6).toLowerCase();

function formatAmt(p) {
  const s = Math.abs(p).toLocaleString('en-IN');
  return `${p < 0 ? '−' : '+'}₹${s}`;
}

// One server-side line. When it first appears it shows the readable text and
// scrambles it left to right into the sealed form: the moment of encryption.
function SealedLine({ entry, animate }) {
  const target = sealed(entry.note + entry.cat + entry.amt);
  const plain = `${entry.note} ${formatAmt(entry.amt)} ${entry.cat}`.padEnd(target.length, ' ').slice(0, target.length);
  // Decided once, on mount: a line that started sealing always finishes,
  // even after a newer entry takes the top spot.
  const sealing = useRef(animate).current;
  const [text, setText] = useState(sealing ? plain : target);
  const [done, setDone] = useState(!sealing);

  useEffect(() => {
    if (!sealing) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setText(target); setDone(true); return; }
    let edge = 0;
    const id = setInterval(() => {
      edge += 1;
      let s = '';
      for (let i = 0; i < target.length; i++) {
        if (i < edge - 6) s += target[i];
        else if (i < edge) s += B64[(Math.random() * 64) | 0];
        else s += plain[i];
      }
      setText(s);
      if (edge >= target.length + 6) { clearInterval(id); setText(target); setDone(true); }
    }, 28);
    return () => { clearInterval(id); setText(target); setDone(true); };
  }, [sealing, plain, target]);

  return (
    <span className={`seal-blob${done ? ' is-sealed' : ''}`} aria-hidden="true">
      <i>v1.</i>{text}
    </span>
  );
}

function TwoViews() {
  const [head, setHead] = useState(0); // index of the newest entry shown
  const [fresh, setFresh] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    if (ref.current) io.observe(ref.current);
    const id = setInterval(() => {
      if (!visible || document.hidden) return;
      setFresh(true);
      setHead((h) => (h + 1) % ENTRIES.length);
    }, 3600);
    return () => { clearInterval(id); io.disconnect(); };
  }, []);

  const rows = Array.from({ length: VISIBLE }, (_, i) => ENTRIES[(head - i + ENTRIES.length * 2) % ENTRIES.length]);

  return (
    <div className="two-views" ref={ref}>
      <div className="view-pane view-pane--phone">
        <div className="view-pane-head">
          <Smartphone size={14} strokeWidth={2} />
          <span>On your phone</span>
          <em>readable</em>
        </div>
        <ul>
          <AnimatePresence initial={false}>
            {rows.map((e) => (
              <motion.li key={e.note} layout="position"
                initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
                <span className="vp-note">{e.note}<small>{e.cat}</small></span>
                <b className={e.amt > 0 ? 'pos' : ''}>{formatAmt(e.amt)}</b>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>

      <div className="view-bridge" aria-hidden="true">
        <span><Lock size={13} strokeWidth={2.2} /></span>
      </div>

      <div className="view-pane view-pane--server">
        <div className="view-pane-head">
          <Server size={14} strokeWidth={2} />
          <span>On our server</span>
          <em>sealed</em>
        </div>
        <ul aria-label="The same entries as the server stores them: scrambled text it has no key for">
          <AnimatePresence initial={false}>
            {rows.map((e, i) => (
              <motion.li key={e.note} layout="position"
                initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}>
                <span className="vp-meta">rec_{recId(e)} · {e.time}</span>
                <SealedLine entry={e} animate={fresh && i === 0} />
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      </div>
    </div>
  );
}

// Hero chart: one month of spending against the budget's pace, drawn in.
// Demo data, labelled as such on the page; the projection mirrors the
// month-end estimate the app itself shows on Insights.
const DAILY = [1200, 2100, 900, 3400, 800, 1500, 600, 2200, 1900, 1400, 2240];
const BUDGET = 55000;
const DAYS = 31;
const CW = 320, CH = 150, PAD = 6;
const cx = (d) => PAD + (d / DAYS) * (CW - PAD * 2);
const cy = (v) => CH - PAD - (v / BUDGET) * (CH - PAD * 2 - 14);
const CUM = DAILY.reduce((a, v) => [...a, a[a.length - 1] + v], [0]);
const SPENT = CUM[CUM.length - 1];
const TODAY = DAILY.length;
const PROJECTED = Math.round((SPENT / TODAY) * DAYS);
const LINE = CUM.map((v, d) => `${d ? 'L' : 'M'}${cx(d).toFixed(1)} ${cy(v).toFixed(1)}`).join(' ');
const AREA = `${LINE} L${cx(TODAY).toFixed(1)} ${CH - PAD} L${cx(0)} ${CH - PAD} Z`;
const CATS = [
  { name: 'Food & Dining', pct: 38, amt: 6930 },
  { name: 'Bills & Utilities', pct: 26, amt: 4740 },
  { name: 'Transport', pct: 17, amt: 3100 },
];
const ease = [0.22, 1, 0.36, 1];
const inr = (n) => '₹' + n.toLocaleString('en-IN');

function HeroChart() {
  return (
    <div className="hero-chart">
      <div className="hc-head">
        <div>
          <span className="hc-label">Spent this month</span>
          <b className="hc-total">{inr(SPENT)}</b>
        </div>
        <span className="hc-pill">Under budget</span>
      </div>

      <svg className="hc-svg" viewBox={`0 0 ${CW} ${CH}`} role="img"
        aria-label={`Demo chart: ${inr(SPENT)} spent by day ${TODAY}, projected ${inr(PROJECTED)} against a ${inr(BUDGET)} budget`}>
        <defs>
          <linearGradient id="hcFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity=".32" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.33, 0.66].map((f) => (
          <line key={f} x1={PAD} x2={CW - PAD} y1={cy(BUDGET * f)} y2={cy(BUDGET * f)} className="hc-grid" />
        ))}
        <line x1={PAD} y1={cy(BUDGET)} x2={CW - PAD} y2={cy(BUDGET)} className="hc-pace" />
        <text x={PAD} y={cy(BUDGET) - 5} className="hc-tag">Budget {inr(BUDGET)}</text>
        <text x={cx(TODAY)} y={CH + 4} textAnchor="middle" className="hc-tag">Today</text>
        <motion.line x1={cx(TODAY)} y1={cy(SPENT)} x2={cx(DAYS)} y2={cy(PROJECTED)} className="hc-proj"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.5, duration: 0.5 }} />
        <motion.text x={cx(DAYS) - 2} y={cy(PROJECTED) - 7} textAnchor="end" className="hc-tag hc-tag--proj"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 1.7, duration: 0.5 }}>
          Month end ≈ {inr(PROJECTED)}
        </motion.text>
        <motion.path d={AREA} fill="url(#hcFill)"
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.7, duration: 0.8 }} />
        <motion.path d={LINE} className="hc-line"
          initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ delay: 0.3, duration: 1.2, ease }} />
        <motion.g initial={{ opacity: 0, scale: 0.4 }} animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 1.4, duration: 0.4, ease }} style={{ transformOrigin: `${cx(TODAY)}px ${cy(SPENT)}px` }}>
          <circle cx={cx(TODAY)} cy={cy(SPENT)} r="9" className="hc-ping" />
          <circle cx={cx(TODAY)} cy={cy(SPENT)} r="4" className="hc-dot" />
        </motion.g>
      </svg>

      <ul className="hc-cats">
        {CATS.map((c, i) => (
          <li key={c.name}>
            <span>{c.name}</span>
            <b>{inr(c.amt)}</b>
            <i><motion.em initial={{ scaleX: 0 }} animate={{ scaleX: c.pct / 40 }}
              transition={{ delay: 0.9 + i * 0.12, duration: 0.7, ease }} /></i>
          </li>
        ))}
      </ul>

      <motion.div className="hc-chip hc-chip--sms" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.9, duration: 0.5, ease }}>
        <MessageSquareText size={14} strokeWidth={2} />
        <span>Swiggy <b>−₹386</b><small>added from bank SMS</small></span>
      </motion.div>
      <motion.div className="hc-chip hc-chip--tip" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 2.2, duration: 0.5, ease }}>
        <Sparkles size={14} strokeWidth={2} />
        <span>Food is down 18%<small>vs last month, same days</small></span>
      </motion.div>
    </div>
  );
}

// The three ways in, each shown doing its job rather than described.
function CaptureSpeak() {
  return (
    <div className="cap-demo">
      <p className="cap-said"><Mic size={14} strokeWidth={2} /> “450 lunch with client, 120 auto to office”</p>
      <ul className="cap-out">
        <li><span>Lunch with client<small>Food & Dining</small></span><b>−₹450</b></li>
        <li><span>Auto to office<small>Transport</small></span><b>−₹120</b></li>
      </ul>
    </div>
  );
}
function CaptureSms() {
  return (
    <div className="cap-demo">
      <p className="cap-sms">
        Rs.386.00 debited from A/c XX1234 on 11-12-26 to VPA swiggy@icici. UPI Ref 4321…
      </p>
      <ul className="cap-out">
        <li><span>Swiggy<small>Food & Dining · HDFC</small></span><b>−₹386</b></li>
      </ul>
    </div>
  );
}
function CaptureScan() {
  return (
    <div className="cap-demo">
      <div className="cap-receipt" aria-hidden="true">
        <b>FRESH MART</b>
        <span>Atta 5kg<i>₹265</i></span>
        <span>Milk ×4<i>₹116</i></span>
        <span>Paneer<i>₹90</i></span>
        <span className="tot">Total incl. GST<i>₹471</i></span>
      </div>
      <ul className="cap-out">
        <li><span>Fresh Mart<small>Groceries · today</small></span><b>−₹471</b></li>
      </ul>
    </div>
  );
}

const CAPTURE = [
  { Icon: Mic, title: 'Say it', body: 'Speak the way you’d tell a friend, in English or Hinglish. One sentence can hold several entries.', Demo: CaptureSpeak },
  { Icon: MessageSquareText, title: 'Paste a bank SMS', body: 'Share or paste bank, card and UPI messages. Amounts and dates are read on your phone; you review before anything is added.', Demo: CaptureSms },
  { Icon: ScanLine, title: 'Scan the receipt', body: 'A photo gives you the merchant, the total after tax and discounts, the date and a category.', Demo: CaptureScan },
];

const MORE = [
  { Icon: Sparkles, title: 'Ask and insights', body: 'Ask “what did I spend on food in August?” and get a weekly review grounded in your own numbers.' },
  { Icon: Target, title: 'Budgets that keep pace', body: 'Category budgets with day-of-month pacing and carry-forward.' },
  { Icon: WifiOff, title: 'Works offline', body: 'Installs as an app. Log with no signal; it syncs when you’re back.' },
  { Icon: QrCode, title: 'Every device, one key', body: 'Sign in anywhere, or link a new device by scanning a QR code.' },
];

// The privacy promise, said plainly with its costs included: a promise with
// no cost reads as marketing, and the cost is the proof.
const PRIVACY = [
  { Icon: Lock, title: 'Encrypted before sync', body: 'Your device locks each entry before sending it to RupeeFlow. Only a device you’ve signed in on can open the synced copy.' },
  { Icon: EyeOff, title: 'Your password stays with you', body: 'Your device proves you know your password without sending it to us. We can’t use the stored login details to read your ledger.' },
  { Icon: Sparkles, title: 'AI is your choice', body: 'When you use Ask AI, Google receives your message and details used to answer it, such as spending totals. Other AI tools use the receipt, message or summary you choose to work with.' },
  { Icon: Smartphone, title: 'You choose which texts to import', body: 'Paste or share a bank message, then review the entry before adding it. RupeeFlow never connects to your bank or reads your inbox.' },
  { Icon: Eye, title: 'What’s visible during sync', body: 'We can see your sign-in email and which records changed when. Amounts, payees and notes stay encrypted in the synced copy.' },
  { Icon: KeyRound, title: 'Save your recovery code', body: 'Keep the code from sign-up somewhere safe. If you forget your password and lose the code, we can’t recover your ledger for you.' },
];

const rise = (i = 0) => ({
  initial: { opacity: 0, y: 14 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-60px' },
  transition: { duration: 0.45, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] },
});

export default function Landing() {
  const [authOpen, setAuthOpen] = useState(false);
  const open = () => setAuthOpen(true);

  return (
    <div className="landing">
      <header className="landing-nav">
        <div className="landing-brand">
          <svg viewBox="0 0 48 48" width="26" height="26"><use href="/icon.svg#mark" /></svg>
          <span>RupeeFlow</span>
        </div>
        <div className="landing-nav-actions">
          <a className="landing-nav-link" href="#privacy">Privacy</a>
          <ThemeToggle />
          <button className="btn ghost sm" onClick={open}>Sign in</button>
        </div>
      </header>

      <section className="landing-hero">
        <motion.div className="landing-hero-text"
          initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}>
          <h1 className="landing-title">Know where <span>every rupee</span> goes.</h1>
          <p className="landing-sub">
            Speak it, scan the receipt or paste the bank SMS. RupeeFlow files it under the right
            category, keeps your budgets on pace, and tells you each week what changed.
          </p>
          <div className="landing-cta">
            <button className="btn primary" style={{ width: 'auto' }} onClick={open}>
              Get started free <ArrowRight size={15} />
            </button>
            <a className="btn ghost" style={{ width: 'auto' }} href="#sealed">How it stays private</a>
          </div>
          <p className="landing-fine"><Check size={13} strokeWidth={2.4} /> Free <Check size={13} strokeWidth={2.4} /> No card <Check size={13} strokeWidth={2.4} /> Works offline</p>
        </motion.div>

        <motion.div className="landing-visual"
          initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.65, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}>
          <HeroChart />
          <p className="landing-visual-note">Demo data</p>
        </motion.div>
      </section>

      <section className="landing-sealed" id="sealed">
        <motion.div className="landing-sealed-copy" {...rise()}>
          <h2 className="landing-h2">Your phone reads it.<br />Our server can’t.</h2>
          <p>
            Every entry is locked on your phone before it syncs. What reaches us is scrambled text we have
            no key for, plus when each record changed so your devices stay in step.
          </p>
          <a className="landing-privacy-more" href="#privacy">What we can and can’t see <ArrowRight size={13} /></a>
        </motion.div>
        <motion.div className="landing-sealed-demo" {...rise(1)}>
          <TwoViews />
          <p className="landing-visual-note">Same entries, two places. Demo data.</p>
        </motion.div>
      </section>

      <section className="landing-capture">
        <motion.h2 className="landing-h2" {...rise()}>Log it the way it happened.</motion.h2>
        <div className="capture-list">
          {CAPTURE.map(({ Icon, title, body, Demo }, i) => (
            <motion.article className="capture-row" key={title} {...rise(i)}>
              <div className="capture-copy">
                <span className="capture-ico"><Icon size={18} strokeWidth={1.9} /></span>
                <h3>{title}</h3>
                <p>{body}</p>
              </div>
              <Demo />
            </motion.article>
          ))}
        </div>
        <ul className="more-list">
          {MORE.map(({ Icon, title, body }, i) => (
            <motion.li key={title} {...rise(i)}>
              <Icon size={16} strokeWidth={1.9} />
              <div><h3>{title}</h3><p>{body}</p></div>
            </motion.li>
          ))}
        </ul>
      </section>

      <section className="landing-privacy" id="privacy">
        <div className="landing-privacy-head">
          <span className="privacy-seal"><ShieldCheck size={20} strokeWidth={1.8} /></span>
          <h2 className="landing-h2">Your money is your business. Not ours.</h2>
          <p>
            Your ledger syncs with end-to-end encryption. Here’s what stays private, what you share when you use AI, and how to keep access to your entries.
          </p>
          <a className="landing-privacy-more" href="/privacy">Read the full privacy policy <ArrowRight size={13} /></a>
        </div>
        <dl className="landing-privacy-list">
          {PRIVACY.map(({ Icon, title, body }, i) => (
            <motion.div className="landing-privacy-item" key={title} {...rise(i % 2)}>
              <dt><Icon size={16} strokeWidth={1.9} />{title}</dt>
              <dd>{body}</dd>
            </motion.div>
          ))}
        </dl>
      </section>

      <section className="landing-close">
        <motion.div className="landing-close-inner" {...rise()}>
          <h2 className="landing-h2">Start your ledger in a minute.</h2>
          <p>Make an account, save your recovery code, and log your first expense by voice.</p>
          <button className="btn primary" style={{ width: 'auto' }} onClick={open}>
            Get started free <ArrowRight size={15} />
          </button>
        </motion.div>
      </section>

      <footer className="landing-footer">
        <div className="landing-brand">
          <svg viewBox="0 0 48 48" width="20" height="20"><use href="/icon.svg#mark" /></svg>
          <span>RupeeFlow</span>
        </div>
        <p>{TAGLINE} · End-to-end encrypted</p>
        <p className="muted small">
          © {new Date().getFullYear()} RupeeFlow · Created by Sri Ram Sai Pavan Relangi ·{' '}
          <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a>
        </p>
      </footer>

      <AnimatePresence>
        {authOpen && (
          <motion.div className="modal-backdrop" {...backdropMotion}
            onClick={(e) => { if (e.target === e.currentTarget) setAuthOpen(false); }}>
            <motion.div {...panelMotion}>
              <AuthView onClose={() => setAuthOpen(false)} />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
