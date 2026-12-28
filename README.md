# Freelance Compass

Build the interface of **ClientRank** (working name), a web app for freelancers and small agencies.
Promise: "Know who is worth it, get paid, and never run dry."

**Scope of this build:** interface, navigation, sign-up/sign-in, database tables with row-level security, and realistic sample data. Leave AI, voice, payments and email as clearly labelled placeholders. They will be built later in another editor.

**Stack:** React, TypeScript, Tailwind, shadcn/ui, and my own Supabase project (keep all schema changes as SQL migrations in the repo). All UI text in English. Subscription prices in USD.

**Screens**
1. Landing: headline, live demo of the score sliders, pricing, FAQ, links to Terms and Privacy.
2. Today: money overdue, invoices due this week, clients whose score dropped, one suggested action each.
3. Clients: ranked table (rank, name, score 0-100, tier, real hourly rate, amount owed, trend). Weight sliders sit above the table and re-rank it instantly.
4. Client page: score breakdown per factor, timeline, projects, invoices, headache log buttons.
5. Projects: tasks, timer, included revisions vs used.
6. Invoices: list, editor, public invoice page. Large microphone button (placeholder).
7. Forecast: booked work for the next 8 weeks with low weeks flagged (dry-spell radar).
8. Salary: safe to spend this month, buffer and months of runway.
On Projects, add a "Waiting on client" button that pauses the deadline.
9. Weekly review: chase, waiting, quote, low weeks, one client to re-price.
10. Tools: contract check, fee leaks, income goal, price rise, vacation mode, burnout, case studies (placeholders, hidden behind a feature flag).
11. Settings: profile, target hourly rate, payment link, data export, delete account, plan.

**Tables:** workspaces, members, clients, projects, tasks, time_entries, interactions, change_requests, invoices, invoice_items, payments, score_settings, score_snapshots, deliverables, leads, waiting_periods, forecast_settings, salary_settings, contract_reviews, payment_fees, goals, leave_periods, case_studies, review_items. Every row has workspace_id. A user can read or write only rows of workspaces they belong to.

**Design:** calm, dense, fast; mobile first; light and dark. One accent colour. Tier shown with a text label as well as colour. Avoid purple gradients, glows, emoji icons and cards inside cards. Every screen has empty, loading and error states.

**Score (show it working on the sample data):** score = sum(weight x factor) / sum(weight). Factors are 0-100. Factors with no data are left out of both sums.

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/c92e759a-21f9-51eb-9661-842df1ab9b1d).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
