import Link from 'next/link';
import LegalPage, { OPERATOR } from '@/components/legal/LegalPage';

export const metadata = { title: 'Terms of use · RupeeFlow' };

export default function Terms() {
  return (
    <LegalPage title="Terms of use">
      <p className="legal-lead">
        These terms are between you and {OPERATOR}, who runs RupeeFlow. By creating an account you agree to
        them and to the <Link href="/privacy">privacy policy</Link>.
      </p>

      <h2>The service</h2>
      <p>
        RupeeFlow helps you record and understand your own spending. It is free, and may change, gain or lose
        features over time. We will try to give notice before removing something you rely on.
      </p>

      <h2>Your account and your keys</h2>
      <ul>
        <li>You must be 18 or older and give a real email address.</li>
        <li>
          Your password and recovery code are the only keys to your data. We never have them and cannot reset
          or recover them. <b>If you lose both, your data is gone for good.</b> Keep your recovery code safe.
        </li>
        <li>You are responsible for who can use your devices and your account.</li>
      </ul>

      <h2>Not financial advice</h2>
      <p>
        Insights, coaching, budget suggestions and AI answers are produced automatically from what you
        record. They can be wrong or incomplete and are not financial, tax, legal or investment advice. Check
        anything important yourself, and talk to a qualified adviser before acting on it.
      </p>

      <h2>Accuracy</h2>
      <p>
        Entries read from speech, receipts, text or bank SMS are shown to you before or after they are added
        so you can check them. You are responsible for what ends up in your ledger.
      </p>

      <h2>Fair use</h2>
      <p>
        Don’t misuse the service: no attacking or overloading it, no automated scraping, no using it for
        anything illegal, and no using the AI features for anything other than your own money tracking. We may
        suspend accounts that do.
      </p>

      <h2>Ending</h2>
      <p>
        You can delete your account at any time in Settings, which removes your data from our servers. We may
        close the service; if we do, we will give at least 30 days’ notice so you can export your data.
      </p>

      <h2>Liability</h2>
      <p>
        RupeeFlow is provided as it is. As far as the law allows, we are not liable for indirect losses, or for
        losses caused by lost passwords and recovery codes, data you entered, or decisions you made using the
        app. Nothing here limits rights you have under Indian consumer law.
      </p>

      <h2>Law</h2>
      <p>These terms are governed by the laws of India.</p>

      <h2>Changes</h2>
      <p>If we change these terms, we will update this page and its date, and tell you in the app if the change matters.</p>
    </LegalPage>
  );
}
