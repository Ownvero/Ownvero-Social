'use client';

import { useState } from 'react';
import { CheckCircle2, Plus, Trash2, XCircle } from 'lucide-react';
import { PROVIDER_CATALOG } from '@/shared/contracts';
import type { AutoPlugRecord, PostRecord, SocialChannel } from './types';
import { ProviderPill } from './ProviderBadge';

interface PlugsAndApprovalsProps {
  plugs: AutoPlugRecord[];
  posts: PostRecord[];
  channels: SocialChannel[];
  onRefresh: () => void;
}

export function PlugsAndApprovalsView({
  plugs,
  posts,
  channels,
  onRefresh,
}: PlugsAndApprovalsProps) {
  const [name, setName] = useState('');
  const [channelId, setChannelId] = useState('');
  const [triggerType, setTriggerType] = useState<'AFTER_PUBLISH' | 'MIN_LIKES' | 'MIN_COMMENTS'>(
    'AFTER_PUBLISH'
  );
  const [threshold, setThreshold] = useState(25);
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);

  const reviewQueue = posts.filter((p) => p.status === 'IN_REVIEW');

  async function createPlug(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await fetch('/api/v1/plugs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          channelId: channelId || null,
          triggerType,
          triggerThreshold: triggerType === 'AFTER_PUBLISH' ? 0 : threshold,
          content,
        }),
      });
      setName('');
      setContent('');
      onRefresh();
    } finally {
      setBusy(false);
    }
  }

  async function togglePlug(plug: AutoPlugRecord) {
    await fetch('/api/v1/plugs', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: plug.id, enabled: !plug.enabled }),
    });
    onRefresh();
  }

  async function deletePlug(id: string) {
    await fetch(`/api/v1/plugs?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    onRefresh();
  }

  async function decideApproval(postId: string, action: 'approve' | 'request_changes') {
    await fetch(`/api/v1/posts/${postId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        comment: action === 'approve' ? 'Approved' : 'Returned to draft',
      }),
    });
    onRefresh();
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <div className="space-y-4 lg:col-span-7">
        <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#141413]">Auto-plugs &amp; first comments</h2>

          <form onSubmit={createPlug} className="mt-4 space-y-3 rounded-lg bg-[#f8f7f2] p-4">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Rule name"
                className="rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs"
              />
              <select
                value={channelId}
                onChange={(e) => setChannelId(e.target.value)}
                className="rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">All channels</option>
                {channels.map((c) => (
                  <option key={c.id} value={c.id}>
                    {PROVIDER_CATALOG[c.provider].shortName} · @{c.username}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <select
                value={triggerType}
                onChange={(e) => setTriggerType(e.target.value as typeof triggerType)}
                className="rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="AFTER_PUBLISH">After publish</option>
                <option value="MIN_LIKES">When likes reach threshold</option>
                <option value="MIN_COMMENTS">When comments reach threshold</option>
              </select>
              <input
                type="number"
                min={0}
                disabled={triggerType === 'AFTER_PUBLISH'}
                value={triggerType === 'AFTER_PUBLISH' ? 0 : threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                placeholder="Threshold"
                className="rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-1.5 text-xs tabular-nums disabled:bg-[#f1f0ea] disabled:text-[#5c5b56]"
              />
            </div>
            <textarea
              required
              rows={2}
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Follow-up comment, link, or hashtags..."
              className="w-full rounded-lg border border-[#d4d3cb] bg-white p-2.5 text-xs"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0d5e58]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add rule
            </button>
          </form>

          {plugs.length > 0 && (
            <div className="mt-4 space-y-2.5">
              {plugs.map((plug) => (
                <div
                  key={plug.id}
                  className="flex items-start justify-between gap-3 rounded-lg border border-[#e5e4de] p-3.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[#141413]">{plug.name}</span>
                      {plug.channel_provider && (
                        <ProviderPill
                          provider={plug.channel_provider}
                          label={PROVIDER_CATALOG[plug.channel_provider].shortName}
                          size="xs"
                        />
                      )}
                      <span className="rounded bg-[#f1f0ea] px-1.5 py-0.5 text-[11px] text-[#4a4a46]">
                        {plug.trigger_type === 'AFTER_PUBLISH'
                          ? 'After publish'
                          : `${plug.trigger_type} ≥ ${plug.trigger_threshold}`}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-[#4a4a46]">{plug.content}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => togglePlug(plug)}
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium ${
                        plug.enabled
                          ? 'border border-emerald-200 bg-emerald-50 text-emerald-800'
                          : 'bg-[#f1f0ea] text-[#4a4a46]'
                      }`}
                    >
                      {plug.enabled ? 'Active' : 'Paused'}
                    </button>
                    <button
                      type="button"
                      onClick={() => deletePlug(plug.id)}
                      aria-label={`Delete ${plug.name}`}
                      className="rounded p-1 text-[#5c5b56] hover:bg-red-50 hover:text-red-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-4 lg:col-span-5">
        <div className="rounded-xl border border-[#e5e4de] bg-white p-5">
          <h2 className="text-sm font-semibold text-[#141413]">
            Approval queue ({reviewQueue.length})
          </h2>

          <div className="mt-4 space-y-3">
            {reviewQueue.map((post) => (
              <div key={post.id} className="rounded-lg border border-[#e5e4de] p-3.5">
                <p className="text-xs font-semibold text-[#141413]">{post.title}</p>
                <p className="mt-1 text-xs text-[#4a4a46]">{post.global_content}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {post.variants.map((v) => (
                    <ProviderPill
                      key={v.id}
                      provider={v.provider}
                      label={`@${v.channel_username}`}
                      size="xs"
                    />
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => decideApproval(post.id, 'approve')}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] py-1.5 text-xs font-medium text-white hover:bg-[#0d5e58]"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => decideApproval(post.id, 'request_changes')}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#d4d3cb] px-3 py-1.5 text-xs font-medium text-[#4a4a46] hover:bg-[#f8f7f2]"
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Return draft
                  </button>
                </div>
              </div>
            ))}
            {reviewQueue.length === 0 && (
              <div className="rounded-lg border border-dashed border-[#d4d3cb] p-6 text-center text-xs text-[#5c5b56]">
                No posts awaiting approval.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
