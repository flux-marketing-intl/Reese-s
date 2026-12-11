-- Switch public.browser_profile_performance to SECURITY INVOKER so RLS on
-- browser_profiles, raw_posts, and initial_leads governs caller access directly
-- (eliminates Supabase lint 0029_authenticated_security_definer_function_executable).
alter function public.browser_profile_performance(timestamptz, timestamptz)
  security invoker;
