export type QuoteIntent = 'problem' | 'model' | 'size' | 'quantity' | 'materials'
  | 'access' | 'removal' | 'photo' | 'location' | 'specification';

export interface DetailedQuestion {
  id: string;
  intent: QuoteIntent;
  detail: string;
  ask: string;
  known?: RegExp;
}

interface JobDetails {
  match: RegExp;
  questions: DetailedQuestion[];
}

const REPAIR = /\b(?:repair\w*|fix\w*|stopped|broken|fault\w*|not (?:working|cooling|heating|draining|spinning)|leak\w*|error code|tripping|won['’]t)\b/i;
const INSTALL = /\b(?:install\w*|replac\w*|mount\w*|assembl\w*|add(?:ing)?|build\w*|new unit)\b/i;
const MEASUREMENT = /\b\d+[\d,.]*\s*(?:sq\.?\s*ft|square feet|square foot|linear feet|linear foot)\b|\b\d+\s*[x×]\s*\d+\b/i;
const PHOTO_SHARED = /\b(?:photos?|pictures?|pics?)\s+(?:(?:are|is)\s+)?(?:attached|included|above|below)|\b(?:attached|included|shared)\s+(?:a\s+)?(?:photos?|pictures?|pics?)\b/i;

const general: DetailedQuestion[] = [
  { id: 'job_problem', intent: 'problem', detail: 'The exact symptom, behavior, or visible damage for a repair, only if unspecified and needed to determine scope', ask: 'what problem you are seeing' },
  { id: 'job_model', intent: 'model', detail: 'The make and model of the specific named unit, when needed to diagnose a repair or identify compatible parts', ask: 'the make and model of the unit', known: /\b(?:model(?: number)?\s*[:#-]?\s*)[a-z]*\d[a-z\d-]{2,}\b/i },
  { id: 'job_size', intent: 'size', detail: 'Area or dimensions of the named surface or space, only if the pricing depends on size', ask: 'roughly how large the area that needs work is', known: MEASUREMENT },
  { id: 'job_quantity', intent: 'quantity', detail: 'Number of affected items when the post describes a countable set and the quantity still needs clarification', ask: 'how many items need work' },
  { id: 'job_materials', intent: 'materials', detail: 'Whether the customer has the replacement item or materials, only for an installation job where this affects the quote', ask: 'whether you already have the parts or materials', known: /\b(?:already (?:have|bought|purchased|own)|(?:i|we) (?:have|bought) (?:the|a|all)|(?:i|we)(?:'ll| will) (?:supply|provide)|please (?:supply|provide))\b/i },
  { id: 'job_access', intent: 'access', detail: 'A specific access issue such as stairs, height or restricted access only when that changes labor for the stated job', ask: 'whether there are any access issues that could affect the work' },
  { id: 'job_removal', intent: 'removal', detail: 'Whether the old material or equipment needs removal in addition to the requested installation, when it changes labor', ask: 'whether the old materials need to be removed' },
  { id: 'job_photo', intent: 'photo', detail: 'A photo of the exact affected area, only when visible condition or layout affects the quote and the customer has not mentioned sending one', ask: 'if you can share a photo of the area that needs work', known: PHOTO_SHARED },
];

const jobs: JobDetails[] = [
  {
    match: /\b(?:leak detection|water leak|leaking pipe|burst pipe|hidden leak)\b/i,
    questions: [
      { id: 'leak_location', intent: 'location', detail: 'Where water or dampness is appearing when looking for a leak, only if the customer has not identified it', ask: 'where you’re noticing water or dampness' },
      { id: 'leak_pattern', intent: 'problem', detail: 'Whether the suspected water leak is constant or tied to using a fixture, when timing could help locate it', ask: 'whether it happens constantly or only when water is running', known: /\b(?:constantly|continuously|all day|only when|every time|when (?:we|i) (?:use|run|flush))\b/i },
    ],
  },
  {
    match: /\b(?:drain cleaning|clogged drain|slow drain|sewer (?:line|backup)|backed[ -]up drain|drain clog)\b/i,
    questions: [
      { id: 'drain_fixtures', intent: 'location', detail: 'Which fixtures back up, since this distinguishes fixture and main-line work', ask: 'which drains are affected' },
      { id: 'drain_symptoms', intent: 'problem', detail: 'Whether the affected drain is slow or completely backed up, only if severity was not shared', ask: 'whether water is draining slowly or backing up completely', known: /\b(?:slow(?:ly)? drain|won['’]t drain|nothing drains|completely (?:blocked|clogged)|backing up completely)\b/i },
    ],
  },
  {
    match: /\b(?:ev charger|electric vehicle charg\w*|level 2 charg\w*)\b/i,
    questions: [
      { id: 'ev_distance', intent: 'access', detail: 'Approximate distance from the electrical panel to the intended EV charger location, only if unknown', ask: 'roughly how far the charger location is from the electrical panel' },
      { id: 'ev_supply', intent: 'materials', detail: 'Whether the EV charger has already been purchased or needs to be included', ask: 'whether you already have the charger' },
    ],
  },
  {
    match: /\b(?:ceiling fan|light fixture|pendant light|chandelier|recessed lighting)\b/i,
    questions: [
      { id: 'fixture_wiring', intent: 'specification', detail: 'Whether the electrical installation replaces an existing wired fixture or needs a new location, only if unspecified', ask: 'whether there’s an existing fixture at that spot' },
      { id: 'fixture_height', intent: 'access', detail: 'Ceiling height only when it will affect access for this installation and was not given', ask: 'roughly how high the ceiling is' },
    ],
  },
  {
    match: /\b(?:breaker|electrical panel|outlet|power loss|electrical troubleshooting)\b/i,
    questions: [
      { id: 'electrical_extent', intent: 'location', detail: 'Number or location of affected outlets or circuits for the described electrical fault', ask: 'whether it’s affecting one outlet or multiple parts of the home' },
      { id: 'electrical_trigger', intent: 'problem', detail: 'When the stated electrical problem occurs, only if unknown and safe to describe without testing', ask: 'when the problem tends to happen' },
    ],
  },
  {
    match: /\b(?:dryer vent|air duct|ductwork cleaning)\b/i,
    questions: [
      { id: 'vent_outlet', intent: 'access', detail: 'Where the dryer vent exits and whether the outlet is accessible, only for dryer vent cleaning', ask: 'whether the dryer vent exits through a wall or the roof' },
      { id: 'duct_count', intent: 'quantity', detail: 'Approximate count of air vents for a whole-home duct cleaning estimate, only if unspecified', ask: 'roughly how many vents are included' },
    ],
  },
  {
    match: /\b(?:mini[ -]split|hvac (?:install|replac)|air condition\w* (?:install|replac)|furnace (?:install|replac))\b/i,
    questions: [
      { id: 'hvac_existing', intent: 'specification', detail: 'Whether an existing HVAC system is being replaced versus a new installation, if unknown', ask: 'whether this is a new installation or a replacement' },
      { id: 'hvac_zones', intent: 'quantity', detail: 'How many rooms or zones need conditioning for a mini-split installation, only if unspecified', ask: 'how many rooms or zones need coverage' },
    ],
  },
  {
    match: /\b(?:hot tub|spa repair|jacuzzi)\b/i,
    questions: [
      { id: 'spa_symptom', intent: 'problem', detail: 'The specific hot tub fault such as no heat, no jets, a leak, or an error code if not already described', ask: 'what problem you’re seeing with the hot tub' },
      { id: 'spa_model', intent: 'model', detail: 'Make and model of the hot tub for compatible parts if it is not already identified', ask: 'the make and model of the hot tub' },
    ],
  },
  {
    match: /\b(?:tree removal|stump (?:grinding|removal)|tree pruning|tree trimming)\b/i,
    questions: [
      { id: 'tree_size', intent: 'size', detail: 'Approximate tree height or stump diameter when relevant to the stated work and still unknown', ask: 'roughly how large the tree or stump is' },
      { id: 'tree_obstacles', intent: 'access', detail: 'Nearby buildings, fences or lines affecting access for tree work, only if this changes the quote', ask: 'whether the work is close to a building, fence, or power line' },
    ],
  },
  {
    match: /\b(?:cabinet|countertop|backsplash|vanity|wallpaper)\b/i,
    questions: [
      { id: 'finish_area', intent: 'size', detail: 'Quantity or size of the named cabinets, countertop, wall or other surface when needed for an estimate', ask: 'roughly how much of the space needs work', known: MEASUREMENT },
      { id: 'finish_existing', intent: 'removal', detail: 'Whether existing material or fixtures need to be taken out before installing the replacement, when not stated', ask: 'whether anything needs to be removed before installation' },
    ],
  },
  {
    match: /\b(?:deck|porch|patio|concrete|driveway|walkway|masonry|brickwork|pavers?)\b/i,
    questions: [
      { id: 'outdoor_dimensions', intent: 'size', detail: 'Approximate dimensions of the portion to build, replace, or repair, if needed for labor or materials', ask: 'the approximate dimensions of the area that needs work', known: MEASUREMENT },
      { id: 'outdoor_condition', intent: 'photo', detail: 'A photo of the specific damaged area or installation surface, only if condition changes the quote and no photo was shared', ask: 'if you can share a photo of the area', known: PHOTO_SHARED },
    ],
  },
  {
    match: /\b(?:locksmith|rekey\w*|door lock|deadbolt|smart lock)\b/i,
    questions: [
      { id: 'lock_count', intent: 'quantity', detail: 'How many locks need the stated work when the number is not given', ask: 'how many locks need work' },
      { id: 'lock_work', intent: 'specification', detail: 'Whether the same hardware will be rekeyed or replaced if the actual lock work is unclear', ask: 'whether you want to keep the current hardware or replace it' },
    ],
  },
  {
    match: /\b(?:bathroom remodel|kitchen remodel|renovation|home addition)\b/i,
    questions: [
      { id: 'remodel_scope', intent: 'quantity', detail: 'Which major items or parts of the room are included in the remodel if scope is still unspecified', ask: 'which parts of the room are included in the remodel' },
      { id: 'remodel_layout', intent: 'specification', detail: 'Whether plumbing, electrical or walls are changing locations when that affects this remodel quote', ask: 'whether you’re keeping the current layout' },
    ],
  },
];

export function detailedQuestions(service: string, facts: string): readonly DetailedQuestion[] | undefined {
  return (jobs.find(({ match }) => match.test(facts)) ?? jobs.find(({ match }) => match.test(service)))?.questions;
}

export function fallbackQuestions(service: string, facts: string): DetailedQuestion[] {
  const evidence = `${facts}\n${service}`;
  if (REPAIR.test(evidence)) return general.filter(({ intent }) => ['problem', 'model', 'photo'].includes(intent));
  if (INSTALL.test(evidence)) return general.filter(({ intent }) => intent !== 'problem' && intent !== 'model');
  return general.filter(({ intent }) => ['size', 'quantity', 'access', 'photo'].includes(intent));
}
