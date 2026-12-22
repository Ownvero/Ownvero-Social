'use client';

import { useMemo, useState } from 'react';
import {
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileSpreadsheet,
  ExternalLink,
  List,
  Pencil,
  Plus,
  Repeat,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { PROVIDER_CATALOG } from '@/shared/contracts';
import { PostThumb, coverAsset } from './PostThumb';
import type { MediaAsset, PostRecord, SocialChannel } from './types';
import { PAST_TIME_MESSAGE, isPastTime, localDayKey, monthGrid, moveToDay } from './calendarDates';
import { canEditPost } from './postToDraft';
import { ProviderIcon, ProviderPill, StatusBadge } from './ProviderBadge';
import { noticeFromPublish, type Notice } from './publishNotice';

interface CalendarViewProps {
  posts: PostRecord[];
  channels: SocialChannel[];
  assets: MediaAsset[];
  /** Set when the page was opened to show posts that did not go out. */
  showFailed?: boolean;
  onBulkSchedule: () => void;
  onRefresh: () => void;
  onNotice: (notice: Notice | null) => void;
  onOpenComposer: (dateIso?: string) => void;
  onEditPost: (post: PostRecord) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function toLocalDatetimeInput(iso: string | null): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CalendarView({
  posts,
  channels,
  assets,
  showFailed = false,
  onBulkSchedule,
  onRefresh,
  onNotice,
  onOpenComposer,
  onEditPost,
}: CalendarViewProps) {
  const [viewMode, setViewMode] = useState<'month' | 'queue'>(showFailed ? 'queue' : 'month');
  const [statusFilter, setStatusFilter] = useState<string>(showFailed ? 'NOT_SENT' : 'ALL');
  const assetMap = useMemo(() => new Map(assets.map((a) => [a.id, a])), [assets]);
  const [channelFilter, setChannelFilter] = useState<string>('ALL');
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const [selectedPost, setSelectedPost] = useState<PostRecord | null>(null);
  const [rescheduleValue, setRescheduleValue] = useState('');
  const [dragPostId, setDragPostId] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const filteredPosts = useMemo(() => {
    return posts.filter((p) => {
      if (statusFilter === 'NOT_SENT') {
        if (p.status !== 'FAILED' && p.status !== 'PARTIAL') return false;
      } else if (statusFilter !== 'ALL' && p.status !== statusFilter) return false;
      if (channelFilter !== 'ALL' && !p.variants.some((v) => v.channel_id === channelFilter)) {
        return false;
      }
      return true;
    });
  }, [posts, statusFilter, channelFilter]);

  const monthDays = useMemo(() => {
    return monthGrid(cursor.getFullYear(), cursor.getMonth());
  }, [cursor]);

  const postsByDay = useMemo(() => {
    const map = new Map<string, PostRecord[]>();
    for (const p of filteredPosts) {
      const ref = p.scheduled_at || p.published_at || p.created_at;
      const key = localDayKey(ref);
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return map;
  }, [filteredPosts]);

  function openPostDrawer(post: PostRecord) {
    setSelectedPost(post);
    setRescheduleValue(toLocalDatetimeInput(post.scheduled_at));
  }

  async function reschedulePostToDate(postId: string, targetDateKey: string) {
    const target = posts.find((p) => p.id === postId);
    if (!target) return;
    const from = target.scheduled_at ? new Date(target.scheduled_at) : new Date();
    await reschedule(postId, moveToDay(from, targetDateKey));
  }

  /** Reports failures instead of leaving the post looking moved when it was not. */
  async function reschedule(postId: string, when: Date): Promise<boolean> {
    if (Number.isNaN(when.getTime()) || isPastTime(when)) {
      onNotice({ type: 'error', text: PAST_TIME_MESSAGE });
      return false;
    }
    const res = await fetch(`/api/v1/posts/${postId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reschedule', scheduledAt: when.toISOString() }),
    }).catch(() => null);
    onNotice(res?.ok ? null : { type: 'error', text: 'Could not change the time. Please try again.' });
    onRefresh();
    return Boolean(res?.ok);
  }

  async function saveDrawerSchedule() {
    if (!selectedPost || !rescheduleValue) return;
    setActionBusy(true);
    try {
      await reschedule(selectedPost.id, new Date(rescheduleValue));
      setSelectedPost(null);
    } finally {
      setActionBusy(false);
    }
  }

  async function runPostAction(postId: string, action: 'approve' | 'publish_now' | 'delete') {
    if (action === 'delete') {
      const live = posts.find((p) => p.id === postId)?.variants.some((v) => v.status === 'PUBLISHED');
      const question = live
        ? 'Remove this post from Ownvero Social? It stays online: to take it down, delete it on the platform itself.'
        : 'Delete this post? This cannot be undone.';
      if (!window.confirm(question)) return;
    }
    setActionBusy(true);
    try {
      if (action === 'delete') {
        const res = await fetch(`/api/v1/posts/${postId}`, { method: 'DELETE' }).catch(() => null);
        onNotice(res?.ok ? null : { type: 'error', text: 'Could not delete the post. Please try again.' });
        setSelectedPost(null);
      } else {
        const res = await fetch(`/api/v1/posts/${postId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action }),
        });
        const data = await res.json().catch(() => null);
        onNotice(
          res.ok
            ? (noticeFromPublish(data?.publish) ?? null)
            : { type: 'error', text: data?.error || 'That did not work. Please try again.' }
        );
        setSelectedPost(null);
      }
      onRefresh();
    } finally {
      setActionBusy(false);
    }
  }

  const todayKey = localDayKey(new Date());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-[#e5e4de] bg-white p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setViewMode('month')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 ${
                viewMode === 'month' ? 'bg-[#141413] text-white' : 'text-[#4a4a46]'
              }`}
            >
              <CalendarIcon className="h-3.5 w-3.5" />
              Month
            </button>
            <button
              type="button"
              onClick={() => setViewMode('queue')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 ${
                viewMode === 'queue' ? 'bg-[#141413] text-white' : 'text-[#4a4a46]'
              }`}
            >
              <List className="h-3.5 w-3.5" />
              Queue
            </button>
          </div>

          {viewMode === 'month' && (
            <div className="flex items-center gap-1.5 pl-1">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() - 1, 1))}
                className="rounded-lg border border-[#e5e4de] bg-white p-1.5 text-[#4a4a46] hover:bg-[#f1f0ea]"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="min-w-32 text-center text-sm font-semibold text-[#141413]">
                {cursor.toLocaleString('en-US', { month: 'long', year: 'numeric' })}
              </span>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => setCursor((c) => new Date(c.getFullYear(), c.getMonth() + 1, 1))}
                className="rounded-lg border border-[#e5e4de] bg-white p-1.5 text-[#4a4a46] hover:bg-[#f1f0ea]"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const now = new Date();
                  setCursor(new Date(now.getFullYear(), now.getMonth(), 1));
                }}
                className="rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs font-medium text-[#4a4a46] hover:bg-[#f1f0ea]"
              >
                Today
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs text-[#141413]"
          >
            <option value="ALL">All statuses ({posts.length})</option>
            <option value="QUEUED">Scheduled</option>
            <option value="IN_REVIEW">In review</option>
            <option value="DRAFT">Draft</option>
            <option value="PUBLISHED">Published</option>
            <option value="NOT_SENT">Failed</option>
          </select>

          <select
            aria-label="Filter by channel"
            value={channelFilter}
            onChange={(e) => setChannelFilter(e.target.value)}
            className="rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs text-[#141413]"
          >
            <option value="ALL">All channels</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {PROVIDER_CATALOG[c.provider].shortName} · @{c.username}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onBulkSchedule}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#e5e4de] bg-white px-2.5 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f1f0ea]"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Schedule many
          </button>
        </div>
      </div>

      {viewMode === 'month' ? (
        <div className="overflow-hidden rounded-xl border border-[#e5e4de] bg-white">
          <div className="grid grid-cols-7 border-b border-[#e5e4de] bg-[#f8f7f2]">
            {WEEKDAYS.map((day) => (
              <div key={day} className="px-3 py-2 text-xs font-medium text-[#5c5b56]">
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 divide-x divide-y divide-[#e5e4de]">
            {monthDays.map(({ date, key, inMonth }) => {
              const dayPosts = postsByDay.get(key) ?? [];
              const isToday = key === todayKey;
              return (
                <div
                  key={key}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (dragPostId) {
                      void reschedulePostToDate(dragPostId, key);
                      setDragPostId(null);
                    }
                  }}
                  className={`group min-h-32 p-2 transition ${
                    inMonth ? 'bg-white' : 'bg-[#f8f7f2]/70'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium tabular-nums ${
                        isToday
                          ? 'bg-[#0f766e] text-white'
                          : inMonth
                            ? 'text-[#141413]'
                            : 'text-[#5c5b56]'
                      }`}
                    >
                      {date.getDate()}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenComposer(new Date(`${key}T10:00`).toISOString())}
                      aria-label={`Schedule post on ${key}`}
                      className="rounded p-0.5 text-[#5c5b56] opacity-0 transition hover:bg-[#f1f0ea] hover:text-[#141413] group-hover:opacity-100"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-1.5 space-y-1.5">
                    {dayPosts.map((post) => (
                      <button
                        key={post.id}
                        type="button"
                        draggable={post.status !== 'PUBLISHED'}
                        onDragStart={() => setDragPostId(post.id)}
                        onClick={() => openPostDrawer(post)}
                        className="w-full rounded-lg border border-[#e5e4de] bg-[#f8f7f2] p-1.5 text-left transition hover:border-[#0f766e] hover:bg-white"
                      >
                        <PostThumb asset={coverAsset(post.variants, assetMap)} className="mb-1.5 h-16 w-full rounded-md" />
                        <div className="flex items-center justify-between gap-1">
                          <span className="truncate text-[11px] font-semibold text-[#141413]">
                            {post.title || post.global_content.slice(0, 32)}
                          </span>
                          {post.repeat_interval !== 'NONE' && (
                            <Repeat className="h-3 w-3 shrink-0 text-[#0f766e]" />
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1">
                          <StatusBadge status={post.status} />
                          {post.variants.slice(0, 4).map((v) => (
                            <span
                              key={v.id}
                              role="img"
                              aria-label={PROVIDER_CATALOG[v.provider].shortName}
                              title={`${PROVIDER_CATALOG[v.provider].shortName} · @${v.channel_username}`}
                              style={{ color: PROVIDER_CATALOG[v.provider].accentColor }}
                            >
                              <ProviderIcon provider={v.provider} />
                            </span>
                          ))}
                          {post.variants.length > 4 && (
                            <span className="text-[11px] text-[#5c5b56]">+{post.variants.length - 4}</span>
                          )}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredPosts.map((post) => (
            <div
              key={post.id}
              onClick={() => openPostDrawer(post)}
              className="flex cursor-pointer flex-wrap items-center justify-between gap-4 rounded-xl border border-[#e5e4de] bg-white px-4 py-3.5 transition hover:border-[#0f766e]"
            >
              <PostThumb asset={coverAsset(post.variants, assetMap)} className="h-14 w-14 shrink-0 rounded-lg" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={post.status} />
                  <h3 className="truncate text-sm font-semibold text-[#141413]">{post.title}</h3>
                  {post.repeat_interval !== 'NONE' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#eef9f7] px-2 py-0.5 text-[11px] font-medium text-[#0f766e]">
                      <Repeat className="h-3 w-3" />
                      {post.repeat_interval}
                    </span>
                  )}
                </div>
                <p className="mt-1 line-clamp-1 text-xs text-[#4a4a46]">{post.global_content}</p>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {post.variants.map((v) => (
                    <ProviderPill
                      key={v.id}
                      provider={v.provider}
                      label={`${PROVIDER_CATALOG[v.provider].shortName} · @${v.channel_username}`}
                    />
                  ))}
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-[#5c5b56] tabular-nums">
                <Clock className="h-3.5 w-3.5" />
                {post.scheduled_at ? new Date(post.scheduled_at).toLocaleString() : 'Draft'}
              </div>
            </div>
          ))}
          {filteredPosts.length === 0 && (
            <div className="rounded-xl border border-dashed border-[#d4d3cb] bg-white p-10 text-center text-xs text-[#5c5b56]">
              {posts.length ? 'No posts match these filters.' : 'No scheduled posts yet.'}
            </div>
          )}
        </div>
      )}

      {selectedPost && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/35"
          role="dialog"
          aria-modal="true"
          aria-label="Post details"
        >
          <div className="flex h-full w-full max-w-lg flex-col bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#e5e4de] px-5 py-4">
              <div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={selectedPost.status} />
                  <h3 className="text-sm font-semibold text-[#141413]">{selectedPost.title}</h3>
                </div>
                <p className="mt-0.5 text-xs text-[#5c5b56] tabular-nums">
                  {selectedPost.scheduled_at
                    ? new Date(selectedPost.scheduled_at).toLocaleString()
                    : 'Draft'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPost(null)}
                aria-label="Close post details"
                className="rounded-lg p-1.5 text-[#4a4a46] hover:bg-[#f1f0ea]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {selectedPost.status !== 'PUBLISHED' && (
                <div className="rounded-lg border border-[#e5e4de] bg-[#f8f7f2] p-3">
                  <label className="block text-xs font-medium text-[#4a4a46]" htmlFor="drawer-reschedule">
                    Reschedule
                  </label>
                  <div className="mt-1.5 flex gap-2">
                    <input
                      id="drawer-reschedule"
                      type="datetime-local"
                      value={rescheduleValue}
                      onChange={(e) => setRescheduleValue(e.target.value)}
                      className="flex-1 rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs tabular-nums"
                    />
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={saveDrawerSchedule}
                      className="rounded-lg bg-[#141413] px-3 py-1.5 text-xs font-medium text-white"
                    >
                      Save time
                    </button>
                  </div>
                </div>
              )}

              <div>
                <p className="text-xs font-medium text-[#5c5b56]">
                  Deliveries ({selectedPost.variants.length})
                </p>
                <div className="mt-2 space-y-3">
                  {selectedPost.variants.map((v) => (
                    <div key={v.id} className="rounded-lg border border-[#e5e4de] p-3">
                      <div className="flex items-center justify-between gap-2">
                        <ProviderPill
                          provider={v.provider}
                          label={`${PROVIDER_CATALOG[v.provider].shortName} · @${v.channel_username}`}
                        />
                        <StatusBadge status={v.status} />
                      </div>
                      {v.items.some((i) => i.mediaIds.length > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {v.items.flatMap((i) => i.mediaIds).map((id, n) => (
                            <PostThumb key={`${id}-${n}`} asset={assetMap.get(id)} className="h-16 w-16 rounded-md" />
                          ))}
                        </div>
                      )}
                      <p className="mt-2 whitespace-pre-wrap text-xs text-[#141413]">
                        {v.items.map((item) => item.text).join('\n\n')}
                      </p>
                      {v.first_comment && (
                        <p className="mt-2 rounded bg-[#f8f7f2] px-2 py-1 text-[11px] text-[#4a4a46]">
                          <strong>First comment:</strong> {v.first_comment}
                        </p>
                      )}
                      {v.external_url && (
                        <a
                          href={v.external_url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-[#0f766e] hover:underline"
                        >
                          Open post <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                      {v.last_error && (
                        <p className="mt-2 rounded bg-red-50 px-2 py-1 text-[11px] text-red-700">
                          {v.last_error}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e5e4de] px-5 py-3.5">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => runPostAction(selectedPost.id, 'delete')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
              <div className="flex items-center gap-2">
                {canEditPost(selectedPost) && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => {
                      onEditPost(selectedPost);
                      setSelectedPost(null);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4d3cb] px-3 py-1.5 text-xs font-medium text-[#141413] hover:bg-[#f8f7f2]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Edit
                  </button>
                )}
                {selectedPost.status === 'IN_REVIEW' && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => runPostAction(selectedPost.id, 'approve')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] px-3 py-1.5 text-xs font-medium text-white"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve
                  </button>
                )}
                {selectedPost.status !== 'PUBLISHED' && (
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => runPostAction(selectedPost.id, 'publish_now')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#0d5e58]"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Publish now
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
