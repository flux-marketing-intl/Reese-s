-- Clear stale seeded included_keywords (extension supplies included_keyword directly)
update public.settings
   set included_keywords = '{}'::text[]
 where id = 1;
