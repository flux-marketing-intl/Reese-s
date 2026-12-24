import { detailedQuestions, fallbackQuestions, type QuoteIntent } from './quote-job-details.ts';
import { QUOTE_PREFERENCES } from './quote-preferences.generated.ts';

interface QuoteQuestion {
  id: string;
  intent?: QuoteIntent;
  detail: string;
  ask: string;
  known?: RegExp;
}

interface JobType {
  match: RegExp;
  questions: QuoteQuestion[];
}

// Patterns distilled from the JellyBean CSV, including specialty jobs that
// need more specific quote inputs than their parent service. No customer rows.
const SPECIALTY_JOBS: JobType[] = [
  {
    match: /\bgutters?\b/i,
    questions: [
      { id: 'gutter_height', detail: 'How many stories high the gutters are when access or ladder setup affects the quote', ask: 'how many stories up the gutters are', known: /\b(?:\d+|one|two|three|four|single|double)[ -]stor(?:y|ey|ies)\b/i },
      { id: 'gutter_run', detail: 'Length of gutter to install or repair, when the quantity is needed to price materials and labor', ask: 'roughly how many feet of gutter need work', known: /\b\d[\d,.]*\s*[- ]?\s*(?:linear\s+)?(?:feet|foot|ft)\b/i },
    ],
  },
  {
    match: /\b(?:carpet|rug|upholstery)\b.{0,24}\bclean|\bclean\w*\b.{0,24}\b(?:carpet|rugs?|upholstery)\b/i,
    questions: [
      { id: 'carpet_count', detail: 'How many rooms or rugs need cleaning when the affected area is unknown', ask: 'how many rooms or rugs need cleaning', known: /\b(?:\d+|one|two|three|four|five)[ -](?:rooms?|rugs?)\b/i },
      { id: 'carpet_stains', detail: 'Whether staining, pet odor, or other treatment beyond normal cleaning affects the estimate', ask: 'whether any stains or odors need special treatment' },
    ],
  },
  {
    match: /\bgarage door\b/i,
    questions: [
      { id: 'garage_symptom', detail: 'What the door or opener is doing, for a repair with an unspecified problem', ask: 'what happens when you try to open or close the garage door' },
      { id: 'garage_opener', detail: 'Whether they already have the opener for an opener installation or replacement', ask: 'whether you already have the new opener' },
      { id: 'garage_width', detail: 'Single versus double width for a full garage door replacement', ask: 'whether it is a single or double garage door', known: /\b(?:single|double)[ -](?:car |width )?(?:garage|door)\b/i },
    ],
  },
  {
    match: /\b(?:sliding|patio) (?:glass )?doors?\b/i,
    questions: [
      { id: 'slider_symptom', detail: 'Specific track, roller, or other symptom for a sliding door repair', ask: 'what happens when you try to slide the door' },
      { id: 'slider_photo', detail: 'A photo of the track or door only when it will clarify the hardware or repair scope and none was supplied or mentioned', ask: 'what the track and affected part of the door look like, ideally with a photo' },
    ],
  },
  {
    match: /\b(?:drywall|sheetrock)\b/i,
    questions: [
      { id: 'drywall_size', detail: 'Approximate size of the damaged drywall if the repair area is unclear', ask: 'roughly how big the damaged area is', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
      { id: 'drywall_finish', detail: 'Whether texture or paint matching needs to be included in a drywall patch quote', ask: 'whether the quote should include matching the surrounding texture or paint' },
    ],
  },
  {
    match: /\b(?:pressure wash\w*|power wash\w*)\b/i,
    questions: [
      { id: 'wash_surface', detail: 'Which surfaces are included in the pressure washing job', ask: 'which surfaces you would like pressure washed' },
      { id: 'wash_size', detail: 'Approximate size of the surfaces when it affects the cleaning quote', ask: 'roughly how large the area is', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
    ],
  },
  {
    match: /\b(?:furniture assembly|assembl\w*\s+(?:(?:an?|the|my|our)\s+)?(?:bed|desk|dresser|cabinet|shelf|furniture))\b/i,
    questions: [
      { id: 'assembly_item', detail: 'Product model or item description when assembly complexity is still unclear', ask: 'the product name or model' },
      { id: 'assembly_count', detail: 'Number of pieces if the customer mentions several items without giving a quantity', ask: 'how many pieces need assembly' },
    ],
  },
  {
    match: /\b(?:tv|television) mount\w*|\bmount\w*\s+(?:(?:an?|the|my|our)\s+)?(?:\d{2,3}[ -]inch\s+)?(?:tv|television)\b/i,
    questions: [
      { id: 'tv_size', detail: 'TV screen size for mounting, if unstated', ask: 'the size of the TV', known: /\b\d{2,3}\s*[- ]?\s*(?:inches|inch|in\b|")/i },
      { id: 'tv_mount', detail: 'Whether the mounting bracket is already available or needs to be included', ask: 'whether you already have the mounting bracket' },
      { id: 'tv_wall', detail: 'Wall material when drywall versus brick, stone, or tile changes installation', ask: 'what the wall is made of' },
    ],
  },
  {
    match: /\bwindow clean\w*|\bclean\w*\s+(?:the\s+)?windows\b/i,
    questions: [
      { id: 'window_count', detail: 'Number of windows to clean when there is no count', ask: 'roughly how many windows need cleaning' },
      { id: 'window_sides', detail: 'Whether window cleaning is inside, outside, or both when unspecified', ask: 'whether you need the inside, outside, or both cleaned' },
    ],
  },
  {
    match: /\b(?:sprinklers?|irrigation)\b/i,
    questions: [
      { id: 'sprinkler_symptom', detail: 'What is failing in a sprinkler repair when the problem is unspecified', ask: 'what problem you are seeing with the sprinklers' },
      { id: 'sprinkler_extent', detail: 'Whether the issue affects a single sprinkler zone or multiple zones, if this changes troubleshooting', ask: 'whether one zone or the whole system is affected' },
    ],
  },
  {
    match: /\b(?:pest control|pest removal|exterminat\w*|termites?|rodents?|wasps?|bed bugs?)\b/i,
    questions: [
      { id: 'pest_kind', detail: 'Type of pest when the customer has not identified it', ask: 'what kind of pest you have noticed' },
      { id: 'pest_extent', detail: 'Where the pest activity is concentrated when the affected areas are unknown', ask: 'where you have noticed the pest activity' },
    ],
  },
  {
    match: /\b(?:pool cleaning|pool service|pool maintenance)\b/i,
    questions: [
      { id: 'pool_size', detail: 'Approximate pool size for cleaning or maintenance when unstated', ask: 'roughly how large the pool is' },
      { id: 'pool_frequency', detail: 'One-time clean versus ongoing maintenance when frequency has not been shared', ask: 'whether you need a one-time clean or ongoing maintenance' },
    ],
  },
];

// Ordered by how much each missing detail typically affects the quote.
const JOB_TYPES: JobType[] = [
  {
    match: /\b(?:govee|holiday lights?|christmas lights?|outdoor lights?|permanent lights?)\b/i,
    questions: [
      { id: 'lights_supply', detail: 'Whether the customer already has the outdoor lights or wants them supplied', ask: 'whether you already have the lights', known: /\b(?:already (?:have|bought|purchased|own)|i(?:'ve| have) (?:already )?(?:got|bought|purchased)|(?:i|we)(?:'ll| will) (?:supply|provide|buy)|(?:need|want) (?:you|someone) to (?:supply|provide))\b/i },
      { id: 'lights_extent', detail: 'Which parts of the building are included in an outdoor light installation', ask: 'which parts of the house need lights' },
    ],
  },
  {
    match: /\b(?:fenc(?:e|es|ing)|fence gate)\b/i,
    questions: [
      { id: 'fence_length', detail: 'Length of fencing to install or replace, or length of the section to repair', ask: 'roughly how many feet of fence need work', known: /\b\d[\d,.]*(?:\s*(?:-|–|to)\s*\d[\d,.]*)?\s*(?:-\s*)?(?:linear\s+)?(?:feet|foot|ft)\s+(?:of\s+)?(?:[\w-]+\s+){0,3}fenc(?:e|ing)\b|\b\d[\d,.]*\s*(?:linear\s+)?(?:feet|ft)\s+long\b|\b\d[\d,.]*\s+linear\s+(?:feet|ft)\b/i },
      { id: 'fence_removal', detail: 'Whether removal of existing fencing is part of a fence installation or replacement', ask: 'whether an old fence needs to come down', known: /\b(?:no (?:old|existing) fence|(?:remove|haul away|take down|tear down|demolish)\s+(?:(?:the|my|our|an?|old|existing|current)\s+){0,4}fence|(?:old|existing|current) fence (?:is already gone|(?:(?:has been|was) )?(?:already )?removed|needs (?:to be removed|removal)|stays))\b/i },
      { id: 'fence_material', detail: 'Preferred fence material for new installation or replacement when neither the post nor notes state one', ask: 'what type of fencing material you would like', known: /\b(?:wood(?:en)?|cedar|vinyl|pvc|chain[ -]link|wrought iron|aluminum|composite)\b.{0,25}\bfenc|\bfenc\w*\s+(?:is |in |made of )?(?:wood(?:en)?|cedar|vinyl|chain[ -]link|aluminum)\b/i },
    ],
  },
  {
    match: /\bwater heater\b/i,
    questions: [
      { id: 'heater_type', detail: 'Fuel type of the current water heater for a replacement or repair', ask: 'whether the current water heater is gas or electric', known: /\b(?:gas|electric|propane|hybrid)\b/i },
      { id: 'heater_capacity', detail: 'Capacity when pricing a tank water heater replacement; irrelevant for tankless units', ask: 'the capacity of the current tank', known: /\b\d+\s*[- ]?\s*(?:gallons?|gal)\b|\btankless\b/i },
      { id: 'heater_location', detail: 'Where the current unit is installed when access affects a replacement quote', ask: 'where the water heater is installed', known: /\b(?:attic|basement|garage|crawl\s?space|utility (?:room|closet)|outside)\b/i },
    ],
  },
  {
    match: /\b(?:paint(?:er|ing)?|repaint(?:ing)?|staining)\b/i,
    questions: [
      { id: 'paint_surfaces', detail: 'Specific surfaces or rooms included in the stated painting job', ask: 'which surfaces you would like painted' },
      { id: 'paint_extent', detail: 'Approximate area or number of rooms involved in the painting job', ask: 'roughly how large the area is', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet|rooms?|bedrooms?)\b/i },
      { id: 'paint_prep', detail: 'Substantial repairs or prep needed before painting', ask: 'whether any surfaces need repairs before painting' },
    ],
  },
  {
    match: /\b(?:house clean(?:er|ing)?|clean(?:ing|er)|move[ -]out clean)\b/i,
    questions: [
      { id: 'clean_type', detail: 'Regular versus deep cleaning for indoor house or apartment cleaning; irrelevant for specialty cleaning or if type is known', ask: 'whether you want a regular clean or a deep clean', known: /\b(?:deep|standard|regular|move[ -](?:in|out)|post[ -]construction|gutter|carpet|window|duct|grout|upholstery)\s+clean/i },
      { id: 'clean_size', detail: 'Approximate home size for an indoor whole-home cleaning quote', ask: 'roughly how large the home is', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet|beds?|bedrooms?|baths?)\b|\b(?:one|two|three|four|five)[ -](?:bedroom|bathroom)s?\b/i },
    ],
  },
  {
    match: /\b(?:junk removal|haul(?:ing|[ -]away)|dump run|trash removal)\b/i,
    questions: [
      { id: 'haul_inventory', detail: 'Items and approximate quantity to haul, only if the actual load is unclear', ask: 'what needs to be hauled away' },
      { id: 'haul_access', detail: 'Pickup access, particularly curbside versus an indoor or upstairs pickup', ask: 'whether the items will be curbside or need to be carried out', known: /\b(?:curbside|at the curb|upstairs|downstairs|second floor|ground floor|in the garage|on the driveway)\b/i },
    ],
  },
  {
    match: /\b(?:flooring|laminate|hardwood|tile installation|carpet installation)\b/i,
    questions: [
      { id: 'floor_size', detail: 'Approximate area of the floor needing work', ask: 'roughly how many square feet of flooring need work', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
      { id: 'floor_removal', detail: 'Whether existing flooring needs removal for a new floor installation', ask: 'whether the existing flooring needs to be removed' },
    ],
  },
  {
    match: /\b(?:roof(?:er|ing)?|shingles?|ceiling repair)\b/i,
    questions: [
      { id: 'roof_scope', detail: 'Whether the stated roof job is a repair in one area or a full replacement, only if the scope does not establish either', ask: 'whether this is for one area of the roof or a full replacement' },
      { id: 'roof_extent', detail: 'Size of the area affected by a localized roof or ceiling repair', ask: 'roughly how large the affected area is', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
    ],
  },
  {
    match: /\b(?:mowing|landscap(?:e|er|ing)|yard work|lawn|tree trimming)\b/i,
    questions: [
      { id: 'yard_extent', detail: 'Size of the area or number of plants included in the described work', ask: 'roughly how much of the yard needs work', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet|acres?)\b/i },
      { id: 'yard_disposal', detail: 'Whether hauling clippings or debris is part of a trimming or cleanup job', ask: 'whether the quote should include hauling away debris' },
    ],
  },
  {
    match: /\b(?:moving (?:service|help|company)|movers?|move (?:a|my|our) (?:couch|piano|apartment))\b/i,
    questions: [
      { id: 'move_inventory', detail: 'What needs moving or the size of the move if the load is unclear', ask: 'what items need to be moved' },
      { id: 'move_access', detail: 'Stairs or elevator access at pickup or delivery if either would affect the move', ask: 'whether there are stairs at pickup or drop-off' },
    ],
  },
  {
    match: /\b(?:handrail|ceiling fan|toilet|sink|faucet|dishwasher)\b/i,
    questions: [
      { id: 'fixture_supply', detail: 'Whether the customer has the replacement fixture for an installation or replacement job', ask: 'whether you already have the replacement or would like it included' },
      { id: 'fixture_existing', detail: 'Whether an installation uses the existing mounting location or connections, when that distinction affects the work', ask: 'whether the replacement will go in the same spot' },
    ],
  },
];

const SCOPE: QuoteQuestion = {
  id: 'scope',
  detail: 'What work the customer needs, only when no particular task is stated or implied. A request for house cleaning is already a specific task.',
  ask: 'a little more about the work you need',
};

const REPAIR_QUESTIONS: QuoteQuestion[] = [
  { id: 'repair_symptom', intent: 'problem', detail: 'Specific symptom needed to estimate the repair, absent from both the post and notes', ask: 'what problem you are seeing with it' },
  { id: 'repair_item', intent: 'model', detail: 'Make and model for an appliance or system repair when it influences troubleshooting or part costs', ask: 'the make and model', known: /\bmodel(?: number)?\s*[:#-]?\s*[a-z]*\d[a-z\d-]{2,}\b/i },
];

function questionIntent({ id, intent }: QuoteQuestion): string {
  if (intent) return intent;
  if (/(?:_supply|_opener|_mount)$/.test(id)) return 'materials';
  if (/(?:_size|_length|_extent|_capacity|_width|_run)$/.test(id)) return 'size';
  if (/(?:_photo|_condition)$/.test(id)) return 'photo';
  if (/(?:_access|_height)$/.test(id)) return 'access';
  if (/(?:_symptom|_stains)$/.test(id)) return 'problem';
  if (/(?:_removal|_disposal)$/.test(id)) return 'removal';
  if (/_count$/.test(id)) return 'quantity';
  if (/_location$/.test(id)) return 'location';
  if (/(?:_type|_material|_scope|_wall|_sides|_frequency|_existing)$/.test(id)) return 'specification';
  return id;
}

const normalizeService = (value: string) =>
  value.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function preferencesFor(service: string) {
  const key = normalizeService(service);
  if (Object.hasOwn(QUOTE_PREFERENCES, key)) return QUOTE_PREFERENCES[key];
}

export function quoteQuestions(service: string, post: string, notes: string): QuoteQuestion[] {
  const facts = `${post}\n${notes}`;
  // A specific customer's request beats a broad service label.
  const job = SPECIALTY_JOBS.find(({ match }) => match.test(facts))
    ?? SPECIALTY_JOBS.find(({ match }) => match.test(service))
    ?? JOB_TYPES.find(({ match }) => match.test(facts))
    ?? JOB_TYPES.find(({ match }) => match.test(service));
  const isEquipmentRepair = /\b(?:appliance|dryer|washer|dishwasher|refrigerator|oven|hvac|furnace|garage door|air conditioner)\b/i
    .test(`${service}\n${facts}`) && /\b(?:repair|broken|fault|fix|stopped|not working)\b/i.test(`${service}\n${facts}`);
  const candidates = detailedQuestions(service, facts)
    ?? (isEquipmentRepair && !job?.questions.some(({ id }) => id === 'garage_symptom')
      ? REPAIR_QUESTIONS : job?.questions ?? fallbackQuestions(service, facts));
  return [SCOPE, ...candidates.filter(({ known }) => !known?.test(facts))];
}

export function selectQuoteQuestions(
  menu: QuoteQuestion[],
  assessments: unknown,
  service = '',
): string[] {
  if (!Array.isArray(assessments)) throw new Error('Invalid quote assessment');
  const decisions = new Map<string, string>();
  for (const item of assessments) {
    if (typeof item?.id !== 'string' || typeof item.state !== 'string') continue;
    decisions.set(item.id, decisions.has(item.id) ? 'uncertain' : item.state);
  }
  const scope = menu.find(({ id }) => id === 'scope');
  const byIntent = new Map<string, QuoteQuestion>();
  for (const question of menu) {
    if (question.id === 'scope' || decisions.get(question.id) !== 'needed') continue;
    const intent = questionIntent(question);
    if (!byIntent.has(intent)) byIntent.set(intent, question);
  }
  const preferences = preferencesFor(service);
  for (const [first, second] of preferences?.pairs ?? []) {
    const lead = byIntent.get(first);
    const followUp = byIntent.get(second);
    if (lead && followUp) return [lead.ask, followUp.ask];
  }
  const ranked = new Map<string, QuoteQuestion>();
  for (const intent of preferences?.rank ?? []) {
    const question = byIntent.get(intent);
    if (question) ranked.set(intent, question);
  }
  for (const [intent, question] of byIntent) ranked.set(intent, question);
  if (ranked.size) return [...ranked.values()].slice(0, 2).map(({ ask }) => ask);
  return scope && decisions.get(scope.id) === 'needed' ? [scope.ask] : [];
}
