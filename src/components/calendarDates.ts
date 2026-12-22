/** Calendar days in the viewer's own time zone. UTC dates put posts on the wrong day in summer. */
export function localDayKey(value: Date | string): string {
  const d = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Whole weeks covering the month: usually five rows, but four or six when needed. */
export function monthGrid(year: number, month: number) {
  const lead = new Date(year, month, 1).getDay();
  const days = new Date(year, month + 1, 0).getDate();
  return Array.from({ length: Math.ceil((lead + days) / 7) * 7 }, (_, i) => {
    const date = new Date(year, month, 1 - lead + i);
    return { date, key: localDayKey(date), inMonth: date.getMonth() === month };
  });
}

/** The same time of day on another date, both as the viewer sees them. */
export function moveToDay(from: Date, dayKey: string): Date {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(y!, m! - 1, d!, from.getHours(), from.getMinutes());
}

export const PAST_TIME_MESSAGE = 'That time has already passed. Pick a later time, or use Publish Now.';

export function isPastTime(value: Date | string): boolean {
  // The current minute still counts, because pickers have no seconds.
  return new Date(value).getTime() < Date.now() - 60_000;
}
