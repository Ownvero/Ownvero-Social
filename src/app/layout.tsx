import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import './globals.css';
import { isStaging } from '@/server/access';

// Rendered per request, because every page carries its own script nonce.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Ownvero Social — Multi-Channel Publishing Studio',
  description:
    'Schedule, preview, approve, and publish social content across Instagram, TikTok, YouTube, X, LinkedIn, Threads, Facebook, and Bluesky with 1-click OAuth.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        {isStaging() && (
          <aside aria-label="Test server" className="bg-[#7a2e0e] px-4 py-1.5 text-center text-xs font-medium text-white">
            Staging: a test copy. Do not use real customer data here.
          </aside>
        )}
        {children}
      </body>
    </html>
  );
}
