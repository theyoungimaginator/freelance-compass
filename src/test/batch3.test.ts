import { describe, expect, it } from "vitest";
import { buildOutreachSuggestions, computeForecast, DEFAULT_STAGE_PROBABILITIES } from "@/lib/forecast";
import { buildInvoiceHtml, nextSequentialInvoiceNumber, planVoidAndReissue } from "@/lib/invoice-pdf";
import { computeInsights, rankClients } from "@/lib/metrics";
import { addMinor, computeInvoiceTotalsMinor, formatMinor, fromMinor, mulMinor, pctOfMinor, subMinor, toMinor } from "@/lib/money";
import { buildReminderSchedule, DEFAULT_REMINDER_LADDER, formatReminderForClipboard, isReminderActive } from "@/lib/reminders";
import { computeSalaryPlan, SALARY_DISCLAIMER } from "@/lib/salary";
import { buildSample } from "@/lib/sample";
import { DEFAULT_WEIGHTS } from "@/lib/score";
import type { Invoice, InvoiceItem, WorkspaceData } from "@/lib/types";

function makeEmptyWorkspace(now: Date): WorkspaceData {
  return {
    mode: "demo",
    workspace: {
      id: "ws-test",
      name: "Test Studio",
      owner_id: null,
      currency: "USD",
      target_hourly_rate: 100,
      payment_link: "https://pay.example.com/test",
      plan: "free",
    },
    member: { id: "m-1", workspace_id: "ws-test", user_id: null, role: "owner", display_name: "Alex", email: "alex@example.com" },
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
    score_settings: [{ id: "ss-1", workspace_id: "ws-test", w_profit: 8, w_payment: 6, w_scope: 5, w_calm: 10, w_volume: 0, w_loyalty: 2, w_headache: 10, w_speed: 3, w_referrals: 1 }],
    score_snapshots: [],
    deliverables: [],
    leads: [],
    waiting_periods: [],
    forecast_settings: [{ id: "fs-1", workspace_id: "ws-test", weekly_capacity_hours: 40, low_week_threshold_hours: 20 }],
    salary_settings: [{ id: "sal-1", workspace_id: "ws-test", monthly_salary: 0, tax_rate_pct: 25, monthly_expenses: 500, buffer_balance: 9000, buffer_target_months: 3 }],
    contract_reviews: [],
    payment_fees: [],
    goals: [],
    leave_periods: [],
    case_studies: [],
    review_items: [],
  };
}

describe("minor-unit money math (src/lib/money.ts)", () => {
  it("handles exact integer arithmetic without floating-point drift", () => {
    expect(toMinor(19.99, "USD")).toBe(1999);
    expect(toMinor(0.1, "USD") + toMinor(0.2, "USD")).toBe(30);
    expect(fromMinor(addMinor(toMinor(0.1), toMinor(0.2)), "USD")).toBe(0.3);
    expect(subMinor(toMinor(100), toMinor(33.33))).toBe(6667);
    expect(mulMinor(toMinor(19.99), 3)).toBe(5997);
    expect(pctOfMinor(toMinor(100), 8.25)).toBe(825);
  });

  it("supports zero-decimal and three-decimal currencies", () => {
    expect(toMinor(1500, "JPY")).toBe(1500);
    expect(formatMinor(1500, "JPY")).toBe("¥1,500");
    expect(toMinor(12.345, "KWD")).toBe(12345);
    expect(fromMinor(12345, "KWD")).toBe(12.345);
  });

  it("computes invoice totals accurately in minor units", () => {
    const totals = computeInvoiceTotalsMinor(
      [
        { quantity: 2, unit_price: 150.25 },
        { quantity: 1.5, unit_price: 99.99 },
      ],
      10,
      [100],
      "USD",
    );
    // 2 * 15025 = 30050; 1.5 * 9999 = 14998.5 -> 14999; subtotal = 45049
    expect(totals.subtotalMinor).toBe(45049);
    // 10% tax = 4504.9 -> 4505
    expect(totals.taxMinor).toBe(4505);
    expect(totals.totalMinor).toBe(49554);
    expect(totals.paidMinor).toBe(10000);
    expect(totals.dueMinor).toBe(39554);
  });
});

describe("Dry-Spell Radar forecast (src/lib/forecast.ts)", () => {
  it("builds 8 weeks and flags low weeks below 50% capacity in weeks 3–8", () => {
    const now = new Date("2026-06-01T10:00:00"); // Monday
    const data = makeEmptyWorkspace(now);
    data.clients.push({ id: "c1", workspace_id: "ws-test", name: "Acme", contact_name: "Sam", email: "sam@acme.test", status: "active", notes: null, first_worked_on: "2026-01-01" });
    data.projects.push({
      id: "p1",
      workspace_id: "ws-test",
      client_id: "c1",
      name: "Site build",
      status: "active",
      billing_type: "hourly",
      budget: null,
      hourly_rate: 100,
      included_revisions: 2,
      used_revisions: 0,
      start_date: "2026-06-01",
      deadline: "2026-06-12", // 2 weeks only
    });
    data.tasks.push({ id: "t1", workspace_id: "ws-test", project_id: "p1", title: "Build", done: false, estimate_hours: 60, due_date: "2026-06-12", position: 0 });
    data.leads.push({
      id: "l1",
      workspace_id: "ws-test",
      name: "Phase 2",
      company: "Acme",
      stage: "quoted",
      est_value: 4000,
      probability: 70,
      expected_start: "2026-06-15", // week 3
      est_weeks: 2,
      weekly_hours: 20,
      note: null,
    });

    const insights = computeInsights(data, now);
    const forecast = computeForecast(data, insights.projects, now, { stageProbabilities: DEFAULT_STAGE_PROBABILITIES });

    expect(forecast.weeks).toHaveLength(8);
    expect(forecast.hasHistory).toBe(true);
    // Weeks 1-2 have ~30h booked each (above 20h threshold)
    expect(forecast.weeks[0]?.low).toBe(false);
    expect(forecast.weeks[1]?.low).toBe(false);
    // Week 3 has 14h weighted pipeline (20h * 70%), 0h booked -> low
    expect(forecast.weeks[2]?.pipelineHours).toBe(14);
    expect(forecast.weeks[2]?.low).toBe(true);
    expect(forecast.drySpellWarning).toBe(true);
    expect(forecast.radarLowWeeks.length).toBeGreaterThanOrEqual(6);

    // Editable stage probabilities immediately re-weight pipeline
    const reweighted = computeForecast(data, insights.projects, now, {
      stageProbabilities: { new: 10, quote_due: 50, quoted: 90 },
      useStageProbabilities: true,
    });
    expect(reweighted.weeks[2]?.pipelineHours).toBe(18);
  });

  it("subtracts Vacation Mode leave_periods directly from weekly capacity", () => {
    const now = new Date("2026-06-01T10:00:00"); // Monday
    const data = makeEmptyWorkspace(now);
    data.leave_periods.push({
      id: "lv1",
      workspace_id: "ws-test",
      label: "Summer holiday",
      starts_on: "2026-06-15", // Full Week 3 (Mon-Fri)
      ends_on: "2026-06-19",
    });
    data.leave_periods.push({
      id: "lv2",
      workspace_id: "ws-test",
      label: "Long weekend",
      starts_on: "2026-06-22", // Mon-Tue of Week 4 (2 workdays)
      ends_on: "2026-06-23",
    });

    const insights = computeInsights(data, now);
    const forecast = computeForecast(data, insights.projects, now);

    // Full leave week => capacity drops from 40 to 0, NOT flagged as a low week
    expect(forecast.weeks[2]?.leaveHours).toBe(40);
    expect(forecast.weeks[2]?.capacity).toBe(0);
    expect(forecast.weeks[2]?.low).toBe(false);
    expect(forecast.weeks[2]?.leaveLabels).toContain("Summer holiday");

    // 2 leave workdays => 16h subtracted, capacity = 24h, threshold = 12h (50%)
    expect(forecast.weeks[3]?.leaveHours).toBe(16);
    expect(forecast.weeks[3]?.capacity).toBe(24);
    expect(forecast.weeks[3]?.threshold).toBe(12);
    expect(forecast.weeks[3]?.low).toBe(true);
  });

  it("picks up to 5 warm outreach suggestions: 75+ clients quiet 60+ days first, then open leads", () => {
    const now = new Date("2026-06-15T10:00:00");
    const data = makeEmptyWorkspace(now);

    // Client A: high score (>=75), quiet 90 days -> MUST be first
    data.clients.push({ id: "c-high-quiet", workspace_id: "ws-test", name: "Quiet Star", contact_name: "Maya", email: "maya@star.test", status: "paused", notes: null, first_worked_on: "2025-10-01", referrals: 3 });
    data.projects.push({ id: "p-a", workspace_id: "ws-test", client_id: "c-high-quiet", name: "Done site", status: "done", billing_type: "fixed", budget: 10000, hourly_rate: null, included_revisions: 2, used_revisions: 1, start_date: "2026-01-01", deadline: "2026-02-01", completed_at: "2026-01-28" });
    data.time_entries.push({ id: "te-a", workspace_id: "ws-test", project_id: "p-a", task_id: null, user_id: null, started_at: "2026-01-15T09:00:00Z", ended_at: "2026-01-15T19:00:00Z", minutes: 3000, note: null, billable: true });
    data.invoices.push({ id: "inv-a", workspace_id: "ws-test", client_id: "c-high-quiet", project_id: "p-a", number: "INV-1001", status: "paid", issue_date: "2026-01-20", due_date: "2026-02-01", paid_at: "2026-01-30", notes: null, tax_rate: 0, public_token: "t-a" });
    data.invoice_items.push({ id: "ii-a", workspace_id: "ws-test", invoice_id: "inv-a", description: "Work", quantity: 1, unit_price: 10000, position: 0 });
    data.payments.push({ id: "pay-a", workspace_id: "ws-test", invoice_id: "inv-a", amount: 10000, paid_at: "2026-01-30", method: "ACH" });
    data.deliverables.push({ id: "dl-a", workspace_id: "ws-test", project_id: "p-a", title: "Site", status: "approved", due_date: "2026-02-01", delivered_at: "2026-01-28" });
    data.interactions.push({ id: "int-a", workspace_id: "ws-test", client_id: "c-high-quiet", kind: "headache", label: "Smooth", severity: 0, occurred_at: "2026-01-25T10:00:00Z", note: null });

    // Client B: high score, active 5 days ago -> MUST NOT appear in quiet clients
    data.clients.push({ id: "c-high-recent", workspace_id: "ws-test", name: "Recent Star", contact_name: "Leo", email: "leo@star.test", status: "active", notes: null, first_worked_on: "2026-01-01", referrals: 3 });
    data.projects.push({ id: "p-b", workspace_id: "ws-test", client_id: "c-high-recent", name: "Recent site", status: "done", billing_type: "fixed", budget: 10000, hourly_rate: null, included_revisions: 2, used_revisions: 1, start_date: "2026-05-01", deadline: "2026-06-01", completed_at: "2026-05-28" });
    data.time_entries.push({ id: "te-b", workspace_id: "ws-test", project_id: "p-b", task_id: null, user_id: null, started_at: "2026-05-20T09:00:00Z", ended_at: "2026-05-20T19:00:00Z", minutes: 3000, note: null, billable: true });
    data.invoices.push({ id: "inv-b", workspace_id: "ws-test", client_id: "c-high-recent", project_id: "p-b", number: "INV-1002", status: "paid", issue_date: "2026-05-25", due_date: "2026-06-05", paid_at: "2026-06-01", notes: null, tax_rate: 0, public_token: "t-b" });
    data.invoice_items.push({ id: "ii-b", workspace_id: "ws-test", invoice_id: "inv-b", description: "Work", quantity: 1, unit_price: 10000, position: 0 });
    data.payments.push({ id: "pay-b", workspace_id: "ws-test", invoice_id: "inv-b", amount: 10000, paid_at: "2026-06-01", method: "ACH" });
    data.deliverables.push({ id: "dl-b", workspace_id: "ws-test", project_id: "p-b", title: "Site", status: "approved", due_date: "2026-06-01", delivered_at: "2026-05-28" });
    data.interactions.push({ id: "int-b", workspace_id: "ws-test", client_id: "c-high-recent", kind: "call", label: "Check-in", severity: null, occurred_at: "2026-06-10T10:00:00Z", note: null });

    // Add 5 open leads (total cap should remain 5)
    for (let i = 1; i <= 5; i++) {
      data.leads.push({
        id: `l-${i}`,
        workspace_id: "ws-test",
        name: `Lead ${i}`,
        company: `Co ${i}`,
        stage: i % 2 === 0 ? "quoted" : "quote_due",
        est_value: i * 1000,
        probability: 50,
        expected_start: null,
        est_weeks: 2,
        weekly_hours: 10,
        note: null,
      });
    }

    const insights = computeInsights(data, now);
    const ranked = rankClients(insights.clients, DEFAULT_WEIGHTS, data, now);
    const suggestions = buildOutreachSuggestions(data, ranked, now);

    expect(suggestions).toHaveLength(5);
    expect(suggestions[0]?.kind).toBe("client");
    expect(suggestions[0]?.targetId).toBe("c-high-quiet");
    expect(suggestions[0]?.draftBody).toContain("Maya");
    expect(suggestions.filter((s) => s.targetId === "c-high-recent")).toHaveLength(0);
    expect(suggestions.slice(1).every((s) => s.kind === "lead")).toBe(true);
  });
});

describe("Freelancer Salary (src/lib/salary.ts)", () => {
  it("strictly excludes unpaid invoices and flags <3 months as early estimate", () => {
    const now = new Date("2026-06-15T12:00:00");
    const data = makeEmptyWorkspace(now);
    data.clients.push({ id: "c1", workspace_id: "ws-test", name: "Acme", contact_name: null, email: null, status: "active", notes: null, first_worked_on: null });

    // Huge unpaid sent invoice MUST NOT count
    data.invoices.push({ id: "inv-unpaid", workspace_id: "ws-test", client_id: "c1", project_id: null, number: "INV-1001", status: "sent", issue_date: "2026-06-01", due_date: "2026-06-10", paid_at: null, notes: null, tax_rate: 0, public_token: "t1" });
    data.invoice_items.push({ id: "ii-1", workspace_id: "ws-test", invoice_id: "inv-unpaid", description: "Big job", quantity: 1, unit_price: 50000, position: 0 });

    // Only 2 months of actual payments
    data.payments.push({ id: "p1", workspace_id: "ws-test", invoice_id: "inv-paid", amount: 4000, paid_at: "2026-05-10", method: "ACH" });
    data.payments.push({ id: "p2", workspace_id: "ws-test", invoice_id: "inv-paid", amount: 4000, paid_at: "2026-06-05", method: "ACH" });

    // tax 25% of 4000 = 1000; expenses 500 => net 2500/mo. buffer = 9000 / 3 = 3000.
    // min(2500, 3000) = 2500
    const plan = computeSalaryPlan(data, now);
    expect(plan.monthsOfData).toBe(2);
    expect(plan.isEarlyEstimate).toBe(true);
    expect(plan.avgNetMonthlyMinor).toBe(250000);
    expect(plan.bufferCapMinor).toBe(300000);
    expect(plan.salaryMinor).toBe(250000);
    expect(plan.limitedBy).toBe("income");
    expect(plan.unpaidExcludedMinor).toBe(5000000);
    expect(plan.disclaimer).toBe(SALARY_DISCLAIMER);
  });

  it("caps salary at buffer / runway months when lower than 6-mo avg net income", () => {
    const now = new Date("2026-06-15T12:00:00");
    const data = makeEmptyWorkspace(now);
    data.salary_settings = [{ id: "sal-1", workspace_id: "ws-test", monthly_salary: 0, tax_rate_pct: 20, monthly_expenses: 0, buffer_balance: 6000, buffer_target_months: 3 }];
    data.payments.push(
      { id: "p1", workspace_id: "ws-test", invoice_id: "i1", amount: 5000, paid_at: "2026-04-05", method: "ACH" },
      { id: "p2", workspace_id: "ws-test", invoice_id: "i2", amount: 5000, paid_at: "2026-05-05", method: "ACH" },
      { id: "p3", workspace_id: "ws-test", invoice_id: "i3", amount: 5000, paid_at: "2026-06-05", method: "ACH" },
    );

    // avg net = 4000; buffer cap = 6000 / 3 = 2000 -> salary = 2000, NOT early estimate (3 months)
    const plan = computeSalaryPlan(data, now);
    expect(plan.monthsOfData).toBe(3);
    expect(plan.isEarlyEstimate).toBe(false);
    expect(plan.avgNetMonthlyMinor).toBe(400000);
    expect(plan.bufferCapMinor).toBe(200000);
    expect(plan.salaryMinor).toBe(200000);
    expect(plan.limitedBy).toBe("buffer");
    expect(plan.whyItChanged).toContain("buffer");
  });
});

describe("Polite reminder ladder (src/lib/reminders.ts)", () => {
  it("auto-stops reminders immediately when paid or void", () => {
    const now = new Date("2026-06-15T10:00:00");
    expect(isReminderActive("sent", 10000)).toBe(true);
    expect(isReminderActive("sent", 0)).toBe(false);
    expect(isReminderActive("paid", 0)).toBe(false);
    expect(isReminderActive("void", 10000)).toBe(false);
    expect(isReminderActive("draft", 10000)).toBe(false);

    const active = buildReminderSchedule(
      DEFAULT_REMINDER_LADDER,
      { number: "NL-1041", status: "sent", due_date: "2026-06-12" },
      { clientName: "Brightside", dueMinor: 260000, currency: "USD", fromName: "Northlight", paymentLink: "https://pay.example.com/1" },
      now,
    );
    expect(active.active).toBe(true);
    expect(active.next?.step.id).toBe("plus_3");
    const clip = formatReminderForClipboard(active.next!);
    expect(clip).toContain("Subject:");
    expect(clip).toContain("NL-1041");
    expect(clip).toContain("$2,600.00");

    const paid = buildReminderSchedule(
      DEFAULT_REMINDER_LADDER,
      { number: "NL-1041", status: "paid", due_date: "2026-06-12" },
      { clientName: "Brightside", dueMinor: 0, currency: "USD", fromName: "Northlight" },
      now,
    );
    expect(paid.active).toBe(false);
    expect(paid.next).toBeNull();
    expect(paid.items.every((i) => i.state === "stopped")).toBe(true);
    expect(paid.stoppedReason).toMatch(/paid/i);
  });
});

describe("Invoice PDF export and Void & Reissue (src/lib/invoice-pdf.ts)", () => {
  it("generates sequential invoice numbers preserving prefix", () => {
    expect(nextSequentialInvoiceNumber(["NL-1044", "NL-1047", "NL-1031"])).toBe("NL-1048");
    expect(nextSequentialInvoiceNumber(["INV-1001", "INV-1005"])).toBe("INV-1006");
    expect(nextSequentialInvoiceNumber([])).toBe("INV-1001");
  });

  it("plans void & reissue with copied line items and sequential number", () => {
    const original: Invoice = {
      id: "inv-1",
      workspace_id: "ws-1",
      client_id: "c-1",
      project_id: "p-1",
      number: "NL-1044",
      status: "sent",
      issue_date: "2026-06-01",
      due_date: "2026-06-15",
      paid_at: null,
      notes: "Net 14",
      tax_rate: 10,
      public_token: "old-token",
    };
    const items: InvoiceItem[] = [
      { id: "ii-1", workspace_id: "ws-1", invoice_id: "inv-1", description: "Brand design", quantity: 1, unit_price: 2500, position: 0 },
    ];
    const plan = planVoidAndReissue(original, items, ["NL-1044", "NL-1047"], new Date("2026-06-10T10:00:00"), "new-token");
    expect(plan.voidChanges.status).toBe("void");
    expect(plan.voidChanges.notes).toContain("NL-1048");
    expect(plan.newInvoice.number).toBe("NL-1048");
    expect(plan.newInvoice.status).toBe("draft");
    expect(plan.newInvoice.public_token).toBe("new-token");
    expect(plan.newInvoice.tax_rate).toBe(10);
    expect(plan.newItems).toHaveLength(1);
    expect(plan.newItems[0]?.unit_price).toBe(2500);

    expect(() => planVoidAndReissue({ ...original, status: "void" }, items, ["NL-1044"])).toThrow();
    expect(() => planVoidAndReissue({ ...original, status: "draft" }, items, ["NL-1044"])).toThrow();
  });

  it("escapes untrusted text when building printable HTML", () => {
    const sample = buildSample(new Date("2026-06-15T10:00:00"));
    const html = buildInvoiceHtml({
      number: "NL-1099",
      status: "sent",
      issue_date: "2026-06-15",
      due_date: "2026-06-29",
      notes: "<script>alert('xss')</script>",
      tax_rate: 5,
      from_name: sample.workspace.name,
      client_name: "Acme <b>Co</b>",
      currency: "USD",
      items: [{ description: "Design <img src=x onerror=alert(1)>", quantity: 2, unit_price: 500 }],
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).toContain("$1,050.00");
  });
});
