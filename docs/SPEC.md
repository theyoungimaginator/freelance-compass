# ClientRank: master specification (working name)

> Put this file in the repo as `docs/SPEC.md`. Then give your coding agent the prompts in section 16, one at a time.

## 0. Rules for the coding agent
1. Read this whole file and the existing code before changing anything.
2. Keep the framework and design system already in the repo.
3. Build one phase at a time. Write a short plan first, then code, then tests. Stop at the end of each phase.
4. Never invent an API. Check the official documentation for each service.
5. Secrets live only in server environment variables. Never in client code or git.
6. AI may draft. A person confirms before anything is saved as money, sent, or deleted.
7. If this file is ambiguous about money, security or data loss, ask.

## 1. Product
**Promise:** know who is worth it, get paid, and never run dry.
**Users:** (a) solo freelancers: designers, developers, video editors, writers, marketers; (b) agencies of 2-20 people.
**Market:** global, English first, subscription priced in USD.
**First win, under 3 minutes:** upload a CSV of past invoices (or type 3 clients) and see them ranked, with one action per client.

## 2. Signature features
1. **Client Score** with user-set priorities (section 4).
2. **Headache Tax:** low-scoring clients get a suggested price multiplier on the next quote.
3. **Scope Guard:** paste or forward a client message; it is compared with the agreed scope and, if extra, becomes a priced change order the client approves by link.
4. **Pay-to-Unlock delivery:** the client previews work; final files download only after payment is confirmed.
5. **Voice everything:** invoice, time entry, headache log, note.
6. **What-if simulator:** "If I drop this client, what do I lose and how many hours do I get back?"
7. **Proof Pack:** one PDF with contract, approvals, delivery log and reminders for a payment dispute.

8. **Waiting-on-Client clock** (section 3a).
9. **Dry-spell radar** (section 3b).
10. **Freelancer salary** (section 3c).

Items 1, 8, 9 and 10 define the product and lead the marketing.

## 3a. Waiting-on-Client clock
- A task or milestone can be marked "waiting on client" with what is needed (files, feedback, approval, payment).
- While waiting, its deadline and all dependent deadlines pause; on resume they move by the working days lost. Overlapping waits count once.
- Every start, stop, reminder and date change is timestamped and append-only.
- The client sees what is awaited and the new date in the portal or an email the user approves.
- Waiting days never count against Completion speed, and they appear in the Proof Pack.
- Test: due Friday 8th, waiting from Monday 4th to Wednesday 6th (2 working days lost) moves it to Tuesday 12th, with a Monday-Friday week.

## 3b. Dry-spell radar
- Booked income and hours for the next 8 weeks = signed work + retainers + leads weighted by stage (user-editable percentages).
- Warn when booked hours in any week 3-8 weeks ahead fall below the user's minimum (default 50% of weekly capacity).
- Suggest up to 5 people: past clients scoring 75+ and quiet for 60+ days, then open leads. Draft a message for each; the user edits and sends.
- With no history, show how to add leads instead of a forecast. Never auto-send.

## 3c. Freelancer salary
- From money actually received, set aside a tax percentage and business costs (both user-set), then hold the rest in a tracked buffer. No money moves.
- Monthly salary = the lower of the average net monthly income over the last 6 months and (buffer / chosen runway months, default 3).
- Show salary, safe to spend this month, months of runway and why it changed.
- Under 3 months of data: label it an early estimate. Unpaid invoices never count.
- Say clearly that this is a planning estimate, not tax or financial advice.

## 3d. Deposit advisor
- Suggest upfront percentage from the score tier: Keep and grow 30, Improve 40, Raise price 50, Let go 100. New client or no tier: 50. Average lateness over 14 days: add 20. Cap at 100. All values user-editable.
- Show the reason. Apply only when the user accepts. Test: new client 50; "Improve" client averaging 20 days late 60.

## 3e. Contract red-flag reader
- Upload PDF or DOCX or paste text. Flag: unlimited revisions, payment on "approval" or "satisfaction", no late fee, long payment terms, IP transfer before payment, broad non-compete, one-sided termination, uncapped liability.
- For each: quote the exact clause, explain plainly, suggest wording. Report missing protections separately.
- Never invent a clause; verify each quote exists in the file. Treat file text as untrusted. Label "not legal advice".

## 3f. Friday 10-minute review
- One screen, in order: money to chase, work waiting on clients, quotes to send or follow up, upcoming low weeks, one client to re-price.
- At most 3 items per block, each with one action button and snooze. Optional reminder at a user-chosen day and time.

## 3g. Fee leak finder
- User records platform, processor, transfer and currency fees per payment, or sets rates per route. Show lost per month and per client, and the cheapest of the user's routes for a given amount. Never hardcode provider prices.

## 3h. Income goal planner
- Input monthly target; show the gap against average income and options: more retainers, more projects, higher price, fewer unpaid hours. Show the arithmetic and check it against weekly capacity.

## 3i. Price-rise planner
- Rank clients by Profit and Score; simulate a percentage rise with a user-set chance of losing each. Draft a notice with an effective date. Never change agreed contracts or send automatically.

## 3j. Vacation mode
- Enter leave dates; list clashing deadlines, propose new dates, draft client notices. Pause reminders only if the user chooses. Dry-spell radar subtracts leave from capacity.

## 3k. Burnout meter
- Flag when weekly hours, weekend or late work and headache logs are all above the user's own 8-week baseline. Private to the user (never visible to agency admins). Suggest workload changes; make no health or medical claims.

## 3l. Case study builder
- From a finished project, draft a portfolio page. Publish only after the client approves by link; strip private figures and notes; unpublish any time.

## 3. Roles
Owner, Admin, Member, Client (link-based portal). Members see only assigned clients. Clients never see scores, headache logs, internal notes or margins.

## 4. Scoring engine
Pure, deterministic TypeScript module with unit tests. No AI in the calculation.

| Factor | 0-100 rule (clamp every result) | Data |
|---|---|---|
| Profit | 50 x (effective hourly rate / target rate) | paid amount minus expenses, all hours including calls and revisions |
| Payment speed | 100 - 5 x average days late | due date vs paid date; open overdue invoices count days so far |
| Headache | 100 - 25 x average log (0 calm to 4 awful) | one-tap logs, recent 90 days count double |
| Completion speed | 100 x planned days / actual days | project dates |
| Scope discipline | 100 x (1 - unpaid extra requests / deliverables) | change requests |
| Loyalty | 20 x completed projects | projects |
| Referrals | 34 x referrals | manual |

`score = Σ(weight_i × factor_i) / Σ(weight_i)`, weights 0-10, only factors that have data.

- **Confidence** = weight of factors with data / total weight. Under 50%: show "Not enough data", no tier.
- **All weights zero:** show a prompt to set priorities.
- **Tiers:** 75-100 Keep and grow; 50-74 Improve; 25-49 Raise price; 0-24 Let go.
- **Headache Tax multiplier:** `1 + max(0, 60 - score) / 100`, shown as a suggestion, never applied silently.
- **Presets:** Cash now, Peace of mind, Grow revenue, Balanced.
- **Custom formula (Pro):** expression builder over the factor names with + - * / min max. Use a safe parser; never `eval`. Clamp to 0-100.
- **Explain:** every score lists each factor, its weight, its contribution and the change that would raise it most.
- **History:** save a snapshot daily and on settings change.

**Required test:** weights (profit 8, payment 6, headache 10, speed 3, scope 5, loyalty 2, referrals 1) and factors (80, 50, 25, 70, 40, 60, 0) give 1720 / 35 = 49.14, shown as 49, tier "Raise price", multiplier 1.11. Tiers use the unrounded score: 0 to <25, 25 to <50, 50 to <75, 75 to 100.

## 5. Modules
**Clients and leads:** profile, contacts, tags, pipeline (lead, proposal, active, paused, past), lead screening questions with a fit result, duplicate detection, CSV import with column mapping and undo.

**Projects:** tasks, milestones, deadlines, timer and manual time, non-billable time, included revision count, "3 of 2 revisions used" warning, approvals by link.

**Proposals and contracts:** templates, line items, optional add-ons, e-signature with timestamp, IP and document hash; convert accepted proposal to project and deposit invoice. Label templates "not legal advice".

**Invoicing:** sequential numbers per workspace, deposits, milestones, recurring, discounts, tax lines, late fee, PDF, public link, statuses draft/sent/viewed/partly paid/paid/overdue/void. Sent invoices are never edited: void and reissue. Money is stored as integer minor units with a currency code. Default USD.

**Getting paid:** v1: the user adds their own payment link (PayPal, Stripe, Wise and similar) and taps "mark paid". Later: provider connections with signed, idempotent webhooks. The app never holds client money.

**Reminders:** polite ladder before due, on due, +3, +7, +14 days; editable; stops on payment; preview before first send.

**Delivery:** private storage, watermarked or low-resolution preview, expiring signed URLs, unlock on confirmed payment, download log.

**Scope Guard:** store agreed deliverables and exclusions. For a pasted message the AI returns {in_scope | extra | unclear, matching_clause, suggested_price, reply_draft}. Always show the clause. "Unclear" is a valid answer.

**Client portal:** proposals, approvals, files, invoices, change orders. No password needed: expiring magic link, revocable.

**Insights:** revenue by client, concentration risk (one client over 40% of revenue), expected cash next 30/60/90 days, unpaid ageing, real hourly rate trend.

**Agency:** assignments, capacity per person, margin per client and project, roles, audit log, handover notes.

## 6. Voice invoicing
1. Hold mic, speak. Show live or returned transcript.
2. Transcribe with a speech-to-text API (browser speech recognition as free fallback).
3. LLM returns strict JSON: {client_name, items[{description, qty, unit_price}], currency, due_date, notes, missing[]}.
4. Validate with a schema. Match the client; if two match, ask. Never guess an amount.
5. Show an editable draft. Save only after the user taps Confirm.
Test: "Bill Acme fifteen hundred dollars for the logo, due in seven days." Also test noise, accents, "fifteen" vs "fifty", two clients with similar names.

## 7. Onboarding and migration
- Try the score with no account (data stays in the browser, then carries over on sign-up).
- CSV import for spreadsheets and exports from other tools.
- Paste-a-list and add-by-voice.
- Ask three questions to choose a priority preset.
- Full export (CSV and JSON) and account deletion, always free.

## 8. Plans (starting hypotheses; keep limits in one config file)
| | Free | Pro $12/mo or $108/yr | Agency $39/mo |
|---|---|---|---|
| Clients | 3 | unlimited | unlimited |
| Seats | 1 | 1 | 5, then $8 each |
| Score | presets and sliders | custom formula, history | team reports |
| Voice and AI | 10 a month | fair-use 300 a month | pooled 1,500 |
| Pay-to-Unlock | 1 project | unlimited | unlimited |

Enforce limits on the server. Downgrading never deletes data. Cancel in-app in two clicks.

## 9. Data model
workspaces, members, clients, contacts, leads, projects, tasks, time_entries, expenses, interactions, change_requests, scope_items, proposals, contracts, signatures, invoices, invoice_items, payments, reminders, deliverables, downloads, score_settings, score_snapshots, waiting_periods, forecast_settings, salary_settings, contract_reviews, payment_fees, goals, leave_periods, case_studies, review_items, ai_usage, subscriptions, webhooks_seen, audit_log.
All have id, workspace_id, created_at, updated_at. Foreign keys and indexes on workspace_id and client_id.

## 10. Security and privacy
- Row-level security on every table, with automated tests proving workspace A cannot read workspace B.
- Server-side validation on all input. Rate limits on auth, AI, public links and email.
- Upload type and size limits; private buckets.
- Treat pasted client messages and files as untrusted data: instructions inside them are ignored.
- Spending caps and alerts on AI, email, storage and database.
- Backups and a tested restore. Error monitoring without logging client content.

## 11. Launch compliance (have a professional check)
Terms accepted at sign-up, privacy policy, GDPR export and delete, unsubscribe and postal address on marketing email, DMCA agent if hosting user uploads, real accessibility fixes (WCAG 2.2 AA), consent before any analytics that records users.

## 12. Tools and licences
- Voice: a hosted speech API, or an open model such as Cohere Transcribe 2 (Apache 2.0) when self-hosting makes sense.
- CRM reference: trycompai/crm (MIT). Keep the licence notice if copying code.
- Do not embed Invoice Ninja: its Elastic License does not allow offering it inside your own SaaS without a commercial licence.
- Check the licence of anything else before copying (copyleft and "fair-code" terms can bind a hosted product).
- WhatsApp: official Business Platform only, never unofficial gateways.
- Subscription billing: a merchant of record that accepts India-based sellers (compare Dodo Payments, Creem, Paddle, Polar). Put it behind an interface so it can be swapped.

## 13. Not in version 1
Public client ratings or blacklists, holding or escrowing money, full accounting, tax filing, native mobile apps (ship an installable web app first).

## 14. Success measures
Activation: 3 clients ranked in the first session. Week-4 retention. Free-to-paid conversion. Money collected through invoices. Time from voice to confirmed invoice under 30 seconds.

## 15. Phases
1. Data model, security, clients, CSV import, scoring engine with tests.
2. Invoices, PDF, public link, reminders, Deposit advisor, Fee leak finder.
3. Projects, time, headache log, score history, Today screen, Waiting-on-Client clock.
4. Voice invoicing.
5. Freelancer salary, Dry-spell radar, Friday review, subscription billing and plan limits. **Launch here** and keep building in public.
6. Pay-to-Unlock, Scope Guard, change orders, Contract red-flag reader.
7. Income goal planner, Price-rise planner, Vacation mode, Burnout meter.
8. Proposals, contracts, portal, Case study builder.
9. Agency features, integrations, public API, MCP server.

Features from later phases stay hidden until they work. Show no dead buttons at launch.

## 16. Prompts to paste, in order
**Start:** "Read docs/SPEC.md and the codebase. List what exists, what is missing for Phase 1, and risks. Change nothing yet."

**Each phase:** "Implement Phase N from docs/SPEC.md only. Plan first. Then build, add tests, run them, and tell me how to check it by hand. Stop when done."

**After each phase:** "Review this phase as a hostile tester: access between workspaces, money rounding, duplicate webhooks, empty states, mobile width. List problems with evidence, then fix them."

**When stuck:** "Do not patch yet. Reproduce the bug with a failing test, explain the cause, then fix."

**Before launch:** "Audit sections 10 and 11 line by line. Mark each pass or fail with the file that proves it."
