-- Add post_text and job_context columns to initial_leads
alter table public.initial_leads
  add column if not exists post_text text not null default '',
  add column if not exists job_context text not null default '';
