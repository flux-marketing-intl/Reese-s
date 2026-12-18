-- Reverse Qualified posts with full customer names that were auto-moved to
-- 'Number Not Found' by 'System (AI · no phone in post)' before adding the
-- incomplete-name condition (e.g. single word or last initial like "Adam D.").

with full_name_check as (
  select
    id,
    regexp_split_to_array(
      btrim(regexp_replace(coalesce(name, ''), '\([^)]*\)', ' ', 'g')),
      '\s+'
    ) as tokens
  from public.raw_posts
  where section = 'Number Not Found'
    and section_changed_by_name = 'System (AI · no phone in post)'
),
classified as (
  select
    id,
    case
      when array_length(tokens, 1) > 1
       and regexp_replace(tokens[array_length(tokens, 1)], '[^A-Za-z]', '', 'g') ~* '^(jr|sr|ii|iii|iv|v|phd|md|dds|esq)$'
      then tokens[1 : array_length(tokens, 1) - 1]
      else tokens
    end as clean_tokens
  from full_name_check
)
update public.raw_posts rp
   set section = 'All Posts',
       section_changed_by_name = 'System (AI routing fix)'
  from classified c
 where rp.id = c.id
   and coalesce(array_length(c.clean_tokens, 1), 0) >= 2
   and length(regexp_replace(c.clean_tokens[array_length(c.clean_tokens, 1)], '[^A-Za-z]', '', 'g')) >= 2;
