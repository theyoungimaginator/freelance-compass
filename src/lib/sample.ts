import { addDays } from "date-fns";
import { isoDate } from "./format";
import { computeInsights, rankClients } from "./metrics";
import { DEFAULT_WEIGHTS } from "./score";
import type { Client, Interaction, Project, WorkspaceData } from "./types";

const WS = "demo-workspace";

/** Realistic sample workspace, dated relative to `now` so it never goes stale. */
export function buildSample(now: Date): WorkspaceData {
  const d = (offset: number) => isoDate(addDays(now, offset));
  const ts = (offset: number, hour = 10) => {
    const x = addDays(now, offset);
    x.setHours(hour, 0, 0, 0);
    return x.toISOString();
  };
  // Keeps recent payments inside the current month so Salary has something to show.
  const monthStart = isoDate(now).slice(0, 8) + "01";
  const thisMonth = (offset: number) => (d(offset) < monthStart ? monthStart : d(offset));

  const data: WorkspaceData = {
    mode: "demo",
    workspace: {
      id: WS,
      name: "Northlight Studio",
      owner_id: null,
      currency: "USD",
      target_hourly_rate: 95,
      payment_link: null,
      plan: "free",
    },
    member: { id: "m-1", workspace_id: WS, user_id: null, role: "owner", display_name: "Maya Okafor", email: "maya@northlight.example" },
    members: [],
    clients: [],
    projects: [],
    tasks: [],
    time_entries: [],
    interactions: [],
    change_requests: [],
    invoices: [],
    invoice_items: [],
    payments: [],
    score_settings: [
      { id: "ss-1", workspace_id: WS, w_profit: 8, w_payment: 6, w_scope: 5, w_calm: 10, w_volume: 0, w_loyalty: 2, w_headache: 10, w_speed: 3, w_referrals: 1 },
    ],
    score_snapshots: [],
    deliverables: [],
    leads: [],
    waiting_periods: [],
    forecast_settings: [{ id: "fs-1", workspace_id: WS, weekly_capacity_hours: 32, low_week_threshold_hours: 16 }],
    salary_settings: [
      { id: "sal-1", workspace_id: WS, monthly_salary: 4200, tax_rate_pct: 25, monthly_expenses: 650, buffer_balance: 9800, buffer_target_months: 3 },
    ],
    contract_reviews: [],
    payment_fees: [
      { id: "fee-1", workspace_id: WS, payment_id: null, provider: "Card processor", amount: 87.3, incurred_on: d(-12) },
      { id: "fee-2", workspace_id: WS, payment_id: null, provider: "Bank wire", amount: 25, incurred_on: d(-33) },
    ],
    goals: [{ id: "goal-1", workspace_id: WS, kind: "annual_income", target_amount: 96000, period_start: d(-200), period_end: d(165) }],
    leave_periods: [{ id: "leave-1", workspace_id: WS, label: "Spring break", starts_on: d(70), ends_on: d(77) }],
    case_studies: [],
    review_items: [],
  };
  data.members.push(data.member);

  const client = (id: string, name: string, contact: string, monthsAgo: number, notes: string, referrals: number | null = null): Client => {
    const c: Client = {
      id,
      workspace_id: WS,
      name,
      contact_name: contact,
      email: `${contact.split(" ")[0]?.toLowerCase() ?? "hello"}@${id.slice(2)}.example`,
      status: "active",
      notes,
      first_worked_on: d(-monthsAgo * 30),
      referrals,
    };
    data.clients.push(c);
    return c;
  };
  const project = (p: Omit<Project, "workspace_id" | "start_date"> & { startedDaysAgo: number }) => {
    const { startedDaysAgo, ...row } = p;
    data.projects.push({ ...row, workspace_id: WS, start_date: d(-startedDaysAgo) });
  };
  let n = 0;
  const id = (prefix: string) => `${prefix}-${++n}`;
  const tasks = (projectId: string, list: [title: string, hours: number, done: boolean, due: number][]) =>
    list.forEach(([title, estimate_hours, done, due], position) =>
      data.tasks.push({ id: id("t"), workspace_id: WS, project_id: projectId, title, done, estimate_hours, due_date: d(due), position }),
    );
  const time = (projectId: string, totalHours: number, fromDaysAgo: number, toDaysAgo: number) => {
    const count = Math.max(1, Math.ceil(totalHours / 5));
    for (let i = 0; i < count; i++) {
      const offset = -Math.round(fromDaysAgo - ((fromDaysAgo - toDaysAgo) * i) / Math.max(1, count - 1));
      const minutes = Math.round((totalHours * 60) / count);
      const start = new Date(ts(offset, 9));
      data.time_entries.push({
        id: id("te"),
        workspace_id: WS,
        project_id: projectId,
        task_id: null,
        user_id: null,
        started_at: start.toISOString(),
        ended_at: new Date(start.getTime() + minutes * 60000).toISOString(),
        minutes,
        note: null,
        billable: true,
      });
    }
  };
  const invoice = (
    num: number,
    clientId: string,
    projectId: string | null,
    status: "draft" | "sent" | "paid",
    issue: number,
    due: number,
    paid: string | null,
    items: [description: string, quantity: number, unit: number][],
  ) => {
    const invId = `inv-${num}`;
    data.invoices.push({
      id: invId,
      workspace_id: WS,
      client_id: clientId,
      project_id: projectId,
      number: `NL-${num}`,
      status,
      issue_date: d(issue),
      due_date: d(due),
      paid_at: paid,
      notes: "Thank you for your business.",
      tax_rate: 0,
      public_token: `demo-${num}`,
    });
    let total = 0;
    items.forEach(([description, quantity, unit_price], position) => {
      total += quantity * unit_price;
      data.invoice_items.push({ id: id("ii"), workspace_id: WS, invoice_id: invId, description, quantity, unit_price, position });
    });
    if (status === "paid" && paid)
      data.payments.push({ id: id("pay"), workspace_id: WS, invoice_id: invId, amount: total, paid_at: paid, method: "Bank transfer" });
  };
  const log = (clientId: string, kind: Interaction["kind"], label: string, offset: number, severity: number | null = null, note: string | null = null) =>
    data.interactions.push({ id: id("int"), workspace_id: WS, client_id: clientId, kind, label, severity, occurred_at: ts(offset), note });

  // 1. Harbor & Vine: profitable, pays on time.
  client("c-harborvine", "Harbor & Vine", "Elena Marsh", 14, "Wine retailer. Clear briefs, one decision maker.", 2);
  project({ id: "p-catalogue", client_id: "c-harborvine", name: "Spring catalogue site", status: "done", billing_type: "fixed", budget: 9000, hourly_rate: null, included_revisions: 3, used_revisions: 2, deadline: d(-20), completed_at: d(-22), startedDaysAgo: 95 });
  project({ id: "p-loyalty", client_id: "c-harborvine", name: "Loyalty email series", status: "active", billing_type: "hourly", budget: null, hourly_rate: 110, included_revisions: 2, used_revisions: 0, deadline: d(18), startedDaysAgo: 16 });
  tasks("p-loyalty", [["Audit current emails", 4, true, -9], ["Welcome sequence copy", 6, true, -2], ["Template design", 8, false, 6], ["Build and test in ESP", 6, false, 15]]);
  time("p-catalogue", 62, 92, 22);
  time("p-loyalty", 18, 15, 1);
  invoice(1031, "c-harborvine", "p-catalogue", "paid", -75, -61, d(-63), [["Catalogue site, milestone 1", 1, 4500]]);
  invoice(1038, "c-harborvine", "p-catalogue", "paid", -40, -12, thisMonth(-12), [["Catalogue site, final milestone", 1, 4500]]);
  invoice(1044, "c-harborvine", "p-loyalty", "sent", -6, 8, null, [["Loyalty email series, 18 hours", 18, 110]]);
  log("c-harborvine", "meeting", "Kick-off for loyalty emails", -16);
  log("c-harborvine", "note", "Asked for a quote on a holiday campaign", -3);

  // 2. Kestrel Analytics: biggest account, pays a few days late.
  client("c-kestrel", "Kestrel Analytics", "Devon Park", 20, "B2B SaaS. Product team is organised; finance pays in batches.");
  project({ id: "p-dashboard", client_id: "c-kestrel", name: "Dashboard redesign", status: "active", billing_type: "fixed", budget: 14000, hourly_rate: null, included_revisions: 2, used_revisions: 2, deadline: d(24), startedDaysAgo: 70 });
  project({ id: "p-retainer", client_id: "c-kestrel", name: "Design system retainer", status: "active", billing_type: "hourly", budget: null, hourly_rate: 100, included_revisions: 0, used_revisions: 0, deadline: d(56), startedDaysAgo: 120 });
  tasks("p-dashboard", [["Research synthesis", 14, true, -50], ["Information architecture", 18, true, -30], ["Core screens, hi-fi", 40, true, -8], ["Reporting views", 22, false, 9], ["Empty and error states", 10, false, 16], ["Handoff and QA pass", 14, false, 23]]);
  tasks("p-retainer", [["Component requests, this month", 12, false, 25], ["Token cleanup", 6, false, 40], ["Docs refresh", 6, false, 55]]);
  time("p-dashboard", 118, 68, 1);
  time("p-retainer", 30, 110, 4);
  invoice(1029, "c-kestrel", "p-dashboard", "paid", -66, -52, d(-46), [["Dashboard redesign, 50% deposit", 1, 7000]]);
  invoice(1040, "c-kestrel", "p-retainer", "paid", -32, -18, thisMonth(-14), [["Design system retainer, 30 hours", 30, 100]]);
  invoice(1045, "c-kestrel", "p-dashboard", "sent", -11, 3, null, [["Dashboard redesign, final 50%", 1, 7000]]);
  log("c-kestrel", "call", "Sprint review", -8);
  log("c-kestrel", "headache", "Late reply", -21, 1);

  // 3. Fernway Clinics: fine people, constant scope creep.
  client("c-fernway", "Fernway Clinics", "Priya Nair", 6, "Healthcare group. Feedback arrives from five stakeholders.");
  project({ id: "p-portal", client_id: "c-fernway", name: "Patient portal UX", status: "waiting", billing_type: "fixed", budget: 8000, hourly_rate: null, included_revisions: 2, used_revisions: 4, deadline: d(12), startedDaysAgo: 80 });
  tasks("p-portal", [["Journey mapping", 16, true, -60], ["Booking flow", 30, true, -25], ["Results and messages", 24, true, -10], ["Accessibility pass", 10, false, 5], ["Final revisions", 12, false, 11]]);
  time("p-portal", 104, 78, 5);
  data.waiting_periods.push(
    { id: "w-1", workspace_id: WS, project_id: "p-portal", reason: "Brand guidelines from client", started_at: ts(-41), ended_at: ts(-38) },
    { id: "w-2", workspace_id: WS, project_id: "p-portal", reason: "Sign-off on booking flow", started_at: ts(-4), ended_at: null },
  );
  data.change_requests.push(
    { id: "cr-1", workspace_id: WS, project_id: "p-portal", title: "Add family accounts", status: "absorbed", amount: null, requested_at: d(-44) },
    { id: "cr-2", workspace_id: WS, project_id: "p-portal", title: "Second language toggle", status: "absorbed", amount: null, requested_at: d(-27) },
    { id: "cr-3", workspace_id: WS, project_id: "p-portal", title: "Insurance upload step", status: "requested", amount: 1400, requested_at: d(-5) },
  );
  invoice(1034, "c-fernway", "p-portal", "paid", -58, -44, d(-35), [["Patient portal UX, 50% deposit", 1, 4000]]);
  invoice(1046, "c-fernway", "p-portal", "sent", -9, 5, null, [["Patient portal UX, final 50%", 1, 4000]]);
  log("c-fernway", "headache", "Scope creep", -44, 2, "Family accounts added mid-sprint");
  log("c-fernway", "headache", "Scope creep", -27, 2);
  log("c-fernway", "email", "Sent booking flow for sign-off", -4);

  // 4. Brightside Events: slow payer, many headaches, score falling.
  client("c-brightside", "Brightside Events", "Marco Ruiz", 4, "Festival organiser. Everything is urgent, replies are slow.");
  project({ id: "p-festival", client_id: "c-brightside", name: "Festival microsite", status: "active", billing_type: "fixed", budget: 5200, hourly_rate: null, included_revisions: 2, used_revisions: 5, deadline: d(9), startedDaysAgo: 75 });
  tasks("p-festival", [["Landing and line-up pages", 30, true, -40], ["Ticketing integration", 24, true, -15], ["Schedule builder", 20, true, -6], ["Sponsor page changes", 5, false, 3], ["Launch checklist", 7, false, 8]]);
  time("p-festival", 90, 72, 1);
  data.time_entries.push({
    id: id("te"),
    workspace_id: WS,
    project_id: "p-festival",
    task_id: null,
    user_id: null,
    started_at: ts(-12, 16),
    ended_at: ts(-12, 18),
    minutes: 360,
    note: "Unbilled revision calls and follow-ups",
    billable: false,
  });
  invoice(1033, "c-brightside", "p-festival", "paid", -60, -46, d(-25), [["Festival microsite, 50% deposit", 1, 2600]]);
  invoice(1041, "c-brightside", "p-festival", "sent", -31, -17, null, [["Festival microsite, milestone 2", 1, 2600]]);
  log("c-brightside", "headache", "Chased payment", -30, 2);
  log("c-brightside", "headache", "Urgent 'quick' request", -19, 2, "Sunday evening, new sponsor tier");
  log("c-brightside", "headache", "Ghosted", -13, 2);
  log("c-brightside", "headache", "Rude tone", -7, 3);
  log("c-brightside", "headache", "Late reply", -2, 1);
  data.change_requests.push({ id: "cr-4", workspace_id: WS, project_id: "p-festival", title: "Extra sponsor tier layout", status: "absorbed", amount: null, requested_at: d(-19) });

  // 5. Tallow & Thread: calm, but priced too low.
  client("c-tallow", "Tallow & Thread", "Ines Abara", 11, "Small candle brand. Lovely to work with, old pricing.", 1);
  project({ id: "p-photos", client_id: "c-tallow", name: "Product photo edits", status: "active", billing_type: "hourly", budget: null, hourly_rate: 60, included_revisions: 1, used_revisions: 1, deadline: d(30), startedDaysAgo: 150 });
  tasks("p-photos", [["Autumn range, 40 shots", 12, true, -20], ["Gift sets, 24 shots", 6, false, 12], ["Marketplace crops", 4, false, 28]]);
  time("p-photos", 40, 145, 6);
  invoice(1030, "c-tallow", "p-photos", "paid", -70, -56, d(-58), [["Photo edits, 20 hours", 20, 60]]);
  invoice(1042, "c-tallow", "p-photos", "paid", -24, -10, thisMonth(-10), [["Photo edits, 20 hours", 20, 60]]);
  log("c-tallow", "note", "Mentioned a spring range in March", -10);

  // 6. Orbit Freight: good rate, pays very late.
  client("c-orbit", "Orbit Freight", "Sam Whitlock", 9, "Logistics firm. Strong budget, accounts department is a black hole.");
  project({ id: "p-driver", client_id: "c-orbit", name: "Driver app onboarding", status: "done", billing_type: "fixed", budget: 11000, hourly_rate: null, included_revisions: 3, used_revisions: 3, deadline: d(-38), completed_at: d(-40), startedDaysAgo: 130 });
  time("p-driver", 98, 128, 40);
  invoice(1027, "c-orbit", "p-driver", "paid", -100, -86, d(-60), [["Driver app onboarding, 50% deposit", 1, 5500]]);
  invoice(1036, "c-orbit", "p-driver", "sent", -48, -34, null, [["Driver app onboarding, final 50%", 1, 5500]]);
  log("c-orbit", "headache", "Chased payment", -24, 2);
  log("c-orbit", "headache", "Chased payment", -9, 2, "Third reminder, no reply from accounts");

  // 7. Juniper Labs: brand new, so most factors have no data yet.
  client("c-juniper", "Juniper Labs", "Tova Lind", 0, "Biotech startup. Signed last week.");
  project({ id: "p-brand", client_id: "c-juniper", name: "Brand refresh discovery", status: "active", billing_type: "fixed", budget: 6000, hourly_rate: null, included_revisions: 2, used_revisions: 0, deadline: d(38), startedDaysAgo: 3 });
  tasks("p-brand", [["Stakeholder interviews", 10, false, 10], ["Audit and moodboards", 14, false, 22], ["Direction workshop", 6, false, 30], ["Guidelines draft", 12, false, 37]]);
  invoice(1047, "c-juniper", "p-brand", "draft", 0, 14, null, [["Brand refresh discovery, 40% deposit", 1, 2400]]);

  data.deliverables.push(
    { id: "dl-1", workspace_id: WS, project_id: "p-dashboard", title: "Reporting views prototype", status: "pending", due_date: d(9), delivered_at: null },
    { id: "dl-2", workspace_id: WS, project_id: "p-portal", title: "Booking flow, final", status: "sent", due_date: d(-4), delivered_at: d(-4) },
    { id: "dl-3", workspace_id: WS, project_id: "p-festival", title: "Schedule builder", status: "approved", due_date: d(-6), delivered_at: d(-7) },
  );
  data.leads.push(
    { id: "l-1", workspace_id: WS, name: "Booking flow audit", company: "Mossgate Hotels", stage: "quote_due", est_value: 7500, probability: 50, expected_start: d(21), est_weeks: 4, weekly_hours: 15, note: "Asked for a quote by Friday" },
    { id: "l-2", workspace_id: WS, name: "Dashboard phase 2", company: "Kestrel Analytics", stage: "quoted", est_value: 12000, probability: 70, expected_start: d(35), est_weeks: 6, weekly_hours: 18, note: null },
    { id: "l-3", workspace_id: WS, name: "Packaging refresh", company: "Paloma Bakery", stage: "new", est_value: 2800, probability: 20, expected_start: null, est_weeks: 2, weekly_hours: 12, note: "Intro call booked" },
    { id: "l-4", workspace_id: WS, name: "Dispatcher app", company: "Orbit Freight", stage: "quote_due", est_value: 9000, probability: 30, expected_start: d(42), est_weeks: 5, weekly_hours: 16, note: "Quote with 50% upfront" },
  );

  // Weekly score history, anchored on today's score so the trend column is coherent.
  const drift: Record<string, number> = {
    "c-harborvine": -3,
    "c-kestrel": 1,
    "c-fernway": 4,
    "c-brightside": 12,
    "c-tallow": -1,
    "c-orbit": 8,
  };
  const ranked = rankClients(computeInsights(data, now).clients, DEFAULT_WEIGHTS, data, now);
  for (const view of ranked) {
    const delta = drift[view.client.id];
    if (view.score === null || delta === undefined) continue;
    for (let week = 8; week >= 1; week--) {
      const wobble = ((week * 7 + view.client.name.length) % 5) - 2;
      const score = Math.max(0, Math.min(100, view.score + (delta * Math.min(week, 4)) / 4 + (week > 1 ? wobble * 0.6 : 0)));
      data.score_snapshots.push({
        id: id("snap"),
        workspace_id: WS,
        client_id: view.client.id,
        score: Math.round(score * 10) / 10,
        tier: view.tier.key,
        taken_on: d(-week * 7),
      });
    }
  }
  return data;
}
