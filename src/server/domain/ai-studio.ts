import type { ProviderId } from '@/shared/contracts';
import { PROVIDER_CATALOG } from '@/shared/contracts';

export interface RepurposeRequest {
  brief: string;
  tone: 'direct' | 'editorial' | 'conversational' | 'analytical';
  targetProviders: ProviderId[];
  cta?: string;
}

export interface RepurposedDraft {
  provider: ProviderId;
  format: 'POST' | 'THREAD' | 'REEL' | 'SHORT' | 'CAROUSEL';
  slides: string[];
  firstComment?: string;
  hashtags: string[];
}

export interface AiStudioResult {
  engine: 'builtin' | 'openai';
  hooks: string[];
  drafts: RepurposedDraft[];
}

function extractKeywords(text: string): string[] {
  const stop = new Set([
    'about', 'after', 'again', 'being', 'could', 'every', 'first', 'found', 'great', 'their',
    'there', 'these', 'thing', 'think', 'those', 'through', 'today', 'under', 'using', 'where',
    'which', 'while', 'would', 'should', 'because', 'people', 'really', 'build', 'making',
  ]);
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stop.has(w));
  const counts = new Map<string, number>();
  for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([w]) => `#${w}`);
}

export function splitIntoThread(text: string, maxChars: number): string[] {
  const sentences = text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean);

  if (!sentences.length) return [text.slice(0, maxChars)];

  const chunks: string[] = [];
  let current = '';
  const safeLimit = Math.max(80, maxChars - 10);

  for (const sentence of sentences) {
    if ((current + ' ' + sentence).trim().length <= safeLimit) {
      current = (current + ' ' + sentence).trim();
    } else {
      if (current) chunks.push(current);
      current = sentence.length > safeLimit ? sentence.slice(0, safeLimit - 1) + '…' : sentence;
    }
  }
  if (current) chunks.push(current);

  if (chunks.length <= 1) return chunks;
  return chunks.map((chunk, idx) => `${idx + 1}/${chunks.length} ${chunk}`);
}

export function buildDeterministicStudioResult(req: RepurposeRequest): AiStudioResult {
  const cleanBrief = req.brief.trim();
  const firstSentence = cleanBrief.split(/(?<=[.!?])\s+/)[0] || cleanBrief.slice(0, 120);
  const hashtags = extractKeywords(cleanBrief);
  const ctaLine = req.cta?.trim() || 'Save this post and share your take in the comments.';

  const hooks = [
    `Most teams overcomplicate this: ${firstSentence}`,
    `We rebuilt our workflow around one rule — ${firstSentence}`,
    `Stop doing this manually. Here is the exact system: ${firstSentence}`,
    `3 lessons from shipping this in production: ${firstSentence}`,
  ];

  const toneLead: Record<RepurposeRequest['tone'], string> = {
    direct: 'Here is what actually works:',
    editorial: 'A closer look at the craft behind this:',
    conversational: 'Quick breakdown from what we just tested:',
    analytical: 'Measured breakdown and key takeaways:',
  };

  const drafts: RepurposedDraft[] = req.targetProviders.map((provider) => {
    const cap = PROVIDER_CATALOG[provider];
    if (provider === 'x' || provider === 'bluesky') {
      const full = `${toneLead[req.tone]} ${cleanBrief} ${ctaLine}`;
      const slides = splitIntoThread(full, cap.maxChars);
      return {
        provider,
        format: slides.length > 1 ? 'THREAD' : 'POST',
        slides,
        firstComment: req.cta?.trim() || undefined,
        hashtags: hashtags.slice(0, 2),
      };
    }

    if (provider === 'threads') {
      const slides = splitIntoThread(`${toneLead[req.tone]} ${cleanBrief}`, cap.maxChars);
      return {
        provider,
        format: slides.length > 1 ? 'THREAD' : 'POST',
        slides,
        hashtags: hashtags.slice(0, 2),
      };
    }

    if (provider === 'linkedin') {
      const body = [
        hooks[1],
        '',
        toneLead[req.tone],
        cleanBrief,
        '',
        `Takeaway: ${ctaLine}`,
        '',
        hashtags.slice(0, 4).join(' '),
      ]
        .join('\n')
        .slice(0, cap.maxChars);
      return {
        provider,
        format: 'POST',
        slides: [body],
        firstComment: req.cta?.trim() ? `Link & resources: ${req.cta.trim()}` : undefined,
        hashtags: hashtags.slice(0, 4),
      };
    }

    if (provider === 'youtube') {
      const body = [
        `${firstSentence.slice(0, 90)}`,
        '',
        cleanBrief,
        '',
        ctaLine,
        '',
        hashtags.join(' '),
      ]
        .join('\n')
        .slice(0, cap.maxChars);
      return {
        provider,
        format: 'SHORT',
        slides: [body],
        hashtags,
      };
    }

    if (provider === 'tiktok') {
      const body = [
        `Hook: ${firstSentence}`,
        '',
        cleanBrief,
        '',
        `${ctaLine} ${hashtags.slice(0, 4).join(' ')}`,
      ]
        .join('\n')
        .slice(0, cap.maxChars);
      return {
        provider,
        format: 'REEL',
        slides: [body],
        hashtags: hashtags.slice(0, 4),
      };
    }

    // Instagram Standalone / Instagram Unified / Facebook
    const body = [
      hooks[0],
      '',
      cleanBrief,
      '',
      ctaLine,
    ]
      .join('\n')
      .slice(0, cap.maxChars);
    return {
      provider,
      format: provider === 'facebook' ? 'POST' : 'REEL',
      slides: [body],
      firstComment: hashtags.length ? hashtags.join(' ') : undefined,
      hashtags,
    };
  });

  return { engine: 'builtin', hooks, drafts };
}

export async function generateStudioContent(req: RepurposeRequest): Promise<AiStudioResult> {
  const openaiKey = process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) {
    return buildDeterministicStudioResult(req);
  }

  try {
    const model = process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${openaiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are a crisp editorial social media strategist. Return JSON with keys "hooks" (string[4]) and "drafts" (array of { provider, format, slides: string[], firstComment?: string, hashtags: string[] }). Respect each platform character limit strictly. Avoid cliches and fluff.',
          },
          {
            role: 'user',
            content: JSON.stringify(req),
          },
        ],
      }),
    });
    if (!response.ok) {
      return buildDeterministicStudioResult(req);
    }
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = data.choices?.[0]?.message?.content;
    if (!raw) return buildDeterministicStudioResult(req);
    const parsed = JSON.parse(raw) as { hooks?: string[]; drafts?: RepurposedDraft[] };
    if (!Array.isArray(parsed.drafts) || parsed.drafts.length === 0) {
      return buildDeterministicStudioResult(req);
    }
    return {
      engine: 'openai',
      hooks: Array.isArray(parsed.hooks) ? parsed.hooks.slice(0, 4) : [],
      drafts: parsed.drafts,
    };
  } catch {
    return buildDeterministicStudioResult(req);
  }
}
