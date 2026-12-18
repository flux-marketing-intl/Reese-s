export interface ExtractedUsPhone {
  number: string;
  e164: string;
}

const URL_RE = /https?:\/\/\S+/gi;
const US_PHONE_IN_TEXT_RE =
  /(?:^|[^\dA-Za-z])(?:\+?1[-.\s]?)?(?:\(([2-9]\d{2})\)|([2-9]\d{2}))[-.\s]?([2-9]\d{2})[-.\s]?(\d{4})(?=$|[^\dA-Za-z])/g;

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
