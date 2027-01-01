import {
  ApifyPlanError,
  DEFAULT_APIFY_ACTOR_ID,
  buildActorRunInput,
  buildMyActorRunInput,
  buildTruePeopleSearchQuery,
  classifyMyActorLogForTarget,
  cleanPersonName,
  extractUsLocation,
  filterDatasetItemsForTarget,
  formatUsPhone,
  isCustomMyActor,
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
  assertEqual(normalizeActorSlug(undefined), DEFAULT_APIFY_ACTOR_ID, 'defaults to quilty_panicgrass~my-actor');
  assertEqual(DEFAULT_APIFY_ACTOR_ID, 'quilty_panicgrass~my-actor', 'default actor ID is custom actor');
  assertEqual(isCustomMyActor('quilty_panicgrass~my-actor'), true, 'detects custom actor slug');
  assertEqual(isCustomMyActor('9BbmI05zFhTwy30PD'), true, 'detects custom actor ID');
  assertEqual(isCustomMyActor('scrapeunblocker~truepeoplesearch-scraper'), false, 'distinguishes legacy actor');
  assertEqual(
    normalizeActorSlug('quilty_panicgrass/my-actor'),
    'quilty_panicgrass~my-actor',
    'normalizes slash to tilde',
  );
  assertEqual(
    normalizeActorSlug('scrapeunblocker~truepeoplesearch-scraper'),
    'scrapeunblocker~truepeoplesearch-scraper',
    'keeps tilde form',
  );

  const myActorSingle = buildActorRunInput('quilty_panicgrass~my-actor', 'Jane Doe, Springfield, MO');
  assertEqual(
    JSON.stringify(myActorSingle.names),
    JSON.stringify(['Jane Doe|Springfield, MO']),
    'custom actor encodes name|location',
  );
  assertEqual(myActorSingle.city, 'Springfield', 'custom actor extracts single city');
  assertEqual(myActorSingle.state, 'MO', 'custom actor extracts single state');
  assertEqual(myActorSingle.maxResultsPerSearch, 5, 'custom actor requests up to 5 profiles');

  const myActorJr = buildActorRunInput('quilty_panicgrass~my-actor', 'John Smith, Jr., Austin, TX 78701');
  assertEqual(
    JSON.stringify(myActorJr.names),
    JSON.stringify(['John Smith, Jr.|Austin, TX 78701']),
    'preserves name suffix before trailing city/state/zip',
  );
  assertEqual(myActorJr.city, 'Austin', 'extracts city with zip');
  assertEqual(myActorJr.state, 'TX', 'extracts state with zip');

  const myActorBatch = buildMyActorRunInput([
    { cleanName: 'Kim Wermes', location: 'Colorado Springs, CO' },
    { cleanName: 'Jennifer Torres', location: 'Ventura, CA' },
    { cleanName: 'Kim Wermes', location: 'Colorado Springs, CO' },
  ]);
  assertEqual(
    JSON.stringify(myActorBatch.names),
    JSON.stringify(['Kim Wermes|Colorado Springs, CO', 'Jennifer Torres|Ventura, CA']),
    'batch deduplicates identical name+location targets',
  );
  assertEqual(myActorBatch.city, undefined, 'batch omits global city');
  assertEqual(myActorBatch.state, undefined, 'batch omits global state');

  const suInput = buildActorRunInput('scrapeunblocker~truepeoplesearch-scraper', 'Jane Doe, Springfield, MO');
  assertEqual(suInput.maxResultsPerSearch, 3, 'scrapeunblocker requests up to 3 profiles');
  assertEqual(suInput.includeDetails, true, 'scrapeunblocker enables full details');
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
          number: '(512) 234-0101',
          e164: '+15122340101',
          type: 'Landline',
          carrier: 'AT&T',
          lastReported: 'Nov 2026',
          isPrimary: false,
          isInactive: false,
        },
        {
          number: '(512) 234-0102',
          e164: '+15122340102',
          type: 'Wireless',
          carrier: 'T-Mobile',
          lastReported: 'Feb 2022',
          isPrimary: false,
          isInactive: false,
        },
        {
          number: '(512) 234-0103',
          e164: '+15122340103',
          type: 'Wireless',
          carrier: 'AT&T',
          lastReported: 'Sep 2026',
          isPrimary: true,
          isInactive: false,
        },
        {
          number: '(512) 234-0104',
          e164: '+15122340104',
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
  assertEqual(parsed[0].phones[0].number, '(512) 234-0103', 'active primary wireless sorted first');
  assertEqual(parsed[0].phones[0].lastReported, 'Sep 2026', 'lastReported preserved');
  assertEqual(parsed[0].phones[2].number, '(512) 234-0104', 'inactive phone sorted last');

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

  const scrapeUnblockerParsed = parseApifyPersonResults([
    {
      personId: 'p2',
      url: 'https://www.truepeoplesearch.com/find/person/p2',
      name: 'Reggie Geiger',
      age: 49,
      city: 'Hayden',
      state: 'ID',
      phones: [
        {
          number: '(208) 234-0199',
          e164: '+12082340199',
          type: 'Landline',
          primary: false,
          lastReported: 'Sep 2023',
          carrier: 'Frontier',
        },
        {
          number: '(208) 234-0144',
          e164: '+12082340144',
          type: 'Wireless',
          primary: true,
          lastReported: 'Oct 2026',
          carrier: 'Verizon',
        },
      ],
    },
  ]);

  assertEqual(scrapeUnblockerParsed.length, 1, 'parses scrapeunblocker person record');
  assertEqual(scrapeUnblockerParsed[0].livesIn, 'Hayden, ID', 'builds livesIn from city and state');
  assertEqual(
    scrapeUnblockerParsed[0].profileUrl,
    'https://www.truepeoplesearch.com/find/person/p2',
    'maps url field to profileUrl',
  );
  assertEqual(scrapeUnblockerParsed[0].phones.length, 1, 'filters out landline in scrapeunblocker output');
  assertEqual(scrapeUnblockerParsed[0].phones[0].isPrimary, true, 'maps primary flag from scrapeunblocker');
  assertEqual(scrapeUnblockerParsed[0].phones[0].number, '(208) 234-0144', 'formats scrapeunblocker wireless phone');
});

Deno.test('parseApifyPersonResults rejects 555-01xx demo records and unrelated person mismatches, and ranks state matches first', () => {
  let syntheticErr = '';
  try {
    parseApifyPersonResults(
      [
        {
          fullName: 'Daniel Thackeray',
          livesIn: 'Gainesville, FL',
          phones: [{ number: '(352) 555-0125', type: 'Wireless', primary: true }],
        },
      ],
      { expectedName: 'Christy Frankum', expectedLocation: 'Frankfort, KY' },
    );
  } catch (err) {
    syntheticErr = err instanceof Error ? err.message : '';
  }
  assert(
    /placeholder 555-01xx/i.test(syntheticErr),
    `expected 555-01xx error, got: ${syntheticErr}`,
  );

  let mismatchErr = '';
  try {
    parseApifyPersonResults(
      [
        {
          fullName: 'Wayne Brannigan',
          livesIn: 'Eugene, OR',
          phones: [{ number: '(541) 234-8899', type: 'Wireless', primary: true }],
        },
      ],
      { expectedName: 'Claire Marie', expectedLocation: 'Louisville, KY' },
    );
  } catch (err) {
    mismatchErr = err instanceof Error ? err.message : '';
  }
  assert(
    /unrelated profile\(s\)/i.test(mismatchErr),
    `expected mismatch error, got: ${mismatchErr}`,
  );

  const ranked = parseApifyPersonResults(
    [
      {
        fullName: 'Kalisha Collins',
        livesIn: 'Jacksonville, FL',
        phones: [{ number: '(267) 312-3671', type: 'Wireless' }],
      },
      {
        fullName: 'Kalisha Smith',
        livesIn: 'Chesapeake, VA',
        phones: [{ number: '(757) 319-2895', type: 'Wireless' }],
      },
    ],
    { expectedName: 'Kalisha Smith', expectedLocation: 'Chesapeake, VA' },
  );
  assertEqual(ranked.length, 2, 'keeps matching candidates');
  assertEqual(ranked[0].fullName, 'Kalisha Smith', 'ranks full-name + state match first');
});

Deno.test('parses quilty_panicgrass/my-actor multi-line phone strings, batches, city ranking, and logs', () => {
  assertEqual(cleanPersonName('John | Doe (Nextdoor)'), 'John Doe', 'strips pipe delimiter from names');

  const multiTargetDataset = [
    {
      searchedName: 'Jennifer Torres',
      searchedLocation: 'Ventura, CA',
      name: 'Jennifer Torres',
      location: 'Oxnard, CA',
      currentAddress: '2010 Sutter Pl, Oxnard, CA 93033',
      phones: [
        '(805) 814-0094 - Wireless\nPossible Primary Phone\nLast reported Nov 2026\nVerizon Wireless',
        '(805) 488-1761 - Landline\nLast reported Nov 2011\nFrontier Communications',
        '(805) 246-5402 - Voip\nLast reported May 2018\nCharter Communications',
        '(805) 794-5640 - Wireless\nLast reported Mar 2016\nVerizon Wireless\nInactive',
      ],
      url: 'https://truepeoplesearch.com/find/person/pxr44268ul9l9089n2r0r',
    },
    {
      searchedName: 'Jennifer Torres',
      searchedLocation: 'Ventura, CA',
      name: 'Jennifer Torres',
      location: 'Ventura, CA',
      currentAddress: '323 S Catalina St, Ventura, CA 93001',
      phones: [
        '(805) 644-1234 - Wireless\nPossible Primary Phone\nLast reported Oct 2026\nAT&T',
      ],
      url: 'https://truepeoplesearch.com/find/person/p9099l8rnr66u68848n2',
    },
    {
      searchedName: 'Kim Wermes',
      searchedLocation: 'Colorado Springs, CO',
      name: 'Kim Keiss',
      location: 'Rio Rancho, NM',
      currentAddress: '2127 N Ensenada Cir SE, Rio Rancho, NM 87124',
      phones: [
        '(505) 999-8675 - Wireless\nPossible Primary Phone\nLast reported Nov 2026\nVerizon Wireless',
        '(841) 552-0521 - Landline\nLast reported Jun 2011\nInactive',
      ],
      url: 'https://truepeoplesearch.com/find/person/pxl2u906ru008u86nlnn2',
    },
  ];

  const jenniferItems = filterDatasetItemsForTarget(multiTargetDataset, 'Jennifer Torres', 'Ventura, CA');
  assertEqual(jenniferItems.length, 2, 'filters dataset items for Jennifer Torres');
  const jenniferParsed = parseApifyPersonResults(jenniferItems, {
    expectedName: 'Jennifer Torres',
    expectedLocation: 'Ventura, CA',
    includeAllPhoneTypes: true,
    maxCandidates: 5,
  });
  assertEqual(jenniferParsed.length, 2, 'keeps matching Jennifer Torres candidates');
  assertEqual(jenniferParsed[0].livesIn, 'Ventura, CA', 'ranks exact city+state match first');
  assertEqual(
    jenniferParsed[0].currentAddress,
    '323 S Catalina St, Ventura, CA 93001',
    'preserves full currentAddress',
  );
  assertEqual(jenniferParsed[0].personId, 'p9099l8rnr66u68848n2', 'extracts personId from profile URL');
  assertEqual(jenniferParsed[1].phones.length, 4, 'keeps Wireless, Voip, Landline, and Inactive numbers');
  assertEqual(jenniferParsed[1].phones[0].number, '(805) 814-0094', 'parses primary wireless first');
  assertEqual(jenniferParsed[1].phones[0].type, 'Wireless', 'preserves Wireless type');
  assertEqual(jenniferParsed[1].phones[0].isPrimary, true, 'detects Possible Primary Phone');
  assertEqual(jenniferParsed[1].phones[0].lastReported, 'Nov 2026', 'parses Last reported date');
  assertEqual(jenniferParsed[1].phones[0].carrier, 'Verizon Wireless', 'parses carrier');
  assertEqual(jenniferParsed[1].phones[1].type, 'Voip', 'sorts active Voip after Wireless');
  assertEqual(jenniferParsed[1].phones[2].type, 'Landline', 'sorts active Landline after Voip');
  assertEqual(jenniferParsed[1].phones[3].isInactive, true, 'sorts Inactive last');
  assertEqual(jenniferParsed[1].phones[3].carrier, 'Verizon Wireless', 'keeps carrier alongside Inactive');

  // Verify up to 5 profiles are retained even when a profile only has Landline/Voip
  const fiveProfiles = parseApifyPersonResults(
    [
      {
        searchedName: 'Jennifer Torres',
        searchedLocation: 'Ventura, CA',
        name: 'Jess Torres',
        location: 'Folsom, CA',
        currentAddress: '848 Densmore Way, Folsom, CA 95630',
        phones: ['(916) 247-4245 - Wireless\nLast reported Nov 2026\nT-Mobile'],
        url: 'https://truepeoplesearch.com/find/person/p1',
      },
      {
        searchedName: 'Jennifer Torres',
        searchedLocation: 'Ventura, CA',
        name: 'Jennifer Tarin',
        location: 'Apple Valley, CA',
        currentAddress: '14616 Osage Rd, Apple Valley, CA 92307',
        phones: ['(760) 241-9612 - Landline\nLast reported Nov 2026\nCharter'],
        url: 'https://truepeoplesearch.com/find/person/p2',
      },
      {
        searchedName: 'Jennifer Torres',
        searchedLocation: 'Ventura, CA',
        name: 'Jennifer Torres',
        location: 'Oxnard, CA',
        currentAddress: '2010 Sutter Pl, Oxnard, CA 93033',
        phones: ['(805) 814-0094 - Wireless\nLast reported Nov 2026\nVerizon'],
        url: 'https://truepeoplesearch.com/find/person/p3',
      },
      {
        searchedName: 'Jennifer Torres',
        searchedLocation: 'Ventura, CA',
        name: 'Jennifer Torres',
        location: 'Carlsbad, CA',
        currentAddress: '357 Chestnut Ave #65, Carlsbad, CA 92008',
        phones: ['(619) 206-8157 - Voip\nLast reported Nov 2026\nAT&T'],
        url: 'https://truepeoplesearch.com/find/person/p4',
      },
      {
        searchedName: 'Jennifer Torres',
        searchedLocation: 'Ventura, CA',
        name: 'Jennifer Torres',
        location: 'Ventura, CA',
        currentAddress: '323 S Catalina St, Ventura, CA 93001',
        phones: ['(805) 269-6210 - Landline\nLast reported Nov 2026\nComcast'],
        url: 'https://truepeoplesearch.com/find/person/p5',
      },
    ],
    {
      expectedName: 'Jennifer Torres',
      expectedLocation: 'Ventura, CA',
      includeAllPhoneTypes: true,
      maxCandidates: 5,
    },
  );
  assertEqual(fiveProfiles.length, 5, 'keeps all 5 profiles including landline-only and voip-only matches');
  assertEqual(fiveProfiles[0].currentAddress, '323 S Catalina St, Ventura, CA 93001', 'ranks exact Ventura match first even if landline-only');

  const kimItems = filterDatasetItemsForTarget(multiTargetDataset, 'Kim Wermes', 'Colorado Springs, CO');
  assertEqual(kimItems.length, 1, 'filters dataset items for Kim Wermes');
  const kimParsed = parseApifyPersonResults(kimItems, {
    expectedName: 'Kim Wermes',
    expectedLocation: 'Colorado Springs, CO',
  });
  assertEqual(kimParsed.length, 1, 'keeps first-name match Kim Keiss');
  assertEqual(kimParsed[0].phones.length, 1, 'drops Landline');
  assertEqual(kimParsed[0].phones[0].number, '(505) 999-8675', 'formats Kim wireless phone');

  let syntheticMultiLineErr = '';
  try {
    parseApifyPersonResults(
      [
        {
          searchedName: 'Jennifer Torres',
          searchedLocation: 'Ventura, CA',
          name: 'Jess Torres',
          location: 'Folsom, CA',
          phones: [
            '(916) 555-0140 - Wireless\nPossible Primary Phone\nLast reported Nov 2026\nFrontier Communications',
          ],
          url: 'https://truepeoplesearch.com/find/person/p8422u6n2r2lu0982lu6',
        },
      ],
      { expectedName: 'Jennifer Torres', expectedLocation: 'Ventura, CA' },
    );
  } catch (err) {
    syntheticMultiLineErr = err instanceof Error ? err.message : '';
  }
  assert(
    /placeholder 555-01xx/i.test(syntheticMultiLineErr),
    `expected 555-01xx error for multi-line phone, got: ${syntheticMultiLineErr}`,
  );

  const solvedLog = [
    '2026-12-29T20:14:02.466Z INFO  Cloudflare check detected on search page, solving...',
    '2026-12-29T20:14:31.478Z WARN  Search blocked for "Kim Wermes" (try 2), rotating IP...',
    '2026-12-29T20:14:36.528Z INFO  Found 1 profile(s) for "Kim Wermes"',
    '2026-12-29T20:14:39.617Z INFO  Saved 1 profile(s).',
  ].join('\n');
  assertEqual(
    classifyMyActorLogForTarget(solvedLog, 'Kim Wermes').kind,
    'ok',
    'does not treat solved Cloudflare intermediate log lines as errors',
  );

  const failedTargetLog = [
    '2026-12-29T20:14:31.478Z WARN  Search blocked for "Kim Wermes" (try 3), rotating IP...',
    '2026-12-29T20:14:35.000Z ERROR Failed to retrieve "Kim Wermes" after 3 attempts.',
  ].join('\n');
  assertEqual(
    classifyMyActorLogForTarget(failedTargetLog, 'Kim Wermes').kind,
    'retryable_error',
    'marks exhausted retries for a target as retryable_error',
  );

  const proxyErrorLog = '2026-12-29T20:14:00.000Z ERROR Error: Apify Proxy is not available for this run.';
  assertEqual(
    classifyMyActorLogForTarget(proxyErrorLog, 'Kim Wermes').kind,
    'fatal_plan_error',
    'marks missing Apify residential proxy as fatal_plan_error',
  );
});
