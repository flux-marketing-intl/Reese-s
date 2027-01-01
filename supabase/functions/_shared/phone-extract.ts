export interface ExtractedUsPhone {
  number: string;
  e164: string;
}

export interface CountedUsPhone extends ExtractedUsPhone {
  count: number;
}

const URL_RE = /https?:\/\/\S+/gi;
const PHONE_SEP = '(?:[ \\t]*[-.\\u2013\\u2014][ \\t]*|[ \\t]+)?';
const US_PHONE_IN_TEXT_RE = new RegExp(
  `(?:^|[^\\dA-Za-z])(?:\\+?1${PHONE_SEP})?(?:\\(([2-9]\\d{2})\\)|([2-9]\\d{2}))${PHONE_SEP}([2-9]\\d{2})${PHONE_SEP}(\\d{4})(?=$|[^\\dA-Za-z])`,
  'g',
);

export function extractUsPhonesWithCountsFromText(text: string | null | undefined): CountedUsPhone[] {
  if (!text) return [];
  const scrubbed = text.replace(URL_RE, ' ');
  const byE164 = new Map<string, CountedUsPhone>();

  for (const match of scrubbed.matchAll(US_PHONE_IN_TEXT_RE)) {
    const area = match[1] ?? match[2] ?? '';
    const exchange = match[3] ?? '';
    const subscriber = match[4] ?? '';
    if (!area || !exchange || !subscriber) continue;
    const e164 = `+1${area}${exchange}${subscriber}`;
    const existing = byE164.get(e164);
    if (existing) {
      existing.count += 1;
    } else {
      byE164.set(e164, {
        number: `(${area}) ${exchange}-${subscriber}`,
        e164,
        count: 1,
      });
    }
  }

  return Array.from(byE164.values()).sort((a, b) => b.count - a.count);
}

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

const NAME_SUFFIX_RE = /^(?:jr|sr|ii|iii|iv|v|phd|md|dds|esq)$/i;

/**
 * Returns true when the customer/post name is missing a complete last name
 * (e.g. single word "Adam" or initial-only last name "Adam D." / "Virginia B.").
 */
export function isIncompletePersonName(rawName: string | null | undefined): boolean {
  if (!rawName) return true;
  const cleaned = rawName
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return true;

  const tokens = cleaned.split(' ').filter(Boolean);
  while (tokens.length > 1) {
    const tailLetters = tokens[tokens.length - 1].replace(/[^A-Za-z]/g, '');
    if (NAME_SUFFIX_RE.test(tailLetters)) {
      tokens.pop();
    } else {
      break;
    }
  }

  if (tokens.length < 2) return true;
  const lastLetters = tokens[tokens.length - 1].replace(/[^A-Za-z]/g, '');
  return lastLetters.length <= 1;
}
