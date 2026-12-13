-- Store TruePeopleSearch (Apify) wireless phone lookup results directly on raw_posts
alter table public.raw_posts
  add column if not exists phone_lookup_status text not null default 'idle'
    check (phone_lookup_status in ('idle', 'found', 'not_found', 'error')),
  add column if not exists phone_lookup_results jsonb not null default '[]'::jsonb,
  add column if not exists phone_lookup_at timestamptz,
  add column if not exists phone_lookup_error text;
