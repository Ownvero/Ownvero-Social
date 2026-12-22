import { getAppOrigin } from './db';

/**
 * Sends through Resend's web API: Render's free plan blocks the ports normal mail servers use.
 * Until both settings are present, everything that needs email is switched off rather than half working.
 */
export function isEmailEnabled(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim() && process.env.EMAIL_FROM?.trim());
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Names come from users. Dropping punctuation stops an invite carrying someone's own link or message. */
const plainName = (s: string) => s.replace(/[^\p{L}\p{N} '&-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

async function send(to: string, subject: string, intro: string, button: string, url: string, note: string): Promise<boolean> {
  try {
    const res = await fetch(process.env.EMAIL_API_URL?.trim() || 'https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM!.trim(),
        to: [to],
        subject,
        text: `${intro}\n\n${button}: ${url}\n\n${note}`,
        html: `<div style="font-family:sans-serif;font-size:15px;line-height:1.5;color:#141413;max-width:480px">
<p>${escapeHtml(intro)}</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#0f766e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">${escapeHtml(button)}</a></p>
<p style="color:#5c5b56;font-size:13px">${escapeHtml(note)}</p></div>`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`[email] provider refused a message: ${res.status} ${(await res.text()).slice(0, 300)}`);
    return res.ok;
  } catch (err) {
    console.error('[email] could not send:', err instanceof Error ? err.message : err);
    return false;
  }
}

// Links always use the configured address, never the request's Host header, which a visitor controls.
const link = (params: Record<string, string>) => `${getAppOrigin()}/login?${new URLSearchParams(params)}`;

export const inviteLink = (token: string) => link({ invite: token });

export function sendVerifyEmail(to: string, token: string, invite?: string) {
  return send(to, 'Confirm your email for Ownvero Social',
    'Confirm this email address, then sign in with the password you chose.', 'Confirm and sign in',
    link({ verify: token, ...(invite ? { invite } : {}) }),
    'This link works for 24 hours. If you did not create an account, ignore this email.');
}

export function sendResetEmail(to: string, token: string) {
  return send(to, 'Reset your Ownvero Social password', 'Someone asked to reset the password for this account.',
    'Choose a new password', link({ reset: token }),
    'This link works once, for 1 hour. If it was not you, ignore this email and nothing will change.');
}

export function sendAccountExistsEmail(to: string) {
  return send(to, 'You already have an Ownvero Social account',
    'Someone tried to create an account with this email address, but you already have one.', 'Sign in',
    `${getAppOrigin()}/login`,
    'If you forgot your password, choose "Forgot password?" on the sign-in page. If it was not you, ignore this email.');
}

export function sendInviteEmail(to: string, token: string, workspaceName: string, inviterName: string) {
  return send(to, 'You have been invited to a team on Ownvero Social',
    `${plainName(inviterName) || 'A teammate'} invited you to join "${plainName(workspaceName) || 'their workspace'}".`,
    'Accept invite', inviteLink(token),
    'This invite works for 7 days. If you were not expecting it, ignore this email.');
}
