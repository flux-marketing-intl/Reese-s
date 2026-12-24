interface QuoteQuestion {
  id: string;
  detail: string;
  question: string;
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
      { id: 'gutter_height', detail: 'How many stories high the gutters are when access or ladder setup affects the quote', question: 'How many stories up are the gutters?', known: /\b(?:\d+|one|two|three|four|single|double)[ -]stor(?:y|ey|ies)\b/i },
      { id: 'gutter_run', detail: 'Length of gutter to install or repair, when the quantity is needed to price materials and labor', question: 'About how many feet of gutter need work?', known: /\b\d[\d,.]*\s*[- ]?\s*(?:linear\s+)?(?:feet|foot|ft)\b/i },
    ],
  },
  {
    match: /\b(?:carpet|rug|upholstery)\b.{0,24}\bclean|\bclean\w*\b.{0,24}\b(?:carpet|rugs?|upholstery)\b/i,
    questions: [
      { id: 'carpet_count', detail: 'How many rooms or rugs need cleaning when the affected area is unknown', question: 'How many rooms or rugs need cleaning?', known: /\b(?:\d+|one|two|three|four|five)[ -](?:rooms?|rugs?)\b/i },
      { id: 'carpet_stains', detail: 'Whether staining, pet odor, or other treatment beyond normal cleaning affects the estimate', question: 'Are there any stains or odors that need special treatment?' },
    ],
  },
  {
    match: /\bgarage door\b/i,
    questions: [
      { id: 'garage_symptom', detail: 'What the door or opener is doing, for a repair with an unspecified problem', question: 'What happens when you try to open or close the garage door?' },
      { id: 'garage_opener', detail: 'Whether they already have the opener for an opener installation or replacement', question: 'Do you already have the new opener?' },
      { id: 'garage_width', detail: 'Single versus double width for a full garage door replacement', question: 'Is it a single or double garage door?', known: /\b(?:single|double)[ -](?:car |width )?(?:garage|door)\b/i },
    ],
  },
  {
    match: /\b(?:sliding|patio) (?:glass )?doors?\b/i,
    questions: [
      { id: 'slider_symptom', detail: 'Specific track, roller, or other symptom for a sliding door repair', question: 'What happens when you try to slide the door?' },
      { id: 'slider_photo', detail: 'A photo of the track or door only when it will clarify the hardware or repair scope and none was supplied or mentioned', question: 'Could you share a photo of the track and the affected part of the door?' },
    ],
  },
  {
    match: /\b(?:drywall|sheetrock)\b/i,
    questions: [
      { id: 'drywall_size', detail: 'Approximate size of the damaged drywall if the repair area is unclear', question: 'About how big is the damaged area?', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
      { id: 'drywall_finish', detail: 'Whether texture or paint matching needs to be included in a drywall patch quote', question: 'Should the quote include matching the surrounding texture or paint?' },
    ],
  },
  {
    match: /\b(?:pressure wash\w*|power wash\w*)\b/i,
    questions: [
      { id: 'wash_surface', detail: 'Which surfaces are included in the pressure washing job', question: 'Which surfaces would you like pressure washed?' },
      { id: 'wash_size', detail: 'Approximate size of the surfaces when it affects the cleaning quote', question: 'About how large is the area that needs washing?', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
    ],
  },
  {
    match: /\b(?:furniture assembly|assembl\w*\s+(?:(?:an?|the|my|our)\s+)?(?:bed|desk|dresser|cabinet|shelf|furniture))\b/i,
    questions: [
      { id: 'assembly_item', detail: 'Product model or item description when assembly complexity is still unclear', question: 'Could you share the product name or model so we can estimate the assembly?' },
      { id: 'assembly_count', detail: 'Number of pieces if the customer mentions several items without giving a quantity', question: 'How many pieces need assembly?' },
    ],
  },
  {
    match: /\b(?:tv|television) mount\w*|\bmount\w*\s+(?:(?:an?|the|my|our)\s+)?(?:\d{2,3}[ -]inch\s+)?(?:tv|television)\b/i,
    questions: [
      { id: 'tv_size', detail: 'TV screen size for mounting, if unstated', question: 'What size is the TV?', known: /\b\d{2,3}\s*[- ]?\s*(?:inches|inch|in\b|")/i },
      { id: 'tv_mount', detail: 'Whether the mounting bracket is already available or needs to be included', question: 'Do you already have the mounting bracket?' },
      { id: 'tv_wall', detail: 'Wall material when drywall versus brick, stone, or tile changes installation', question: 'What kind of wall will the TV be mounted on?' },
    ],
  },
  {
    match: /\bwindow clean\w*|\bclean\w*\s+(?:the\s+)?windows\b/i,
    questions: [
      { id: 'window_count', detail: 'Number of windows to clean when there is no count', question: 'About how many windows need cleaning?' },
      { id: 'window_sides', detail: 'Whether window cleaning is inside, outside, or both when unspecified', question: 'Do you need the windows cleaned inside, outside, or both?' },
    ],
  },
  {
    match: /\b(?:sprinklers?|irrigation)\b/i,
    questions: [
      { id: 'sprinkler_symptom', detail: 'What is failing in a sprinkler repair when the problem is unspecified', question: 'What problem are you seeing with the sprinklers?' },
      { id: 'sprinkler_extent', detail: 'Whether the issue affects a single sprinkler zone or multiple zones, if this changes troubleshooting', question: 'Is it happening in one zone or across the system?' },
    ],
  },
  {
    match: /\b(?:pest control|pest removal|exterminat\w*|termites?|rodents?|wasps?|bed bugs?)\b/i,
    questions: [
      { id: 'pest_kind', detail: 'Type of pest when the customer has not identified it', question: 'What kind of pest have you noticed?' },
      { id: 'pest_extent', detail: 'Where the pest activity is concentrated when the affected areas are unknown', question: 'Which areas have you noticed it in?' },
    ],
  },
  {
    match: /\b(?:pool cleaning|pool service|pool maintenance)\b/i,
    questions: [
      { id: 'pool_size', detail: 'Approximate pool size for cleaning or maintenance when unstated', question: 'About how large is the pool?' },
      { id: 'pool_frequency', detail: 'One-time clean versus ongoing maintenance when frequency has not been shared', question: 'Is this a one-time clean or ongoing maintenance?' },
    ],
  },
];

// Ordered by how much each missing detail typically affects the quote.
const JOB_TYPES: JobType[] = [
  {
    match: /\b(?:govee|holiday lights?|christmas lights?|outdoor lights?|permanent lights?)\b/i,
    questions: [
      { id: 'lights_supply', detail: 'Whether the customer already has the outdoor lights or wants them supplied', question: 'Do you already have the lights?', known: /\b(?:already (?:have|bought|purchased|own)|i(?:'ve| have) (?:already )?(?:got|bought|purchased)|(?:i|we)(?:'ll| will) (?:supply|provide|buy)|(?:need|want) (?:you|someone) to (?:supply|provide))\b/i },
      { id: 'lights_extent', detail: 'Which parts of the building are included in an outdoor light installation', question: 'Which parts of the house need lights?' },
    ],
  },
  {
    match: /\b(?:fenc(?:e|es|ing)|fence gate)\b/i,
    questions: [
      { id: 'fence_length', detail: 'Length of fencing to install or replace, or length of the section to repair', question: 'About how many feet of fence need work?', known: /\b\d[\d,.]*(?:\s*(?:-|–|to)\s*\d[\d,.]*)?\s*(?:-\s*)?(?:linear\s+)?(?:feet|foot|ft)\s+(?:of\s+)?(?:[\w-]+\s+){0,3}fenc(?:e|ing)\b|\b\d[\d,.]*\s*(?:linear\s+)?(?:feet|ft)\s+long\b|\b\d[\d,.]*\s+linear\s+(?:feet|ft)\b/i },
      { id: 'fence_removal', detail: 'Whether removal of existing fencing is part of a fence installation or replacement', question: 'Does the quote need to include taking down an old fence?', known: /\b(?:no (?:old|existing) fence|(?:remove|haul away|take down|tear down|demolish)\s+(?:(?:the|my|our|an?|old|existing|current)\s+){0,4}fence|(?:old|existing|current) fence (?:is already gone|(?:(?:has been|was) )?(?:already )?removed|needs (?:to be removed|removal)|stays))\b/i },
      { id: 'fence_material', detail: 'Preferred fence material for new installation or replacement when neither the post nor notes state one', question: 'What type of fencing material are you looking for?', known: /\b(?:wood(?:en)?|cedar|vinyl|pvc|chain[ -]link|wrought iron|aluminum|composite)\b.{0,25}\bfenc|\bfenc\w*\s+(?:is |in |made of )?(?:wood(?:en)?|cedar|vinyl|chain[ -]link|aluminum)\b/i },
    ],
  },
  {
    match: /\bwater heater\b/i,
    questions: [
      { id: 'heater_type', detail: 'Fuel type of the current water heater for a replacement or repair', question: 'Is the current water heater gas or electric?', known: /\b(?:gas|electric|propane|hybrid)\b/i },
      { id: 'heater_capacity', detail: 'Capacity when pricing a tank water heater replacement; irrelevant for tankless units', question: 'What size is the current tank?', known: /\b\d+\s*[- ]?\s*(?:gallons?|gal)\b|\btankless\b/i },
      { id: 'heater_location', detail: 'Where the current unit is installed when access affects a replacement quote', question: 'Where in the home is the water heater installed?', known: /\b(?:attic|basement|garage|crawl\s?space|utility (?:room|closet)|outside)\b/i },
    ],
  },
  {
    match: /\b(?:paint(?:er|ing)?|repaint(?:ing)?|staining)\b/i,
    questions: [
      { id: 'paint_surfaces', detail: 'Specific surfaces or rooms included in the stated painting job', question: 'Which surfaces would you like painted?' },
      { id: 'paint_extent', detail: 'Approximate area or number of rooms involved in the painting job', question: 'About how large is the area that needs painting?', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet|rooms?|bedrooms?)\b/i },
      { id: 'paint_prep', detail: 'Substantial repairs or prep needed before painting', question: 'Do any of the surfaces need repairs before painting?' },
    ],
  },
  {
    match: /\b(?:house clean(?:er|ing)?|clean(?:ing|er)|move[ -]out clean)\b/i,
    questions: [
      { id: 'clean_type', detail: 'Regular versus deep cleaning for indoor house or apartment cleaning; irrelevant for specialty cleaning or if type is known', question: 'Are you looking for a regular clean or a deep clean?', known: /\b(?:deep|standard|regular|move[ -](?:in|out)|post[ -]construction|gutter|carpet|window|duct|grout|upholstery)\s+clean/i },
      { id: 'clean_size', detail: 'Approximate home size for an indoor whole-home cleaning quote', question: 'About how large is the home?', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet|beds?|bedrooms?|baths?)\b|\b(?:one|two|three|four|five)[ -](?:bedroom|bathroom)s?\b/i },
    ],
  },
  {
    match: /\b(?:junk removal|haul(?:ing|[ -]away)|dump run|trash removal)\b/i,
    questions: [
      { id: 'haul_inventory', detail: 'Items and approximate quantity to haul, only if the actual load is unclear', question: 'What needs to be hauled away?' },
      { id: 'haul_access', detail: 'Pickup access, particularly curbside versus an indoor or upstairs pickup', question: 'Will the items be curbside, or do they need to be carried out?', known: /\b(?:curbside|at the curb|upstairs|downstairs|second floor|ground floor|in the garage|on the driveway)\b/i },
    ],
  },
  {
    match: /\b(?:flooring|laminate|hardwood|tile installation|carpet installation)\b/i,
    questions: [
      { id: 'floor_size', detail: 'Approximate area of the floor needing work', question: 'About how many square feet of flooring need work?', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
      { id: 'floor_removal', detail: 'Whether existing flooring needs removal for a new floor installation', question: 'Should the quote include removing the existing flooring?' },
    ],
  },
  {
    match: /\b(?:roof(?:er|ing)?|shingles?|ceiling repair)\b/i,
    questions: [
      { id: 'roof_scope', detail: 'Whether the stated roof job is a repair in one area or a full replacement, only if the scope does not establish either', question: 'Is this for one area of the roof or a full replacement?' },
      { id: 'roof_extent', detail: 'Size of the area affected by a localized roof or ceiling repair', question: 'About how large is the affected area?', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet)\b|\b\d+\s*[x×]\s*\d+\b/i },
    ],
  },
  {
    match: /\b(?:mowing|landscap(?:e|er|ing)|yard work|lawn|tree trimming)\b/i,
    questions: [
      { id: 'yard_extent', detail: 'Size of the area or number of plants included in the described work', question: 'About how much of the yard needs work?', known: /\b\d[\d,.]*\s*(?:sq\.?\s*ft\.?|square feet|acres?)\b/i },
      { id: 'yard_disposal', detail: 'Whether hauling clippings or debris is part of a trimming or cleanup job', question: 'Should the quote include hauling away the debris?' },
    ],
  },
  {
    match: /\b(?:moving (?:service|help|company)|movers?|move (?:a|my|our) (?:couch|piano|apartment))\b/i,
    questions: [
      { id: 'move_inventory', detail: 'What needs moving or the size of the move if the load is unclear', question: 'What items need to be moved?' },
      { id: 'move_access', detail: 'Stairs or elevator access at pickup or delivery if either would affect the move', question: 'Are there stairs at pickup or drop-off?' },
    ],
  },
  {
    match: /\b(?:handrail|ceiling fan|toilet|sink|faucet|dishwasher)\b/i,
    questions: [
      { id: 'fixture_supply', detail: 'Whether the customer has the replacement fixture for an installation or replacement job', question: 'Do you already have the replacement, or should the quote include supplying it?' },
      { id: 'fixture_existing', detail: 'Whether an installation uses the existing mounting location or connections, when that distinction affects the work', question: 'Will the replacement go in the same spot?' },
    ],
  },
];

const SCOPE: QuoteQuestion = {
  id: 'scope',
  detail: 'What work the customer needs within the selected service, only if neither the post nor the notes describes a specific task',
  question: 'Could you tell me a little more about the work you need?',
};

const REPAIR_QUESTIONS: QuoteQuestion[] = [
  { id: 'repair_symptom', detail: 'Specific symptom needed to estimate the repair, absent from both the post and notes', question: 'What problem are you seeing with it?' },
  { id: 'repair_item', detail: 'Make and model for an appliance or system repair when it influences troubleshooting or part costs', question: 'What make and model is it?' },
];

export function quoteQuestions(service: string, post: string, notes: string): QuoteQuestion[] {
  const facts = `${post}\n${notes}`;
  // Match the recorded service first. Broad tags such as handyman fall back to the job text.
  const job = SPECIALTY_JOBS.find(({ match }) => match.test(service))
    ?? SPECIALTY_JOBS.find(({ match }) => match.test(facts))
    ?? JOB_TYPES.find(({ match }) => match.test(service))
    ?? JOB_TYPES.find(({ match }) => match.test(facts));
  const isEquipmentRepair = /\b(?:appliance|dryer|washer|dishwasher|refrigerator|oven|hvac|furnace|garage door|air conditioner)\b/i
    .test(`${service}\n${facts}`) && /\b(?:repair|broken|fault|fix|stopped|not working)\b/i.test(`${service}\n${facts}`);
  const candidates = job?.questions ?? (isEquipmentRepair ? REPAIR_QUESTIONS : []);
  return [SCOPE, ...candidates.filter(({ known }) => !known?.test(facts))];
}

export function selectQuoteQuestions(
  menu: QuoteQuestion[],
  assessments: unknown,
): string[] {
  if (!Array.isArray(assessments)) throw new Error('Invalid quote assessment');
  const decisions = new Map<string, string>();
  for (const item of assessments) {
    if (typeof item?.id !== 'string' || typeof item.state !== 'string') continue;
    decisions.set(item.id, decisions.has(item.id) ? 'uncertain' : item.state);
  }
  const scope = menu.find(({ id }) => id === 'scope');
  if (scope && decisions.get(scope.id) === 'needed') return [scope.question];
  return menu.filter(({ id }) => id !== 'scope' && decisions.get(id) === 'needed')
    .slice(0, 2)
    .map(({ question }) => question);
}
