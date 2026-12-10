'use client';
// Where a QR code from "Link a device" lands. The link's "#" part carries the
// one-off pairing code and the key that opens the hand-off; browsers never
// send that part to a server, so only this device ever sees the key.
//
// Linking waits for a tap rather than happening on load, so nothing is used
// up just by something opening the link (a link preview, say).
import { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { StoreProvider, useStore } from '@/lib/client/store';

export default function PairPage() {
  return <StoreProvider><Pair /></StoreProvider>;
}

function Pair() {
  const store = useStore();
  const [parts, setParts] = useState(null);
  const [state, setState] = useState('ready'); // ready | busy | error
  const [error, setError] = useState('');

  useEffect(() => {
    const [code, key] = window.location.hash.slice(1).split('.');
    // Out of the address bar and history at once: the link is single use, but
    // there's no reason to leave the key sitting in either.
    window.history.replaceState(null, '', '/pair');
    if (code && key) setParts({ code, key });
    else { setState('error'); setError('This link is incomplete. Scan the QR code again.'); }
  }, []);

  async function link() {
    setState('busy'); setError('');
    try {
      await store.claimPairing(parts.code, parts.key);
      window.location.replace('/');
    } catch (e) { setState('error'); setError(e.message); }
  }

  return (
    <div className="auth">
      <div className="auth-card fade-up">
        <div className="logo-lockup">
          <svg className="logo" viewBox="0 0 48 48" width="52" height="52"><use href="/icon.svg#mark" /></svg>
          <h1>RupeeFlow</h1>
          <p className="tagline">Link this device</p>
        </div>
        <p className="muted small" style={{ marginBottom: 14 }}>
          <ShieldCheck size={13} style={{ verticalAlign: '-2px' }} /> Your other device is handing this one the key to
          your encrypted data. It travels inside the QR code, so the server never sees it.
        </p>
        {parts && state !== 'error' && (
          <button type="button" className="btn primary" disabled={state === 'busy'} onClick={link}>
            {state === 'busy' ? 'Linking…' : 'Link this device'}
          </button>
        )}
        {state === 'error' && (
          <a className="btn ghost" href="/">Go to sign in</a>
        )}
        <p className="auth-error">{error}</p>
      </div>
    </div>
  );
}
