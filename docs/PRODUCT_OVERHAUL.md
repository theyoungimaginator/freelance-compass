# ClientRank — Product Overhaul & Antigravity Page Prompts

**Prepared:** 30 December 2026  
**Repository reviewed:** `theyoungimaginator/freelance-compass`  
**Reviewed branch/commit:** `main` at `2b2d4507200679a76405ca59585bd2f187fe6633`  
**Purpose:** Turn the existing ClientRank codebase into a credible, useful $12–$39/month SaaS for freelancers and small agencies—not a cosmetic dashboard redesign.

---

## 1. Product decision: what ClientRank should become

### The product to build

**ClientRank is the client-profitability and cash-flow command centre for independent service businesses.**

Its job is to help a freelancer answer five questions with evidence:

1. Which clients are actually profitable after all the time and costs they consume?
2. Which invoices and clients need attention so I get paid sooner?
3. Which projects are becoming unprofitable because of revisions, scope creep, waiting or underpricing?
4. How much work and income do I realistically have over the next eight weeks?
5. What can I safely pay myself without pretending unpaid invoices are cash?

Do not try to beat Bonsai, HoneyBook, Dubsado, FreshBooks and Clockify by rebuilding every feature they offer. That is an enormous scope and a weak solo-founder position. ClientRank's differentiator should be the connection between **client behaviour → actual project economics → collection risk → cash-flow decisions**.

The product promise in `docs/SPEC.md` is good and should remain the organising principle:

> Know who is worth it, get paid, and never run dry.

A more concrete one-line explanation for marketing:

> See which clients make you money, spot payment and scope problems early, and know what your next eight weeks look like.

### The value loop

Every major area must feed one coherent loop:

`Client → Project → Time + expenses + revisions + waiting → Invoice → Payment → Client profitability → Forecast → Recommended next action`

If a user enters time on a project, their real hourly rate should change. If an invoice becomes overdue, the client payment behaviour and Today list should update. If a project is put on hold because the client owes feedback, the timeline and forecast should adjust. If a payment arrives, invoice due, salary calculations and collection reminders should update. Avoid isolated tools that do not share the same underlying records.

### Pricing recommendation (a hypothesis to test)

Keep the current published price hypotheses while making the value real:

| Plan | Price | What the user is paying for | What must be true before charging |
|---|---:|---|---|
| Free | $0 | Up to 3 clients, core score, basic client/project/invoice records, basic PDF/export | The core workflow works and data export/account deletion work |
| Pro | $12/month or $108/year | Unlimited clients, complete client economics, score history, cash-flow forecast, salary planning, CSV import, advanced collection workflows and useful reports | Data syncs across devices; the paid benefits are enforced server-side; actual subscription billing exists |
| Agency | $39/month, 5 seats then $8/seat | Everything in Pro plus team assignments, member-level permissions, team reports, margin by person/project and audit trail | Roles, assignment scoping, team reporting and 5-seat limits are real—not just plan copy |

Do not sell Agency as a finished team plan until team roles and assigned-client access are genuinely implemented and tested. Do not call a manual `payment_link` a payment integration. Do not show an enabled Upgrade button unless a real checkout and subscription lifecycle exists.

The current `src/lib/plans.ts` explicitly says billing is a placeholder. Treat merchant-of-record selection and India-based seller eligibility as a separate verified implementation task. Do not hardcode a payment provider before checking its current onboarding, country, payout, tax and webhook requirements.

---

## 2. What exists in the repository now (source audit)

I inspected `docs/SPEC.md`, `docs/UI.md`, `docs/SUPABASE_OPTIONAL_SETUP.md`, the latest route tree, the app shell, key page files and the core scoring/metrics/store modules at the commit above.

### Current routes

| Route | Main source file | Current implementation seen in source | Main improvement needed |
|---|---|---|---|
| `/` | `src/routes/index.tsx` | Live score demo, sample/own demo clients, pricing/FAQ | Better conversion story; show the real product loop and honest screenshots/results |
| `/auth` | `src/routes/auth.tsx` | Sign in, sign up and forgot-password modes | Clear states, polished UX, redirect and error handling, accessibility |
| `/reset-password` | `src/routes/reset-password.tsx` | Password reset route exists | Verify complete recovery flow and edge cases |
| `/app/today` | `src/routes/app.today.tsx` | Overdue, due-soon, total owed and score drops, reminder preview | Turn dashboard into a prioritised daily action queue; include project and dry-spell risks |
| `/app/clients` | `src/routes/app.clients.index.tsx` | Ranked clients, score weights, add-client flow, CSV import and import undo | Better decision support, filters, sorting, table UX and transparent score confidence |
| `/app/clients/$clientId` | `src/routes/app.clients.$clientId.tsx` | Score breakdown, timeline, projects, invoices, headache log and referral editing | Show full client economics and give a useful next action |
| `/app/projects` | `src/routes/app.projects.tsx` | Project list/detail, tasks, timer, manual time, expenses, revisions and waiting periods | Make project profitability and waiting-state workflow first-class; ensure persistence |
| `/app/invoices` | `src/routes/app.invoices.index.tsx` | Invoice list, create, PDF download, locked/sent state | Collections dashboard, filters, ageing and actionable invoice workflows |
| `/app/invoices/$invoiceId` | `src/routes/app.invoices.$invoiceId.tsx` | Draft editor, minor-unit totals, reminders, deposit advisor, void/reissue, payment recording | Make lifecycle, partial payments, audit trail and reminder actions foolproof |
| `/i/$token` | `src/routes/i.$token.tsx` | Public invoice via `get_public_invoice` RPC; PDF/print and optional payment link | Improve client trust and verify public data is strictly scoped |
| `/app/forecast` | `src/routes/app.forecast.tsx` | Eight-week booked + weighted pipeline forecast, stage probabilities, warm outreach drafts | Explain assumptions and uncertainty; improve forecast interaction and durable storage |
| `/app/salary` | `src/routes/app.salary.tsx` | Salary, safe-to-spend, buffer, runway, received-only history | Clearer cash model, buffer activity and early-estimate UX |
| `/app/review` | `src/routes/app.review.tsx` | Friday review blocks, snoozing and reminder preference | Better task completion semantics and honest reminder behaviour |
| `/app/tools` | `src/routes/app.tools.tsx` | Seven deterministic tools: fees, income goal, price rise, vacation, contract reader, burnout, case studies | Reduce tab overload; make tool results traceable and persistent; fix share workflow |
| `/app/settings` | `src/routes/app.settings.tsx` | Profile, workspace, currency, payment link, plan display, data export and delete | Billing, plan limits, durable preferences and clear account controls |
| `/cs/$token` | `src/routes/cs.$token.tsx` | Public case-study approval page | Current storage model makes external approval links unreliable; server-backed flow needed |
| `/terms`, `/privacy` | `src/routes/terms.tsx`, `src/routes/privacy.tsx` | Public legal pages exist | Verify every statement matches actual data and integrations |

The shell in `src/components/app-shell.tsx` currently exposes Today, Clients, Projects, Invoices, Forecast, Salary, Review, Tools (flagged) and Settings. Mobile has a four-item bottom navigation and a menu sheet.

### Important engineering/product issues to address before claiming this is a paid SaaS

1. **Browser-local extended data.** `docs/SUPABASE_OPTIONAL_SETUP.md` says that, with `VITE_SUPABASE_EXTENDED_SCHEMA` unset/false (the default), extended fields are saved in `localStorage`. This includes referrals, project completion/dependencies, task dependencies, extra score weights, project expenses, invoice cents/discount/late-fee/void-reissue metadata, deposit rules, reminder templates, lead stage probabilities, outreach drafts, fee routes, some payment-fee details, review preferences/snoozes, vacation reminder pause, private burnout entries and public case-study snapshots. This means some information will not follow the user to a second browser/device and may be lost when browser storage is cleared. A paid SaaS must not rely on browser-local storage as the only source of truth for important workspace data.
2. **Database model is behind the master spec.** The repository currently has one base migration, `supabase/migrations/20261228193000_clientrank_schema.sql`, containing the original 24-table foundation. `docs/SPEC.md` describes a significantly broader model (contacts, scopes, proposals, contracts, signatures, reminders, downloads, subscriptions, audit log, AI usage, webhook deduplication, etc.). Do not assume those tables exist just because the front end has a tool or route.
3. **Billing is not implemented.** `src/lib/plans.ts` says billing itself is a placeholder. Plan names/prices are configuration/display, not proof of checkout, recurring billing, webhook verification, cancel/renew lifecycle or server-side entitlement enforcement.
4. **Client payments are not processed by ClientRank.** The app can show the user's own external payment link and record a payment manually. It does not hold client funds. Keep this distinction clear in the UI and marketing.
5. **Public case-study approval is not truly web-backed yet.** `docs/SUPABASE_OPTIONAL_SETUP.md` documents snapshots in browser `localStorage` under `clientrank.public_case_studies.v1.<shareToken>`. An external client opening the link on another device/browser cannot be expected to access the creator's local storage. Do not describe this as a working share-and-approve workflow until a server-side token record and public endpoint exist.
6. **AI is not the current differentiator.** The contract checker is deterministic local clause matching. The voice helper uses browser speech recognition/manual parsing as the fallback. Do not market these as a fully capable AI assistant. Build predictable workflows first.
7. **Existing verification is useful but incomplete.** The supplied latest verification report says build and TypeScript passed and 143 tests passed with one live two-user RLS test skipped. Preserve the suite and add behaviour tests for real workflows; do not treat static UI-compliance tests as proof that every button or persistence path works.

### Current strengths to preserve

- React 19, TypeScript, TanStack Start/Router, Tailwind 4, shadcn/ui and the existing component library.
- The pure deterministic score module in `src/lib/score.ts` and the metric engine in `src/lib/metrics.ts`.
- Minor-unit money utilities in `src/lib/money.ts` and invoice totals; do not reintroduce floating-point currency arithmetic.
- Existing 7-factor model and confidence rule from `docs/SPEC.md`.
- Workspace scoping and Supabase RLS foundation.
- CSV import and undo, invoice PDF generation, payment reminder draft preview, waiting-on-client calculations, eight-week forecast and salary calculator.
- Current tests, route structure and design constraints in `docs/UI.md`.

---

## 3. Market research: where the product can earn $12–$39/month

### Pain evidence

- Leapers' 2025 report, published 7 January 2026, surveyed 1,013 UK-based self-employed people using a self-selecting online survey. It reports 67.5% experienced late payment; 81.2% of those affected said it caused stress. It is a useful directional signal, not a globally representative prevalence estimate. Source: https://www.leapers.co/research/2025/report/
- IPSE's self-employed late-payment research reports that 35% said they had not been paid on time by a client in the preceding 12 months, the average amount owed in late payments was £5,230, and 31% had at some point completed work without getting paid. This is UK-specific research. Source: https://www.ipse.co.uk/campaigns/prompt-payment/late-payment-within-the-self-employed-sector
- Freelancers Union's getting-paid guide recommends written contracts, asking for a portion upfront or milestone payments, and having scope changes approved by an addendum. That maps directly to deposits, reminders, revision tracking and scope control. Source: https://membership.freelancersunion.org/the-freelancers-guide-to-getting-paid-on-time/
- A November 2025 r/freelance discussion describes a freelancer who estimated 20 hours of scoped work but delivered 43 hours for the same $2,000 fee after additions and revisions. This is one anecdote, not statistical evidence, but it illustrates why the product should connect time, change requests and actual hourly earnings. Source: https://www.reddit.com/r/freelance/comments/1ozc3zq/lost_2300_to_scope_creep_on_one_project_how_do/

### Competitive pricing and expectations (checked 30 December 2026)

| Competitor | Public pricing observed | Product expectation it sets | What ClientRank should learn |
|---|---|---|---|
| Bonsai | $15 Basic, $25 Essentials, $39 Premium and $59 Elite monthly; annual equivalents shown lower. Its page also advertises CRM, time, projects, invoices, proposals/contracts, client portal, expenses, income tracking, project insights and profit/productivity reports. | Broad freelancer business management is already offered around this price range. | Do not win by offering a weaker version of everything. Win on an unusually clear client-risk/profit/cash-flow loop. https://www.hellobonsai.com/pricing |
| FreshBooks | Current pricing page displays promotional discounts; its listed regular prices include Lite $23, Plus $43 and Premium $70/month, and the feature set spans invoices, projects, time tracking, expenses and reports. Prices/promotions can vary. | Users expect a polished invoice-to-cash and reporting experience. | Invoice UX and financial reporting must be trustworthy even if ClientRank is not full accounting software. https://www.freshbooks.com/pricing |
| HoneyBook | US pricing page lists Starter around $29/month billed yearly, Essentials around $49 and Premium around $109, with clients/projects, invoices/payments, proposals/contracts, portal, calendar and reports. The page states professional availability is limited to the US, Canada, UK and Australia. | Client experience and workflows support a higher price point. | Good client-facing workflows matter; do not make the portal a project-management maze. https://www.honeybook.com/pricing |
| Dubsado | $35/month Starter and $55/month Premier; Starter includes projects/clients, invoices/payment plans, forms/email templates; Premier adds workflows, scheduling, proposals and integrations. | Workflow automation can justify a more expensive plan. | ClientRank can grow into action automation after trust and persistence are solid. https://www.dubsado.com/pricing |
| Clockify | Standard $6.99/seat/month monthly ($5.49 annual) and Pro $9.99/seat monthly ($7.99 annual) on its current price page; Pro includes forecasting, expenses, labour cost/profit and budget/estimates. | Time tracking and productivity analytics are low-priced and mature. | A timer alone is not a differentiator. ClientRank must convert recorded hours into client decisions and financial consequences. https://clockify.me/pricing |

### Strategic conclusion

A $12 Pro plan is plausible as a focused tool if it consistently surfaces a decision that protects or recovers more than $12/month. A $39 Agency plan is plausible only when team-level permission, assignment and margin reporting work. Competitor list prices are not proof that customers will pay ClientRank's price; validate with interviews, activation and paid conversions.

The strongest initial wedge is:

**“Find your least profitable client and your most urgent unpaid invoice in under three minutes.”**

That is much clearer than “all-in-one freelancer CRM”.

---

## 4. Global design direction — no AI slop

Use one visual concept consistently across all routes: **a quiet, precise financial workbench for independent professionals**.

### Visual rules

- Calm, premium, editorial and information-dense; the product should feel closer to a trusted financial tool than a template dashboard.
- Use the existing component system and CSS tokens. Do not replace the stack or introduce a new UI library without a specific technical reason.
- Restrained neutral surfaces, strong readable text, hairline borders and exactly one primary accent colour. Semantic green/amber/red are reserved for financial status and risk, not decoration.
- Use typography hierarchy deliberately: strong page title, clear section headings, compact labels and legible table text. Use tabular numerals for all money, score, hour, date and percentage values.
- Prefer a well-designed table/list and one useful chart over many cards. Summary tiles should be few and clickable through to the data behind them.
- Never nest cards inside cards. Avoid purple gradients, glows, glassmorphism, giant abstract blobs, emoji, decorative illustrations in the app shell, fake activity feeds, fake testimonials, fake customer logos, fake charts or made-up business metrics.
- Use icons only when they clarify an action or type. Use the existing Lucide icon package.
- Charts need a title, timeframe, units, readable axes/tooltips and a table/list alternative. Never render a chart from fabricated values when the user has no data.
- Mobile must be purpose-designed. Do not merely shrink desktop tables until they clip. Convert wide rows into labelled summary cards or use deliberate horizontal scrolling with the first column pinned only when that pattern is truly usable.
- Every control needs visible labels, keyboard operation, focus styling, accessible names, disabled/loading states and clear success/error feedback.
- Follow WCAG 2.2 AA contrast and interaction expectations. Respect `prefers-reduced-motion`; animation should be subtle and explain state, not decorate it.
- Maintain both light and dark themes. Check every route in both.

### Recommended shell pattern

- Desktop: compact fixed sidebar, workspace identity at top, primary navigation grouped by workflow, account/theme controls at bottom; content area with consistent max width and page gutters.
- Main page header: title, one-sentence purpose, contextual primary action. Do not place multiple unrelated CTA buttons in the header.
- Content width: use full width for tables and charts; constrain forms and reading content for legibility.
- Mobile: persistent bottom navigation for the four highest-frequency destinations, with the full menu in a sheet. Ensure no fixed nav hides form controls or dialogs.
- Use consistent page loading skeletons, empty states with a next-step action, error states with retry and non-destructive confirmation dialogs.

### Use the installed design skills intentionally

The pasted Antigravity conversation says the following skill folders are installed globally. At the beginning of the design phase, inspect and use their actual local `SKILL.md` instructions instead of merely claiming to use them:

- `frontend-design`
- `impeccable`
- `design-taste-frontend` (Taste Skill)
- `ui-ux-pro-max`
- `emil-design-eng`
- `emil-ui-prototype`
- `web-design-guidelines`

Ask `design-taste-frontend` for three genuinely different art directions, select one that best supports a high-trust financial workbench, then use `frontend-design` to implement it. Use Impeccable for critique and polish, Emil's skills for restrained interaction/motion, and Vercel web-design-guidelines for accessibility and UI audit. Do not run every skill as a ceremony on every component; use the relevant one for the task.

---

## 5. Execution order — batches that should be completed together

Do not ask Antigravity to redesign 15 pages simultaneously. That causes broad, shallow edits, route regressions and inconsistent visual language. Give it one batch at a time and require a stop-and-review checkpoint.

### Batch 0 — Read-only audit and design system (do this first)

- Read `AGENTS.md`, the full `docs/SPEC.md`, `docs/UI.md`, `docs/SUPABASE_OPTIONAL_SETUP.md`, existing tests, route tree, all route components and the full data model.
- Create a route/functionality matrix. For each interaction classify it: works with durable Supabase persistence / works only in local storage / visual only / broken or unverified.
- Map every user action to its database row, mutation, validation, RLS policy and test.
- Map the actual SQL schema to the data model required by `docs/SPEC.md`.
- Identify every localStorage-only value and classify whether it is user-private or workspace-shared.
- Propose a migration strategy using new migrations only; never rewrite the existing migration.
- Define one design system and shell direction. Do not change product behaviour yet.
- Stop and report risks before implementation.

### Batch 1 — The money loop (highest value)

- Shared data/persistence foundation for all critical client, project, invoice, payment, score and settings records.
- Clients list and client profile.
- Projects and project economics.
- Invoice list, editor/lifecycle, public invoice.
- Today dashboard and collection actions.
- Add integration tests proving a payment, time entry or scope/revision event updates all dependent views.

**Why first:** this is the core differentiator and the most direct source of perceived value. A polished forecast is useless if the underlying payment and project records are not reliable.

### Batch 2 — Predictability and review

- Dry-Spell Radar / Forecast.
- Freelancer Salary.
- Friday Review.
- Persist settings, draft recommendations, snoozes and review state properly.
- Add tests for no history, irregular income, overlapping leave, uncertain pipeline and zero capacity.

### Batch 3 — Onboarding, settings and monetization foundations

- Landing page conversion flow.
- Sign-in, sign-up, reset-password and onboarding.
- Settings, export/delete, pricing and plan limits.
- Merchant-of-record billing adapter only after country eligibility and technical requirements are verified.
- Server-side entitlement enforcement and webhook idempotency.

### Batch 4 — Tools and shareable workflows

- Fee Leak Finder, Income Goal Planner, Price-Rise Planner, Vacation Mode, Contract Reader, Burnout Meter and Case Study Builder.
- Migrate durable workspace tool settings to Supabase and private user data to user-scoped storage.
- Implement a genuinely server-backed case-study share/approval flow or keep it hidden.

### Batch 5 — Launch-grade QA

- Run typecheck, lint, tests, production build.
- Browser QA on desktop and mobile at 375px, 768px, 1280px and 1440px, light and dark.
- Hostile test: empty account, large dataset, bad CSV, invalid dates, multi-currency, partial payment, browser reload, second browser/device, expired links, revoked links, RLS cross-workspace attempts and offline/network errors.
- Audit Terms/Privacy against actual data collection and deployed services.
- No dead buttons, no fake state, no hidden console errors.

---

# 6. Copy/paste prompts for Antigravity

Use **Prompt 0** first. Then use the batch prompts in order. Inside each batch, use the page prompts one at a time if Antigravity starts making broad edits. The prompts deliberately tell Antigravity to read the existing implementation before deciding whether to reuse, refactor or replace it.

---

## PROMPT 0 — Master instruction and read-only audit

```text
You are the principal product engineer, SaaS product designer, UX researcher and QA lead for ClientRank in this repository. We are building a real paid SaaS for freelancers and small agencies. The target price range is $12/month for Pro and $39/month for Agency. The goal is not a screenshot or a pretty demo: every important page must solve a real user problem and every visible action must work.

SOURCE OF TRUTH
1. Read AGENTS.md first and obey all repository/agent constraints.
2. Read docs/SPEC.md in full. It defines product behaviour, calculations, security and phase scope. Where the current code disagrees with docs/SPEC.md, the spec wins unless AGENTS.md or a security requirement prohibits the change.
3. Read docs/UI.md and docs/SUPABASE_OPTIONAL_SETUP.md in full.
4. Inspect the entire current codebase, not just the page being edited. Read all routes, shared components, hooks, lib modules, migrations, tests and package scripts.
5. Current starting point is main commit 2b2d4507200679a76405ca59585bd2f187fe6633. Do not reset, rewrite history, overwrite user work or blindly revert recent commits.

PRODUCT POSITIONING
ClientRank is a client-profitability and cash-flow command centre. Connect client behaviour, project time/expenses/revisions/waiting, invoices/payments, client scores, eight-week forecast and safe salary planning. The main user outcome is to know which clients are worth keeping, get paid, and avoid dry spells. Do not turn this into a generic CRM or generic AI dashboard.

NON-NEGOTIABLE PRODUCT RULES
- Financial calculations are deterministic, pure where possible, tested, and never entrusted to an LLM.
- Store currency as integer minor units plus ISO currency code; use the existing money utilities and preserve rounding rules.
- A sent invoice is immutable; correct it through void-and-reissue. Record partial payments accurately. Never silently mark an invoice fully paid when the amount does not cover the balance.
- An unpaid invoice is not cash received and must never enter Freelancer Salary as received income.
- Never send email, change an invoice, save an AI-generated amount, publish content, delete data or change a contract without explicit user confirmation.
- Do not hold client money. The user's external payment link is only an outbound link; mark-paid is a manual record unless a real signed provider webhook is implemented.
- Workspace data must be isolated by Supabase RLS and tested across two users/workspaces. Burnout/private member data must not become visible to workspace admins.
- Treat uploaded files, client messages and imported CSV values as untrusted data. Validate all inputs and escape outputs.
- Never use localStorage as the only durable source of truth for important signed-in workspace data. It may be used for ephemeral UI state or an explicitly local-only demo. Make the distinction clear.
- Do not invent routes, tables, APIs, provider behaviour, customer testimonials, statistics or completed integrations.
- Features that do not truly work stay hidden or are explicitly labelled as preview. No dead buttons, fake progress, fake toggles or fake integrations.

DESIGN RULES
Create one coherent, premium visual direction: a quiet financial workbench for independent professionals. Calm neutral surfaces, high-contrast typography, one restrained accent, hairline borders, tabular numerals and compact but readable data density. No purple gradients, glows, glassmorphism, blobs, emoji, cards inside cards, fake charts or generic AI-generated dashboard decoration. Use existing React/TanStack/Tailwind/shadcn components. Preserve light and dark themes. Mobile layouts must be intentionally designed.

Before changing visual design, inspect and apply the actual installed skill instructions for frontend-design, impeccable, design-taste-frontend, ui-ux-pro-max, emil-design-eng, emil-ui-prototype and web-design-guidelines. Use Taste Skill to explore three distinct art directions, select one, then write down the chosen direction and reusable design tokens. Use Impeccable and Vercel guidelines to critique the final work.

FIRST TASK — READ ONLY
Do not change code yet. Produce:
A. A route-by-route functionality audit for every file under src/routes.
B. For every visible button, form, toggle, modal, menu and link: identify the actual handler and whether its effect is persisted to Supabase, persisted only in localStorage, or not persisted.
C. A source-of-truth matrix for each table/extended field/local extension.
D. A mapping of docs/SPEC.md data model to actual migrations, highlighting missing tables/columns, RLS and indexes.
E. A list of fake/placeholder, unreliable cross-device, or misleading interactions.
F. A design audit of every page at desktop/mobile and light/dark if browser access is available; otherwise state that visual inspection is still required.
G. A phased implementation plan with exact files, migrations, tests, dependencies and acceptance criteria.
H. Specific risks for charging $12 and $39 today.

Do not implement anything in this task. Stop and report the audit so I can review the order before code changes.
```

---

## PROMPT 1 — Shared application shell and design system

```text
Implement the ClientRank shared design system and app shell after completing and reporting Prompt 0.

Inspect src/components/app-shell.tsx, src/components/bits.tsx, src/components/logo.tsx, src/hooks/use-theme.ts, global styles and every page before changing shared components.

GOAL
Make every route feel like one coherent, deliberate financial product. Do not redesign each page independently or add a new UI library.

REQUIREMENTS
- Establish reusable tokens for page background, surface, border, muted text, typography, spacing, radius, table density, focus ring and semantic financial states.
- Choose a single accent. Keep semantic success/warning/danger distinct and reserved for statuses.
- Improve desktop sidebar hierarchy, active route state, keyboard navigation, current workspace/account area and sign-out confirmation/error feedback where appropriate.
- Preserve the four highest-frequency mobile destinations in bottom navigation; place remaining destinations in the menu sheet. Ensure the fixed bottom nav never covers buttons, dialogs, forms or scrollable content.
- Add consistent page header, section heading, table/list, stat, empty-state, skeleton, error-state, confirmation and toast patterns. Reuse components instead of copying styles across pages.
- Keep the app responsive at 375, 768, 1280 and 1440 pixels. No horizontal overflow except deliberate labelled table scrolling.
- Ensure all interactive controls have labels, focus states, disabled/loading states and correct accessible roles. Respect reduced motion and test light/dark.
- Improve the main page container and content max-widths so dashboards do not become stretched across huge monitors.
- Do not change feature behaviour or database structure in this batch unless a shared component bug requires it.

QUALITY BAR
Run the design skills listed in Prompt 0 where relevant. Capture browser screenshots at target viewports and themes. Audit console warnings and accessibility. Add or update component tests. Run npm run build, npx tsc --noEmit, npm test and npm run lint (if configured). Report exact files changed and any visual issues still unresolved. Stop at the end of this batch.
```

---

## PROMPT 2 — Today dashboard (`/app/today`)

```text
Redesign and improve /app/today as the user's daily action centre, not a static KPI dashboard.

Read src/routes/app.today.tsx, src/hooks/use-insights.ts, src/lib/advice.ts, src/lib/reminders.ts, src/lib/metrics.ts, invoice/project/client types and relevant tests first.

USER JOB
When a freelancer opens ClientRank, they should immediately know what needs attention today, how much money is at risk, and the next action to take. The page should take less than 30 seconds to understand.

INFORMATION ARCHITECTURE
1. Compact top summary: overdue receivables, due soon, total outstanding, and low-week/at-risk work only when real data supports it. Each number must link to the exact filtered records.
2. “Do these next” action queue sorted by urgency and expected financial impact. Candidate actions: overdue invoice chase, invoice due soon, client promise date missed, project waiting on client too long, upcoming deadline at risk, low forecast week, score drop, missing deposit or unpriced scope change. Deduplicate actions; do not list the same invoice in several places without a clear reason.
3. Each row must show entity, amount or hours at risk, why it surfaced, when it is due/overdue and one clear primary action. Secondary actions should be restrained (snooze, dismiss only where appropriate, open details).
4. “All clear” state should still show meaningful next steps such as add a client, import invoices or set weekly capacity. Never show invented activity.

FUNCTIONAL REQUIREMENTS
- Overdue = sent, unpaid balance > 0, due date before today. Partial payments reduce the amount due correctly. Void/draft/paid invoices are excluded.
- Due-soon window should be stated in UI (e.g. next 7 days) and not overlap misleadingly with overdue.
- Score-drop logic must compare saved snapshots with a clearly stated period. If there is no history, show “No score history yet”, not a false stable state.
- Include project/task deadlines and open waiting periods if they are supported by the canonical persisted data.
- Add an invoice reminder preview that shows recipient, subject/body, due amount and scheduled stage. User must review/copy/open email themselves unless a real mail integration is enabled. No pretend “sent” status.
- “Mark paid” must open a confirmation/record-payment flow with amount, date and method; allow partial payments; do not silently mark paid if an amount remains.
- Every action should navigate to the relevant invoice/client/project and remain consistent after refresh.

DESIGN
Prioritise one clear action queue. Avoid four giant KPI cards followed by multiple empty panels. Use a compact summary strip, clear urgency grouping and readable list rows. Distinguish money overdue from work blocked by the client. Make mobile rows actionable without horizontal scrolling.

TESTS
Add workflow tests for no clients, no invoices, fully paid, partially paid, overdue, due today, score history missing, score drop, waiting project, and low forecast week. Verify action count and sort order. Test 375px and desktop in both themes. Run typecheck, tests, build and lint; stop after this page is complete.
```

---

## PROMPT 3 — Clients directory (`/app/clients`)

```text
Turn /app/clients into a serious client decision table: who is worth keeping, improving, repricing or letting go—and why.

Inspect src/routes/app.clients.index.tsx, src/components/weight-sliders.tsx, src/components/csv-import-dialog.tsx, src/lib/score.ts, src/lib/metrics.ts, src/lib/advisors.ts, src/lib/onboarding.ts and tests.

USER JOB
A freelancer with 3–50 clients should be able to find their best and worst clients in seconds and understand what is driving every score.

TOP AREA
- Title and short explanation: Client profitability and reliability, not generic CRM.
- Primary actions: Add client, Import CSV. Avoid several equal-weight buttons.
- Show count of active clients and a useful aggregate only when meaningful (e.g. total outstanding).
- Score preset selector (Balanced, Cash now, Peace of mind, Grow revenue) with a concise explanation and a “Custom” state when sliders diverge from a preset.
- Weight controls should be collapsible/expandable on small screens, show the numeric weight clearly, allow reset to preset, and have an explicit Save/Apply action if persistence does not already happen on drag. Preview re-ranking without confusing unsaved values with saved values.

TABLE / LIST
- Search across client name, contact and email.
- Filters: pipeline/status, score tier, has overdue invoice, has open project, low confidence, and tags only if tags exist in the data model.
- Sortable columns: rank, client, score/tier, real hourly rate, outstanding, average days late, score trend. Default sort = rank by score; make sort direction visible.
- Show “Not enough data” for null score/confidence instead of displaying zero. Show confidence and factors used in a tooltip/popover or detail view.
- Show hourly rate target and actual rate with units and time period. Never imply gross invoice value is profit.
- Outstanding balance is the sum of current sent unpaid balances. Display overdue portion separately or in a clear sublabel.
- Trend needs a valid saved historical baseline; do not manufacture a trend where snapshots are missing.
- Clicking a row opens the client detail route. Keyboard focus and row hit areas must be robust.
- At 375px, create a compact client list/card with score, tier, amount owed and one clear route; do not simply clip table columns.

ADD / IMPORT
- Add-client form should validate name and email, preserve partial drafts on validation errors, and focus the first invalid field.
- CSV import must provide column mapping, preview, duplicate handling, invalid-row download/report and undo. Escape spreadsheet formulas on export and never trust imported workspace IDs.
- Do not fabricate baseline time/invoices to create a score when carrying over landing-page demo data. Carry only the facts the user entered, label imported/estimated values and ask for missing information.

SCORE EXPLANATION
Keep score computation in pure src/lib/score.ts. Score factors and tier cutoffs must follow docs/SPEC.md exactly. Add a compact “How ranking works” explainer. Make score presets useful, but ensure users understand that weights represent their preferences rather than an objective universal ranking.

PERSISTENCE
All weights/presets and client data must persist across sign-out/reload/second device for signed-in accounts. Remove localStorage-only workspace data as the only source of truth. Use a new migration if needed; do not edit old migrations.

TESTS
Search/filter/sort, slider preview/apply/reset, preset selection, null score, confidence thresholds, duplicate CSV, malformed rows, import undo, reload persistence and responsive state. Run all quality gates and stop.
```

---

## PROMPT 4 — Client detail (`/app/clients/$clientId`)

```text
Make the client profile the single source of truth for the commercial relationship. It must explain what this client earns, costs, owes and demands—not just display a score.

Inspect src/routes/app.clients.$clientId.tsx and all related scoring, advice, project, invoice, interaction and payment modules.

PAGE STRUCTURE
1. Header: client name, contact methods, status, tags if present, edit action and back navigation. Keep primary actions obvious: create project, create invoice, log interaction.
2. Commercial summary: score + confidence + tier; real hourly rate; total paid revenue; total outstanding; overdue amount; average days late; completed/active projects. Label each metric precisely.
3. Score analysis: seven factors from the master spec. For each factor show value, weight, whether data exists, contribution to final score and what underlying records drive it. Provide a “what would improve this score?” explanation. Never use AI or untraceable heuristics for scoring.
4. Economics: paid revenue minus tracked project expenses divided by all recorded hours (billable and non-billable where the SPEC says they count). Explain the period and missing data. Do not present it as accounting profit if overhead/tax is excluded.
5. Risk / recommended next action: e.g. chase a specific invoice, reprice the next quote, ask for a deposit, clarify scope, or keep/grow the relationship. Explain why and link to the source record.
6. Projects and invoices: concise related lists with status, dates, amounts, outstanding, project hours and route links.
7. Timeline: append-only events with clear dates/types: project, time, invoice, payment, reminder, waiting period, scope change and interaction. Sort consistently and show useful filters if event volume grows.
8. Private interaction/headache log: one-tap categories and severity, note, timestamp, edit/delete policy that does not silently rewrite historical score evidence. Keep private from clients and other workspaces.

FUNCTIONAL REQUIREMENTS
- Add/edit client contact and status with validation.
- Record a headache/interaction quickly. Make it easy to log neutral/positive interactions too, not only negative ones.
- Referral count and completed-project inputs must be persisted in Supabase, not only local browser state.
- Deposit advisor and Headache Tax are suggestions only. Display the source tier/late-payment reason and require explicit user acceptance before applying to a quote/invoice.
- No client-facing route may expose the internal score, headache log, margin, private notes or team-only history.

TESTS
Verify score formula/explanation, missing data, client with no projects, client with unpaid and partly paid invoices, expenses, referrals, interactions, timeline ordering, RLS and no internal-data leakage. Test second-device persistence. Stop after this page.
```

---

## PROMPT 5 — Projects (`/app/projects`)

```text
Turn Projects into a dependable delivery and profitability workbench. Do not make it a pretty accordion of project cards.

Inspect src/routes/app.projects.tsx, src/lib/metrics.ts, src/lib/local-ext.ts, time-entry logic, task types, waiting-period migration/RLS and tests.

PAGE STRUCTURE
- Project list with status filters (Active, Waiting on client, Complete), search, client, deadline, remaining estimate and tracked hours.
- Every project row shows client, status, next milestone/deadline, hours tracked versus estimate, budget or expected revenue, actual effective rate and revision usage.
- Project detail should have tabs/sections: Overview, Tasks & milestones, Time, Expenses, Revisions & changes, Waiting history, Invoices. Avoid nested-card clutter.
- Show one primary “Add task” and one primary timer action in the relevant context.

CORE FUNCTIONALITY
1. Tasks: create/edit/reorder/complete; title, due date, estimate, dependency if supported. Detect circular dependencies and prevent them.
2. Timer: start, stop, resume and manual entry. Prevent ambiguous multiple running timers for the same user. Handle reload/close/reopen; duration must be accurate and timezone-safe. Show running state in shell or a clear persistent indicator.
3. Time entries: date, duration, billable/non-billable, task, note. Allow edits with audit trail or clear history. All hours relevant to client profitability must be included according to SPEC; invoiceable hours and profitability hours must not be conflated.
4. Expenses: create/edit with amount in minor units, currency and date. State whether an expense is reimbursable or internal if that distinction is supported; do not double subtract reimbursed costs.
5. Revisions: show included versus used and warn when included revisions are exceeded. A change request must be recorded as a scope change and priced before work is accepted; do not silently count it as billable.
6. Waiting on client: require reason/what is awaited. Start and resume/pause with timestamped append-only events. Pause the task/project and all dependent deadlines by Monday–Friday working days. Overlapping wait periods count once. On resume, compute the revised deadline and show old/new date plus the exact working days added. Do not let a user retroactively rewrite history without an explicit correction event.
7. Dependencies: avoid circular dependencies and ensure cascading waiting periods are calculated exactly once.
8. Project completion: record completed_at and use it in completion-speed score. Completing the project should not delete tasks, time, expenses or approvals.

PERSISTENCE AND SECURITY
The current docs state that project expenses, completed_at and dependency metadata can fall back to localStorage. Move canonical signed-in workspace data into RLS-protected Supabase tables/columns in new migrations. Never enable the extended-schema flag until migrations are actually applied and tested. User-private content stays user-scoped.

DESIGN
Use a clear table/list for many projects and a useful project workspace for the selected project. A project should be scannable without opening it. Mobile should allow timer and waiting-state actions with thumb-friendly controls.

TESTS
Timer duration and recovery, multiple timers, manual time, non-billable time, expense totals, revision thresholds, waiting period with Mon–Fri dates, overlapping waits, dependency cascade, circular dependency, completed date, reload persistence, RLS. Run build/typecheck/tests and stop.
```

---

## PROMPT 6 — Invoice list (`/app/invoices`)

```text
Redesign the invoice list around accounts receivable and action, not just a table of PDFs.

Inspect src/routes/app.invoices.index.tsx, src/routes/app.invoices.$invoiceId.tsx, src/lib/money.ts, src/lib/invoice-pdf.ts, src/lib/reminders.ts, src/lib/store.ts and the public invoice RPC/migration.

TOP SUMMARY
- Outstanding total (sent unpaid balance only), overdue total, due in next 7 days, collected this month (from payments) and draft value (clearly labelled as draft, not cash).
- Click each summary to apply its matching filter.

LIST
- Search invoice number/client; filter by draft/sent/partly paid/paid/overdue/void; filter date range; sort by due date, amount, client and status.
- Columns: invoice number, client, issue date, due date, status, total, paid, remaining, days overdue. Amounts use current balance and the invoice's own currency.
- Include age buckets (current, 1–7, 8–14, 15–30, 31–60, 60+ days) or a clear ageing view if it helps users prioritise collection.
- Make partial payments obvious. Do not label an invoice paid if amount due remains.
- Make rows clickable and keyboard accessible; PDF download should not be the only useful row action.

ACTIONS
- New invoice must require a chosen client (or ask for one), use the sequential invoice number mechanism and start as a draft.
- Provide view/edit draft, copy public link, download PDF, preview reminder, record payment, void/reissue. Only expose each action when legal for that invoice status.
- Never bulk-send reminders. A future sending provider must have explicit user confirmation, deliverability settings and a verified audit event.

DATA RULES
- Use integer minor-unit amounts for totals and payments. Handle currency precision properly (including zero- and three-decimal currencies where supported) using the money utility.
- A sent invoice is immutable. If correcting a sent invoice, void and reissue with a link between records; preserve the original.
- Invoice numbers must be unique per workspace under concurrent creation. If the current client-only sequence can collide, implement a safe server/RPC transaction.
- Do not mutate issue/due dates silently after sending.

DESIGN
The most important information is remaining amount and time to due/overdue. Use restrained status labels. Responsive list at mobile, accessible row actions and helpful empty states.

TESTS
Status filters, ageing boundaries, partial payments, overpayments, multiple currencies, locked sent invoice, void/reissue, sequential numbering under collision, PDF export, empty list and data refresh. Stop after the invoice list.
```

---

## PROMPT 7 — Invoice detail/editor (`/app/invoices/$invoiceId`)

```text
Make invoice creation and collection safe, fast and professional. This is a money-critical screen: correctness is more important than decoration.

Inspect src/routes/app.invoices.$invoiceId.tsx and all invoice/money/PDF/reminder/advisor/store/schema/test modules before editing.

DRAFT EDITOR
- Select client and optional project.
- Invoice number, issue date, due date, currency, payment terms, tax, discount, notes and line items.
- Line items support description, quantity, unit price, position and calculated line total. Show subtotal, discount, tax, total, amount paid and remaining balance.
- Keep all calculations in existing integer-minor-unit helpers. Validate quantity, prices, tax and discount boundaries.
- Autosave only if it has reliable dirty/saving/saved/error indicators and cannot race; otherwise use explicit Save. Warn before navigation if data is not saved.
- PDF preview should resemble a real, uncluttered business document with workspace details, client details, clear itemisation, payment terms and payment link.

SENT / PAYMENT LIFECYCLE
- Draft → Sent → Partly paid → Paid; overdue is derived from date and remaining balance. Void is a terminal state with reason and reissue relation.
- Sent invoices are read-only. No loophole that permits editing hidden fields after send.
- Record payment form: amount, paid date, method/reference and optional note. Support partial payments, multiple payments and refunds/credits only if modelled correctly. Prevent accidental overpayment by default and explain any deliberate exception.
- Mark Paid is simply a convenient full-balance payment record; it must not create inconsistent duplicate records.
- Void and reissue must preserve original invoice and payment history, create a new sequential number and provide a clear cross-link.

REMINDERS
- Show the reminder ladder from docs/SPEC.md (before due, due, +3, +7, +14 days), editable by the user.
- Preview each message with recipient, subject, actual amount due and payment link. Use appropriate tone progression and stop reminders as soon as fully paid/void.
- The current product only previews/copies/opens drafts; clearly say that it is a draft and not a sent email. Do not imply background automation.
- Leave mode may pause reminders only if user enables it; show why a reminder is paused.

ADVISORS
- Deposit advisor uses the SPEC default tier percentages and late-payment bonus, all user-editable. State the reason and allow the user to accept/edit; never apply automatically.
- Headache Tax is a suggested multiplier for a future quote only; don't silently inflate an existing invoice.

PUBLIC LINK
- Copy public URL and open preview. Revoke/regenerate token if supported securely. Ensure public page cannot show internal fields.

TESTS
Line arithmetic, discounts/tax, partial/full payment transitions, currency rounding, locked sent record, idempotent record-payment flow, reminders stop, leave pause, void/reissue links, public-link token and data leakage. Run all quality gates and stop.
```

---

## PROMPT 8 — Public invoice (`/i/$token`)

```text
Design the public invoice experience for the client's customer. This is not the internal admin UI; it must feel like a legitimate invoice from the freelancer.

Inspect src/routes/i.$token.tsx, get_public_invoice SQL/RPC, invoice PDF generator and public-route tests.

REQUIREMENTS
- Use a calm, professional document layout with the freelancer/workspace name, client name, invoice number, issue date, due date, line items, subtotal/tax/discount/total, amount paid, remaining balance, notes and accepted payment link only where present.
- Clearly label invoice status and due date. For partly paid invoices, show the exact remaining balance. For paid/void invoices, display status without inviting another payment.
- Primary action is the configured external payment link when the invoice is payable; open safely in a new tab with appropriate rel attributes. Explain that payment is processed by the external provider. Do not claim ClientRank processes the payment.
- Provide accessible PDF download and print layout. Hide app navigation and controls in print.
- Add loading, not-found, expired/revoked, network error and unavailable states. Do not reveal whether an arbitrary token is close to valid.
- Do not allow clients to see score, headache logs, notes, internal margins, workspace IDs, emails not intended for them, tokens, payment method private data or unrelated invoices.
- Set noindex/noarchive where appropriate and avoid caching personalised public invoice response in shared caches.
- Any “viewed” event must be persisted server-side and idempotent; do not depend on localStorage in the owner's browser.

TESTS
Valid token, invalid token, draft token, paid, partly paid, void, expired/revoked token, RPC failure, sanitized fields, no cross-invoice access, keyboard and print styles. Stop after this page.
```

---

## PROMPT 9 — Forecast / Dry-Spell Radar (`/app/forecast`)

```text
Turn /app/forecast into a decision tool for avoiding empty weeks, not a decorative line chart.

Inspect src/routes/app.forecast.tsx, src/lib/forecast.ts, src/lib/metrics.ts, leave-period logic, lead model, forecast_settings and the optional storage documentation.

USER JOB
Show the user how much work is genuinely booked for each of the next eight weeks, what the open pipeline might add, where a gap is likely, and which person they should contact next.

FORECAST MODEL
- Separate signed/booked work from weighted pipeline. Never make pipeline look guaranteed.
- Use active projects with remaining hours, retainers only if the data model actually supports them, and leads weighted by user-editable stage probabilities.
- Show weekly capacity, leave-adjusted capacity, booked hours, weighted pipeline hours, total expected hours and threshold.
- Highlight radar risk in weeks 3–8, as in docs/SPEC.md. Explain why a week is flagged and show a conservative view that excludes pipeline.
- Show values only when source project/lead values are supported. Avoid double-counting project hours across weeks or treating a project's whole estimate as remaining work.
- If there is insufficient history, show an actionable setup prompt rather than a false forecast.

ACTIONS
- Configure weekly capacity and minimum booked capacity threshold.
- Manage lead stages and probabilities; explain each percentage.
- Add/edit/remove leads with expected start, duration, weekly hours and estimated value.
- Show up to five outreach recommendations in SPEC order: high-scoring past clients quiet for 60+ days, then open leads.
- Each suggestion includes reason, editable subject/body, copy action and a link to client/lead. No auto-send.
- Persist stage probabilities and drafts to the workspace in Supabase, not only localStorage.

DESIGN
Use a readable 8-week chart plus a corresponding weekly table/list. Each week's risk must be explainable. Avoid stacked graphs that obscure booked vs pipeline. Use clear legend, units, timeframe and mobile layout.

TESTS
No history, empty pipeline, active project, completed project, probability boundary, leave overlaps, week 3–8 threshold, zero capacity, pipeline excluded conservative view, no double count and persistence. Stop.
```

---

## PROMPT 10 — Freelancer Salary (`/app/salary`)

```text
Make Salary a trustworthy planning view that freelancers can understand and audit. Never imply it is a bank account or that ClientRank is moving money.

Inspect src/routes/app.salary.tsx, src/lib/salary.ts, src/lib/money.ts, payment types, expenses and salary_settings.

CORE RULES FROM DOCS/SPEC.MD
- Only actual payments received count. Unpaid invoices are excluded.
- Reserve the user-set tax percentage and business costs.
- Monthly salary is the lower of average net monthly income over the available last six months and the tracked buffer divided by selected runway months.
- Under three months of history show “Early estimate”.
- Show salary, safe to spend this month, buffer, target buffer and months of runway with an explanation of why the value changed.
- Explain this is a planning estimate, not tax or financial advice; no money is moved.

PAGE DESIGN
- Lead with “Suggested monthly owner pay” and a clear “based on received payments” label.
- Show safe-to-spend separately from suggested monthly pay; explain their difference.
- Show 6-month cash history with received, estimated tax reserve, costs and net. Zero months inside an active history window must remain visible so the average is honest.
- Provide editable assumptions: tax reserve %, monthly business costs, current buffer balance and target runway months. Explain that current buffer is a user-entered tracking figure unless a bank integration exists.
- Show exact calculation and source months in a details/expandable panel.
- Give a “How to improve runway” action list based on the actual numbers, not generic AI advice.
- Add a clear correction/edit path if a payment was recorded against the wrong date/amount.

DATA AND TESTS
Persist salary settings and any buffer transactions in the workspace, across devices. Consider a small buffer activity ledger rather than a single unexplained balance, but do not add complexity without a clear use case. Test no payments, one month, 2 months, full 6 months, zero/negative net, unusual tax rate, unpaid-only invoices, void invoice payments, future payment date, multi-currency assumptions and buffer below zero. Preserve formula invariants. Stop.
```

---

## PROMPT 11 — Friday Review (`/app/review`)

```text
Make Friday Review an actually useful 10-minute operating ritual that turns other pages' data into a short list of decisions.

Inspect src/routes/app.review.tsx, reminder settings, review_items, forecast calculations, client ranking and tests.

ORDER AND LIMITS FROM DOCS/SPEC.MD
1. Money to chase.
2. Work waiting on clients.
3. Quotes to send or follow up.
4. Upcoming low weeks.
5. One client to re-price.
Each block contains at most three items. Do not overwhelm users with every possible record.

FUNCTIONALITY
- Each item explains why it appears, amount/hours/date at risk and has one primary action that routes to the exact record.
- Distinguish “Done”, “Snooze until…” and “Hide for this week”. Current boolean `done`/snooze semantics must not be ambiguous; model a clear state and expiry date.
- Completion should reflect a real underlying action where possible. Do not mark an invoice chased just because the user opened it.
- Use stable item IDs so a reordered list does not incorrectly complete a different item.
- Weekly period should use a clear local timezone and Monday start (per spec context). Handle timezone boundaries.
- Reminder preferences must persist server-side. Do not claim a background notification will occur unless an actual scheduler/notification integration exists. Until then say “Reminder preference saved” and explain delivery is not enabled.
- Include “Review complete” summary and what was handled, snoozed or deferred.

DESIGN
A guided checklist, not a dashboard of widgets. Show progress, sections in the specified order, one action per row, 10-minute time expectation as a target not a promise. Make mobile completion easy.

TESTS
Max 3 per block, ordering, stable IDs, snooze expiry, done state, week rollover, local timezone, no data, all data, review completion summary and persistence. Stop.
```

---

## PROMPT 12 — Tools (`/app/tools`) and all seven tool tabs

```text
Refine the Tools area only after the main data/persistence foundation is stable. The tools must feel like useful extensions of the ClientRank workflow, not seven unrelated mini-apps.

Inspect src/routes/app.tools.tsx, src/lib/tools.ts, src/lib/local-ext.ts, all storage keys, contracts/file extraction, public case-study route and tests.

GENERAL RULES
- Keep Tools hidden behind the existing feature flag until each tool meets its acceptance criteria.
- Use clear, compact tab/navigation labels and remember the active tab only as a UI preference.
- Each tool states its input assumptions, result, evidence, limitations and next action.
- No fabricated provider fees, churn probability or legal conclusions. User inputs must drive assumptions.
- All user-visible drafts remain drafts. Never auto-send, publish, alter a contract or commit a financial action.
- Migrate workspace-shared tool state to RLS-protected Supabase; private user data to user-scoped records. Do not keep durable state only in browser localStorage.

TOOL A — Fee Leak Finder
- Record actual fees associated with a payment (platform, processor, transfer, FX) and compare against user-defined routes.
- Distinguish actual incurred costs from estimated route scenarios.
- Show monthly and client totals, percentage of gross receipts and a “cheapest route for this amount” comparison.
- Do not hardcode live provider prices. Provide a “last verified by user” date for assumptions and let the user edit rates.
- Avoid double counting fee amounts already deducted from received payment amounts.

TOOL B — Income Goal Planner
- Input target monthly take-home or gross revenue (make the distinction explicit).
- Show current average based on actual payments and the exact gap.
- Offer arithmetic scenarios: additional retainers, projects, price increase or recoverable unpaid hours.
- Validate against weekly capacity and remaining calendar availability. Never suggest more billable hours than capacity allows.
- Label scenarios as estimates, not forecasts.

TOOL C — Price-Rise Planner
- Select clients and set proposed percentage/amount increase and effective date.
- Use current client revenue, profitability, score and user-entered churn assumptions.
- Show expected revenue, downside if selected clients leave, hours released and net monthly delta.
- Churn probabilities are user assumptions, not model predictions. Show sensitivity at multiple scenarios.
- Draft editable client notice; never update contracts or send it automatically.

TOOL D — Vacation Mode
- Save leave ranges and label. Show clashes with tasks/projects/milestones and propose dates using working-day rules.
- Generate editable client notice drafts. Do not shift deadlines silently; user accepts each proposed date.
- Pause reminders only when a clear user setting is enabled. Show exactly which reminders are paused.
- Feed leave-adjusted capacity into Forecast.
- Prevent invalid or overlapping ranges from double-counting leave days.

TOOL E — Contract Red-Flag Reader
- Accept PDF/DOCX/text with upload-size/type validation and safe extraction. Treat file contents as untrusted.
- Flag only clauses whose exact quoted text exists in the source. Show page/section reference where extraction supports it.
- Cover the SPEC categories: unlimited revisions, payment only on subjective approval/satisfaction, missing late-payment terms, long payment terms, IP transfer before payment, broad non-compete, one-sided termination and uncapped liability.
- Separate “red flags found” from “protections not found”. Absence in the document is not proof a clause is legally required.
- For each item: exact quote, plain-language explanation, why it may matter, suggested discussion wording and confidence/limitations.
- State “not legal advice” prominently. Never claim a clause is invalid or guarantee enforceability.
- Current code uses deterministic local matching; do not market it as AI unless a real secure model endpoint exists.

TOOL F — Burnout Meter
- Make this a private workload reflection tool, not a medical or mental-health diagnosis.
- Compare the member's weekly hours, weekend/late work and headache log to their own rolling 8-week baseline, as specified.
- Show the exact thresholds and inputs; allow corrections and opt-out.
- Keep records user-private and inaccessible to workspace owners/admins. Add tests for RLS and queries.
- Use supportive, non-alarmist wording and no health claims.

TOOL G — Case Study Builder
- Draft a portfolio case study from selected completed project data.
- Strip internal notes, client personal contact details, private metrics, rates, costs, invoice details and other confidential data by default. Show a preview of exactly what is shared.
- Require explicit client approval before publish and make revocation/unpublish possible.
- Crucial: the current public approval route uses browser localStorage. Replace it with a server-backed record, high-entropy expiring/revocable token and a public endpoint that returns only sanitized fields. Otherwise keep share/approval disabled and explain why.
- Record approval identity/time and version of the approved snapshot; any material edit after approval must require reapproval.

TESTS
Separate tests for every tool's arithmetic, boundaries, persisted state, malicious contract content, sanitization, token expiry/revocation, private burnout isolation and no hidden auto-action. Stop at end.
```

---

## PROMPT 13 — Settings (`/app/settings`)

```text
Make Settings a reliable account/workspace control centre and the place where users understand their plan and data.

Inspect src/routes/app.settings.tsx, src/lib/plans.ts, workspace/member schema, export/delete RPC, feature flags, auth flow and billing state.

SECTIONS
1. Profile: display name, account email (read-only if auth provider owns it) and password/security actions routed to the correct flow.
2. Workspace: name, default currency, target hourly rate, locale/timezone if supported, business identity fields needed for invoices, and default payment link.
3. Preferences: theme, date/currency formatting, default invoice terms, default reminder ladder, weekly capacity and salary assumptions. Keep settings near the feature if they are easier to understand there; avoid a junk drawer.
4. Data: full JSON export, clients CSV, invoices CSV and explain what is included. Exports must be workspace-scoped and formula-injection-safe.
5. Plan & billing: plan name, billing interval, status, renewal/cancel date, seat usage, client usage, upgrade/downgrade/cancel controls—but only if an actual provider integration exists. If not, show an honest “Billing is not enabled yet” state and don't display a fake checkout button.
6. Security: sign-out, session/device management only if supported, account deletion with reauthentication/typed confirmation and a clear list of what will be deleted.

BILLING REQUIREMENTS
- Verify current merchant-of-record/provider eligibility for an India-based seller before choosing an integration. Confirm supported country, payout, tax handling, subscription lifecycle, webhook signatures, test mode and required compliance.
- Use server-side secrets only. Never put provider secret keys into VITE_* variables or browser code.
- Implement webhook signature verification, event idempotency (webhooks_seen), customer/subscription mapping and server-side entitlements before enabling plan gates.
- Downgrade must never delete user data. Preserve export and deletion for all plans. Cancel in two clear steps and show when access ends.
- Enforce client/seat/AI usage limits on the server, not only by hiding buttons in React.

SECURITY
Account deletion must be safe, idempotent, require recent auth where appropriate and handle storage/public tokens. Test exports do not leak other workspaces.

TESTS
Settings load/save/reload/second device, invalid payment URL, currency changes, data export, formula injection, account deletion, plan limit enforcement and billing webhook duplicates. Stop.
```

---

## PROMPT 14 — Landing page (`/`)

```text
Rebuild the marketing page to convert the right freelancers into activated users. Do not invent testimonials, usage figures, customer logos, savings claims or product integrations.

Inspect src/routes/index.tsx, pricing config, onboarding flow, live score demo, legal pages and every feature that is actually live.

POSITIONING
Headline should communicate the outcome: know which clients are profitable, get paid, and avoid dry spells. Explain the product in concrete, plain English. Avoid generic AI/productivity wording.

PAGE FLOW
1. Hero with one strong headline, one sentence of explanation, primary CTA (“Try your client score” or “Start free”), secondary CTA to see the workflow. The first screen should make the product understandable without scrolling.
2. Interactive “rank 3 clients” demo using honest local sample data. Make it clear the data is a sample. Let user add/remove clients, adjust weights and see ranking update. Explain why the rank changes.
3. A visual 3-step product flow: add/import clients → connect time/invoices/projects → get a decision/action. Use real screenshots or faithful UI components, not invented graphs.
4. Outcome sections: true client economics, payment follow-up, eight-week dry-spell radar and salary planning. Only describe capabilities that pass QA today. Mark future features as not yet available or omit them.
5. Pricing with Free / Pro $12 / Agency $39 hypotheses; show annual value accurately and plan feature differences. Agency team benefits only when actually implemented. Include a clear “No client money is held” statement if relevant.
6. FAQ: how score is calculated, what data is private, how invoices are paid, what happens on free plan, cancellations/refunds only if policy known, data export/deletion.
7. Trust section: security, RLS, data ownership and limitations written accurately. Avoid absolute claims without evidence.
8. Final CTA and concise footer with Terms, Privacy and contact/support route.

CONVERSION/ANALYTICS
- CTA should go to onboarding or auth with a clean return path.
- Preserve the live demo state through signup only for values the user actually provided. Never invent hours, payments or projects to make scores look better.
- Track activation funnel events only with proper consent and the actual analytics integration. Do not add hidden tracking.
- Make page fast, mobile-first, SEO metadata accurate and accessible.

TESTS
Demo interaction, signup CTA return path, pricing content consistency with plan config, feature truthfulness and mobile layout. Stop.
```

---

## PROMPT 15 — Auth and password recovery (`/auth`, `/reset-password`)

```text
Polish authentication so it feels trustworthy, simple and robust. Inspect src/routes/auth.tsx, src/routes/reset-password.tsx, auth hooks, Supabase config, root route and email redirect settings.

REQUIREMENTS
- Clear sign-in, sign-up and forgot-password states with one form at a time.
- Correct email/password validation, password visibility toggle, disabled/loading state and inline errors associated with fields.
- Do not expose whether a particular email address has an account in the forgot-password response.
- Handle email confirmation and recovery links, expired tokens, already-signed-in users, network failures and invalid redirect URLs.
- Preserve safe return-to path after authentication; reject open redirects and unknown paths.
- Make Supabase auth session state predictable across refresh and route transitions. Avoid flashes of protected content while session loads.
- Add accessible status/error announcements and keyboard behaviour.
- No decorative mock social-login buttons. Only show auth methods actually configured.
- Link Terms and Privacy with accurate sign-up consent wording; don't imply acceptance if there is no explicit consent mechanism.

TESTS
Sign-in success/failure, sign-up confirmation, forgot password, recovery token expired, reset password success, session redirect, protected route redirect, open redirect rejection and keyboard accessibility. Stop.
```

---

## PROMPT 16 — Onboarding and sample-data carry-over

```text
Improve first-run onboarding so the user reaches the first useful client ranking in under three minutes. Inspect src/components/onboarding-wizard.tsx, src/routes/app.tsx, src/lib/onboarding.ts, sample data, CSV importer and scoring engine.

FLOW
1. Offer two paths: import client/invoice history or add up to three clients manually. Explain exactly what can be imported.
2. Ask only the three priority questions from the current preset logic; recommend Cash now, Peace of mind, Grow revenue or Balanced.
3. Explain the 7 score factors and make it obvious which factors currently lack data.
4. Show the first ranked results and one evidence-based suggested action per client.
5. Guide user to add a project/time entry or invoice to improve the quality of a score.

IMPORTANT
- Never fabricate a paid invoice, time entry, completed project, hours or revenue just to create a more impressive first score.
- Demo records must be visibly marked as demo and must not accidentally enter the user's real financial history.
- During demo-to-account carry-over, copy only the exact facts entered by the user. Show a confirmation summary of records being carried over.
- Make onboarding resumable; no silent data loss if user closes the page.
- Explain why confidence may say “Not enough data” and how to improve it without pressuring users to invent data.

TESTS
Fresh user, demo user, partial answers, CSV import, duplicate client, carry-over with existing records, browser reload, no fake financial records and first ranking under 3 minutes. Stop.
```

---

## PROMPT 17 — Public case study approval (`/cs/$token`)

```text
Audit and fix the public case-study approval flow. Current docs say case-study snapshots are stored in the creator's browser localStorage, which means a client on a separate device cannot reliably approve the shared link.

Inspect src/routes/cs.$token.tsx, case study functions in src/lib/local-ext.ts and CaseStudyBuilder in src/routes/app.tools.tsx.

Do not polish the current localStorage-only flow and call it done. Implement a server-backed approval record with a high-entropy, expiring and revocable token, narrow public RPC/endpoint returning only approved preview fields, rate limiting, and RLS/service-role handling appropriate for public access.

The public page should show the exact sanitized version the client is approving, identify the freelancer/workspace, explain the approval action, collect approver name if required, record timestamp/version, and show confirmation. Include unavailable/expired/revoked/already-approved states. No public route may expose internal notes, rates, costs, invoices, private client contacts or internal data.

If repository constraints or provider setup prevent this from being implemented safely, disable publishing and explain the blocker rather than pretending the share link works.

Add tests for cross-device access, expired token, revoked token, repeated approval, altered content after approval and data sanitization. Stop.
```

---

## PROMPT 18 — Terms, Privacy and production truthfulness

```text
Audit /terms and /privacy against the application that is actually deployed. Inspect the actual database tables, RLS, file uploads, analytics, auth, email, AI/voice providers, payment provider and data retention. Do not use generic boilerplate that promises services or protections we have not implemented.

Make the pages readable, scannable and mobile accessible. Clearly explain data collected, purpose, storage/retention, public invoice/case-study links, workspace roles, exports, deletion, cookies/analytics (if used), third-party providers, contact method and effective date. Remove claims about integrations or certifications that do not exist. Any legal wording that requires professional review must be clearly identified for review, not presented as verified legal advice.

Do not add tracking scripts or cookie banners without checking consent requirements and actual analytics setup. Confirm signup links and footer links work. Add route tests and check all claims against source code. Stop.
```

---

## PROMPT 19 — Monetization and plan entitlements

```text
Implement monetization only after the core value loop, persistence, Settings and pricing page pass QA. The current src/lib/plans.ts is display configuration and explicitly says billing is a placeholder. Do not simply add an “Upgrade” button.

TASKS
1. Research current subscription billing providers that accept businesses/sellers based in India. Verify official documentation for seller onboarding, payout, supported product type, subscription billing, tax/MoR handling, webhooks, refund/cancellation and checkout. Summarise source links and recommend one provider with reasons before coding.
2. Build a provider-agnostic billing adapter at the server boundary. Store secrets only as server-side secrets.
3. Add migration(s) for customer/subscription state and webhook event deduplication, with RLS policies and safe server-only access.
4. Verify webhook signatures and idempotency. Never trust a client-sent `plan` value.
5. Enforce plan limits server-side for client count, seats and usage. Handle concurrent writes at the limit.
6. Build checkout, success/cancel return handling, subscription status, renewal date, cancel flow, failed payment/past-due state, downgrade and data retention.
7. Keep exports and account deletion available on every plan. Downgrade never deletes data.
8. Show plan entitlements and usage transparently in Settings and on upgrade prompts. Do not block core access with deceptive overlays.
9. Keep Agency hidden/unavailable until assigned-client permissions, member roles and agency reports are fully verified.

Do not change the current public prices without explaining the reason and checking plan economics. Report any provider/region blocker rather than faking payment support.

Tests: signature verification, duplicate webhook, out-of-order event, cancelled subscription, grace period, plan limit race, downgrade preserving data, export, deletion and cross-workspace isolation. Stop.
```

---

## PROMPT 20 — Hostile QA / paid-SaaS readiness gate

```text
Act as a hostile production QA engineer and skeptical paying customer. Do not add new features. Test the completed ClientRank app and fix verified defects only.

TEST ACCOUNTS AND DATA
- New empty user
- User with 3 clients and sample/imported history
- User with many clients/projects/invoices
- Two different workspaces/users
- User on Free, Pro and Agency test entitlements (only if billing is integrated)

WORKFLOWS
1. Signup → onboarding → add/import clients → score ranking → reload → second browser/device.
2. Client → project → timer/manual time → expense → revision/change request → completed project → client score changes with explanation.
3. Draft invoice → save → send/share → public invoice → partial payment → remaining balance → overdue → reminder draft → full payment → reminder stops.
4. Waiting on client → deadline pause → overlapping pause → resume → dependent dates shift by working days.
5. Forecast → add lead → adjust probability → vacation leave → forecast recalculates; outreach draft remains editable and never sends.
6. Salary → received payment history → tax/cost assumptions → buffer/runway; unpaid invoices are excluded.
7. Friday review → complete/snooze → new week; stable item identity and correct expiry.
8. Each tool: run calculations, reload, open other device, verify privacy and no unintended actions.
9. Export all data → validate file. Delete account → verify workspace data and tokens are revoked according to policy.
10. Public invoice and case-study links: valid, invalid, expired, revoked, cross-tenant, field leakage and rate limiting.

EDGE CASES
- Invalid and duplicate CSV rows; spreadsheet formula injection.
- Currency decimals and rounding, large values, negative/zero boundaries, partial and overpayments.
- Browser reload while timer is running, offline/slow API, concurrent edits, duplicate form submission.
- No score data, all score weights zero, confidence exactly around 50%, exact tier thresholds.
- Multiple time zones and working-day calculations.
- Narrow screen, long client names, large tables, long notes, empty content and error content.
- Keyboard-only navigation, focus trap, contrast, reduced motion, screen-reader labels.

RUN: npm run lint (if configured), npx tsc --noEmit, npm test, npm run build, and browser QA at 375/768/1280/1440 in light and dark. Report exact test results, unresolved risks and what must be fixed before accepting money. Do not claim success for any workflow that was not actually exercised.
```

---

## 7. Page-specific acceptance checklist

Use this as the sign-off list after each page is implemented.

| Page | User can complete the job | Data survives reload / second device | No fake/dead action | Mobile + dark mode | Automated test |
|---|---|---|---|---|---|
| Today | Knows next 1–3 useful actions and can act | Yes | Yes | Yes | Yes |
| Clients | Finds and understands best/worst client | Yes | Yes | Yes | Yes |
| Client detail | Understands economics and next action | Yes | Yes | Yes | Yes |
| Projects | Tracks tasks/time/revisions/waiting with correct dates | Yes | Yes | Yes | Yes |
| Invoice list | Finds outstanding/overdue and next collection action | Yes | Yes | Yes | Yes |
| Invoice editor | Creates correct invoice and records partial/full payments | Yes | Yes | Yes | Yes |
| Public invoice | Client sees only invoice and can use payment link | Server-backed | Yes | Yes | Yes |
| Forecast | Understands booked vs weighted pipeline and low weeks | Yes | Yes | Yes | Yes |
| Salary | Understands received cash, reserves, salary and runway | Yes | Yes | Yes | Yes |
| Friday Review | Completes/snoozes a useful short list | Yes | Yes | Yes | Yes |
| Tools | Each tool produces explainable output and safe draft | Yes, except explicitly private UI preferences | Yes | Yes | Yes |
| Settings | Changes defaults, exports, deletes and manages plan | Yes | Yes | Yes | Yes |
| Landing | Understands outcome and activates | Demo carry-over only for actual user input | Yes | Yes | Yes |
| Auth | Signs in, signs up, recovers password | Session-backed | Yes | Yes | Yes |
| Case-study approval | Client can approve from a separate device | Server-backed | Yes | Yes | Yes |
| Terms/Privacy | Accurately describes deployed product | N/A | Yes | Yes | Yes |

---

## 8. What to do first tomorrow / in the next Antigravity session

Paste **PROMPT 0** first. Do not start with “make the UI beautiful”. The audit must expose local-only data, missing schema, dead ends and billing gaps.

Then complete **Batch 0**, review the plan, and begin **Batch 1** with the persistence foundation and the Today → Clients → Client detail → Projects → Invoices loop. Use the page prompts one at a time. Do not let Antigravity start all pages in parallel unless file ownership and shared data/API boundaries are defined and reviewed first.

The product does not become worth $12–$39 because it has more screens. It becomes worth paying for when the user trusts that the numbers are correct, their records are safe, every action works, and ClientRank helps them recover money or avoid unprofitable work often enough to justify the subscription.

---

## 9. Research references

All pricing was checked on 30 December 2026; competitor prices can change, vary by geography, discount or billing interval. Survey findings below are directional and population-specific, not universal guarantees.

1. Leapers, *Mental health in freelancing during 2025: Annual Report* (published 7 January 2026; 1,013 UK self-employed respondents; self-selecting online survey): https://www.leapers.co/research/2025/report/
2. IPSE, *Late Payment within the self-employed sector*: https://www.ipse.co.uk/campaigns/prompt-payment/late-payment-within-the-self-employed-sector
3. Freelancers Union, *The Freelancer's Guide To Getting Paid On Time*: https://membership.freelancersunion.org/the-freelancers-guide-to-getting-paid-on-time/
4. Bonsai pricing: https://www.hellobonsai.com/pricing
5. FreshBooks pricing: https://www.freshbooks.com/pricing
6. HoneyBook pricing and country availability: https://www.honeybook.com/pricing
7. Dubsado pricing: https://www.dubsado.com/pricing
8. Clockify pricing: https://clockify.me/pricing
9. r/freelance scope-creep discussion (qualitative anecdote, not market sizing): https://www.reddit.com/r/freelance/comments/1ozc3zq/lost_2300_to_scope_creep_on_one_project_how_do/

