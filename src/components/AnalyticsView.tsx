'use client';

import { useEffect, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, TrendingUp } from 'lucide-react';
import type { AnalyticsResponse, SocialChannel } from './types';
import { ProviderPill } from './ProviderBadge';

interface AnalyticsViewProps {
  channels: SocialChannel[];
}

export function AnalyticsView({ channels }: AnalyticsViewProps) {
  const [days, setDays] = useState(30);
  const [channelId, setChannelId] = useState<string>('');
  const [data, setData] = useState<AnalyticsResponse | null>(null);

  useEffect(() => {
    const params = new URLSearchParams({ days: String(days) });
    if (channelId) params.set('channelId', channelId);
    fetch(`/api/v1/analytics?${params.toString()}`)
      .then((r) => r.json())
      .then((d: AnalyticsResponse) => setData(d))
      .catch(() => {});
  }, [days, channelId]);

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

  return (
    <div className="space-y-5">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5e4de] bg-white px-4 py-3">
        <div className="flex items-center gap-2">
          {[7, 14, 30, 90].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDays(d)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium tabular-nums ${
                days === d
                  ? 'bg-[#141413] text-white'
                  : 'bg-[#f2f1ed] text-[#52524e] hover:text-[#141413]'
              }`}
            >
              {d}d
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Filter analytics by channel"
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
            className="rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">All connected channels</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                @{c.username} ({c.provider})
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4d3cb] bg-white px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f8f8f6]"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI Row */}
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Total Impressions</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.impressions.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-[#52524e] tabular-nums">
                Reach: {data.summary.reach.toLocaleString()}
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Engagements</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.engagements.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] font-medium text-[#0f766e] tabular-nums">
                {data.summary.engagementRate}% engagement rate
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Audience Followers</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.followers.toLocaleString()}
              </p>
              <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 tabular-nums">
                <TrendingUp className="h-3 w-3" />+{data.summary.followerDelta.toLocaleString()} in{' '}
                {days}d
              </p>
            </div>
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <p className="text-xs text-[#5c5b56]">Link Clicks</p>
              <p className="mt-1.5 text-2xl font-bold text-[#141413] tabular-nums">
                {data.summary.clicks.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-[#52524e]">Across active channels</p>
            </div>
          </div>

          {/* Time-series Chart */}
          <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
            <h3 className="text-sm font-semibold text-[#141413]">
              Impressions &amp; Reach ({days}-day trend)
            </h3>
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
          </div>

          {/* Channel Breakdown Table */}
          <div className="overflow-hidden rounded-xl border border-[#e5e4de] bg-white">
            <div className="border-b border-[#e5e4de] px-5 py-3">
              <h3 className="text-sm font-semibold text-[#141413]">Performance by Channel</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#e5e4de] bg-[#f8f8f6] text-[#5c5b56]">
                  <tr>
                    <th className="px-5 py-2.5 font-medium">Channel</th>
                    <th className="px-4 py-2.5 font-medium text-right">Followers</th>
                    <th className="px-4 py-2.5 font-medium text-right">Impressions</th>
                    <th className="px-4 py-2.5 font-medium text-right">Reach</th>
                    <th className="px-4 py-2.5 font-medium text-right">Engagements</th>
                    <th className="px-4 py-2.5 font-medium text-right">Clicks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2f1ed] tabular-nums">
                  {data.channels.map((ch) => (
                    <tr key={ch.channelId} className="hover:bg-[#f8f8f6]">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <ProviderPill provider={ch.provider} />
                          <span className="font-medium text-[#141413]">@{ch.username}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right">{ch.followers.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">{ch.impressions.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right">{ch.reach.toLocaleString()}</td>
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
