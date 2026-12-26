'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { OPEN_TO_EVERYONE, PROVIDER_CATALOG, type PostingSlot, type ProviderId } from '@/shared/contracts';
import type { ProviderReadiness, SocialChannel } from './types';
import { ProviderIcon, ProviderPill, StatusBadge } from './ProviderBadge';

interface ChannelsViewProps {
  channels: SocialChannel[];
  readiness: ProviderReadiness[];
  practiceChannels: boolean;
  /** Runs the app itself. Customers never see how platforms are set up. */
  isOperator: boolean;
  oauthNotice: { type: 'success' | 'error'; text: string } | null;
  onRefresh: () => void;
  onOpenOperatorSetup: () => void;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function ChannelsView({
  channels,
  readiness,
  practiceChannels,
  isOperator,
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
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function syncStats() {
    setSyncing(true);
    try {
      await fetch('/api/v1/analytics/sync', { method: 'POST' });
      onRefresh();
    } finally {
      setSyncing(false);
    }
  }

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

  async function disconnectChannel(ch: SocialChannel) {
    const question = `Disconnect @${ch.username}? Its drafts, scheduled posts, history and stats in Ownvero Social will be deleted too. Posts already online stay online.`;
    if (!window.confirm(question)) return;
    setError(null);
    const res = await fetch(`/api/v1/channels/${ch.id}`, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) setError('Could not disconnect the channel. Please try again.');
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

      {/* Connected Accounts */}
      <section>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-[#141413]">
            Connected ({channels.length})
          </h2>
          <div className="flex items-center gap-2">
            {channels.some((c) => c.connection_mode === 'live') && (
              <button
                type="button"
                disabled={syncing}
                onClick={syncStats}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f1f0ea]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing...' : 'Sync stats'}
              </button>
            )}
            {isOperator && (
              <button
                type="button"
                onClick={onOpenOperatorSetup}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs font-medium text-[#4a4a46] hover:bg-[#f1f0ea] hover:text-[#141413]"
              >
                <KeyRound className="h-3.5 w-3.5" />
                OAuth keys
              </button>
            )}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {channels.map((ch) => {
            const slots = Array.isArray(ch.posting_slots) ? ch.posting_slots : [];
            const isEditing = editingSlotsId === ch.id;
            return (
              <div
                key={ch.id}
                className="rounded-xl border border-[#e5e4de] bg-white p-4 transition hover:border-[#d4d3cb]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#141413] text-white">
                      <ProviderIcon provider={ch.provider} className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-semibold text-[#141413]">
                          @{ch.username}
                        </p>
                        <StatusBadge status={ch.status} />
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5">
                        <ProviderPill
                          provider={ch.provider}
                          label={PROVIDER_CATALOG[ch.provider].shortName}
                          size="xs"
                        />
                        <span className="text-[11px] text-[#5c5b56]">
                          {ch.connection_mode === 'live' ? 'Live' : 'Sandbox'}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-0.5">
                    {ch.profile_url && (
                      <a
                        href={ch.profile_url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${ch.display_name}`}
                        className="rounded-md p-1.5 text-[#5c5b56] hover:bg-[#f1f0ea] hover:text-[#141413]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => disconnectChannel(ch)}
                      aria-label={`Disconnect ${ch.display_name}`}
                      className="rounded-md p-1.5 text-[#5c5b56] hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <div className="mt-3 border-t border-[#f1f0ea] pt-3">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5c5b56]">
                      <Clock className="h-3 w-3" />
                      Queue slots ({slots.length}/wk)
                    </span>
                    <button
                      type="button"
                      onClick={() => setEditingSlotsId(isEditing ? null : ch.id)}
                      className="text-[11px] font-medium text-[#0f766e] hover:underline"
                    >
                      {isEditing ? 'Done' : 'Edit'}
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {slots.map((slot, idx) => (
                      <span
                        key={`${slot.day}-${slot.time}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-md border border-[#e5e4de] bg-[#f8f7f2] px-1.5 py-0.5 text-[11px] text-[#141413] tabular-nums"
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
                    <div className="mt-2.5 flex items-center gap-1.5">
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

      {/* Add Channel */}
      <section>
        <h2 className="text-sm font-semibold text-[#141413]">Add channel</h2>
        {error && (
          <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}
        {readiness.some((p) => p.configured && !OPEN_TO_EVERYONE.has(p.id)) && (
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-[#5c5b56]">
            Platforms marked “Testers only” have not approved Ownvero Social for everyone yet, so connecting only works
            for accounts we have added as testers.
          </p>
        )}
        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
          {readiness.map((p) => {
            const isOpen = connectingProvider === p.id;
            const testersOnly = p.configured && !OPEN_TO_EVERYONE.has(p.id);
            return (
              <div
                key={p.id}
                className="flex flex-col justify-between rounded-xl border border-[#e5e4de] bg-white p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#e5e4de] bg-[#f8f7f2] text-[#141413]">
                      <ProviderIcon provider={p.id} className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-[#141413]">{p.name}</p>
                      <span className="text-[11px] text-[#5c5b56]">{p.authBadge}</span>
                    </div>
                  </div>
                  <span
                    className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      testersOnly
                        ? 'bg-amber-50 text-amber-800'
                        : p.configured
                          ? 'bg-emerald-50 text-emerald-800'
                          : 'bg-[#f1f0ea] text-[#5c5b56]'
                    }`}
                  >
                    {testersOnly ? 'Testers only' : p.configured ? 'Ready' : isOperator ? 'Setup needed' : 'Coming soon'}
                  </span>
                </div>

                <div className="mt-4 pt-2">
                  {p.authKind === 'app-password' ? (
                    isOpen ? (
                      <form onSubmit={connectBluesky} className="space-y-2">
                        <input
                          required
                          value={bskyHandle}
                          onChange={(e) => setBskyHandle(e.target.value)}
                          placeholder="handle.bsky.social"
                          className="w-full rounded-md border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
                        />
                        <input
                          required
                          type="password"
                          value={bskyPassword}
                          onChange={(e) => setBskyPassword(e.target.value)}
                          placeholder="App password"
                          className="w-full rounded-md border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
                        />
                        <div className="flex gap-2">
                          <button
                            type="submit"
                            disabled={busy}
                            className="flex-1 rounded-md bg-[#0f766e] py-1.5 text-xs font-medium text-white"
                          >
                            {busy ? 'Signing in...' : 'Connect'}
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
                      <button
                        type="button"
                        onClick={() => setConnectingProvider(p.id)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-xs font-medium text-white hover:bg-[#0d5e58]"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        Connect Bluesky
                      </button>
                    )
                  ) : p.configured ? (
                    <a
                      href={`/api/v1/oauth/${p.id}/start`}
                      className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-2 text-xs font-medium text-white hover:bg-[#0d5e58]"
                    >
                      <Link2 className="h-3.5 w-3.5" />
                      Connect {p.shortName}
                    </a>
                  ) : isOpen ? (
                    <div className="space-y-2">
                      <input
                        value={sandboxHandle}
                        onChange={(e) => setSandboxHandle(e.target.value)}
                        placeholder={`@handle`}
                        className="w-full rounded-md border border-[#d4d3cb] px-2.5 py-1.5 text-xs"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => connectSandbox(p.id)}
                          className="flex-1 rounded-md bg-[#141413] py-1.5 text-xs font-medium text-white"
                        >
                          {busy ? 'Adding...' : 'Connect sandbox'}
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
                      {isOperator && (
                        <button
                          type="button"
                          onClick={onOpenOperatorSetup}
                          className="flex-1 rounded-lg border border-[#e5e4de] px-2.5 py-2 text-xs font-medium text-[#4a4a46] hover:bg-[#f8f7f2]"
                        >
                          Configure keys
                        </button>
                      )}
                      {practiceChannels && (
                        <button
                          type="button"
                          onClick={() => setConnectingProvider(p.id)}
                          className="rounded-lg bg-[#141413] px-3 py-2 text-xs font-medium text-white hover:bg-[#2a2a28]"
                        >
                          Sandbox
                        </button>
                      )}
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
