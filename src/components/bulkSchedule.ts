import { PROVIDER_CATALOG, validateVariantContent, type PostFormat, type ProviderId } from '@/shared/contracts';
import { getPostForm } from '@/shared/post-form';
import { isPastTime } from './calendarDates';
import type { MediaAsset, SocialChannel } from './types';

export const BULK_MAX_ROWS = 200;

export const BULK_TEMPLATE = [
  'date,time,text,media,title',
  '2027-01-15,09:30,"Good morning! Here is what we are working on today.",,',
  '2027-01-16,18:00,"Two photos in one post, separated by a semicolon.",photo-1.jpg;photo-2.jpg,',
  '2027-01-17,12:00,"This is the description of a video.",my-video.mp4,The title used on YouTube',
].join('\r\n');

/** Reads CSV as spreadsheets write it: quoted fields, line breaks inside quotes, and ; or tab separators. */
export function parseCsv(input: string): string[][] {
  const text = input.replace(/^\uFEFF/, '');
  const firstLine = text.slice(0, text.search(/[\r\n]|$/));
  const separator = [',', ';', '\t'].reduce((best, s) =>
    firstLine.split(s).length > firstLine.split(best).length ? s : best
  );
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field);
    if (row.some((f) => f.trim())) rows.push(row);
    row = [];
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') field += text[++i];
      else quoted = false;
    } else if (c === '"' && !field.trim()) {
      field = '';
      quoted = true;
    } else if (c === separator) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else field += c;
  }
  endRow();
  return rows;
}

/**
 * Spreadsheets rewrite dates in the local style when saving, so 2027-01-05 may come back as 5/1/2027.
 * Returns null when it is not a real date and time.
 */
export function parseWhen(date: string, time: string, dayFirst: boolean): Date | null {
  const iso = date.trim().match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const local = date.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})$/);
  const clock = time.trim().match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([ap])?\.?(?:m\.?)?$/i);
  if ((!iso && !local) || !clock) return null;
  let [year, month, day] = iso ? iso.slice(1, 4).map(Number) : [Number(local![3]), Number(local![2]), Number(local![1])];
  if (local && !dayFirst) [month, day] = [day, month];
  if (year! < 100) year = year! + 2000;
  let hour = Number(clock[1]);
  if (clock[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (clock[3].toLowerCase() === 'p' ? 12 : 0);
  }
  const minute = Number(clock[2]);
  const when = new Date(year!, month! - 1, day!, hour, minute);
  const real = when.getMonth() === month! - 1 && when.getDate() === day && hour < 24 && minute < 60;
  return real ? when : null;
}

export interface BulkRow {
  line: number;
  title: string;
  text: string;
  when: Date | null;
  mediaIds: string[];
  problems: string[];
  variants: Array<{ channelId: string; format: PostFormat; items: Array<{ id: string; text: string; mediaIds: string[] }>; settings: { title?: string } }>;
}

/** The first format of a platform that accepts these files, in the platform's own order. */
function chooseFormat(provider: ProviderId, item: { id: string; text: string; mediaIds: string[] }, media: Record<string, MediaAsset>) {
  const formats = PROVIDER_CATALOG[provider].formats;
  // A plain post is the least surprising choice wherever the platform has one that fits.
  const ordered = provider === 'youtube' ? formats : [...formats].sort((a, b) => Number(b === 'POST') - Number(a === 'POST'));
  let first: { format: PostFormat; problem?: string } | undefined;
  for (const format of ordered) {
    const problem = validateVariantContent(provider, format, [item], media).find((i) => i.severity === 'error')?.message;
    if (!problem) return { format };
    first ??= { format, problem };
  }
  return first!;
}

/** Turns a spreadsheet into posts, listing everything that would stop each row from being scheduled. */
export function readBulkRows(
  csv: string,
  options: { channels: SocialChannel[]; assets: MediaAsset[]; dayFirst: boolean }
): { rows: BulkRow[]; error: string | null } {
  const [header, ...lines] = parseCsv(csv);
  if (!header) return { rows: [], error: 'The file is empty.' };
  const names = header.map((h) => h.trim().toLowerCase());
  const missing = ['date', 'time', 'text'].filter((n) => !names.includes(n));
  if (missing.length) {
    return { rows: [], error: `The first row must name the columns. Missing: ${missing.join(', ')}. Download the example to see how it looks.` };
  }
  if (!lines.length) return { rows: [], error: 'There are no posts under the first row.' };
  if (lines.length > BULK_MAX_ROWS) {
    return { rows: [], error: `That is ${lines.length} posts. Please schedule up to ${BULK_MAX_ROWS} at a time.` };
  }

  const byName = new Map<string, MediaAsset[]>();
  // Uploads replace spaces and symbols in names, so compare the same way.
  const key = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  for (const a of options.assets) byName.set(key(a.filename), [...(byName.get(key(a.filename)) ?? []), a]);
  const media = Object.fromEntries(options.assets.map((a) => [a.id, a]));

  const rows = lines.map((cells, i): BulkRow => {
    const cell = (name: string) => cells[names.indexOf(name)]?.trim() ?? '';
    const problems: string[] = [];
    const when = parseWhen(cell('date'), cell('time'), options.dayFirst);
    if (!when) problems.push('The date or time could not be read. Use 2027-01-15 and 09:30.');
    else if (isPastTime(when)) problems.push('This time has already passed.');

    const mediaIds: string[] = [];
    for (const name of cell('media').split(/[;|]/).map((n) => n.trim()).filter(Boolean)) {
      const found = byName.get(key(name)) ?? [];
      if (!found.length) problems.push(`"${name}" is not in your Media library. Upload it there first.`);
      else if (found.length > 1) problems.push(`There are ${found.length} files named "${name}" in your Media library. Give them different names.`);
      else mediaIds.push(found[0]!.id);
    }

    const text = cell('text');
    const title = cell('title');
    const variants = options.channels.map((ch) => {
      const item = { id: 'slide_1', text, mediaIds };
      const { format, problem } = chooseFormat(ch.provider, item, media);
      if (problem) problems.push(`${PROVIDER_CATALOG[ch.provider].shortName}: ${problem}`);
      const form = getPostForm(ch.provider, format);
      return {
        channelId: ch.id,
        format,
        items: [form.captionLabel ? item : { ...item, text: '' }],
        settings: form.title && title ? { title: title.slice(0, 100) } : {},
      };
    });
    return { line: i + 2, title: title.slice(0, 200), text, when, mediaIds, problems: [...new Set(problems)], variants };
  });
  return { rows, error: null };
}
