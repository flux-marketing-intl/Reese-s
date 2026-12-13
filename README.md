# Reese's — Lead Operations

Internal lead-operations web application built with Vite, React, TypeScript, Tailwind CSS, TanStack Table/Virtual/Query, Radix UI primitives, and Supabase (Postgres, Auth, RLS, Edge Functions, Realtime).

## Environment Variables

Create `.env.local` for local development or configure these variables in Vercel / Netlify:

```env
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_ANON_KEY=your-supabase-publishable-or-anon-key
```

> Never put `SUPABASE_SERVICE_ROLE_KEY` or `OPENAI_API_KEY` in client (`VITE_*`) environment variables.

## Local Development

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
```

## Database Setup & Migrations

Migrations live in `supabase/migrations/`:

1. `20261206190000_init_reeses_schema.sql` — Tables (`profiles`, `user_roles`, `raw_posts`, `raw_post_ai_claims`, `initial_leads`, `lead_status_history`, `technicians`, `settings`, `activity_log`), indexes, triggers, count/search RPCs, RLS policies, and Realtime publication.
2. `20261206191000_move_rls_helpers_to_private.sql` — Moves security-definer `has_role` and `is_team_member` helpers into the non-exposed `private` schema.
3. `20261206192500_grant_authenticated_table_privileges.sql` — Explicit least-privilege `GRANT` statements for `authenticated`.
4. `20261206193000_grant_service_role_privileges.sql` — Full privileges for `service_role` used inside Edge Functions.
5. `20261206194000_duplicate_phone_rpc.sql` — Digit-normalized duplicate phone lookup RPC (`find_duplicate_lead_by_phone`).
6. `20261208003000_raw_posts_canonicalizer.sql` – `20261208005000_raw_post_section_history.sql` — Canonical post link/ID normalization, duplicate detection fields/RPCs, and raw post section movement history.
7. `20261208010000_ai_check_and_auto_mode.sql` – `20261208011500_fix_service_role_cron_rpc_security_definer.sql` — Pending count & atomic batch-claiming RPCs, server-side Auto AI settings/status helpers, `pg_cron` + `pg_net` schedule (`reeses-auto-ai-classify`), Vault secret (`ai_cron_secret`), and `service_role` RPC security-definer wrappers.
8. `20261208150000_remove_daily_cap_and_add_ai_auto_runs.sql` — Removes the old daily limit column/check from `settings`, adds `public.ai_auto_runs` ledger + admin RLS, stale-run sweeping (4-minute timeout -> `'stale'`), overlap check against active `'started'` runs, and 14-day retention cleanup.
9. `20261211160000_browser_profiles_and_map.sql` — Adds `public.browser_profiles` (ixBrowser profile directory, priority tiers, area coordinates, PKT launch tracking) and `public.browser_profile_performance` RPC.
10. `20261213180000_raw_posts_phone_lookup.sql` — Adds `phone_lookup_status`, `phone_lookup_results`, `phone_lookup_at`, and `phone_lookup_error` columns on `public.raw_posts` for TruePeopleSearch wireless lookup results.
11. `20261213190000_edge_rate_limits.sql` — Adds `private.edge_rate_limits` and `public.check_edge_rate_limit` (`service_role` only) for global Edge Function rate limiting.

Apply migrations to a linked Supabase project with:

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

## Edge Functions & Secrets

Edge functions live in `supabase/functions/`:

- `admin-users`: Admin-only user creation, password updates, role changes, account deactivation/reactivation, and ingestion API key rotation. (`verify_jwt: true`)
- `ingest-raw-post`: Chrome extension ingestion endpoint authenticated via `x-api-key` header. Idempotent on `post_link` and computes `included_keyword` server-side when omitted. (`verify_jwt: false`)
- `classify-raw-posts`: Batched (10 per request, max 50 per run) OpenAI classification supporting both explicit `postIds` and atomic `mode: 'next_pending'` selection/claiming, with strict JSON schema validation and per-batch persistence. (`verify_jwt: true`)
- `classify-raw-posts-auto`: Server-side scheduled AI classification worker invoked by `pg_cron` + `pg_net` and authenticated solely via `x-cron-secret` checked in constant time against Vault (`ai_cron_secret`), with overlap protection, `ai_auto_runs` ledger + stale run detection, and a 5-failure circuit breaker. (`verify_jwt: false`)
- `apify-phone-lookup`: Looks up Wireless phone numbers and last-reported dates for `Qualified` raw posts via Apify (`clearpath/truepeoplesearch-scraper` by default, overrideable via `APIFY_ACTOR_ID`) using `APIFY_TOKEN`, moving 0-match posts automatically to `Number Not Found`. (`verify_jwt: true`)

Deploy all functions:

```bash
supabase functions deploy admin-users
supabase functions deploy ingest-raw-post --no-verify-jwt
supabase functions deploy classify-raw-posts
supabase functions deploy classify-raw-posts-auto --no-verify-jwt
supabase functions deploy apify-phone-lookup
```

> Redeploy `classify-raw-posts` and `classify-raw-posts-auto` after modifying `supabase/functions/_shared/ai-classifier.ts`.

### Server-side Auto AI Setup (`pg_cron` + `pg_net`)

1. Ensure the `pg_cron` and `pg_net` Postgres extensions are enabled (`20261208010000_ai_check_and_auto_mode.sql` enables them).
2. Confirm a random shared secret named `ai_cron_secret` exists in Supabase Vault (`vault.secrets`). Migration `20261208010000_ai_check_and_auto_mode.sql` generates one automatically if absent.
3. If deploying to a different Supabase project ref, update the Edge Function URL in `private.dispatch_auto_ai_classification(boolean)` to match `https://<your-project-ref>.supabase.co/functions/v1/classify-raw-posts-auto`.
4. Set `OPENAI_API_KEY` in Edge Function secrets, open **Settings → AI Classification** as an admin, toggle **Enable automatic classification**, choose interval and batch size, and click **Save Configuration**. Use **Run now** to test immediately.

Set required Edge Function secrets:

```bash
supabase secrets set OPENAI_API_KEY=sk-...
supabase secrets set APIFY_TOKEN=apify_api_...
supabase secrets set ALLOWED_ORIGINS=https://your-app.vercel.app
# Optional: override actor slug (defaults to clearpath~truepeoplesearch-scraper)
# supabase secrets set APIFY_ACTOR_ID=memo23/truepeoplesearch-people-search-scraper
# Optional: restrict Chrome extension IDs allowed to call ingest-raw-post via CORS
# supabase secrets set ALLOWED_EXTENSION_IDS=abcdefghijklmnopqrstuvwxyzabcdef
```

(`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are automatically injected into Supabase Edge Functions.)

## Creating the First Admin

> **Security notice:** Credentials that were previously published in this repository's git history must be treated as compromised. Rotate them in Supabase.

Create the initial administrator without storing any passwords in the repository:

1. In **Supabase Dashboard → Authentication → Users**, click **Add user** and create an account using the owner's email and a strong password chosen by the owner. Copy the created user's UUID.
2. Run this SQL in **Supabase Dashboard → SQL Editor** using placeholders for the new user:

```sql
insert into public.profiles (id, full_name, email, is_active)
values ('<USER_UUID>', '<ADMIN_NAME>', '<ADMIN_EMAIL>', true)
on conflict (id) do update
  set full_name = excluded.full_name,
      email = excluded.email,
      is_active = true;

insert into public.user_roles (user_id, role)
values ('<USER_UUID>', 'admin')
on conflict (user_id) do update
  set role = 'admin';
```

3. Sign in to the app and update your password or invite Lead Updaters from **Settings → Users**.

To remove seeded sample rows before production use, run:

```sql
truncate table public.lead_status_history, public.initial_leads, public.raw_post_ai_claims, public.raw_posts, public.technicians, public.activity_log restart identity;
```

## ixBrowser Bridge (Local Profile Launcher)

The **Browser Profiles** page launches and closes local ixBrowser profiles over HTTPS via a lightweight zero-dependency localhost bridge (`tools/ixbrowser-bridge`, listening on `http://127.0.0.1:27843` and forwarding to ixBrowser OpenAPI on `http://127.0.0.1:53200/api/v2/*`):

- Team members can click **Download Bridge** directly on `/browser-profiles` to download `ixbrowser-bridge.zip`, extract it, and run `start.bat` (or `install.bat` once on Windows startup).
- Requires **Node.js 18+** and **ixBrowser** running locally with its API enabled on port `53200`.
- Daily **Launched Today** counts, midnight rollover timers, and **Profile Performance** presets run in **PKT (`Asia/Karachi`)**.

## Deploying as a Static Site (Vercel / Netlify)

- **Build command**: `npm run build`
- **Output directory**: `dist`
- **SPA Routing**: Included via `vercel.json` (Vercel) and `public/_redirects` (Netlify).
- **Supabase Auth**: In Supabase Dashboard → Authentication → Providers → Email, disable public sign-ups ("Allow new users to sign up" OFF) and enable Leaked Password Protection under Password Security.
