import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default function PrivacyPage() {
  const operatorName = process.env.OPERATOR_NAME || 'Ownvero Social';
  const operatorEmail = process.env.OPERATOR_EMAIL || 'privacy@ownvero.com';

  return (
    <main className="mx-auto max-w-3xl px-6 py-14 text-sm leading-7 text-[#141413]">
      <Link href="/" className="text-xs font-medium text-[#0f766e] hover:underline">
        Back to Ownvero Social
      </Link>
      <h1 className="mt-4 text-3xl font-bold">Privacy Policy</h1>
      <p className="mt-2 text-xs text-[#5c5b56]">Operator: {operatorName}</p>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-semibold">1. Data We Collect</h2>
        <p>
          When you sign in and connect social media accounts (such as Instagram, Facebook Pages,
          TikTok, YouTube, X, LinkedIn, Threads, or Bluesky), {operatorName} stores only the OAuth
          tokens, account identifiers, usernames, profile metadata, scheduled post drafts, uploaded
          media assets, and publishing analytics needed to deliver your scheduled posts.
        </p>
        <p>
          For your account we store your name, email address and a one-way hash of your password. To
          stop password guessing we briefly keep scrambled counters based on email and IP address.
          Account emails (confirmation, password reset and team invites) are sent through Resend, which
          receives the recipient&apos;s address and the message.
        </p>

        <h2 className="text-lg font-semibold">2. How Credentials Are Protected</h2>
        <p>
          All OAuth access tokens and refresh tokens are encrypted at rest using authenticated
          AES-256-GCM encryption and are never exposed in client responses or application logs.
        </p>

        <h2 className="text-lg font-semibold">3. Third-Party Platform Permissions</h2>
        <p>
          We request only the publishing, profile, comment, and insights permissions you explicitly
          approve on each platform&apos;s official OAuth screen. We never sell social account data or
          publish without an explicit scheduled or immediate action from your workspace.
        </p>

        <h2 className="text-lg font-semibold">4. Disconnecting &amp; Data Deletion</h2>
        <p>
          You can disconnect any social channel at any time from <strong>Channels</strong> to erase
          its stored OAuth tokens immediately, or review full deletion instructions at{' '}
          <Link href="/data-deletion" className="text-[#0f766e] underline">
            /data-deletion
          </Link>
          . For privacy requests, contact{' '}
          <a href={`mailto:${operatorEmail}`} className="text-[#0f766e] underline">
            {operatorEmail}
          </a>
          .
        </p>
      </section>
    </main>
  );
}
