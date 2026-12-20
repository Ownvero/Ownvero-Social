import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default function TermsPage() {
  const operatorName = process.env.OPERATOR_NAME || 'Ownvero Social';

  return (
    <main className="mx-auto max-w-3xl px-6 py-14 text-sm leading-7 text-[#141413]">
      <Link href="/" className="text-xs font-medium text-[#0f766e] hover:underline">
        Back to Ownvero Social
      </Link>
      <h1 className="mt-4 text-3xl font-bold">Terms of Service</h1>
      <p className="mt-2 text-xs text-[#5c5b56]">Operator: {operatorName}</p>

      <section className="mt-8 space-y-4">
        <p>
          By using {operatorName}, you confirm that you have permission to publish content to every
          social account you connect and that your scheduled posts comply with the terms of service
          and community guidelines of Meta (Instagram, Threads, Facebook), TikTok, Google/YouTube,
          X, LinkedIn, and Bluesky.
        </p>
        <p>
          {operatorName} executes publishing jobs on a best-effort basis using official platform
          APIs. Platform rate limits, token revocations, or upstream outages may delay or prevent
          delivery; failed jobs are surfaced with clear diagnostics in your workspace calendar.
        </p>
      </section>
    </main>
  );
}
