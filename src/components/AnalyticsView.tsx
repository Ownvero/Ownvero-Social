'use client';

import { useCallback, useEffect, useState } from 'react';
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
import { Download, RefreshCw, TrendingUp } from 'lucide-react';
import { PROVIDER_CATALOG } from '@/shared/contracts';
import type { AnalyticsResponse, SocialChannel } from './types';
import { ProviderPill } from './ProviderBadge';

interface AnalyticsViewProps {
  channels: SocialChannel[];
}

export function AnalyticsView({ channels }: AnalyticsViewProps) {
  const [days, setDays] = useState(30);
  const [channelId, setChannelId] = useState<string>('');
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [syncing, setSyncing] = useState(false);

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

  async function syncLiveStats() {
    setSyncing(true);
    try {
      await fetch('/api/v1/analytics/sync', { method: 'POST' });
      loadAnalytics();
    } finally {
      setSyncing(false);
    }
  }

  function exportCsv() {
    if (!data) return;
    const header = 'date,impressions,reach,engagements,likes,comments,shares,clicks,followers';
    const rows = data.series.map(
      (s) =>
        `${s.date},${s.impressions},${s.reach},${s.engagements},${s.likes},${s.comments},${s.shares},${s.clicks},${s.followers}`
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ownvero-analytics-${days}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const hasMultiDaySeries = (data?.series.length ?? 0) >= 2;
  const barData = (data?.channels ?? []).map((ch) => ({
    name: `${PROVIDER_CATALOG[ch.provider].shortName}`,
    followers: ch.followers,
    impressions: ch.impressions,
    engagements: ch.engagements,
  }));
  const hasAnyStats = (data?.channels ?? []).some(
    (c) => c.followers > 0 || c.impressions > 0 || c.engagements > 0
  );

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
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Total Followers</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.followers.toLocaleString()}
              </p>
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 tabular-nums">
                <TrendingUp className="h-3 w-3" />+{data.summary.followerDelta.toLocaleString()} ({days}d)
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Views &amp; Impressions</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.impressions.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-[#5c5b56] tabular-nums">
                Reach: {data.summary.reach.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Engagements</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.engagements.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] font-medium text-[#0f766e] tabular-nums">
                {data.summary.engagementRate !== null
                  ? `${data.summary.engagementRate}% rate`
                  : 'Likes & interactions'}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Link Clicks</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.clicks.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-[#5c5b56]">{channels.length} connected channels</p>
            </div>
          </div>

          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h3 className="text-sm font-semibold text-[#141413]">
              {hasMultiDaySeries ? `Impressions (${days}d)` : 'Followers by channel'}
            </h3>

            {!hasAnyStats ? (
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
            ) : hasMultiDaySeries ? (
              <div className="mt-4 h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.series} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5e4de" />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#5c5b56' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#5c5b56' }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="impressions"
                      stroke="#0f766e"
                      fill="#ccfbf1"
                      strokeWidth={2}
                      name="Impressions"
                    />
                    <Area
                      type="monotone"
                      dataKey="reach"
                      stroke="#141413"
                      fill="#e5e4de"
                      strokeWidth={1.5}
                      name="Reach"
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
                    <th className="px-4 py-2.5 text-right font-medium">Views / Impressions</th>
                    <th className="px-4 py-2.5 text-right font-medium">Engagements</th>
                    <th className="px-4 py-2.5 text-right font-medium">Clicks</th>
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
                      <td className="px-4 py-3 text-right">{ch.followers.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">{ch.impressions.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">{ch.engagements.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">{ch.clicks.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
