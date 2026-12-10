import LegalPage, { CONTACT_EMAIL, OPERATOR } from '@/components/legal/LegalPage';

export const metadata = { title: 'Privacy policy · RupeeFlow' };

export default function Privacy() {
  return (
    <LegalPage title="Privacy policy">
      <p className="legal-lead">
        RupeeFlow is end-to-end encrypted. What you record is encrypted on your own device before it is
        synced, and we never have the key, so we cannot read your entries, amounts, notes, accounts or
        budgets. This policy explains exactly what we can see, why, and what you can do about it.
      </p>

      <h2>Who we are</h2>
      <p>
        RupeeFlow is run by {OPERATOR}, in India, who is responsible for your personal data under India’s
        Digital Personal Data Protection Act, 2023. You can reach us at{' '}
        <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
      </p>

      <h2>What we can see</h2>
      <ul>
        <li><b>Your email address</b>, to identify your account and sign you in.</li>
        <li>
          <b>A login proof, not your password.</b> Your password is turned into two keys on your device: one
          proves who you are and is all we receive (we store only a scrambled version of it), the other unlocks
          your data and never leaves your device.
        </li>
        <li>
          <b>Encrypted records</b> of your entries, accounts, savings, budgets, categories and name. We can see
          how many there are, of which kind, and when each last changed, because sync needs that. We cannot see
          what is inside them.
        </li>
        <li>
          <b>Your locked data key</b>, stored twice: once locked by your password and once by your recovery code.
          We can open neither.
        </li>
        <li>
          <b>Notification settings</b>, and if you turn notifications on, the address your browser gives us to
          send them to. Notifications carry no amounts: your phone writes the message from its own copy.
        </li>
        <li>
          <b>A device link, briefly.</b> When you link a device by QR code, an encrypted hand-off is held for at
          most two minutes and deleted when it is used. The key to open it is in the QR code, never sent to us.
        </li>
      </ul>

      <h2>What the AI sees</h2>
      <p>
        AI features are optional and run only when you use them. Each request sends only what that feature
        needs to Google’s Gemini, on a paid plan under which Google does not use it to train its models. We do
        not store or log any of it. Google may keep a request for a limited time to detect abuse, under{' '}
        <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">its own terms</a>.
      </p>
      <ul>
        <li><b>Speak, Type and Scan:</b> the recording, sentence or receipt photo you give it, with your category, account and group names, and some of your recent notes so it can match how you usually write them.</li>
        <li><b>Bank SMS import:</b> each message with account numbers, balances and reference numbers removed first, plus your category names and some recent notes. Amounts and dates are read on your device.</li>
        <li><b>Ask:</b> Gemini receives your question, category names, a financial summary and any matching results from a search on your device. When you use chat, RupeeFlow also receives recent notes and your category, account, holding and group names so it can pass those details to Gemini if you’re recording an entry.</li>
        <li><b>Insights, coaching and budget suggestions:</b> a summary of the period you are looking at, such as totals by category and account, and items you buy often.</li>
        <li><b>New category icons:</b> the category name.</li>
      </ul>

      <h2>Why we use it</h2>
      <p>
        To give you an account, sync your encrypted data between your devices, send the notifications you
        turned on, and run the AI features you use. We rely on your consent, which you give by creating an
        account and choosing these features. We do not sell, rent or share your data for advertising, we have
        no ads and no trackers, and we do not connect to your bank or read your messages on our own.
      </p>

      <h2>Who else handles it</h2>
      <ul>
        <li><b>Vercel</b> hosts the app. Like any web host it keeps short-lived request logs, such as IP addresses and times.</li>
        <li><b>Cloudflare</b> stores the database, which holds only what is listed above.</li>
        <li><b>Google</b> runs the AI features (Gemini), and may deliver notifications through its push service.</li>
        <li><b>Apple and Mozilla</b> may deliver notifications to their browsers. Notifications contain no amounts.</li>
      </ul>
      <p>These companies may process data outside India.</p>

      <h2>On your device</h2>
      <p>
        Your device keeps a readable copy of your data and its key, so the app is fast and works offline.
        Anyone who can unlock your device and open the app can see it, so keep a screen lock. Signing out
        removes the key from that device.
      </p>

      <h2>How long we keep it</h2>
      <p>
        Until you delete your account. Settings → Delete account removes everything we hold about you at once:
        your encrypted records, keys, email, notification settings and device links.
      </p>

      <h2>Your rights</h2>
      <ul>
        <li><b>See and take your data:</b> Settings → Export gives you all of it, readable, as CSV, PDF or JSON.</li>
        <li><b>Correct it:</b> edit anything in the app.</li>
        <li><b>Erase it:</b> delete your account in Settings, or email us.</li>
        <li><b>Withdraw consent:</b> stop using a feature, turn notifications off, or delete your account.</li>
        <li>
          <b>Complain:</b> email us and we will reply within 7 days. If you are not satisfied, you can complain to
          the Data Protection Board of India.
        </li>
        <li><b>Nominate someone</b> to act for you if you cannot: tell us by email.</li>
      </ul>
      <p>
        Because your data is end-to-end encrypted, we cannot read it to you, fix it for you or recover it.
        If you lose both your password and your recovery code, your data cannot be recovered by anyone.
      </p>

      <h2>Children</h2>
      <p>RupeeFlow is not meant for anyone under 18, and we do not knowingly create accounts for them.</p>

      <h2>Changes</h2>
      <p>
        If we change how we handle your data, we will update this page and its date, and tell you in the app
        before a change that affects what we can see.
      </p>
    </LegalPage>
  );
}
