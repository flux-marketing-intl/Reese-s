-- Explicit least-privilege grants for authenticated role (RLS enforces row & role rules)
grant usage on schema public to authenticated;

grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.user_roles to authenticated;
grant select, insert, update, delete on public.raw_posts to authenticated;
grant select on public.raw_post_ai_claims to authenticated;
grant select, insert, update, delete on public.initial_leads to authenticated;
grant select on public.lead_status_history to authenticated;
grant select, insert, update, delete on public.technicians to authenticated;
grant select, insert, update on public.settings to authenticated;
grant select, insert on public.activity_log to authenticated;

grant usage, select on all sequences in schema public to authenticated;

revoke execute on function public.get_raw_post_summary(text) from public, anon;
revoke execute on function public.get_raw_post_filter_options() from public, anon;
revoke execute on function public.get_initial_lead_status_counts() from public, anon;
revoke execute on function public.get_technician_filter_options() from public, anon;
revoke execute on function public.search_global(text) from public, anon;

grant execute on function public.get_raw_post_summary(text) to authenticated;
grant execute on function public.get_raw_post_filter_options() to authenticated;
grant execute on function public.get_initial_lead_status_counts() to authenticated;
grant execute on function public.get_technician_filter_options() to authenticated;
grant execute on function public.search_global(text) to authenticated;
