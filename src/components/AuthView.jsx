'use client';
// Sign-in is a single screen; registration is split into steps (email ->
// password -> name -> recovery code) so no single step outgrows the
// fixed-size card and needs a scrollbar. All entry steps stay mounted in one
// <form>, so Enter advances naturally and native validation applies per
// visible step.
//
// Everything is end-to-end encrypted, so the password never leaves this
// device and nobody can reset it. The recovery code shown after sign-up is
// the only way back in without the password; the "Forgot password" screen
// takes it.
import { useState } from 'react';
import { Eye, EyeOff, Check, X, ArrowLeft, Copy, Download, ShieldCheck } from 'lucide-react';
import { useStore } from '@/lib/client/store';
import { PASSWORD_RULES } from '@/lib/passwordRules';
import { TAGLINE } from '@/lib/client/constants';

const STEP_HINTS = ['Create your account', 'Choose a password', 'What should we call you?'];
const LAST_STEP = 2;

export default function AuthView({ onClose }) {
  const { login, register, recoverAccount } = useStore();
  const [mode, setMode] = useState('login'); // login | register | recover
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // Set once the account exists: { recoveryCode, finish }.
  const [created, setCreated] = useState(null);

  const isRegister = mode === 'register';
  const ruleResults = PASSWORD_RULES.map((r) => ({ label: r.label, met: r.test(password) }));
  const passwordOk = ruleResults.every((r) => r.met);

  function switchMode(next) {
    setMode(next);
    setStep(0);
    setError('');
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    // Register advances a step instead of submitting until the last one.
    if (isRegister && step < LAST_STEP) { setStep((s) => s + 1); return; }
    setBusy(true);
    try {
      if (mode === 'login') await login(email, password);
      else if (mode === 'register') setCreated(await register(email, password, name));
      else await recoverAccount(email, code, password);
    } catch (err) { setError(err.message); }
    setBusy(false);
  }

  // Shared by every screen that takes a password — a plain helper (not a
  // component) so it can't remount and drop focus as `step` changes.
  const passwordField = (autoComplete, autoFocus, placeholder = 'Password') => (
    <div className="password-field">
      <input type={showPassword ? 'text' : 'password'} placeholder={placeholder} required minLength={8}
        autoComplete={autoComplete} autoFocus={autoFocus}
        value={password} onChange={(e) => setPassword(e.target.value)} />
      <button type="button" className="icon-btn password-eye" tabIndex={-1}
        onClick={() => setShowPassword((v) => !v)} title={showPassword ? 'Hide password' : 'Show password'}>
        {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );

  const checklist = (
    <ul className="password-checklist">
      {ruleResults.map((r) => (
        <li key={r.label} className={r.met ? 'met' : ''}>
          {r.met ? <Check size={12} strokeWidth={2.6} /> : <X size={12} strokeWidth={2.2} />} {r.label}
        </li>
      ))}
    </ul>
  );

  const busyLabel = mode === 'login' ? 'Unlocking…' : mode === 'register' ? 'Encrypting…' : 'Recovering…';
  const submitLabel = busy ? busyLabel
    : mode === 'login' ? 'Sign in'
    : mode === 'recover' ? 'Reset password'
    : step < LAST_STEP ? 'Continue' : 'Create account';
  const canSubmit = !busy
    && (!isRegister || step !== 1 || passwordOk)
    && (mode !== 'recover' || passwordOk);

  const hint = created ? 'Save your recovery code'
    : isRegister ? STEP_HINTS[step]
    : mode === 'recover' ? 'Reset your password'
    : TAGLINE;

  const card = (
    <div className="auth-card fade-up">
      {onClose && !created && (
        <button type="button" className="icon-btn auth-close" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>
      )}
      {!created && ((isRegister && step > 0) || mode === 'recover') && (
        <button type="button" className="icon-btn auth-back" aria-label="Back"
          onClick={() => { if (mode === 'recover') switchMode('login'); else { setStep((s) => s - 1); setError(''); } }}>
          <ArrowLeft size={17} />
        </button>
      )}
      <div className="logo-lockup">
        <svg className="logo" viewBox="0 0 48 48" width="52" height="52"><use href="/icon.svg#mark" /></svg>
        <h1>RupeeFlow</h1>
        <p className="tagline">{hint}</p>
      </div>

      {created ? (
        <RecoveryCodeStep code={created.recoveryCode} email={email} onDone={created.finish} />
      ) : (
        <>
          {isRegister && (
            <div className="auth-steps" aria-hidden="true">
              {STEP_HINTS.map((_, i) => <span key={i} className={i === step ? 'on' : ''} />)}
            </div>
          )}

          <form onSubmit={submit} autoComplete="on">
            {mode === 'login' && (
              <>
                <input type="email" placeholder="Email" required autoComplete="email"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
                {passwordField('current-password', false)}
              </>
            )}

            {isRegister && step === 0 && (
              <input type="email" placeholder="Email" required autoComplete="email" autoFocus
                value={email} onChange={(e) => setEmail(e.target.value)} />
            )}

            {isRegister && step === 1 && (
              <>
                {passwordField('new-password', true)}
                {checklist}
              </>
            )}

            {isRegister && step === LAST_STEP && (
              <input type="text" placeholder="Name (optional)" autoComplete="name" autoFocus
                value={name} onChange={(e) => setName(e.target.value)} />
            )}

            {mode === 'recover' && (
              <>
                <input type="email" placeholder="Email" required autoComplete="email"
                  value={email} onChange={(e) => setEmail(e.target.value)} />
                <input type="text" placeholder="Recovery code" required autoComplete="off" spellCheck={false}
                  className="recovery-input" value={code} onChange={(e) => setCode(e.target.value)} />
                {passwordField('new-password', false, 'New password')}
                {checklist}
              </>
            )}

            <button type="submit" className="btn primary" disabled={!canSubmit}>{submitLabel}</button>

            {mode === 'login' && (
              <p className="auth-switch">
                <a href="#" onClick={(e) => { e.preventDefault(); switchMode('recover'); }}>Forgot password?</a>
              </p>
            )}
            {mode !== 'recover' && (
              <p className="auth-switch">
                {isRegister ? 'Have an account? ' : 'New here? '}
                <a href="#" onClick={(e) => { e.preventDefault(); switchMode(isRegister ? 'login' : 'register'); }}>
                  {isRegister ? 'Sign in instead' : 'Create an account'}
                </a>
              </p>
            )}
            {isRegister && (
              <p className="auth-note">
                <ShieldCheck size={12} style={{ verticalAlign: '-2px' }} /> End-to-end encrypted. Your password never leaves
                this device, and nobody else can read your entries, including us. By creating an account you agree to
                the <a href="/terms" target="_blank" rel="noreferrer">terms</a> and{' '}
                <a href="/privacy" target="_blank" rel="noreferrer">privacy policy</a>.
              </p>
            )}
            {mode === 'login' && (
              <p className="auth-note">
                Signed in on another device? Open Settings there, choose Link a device, and scan the code with this one.
              </p>
            )}
            <p className="auth-error">{error}</p>
          </form>
        </>
      )}
    </div>
  );

  if (onClose) return card;
  return <div className="auth">{card}</div>;
}

// Shown once, straight after sign-up. Continuing needs an explicit "I've
// saved it", because a code that was never written down is the same as no
// code at all — and without one, a forgotten password means the data is gone.
export function RecoveryCodeStep({ code, email, onDone, doneLabel = 'Continue' }) {
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  async function copy() {
    try { await navigator.clipboard.writeText(code); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { setError('Copy failed. Write the code down instead.'); }
  }

  function download() {
    const text = `RupeeFlow recovery code\n\nAccount: ${email}\nRecovery code: ${code}\n\n`
      + 'This is the only way to reach your data if you forget your password.\n'
      + 'Nobody else can reset it, because nobody else can read your data.\n'
      + 'Keep it somewhere safe and private.\n';
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'rupeeflow-recovery-code.txt';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function done() {
    setBusy(true); setError('');
    try { await onDone(); } catch (e) { setError(e.message); setBusy(false); }
  }

  return (
    <div className="recovery-step">
      <p className="muted small">
        <ShieldCheck size={13} style={{ verticalAlign: '-2px' }} /> Your data is encrypted on your device, and nobody else
        can read it, including us. If you forget your password, this code is the only way back in.
      </p>
      <code className="recovery-code" aria-label="Recovery code">{code}</code>
      <div className="recovery-actions">
        <button type="button" className="btn ghost" onClick={copy}><Copy size={14} /> {copied ? 'Copied' : 'Copy'}</button>
        <button type="button" className="btn ghost" onClick={download}><Download size={14} /> Save as file</button>
      </div>
      <label className="recovery-confirm">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I&apos;ve saved my recovery code somewhere safe</span>
      </label>
      <button type="button" className="btn primary" disabled={!saved || busy} onClick={done}>
        {busy ? 'Opening…' : doneLabel}
      </button>
      <p className="auth-error">{error}</p>
    </div>
  );
}
