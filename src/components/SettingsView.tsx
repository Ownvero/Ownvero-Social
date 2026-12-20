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
  initialSubTab?: 'operator' | 'workspace' | 'api' | 'team';
  onRefresh: () => void;
}

export function SettingsView({
  settings,
  initialSubTab = 'operator',
  onRefresh,
}: SettingsViewProps) {
  const [subTab, setSubTab] = useState<'operator' | 'workspace' | 'api' | 'team'>(initialSubTab);
  const [copied, setCopied] = useState<string | null>(null);

  // Forms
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
  const [revealedInviteUrl, setRevealedInviteUrl] = useState<string | null>(null);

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
    if (res.ok) {
      onRefresh();
    }
    return data;
  }

  async function deleteSetting(kind: string, id: string) {
    await fetch(`/api/v1/settings?kind=${encodeURIComponent(kind)}&id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    onRefresh();
  }

  return (
    <div className="space-y-5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-[#e5e4de] bg-white p-2 text-xs font-medium">
        {[
          { id: 'operator', label: 'SaaS OAuth & Meta Setup', icon: ShieldCheck },
          { id: 'api', label: 'Public REST API & Webhooks', icon: KeyRound },
          { id: 'workspace', label: 'Tags, Signatures & Approvals', icon: Tag },
          { id: 'team', label: 'Team & Invites', icon: Users },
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
                  : 'text-[#52524e] hover:bg-[#f8f8f6] hover:text-[#141413]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* 1. SaaS Operator OAuth Readiness */}
      {subTab === 'operator' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#141413]">
              1-Click SaaS Provider Setup (Configure Once on Your Server)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#52524e]">
              Once you set these environment variables on your hosted Ownvero server and register
              the exact Redirect URIs below, <strong>every end user logs straight into Instagram</strong>{' '}
              (and TikTok, YouTube, X, LinkedIn, Threads, Facebook) with zero keys on their end.
            </p>

            {/* Meta App Review Required Compliance URLs */}
            <div className="mt-4 grid grid-cols-1 gap-2.5 rounded-lg border border-[#e5e4de] bg-[#f8f8f6] p-3.5 md:grid-cols-3">
              {[
                { label: 'Privacy Policy URL (Meta Required)', value: settings.complianceUrls.privacy },
                {
                  label: 'Data Deletion URL (Meta Required)',
                  value: settings.complianceUrls.dataDeletion,
                },
                { label: 'Terms of Service URL', value: settings.complianceUrls.terms },
              ].map((item) => (
                <div key={item.label} className="rounded-md bg-white p-2.5 border border-[#e5e4de]">
                  <p className="text-[11px] font-medium text-[#5c5b56]">{item.label}</p>
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <code className="truncate text-[11px] text-[#141413]">{item.value}</code>
                    <button
                      type="button"
                      onClick={() => copyText(item.label, item.value)}
                      className="shrink-0 text-[#52524e] hover:text-[#141413]"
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

            {/* Provider Matrix */}
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#e5e4de] text-[#5c5b56]">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Provider</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    <th className="py-2 pr-4 font-medium">Required Env Vars</th>
                    <th className="py-2 font-medium">Exact OAuth Redirect URI</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2f1ed]">
                  {settings.providerReadiness.map((p) => (
                    <tr key={p.id}>
                      <td className="py-3 pr-4">
                        <p className="font-semibold text-[#141413]">{p.name}</p>
                        <p className="text-[11px] text-[#5c5b56]">{p.docsSetupSummary}</p>
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            p.configured
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {p.configured ? 'Live Ready' : 'Not Configured'}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-mono text-[11px] text-[#52524e]">
                        {p.missingEnvVars.length === 0
                          ? 'Configured'
                          : p.missingEnvVars.join(', ')}
                      </td>
                      <td className="py-3">
                        <div className="flex items-center gap-1.5">
                          <code className="rounded bg-[#f8f8f6] px-2 py-1 text-[11px] text-[#141413]">
                            {p.redirectUri}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyText(p.id, p.redirectUri)}
                            aria-label={`Copy redirect URI for ${p.name}`}
                            className="rounded p-1 text-[#52524e] hover:bg-[#f2f1ed]"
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
        </div>
      )}

      {/* 2. Public REST API & Outbound Webhooks */}
      {subTab === 'api' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#141413]">Public REST API Keys</h2>
            <p className="mt-1 text-xs text-[#52524e]">
              Schedule posts programmatically via <code>/api/v1/public/posts</code>,{' '}
              <code>/api/v1/public/channels</code>, and <code>/api/v1/public/media</code>.
            </p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const data = await postSetting({ kind: 'api_key', name: keyName });
                if (data.key) setRevealedKey(data.key);
                setKeyName('');
              }}
              className="mt-4 flex gap-2"
            >
              <input
                required
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                placeholder="Key label (e.g. Zapier / n8n / CLI)"
                className="flex-1 rounded-lg border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-medium text-white"
              >
                <Plus className="h-3.5 w-3.5" /> Create Key
              </button>
            </form>

            {revealedKey && (
              <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs">
                <p className="font-semibold text-emerald-900">
                  Copy your API key now — it will not be shown again:
                </p>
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
                    className="rounded p-1 text-[#5c5b56] hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <pre className="mt-4 overflow-x-auto rounded-lg bg-[#141413] p-3 text-[11px] text-[#f8f8f6]">
{`curl -H "Authorization: Bearer ovp_live_YOUR_KEY" \\
  ${settings.origin}/api/v1/public/channels`}
            </pre>
          </div>

          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <div className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-[#0f766e]" />
              <h2 className="text-sm font-semibold text-[#141413]">Outbound Webhooks</h2>
            </div>
            <p className="mt-1 text-xs text-[#52524e]">
              Receive HMAC-SHA256 signed JSON notifications on <code>post.published</code> and{' '}
              <code>post.failed</code>.
            </p>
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
              className="mt-4 space-y-2"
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
                <Plus className="h-3.5 w-3.5" /> Add Webhook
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

      {/* 3. Workspace Tags, Signatures & Approval Policy */}
      {subTab === 'workspace' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h2 className="text-sm font-semibold text-[#141413]">Campaign Tags</h2>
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
            <h2 className="text-sm font-semibold text-[#141413]">Reusable Signatures</h2>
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
                placeholder="Footer CTA or hashtag block..."
                className="w-full rounded-lg border border-[#d4d3cb] p-2 text-xs"
              />
              <button
                type="submit"
                className="rounded-lg bg-[#141413] px-3 py-1.5 text-xs font-medium text-white"
              >
                Save Signature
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
                    <p className="mt-0.5 text-[#52524e]">{s.content}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteSetting('signature', s.id)}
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

      {/* 4. Team Members & Invites */}
      {subTab === 'team' && (
        <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#141413]">Workspace Team</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const data = await postSetting({
                kind: 'invite',
                email: inviteEmail,
                role: inviteRole,
              });
              if (data.inviteUrl) setRevealedInviteUrl(data.inviteUrl);
              setInviteEmail('');
            }}
            className="mt-3 flex flex-wrap gap-2"
          >
            <input
              required
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="teammate@brand.com"
              className="flex-1 rounded-lg border border-[#d4d3cb] px-3 py-1.5 text-xs"
            />
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value as typeof inviteRole)}
              className="rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="ADMIN">Admin</option>
              <option value="EDITOR">Editor</option>
              <option value="VIEWER">Viewer</option>
            </select>
            <button
              type="submit"
              className="rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-medium text-white"
            >
              Create Invite Link
            </button>
          </form>

          {revealedInviteUrl && (
            <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs">
              One-use invite URL: <code className="font-mono">{revealedInviteUrl}</code>
            </div>
          )}

          <div className="mt-4 divide-y divide-[#f2f1ed]">
            {settings.members.map((m) => (
              <div key={m.id} className="flex items-center justify-between py-2.5 text-xs">
                <div>
                  <p className="font-semibold text-[#141413]">{m.name}</p>
                  <p className="text-[#5c5b56]">{m.email}</p>
                </div>
                <span className="rounded-full bg-[#f2f1ed] px-2.5 py-0.5 text-[11px] font-medium text-[#141413]">
                  {m.role}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
