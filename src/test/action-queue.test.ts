import { describe, expect, it } from "vitest";
import {
  buildActionQueue,
  detectPaymentCurrencies,
  hasScoreHistory,
  scaleStageProbabilities,
  summarizeCurrencyMinor,
} from "@/lib/action-queue";
import { computeForecast, DEFAULT_STAGE_PROBABILITIES } from "@/lib/forecast";
import { computeInsights, rankClients } from "@/lib/metrics";
import { DEFAULT_WEIGHTS } from "@/lib/score";
import type { WorkspaceData } from "@/lib/types";

function makeBaseWorkspace(): WorkspaceData {
  return {
    mode: "demo",
    workspace: {
      id: "ws-aq",
      name: "Studio",
      owner_id: null,
      currency: "USD",
      target_hourly_rate: 100,
      payment_link: null,
      plan: "free",
    },
    member: { id: "m-1", workspace_id: "ws-aq", user_id: null, role: "owner", display_name: "Sam", email: "sam@test.local" },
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
    score_settings: [{ id: "ss-1", workspace_id: "ws-aq", w_profit: 8, w_payment: 6, w_scope: 5, w_calm: 10, w_volume: 0, w_loyalty: 2 }],
    score_snapshots: [],
    deliverables: [],
    leads: [],
    waiting_periods: [],
    forecast_settings: [{ id: "fs-1", workspace_id: "ws-aq", weekly_capacity_hours: 40, low_week_threshold_hours: 20 }],
    salary_settings: [{ id: "sal-1", workspace_id: "ws-aq", monthly_salary: 0, tax_rate_pct: 25, monthly_expenses: 0, buffer_balance: 5000, buffer_target_months: 3 }],
    contract_reviews: [],
    payment_fees: [],
    goals: [],
    leave_periods: [],
    case_studies: [],
    review_items: [],
  };
}

describe("summarizeCurrencyMinor", () => {
  it("sums single currency totals accurately", () => {
    const res = summarizeCurrencyMinor(
      [
        { amountMinor: 120050, currency: "USD" },
        { amountMinor: 80025, currency: "usd" },
      ],
      "USD",
      { decimals: true },
    );
    expect(res.mixed).toBe(false);
    expect(res.singleTotalMinor).toBe(200075);
    expect(res.label).toBe("$2,000.75");
  });

  it("never sums mixed currencies together", () => {
    const res = summarizeCurrencyMinor(
      [
        { amountMinor: 100000, currency: "USD" },
        { amountMinor: 50000, currency: "EUR" },
      ],
      "USD",
    );
    expect(res.mixed).toBe(true);
    expect(res.singleTotalMinor).toBe(0);
    expect(res.currencies).toEqual(["EUR", "USD"]);
    expect(res.label).toContain("€500");
    expect(res.label).toContain("$1,000");
  });
});

describe("scaleStageProbabilities", () => {
  it("computes conservative (0%), base, and optimistic (+20% capped at 100%)", () => {
    expect(scaleStageProbabilities({ new: 20, quote_due: 45, quoted: 90 }, "conservative")).toEqual({
      new: 0,
      quote_due: 0,
      quoted: 0,
    });
    expect(scaleStageProbabilities({ new: 20, quote_due: 45, quoted: 90 }, "base")).toEqual({
      new: 20,
      quote_due: 45,
      quoted: 90,
    });
    expect(scaleStageProbabilities({ new: 20, quote_due: 45, quoted: 90 }, "optimistic")).toEqual({
      new: 40,
      quote_due: 65,
      quoted: 100,
    });
  });
});

describe("buildActionQueue", () => {
  it("prioritises and deduplicates overdue, due soon, waiting >=5 workdays, score drops, and low weeks", () => {
    const now = new Date("2026-06-15T10:00:00"); // Monday
    const data = makeBaseWorkspace();
    data.clients.push({
      id: "c1",
      workspace_id: "ws-aq",
      name: "Acme",
      contact_name: "Alex",
      email: "alex@acme.test",
      status: "active",
      notes: null,
      first_worked_on: "2026-01-01",
    });
    // Overdue invoice
    data.invoices.push({
      id: "inv-over",
      workspace_id: "ws-aq",
      client_id: "c1",
      project_id: null,
      number: "INV-1",
      status: "sent",
      issue_date: "2026-05-01",
      due_date: "2026-06-01",
      paid_at: null,
      notes: null,
      tax_rate: 0,
      public_token: "t1",
    });
    data.invoice_items.push({ id: "ii-1", workspace_id: "ws-aq", invoice_id: "inv-over", description: "Work", quantity: 1, unit_price: 1500, position: 0 });
    // Due in 3 days
    data.invoices.push({
      id: "inv-soon",
      workspace_id: "ws-aq",
      client_id: "c1",
      project_id: null,
      number: "INV-2",
      status: "sent",
      issue_date: "2026-06-01",
      due_date: "2026-06-18",
      paid_at: null,
      notes: null,
      tax_rate: 0,
      public_token: "t2",
    });
    data.invoice_items.push({ id: "ii-2", workspace_id: "ws-aq", invoice_id: "inv-soon", description: "Work", quantity: 1, unit_price: 500, position: 0 });
    // Project waiting >= 5 workdays
    data.projects.push({
      id: "p-wait",
      workspace_id: "ws-aq",
      client_id: "c1",
      name: "Brand kit",
      status: "waiting",
      billing_type: "fixed",
      budget: 2000,
      hourly_rate: null,
      included_revisions: 2,
      used_revisions: 0,
      start_date: "2026-06-01",
      deadline: "2026-06-30",
    });
    data.waiting_periods.push({
      id: "w-1",
      workspace_id: "ws-aq",
      project_id: "p-wait",
      reason: "Brand logo approval",
      started_at: "2026-06-05T09:00:00Z", // 6 workdays by Mon 2026-06-15
      ended_at: null,
    });
    data.tasks.push({ id: "t-1", workspace_id: "ws-aq", project_id: "p-wait", title: "Finish deck", done: false, estimate_hours: 12, due_date: "2026-06-30", position: 0 });
    // Score history snapshot ~4 weeks ago so score drop triggers
    data.score_snapshots.push({ id: "s-1", workspace_id: "ws-aq", client_id: "c1", score: 95, tier: "keep", taken_on: "2026-05-18" });

    const insights = computeInsights(data, now);
    const ranked = rankClients(insights.clients, DEFAULT_WEIGHTS, data, now);
    const forecast = computeForecast(data, insights.projects, now, { stageProbabilities: DEFAULT_STAGE_PROBABILITIES });

    expect(hasScoreHistory(data)).toBe(true);
    const queue = buildActionQueue({
      invoices: insights.invoices,
      projects: insights.projects,
      ranked,
      forecast,
      scoreHistoryPresent: true,
      formatWeekDate: (s) => s,
      formatDueDate: (s) => s,
      invoiceActionText: () => "Follow up",
      clientActionText: () => "Review terms",
      weakestFactorLabel: () => "payment",
    });

    const ids = queue.map((q) => q.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(queue[0]?.kind).toBe("overdue_invoice");
    expect(queue.some((q) => q.kind === "due_soon_invoice")).toBe(true);
    expect(queue.some((q) => q.kind === "waiting_project" && q.reason.includes("Brand logo approval"))).toBe(true);
    expect(queue.some((q) => q.kind === "low_forecast_week")).toBe(true);
    expect(queue.some((q) => q.kind === "score_drop")).toBe(true);
  });

  it("omits score drop items when no score history exists", () => {
    const now = new Date("2026-06-15T10:00:00");
    const data = makeBaseWorkspace();
    expect(hasScoreHistory(data)).toBe(false);
    const insights = computeInsights(data, now);
    const ranked = rankClients(insights.clients, DEFAULT_WEIGHTS, data, now);
    const forecast = computeForecast(data, insights.projects, now);
    const queue = buildActionQueue({
      invoices: insights.invoices,
      projects: insights.projects,
      ranked,
      forecast,
      scoreHistoryPresent: false,
      formatWeekDate: (s) => s,
      formatDueDate: (s) => s,
      invoiceActionText: () => "Follow up",
      clientActionText: () => "Review",
      weakestFactorLabel: () => null,
    });
    expect(queue.filter((q) => q.kind === "score_drop")).toHaveLength(0);
  });
});

describe("detectPaymentCurrencies", () => {
  it("flags mixed currencies or mismatch with workspace currency", () => {
    const data = makeBaseWorkspace();
    data.invoices.push(
      { id: "i1", workspace_id: "ws-aq", client_id: "c1", project_id: null, number: "1", status: "paid", issue_date: "2026-06-01", due_date: "2026-06-10", paid_at: "2026-06-05", notes: null, tax_rate: 0, public_token: "a" },
      { id: "i2", workspace_id: "ws-aq", client_id: "c1", project_id: null, number: "2", status: "paid", issue_date: "2026-06-01", due_date: "2026-06-10", paid_at: "2026-06-05", notes: null, tax_rate: 0, public_token: "b" },
    );
    data.payments.push(
      { id: "p1", workspace_id: "ws-aq", invoice_id: "i1", amount: 100, paid_at: "2026-06-05", method: "ACH" },
      { id: "p2", workspace_id: "ws-aq", invoice_id: "i2", amount: 100, paid_at: "2026-06-05", method: "SEPA" },
    );
    const res = detectPaymentCurrencies(data, {
      paymentCents: {
        p1: { amount_cents: 10000, currency: "USD" },
        p2: { amount_cents: 10000, currency: "EUR" },
      },
      invoiceMeta: {},
    });
    expect(res.mixed).toBe(true);
    expect(res.currencies).toEqual(["EUR", "USD"]);
  });
});
