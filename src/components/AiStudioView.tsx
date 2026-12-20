'use client';

import { useState } from 'react';
import { ArrowRight, Check, Copy, FileText, Layers } from 'lucide-react';
import { PROVIDER_CATALOG, PROVIDER_IDS, type PostFormat, type ProviderId } from '@/shared/contracts';
import type { ComposerPrefill } from './types';
import { ProviderPill } from './ProviderBadge';

interface AiStudioViewProps {
  onLoadIntoComposer: (prefill: ComposerPrefill) => void;
}

interface GeneratedDraft {
  provider: ProviderId;
  format: PostFormat;
  slides: string[];
  firstComment?: string;
  hashtags: string[];
}

export function AiStudioView({ onLoadIntoComposer }: AiStudioViewProps) {
  const [brief, setBrief] = useState(
    'We just shipped 1-click Instagram Login inside Ownvero Social. Creators connect their Instagram account directly with zero Facebook Page setup, schedule Reels, Carousels, and auto first-comments, and repurpose every campaign across TikTok, YouTube Shorts, X, LinkedIn, and Threads from one calendar.'
  );
  const [tone, setTone] = useState<'direct' | 'editorial' | 'conversational' | 'analytical'>('direct');
  const [cta, setCta] = useState('Try Ownvero Social free at ownvero.com');
  const [targets, setTargets] = useState<ProviderId[]>([
    'instagram-standalone',
    'x',
    'linkedin',
    'threads',
    'tiktok',
  ]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    engine: string;
    hooks: string[];
    drafts: GeneratedDraft[];
  } | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggleTarget(id: ProviderId) {
    setTargets((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function generate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!targets.length) {
      setError('Select at least one target channel.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/v1/ai/repurpose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brief, tone, targetProviders: targets, cta }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not generate drafts.');
      } else {
        setResult(data);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
      {/* Left: Brief Input */}
      <form
        onSubmit={generate}
        className="space-y-4 rounded-xl border border-[#e5e4de] bg-white p-5 lg:col-span-5"
      >
        <div>
          <h2 className="text-base font-semibold text-[#141413]">Content Repurposing Studio</h2>
          <p className="mt-1 text-xs text-[#52524e]">
            Paste one announcement, script, or note. Generate channel-native hooks, X threads,
            LinkedIn posts, Instagram captions, and first comments respecting every limit.
          </p>
        </div>

        <div>
          <label className="block text-xs font-medium text-[#52524e]" htmlFor="brief-input">
            Core brief or transcript
          </label>
          <textarea
            id="brief-input"
            rows={6}
            required
            minLength={10}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-[#d4d3cb] p-3 text-sm text-[#141413]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#52524e]" htmlFor="tone-sel">
              Editorial voice
            </label>
            <select
              id="tone-sel"
              value={tone}
              onChange={(e) => setTone(e.target.value as typeof tone)}
              className="mt-1 w-full rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-2 text-xs"
            >
              <option value="direct">Direct &amp; punchy</option>
              <option value="editorial">Editorial &amp; crisp</option>
              <option value="conversational">Conversational</option>
              <option value="analytical">Analytical &amp; data-led</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#52524e]" htmlFor="cta-in">
              Call to action
            </label>
            <input
              id="cta-in"
              value={cta}
              onChange={(e) => setCta(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-2.5 py-2 text-xs"
            />
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-[#52524e]">Target channels</span>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {PROVIDER_IDS.map((pid) => {
              const active = targets.includes(pid);
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => toggleTarget(pid)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    active
                      ? 'border-[#0f766e] bg-[#f0fdfa] text-[#0f766e]'
                      : 'border-[#e5e4de] bg-white text-[#52524e]'
                  }`}
                >
                  {PROVIDER_CATALOG[pid].shortName}
                </button>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0f766e] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0d5e58]"
        >
          <Layers className="h-4 w-4" />
          {busy ? 'Generating channel drafts...' : 'Generate Multi-Channel Drafts'}
        </button>
      </form>

      {/* Right: Generated Hooks & Drafts */}
      <div className="space-y-4 lg:col-span-7">
        {result ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5e4de] bg-white px-4 py-3">
              <div className="text-xs text-[#52524e]">
                Generated <strong>{result.drafts.length} channel variants</strong> ({result.engine} engine)
              </div>
              <button
                type="button"
                onClick={() =>
                  onLoadIntoComposer({
                    title: brief.slice(0, 64),
                    globalContent: brief,
                    perProviderDrafts: result.drafts.map((d) => ({
                      provider: d.provider,
                      format: d.format,
                      slides: d.slides,
                      firstComment: d.firstComment,
                    })),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#141413] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#2a2a28]"
              >
                Load All Into Composer
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Hook Variations */}
            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[#5c5b56]">
                Opening Hook Options
              </h3>
              <div className="mt-2.5 space-y-2">
                {result.hooks.map((hook, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#f2f1ed] bg-[#f8f8f6] px-3 py-2 text-xs text-[#141413]"
                  >
                    <span>{hook}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(hook);
                        setCopiedIdx(i);
                        setTimeout(() => setCopiedIdx(null), 1500);
                      }}
                      className="shrink-0 text-[#52524e] hover:text-[#141413]"
                      aria-label="Copy hook"
                    >
                      {copiedIdx === i ? (
                        <Check className="h-3.5 w-3.5 text-emerald-700" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            {/* Per-channel cards */}
            <div className="space-y-3">
              {result.drafts.map((draft) => (
                <div
                  key={draft.provider}
                  className="rounded-xl border border-[#e5e4de] bg-white p-4"
                >
                  <div className="flex items-center justify-between">
                    <ProviderPill
                      provider={draft.provider}
                      label={`${PROVIDER_CATALOG[draft.provider].name} · ${draft.format}`}
                    />
                    <span className="text-[11px] text-[#5c5b56] tabular-nums">
                      {draft.slides.length} {draft.slides.length > 1 ? 'slides' : 'post'}
                    </span>
                  </div>
                  <div className="mt-3 space-y-2">
                    {draft.slides.map((s, idx) => (
                      <p
                        key={idx}
                        className="whitespace-pre-wrap rounded-lg bg-[#f8f8f6] p-3 text-xs leading-relaxed text-[#141413]"
                      >
                        {s}
                      </p>
                    ))}
                  </div>
                  {draft.firstComment && (
                    <p className="mt-2 text-[11px] text-[#52524e]">
                      <strong>First comment:</strong> {draft.firstComment}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="flex h-full min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-[#d4d3cb] bg-white p-8 text-center">
            <FileText className="h-8 w-8 text-[#5c5b56]" />
            <p className="mt-3 text-sm font-semibold text-[#141413]">
              Turn one idea into a full week of platform-native posts
            </p>
            <p className="mt-1 max-w-md text-xs text-[#5c5b56]">
              Click <strong>Generate Multi-Channel Drafts</strong> on the left to produce tailored
              hooks, X threads, LinkedIn updates, and Instagram captions you can schedule in one
              click.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
