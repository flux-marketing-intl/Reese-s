/**
 * US-only phone handling for Quick Chat. Mirrors public.chat_normalize_us_phone in
 * supabase/migrations/20261211010000_quick_chat.sql: NANP numbers whose area code and
 * exchange start with 2-9, with or without a leading 1. Everything else is rejected.
 */
export function normalizeUsPhone(value: string | null | undefined): string | null {
  const digits = (value ?? '').replace(/\D/g, '');
  if (/^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return `+1${digits}`;
  if (/^1[2-9]\d{2}[2-9]\d{6}$/.test(digits)) return `+${digits}`;
  return null;
}

/** "+15125550199" -> "(512) 555-0199"; anything else is returned unchanged. */
export function formatUsPhoneDisplay(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}
