'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, RefreshCw } from 'lucide-react';
import { PROVIDER_CATALOG, type ProviderId } from '@/shared/contracts';
import type { AnalyticsResponse, MediaAsset, SocialChannel } from './types';
import { PostPerformance } from './PostPerformance';
import { ProviderPill } from './ProviderBadge';

interface AnalyticsViewProps {
  channels: SocialChannel[];
  assets: MediaAsset[];
}

export function AnalyticsView({ channels, assets }: AnalyticsViewProps) {
  const [days, setDays] = useState(30);
  const [channelId, setChannelId] = useState<string>('');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncCount, setSyncCount] = useState(0);
  const autoSynced = useRef(false);

  const loadAnalytics = useCallback(() => {
    const params = new URLSearchParams({ days: String(days) });
    if (channelId) params.set('channelId', channelId);
    fetch(`/api/v1/analytics?${params.toString()}`)
      .then((r) => r.json())
      .then((d: AnalyticsResponse) => setData(d))
      .catch(() => {});
  }, [days, channelId]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const syncLiveStats = useCallback(async () => {
    setSyncing(true);
    setSyncError(null);
    try {
      const res = await fetch('/api/v1/analytics/sync', { method: 'POST' });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error);
      const failed = (body.synced as Array<{ provider: ProviderId; error?: string }>).filter((c) => c.error);
      if (failed.length) {
        const names = failed.map((c) => `${PROVIDER_CATALOG[c.provider].shortName}: ${c.error}`).join('. ');
        setSyncError(`Some channels could not be updated. ${names}.`);
      }
      loadAnalytics();
      setSyncCount((n) => n + 1);
    } catch (err) {
      setSyncError((err instanceof Error && err.message) || 'Could not update the numbers. Please try again.');
    } finally {
      setSyncing(false);
    }
  }, [loadAnalytics]);

  // Growth is the difference between daily readings, so take today's when the page is opened.
  useEffect(() => {
    if (!data || autoSynced.current) return;
    autoSynced.current = true;
    const hasLive = channels.some((c) => c.connection_mode === 'live');
    if (hasLive && data.lastSyncedOn !== new Date().toISOString().slice(0, 10)) void syncLiveStats();
  }, [data, channels, syncLiveStats]);

  function exportCsv() {
    if (!data) return;
    const header = 'date,new_views,new_likes';
    const rows = data.series.map((s) => `${s.date},${s.views},${s.likes}`);
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ownvero-analytics-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const hasViewSeries = (data?.series ?? []).some((d) => d.views > 0);
  const barData = (data?.channels ?? []).flatMap((ch) =>
    ch.followers === null ? [] : [{ name: PROVIDER_CATALOG[ch.provider].shortName, followers: ch.followers }]
  );
  const show = (value: number | null) => (value === null ? '—' : value.toLocaleString());
  const signed = (value: number) => `${value > 0 ? '+' : ''}${value.toLocaleString()}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          {[7, 14, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium tabular-nums ${
                days === d
                  ? 'bg-[#141413] text-white'
                  : 'border border-[#e5e4de] bg-white text-[#4a4a46] hover:text-[#141413]'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter analytics by channel"
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
            className="rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">All channels</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {PROVIDER_CATALOG[c.provider].shortName} · @{c.username}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={syncing}
            onClick={syncLiveStats}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#0d5e58]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Syncing...' : 'Sync live stats'}
          </button>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e4de] bg-white px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f1f0ea]"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {data && (
        <>
          {syncError && (
            <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {syncError}
            </p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              {
                label: 'Followers',
                value: show(data.summary.followers),
                note: `${signed(data.summary.followerDelta)} in ${days} days`,
              },
              { label: 'New views', value: show(data.summary.views), note: `Last ${days} days · YouTube only` },
              { label: 'New likes', value: show(data.summary.likes), note: `Last ${days} days · TikTok only` },
            ].map((card) => (
              <div key={card.label} className="rounded-xl border border-[#e5e4de] bg-white p-4">
                <p className="text-xs text-[#5c5b56]">{card.label}</p>
                <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">{card.value}</p>
                <p className="mt-1 text-[11px] text-[#5c5b56] tabular-nums">{card.note}</p>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-[#5c5b56]">
            Counting starts at the first sync, and each new day you open this page adds a reading. A dash means
            the platform does not share that number with this app.
          </p>

          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h3 className="text-sm font-semibold text-[#141413]">
              {hasViewSeries ? `New views per day (${days}d)` : 'Followers by channel'}
            </h3>

            {!hasViewSeries && barData.length === 0 ? (
              <div className="mt-4 flex h-56 flex-col items-center justify-center rounded-lg border border-dashed border-[#d4d3cb] text-center">
                <p className="text-xs text-[#5c5b56]">No stats synced yet for connected channels.</p>
                <button
                  type="button"
                  onClick={syncLiveStats}
                  className="mt-3 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-medium text-white"
                >
                  Sync live stats
                </button>
              </div>
            ) : hasViewSeries ? (
              <div className="mt-4 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.series} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e4de" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#5c5b56' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#5c5b56' }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="views"
                      stroke="#0f766e"
                      fill="#ccfbf1"
                      strokeWidth={2}
                      name="New views"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e4de" />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#4a4a46' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#5c5b56' }} />
                    <Tooltip />
                    <Bar dataKey="followers" fill="#0f766e" maxBarSize={72} radius={[6, 6, 0, 0]} name="Followers" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-[#e5e4de] bg-white">
            <div className="border-b border-[#e5e4de] px-5 py-3">
              <h3 className="text-sm font-semibold text-[#141413]">Channels</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#e5e4de] bg-[#f8f7f2] text-[#5c5b56]">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Channel</th>
                    <th className="px-4 py-2.5 text-right font-medium">Followers</th>
                    <th className="px-4 py-2.5 text-right font-medium">New views</th>
                    <th className="px-4 py-2.5 text-right font-medium">New likes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f1f0ea] tabular-nums">
                  {data.channels.map((ch) => (
                    <tr key={ch.channelId} className="hover:bg-[#f8f7f2]">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <ProviderPill provider={ch.provider} />
                          <span className="font-medium text-[#141413]">@{ch.username}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">{show(ch.followers)}</td>
                      <td className="px-4 py-3 text-right">{show(ch.views)}</td>
                      <td className="px-4 py-3 text-right">{show(ch.likes)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      <PostPerformance days={days} channelId={channelId} assets={assets} version={syncCount} />
    </div>
  );
}
