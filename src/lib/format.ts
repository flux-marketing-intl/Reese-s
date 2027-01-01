const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';

  const day = String(d.getDate()).padStart(2, '0');
  const month = MONTHS[d.getMonth()];
  const year = d.getFullYear();
  const rawHours = d.getHours();
  const period = rawHours >= 12 ? 'PM' : 'AM';
  const hours = rawHours % 12 || 12;
  const mins = String(d.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hours}:${mins} ${period}`;
}

export function formatRelativeTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';

  const diffSec = Math.floor((Date.now() - d.getTime()) / 1000);
  if (diffSec < 45) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} ${diffMin === 1 ? 'min' : 'mins'} ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} ${diffHr === 1 ? 'hour' : 'hours'} ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} ${diffDay === 1 ? 'day' : 'days'} ago`;
  return formatDateTime(value);
}

export function formatShortUrl(url: string): string {
  if (!url) return '—';
  try {
    const parsed = new URL(url);
    const path = parsed.pathname.length > 24 ? `${parsed.pathname.slice(0, 24)}…` : parsed.pathname;
    return `${parsed.hostname.replace(/^www\./, '')}${path}`;
  } catch {
    return url.length > 36 ? `${url.slice(0, 36)}…` : url;
  }
}

export function getViewerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function normalizePhone(value: string): string {
  return value.replace(/[^\d+]/g, '');
}

export function formatUsPhoneInput(value: string): string {
  let digits = value.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.length > 10 && digits.startsWith('1')) {
    digits = digits.slice(1, 11);
  } else {
    digits = digits.slice(0, 10);
  }
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 3)}) ${digits.slice(3)}`;
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

export interface ExtractedUsPhone {
  number: string;
  e164: string;
}

const URL_RE = /https?:\/\/\S+/gi;
const PHONE_SEP = '(?:[ \\t]*[-.\\u2013\\u2014][ \\t]*|[ \\t]+)?';
const US_PHONE_IN_TEXT_RE = new RegExp(
  `(?:^|[^\\dA-Za-z])(?:\\+?1${PHONE_SEP})?(?:\\(([2-9]\\d{2})\\)|([2-9]\\d{2}))${PHONE_SEP}([2-9]\\d{2})${PHONE_SEP}(\\d{4})(?=$|[^\\dA-Za-z])`,
  'g',
);

export function extractUsPhonesFromText(text: string | null | undefined): ExtractedUsPhone[] {
  if (!text) return [];
  const scrubbed = text.replace(URL_RE, ' ');
  const seen = new Set<string>();
  const out: ExtractedUsPhone[] = [];

  for (const match of scrubbed.matchAll(US_PHONE_IN_TEXT_RE)) {
    const area = match[1] ?? match[2] ?? '';
    const exchange = match[3] ?? '';
    const subscriber = match[4] ?? '';
    if (!area || !exchange || !subscriber) continue;
    const e164 = `+1${area}${exchange}${subscriber}`;
    if (seen.has(e164)) continue;
    seen.add(e164);
    out.push({
      number: `(${area}) ${exchange}-${subscriber}`,
      e164,
    });
  }

  return out;
}
