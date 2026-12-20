import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default function DataDeletionPage() {
  const operatorName = process.env.OPERATOR_NAME || 'Ownvero Social';
  const operatorEmail = process.env.OPERATOR_EMAIL || 'privacy@ownvero.com';

  return (
    <main className="mx-auto max-w-3xl px-6 py-14 text-sm leading-7 text-[#141413]">
      <Link href="/" className="text-xs font-medium text-[#0f766e] hover:underline">
        Back to Ownvero Social
      </Link>
      <h1 className="mt-4 text-3xl font-bold">User Data Deletion Instructions</h1>
      <p className="mt-2 text-xs text-[#5c5b56]">Operator: {operatorName}</p>

      <section className="mt-8 space-y-4">
        <p>
          You may remove your connected social accounts and erase all data held by {operatorName} at
          any time using either of the methods below:
        </p>
        <ol className="list-decimal space-y-2 pl-5">
          <li>
            <strong>Self-Service Channel Disconnect:</strong> Sign in to your workspace, open{' '}
            <strong>Channels</strong>, and click <strong>Disconnect</strong> on any connected
            Instagram, Meta, TikTok, YouTube, X, LinkedIn, Threads, or Bluesky account. Stored
            encrypted tokens and queued jobs for that channel are erased immediately.
          </li>
          <li>
            <strong>Revoke Access on Instagram / Meta:</strong> In Instagram or Facebook Settings
            under <em>Apps and Websites</em>, remove {operatorName} to revoke platform permissions.
          </li>
          <li>
            <strong>Full Workspace &amp; Account Erasure:</strong> Email{' '}
            <a href={`mailto:${operatorEmail}`} className="text-[#0f766e] underline">
              {operatorEmail}
            </a>{' '}
            from your account email address with the subject{' '}
            <code>Data Deletion Request</code>. We will erase your workspace records, uploaded
            media, analytics history, and credentials within 7 business days and confirm completion.
          </li>
        </ol>
      </section>
    </main>
  );
}
