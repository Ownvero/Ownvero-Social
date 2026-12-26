import type { Metadata } from 'next';
import { StudioShell } from '@/components/StudioShell';
import { FrontPage } from '@/components/FrontPage';
import { resolveAuthFromRequest } from '@/server/auth';
import { signupMode } from '@/server/access';
import { getAppOrigin } from '@/server/db';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  const title = 'Ownvero Social: one calendar for every place you post';
  const description =
    'Plan, preview and publish photos, videos and text from one calendar. Open now for Bluesky, with Instagram, TikTok, YouTube, X, LinkedIn, Threads and Facebook coming soon.';
  return {
    metadataBase: new URL(getAppOrigin()),
    title,
    description,
    alternates: { canonical: '/' },
    openGraph: { title, description, url: '/', siteName: 'Ownvero Social', type: 'website' },
    twitter: { card: 'summary_large_image' },
  };
}

/** Visitors see what this is; anyone signed in goes straight to their calendar. */
export default async function HomePage() {
  const signedIn = await resolveAuthFromRequest();
  return signedIn ? <StudioShell initialTab="calendar" /> : <FrontPage invitationOnly={signupMode() === 'invite'} />;
}
