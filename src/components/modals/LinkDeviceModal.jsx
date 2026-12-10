'use client';
// "Link a device": shows a QR code the new device scans with its camera.
//
// The code is a link to /pair on this site. Its "#" part holds a one-off
// pairing code and the key that opens this device's sealed hand-off; the
// server only ever holds the sealed copy. Single use, and it lapses after two
// minutes. Closing this cancels it at once.
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Copy, RefreshCw } from 'lucide-react';
import { backdropMotion, panelMotion } from './TxModal';
import { useStore } from '@/lib/client/store';

export default function LinkDeviceModal({ onClose }) {
  const store = useStore();
  const [qr, setQr] = useState('');
  const [link, setLink] = useState('');
  const [expiresAt, setExpiresAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const alive = useRef(true);

  async function make() {
    setError(''); setQr(''); setLink('');
    try {
      const { url, expires_at } = await store.createPairingLink();
      const QR = (await import('qrcode')).default;
      // SVG rather than a canvas image: stays sharp at any size, and the
      // colours are fixed black on white because camera apps read that best.
      const svg = await QR.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
      if (!alive.current) return;
      setLink(url); setQr(svg); setExpiresAt(expires_at);
    } catch (e) { if (alive.current) setError(e.message); }
  }

  useEffect(() => {
    alive.current = true;
    make();
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive.current = false; clearInterval(iv); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function close() {
    store.cancelPairingLink();
    onClose();
  }

  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1800); }
    catch { setError('Copy failed'); }
  }

  const left = Math.max(0, Math.ceil((expiresAt - now) / 1000));
  const expired = Boolean(qr) && left === 0;

  return (
    <motion.div className="modal-backdrop" {...backdropMotion}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <motion.div className="modal link-device-modal" {...panelMotion}>
        <h3>Link a device</h3>
        <p className="muted small">
          On the new phone or tablet, open the camera and point it at this code, then tap the link it shows.
          That device gets the key to your data straight from this one.
        </p>
        <div className={`qr-box${expired ? ' expired' : ''}`} aria-label="QR code for linking a device"
          // The SVG comes from the qrcode library, built from our own link.
          dangerouslySetInnerHTML={qr ? { __html: qr } : undefined}>
          {qr ? undefined : <span className="muted small">{error ? '' : 'Making a code…'}</span>}
        </div>
        <p className="muted small qr-timer" aria-live="polite">
          {expired ? 'This code has expired.' : qr ? `Works once, for ${left}s. Only show it to your own device.` : ''}
        </p>
        <p className="auth-error">{error}</p>
        <div className="btn-row">
          {expired || error ? (
            <button type="button" className="btn ghost grow" onClick={make}><RefreshCw size={14} /> New code</button>
          ) : (
            <button type="button" className="btn ghost grow" disabled={!link} onClick={copy}>
              <Copy size={14} /> {copied ? 'Copied' : 'Copy link'}
            </button>
          )}
          <button type="button" className="btn primary grow" onClick={close}>Done</button>
        </div>
      </motion.div>
    </motion.div>
  );
}
