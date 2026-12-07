-- Canonicalizer SQL test cases
select
  input_url,
  public.canonical_post_link(input_url) as canonical_link,
  public.canonical_post_id(input_url) as canonical_id
from (
  values
    ('https://www.nextdoor.com/p/AbC123/?utm_source=share'),
    ('http://nextdoor.com/p/AbC123#comments'),
    ('https://nextdoor.com/p/AbC123?ref=feed&x=1/'),
    ('https://nextdoor.com/p/XyZ789'),
    ('not a url'),
    (''),
    (null::text)
) as cases(input_url);

-- Normalization check
select
  public.normalize_post_text('  Austin   Scout, 01!! ') as normalized_sample;
