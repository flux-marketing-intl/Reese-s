-- Harden security definer privileges & add missing FK index on settings
create index if not exists settings_updated_by_idx on public.settings (updated_by);

revoke execute on function public.log_initial_lead_status_change() from public, anon, authenticated;
revoke execute on function public.track_technician_remarks_editor() from public, anon, authenticated;
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
revoke execute on function public.is_team_member() from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated;
grant execute on function public.is_team_member() to authenticated;
