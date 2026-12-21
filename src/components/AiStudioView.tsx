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
  const [brief, setBrief] = useState('');
  const [tone, setTone] = useState<'direct' | 'editorial' | 'conversational' | 'analytical'>('direct');
  const [cta, setCta] = useState('');
  const [targets, setTargets] = useState<ProviderId[]>([
    'instagram-unified',
    'tiktok',
    'youtube',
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
    if (brief.trim().length < 10) {
      setError('Enter at least a short sentence for your brief.');
      return;
    }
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
      <form
        onSubmit={generate}
        className="space-y-4 rounded-xl border border-[#e5e4de] bg-white p-5 lg:col-span-5"
      >
        <div>
          <label className="block text-xs font-semibold text-[#141413]" htmlFor="brief-input">
            Brief or script
          </label>
          <textarea
            id="brief-input"
            rows={7}
            required
            minLength={10}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            placeholder="Paste a video script, topic, or rough draft to adapt across your channels..."
            className="mt-1.5 w-full rounded-lg border border-[#d4d3cb] p-3 text-sm text-[#141413] placeholder:text-[#5c5b56]"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#4a4a46]" htmlFor="tone-sel">
              Voice
            </label>
            <select
              id="tone-sel"
              value={tone}
              onChange={(e) => setTone(e.target.value as typeof tone)}
              className="mt-1 w-full rounded-lg border border-[#d4d3cb] bg-white px-2.5 py-2 text-xs"
            >
              <option value="direct">Direct</option>
              <option value="editorial">Editorial</option>
              <option value="conversational">Conversational</option>
              <option value="analytical">Analytical</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#4a4a46]" htmlFor="cta-in">
              Call to action
            </label>
            <input
              id="cta-in"
              value={cta}
              onChange={(e) => setCta(e.target.value)}
              placeholder="Optional CTA"
              className="mt-1 w-full rounded-lg border border-[#d4d3cb] px-2.5 py-2 text-xs"
            />
          </div>
        </div>

        <div>
          <span className="block text-xs font-medium text-[#4a4a46]">Channels</span>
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
                      ? 'border-[#0f766e] bg-[#eef9f7] text-[#0f766e]'
                      : 'border-[#e5e4de] bg-white text-[#4a4a46]'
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
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0f766e] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#0d5e58]"
        >
          <Layers className="h-4 w-4" />
          {busy ? 'Generating...' : 'Generate drafts'}
        </button>
      </form>

      <div className="space-y-4 lg:col-span-7">
        {result ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e5e4de] bg-white px-4 py-3">
              <div className="text-xs text-[#4a4a46]">
                <strong>{result.drafts.length} drafts</strong> ready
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
                Open in Composer
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="rounded-xl border border-[#e5e4de] bg-white p-4">
              <h3 className="text-xs font-semibold text-[#141413]">Hooks</h3>
              <div className="mt-2.5 space-y-2">
                {result.hooks.map((hook, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#f1f0ea] bg-[#f8f7f2] px-3 py-2 text-xs text-[#141413]"
                  >
                    <span>{hook}</span>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(hook);
                        setCopiedIdx(i);
                        setTimeout(() => setCopiedIdx(null), 1500);
                      }}
                      className="shrink-0 text-[#4a4a46] hover:text-[#141413]"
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

            <div className="space-y-3">
              {result.drafts.map((draft) => (
                <div
                  key={draft.provider}
                  className="rounded-xl border border-[#e5e4de] bg-white p-4"
                >
                  <div className="flex items-center justify-between">
                    <ProviderPill
                      provider={draft.provider}
                      label={`${PROVIDER_CATALOG[draft.provider].shortName} · ${draft.format}`}
                    />
                    <span className="text-[11px] text-[#5c5b56] tabular-nums">
                      {draft.slides.length} {draft.slides.length > 1 ? 'parts' : 'post'}
                    </span>
                  </div>
                  <div className="mt-3 space-y-2">
                    {draft.slides.map((s, idx) => (
                      <p
                        key={idx}
                        className="whitespace-pre-wrap rounded-lg bg-[#f8f7f2] p-3 text-xs leading-relaxed text-[#141413]"
                      >
                        {s}
                      </p>
                    ))}
                  </div>
                  {draft.firstComment && (
                    <p className="mt-2 text-[11px] text-[#4a4a46]">
                      <strong>First comment:</strong> {draft.firstComment}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </>
        ) : (
          <div className="flex h-full min-h-80 flex-col items-center justify-center rounded-xl border border-dashed border-[#d4d3cb] bg-white p-8 text-center">
            <FileText className="h-6 w-6 text-[#5c5b56]" />
            <p className="mt-3 text-sm font-medium text-[#141413]">Channel drafts appear here</p>
          </div>
        )}
      </div>
    </div>
  );
}
