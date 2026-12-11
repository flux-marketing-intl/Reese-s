// Project-wide PKT (Asia/Karachi) timezone helpers for Browser Profiles & Coverage Map.
// Days roll over at 00:00:00 PKT (UTC+05:00).

export const PKT_TZ = 'Asia/Karachi';

export function pktParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: PKT_TZ,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour === '24' ? '0' : map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
  };
}

/** Returns YYYY-MM-DD in PKT (Asia/Karachi). */
export function pktDayKey(input: Date | string | null | undefined): string {
  if (!input) return '';
  const date = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: PKT_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/** Today's YYYY-MM-DD in PKT. */
export function pktTodayKey(): string {
  return pktDayKey(new Date());
}

/** Next midnight in PKT (UTC Date of next 00:00:00+05:00). */
export function pktNextMidnight(now: Date = new Date()): Date {
  const p = pktParts(now);
  return new Date(Date.UTC(p.year, p.month - 1, p.day + 1, -5, 0, 0));
}

export type PerformancePreset = 'today' | 'week' | 'month' | 'custom';

export function profilePerformanceRange(
  preset: PerformancePreset,
  customFrom: string,
  customTo: string,
  today: string,
): { from: string; to: string } | null {
  const dayMs = 24 * 60 * 60 * 1000;
  if (preset === 'custom') {
    if (!customFrom || !customTo) return null;
    const from = new Date(`${customFrom}T00:00:00+05:00`);
    const to = new Date(new Date(`${customTo}T00:00:00+05:00`).getTime() + dayMs);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) return null;
    return { from: from.toISOString(), to: to.toISOString() };
  }

  const todayStart = new Date(`${today}T00:00:00+05:00`);
  const days = preset === 'today' ? 1 : preset === 'week' ? 7 : 30;
  return {
    from: new Date(todayStart.getTime() - (days - 1) * dayMs).toISOString(),
    to: new Date(todayStart.getTime() + dayMs).toISOString(),
  };
}
