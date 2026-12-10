// Shared frame for the privacy policy and terms: plain reading page, no app
// shell, reachable signed in or out. Server-rendered so it's readable with
// scripts off and by anyone checking before they sign up.
import Link from 'next/link';

export const CONTACT_EMAIL = 'rsrsp21@gmail.com';
export const OPERATOR = 'Sri Ram Sai Pavan Relangi';
export const EFFECTIVE = '11 December 2026';

export default function LegalPage({ title, children }) {
  return (
    <div className="legal">
      <header className="legal-nav">
        <Link href="/" className="landing-brand">
          <svg viewBox="0 0 48 48" width="24" height="24"><use href="/icon.svg#mark" /></svg>
          <span>RupeeFlow</span>
        </Link>
        <nav>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
        </nav>
      </header>
      <main className="legal-body">
        <h1>{title}</h1>
        <p className="legal-date">Effective {EFFECTIVE}</p>
        {children}
        <p className="legal-contact">
          Questions, requests or complaints: <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
        </p>
      </main>
    </div>
  );
}
