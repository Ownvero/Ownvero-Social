'use client';

import { useMemo, useRef, useState } from 'react';
import { Check, Download, FileSpreadsheet, X } from 'lucide-react';
import { PROVIDER_CATALOG } from '@/shared/contracts';
import { BULK_TEMPLATE, readBulkRows } from './bulkSchedule';
import { ProviderIcon } from './ProviderBadge';
import { PostThumb } from './PostThumb';
import type { MediaAsset, SocialChannel } from './types';

interface BulkScheduleModalProps {
  channels: SocialChannel[];
  assets: MediaAsset[];
  onClose: () => void;
  onSaved: () => void;
}

/** Day-first is how most of the world writes dates, so ask the browser which one this person uses. */
function localeIsDayFirst(): boolean {
  const parts = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'numeric' }).formatToParts(new Date());
  return parts.findIndex((p) => p.type === 'day') < parts.findIndex((p) => p.type === 'month');
}

export function BulkScheduleModal({ channels, assets, onClose, onSaved }: BulkScheduleModalProps) {
  const [csv, setCsv] = useState<{ name: string; text: string } | null>(null);
  const [channelIds, setChannelIds] = useState<string[]>([]);
  const [dayFirst, setDayFirst] = useState(localeIsDayFirst);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<ReadonlySet<number>>(new Set());
  const [refused, setRefused] = useState<Record<number, string>>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const { rows, error } = useMemo(
    () =>
      csv
        ? readBulkRows(csv.text, { channels: channels.filter((c) => channelIds.includes(c.id)), assets, dayFirst })
        : { rows: [], error: null },
    [csv, channels, channelIds, assets, dayFirst]
  );
  const waiting = rows.filter((r) => !saved.has(r.line));
  const blocked = waiting.filter((r) => r.problems.length > 0).length;
  const usesLocalDates = csv !== null && /(^|[\r\n"])\s*\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(csv.text);
  const locked = busy || saved.size > 0;

  async function readFile(file: File | undefined) {
    if (inputRef.current) inputRef.current.value = '';
    if (!file) return;
    setSaved(new Set());
    setRefused({});
    setCsv(null);
    if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) {
      setFileError('Save the spreadsheet as CSV first: File, then Save as or Download, then CSV.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFileError('This file is too large to be a list of posts.');
      return;
    }
    setFileError(null);
    setCsv({ name: file.name, text: await file.text() });
  }

  function downloadTemplate() {
    const url = URL.createObjectURL(new Blob([BULK_TEMPLATE], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ownvero-schedule-example.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function scheduleAll() {
    setBusy(true);
    setRefused({});
    let failures = 0;
    for (const row of waiting) {
      const res = await fetch('/api/v1/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: row.title,
          globalContent: row.text,
          mode: 'SCHEDULE',
          scheduledAt: row.when!.toISOString(),
          variants: row.variants,
        }),
      }).catch(() => null);
      if (res?.ok) {
        // Remember each one, so trying again after a problem never schedules a post twice.
        setSaved((prev) => new Set(prev).add(row.line));
        continue;
      }
      failures++;
      const body = await res?.json().catch(() => null);
      setRefused((prev) => ({ ...prev, [row.line]: body?.error || 'Could not reach the server.' }));
      if (!res) break;
    }
    setBusy(false);
    onSaved();
    if (!failures) onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Schedule from a spreadsheet"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[#e5e4de] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[#141413]">Schedule from a spreadsheet</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[#4a4a46] hover:bg-[#f1f0ea] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          <section>
            <h3 className="text-xs font-semibold text-[#141413]">1. Choose where to post</h3>
            <div className="mt-2 flex flex-wrap gap-2">
              {channels.map((ch) => {
                const picked = channelIds.includes(ch.id);
                return (
                  <button
                    key={ch.id}
                    type="button"
                    aria-pressed={picked}
                    disabled={locked}
                    onClick={() =>
                      setChannelIds((prev) => (picked ? prev.filter((id) => id !== ch.id) : [...prev, ch.id]))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium disabled:opacity-60 ${
                      picked ? 'border-[#141413] bg-[#141413] text-white' : 'border-[#d4d3cb] bg-white text-[#141413]'
                    }`}
                  >
                    <ProviderIcon provider={ch.provider} />
                    {PROVIDER_CATALOG[ch.provider].shortName} · @{ch.username}
                  </button>
                );
              })}
              {channels.length === 0 && <p className="text-xs text-[#5c5b56]">Connect a channel first.</p>}
            </div>
          </section>

          <section>
            <h3 className="text-xs font-semibold text-[#141413]">2. Add your list</h3>
            <p className="mt-1 text-xs text-[#4a4a46]">
              One post per row, with columns for date, time and text. Media and title are optional. For media, write
              the file names as they appear in your Media library.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                ref={inputRef}
                type="file"
                accept=".csv,text/csv,.tsv,.txt,.xlsx,.xls"
                aria-label="Spreadsheet file"
                onChange={(e) => void readFile(e.target.files?.[0])}
                className="hidden"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0d5e58] disabled:opacity-60"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                {csv ? 'Choose another file' : 'Choose CSV file'}
              </button>
              <button
                type="button"
                onClick={downloadTemplate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4d3cb] bg-white px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f8f7f2]"
              >
                <Download className="h-3.5 w-3.5" />
                Download example
              </button>
              {csv && <span className="text-xs text-[#5c5b56]">{csv.name}</span>}
            </div>
            {usesLocalDates && (
              <label className="mt-3 flex items-center gap-2 text-xs text-[#141413]">
                Dates like 5/1/2027 mean
                <select
                  value={dayFirst ? 'day' : 'month'}
                  disabled={locked}
                  onChange={(e) => setDayFirst(e.target.value === 'day')}
                  className="rounded-lg border border-[#d4d3cb] bg-white px-2 py-1 text-xs"
                >
                  <option value="day">5 January (day first)</option>
                  <option value="month">May 1 (month first)</option>
                </select>
              </label>
            )}
            {(fileError || error) && (
              <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">
                {fileError || error}
              </p>
            )}
          </section>

          {rows.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold text-[#141413]">3. Check before scheduling</h3>
              <div className="mt-2 overflow-x-auto rounded-xl border border-[#e5e4de]">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#e5e4de] bg-[#f8f7f2] text-[#5c5b56]">
                    <tr>
                      <th className="px-3 py-2 font-medium">Row</th>
                      <th className="px-3 py-2 font-medium">When (your time)</th>
                      <th className="px-3 py-2 font-medium">Post</th>
                      <th className="px-3 py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f1f0ea] align-top">
                    {rows.map((r) => {
                      const problems = refused[r.line] ? [refused[r.line]!] : r.problems;
                      return (
                        <tr key={r.line}>
                          <td className="px-3 py-2.5 text-[#5c5b56] tabular-nums">{r.line}</td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-[#141413] tabular-nums">
                            {r.when
                              ? r.when.toLocaleString(undefined, {
                                  weekday: 'short',
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="flex items-start gap-2">
                              <PostThumb
                                asset={assetMap.get(r.mediaIds[0] ?? '')}
                                className="h-9 w-9 shrink-0 rounded-md"
                              />
                              <div>
                                {r.title && <p className="font-semibold text-[#141413]">{r.title}</p>}
                                <p className="line-clamp-2 text-[#4a4a46]">{r.text || 'No text'}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            {saved.has(r.line) ? (
                              <span className="inline-flex items-center gap-1 text-emerald-800">
                                <Check className="h-3.5 w-3.5" /> Scheduled
                              </span>
                            ) : problems.length ? (
                              <ul className="space-y-1 text-red-700">
                                {problems.map((p) => (
                                  <li key={p}>{p}</li>
                                ))}
                              </ul>
                            ) : (
                              <span className="text-[#4a4a46]">Ready</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e5e4de] px-5 py-3">
          <p aria-live="polite" className="text-xs text-[#4a4a46]">
            {busy
              ? `Scheduling ${saved.size + 1} of ${rows.length}...`
              : channelIds.length === 0
                ? 'Choose at least one channel.'
                : blocked > 0
                  ? `${blocked} ${blocked === 1 ? 'row needs' : 'rows need'} fixing in the file first.`
                  : ''}
          </p>
          <button
            type="button"
            disabled={busy || !waiting.length || blocked > 0 || channelIds.length === 0}
            onClick={scheduleAll}
            className="rounded-lg bg-[#0f766e] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0d5e58] disabled:opacity-50"
          >
            {waiting.length ? `Schedule ${waiting.length} ${waiting.length === 1 ? 'post' : 'posts'}` : 'Schedule posts'}
          </button>
        </div>
      </div>
    </div>
  );
}
