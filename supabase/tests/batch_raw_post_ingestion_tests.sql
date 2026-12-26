begin;

do $$
declare
  token text := replace(gen_random_uuid()::text, '-', '');
  base jsonb;
  original_url text;
  canonical_retry_url text;
  details_match_url text;
  distinct_url text;
  response jsonb;
  original_id bigint;
begin
  original_url := 'https://nextdoor.com/p/BatchTest' || token || '?view=detail';
  canonical_retry_url := 'https://www.nextdoor.com/p/BatchTest' || token || '?view=feed';
  details_match_url := 'https://example.invalid/batch-test/details-' || token;
  distinct_url := 'https://example.invalid/batch-test/remaining-' || token;
  base := jsonb_build_object(
    'name', 'Batch ingestion fixture',
    'area', 'Fixture test area',
    'account', 'Batch regression ' || token,
    'account_area', 'Fixture account area',
    'posted_at', '2026-12-01T10:00:00Z',
    'post_text', 'Batch ingestion fixture text used for exact details matching.'
  );

  select jsonb_agg(to_jsonb(r) order by item_index) into response
  from public.ingest_raw_post_batch(jsonb_build_array(
    base || jsonb_build_object('post_link', original_url),
    base || jsonb_build_object('post_link', canonical_retry_url, 'post_text', 'Same canonical post'),
    base || jsonb_build_object('post_link', details_match_url),
    base || jsonb_build_object('post_link', distinct_url || '/invalid', 'posted_at', 'invalid timestamp'),
    base || jsonb_build_object('post_link', distinct_url, 'post_text', 'A different valid post in the same batch'),
    base || jsonb_build_object('post_link', original_url)
  )) as r;

  assert jsonb_array_length(response) = 6, 'Each post must get an outcome';
  assert response #>> '{0,status}' = 'inserted' and not (response #>> '{0,duplicate_detected}')::boolean;
  assert response #>> '{1,status}' = 'inserted' and (response #>> '{1,duplicate_detected}')::boolean;
  assert response #>> '{2,status}' = 'inserted' and (response #>> '{2,duplicate_detected}')::boolean;
  assert response #>> '{3,status}' = 'invalid', 'An invalid row must not roll back its neighbors';
  assert response #>> '{4,status}' = 'inserted' and not (response #>> '{4,duplicate_detected}')::boolean;
  assert response #>> '{5,status}' = 'already_received', 'An exact retry must not insert anything';

  select id into strict original_id from public.raw_posts where post_link = original_url;
  assert (select count(*) from public.raw_posts
    where post_link in (canonical_retry_url, details_match_url) and duplicate_of_post_id = original_id
      and section = 'Duplicate') = 2, 'Canonical and details duplicates must point to the first saved post';

  select jsonb_agg(to_jsonb(r) order by item_index) into response
  from public.ingest_raw_post_batch(jsonb_build_array(
    base || jsonb_build_object('post_link', original_url),
    base || jsonb_build_object('post_link', canonical_retry_url)
  )) as r;

  assert response #>> '{0,status}' = 'already_received' and not (response #>> '{0,duplicate_detected}')::boolean;
  assert response #>> '{1,status}' = 'already_received' and (response #>> '{1,duplicate_detected}')::boolean;
  assert (select count(*) from public.raw_posts where post_link in (original_url, canonical_retry_url)) = 2;
end;
$$;

rollback;

