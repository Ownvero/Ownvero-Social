'use client';

import { useState } from 'react';
import {
  Check,
  Copy,
  KeyRound,
  Plus,
  ShieldCheck,
  Tag,
  Trash2,
  Users,
  Webhook,
} from 'lucide-react';
import type { SettingsResponse } from './types';

interface SettingsViewProps {
  settings: SettingsResponse | null;
  userId?: string;
  /** Runs the app itself, so also sees how each platform is set up. */
  isOperator: boolean;
  initialSubTab?: 'operator' | 'workspace' | 'api' | 'team';
  onRefresh: () => void;
}

export function SettingsView({
  settings,
  userId,
  isOperator,
  initialSubTab = 'operator',
  onRefresh,
}: SettingsViewProps) {
  const [chosenTab, setSubTab] = useState<'operator' | 'workspace' | 'api' | 'team'>(initialSubTab);
  const subTab = chosenTab === 'operator' && !isOperator ? 'workspace' : chosenTab;
  const [copied, setCopied] = useState<string | null>(null);

  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState('#0F766E');
  const [sigName, setSigName] = useState('');
  const [sigContent, setSigContent] = useState('');
  const [keyName, setKeyName] = useState('');
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [hookName, setHookName] = useState('');
  const [hookUrl, setHookUrl] = useState('');
  const [revealedHookSecret, setRevealedHookSecret] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'ADMIN' | 'EDITOR' | 'VIEWER'>('EDITOR');
  const [inviteResult, setInviteResult] = useState<{ url: string; email: string; emailed: boolean } | null>(null);
  const [teamError, setTeamError] = useState<string | null>(null);

  if (!settings) {
    return <div className="text-xs text-[#5c5b56]">Loading settings...</div>;
  }

  function copyText(id: string, value: string) {
    void navigator.clipboard?.writeText(value);
    setCopied(id);
    setTimeout(() => setCopied(null), 1500);
  }

  async function postSetting(payload: Record<string, unknown>) {
    const res = await fetch('/api/v1/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (res.ok) onRefresh();
    return data;
  }

  const myRole = settings.workspace.role;
  const canManageTeam = myRole === 'OWNER' || myRole === 'ADMIN';

  async function teamDelete(kind: 'member' | 'invite', id: string, question: string) {
    if (!window.confirm(question)) return;
    setTeamError(null);
    setInviteResult(null);
    const res = await fetch(`/api/v1/settings?kind=${kind}&id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (!res.ok) setTeamError((await res.json()).error || 'That did not work.');
    onRefresh();
  }

  async function deleteSetting(kind: string, id: string) {
    if (!window.confirm('Delete this? It cannot be undone.')) return;
    await fetch(`/api/v1/settings?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    onRefresh();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap gap-1.5 text-xs font-medium">
        {[
          ...(isOperator ? [{ id: 'operator', label: 'OAuth providers', icon: ShieldCheck }] : []),
          { id: 'api', label: 'API & Webhooks', icon: KeyRound },
          { id: 'workspace', label: 'Tags & Signatures', icon: Tag },
          { id: 'team', label: 'Team', icon: Users },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id as typeof subTab)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 transition ${
                subTab === tab.id
                  ? 'bg-[#141413] text-white'
                  : 'border border-[#e5e4de] bg-white text-[#4a4a46] hover:text-[#141413]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {subTab === 'operator' && (
        <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
            {[
              { label: 'Privacy Policy', value: settings.complianceUrls.privacy },
              { label: 'Data Deletion', value: settings.complianceUrls.dataDeletion },
              { label: 'Terms of Service', value: settings.complianceUrls.terms },
            ].map((item) => (
              <div key={item.label} className="rounded-lg border border-[#e5e4de] bg-[#f8f7f2] p-3">
                <p className="text-[11px] font-medium text-[#5c5b56]">{item.label}</p>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <code className="truncate text-[11px] text-[#141413]">{item.value}</code>
                  <button
                    type="button"
                    onClick={() => copyText(item.label, item.value)}
                    aria-label={`Copy ${item.label} URL`}
                    className="shrink-0 text-[#4a4a46] hover:text-[#141413]"
                  >
                    {copied === item.label ? (
                      <Check className="h-3.5 w-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#e5e4de] text-[#5c5b56]">
                <tr>
                  <th className="py-2 pr-4 font-medium">Provider</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">Env vars</th>
                  <th className="py-2 font-medium">Redirect URI</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f1f0ea]">
                {settings.providerReadiness.map((p) => (
                  <tr key={p.id}>
                    <td className="py-3 pr-4 font-semibold text-[#141413] whitespace-nowrap">
                      {p.name}
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          p.configured
                            ? 'bg-emerald-50 text-emerald-800'
                            : 'bg-[#f1f0ea] text-[#5c5b56]'
                        }`}
                      >
                        {p.configured ? 'Ready' : 'Not set'}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px] text-[#4a4a46]">
                      {p.missingEnvVars.length === 0 ? 'Configured' : p.missingEnvVars.join(', ')}
                    </td>
                    <td className="py-3">
                      <div className="flex items-center gap-1.5">
                        <code className="rounded bg-[#f8f7f2] px-2 py-1 text-[11px] text-[#141413]">
                          {p.redirectUri}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(p.id, p.redirectUri)}
                          aria-label={`Copy redirect URI for ${p.name}`}
                          className="rounded p-1 text-[#4a4a46] hover:bg-[#f1f0ea]"
                        >
                          {copied === p.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-700" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subTab === 'api' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#141413]">REST API keys</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const data = await postSetting({ kind: 'api_key', name: keyName });
                if (data.key) setRevealedKey(data.key);
                setKeyName('');
              }}
              className="mt-3 flex gap-2"
            >
              <input
                required
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="Key name (e.g. Zapier, n8n)"
                className="flex-1 rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Create
              </button>
            </form>

            {revealedKey && (
              <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
                <p className="font-semibold text-emerald-900">Copy now (shown once):</p>
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5 font-mono text-[11px]">
                  <span className="truncate">{revealedKey}</span>
                  <button
                    type="button"
                    onClick={() => copyText('apikey', revealedKey)}
                    className="text-[#0f766e]"
                  >
                    {copied === 'apikey' ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 space-y-2">
              {settings.apiKeys.map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between rounded-lg border border-[#e5e4de] px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#141413]">{k.name}</p>
                    <p className="font-mono text-[11px] text-[#5c5b56]">{k.key_prefix}…</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteSetting('api_key', k.id)}
                    aria-label={`Revoke ${k.name}`}
                    className="rounded p-1 text-[#5c5b56] hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <pre className="mt-4 overflow-x-auto rounded-lg bg-[#141413] p-3 text-[11px] text-[#f8f7f2]">
{`curl -H "Authorization: Bearer ovp_live_YOUR_KEY" \\
  ${settings.origin}/api/v1/public/channels`}
            </pre>
          </div>

          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-[#0f766e]" />
              <h2 className="text-sm font-semibold text-[#141413]">Webhooks</h2>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const data = await postSetting({
                  kind: 'webhook',
                  name: hookName,
                  url: hookUrl,
                  events: ['post.published', 'post.failed'],
                });
                if (data.signingSecret) setRevealedHookSecret(data.signingSecret);
                setHookName('');
                setHookUrl('');
              }}
              className="mt-3 space-y-2"
            >
              <input
                required
                value={hookName}
                onChange={(e) => setHookName(e.target.value)}
                placeholder="Webhook name"
                className="w-full rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
              />
              <input
                required
                type="url"
                value={hookUrl}
                onChange={(e) => setHookUrl(e.target.value)}
                placeholder="https://example.com/webhooks/ownvero"
                className="w-full rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-[#141413] px-3 py-1.5 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Add webhook
              </button>
            </form>

            {revealedHookSecret && (
              <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs">
                Signing secret: <code className="font-mono">{revealedHookSecret}</code>
              </div>
            )}

            <div className="mt-4 space-y-2">
              {settings.webhooks.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded-lg border border-[#e5e4de] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[#141413]">{w.name}</p>
                    <p className="truncate font-mono text-[11px] text-[#5c5b56]">{w.url}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteSetting('webhook', w.id)}
                    aria-label={`Delete ${w.name}`}
                    className="rounded p-1 text-[#5c5b56] hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'workspace' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#141413]">Tags</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await postSetting({ kind: 'tag', name: tagName, color: tagColor });
                setTagName('');
              }}
              className="mt-3 flex gap-2"
            >
              <input
                required
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="Tag name"
                className="flex-1 rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
              />
              <input
                type="color"
                value={tagColor}
                onChange={(e) => setTagColor(e.target.value)}
                aria-label="Tag color"
                className="h-8 w-10 rounded border border-[#d4d3cb]"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#141413] px-3 py-1.5 text-xs font-medium text-white"
              >
                Add
              </button>
            </form>
            <div className="mt-3 flex flex-wrap gap-2">
              {settings.tags.map((t) => (
                <span
                  key={t.id}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#e5e4de] px-2.5 py-1 text-xs"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} />
                  {t.name}
                  <button
                    type="button"
                    onClick={() => deleteSetting('tag', t.id)}
                    className="text-[#5c5b56] hover:text-red-600"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#141413]">Signatures</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await postSetting({ kind: 'signature', name: sigName, content: sigContent });
                setSigName('');
                setSigContent('');
              }}
              className="mt-3 space-y-2"
            >
              <input
                required
                value={sigName}
                onChange={(e) => setSigName(e.target.value)}
                placeholder="Signature title"
                className="w-full rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
              />
              <textarea
                required
                rows={2}
                value={sigContent}
                onChange={(e) => setSigContent(e.target.value)}
                placeholder="Footer CTA or hashtags..."
                className="w-full rounded-lg border border-[#d4d3cb] p-2 text-xs"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#141413] px-3 py-1.5 text-xs font-medium text-white"
              >
                Save signature
              </button>
            </form>
            <div className="mt-3 space-y-2">
              {settings.signatures.map((s) => (
                <div
                  key={s.id}
                  className="flex items-start justify-between rounded-lg border border-[#e5e4de] p-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-[#141413]">{s.name}</p>
                    <p className="mt-0.5 text-[#4a4a46]">{s.content}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteSetting('signature', s.id)}
                    aria-label={`Delete ${s.name}`}
                    className="p-1 text-[#5c5b56] hover:text-red-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === 'team' && (
        <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#141413]">Team members</h2>
          {canManageTeam ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setTeamError(null);
                setInviteResult(null);
                const data = await postSetting({ kind: 'invite', email: inviteEmail, role: inviteRole });
                if (!data.inviteUrl) {
                  setTeamError(data.error || 'The invite could not be created.');
                  return;
                }
                setInviteResult({ url: data.inviteUrl, email: inviteEmail, emailed: data.emailed });
                setInviteEmail('');
              }}
              className="mt-3 flex flex-wrap gap-2"
            >
              <input
                required
                type="email"
                aria-label="Teammate email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@brand.com"
                className="flex-1 rounded-lg border border-[#d4d3cb] px-3 py-1.5 text-xs"
              />
              <select
                aria-label="Role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as typeof inviteRole)}
                className="rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="ADMIN">Admin</option>
                <option value="EDITOR">Editor</option>
                <option value="VIEWER">Viewer</option>
              </select>
              <button type="submit" className="rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-medium text-white">
                Create invite
              </button>
            </form>
          ) : (
            <p className="mt-2 text-xs text-[#5c5b56]">Only owners and admins can invite or remove people.</p>
          )}

          {teamError && (
            <div role="alert" className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
              {teamError}
            </div>
          )}

          {inviteResult && (
            <div role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-900">
              <p>
                {inviteResult.emailed
                  ? `Invite emailed to ${inviteResult.email}. You can also share this link:`
                  : `No email was sent. Copy this link and send it to ${inviteResult.email} yourself:`}
              </p>
              <div className="mt-1.5 flex items-center gap-2">
                <code className="min-w-0 flex-1 break-all font-mono">{inviteResult.url}</code>
                <button
                  type="button"
                  onClick={() => copyText('invite', inviteResult.url)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-300 bg-white px-2 py-1 font-medium"
                >
                  {copied === 'invite' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied === 'invite' ? 'Copied' : 'Copy link'}
                </button>
              </div>
              <p className="mt-1.5">It works once, for 7 days, and only for that email address. It is not shown again.</p>
            </div>
          )}

          <div className="mt-4 divide-y divide-[#f1f0ea]">
            {settings.members.map((m) => (
              <div key={m.id} className="flex items-center justify-between py-2.5 text-xs">
                <div>
                  <p className="font-semibold text-[#141413]">{m.name}</p>
                  <p className="text-[#5c5b56]">{m.email}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-[#f1f0ea] px-2.5 py-0.5 text-[11px] font-medium text-[#141413]">
                    {m.role}
                  </span>
                  {canManageTeam && m.id !== userId && m.role !== 'OWNER' && (myRole === 'OWNER' || m.role !== 'ADMIN') && (
                    <button
                      type="button"
                      onClick={() =>
                        teamDelete('member', m.id, `Remove ${m.name} from this team? They lose access straight away, and API keys and open invites they created stop working.`)
                      }
                      aria-label={`Remove ${m.name}`}
                      className="p-1 text-[#5c5b56] hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {settings.invites.length > 0 && (
            <>
              <h3 className="mt-4 text-xs font-semibold text-[#141413]">Waiting to join</h3>
              <div className="mt-1 divide-y divide-[#f1f0ea]">
                {settings.invites.map((i) => (
                  <div key={i.id} className="flex items-center justify-between py-2.5 text-xs">
                    <div>
                      <p className="text-[#141413]">{i.email}</p>
                      <p className="text-[#5c5b56]">Expires {new Date(i.expires_at).toLocaleDateString()}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="rounded-full bg-[#f1f0ea] px-2.5 py-0.5 text-[11px] font-medium text-[#141413]">
                        {i.role}
                      </span>
                      {canManageTeam && (
                        <button
                          type="button"
                          onClick={() => teamDelete('invite', i.id, `Cancel the invite for ${i.email}? The link stops working.`)}
                          aria-label={`Cancel invite for ${i.email}`}
                          className="p-1 text-[#5c5b56] hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
