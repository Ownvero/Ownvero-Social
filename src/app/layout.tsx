import type { Metadata } from 'next';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import './globals.css';

export const metadata: Metadata = {
  title: 'Ownvero Social — Multi-Channel Publishing Studio',
  description:
    'Schedule, preview, approve, and publish social content across Instagram, TikTok, YouTube, X, LinkedIn, Threads, Facebook, and Bluesky with 1-click OAuth.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
