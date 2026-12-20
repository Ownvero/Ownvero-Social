'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, Lock, Send } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const payload =
        mode === 'login'
          ? { action: 'login', email, password }
          : { action: 'register', email, name, password, workspaceName };
      const res = await fetch('/api/v1/auth/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Authentication failed.');
        setBusy(false);
        return;
      }
      router.push('/');
      router.refresh();
    } catch {
      setError('Could not reach server.');
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#f8f8f6] px-4 py-12">
      <div className="w-full max-w-md rounded-xl border border-[#e5e4de] bg-white p-8 shadow-xs">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#141413] text-white">
            <Send className="h-4 w-4" />
          </div>
          <div>
            <p className="text-sm font-semibold text-[#141413]">Ownvero Social</p>
            <p className="text-xs text-[#5c5b56]">Multi-channel publishing studio</p>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-2 rounded-lg bg-[#f2f1ed] p-1 text-xs font-medium">
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`rounded-md py-2 transition ${mode === 'login' ? 'bg-white text-[#141413] shadow-2xs' : 'text-[#52524e]'}`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => setMode('register')}
            className={`rounded-md py-2 transition ${mode === 'register' ? 'bg-white text-[#141413] shadow-2xs' : 'text-[#52524e]'}`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-[#52524e]" htmlFor="name">
                  Full name
                </label>
                <input
                  id="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Morgan"
                  className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-3 py-2 text-sm text-[#141413]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#52524e]" htmlFor="workspace">
                  Workspace / brand name
                </label>
                <input
                  id="workspace"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  placeholder="Acme Media"
                  className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-3 py-2 text-sm text-[#141413]"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-[#52524e]" htmlFor="email">
              Work email
            </label>
            <input
              id="email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@brand.com"
              className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-3 py-2 text-sm text-[#141413]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#52524e]" htmlFor="password">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              minLength={mode === 'register' ? 10 : 6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'At least 10 characters' : 'Your password'}
              className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-3 py-2 text-sm text-[#141413]"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0f766e] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#0d5e58] disabled:opacity-60"
          >
            <Lock className="h-4 w-4" />
            {busy ? 'Working...' : mode === 'login' ? 'Sign in to workspace' : 'Create workspace'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <div className="mt-6 flex items-center justify-between border-t border-[#e5e4de] pt-4 text-xs text-[#5c5b56]">
          <Link href="/privacy" className="hover:text-[#141413] hover:underline">
            Privacy
          </Link>
          <Link href="/data-deletion" className="hover:text-[#141413] hover:underline">
            Data deletion
          </Link>
          <Link href="/terms" className="hover:text-[#141413] hover:underline">
            Terms
          </Link>
        </div>
      </div>
    </div>
  );
}
