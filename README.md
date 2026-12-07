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

Apply migrations to a linked Supabase project with:

```bash
supabase link --project-ref <your-project-ref>
supabase db push
```

## Edge Functions & Secrets

Edge functions live in `supabase/functions/`:

- `admin-users`: Admin-only user creation, password updates, role changes, account deactivation/reactivation, and ingestion API key rotation. (`verify_jwt: true`)
- `ingest-raw-post`: Chrome extension ingestion endpoint authenticated via `x-api-key` header. Idempotent on `post_link` and computes `included_keyword` server-side when omitted. (`verify_jwt: false`)
- `classify-raw-posts`: Batched (10 per request, max 50 per run) OpenAI classification with strict JSON schema validation, concurrency claims (`raw_post_ai_claims`), per-batch persistence, and activity logging. (`verify_jwt: true`)

Deploy all functions:

```bash
supabase functions deploy admin-users
supabase functions deploy ingest-raw-post --no-verify-jwt
supabase functions deploy classify-raw-posts
```

Set required Edge Function secrets:

```bash
supabase secrets set OPENAI_API_KEY=sk-...
```

(`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are automatically injected into Supabase Edge Functions.)

## Seeded Accounts & Sample Data

For initial sign-in on this environment (change passwords immediately after signing in):

- **Admin**: `admin@reeses.app` / `ReesesAdmin!2026`
- **Lead Updater (sample)**: `updater@reeses.app` / `ReesesUpdater!2026`

To remove seeded sample rows before production use, run:

```sql
truncate table public.lead_status_history, public.initial_leads, public.raw_post_ai_claims, public.raw_posts, public.technicians, public.activity_log restart identity;
```

## Deploying as a Static Site (Vercel / Netlify)

- **Build command**: `npm run build`
- **Output directory**: `dist`
- **SPA Routing**: Included via `vercel.json` (Vercel) and `public/_redirects` (Netlify).
- **Supabase Auth**: In Supabase Dashboard → Authentication → Providers → Email, disable public sign-ups ("Allow new users to sign up" OFF) and enable Leaked Password Protection under Password Security.
