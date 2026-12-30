# Optional Supabase & Production Integrations Setup

ClientRank is designed to run cleanly **out of the box** against the base schema in `supabase/migrations/20261228193000_clientrank_schema.sql`. You do not need to modify any database tables to use every feature in the app.

---

## 1. How Out-of-the-Box Storage Works

By default (`VITE_SUPABASE_EXTENDED_SCHEMA` unset or `false`):

1. **`filterDbPayload()` in `src/lib/store.ts`** strips any extended fields not present in the base `20261228193000_clientrank_schema.sql` columns (`DB_BASE_COLUMNS`) before sending `insert`, `update`, or `upsert` requests to Supabase, preventing PostgREST schema-cache errors.
2. **`src/lib/local-ext.ts`** persists extended workspace metadata cleanly in browser `localStorage` (`clientrank.ext.v1.<workspaceId>`) and hydrates it back onto workspace rows when loading:
   - `clients.referrals` (manual referral counts)
   - `projects.completed_at` and `projects.depends_on_project_id`
   - `tasks.depends_on_task_id`
   - `score_settings.w_headache`, `w_speed`, `w_referrals` (plus selected preset)
   - Project expenses (`projectExpenses`), invoice minor-unit/discount/late-fee/void-reissue metadata (`invoiceMeta`, `itemUnitPriceCents`, `paymentCents`)
   - Vacation reminder pause toggle (`pauseRemindersDuringLeave`), `priceRiseScenarios`, `depositRules` defaults, `paymentFeeDetails`, `caseStudyMeta`, and `lastCsvBatch`
   - Separate feature-specific `localStorage` keys: reminder ladder templates (`clientrank:reminder-ladder:<workspaceId>`), deposit advisor rules (`clientrank.advisors.deposit_settings.v1`), fee leak comparison routes (`clientrank.tools.feeRoutes.<workspaceId>`), forecast stage probabilities & outreach drafts (`clientrank:forecast-stages:<workspaceId>`, `clientrank:outreach-drafts:<workspaceId>`), and Friday review reminder preferences (`clientrank:friday-review-reminder`)
3. **User-private Burnout Meter** (`clientrank.private.burnout.v1.<userId>`) and **public Case Study snapshots** (`clientrank.public_case_studies.v1.<shareToken>`) are intentionally kept in isolated storage keys (`burnout` is never synced to shared workspace tables so agency admins cannot read an individual member's private burnout logs).

---

## 2. Optional Extended Supabase Schema (Multi-Device Sync)

If you want extended columns and tables persisted directly in Postgres across devices/browsers:

> **Important (`AGENTS.md`)**: Because this repository is connected to Lovable, **do not** add or edit files under `supabase/migrations/` or `drizzle/` manually in git. Instead, ask **Lovable** to apply the migration, or run the SQL below in the **Supabase Dashboard -> SQL Editor**.

### Optional SQL Additions

```sql
-- 1. Extended columns on existing tables
alter table public.clients
  add column if not exists referrals int not null default 0 check (referrals >= 0);

alter table public.projects
  add column if not exists completed_at date,
  add column if not exists depends_on_project_id uuid;

alter table public.tasks
  add column if not exists depends_on_task_id uuid;

alter table public.score_settings
  add column if not exists w_headache numeric(4,1) not null default 6 check (w_headache between 0 and 10),
  add column if not exists w_speed numeric(4,1) not null default 3 check (w_speed between 0 and 10),
  add column if not exists w_referrals numeric(4,1) not null default 1 check (w_referrals between 0 and 10);

-- 2. Optional per-project expenses table (isolated by workspace_id + RLS)
create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces (id) on delete cascade,
  project_id uuid not null,
  description text not null check (char_length(description) between 1 and 240),
  amount_cents bigint not null check (amount_cents >= 0),
  currency text not null default 'USD',
  incurred_on date not null default current_date,
  created_at timestamptz not null default now(),
  foreign key (project_id, workspace_id) references public.projects (id, workspace_id) on delete cascade
);

alter table public.expenses enable row level security;

create policy "Workspace members read" on public.expenses
  for select to authenticated using ((select public.is_workspace_member(workspace_id)));
create policy "Workspace members insert" on public.expenses
  for insert to authenticated with check ((select public.is_workspace_member(workspace_id)));
create policy "Workspace members update" on public.expenses
  for update to authenticated using ((select public.is_workspace_member(workspace_id)))
  with check ((select public.is_workspace_member(workspace_id)));
create policy "Workspace members delete" on public.expenses
  for delete to authenticated using ((select public.is_workspace_member(workspace_id)));

grant select, insert, update, delete on public.expenses to authenticated;
revoke all on public.expenses from anon;
create index if not exists expenses_workspace_id_idx on public.expenses (workspace_id);
```

### Enable the Frontend Flag

Once the SQL above is applied to your Supabase project, set the following environment variable in your deployment environment (or local `.env` — never commit secrets to git):

```env
VITE_SUPABASE_EXTENDED_SCHEMA=true
```

---

## 3. Optional Future Server Integrations

ClientRank currently provides local/browser fallbacks for AI, email, and billing so there are zero dead stubs or exposed API keys in client code:

- **Supabase Edge Functions (AI & Voice Transcription)**
  - Voice invoicing currently uses browser Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`) plus manual transcript parsing, and Contract Red-Flag Reader runs deterministic clause matching locally.
  - To add hosted transcription (e.g., Whisper / Cohere Transcribe 2) or AI drafting, deploy a Supabase Edge Function, store provider keys as Supabase Secrets (never `VITE_*` browser env vars), enforce per-workspace rate limits and `ai_usage` quotas, and require explicit user confirmation before saving money or sending messages (`docs/SPEC.md` §0 rule 6).
- **Transactional Email Provider (Invoice Reminders)**
  - The Polite Invoice Reminder Ladder currently previews drafts and provides a one-click copy-email / `mailto:` fallback (auto-stopping when an invoice is paid).
  - To send automated reminder emails, connect an email provider (e.g., Resend or Postmark) inside a scheduled Supabase Edge Function, verify sender domain SPF/DKIM, and include unsubscribe links + postal address on any marketing emails (`docs/SPEC.md` §11).
- **Merchant-of-Record Subscription Billing**
  - Plan tiers (`free`, `solo`, `agency`) and limits are defined in `src/lib/plans.ts`.
  - When enabling paid upgrades, integrate a Merchant of Record (such as Dodo Payments, Paddle, Polar, or Creem) behind a server-side billing adapter, verify webhook signatures in an Edge Function, store processed event IDs in a `webhooks_seen` table for idempotency, and never expose billing secret keys to browser code.
