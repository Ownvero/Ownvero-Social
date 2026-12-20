'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Link2,
  Plus,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { PostingSlot, ProviderId } from '@/shared/contracts';
import type { ProviderReadiness, SocialChannel } from './types';
import { ProviderIcon, StatusBadge } from './ProviderBadge';

interface ChannelsViewProps {
  channels: SocialChannel[];
  readiness: ProviderReadiness[];
  demoMode: boolean;
  oauthNotice: { type: 'success' | 'error'; text: string } | null;
  onRefresh: () => void;
  onOpenOperatorSetup: () => void;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ChannelsView({
  channels,
  readiness,
  demoMode,
  oauthNotice,
  onRefresh,
  onOpenOperatorSetup,
}: ChannelsViewProps) {
  const [connectingProvider, setConnectingProvider] = useState<ProviderId | null>(null);
  const [sandboxHandle, setSandboxHandle] = useState('');
  const [bskyHandle, setBskyHandle] = useState('');
  const [bskyPassword, setBskyPassword] = useState('');
  const [editingSlotsId, setEditingSlotsId] = useState<string | null>(null);
  const [newSlotDay, setNewSlotDay] = useState(1);
  const [newSlotTime, setNewSlotTime] = useState('10:00');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connectSandbox(provider: ProviderId) {
    setError(null);
    setBusy(true);
    try {
      const handle = sandboxHandle.trim() || `creator_${provider.replace(/[^a-z]/g, '').slice(0, 6)}`;
      const res = await fetch('/api/v1/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'sandbox',
          provider,
          username: handle,
          displayName: `@${handle}`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to connect channel.');
      } else {
        setSandboxHandle('');
        setConnectingProvider(null);
        onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function connectBluesky(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/v1/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'bluesky',
          handle: bskyHandle,
          appPassword: bskyPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not authenticate Bluesky account.');
      } else {
        setBskyHandle('');
        setBskyPassword('');
        setConnectingProvider(null);
        onRefresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function disconnectChannel(id: string) {
    await fetch(`/api/v1/channels/${id}`, { method: 'DELETE' });
    onRefresh();
  }

  async function saveSlots(channel: SocialChannel, nextSlots: PostingSlot[]) {
    await fetch(`/api/v1/channels/${channel.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ postingSlots: nextSlots }),
    });
    onRefresh();
  }

  return (
    <div className="space-y-6">
      {oauthNotice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            oauthNotice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{oauthNotice.text}</span>
        </div>
      )}

      {/* 1-Click OAuth Explainer Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#e5e4de] bg-white p-5">
        <div className="max-w-2xl">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#f0fdfa] px-2.5 py-0.5 text-[11px] font-semibold text-[#0f766e]">
            <ShieldCheck className="h-3.5 w-3.5" />
            1-Click SaaS OAuth Hub
          </div>
          <h2 className="mt-2 text-base font-semibold text-[#141413]">
            Connect Instagram directly — no Facebook Page or customer API keys required
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#52524e]">
            Configure your platform OAuth keys once in the server environment and every workspace
            user connects Instagram, TikTok, YouTube, X, LinkedIn, Threads, and Facebook in one
            click. All tokens are encrypted at rest with AES-256-GCM and refreshed automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenOperatorSetup}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4d3cb] bg-[#f8f8f6] px-3.5 py-2 text-xs font-medium text-[#141413] hover:bg-[#f2f1ed]"
        >
          <KeyRound className="h-3.5 w-3.5" />
          Operator OAuth Setup
        </button>
      </div>

      {/* Connected Accounts */}
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5c5b56]">
          Connected Accounts ({channels.length})
        </h3>
        <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2">
          {channels.map((ch) => {
            const slots = Array.isArray(ch.posting_slots) ? ch.posting_slots : [];
            const isEditing = editingSlotsId === ch.id;
            return (
              <div
                key={ch.id}
                className="rounded-xl border border-[#e5e4de] bg-white p-4 transition hover:border-[#d4d3cb]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#141413] text-white">
                      <ProviderIcon provider={ch.provider} className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold text-[#141413]">{ch.display_name}</p>
                        <StatusBadge status={ch.status} />
                      </div>
                      <p className="text-xs text-[#5c5b56]">
                        @{ch.username} · {ch.provider} ·{' '}
                        <span className="uppercase">{ch.connection_mode}</span>
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {ch.profile_url && (
                      <a
                        href={ch.profile_url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${ch.display_name}`}
                        className="rounded-md p-1.5 text-[#5c5b56] hover:bg-[#f2f1ed] hover:text-[#141413]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => disconnectChannel(ch.id)}
                      aria-label={`Disconnect ${ch.display_name}`}
                      className="rounded-md p-1.5 text-[#5c5b56] hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Posting Time Slots */}
                <div className="mt-3 border-t border-[#f2f1ed] pt-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#52524e]">
                      <Clock className="h-3 w-3" />
                      Queue Slots ({slots.length}/wk)
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingSlotsId(isEditing ? null : ch.id)}
                      className="text-[11px] font-medium text-[#0f766e] hover:underline"
                    >
                      {isEditing ? 'Done' : 'Edit schedule'}
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {slots.map((slot, idx) => (
                      <span
                        key={`${slot.day}-${slot.time}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-md border border-[#e5e4de] bg-[#f8f8f6] px-2 py-0.5 text-[11px] text-[#141413] tabular-nums"
                      >
                        {DAY_NAMES[slot.day]} {slot.time}
                        {isEditing && (
                          <button
                            type="button"
                            onClick={() =>
                              saveSlots(
                                ch,
                                slots.filter((_, i) => i !== idx)
                              )
                            }
                            className="ml-0.5 text-red-600"
                          >
                            ×
                          </button>
                        )}
                      </span>
                    ))}
                  </div>
                  {isEditing && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <select
                        value={newSlotDay}
                        onChange={(e) => setNewSlotDay(Number(e.target.value))}
                        className="rounded-md border border-[#d4d3cb] bg-white px-2 py-1 text-xs"
                      >
                        {DAY_NAMES.map((name, i) => (
                          <option key={name} value={i}>
                            {name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="time"
                        value={newSlotTime}
                        onChange={(e) => setNewSlotTime(e.target.value)}
                        className="rounded-md border border-[#d4d3cb] px-2 py-1 text-xs tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          saveSlots(ch, [...slots, { day: newSlotDay, time: newSlotTime }])
                        }
                        className="inline-flex items-center gap-1 rounded-md bg-[#141413] px-2.5 py-1 text-xs font-medium text-white"
                      >
                        <Plus className="h-3 w-3" /> Add
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Connect New Channel Catalog */}
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5c5b56]">
          Add a Social Channel
        </h3>
        {error && (
          <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        <div className="mt-2.5 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {readiness.map((p) => {
            const isOpen = connectingProvider === p.id;
            return (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-xl border border-[#e5e4de] bg-white p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#e5e4de] bg-[#f8f8f6] text-[#141413]">
                        <ProviderIcon provider={p.id} className="h-4 w-4" />
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-[#141413]">{p.name}</p>
                        <span className="text-[11px] font-medium text-[#0f766e]">{p.authBadge}</span>
                      </div>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        p.configured
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-[#f2f1ed] text-[#52524e]'
                      }`}
                    >
                      {p.configured ? 'Live OAuth Ready' : 'Needs Keys'}
                    </span>
                  </div>
                  <p className="mt-2.5 text-xs leading-relaxed text-[#52524e]">{p.tagline}</p>
                </div>

                <div className="mt-4 space-y-2 border-t border-[#f2f1ed] pt-3">
                  {p.authKind === 'app-password' ? (
                    isOpen ? (
                      <form onSubmit={connectBluesky} className="space-y-2">
                        <input
                          required
                          value={bskyHandle}
                          onChange={(e) => setBskyHandle(e.target.value)}
                          placeholder="yourname.bsky.social"
                          className="w-full rounded-md border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
                        />
                        <input
                          required
                          type="password"
                          value={bskyPassword}
                          onChange={(e) => setBskyPassword(e.target.value)}
                          placeholder="App Password (xxxx-xxxx-xxxx-xxxx)"
                          className="w-full rounded-md border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={busy}
                            className="flex-1 rounded-md bg-[#0f766e] py-1.5 text-xs font-medium text-white"
                          >
                            {busy ? 'Signing in...' : 'Connect Live'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConnectingProvider(null)}
                            className="rounded-md border border-[#e5e4de] px-2.5 py-1.5 text-xs"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConnectingProvider(p.id)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-xs font-medium text-white hover:bg-[#0d5e58]"
                        >
                          <Link2 className="h-3.5 w-3.5" />
                          Connect Live Bluesky
                        </button>
                      </div>
                    )
                  ) : p.configured ? (
                    <a
                      href={`/api/v1/oauth/${p.id}/start`}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-xs font-medium text-white hover:bg-[#0d5e58]"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Connect {p.shortName} (1-Click)
                    </a>
                  ) : isOpen ? (
                    <div className="space-y-2">
                      <input
                        value={sandboxHandle}
                        onChange={(e) => setSandboxHandle(e.target.value)}
                        placeholder={`Handle (e.g. ownvero_${p.shortName.toLowerCase()})`}
                        className="w-full rounded-md border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => connectSandbox(p.id)}
                          className="flex-1 rounded-md bg-[#141413] py-1.5 text-xs font-medium text-white"
                        >
                          {busy ? 'Connecting...' : 'Add Sandbox Channel'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConnectingProvider(null)}
                          className="rounded-md border border-[#e5e4de] px-2.5 py-1.5 text-xs"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      {demoMode && (
                        <button
                          type="button"
                          onClick={() => setConnectingProvider(p.id)}
                          className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#141413] px-3 py-2 text-xs font-medium text-white hover:bg-[#2a2a28]"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Demo Connect
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onOpenOperatorSetup}
                        className="rounded-lg border border-[#e5e4de] px-2.5 py-2 text-xs font-medium text-[#52524e] hover:bg-[#f8f8f6]"
                      >
                        Setup Live OAuth
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
