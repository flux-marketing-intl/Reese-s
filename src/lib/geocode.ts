export const US_STATE_NAMES: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia',
  HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
  KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland',
  MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri',
  MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey',
  NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin',
  WY: 'Wyoming', DC: 'District of Columbia',
};

/**
 * Extracts a 2-letter US state code from a location label such as "Springfield, MO"
 * or "Austin, Texas". Checks 2-letter state abbreviations right-to-left first so cities
 * like "Kansas City, MO" or "Virginia Beach, VA" resolve to the state code rather than
 * the city name.
 */
export function extractUsStateCode(area: string | null | undefined): string | null {
  const raw = (area ?? '').trim();
  if (!raw) return null;

  const twoLetterMatches = Array.from(raw.matchAll(/\b([A-Za-z]{2})\b/g));
  for (let i = twoLetterMatches.length - 1; i >= 0; i--) {
    const code = twoLetterMatches[i][1].toUpperCase();
    if (Object.prototype.hasOwnProperty.call(US_STATE_NAMES, code)) {
      return code;
    }
  }

  const lower = raw.toLowerCase();
  for (const [code, fullName] of Object.entries(US_STATE_NAMES)) {
    const re = new RegExp(`\\b${fullName}\\b`, 'i');
    if (re.test(lower)) {
      return code;
    }
  }

  return null;
}

export function formatUsStateLabel(code: string): string {
  const full = US_STATE_NAMES[code];
  return full ? `${code} — ${full}` : code;
}

interface OpenMeteoResult {
  name?: string;
  admin1?: string;
  latitude?: number;
  longitude?: number;
}

/**
 * Resolves approximate coordinates for a US "City, ST" label via Open-Meteo geocoding.
 * Returns null cleanly if not found or offline.
 */
export async function geocodeUsArea(
  area: string | null | undefined,
): Promise<{ latitude: number; longitude: number } | null> {
  const raw = (area ?? '').trim();
  if (!raw) return null;

  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  const city = parts[0] ?? raw;
  const stateToken = (parts[1] ?? '').match(/\b([A-Za-z]{2})\b/)?.[1]?.toUpperCase() ?? '';
  const expectedAdmin1 = stateToken ? US_STATE_NAMES[stateToken] : undefined;

  if (!city || city.length < 2) return null;

  try {
    const url =
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}` +
      '&countryCode=US&count=10&format=json';
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = (await res.json()) as { results?: OpenMeteoResult[] };
    const results = Array.isArray(json.results) ? json.results : [];
    if (results.length === 0) return null;

    const match =
      (expectedAdmin1
        ? results.find(
            (r) =>
              typeof r.admin1 === 'string' &&
              r.admin1.toLowerCase() === expectedAdmin1.toLowerCase(),
          )
        : undefined) ?? results[0];

    if (
      typeof match?.latitude === 'number' &&
      typeof match?.longitude === 'number' &&
      Number.isFinite(match.latitude) &&
      Number.isFinite(match.longitude)
    ) {
      return { latitude: match.latitude, longitude: match.longitude };
    }
    return null;
  } catch {
    return null;
  }
}
