import {
  ApifyPlanError,
  DEFAULT_APIFY_ACTOR_ID,
  buildTruePeopleSearchQuery,
  cleanPersonName,
  extractUsLocation,
  formatUsPhone,
  normalizeActorSlug,
  parseApifyPersonResults,
  parseLastReportedRank,
} from './helpers.ts';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual !== expected) {
    throw new Error(`${msg}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

Deno.test('normalizeActorSlug formats actor slugs cleanly', () => {
  assertEqual(normalizeActorSlug(undefined), DEFAULT_APIFY_ACTOR_ID, 'defaults to clearpath');
  assertEqual(
    normalizeActorSlug('memo23/truepeoplesearch-people-search-scraper'),
    'memo23~truepeoplesearch-people-search-scraper',
    'normalizes slash to tilde',
  );
  assertEqual(
    normalizeActorSlug('clearpath~truepeoplesearch-scraper'),
    'clearpath~truepeoplesearch-scraper',
    'keeps tilde form',
  );
});

Deno.test('extractUsLocation and buildTruePeopleSearchQuery ignore relative times and require state/ZIP', () => {
  assertEqual(extractUsLocation('3 hr ago', 'Springfield, MO'), 'Springfield, MO', 'ignores 3 hr ago');
  assertEqual(extractUsLocation('Belmont, MI', 'Grand Rapids, MI'), 'Belmont, MI', 'prefers valid area');
  assertEqual(extractUsLocation('Oakwood North', 'Grand Rapids, MI'), 'Grand Rapids, MI', 'uses account_area when area has no state');
  assertEqual(extractUsLocation('Irving, Texas', 'Dallas, TX'), 'Irving, TX', 'normalizes full state name');
  assertEqual(extractUsLocation('Downtown', 'Metro Area'), null, 'rejects missing US state/ZIP');

  const q1 = buildTruePeopleSearchQuery('Johnny Smith', '3 hr ago', 'Springfield, MO');
  assertEqual(q1.ok, true, 'valid query built');
  if (q1.ok) assertEqual(q1.query, 'Johnny Smith, Springfield, MO', 'formatted query');

  const q2 = buildTruePeopleSearchQuery('KY3', '20 hr ago', 'No State');
  assertEqual(q2.ok, false, 'missing US location fails');
  if (!q2.ok) assertEqual(q2.reason, 'missing_us_location', 'correct skip reason');
});

Deno.test('parseApifyPersonResults filters wireless phones, sorts by active/primary/lastReported, and blocks freePlanNote', () => {
  assertEqual(formatUsPhone('5125550142')?.number, '(512) 555-0142', 'formats 10 digits');
  assert(parseLastReportedRank('Nov 2026') > parseLastReportedRank('Aug 2020'), 'chronological ranking');

  const parsed = parseApifyPersonResults([
    {
      personId: 'p1',
      fullName: 'Jane P Doe',
      age: 54,
      livesIn: 'Springfield, MO',
      profileUrl: 'https://www.truepeoplesearch.com/find/person/p1',
      matchConfidence: 88,
      mostLikely: true,
      phoneDetails: [
        {
          number: '(512) 555-0101',
          e164: '+15125550101',
          type: 'Landline',
          carrier: 'AT&T',
          lastReported: 'Nov 2026',
          isPrimary: false,
          isInactive: false,
        },
        {
          number: '(512) 555-0102',
          e164: '+15125550102',
          type: 'Wireless',
          carrier: 'T-Mobile',
          lastReported: 'Feb 2022',
          isPrimary: false,
          isInactive: false,
        },
        {
          number: '(512) 555-0103',
          e164: '+15125550103',
          type: 'Wireless',
          carrier: 'AT&T',
          lastReported: 'Sep 2026',
          isPrimary: true,
          isInactive: false,
        },
        {
          number: '(512) 555-0104',
          e164: '+15125550104',
          type: 'Wireless',
          carrier: 'Verizon',
          lastReported: 'Dec 2026',
          isPrimary: false,
          isInactive: true,
        },
      ],
    },
  ]);

  assertEqual(parsed.length, 1, '1 candidate person returned');
  assertEqual(parsed[0].phones.length, 3, 'landline filtered out, 3 wireless phones kept');
  assertEqual(parsed[0].phones[0].number, '(512) 555-0103', 'active primary wireless sorted first');
  assertEqual(parsed[0].phones[0].lastReported, 'Sep 2026', 'lastReported preserved');
  assertEqual(parsed[0].phones[2].number, '(512) 555-0104', 'inactive phone sorted last');

  let planErrThrown = false;
  try {
    parseApifyPersonResults([
      {
        fullName: 'Jane Doe',
        phones: [],
        freePlanNote: 'Free plan does not return phone numbers.',
      },
    ]);
  } catch (err) {
    planErrThrown = err instanceof ApifyPlanError;
  }
  assertEqual(planErrThrown, true, 'freePlanNote throws ApifyPlanError instead of empty not_found');

  let datasetErrThrown = false;
  try {
    parseApifyPersonResults([{ error: 'Monthly usage limit exceeded' }]);
  } catch (err) {
    datasetErrThrown = err instanceof ApifyPlanError;
  }
  assertEqual(datasetErrThrown, true, 'dataset error item throws instead of returning empty not_found');

  assertEqual(cleanPersonName('Jane Doe (Springfield)'), 'Jane Doe', 'strips parenthetical noise');
});
