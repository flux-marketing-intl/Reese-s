const MAX_BUSINESSES = 50;

interface Business {
  business_name: string;
  phone_number: string;
  location: string;
  services: string;
  business_link: string;
}

function field(value: unknown, label: string, max: number, required = false): string {
  if (value == null && !required) return '';
  if (typeof value !== 'string') throw new Error(`${label} must be text`);
  const text = value.trim();
  if (required && !text) throw new Error(`${label} is required`);
  if (text.length > max || text.includes('\0')) throw new Error(`${label} is invalid or too long`);
  return text;
}

function businessLink(value: unknown): string {
  const text = field(value, 'Business link', 2048, true);
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error('Business link must be a valid HTTP or HTTPS URL');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('Business link must be a valid HTTP or HTTPS URL');
  }
  url.hash = '';
  return field(url.href, 'Business link', 2048, true);
}

function serviceText(value: unknown): string {
  if (!Array.isArray(value)) return field(value, 'Services', 1000);
  if (value.length > 40) throw new Error('Provide at most 40 services');
  const labels = value.map((label) => field(label, 'Service', 120, true));
  const unique = new Map(labels.map((label) => [label.toLowerCase(), label]));
  return field([...unique.values()].join(', '), 'Services', 1000);
}

export function parseBusinesses(payload: unknown): Business[] {
  const items = (payload as { businesses?: unknown } | null)?.businesses;
  if (!Array.isArray(items) || items.length < 1 || items.length > MAX_BUSINESSES) {
    throw new Error(`Provide between 1 and ${MAX_BUSINESSES} businesses`);
  }

  const byLink = new Map<string, Business>();
  for (const [index, item] of items.entries()) {
    try {
      if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Expected an object');
      const link = businessLink(item.business_link);
      const business: Business = {
        business_name: field(item.business_name, 'Business name', 240, true),
        phone_number: field(item.phone_number, 'Phone number', 48),
        location: field(item.location, 'Location', 240),
        services: serviceText(item.services),
        business_link: link,
      };
      const previous = byLink.get(link);
      if (previous) {
        previous.phone_number ||= business.phone_number;
        previous.location ||= business.location;
        previous.services ||= business.services;
      } else {
        byLink.set(link, business);
      }
    } catch (error) {
      throw new Error(`Business ${index + 1}. ${(error as Error).message}`);
    }
  }
  return [...byLink.values()];
}
