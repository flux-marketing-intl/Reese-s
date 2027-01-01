export const DEFAULT_APIFY_ACTOR_ID = 'quilty_panicgrass~my-actor';
export const MAX_POST_IDS_PER_LOOKUP = 25;
export const MY_ACTOR_MAX_TARGETS_PER_RUN = 5;

export interface MyActorTarget {
  cleanName: string;
  location: string;
}

export function isCustomMyActor(actorSlug: string): boolean {
  const lower = actorSlug.trim().toLowerCase();
  return lower === 'quilty_panicgrass~my-actor' || lower === '9bbmi05zfhtwy30pd';
}

export function splitCityAndState(location: string): { city?: string; state?: string } {
  const trimmed = location.trim();
  if (!trimmed) return {};
  const cityState = trimmed.match(/^([^,]+),\s*([A-Za-z]{2})(?:\s+\d{5})?$/);
  if (cityState) {
    const code = cityState[2].toUpperCase();
    if (US_STATE_CODES.has(code)) {
      return { city: cityState[1].trim(), state: code };
    }
  }
  const stateOnly = trimmed.match(/^([A-Za-z]{2})(?:\s+\d{5})?$/);
  if (stateOnly) {
    const code = stateOnly[1].toUpperCase();
    if (US_STATE_CODES.has(code)) {
      return { state: code };
    }
  }
  return {};
}

export function buildMyActorRunInput(targets: MyActorTarget[]): Record<string, unknown> {
  const uniqueTargets: MyActorTarget[] = [];
  const seen = new Set<string>();

  for (const target of targets) {
    const cleanName = target.cleanName.replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    const location = target.location.replace(/\|/g, ', ').replace(/\s+/g, ' ').trim();
    if (!cleanName) continue;
    const dedupeKey = `${cleanName.toLowerCase()}|${location.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    uniqueTargets.push({ cleanName, location });
  }

  const names = uniqueTargets.map((t) =>
    t.location ? `${t.cleanName}|${t.location}` : t.cleanName,
  );

  const singlePlace = uniqueTargets.length === 1 ? splitCityAndState(uniqueTargets[0].location) : {};

  return {
    names,
    ...(singlePlace.city ? { city: singlePlace.city } : {}),
    ...(singlePlace.state ? { state: singlePlace.state } : {}),
    maxResultsPerSearch: 5,
    maxRequestsPerCrawl: Math.max(50, uniqueTargets.length * 10),
  };
}

function splitLegacyQueryToTarget(query: string): MyActorTarget {
  const trimmed = query.trim();
  const cityStateMatch = trimmed.match(/^(.+?),\s*([^,]+,\s*[A-Za-z]{2}(?:\s+\d{5})?)$/);
  if (cityStateMatch) {
    return { cleanName: cityStateMatch[1].trim(), location: cityStateMatch[2].trim() };
  }
  const stateOrZipMatch = trimmed.match(/^(.+?),\s*([A-Za-z]{2}(?:\s+\d{5})?|\d{5})$/);
  if (stateOrZipMatch) {
    return { cleanName: stateOrZipMatch[1].trim(), location: stateOrZipMatch[2].trim() };
  }
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx >= 0) {
    return {
      cleanName: trimmed.slice(0, commaIdx).trim(),
      location: trimmed.slice(commaIdx + 1).trim(),
    };
  }
  return { cleanName: trimmed, location: '' };
}

export function buildActorRunInput(actorSlug: string, query: string): Record<string, unknown> {
  if (isCustomMyActor(actorSlug)) {
    return buildMyActorRunInput([splitLegacyQueryToTarget(query)]);
  }
  if (actorSlug.startsWith('clearpath~')) {
    return {
      names: [query],
      maxItems: 5,
      maxResultsPerSearch: 5,
      wirelessOnly: true,
      onlyWithContacts: true,
      includeEmails: false,
      includeProfileDetails: true,
      fillMissingContacts: true,
    };
  }
  // scrapeunblocker~truepeoplesearch-scraper and compatible actors
  return {
    names: [query],
    maxResultsPerSearch: 3,
    includeDetails: true,
  };
}

export interface RawPostWirelessPhone {
  number: string;
  e164: string;
  type: string;
  carrier: string;
  lastReported: string | null;
  isPrimary: boolean;
  isInactive: boolean;
}

export interface RawPostPhoneCandidate {
  personId: string;
  fullName: string;
  age: number | null;
  livesIn: string;
  currentAddress?: string | null;
  profileUrl: string | null;
  matchConfidence: number | null;
  mostLikely: boolean;
  phones: RawPostWirelessPhone[];
}

export class ApifyPlanError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApifyPlanError';
  }
}

const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD',
  'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ',
  'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC',
  'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
  'DC',
]);

const US_STATE_NAME_TO_CODE: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA',
  colorado: 'CO', connecticut: 'CT', delaware: 'DE', florida: 'FL', georgia: 'GA',
  hawaii: 'HI', idaho: 'ID', illinois: 'IL', indiana: 'IN', iowa: 'IA',
  kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO',
  montana: 'MT', nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ',
  'new mexico': 'NM', 'new york': 'NY', 'north carolina': 'NC', 'north dakota': 'ND',
  ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA', 'rhode island': 'RI',
  'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT',
  vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI',
  wyoming: 'WY', 'district of columbia': 'DC',
};

const RELATIVE_TIME_RE =
  /^\s*(?:\d+\s*(?:sec|secs|second|seconds|min|mins|minute|minutes|hr|hrs|hour|hours|day|days|wk|wks|week|weeks|mo|mos|month|months|yr|yrs|year|years)\s*ago|just now|today|yesterday|\d+[smhdw])\s*$/i;

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

export function normalizeActorSlug(actorId?: string | null): string {
  const trimmed = (actorId ?? '').trim();
  if (!trimmed) return DEFAULT_APIFY_ACTOR_ID;
  return trimmed.replace('/', '~');
}

export interface ParseApifyOptions {
  expectedName?: string;
  expectedLocation?: string;
  includeAllPhoneTypes?: boolean;
  maxCandidates?: number;
}

const NAME_SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'phd', 'md']);

export function isSyntheticUsPhone(phoneOrDigits: string): boolean {
  const digits = phoneOrDigits.replace(/\D/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return /^\d{3}55501\d{2}$/.test(ten);
}

function normalizeNameTokens(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !NAME_SUFFIXES.has(t));
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[n];
}

function nameTokenMatches(expected: string, candToken: string, isLastToken: boolean): boolean {
  if (expected === candToken) return true;
  if (expected.length >= 6 && candToken.length >= 6 && levenshtein(expected, candToken) <= 1) {
    return true;
  }
  if (isLastToken) {
    if (expected.length >= 2 && expected.length <= 3 && candToken.startsWith(expected)) return true;
    if (expected.length >= 3 && (candToken.endsWith(expected) || expected.endsWith(candToken))) {
      return true;
    }
  }
  return false;
}

function extractStateCodeFromText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = normalizeUsPlaceString(raw);
  if (!normalized) return null;
  const m = normalized.match(/\b([A-Z]{2})(?:\s+\d{5})?$/);
  return m ? m[1] : null;
}

function extractCityNameFromText(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const normalized = normalizeUsPlaceString(raw);
  if (!normalized) return null;
  const m = normalized.match(/^([^,]+),\s*[A-Z]{2}(?:\s+\d{5})?$/);
  return m ? m[1].trim().toLowerCase() : null;
}

function extractPersonIdFromUrl(profileUrl: string | null | undefined): string {
  if (!profileUrl) return '';
  const m = profileUrl.match(/\/find\/person\/([^/?#]+)/i);
  return m ? m[1].trim() : '';
}

export function formatUsPhone(raw: unknown): { number: string; e164: string } | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/\D/g, '');
  let ten = '';
  if (/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
    ten = digits;
  } else if (/^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
    ten = digits.slice(1);
  } else {
    return null;
  }
  return {
    number: `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`,
    e164: `+1${ten}`,
  };
}

export function cleanPersonName(rawName: unknown): string | null {
  if (typeof rawName !== 'string') return null;
  const cleaned = rawName
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || !/[a-zA-Z]{2,}/.test(cleaned)) return null;
  return cleaned;
}

function normalizeUsPlaceString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.replace(/[·|]/g, ',').replace(/\s+/g, ' ').trim();
  if (!trimmed || RELATIVE_TIME_RE.test(trimmed)) return null;

  // Match explicit ", ST" or " ST" with optional ZIP
  const stateMatches = Array.from(trimmed.matchAll(/\b([A-Za-z]{2})\b/g));
  for (let i = stateMatches.length - 1; i >= 0; i--) {
    const code = stateMatches[i][1].toUpperCase();
    if (US_STATE_CODES.has(code)) {
      const idx = stateMatches[i].index ?? 0;
      const before = trimmed.slice(0, idx).replace(/[,\s]+$/, '');
      const afterZip = trimmed.slice(idx + 2).match(/\b(\d{5})\b/)?.[1];
      if (before && afterZip) return `${before}, ${code} ${afterZip}`;
      if (before) return `${before}, ${code}`;
      return afterZip ? `${code} ${afterZip}` : code;
    }
  }

  // Match full US state name like "Springfield, Missouri"
  const lower = trimmed.toLowerCase();
  for (const [fullName, code] of Object.entries(US_STATE_NAME_TO_CODE)) {
    const re = new RegExp(`\\b${fullName}\\b`, 'i');
    const m = lower.match(re);
    if (m && m.index !== undefined) {
      const before = trimmed.slice(0, m.index).replace(/[,\s]+$/, '');
      return before ? `${before}, ${code}` : code;
    }
  }

  // Match 5-digit US ZIP code anywhere
  const zipMatch = trimmed.match(/\b(\d{5})\b/);
  if (zipMatch) {
    return zipMatch[1];
  }

  return null;
}

/**
 * Resolves a US location with state or ZIP for TruePeopleSearch lookup.
 * Prefers author's `area` when it already carries a US state/ZIP, otherwise falls
 * back to `accountArea` (skipping relative timestamps like "3 hr ago").
 */
export function extractUsLocation(
  area: string | null | undefined,
  accountArea: string | null | undefined,
): string | null {
  return normalizeUsPlaceString(area) ?? normalizeUsPlaceString(accountArea);
}

export function buildTruePeopleSearchQuery(
  name: string | null | undefined,
  area: string | null | undefined,
  accountArea: string | null | undefined,
): { ok: true; query: string; cleanName: string; location: string } | { ok: false; reason: 'missing_name' | 'missing_us_location' } {
  const cleanName = cleanPersonName(name);
  if (!cleanName) {
    return { ok: false, reason: 'missing_name' };
  }
  const location = extractUsLocation(area, accountArea);
  if (!location) {
    return { ok: false, reason: 'missing_us_location' };
  }
  return {
    ok: true,
    query: `${cleanName}, ${location}`,
    cleanName,
    location,
  };
}

export function parseLastReportedRank(lastReported: string | null | undefined): number {
  if (!lastReported) return 0;
  const trimmed = lastReported.trim();
  if (!trimmed) return 0;
  if (/^(present|current|now)$/i.test(trimmed)) return 9999_99;

  const monthYear = trimmed.match(/\b([A-Za-z]{3,9})\s+(\d{4})\b/);
  if (monthYear) {
    const month = MONTH_MAP[monthYear[1].toLowerCase()] ?? 0;
    const year = Number(monthYear[2]);
    if (Number.isInteger(year) && year > 1900) {
      return year * 100 + month;
    }
  }

  const slashDate = trimmed.match(/\b(\d{1,2})\/(\d{4})\b/);
  if (slashDate) {
    const month = Math.min(12, Math.max(1, Number(slashDate[1])));
    const year = Number(slashDate[2]);
    if (Number.isInteger(year) && year > 1900) {
      return year * 100 + month;
    }
  }

  const yearOnly = trimmed.match(/\b((?:19|20)\d{2})\b/);
  if (yearOnly) {
    return Number(yearOnly[1]) * 100;
  }

  return 0;
}

function isWirelessPhoneType(rawType: unknown): boolean {
  if (rawType === undefined || rawType === null || String(rawType).trim() === '') {
    // True when wirelessOnly=true strips types or actor omits line type
    return true;
  }
  const t = String(rawType).trim().toLowerCase();
  if (/(landline|voip|fixed|toll)/.test(t)) return false;
  return /(wireless|mobile|cell)/.test(t);
}

function normalizePhoneTypeLabel(rawType: unknown, includeAllPhoneTypes: boolean): string {
  const trimmed = typeof rawType === 'string' ? rawType.trim() : '';
  if (!trimmed) return includeAllPhoneTypes ? 'Unknown' : 'Wireless';
  const lower = trimmed.toLowerCase();
  if (/(wireless|mobile|cell)/.test(lower)) return 'Wireless';
  if (/voip/.test(lower)) return 'Voip';
  if (/(landline|fixed)/.test(lower)) return 'Landline';
  return trimmed;
}

function phoneTypeSortRank(rawType: string): number {
  const lower = rawType.trim().toLowerCase();
  if (/(wireless|mobile|cell)/.test(lower)) return 0;
  if (/voip/.test(lower)) return 1;
  if (/(landline|fixed)/.test(lower)) return 2;
  return 3;
}

function pickBetterPhone(a: RawPostWirelessPhone, b: RawPostWirelessPhone): RawPostWirelessPhone {
  if (a.isInactive !== b.isInactive) return a.isInactive ? b : a;
  const typeDiff = phoneTypeSortRank(a.type) - phoneTypeSortRank(b.type);
  if (typeDiff !== 0) return typeDiff < 0 ? a : b;
  if (a.isPrimary !== b.isPrimary) return a.isPrimary ? a : b;
  const rankA = parseLastReportedRank(a.lastReported);
  const rankB = parseLastReportedRank(b.lastReported);
  if (rankA !== rankB) return rankA > rankB ? a : b;
  return a.carrier ? a : b;
}

function comparePhones(a: RawPostWirelessPhone, b: RawPostWirelessPhone): number {
  if (a.isInactive !== b.isInactive) return a.isInactive ? 1 : -1;
  const typeDiff = phoneTypeSortRank(a.type) - phoneTypeSortRank(b.type);
  if (typeDiff !== 0) return typeDiff;
  if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
  const rankDiff = parseLastReportedRank(b.lastReported) - parseLastReportedRank(a.lastReported);
  if (rankDiff !== 0) return rankDiff;
  return a.number.localeCompare(b.number);
}

function parseStringPhoneEntry(
  rawPhone: string,
  primaryPhoneFallback: unknown,
  includeAllPhoneTypes = false,
): { phone: RawPostWirelessPhone; isSynthetic: boolean } | null {
  const lines = rawPhone
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;

  const header = lines[0];
  const headerMatch = header.match(/^(.+?)\s+-\s+([A-Za-z].*?)$/);
  const rawNumberPart = headerMatch ? headerMatch[1].trim() : header;
  const typeStr = headerMatch ? headerMatch[2].trim() : '';

  const formatted = formatUsPhone(rawNumberPart);
  if (!formatted) return null;

  if (isSyntheticUsPhone(formatted.e164)) {
    return {
      phone: {
        number: formatted.number,
        e164: formatted.e164,
        type: normalizePhoneTypeLabel(typeStr, includeAllPhoneTypes),
        carrier: '',
        lastReported: null,
        isPrimary: false,
        isInactive: false,
      },
      isSynthetic: true,
    };
  }

  if (!includeAllPhoneTypes && !isWirelessPhoneType(typeStr)) {
    return null;
  }

  let isPrimary =
    typeof primaryPhoneFallback === 'string' &&
    formatUsPhone(primaryPhoneFallback)?.e164 === formatted.e164;
  let lastReported: string | null = null;
  let isInactive = false;
  const carrierParts: string[] = [];

  for (const detail of lines.slice(1)) {
    if (/\bpossible\s+primary\b|\bprimary\s+phone\b|\bprimary\b/i.test(detail)) {
      isPrimary = true;
      continue;
    }
    if (/^last\s+reported\b/i.test(detail)) {
      const extracted = detail.replace(/^last\s+reported\s*:?\s*/i, '').trim();
      if (extracted) lastReported = extracted;
      continue;
    }
    if (/^(?:inactive|disconnected)$/i.test(detail)) {
      isInactive = true;
      continue;
    }
    carrierParts.push(detail);
  }

  return {
    phone: {
      number: formatted.number,
      e164: formatted.e164,
      type: normalizePhoneTypeLabel(typeStr, includeAllPhoneTypes),
      carrier: carrierParts.join(' · '),
      lastReported,
      isPrimary,
      isInactive,
    },
    isSynthetic: false,
  };
}

export function filterDatasetItemsForTarget(
  items: unknown,
  cleanName: string,
  location: string,
): unknown[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const targetName = cleanName.trim().toLowerCase();
  const targetLoc = location.trim().toLowerCase();

  const matched: unknown[] = [];
  const errorItems: unknown[] = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
    const item = rawItem as Record<string, unknown>;

    const hasRecordIdentity = Boolean(item.fullName || item.name || item.personId || item.url);
    const hasErrorOrPlanNote = Boolean(
      item.freePlanNote ||
        item.error ||
        item.errorMessage ||
        item.error_message ||
        (!hasRecordIdentity && item.message),
    );
    if (!hasRecordIdentity && hasErrorOrPlanNote) {
      errorItems.push(item);
      continue;
    }

    const searchedName =
      typeof item.searchedName === 'string' ? item.searchedName.trim().toLowerCase() : '';
    if (!searchedName) {
      matched.push(item);
      continue;
    }
    if (searchedName !== targetName) continue;

    const searchedLoc =
      typeof item.searchedLocation === 'string' ? item.searchedLocation.trim().toLowerCase() : '';
    if (searchedLoc && targetLoc && searchedLoc !== targetLoc) {
      continue;
    }
    matched.push(item);
  }

  return matched.length > 0 ? matched : errorItems;
}

export type MyActorTargetLogOutcome =
  | { kind: 'ok' }
  | { kind: 'retryable_error'; reason: string }
  | { kind: 'fatal_plan_error'; reason: string }
  | { kind: 'fatal_error'; reason: string };

export function classifyMyActorLogForTarget(
  logText: string,
  cleanName: string,
): MyActorTargetLogOutcome {
  if (!logText.trim()) return { kind: 'ok' };

  const planMatch = logText.match(
    /(?:free\s+usage[^\r\n]{0,80}used\s+up|add\s+a\s+paid\s+plan|paid\s+plan\s+to\s+continue|trial[^\r\n]{0,60}(?:expired|ended|limit|used\s+up)|subscription\s+required|upgrade\s+(?:your\s+)?plan|spending\s+limit|usage\s+limit|monthly\s+limit|insufficient\s+balance|free\s*plan\s*limit|quota\s+exceeded|Apify\s+Proxy\s+is\s+not\s+available|Failed\s+to\s+generate\s+proxy\s+URL)[^\r\n]{0,160}/i,
  );
  if (planMatch) {
    return { kind: 'fatal_plan_error', reason: `Apify actor reported: ${planMatch[0].trim()}` };
  }

  const escapedName = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const failedTargetRe = new RegExp(`Failed to retrieve "${escapedName}" after [^\\r\\n]+`, 'i');
  const targetMatch = logText.match(failedTargetRe);
  if (targetMatch) {
    return {
      kind: 'retryable_error',
      reason: `Apify actor ${targetMatch[0].trim()} (blocked or network failure); please retry.`,
    };
  }

  const noRecordsRe = new RegExp(`No records found on TruePeopleSearch for "${escapedName}"`, 'i');
  if (noRecordsRe.test(logText)) {
    return { kind: 'ok' };
  }

  const uncaughtMatch = logText.match(
    /(?:^|\n)[^\n]*(?:Provide at least one name|\bERROR\b[^\n]*)/i,
  );
  if (uncaughtMatch) {
    return { kind: 'fatal_error', reason: `Apify actor reported: ${uncaughtMatch[0].trim().slice(0, 220)}` };
  }

  return { kind: 'ok' };
}

export function parseApifyPersonResults(
  items: unknown,
  opts?: ParseApifyOptions,
): RawPostPhoneCandidate[] {
  if (!Array.isArray(items) || items.length === 0) return [];

  let sawFreePlanNote = false;
  let sawSyntheticPhone = false;
  let sawWrongSearchInput = false;
  let datasetErrorNote = '';
  let totalPhonesAcrossItems = 0;
  const rejectedMismatchNames: string[] = [];

  const includeAllPhoneTypes = opts?.includeAllPhoneTypes === true;
  const maxCandidates = Math.max(1, opts?.maxCandidates ?? 5);

  const expectedTokens = normalizeNameTokens(opts?.expectedName);
  const expectedState = extractStateCodeFromText(opts?.expectedLocation);
  const expectedCity = extractCityNameFromText(opts?.expectedLocation);

  const candidatesWithRank: Array<{ candidate: RawPostPhoneCandidate; matchScore: number }> = [];

  for (const rawItem of items) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
    const item = rawItem as Record<string, unknown>;

    if (typeof item.freePlanNote === 'string' && item.freePlanNote.trim()) {
      sawFreePlanNote = true;
    }
    const rawErrNote =
      (typeof item.error === 'string' && item.error.trim()) ||
      (typeof item.errorMessage === 'string' && item.errorMessage.trim()) ||
      (typeof item.error_message === 'string' && item.error_message.trim()) ||
      (!item.fullName && !item.name && !item.personId && typeof item.message === 'string' && item.message.trim()) ||
      '';
    if (rawErrNote && !datasetErrorNote) {
      datasetErrorNote = rawErrNote;
    }

    const queryInput =
      (typeof item.searchInput === 'string' && item.searchInput.trim()) ||
      (typeof item.searchedName === 'string' && item.searchedName.trim()) ||
      '';
    if (expectedTokens.length > 0 && queryInput) {
      const inputTokens = normalizeNameTokens(queryInput);
      const overlapsQuery = expectedTokens.some((qt, idx) =>
        inputTokens.some((it) => nameTokenMatches(qt, it, idx === expectedTokens.length - 1)),
      );
      if (!overlapsQuery) {
        sawWrongSearchInput = true;
        continue;
      }
    }

    const phoneMap = new Map<string, RawPostWirelessPhone>();
    const rawPhoneDetails = Array.isArray(item.phoneDetails) ? item.phoneDetails : [];
    const rawPhonesArray = Array.isArray(item.phones) ? item.phones : [];
    const objectPhoneDetails = [
      ...rawPhoneDetails.filter(
        (v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v),
      ),
      ...rawPhonesArray.filter(
        (v): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v),
      ),
    ];

    for (const det of objectPhoneDetails) {
      const typeStr = typeof det.type === 'string'
        ? det.type.trim()
        : typeof det.phoneType === 'string'
          ? det.phoneType.trim()
          : '';

      const formatted = formatUsPhone(det.number ?? det.e164);
      if (!formatted) continue;
      if (isSyntheticUsPhone(formatted.e164)) {
        sawSyntheticPhone = true;
        continue;
      }

      if (!includeAllPhoneTypes && !isWirelessPhoneType(typeStr)) continue;

      totalPhonesAcrossItems++;
      const lastReportedRaw =
        typeof det.lastReported === 'string' && det.lastReported.trim()
          ? det.lastReported.trim()
          : null;
      const entry: RawPostWirelessPhone = {
        number: formatted.number,
        e164: formatted.e164,
        type: normalizePhoneTypeLabel(typeStr, includeAllPhoneTypes),
        carrier: typeof det.carrier === 'string' ? det.carrier.trim() : '',
        lastReported: lastReportedRaw,
        isPrimary: det.isPrimary === true || det.primary === true,
        isInactive: det.isInactive === true,
      };

      const prev = phoneMap.get(formatted.e164);
      phoneMap.set(formatted.e164, prev ? pickBetterPhone(prev, entry) : entry);
    }

    if (objectPhoneDetails.length === 0 && rawPhonesArray.length > 0) {
      for (const rawPhone of rawPhonesArray) {
        if (typeof rawPhone !== 'string') continue;
        const parsed = parseStringPhoneEntry(rawPhone, item.primaryPhone, includeAllPhoneTypes);
        if (!parsed) continue;
        if (parsed.isSynthetic) {
          sawSyntheticPhone = true;
          continue;
        }
        totalPhonesAcrossItems++;
        const prev = phoneMap.get(parsed.phone.e164);
        phoneMap.set(
          parsed.phone.e164,
          prev ? pickBetterPhone(prev, parsed.phone) : parsed.phone,
        );
      }
    }

    const fullName =
      (typeof item.fullName === 'string' && item.fullName.trim()) ||
      (typeof item.name === 'string' && item.name.trim()) ||
      'Unknown';

    const aliasStrings = Array.isArray(item.aliases)
      ? item.aliases.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
    const candTokens = Array.from(
      new Set([
        ...normalizeNameTokens(fullName),
        ...aliasStrings.flatMap((a) => normalizeNameTokens(a)),
      ]),
    );

    let matchScore = 0;
    if (expectedTokens.length > 0 && fullName !== 'Unknown') {
      const firstExp = expectedTokens[0];
      const lastExp = expectedTokens.length >= 2 ? expectedTokens[expectedTokens.length - 1] : null;
      const firstMatched = candTokens.some((ct) => nameTokenMatches(firstExp, ct, false));
      const lastMatched = lastExp
        ? candTokens.some((ct) => nameTokenMatches(lastExp, ct, true))
        : false;

      if (lastExp) {
        if (!firstMatched && !lastMatched) {
          rejectedMismatchNames.push(fullName);
          continue;
        }
        matchScore += firstMatched && lastMatched ? 40 : lastMatched ? 25 : 10;
      } else {
        if (!firstMatched) {
          rejectedMismatchNames.push(fullName);
          continue;
        }
        matchScore += 25;
      }
    }

    const phones = Array.from(phoneMap.values()).sort(comparePhones);
    if (phones.length === 0) continue;

    const currentAddr =
      item.currentAddress && typeof item.currentAddress === 'object' && !Array.isArray(item.currentAddress)
        ? (item.currentAddress as Record<string, unknown>)
        : null;

    const cityStateFromItem = [item.city, item.state]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(', ');

    const stringCurrentAddress =
      typeof item.currentAddress === 'string' && item.currentAddress.trim()
        ? item.currentAddress.trim()
        : '';

    const formattedObjAddress = currentAddr
      ? [
          currentAddr.streetAddress ?? currentAddr.addressLine1 ?? currentAddr.street,
          currentAddr.addressLocality ?? currentAddr.city,
          [
            currentAddr.addressRegion ?? currentAddr.state,
            currentAddr.postalCode ?? currentAddr.zip,
          ]
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .join(' '),
        ]
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .join(', ')
      : '';

    const currentAddressRaw = stringCurrentAddress || formattedObjAddress || null;

    const livesInRaw =
      (typeof item.livesIn === 'string' && item.livesIn.trim()) ||
      (currentAddr
        ? [currentAddr.addressLocality ?? currentAddr.city, currentAddr.addressRegion ?? currentAddr.state]
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .join(', ')
        : '') ||
      cityStateFromItem ||
      (typeof item.location === 'string' && item.location.trim()) ||
      (stringCurrentAddress ? normalizeUsPlaceString(stringCurrentAddress) ?? stringCurrentAddress : '') ||
      '';

    if (expectedState) {
      const candState = extractStateCodeFromText(livesInRaw);
      const candCity = extractCityNameFromText(livesInRaw);
      if (candState === expectedState) {
        matchScore += 20;
        if (expectedCity && candCity === expectedCity) {
          matchScore += 15;
        }
      } else if (Array.isArray(item.previousAddresses)) {
        const hadPastState = item.previousAddresses.some((addr) => {
          if (!addr || typeof addr !== 'object' || Array.isArray(addr)) return false;
          const rec = addr as Record<string, unknown>;
          const st = typeof rec.state === 'string' ? rec.state : typeof rec.addressRegion === 'string' ? rec.addressRegion : '';
          return st.trim().toUpperCase() === expectedState;
        });
        if (hadPastState) matchScore += 8;
      }
    }

    const profileUrlRaw =
      (typeof item.profileUrl === 'string' && item.profileUrl.trim()) ||
      (typeof item.url === 'string' && item.url.trim()) ||
      null;

    const personId =
      (typeof item.personId === 'string' && item.personId.trim()) ||
      extractPersonIdFromUrl(profileUrlRaw);

    candidatesWithRank.push({
      matchScore,
      candidate: {
        personId,
        fullName,
        age: typeof item.age === 'number' && Number.isFinite(item.age) ? item.age : null,
        livesIn: livesInRaw,
        currentAddress: currentAddressRaw,
        profileUrl: profileUrlRaw,
        matchConfidence:
          typeof item.matchConfidence === 'number' && Number.isFinite(item.matchConfidence)
            ? item.matchConfidence
            : null,
        mostLikely: item.mostLikely === true,
        phones,
      },
    });
  }

  if (sawFreePlanNote && totalPhonesAcrossItems === 0) {
    throw new ApifyPlanError(
      'This Apify actor requires a paid Apify plan to return phone numbers. Switch APIFY_ACTOR_ID to quilty_panicgrass~my-actor (default) or upgrade your Apify plan.',
    );
  }

  if (datasetErrorNote && totalPhonesAcrossItems === 0) {
    if (/usage|limit|credit|plan|billing|quota|paid|upgrade|balance/i.test(datasetErrorNote)) {
      throw new ApifyPlanError(`Apify returned a plan/limit error: ${datasetErrorNote.slice(0, 220)}`);
    }
    throw new Error(`Apify actor error: ${datasetErrorNote.slice(0, 220)}`);
  }

  if (candidatesWithRank.length === 0) {
    if (sawSyntheticPhone) {
      throw new Error(
        'Apify returned placeholder 555-01xx demo results instead of real records; please retry.',
      );
    }
    if (sawWrongSearchInput || rejectedMismatchNames.length > 0) {
      const sample = rejectedMismatchNames.slice(0, 2).join(', ') || 'wrong person';
      throw new Error(
        `Apify returned unrelated profile(s) (${sample}) instead of ${opts?.expectedName ?? 'this lead'}; please retry.`,
      );
    }
  }

  return candidatesWithRank
    .sort((a, b) => {
      if (a.candidate.mostLikely !== b.candidate.mostLikely) return a.candidate.mostLikely ? -1 : 1;
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      const confDiff = (b.candidate.matchConfidence ?? -1) - (a.candidate.matchConfidence ?? -1);
      if (confDiff !== 0) return confDiff;
      const bestA = a.candidate.phones[0] ? parseLastReportedRank(a.candidate.phones[0].lastReported) : 0;
      const bestB = b.candidate.phones[0] ? parseLastReportedRank(b.candidate.phones[0].lastReported) : 0;
      return bestB - bestA;
    })
    .slice(0, maxCandidates)
    .map((entry) => entry.candidate);
}
