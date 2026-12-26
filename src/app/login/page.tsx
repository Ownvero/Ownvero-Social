'use client';
import { AppIcon } from '@/components/brand/app-icon';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowRight, Lock, Send } from 'lucide-react';

type Mode = 'login' | 'register' | 'forgot' | 'reset';
interface Invite {
  workspaceName: string;
  email: string;
  role: string;
  hasAccount: boolean;
}

const ROLE_NAMES: Record<string, string> = { ADMIN: 'an admin', EDITOR: 'an editor', VIEWER: 'a viewer' };
const INPUT = 'mt-1 w-full rounded-lg border border-[#d4d3cb] px-3 py-2 text-sm text-[#141413] read-only:bg-[#f2f1ed]';

function Field({ id, label, ...input }: { id: string; label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label className="block text-xs font-medium text-[#52524e]" htmlFor={id}>
        {label}
      </label>
      <input id={id} className={INPUT} {...input} />
    </div>
  );
}

async function post(url: string, body: unknown) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { ok: res.ok, data: await res.json() };
}

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [workspaceName, setWorkspaceName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tokens, setTokens] = useState<{ verify?: string; reset?: string; invite?: string }>({});
  const [invite, setInvite] = useState<Invite | null>(null);
  const [signup, setSignup] = useState<'open' | 'invite' | 'setup'>('open');
  const [setupCode, setSetupCode] = useState('');
  const [signedInAs, setSignedInAs] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const verify = params.get('verify') ?? undefined;
    const reset = params.get('reset') ?? undefined;
    const inviteToken = params.get('invite') ?? undefined;
    // An invite stays in the address so a refresh keeps it. The other two are private to one person.
    if (verify || reset) {
      window.history.replaceState(null, '', inviteToken ? `/login?invite=${encodeURIComponent(inviteToken)}` : '/login');
    }
    setTokens({ verify, reset });
    if (params.has('create')) setMode('register');
    if (reset) setMode('reset');
    if (verify) setNotice('Sign in to finish confirming your email.');
    if (!inviteToken || reset) {
      void fetch('/api/v1/auth/session')
        .then((r) => r.json())
        .then((session) => {
          setSignup(session.signup ?? 'open');
          if (session.signup === 'setup') setMode('register');
          else if (session.signup === 'invite') setMode((m) => (m === 'register' ? 'login' : m));
        })
        .catch(() => setError('Could not reach server.'));
      return;
    }

    void (async () => {
      const [found, session] = await Promise.all([
        fetch(`/api/v1/auth/invite?token=${encodeURIComponent(inviteToken)}`),
        fetch('/api/v1/auth/session').then((r) => r.json()),
      ]);
      const data = await found.json();
      if (!found.ok) {
        setError(data.error || 'This invite could not be opened.');
        return;
      }
      setInvite(data);
      setEmail(data.email);
      setTokens({ verify, invite: inviteToken });
      setMode(data.hasAccount ? 'login' : 'register');
      if (session.authMethod === 'session') setSignedInAs(session.user.email);
    })().catch(() => setError('Could not reach server.'));
  }, []);

  function switchTo(next: Mode) {
    setMode(next);
    setError(null);
    setNotice(null);
    setPassword('');
  }

  async function run(work: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await work();
    } catch {
      setError('Could not reach server.');
    }
    setBusy(false);
  }

  function enter() {
    router.push('/');
    router.refresh();
  }

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (mode === 'forgot' || mode === 'reset') {
        const { ok, data } = await post(
          '/api/v1/auth/password',
          mode === 'forgot' ? { action: 'forgot', email } : { action: 'reset', token: tokens.reset, password }
        );
        if (!ok) setError(data.error || 'That did not work.');
        else if (mode === 'reset') enter();
        else setNotice('If that email has an account, a reset link is on its way. Check spam too.');
        return;
      }
      const { ok, data } = await post(
        '/api/v1/auth/session',
        mode === 'login'
          ? { action: 'login', email, password, verifyToken: tokens.verify, inviteToken: tokens.invite }
          : { action: 'register', email, name, password, workspaceName, setupCode: setupCode || undefined, inviteToken: tokens.invite }
      );
      if (!ok) setError(data.error || 'Authentication failed.');
      else if (data.checkEmail) {
        switchTo('login');
        setNotice(`We sent a link to ${email}. Open it to finish creating your account. Check spam too.`);
      } else enter();
    });
  };

  const joinWithSession = () =>
    run(async () => {
      const { ok, data } = await post('/api/v1/auth/invite', { token: tokens.invite });
      if (ok) enter();
      else setError(data.error || 'That did not work.');
    });

  const signOut = () =>
    run(async () => {
      await fetch('/api/v1/auth/session', { method: 'DELETE' });
      setSignedInAs(null);
    });

  const canJoin = invite && signedInAs === invite.email;
  const buttonText = {
    login: invite ? 'Sign in and join' : 'Sign in to workspace',
    register: invite ? 'Create account and join' : 'Create workspace',
    forgot: 'Send reset link',
    reset: 'Save new password',
  }[mode];
  const buttonClass =
    'flex w-full items-center justify-center gap-2 rounded-lg bg-[#0f766e] px-4 py-2.5 text-sm font-medium text-white transition hover:bg-[#0d5e58] disabled:opacity-60';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#f8f8f6] px-4 py-12">
      <main className="w-full max-w-md rounded-xl border border-[#e5e4de] bg-white p-8 shadow-xs">
        {/* A full page load, because the front page and the studio share this address. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="flex w-fit items-center gap-2.5">
          <AppIcon size={36} />
          <span>
            <span className="block text-sm font-semibold text-[#141413]">Ownvero Social</span>
            <span className="block text-xs text-[#5c5b56]">Multi-channel publishing studio</span>
          </span>
        </a>

        {invite && (
          <div className="mt-6">
            <h1 className="text-base font-semibold text-[#141413]">Join {invite.workspaceName}</h1>
            <p className="mt-1 text-xs text-[#5c5b56]">
              You have been invited as {ROLE_NAMES[invite.role] ?? 'a member'}, using {invite.email}.
            </p>
          </div>
        )}

        {signedInAs ? (
          <div className="mt-6 space-y-3 text-sm text-[#141413]">
            {canJoin ? (
              <button type="button" disabled={busy} onClick={joinWithSession} className={buttonClass}>
                Join team
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <>
                <p className="text-xs text-[#5c5b56]">You are signed in as {signedInAs}. Sign out to accept this invite.</p>
                <button type="button" disabled={busy} onClick={signOut} className={buttonClass}>
                  Sign out
                </button>
              </>
            )}
          </div>
        ) : mode === 'forgot' || mode === 'reset' ? (
          <h1 className="mt-6 text-base font-semibold text-[#141413]">
            {mode === 'forgot' ? 'Reset your password' : 'Choose a new password'}
          </h1>
        ) : signup === 'setup' ? (
          <div className="mt-6">
            <h1 className="text-base font-semibold text-[#141413]">Set up this server</h1>
            <p className="mt-1 text-xs text-[#5c5b56]">
              This first account runs the app. The setup code is the value of SETUP_CODE in the server settings.
            </p>
          </div>
        ) : signup === 'invite' && !invite ? (
          <div className="mt-6">
            <h1 className="text-base font-semibold text-[#141413]">Sign in</h1>
            <p className="mt-1 text-xs text-[#5c5b56]">New accounts are by invitation. Open the link in your invite to create one.</p>
          </div>
        ) : (
          <div className="mt-6 grid grid-cols-2 rounded-lg bg-[#f2f1ed] p-1 text-xs font-medium">
            {(['login', 'register'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => switchTo(m)}
                className={`rounded-md py-2 transition ${mode === m ? 'bg-white text-[#141413] shadow-2xs' : 'text-[#52524e]'}`}
              >
                {m === 'login' ? 'Sign in' : 'Create account'}
              </button>
            ))}
          </div>
        )}

        {notice && (
          <div role="status" className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {notice}
          </div>
        )}

        {!signedInAs && (
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            {mode === 'register' && signup === 'setup' && (
              <Field id="setup-code" label="Setup code" type="password" required autoComplete="off" value={setupCode} onChange={(e) => setSetupCode(e.target.value)} />
            )}
            {mode === 'register' && (
              <Field id="name" label="Full name" required minLength={2} maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Alex Morgan" />
            )}
            {mode === 'register' && !invite && (
              <Field id="workspace" label="Workspace / brand name" maxLength={80} value={workspaceName} onChange={(e) => setWorkspaceName(e.target.value)} placeholder="Acme Media" />
            )}
            {mode !== 'reset' && (
              <Field id="email" label="Work email" type="email" required autoComplete="email" readOnly={Boolean(invite)} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@brand.com" />
            )}
            {mode !== 'forgot' && (
              <Field
                id="password"
                label={mode === 'reset' ? 'New password' : 'Password'}
                type="password"
                required
                minLength={mode === 'login' ? 6 : 10}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'login' ? 'Your password' : 'At least 10 characters'}
              />
            )}
            {error && <ErrorBox text={error} />}
            <button type="submit" disabled={busy} className={buttonClass}>
              <Lock className="h-4 w-4" />
              {busy ? 'Working...' : buttonText}
              <ArrowRight className="h-4 w-4" />
            </button>
            {mode !== 'register' && (
              <button
                type="button"
                onClick={() => switchTo(mode === 'login' ? 'forgot' : 'login')}
                className="text-xs font-medium text-[#0f766e] hover:underline"
              >
                {mode === 'login' ? 'Forgot password?' : 'Back to sign in'}
              </button>
            )}
          </form>
        )}
        {signedInAs && error && <ErrorBox text={error} />}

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
      </main>
    </div>
  );
}

function ErrorBox({ text }: { text: string }) {
  return (
    <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
      {text}
    </div>
  );
}
