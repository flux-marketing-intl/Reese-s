-- Add phone validation status, confidence, and timestamp to initial_leads
alter table public.initial_leads
  add column if not exists phone_active boolean,
  add column if not exists phone_confidence text not null default '',
  add column if not exists phone_checked_at timestamptz;
