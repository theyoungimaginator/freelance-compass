import { describe, expect, it } from "vitest";
import type { InvoiceView } from "@/lib/metrics";
import {
  ageingBucketFor,
  computeReceivablesSummary,
  filterAndSortInvoices,
  isPayablePublicInvoice,
  nextInvoiceStateAfterPayment,
  safeExternalPaymentLink,
  validatePaymentInput,
} from "@/lib/receivables";
import type { Client, Payment } from "@/lib/types";

function makeClient(id: string, name: string): Client {
  return {
    id,
    workspace_id: "ws-1",
    name,
    contact_name: null,
    email: null,
    status: "active",
    notes: null,
    first_worked_on: null,
  };
}

function makeView(overrides: Partial<InvoiceView> & { id: string; number: string; status: InvoiceView["invoice"]["status"]; due_date: string }): InvoiceView {
  const totalCents = overrides.totalCents ?? 10000;
  const paidCents = overrides.paidCents ?? 0;
  const dueCents = overrides.dueCents ?? (overrides.status === "sent" ? Math.max(0, totalCents - paidCents) : 0);
  const currency = overrides.currency ?? "USD";
  return {
    invoice: {
      id: overrides.id,
      workspace_id: "ws-1",
      client_id: overrides.client?.id ?? "c-1",
      project_id: null,
      number: overrides.number,
      status: overrides.status,
      issue_date: "2026-06-01",
      due_date: overrides.due_date,
      paid_at: overrides.status === "paid" ? "2026-06-10" : null,
      notes: null,
      tax_rate: 0,
      public_token: `tok-${overrides.id}`,
    },
    client: overrides.client ?? makeClient("c-1", "Acme"),
    total: totalCents / 100,
    paid: paidCents / 100,
    due: dueCents / 100,
    totalCents,
    paidCents,
    dueCents,
    currency,
    partlyPaid: overrides.status === "sent" && paidCents > 0 && dueCents > 0,
    viewed: false,
    overdueDays: overrides.overdueDays ?? 0,
    dueInDays: overrides.dueInDays ?? null,
  };
}

describe("receivables helpers (src/lib/receivables.ts)", () => {
  it("classifies ageing bucket boundaries strictly", () => {
    expect(ageingBucketFor(makeView({ id: "0", number: "INV-0", status: "sent", due_date: "2026-06-20", overdueDays: 0 }))).toBe("current");
    expect(ageingBucketFor(makeView({ id: "1", number: "INV-1", status: "sent", due_date: "2026-06-14", overdueDays: 1 }))).toBe("1_7");
    expect(ageingBucketFor(makeView({ id: "2", number: "INV-2", status: "sent", due_date: "2026-06-08", overdueDays: 7 }))).toBe("1_7");
    expect(ageingBucketFor(makeView({ id: "3", number: "INV-3", status: "sent", due_date: "2026-06-07", overdueDays: 8 }))).toBe("8_14");
    expect(ageingBucketFor(makeView({ id: "4", number: "INV-4", status: "sent", due_date: "2026-06-01", overdueDays: 14 }))).toBe("8_14");
    expect(ageingBucketFor(makeView({ id: "5", number: "INV-5", status: "sent", due_date: "2026-05-31", overdueDays: 15 }))).toBe("15_30");
    expect(ageingBucketFor(makeView({ id: "6", number: "INV-6", status: "sent", due_date: "2026-05-16", overdueDays: 30 }))).toBe("15_30");
    expect(ageingBucketFor(makeView({ id: "7", number: "INV-7", status: "sent", due_date: "2026-05-15", overdueDays: 31 }))).toBe("31_60");
    expect(ageingBucketFor(makeView({ id: "8", number: "INV-8", status: "sent", due_date: "2026-04-16", overdueDays: 60 }))).toBe("31_60");
    expect(ageingBucketFor(makeView({ id: "9", number: "INV-9", status: "sent", due_date: "2026-04-15", overdueDays: 61 }))).toBe("60_plus");

    // Draft, paid, void, and zero-due sent invoices never enter ageing buckets
    expect(ageingBucketFor(makeView({ id: "d", number: "INV-D", status: "draft", due_date: "2026-04-01", overdueDays: 75 }))).toBeNull();
    expect(ageingBucketFor(makeView({ id: "p", number: "INV-P", status: "paid", due_date: "2026-04-01", overdueDays: 0 }))).toBeNull();
    expect(ageingBucketFor(makeView({ id: "v", number: "INV-V", status: "void", due_date: "2026-04-01", overdueDays: 0 }))).toBeNull();
  });

  it("computes summary metrics and ageing totals in integer minor units and detects mixed currencies", () => {
    const views = [
      makeView({ id: "sent-due", number: "INV-101", status: "sent", due_date: "2026-06-18", totalCents: 12050, paidCents: 2025, overdueDays: 0, dueInDays: 3 }),
      makeView({ id: "sent-over", number: "INV-102", status: "sent", due_date: "2026-06-05", totalCents: 50000, paidCents: 0, overdueDays: 10 }),
      makeView({ id: "draft-1", number: "INV-103", status: "draft", due_date: "2026-06-30", totalCents: 33333 }),
      makeView({ id: "void-1", number: "INV-104", status: "void", due_date: "2026-06-01", totalCents: 99999 }),
      makeView({ id: "paid-1", number: "INV-105", status: "paid", due_date: "2026-06-10", totalCents: 25000, paidCents: 25000 }),
    ];
    const payments: Payment[] = [
      { id: "p1", workspace_id: "ws-1", invoice_id: "sent-due", amount: 20.25, paid_at: "2026-06-12", method: "ACH" },
      { id: "p2", workspace_id: "ws-1", invoice_id: "paid-1", amount: 250, paid_at: "2026-06-10", method: "Wire" },
      { id: "p3", workspace_id: "ws-1", invoice_id: "void-1", amount: 100, paid_at: "2026-06-02", method: "Wire" }, // void excluded
      { id: "p4", workspace_id: "ws-1", invoice_id: "paid-1", amount: 50, paid_at: "2026-05-15", method: "Wire" }, // prior month excluded
    ];

    const summary = computeReceivablesSummary(views, payments, "2026-06-15", "USD");
    expect(summary.mixedCurrencies).toBe(false);
    expect(summary.outstandingMinor).toBe(10025 + 50000);
    expect(summary.outstandingCount).toBe(2);
    expect(summary.overdueMinor).toBe(50000);
    expect(summary.overdueCount).toBe(1);
    expect(summary.dueSoonMinor).toBe(10025);
    expect(summary.dueSoonCount).toBe(1);
    expect(summary.collectedThisMonthMinor).toBe(27025);
    expect(summary.collectedPaymentCount).toBe(2);
    expect(summary.draftMinor).toBe(33333);
    expect(summary.draftCount).toBe(1);
    expect(summary.ageing.find((b) => b.key === "current")?.amountMinor).toBe(10025);
    expect(summary.ageing.find((b) => b.key === "8_14")?.amountMinor).toBe(50000);

    const mixed = computeReceivablesSummary([...views, makeView({ id: "eur-1", number: "INV-200", status: "sent", due_date: "2026-06-20", currency: "EUR", totalCents: 10000, overdueDays: 0, dueInDays: 5 })], payments, "2026-06-15", "USD");
    expect(mixed.mixedCurrencies).toBe(true);
    expect(mixed.currencies).toEqual(["EUR", "USD"]);
  });

  it("filters by status, part_paid, ageing bucket, search and sorts deterministically", () => {
    const beta = makeClient("c-2", "Beta Studio");
    const alpha = makeClient("c-1", "Alpha Co");
    const views = [
      makeView({ id: "a", number: "INV-101", status: "sent", due_date: "2026-06-20", totalCents: 10000, paidCents: 4000, client: beta, overdueDays: 0, dueInDays: 5 }),
      makeView({ id: "b", number: "INV-102", status: "sent", due_date: "2026-06-01", totalCents: 30000, paidCents: 0, client: alpha, overdueDays: 14 }),
      makeView({ id: "c", number: "INV-103", status: "draft", due_date: "2026-06-25", totalCents: 5000, client: alpha }),
    ];

    expect(
      filterAndSortInvoices(views, {
        search: "",
        filter: "part_paid",
        ageingBucket: null,
        collectedInvoiceIds: new Set(),
        sortKey: "due_date",
        sortDir: "asc",
      }).map((v) => v.invoice.number),
    ).toEqual(["INV-101"]);

    expect(
      filterAndSortInvoices(views, {
        search: "beta",
        filter: "all",
        ageingBucket: null,
        collectedInvoiceIds: new Set(),
        sortKey: "total",
        sortDir: "desc",
      }).map((v) => v.invoice.number),
    ).toEqual(["INV-101"]);

    expect(
      filterAndSortInvoices(views, {
        search: "",
        filter: "all",
        ageingBucket: "8_14",
        collectedInvoiceIds: new Set(),
        sortKey: "client",
        sortDir: "asc",
      }).map((v) => v.invoice.number),
    ).toEqual(["INV-102"]);
  });

  it("validates partial payments, prevents accidental overpayment, and computes next status", () => {
    const partial = validatePaymentInput("40.25", "2026-06-15", 10050, "USD", false);
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.amountMinor).toBe(4025);
      expect(partial.remainingAfterMinor).toBe(6025);
      expect(partial.marksPaid).toBe(false);
    }

    const overBlocked = validatePaymentInput("120.00", "2026-06-15", 10050, "USD", false);
    expect(overBlocked.ok).toBe(false);

    const overAllowed = validatePaymentInput("120.00", "2026-06-15", 10050, "USD", true);
    expect(overAllowed.ok).toBe(true);
    if (overAllowed.ok) {
      expect(overAllowed.isOverpayment).toBe(true);
      expect(overAllowed.marksPaid).toBe(true);
    }

    expect(nextInvoiceStateAfterPayment(10000, 4000)).toEqual({ status: "sent", remainingMinor: 6000, partlyPaid: true });
    expect(nextInvoiceStateAfterPayment(10000, 10000)).toEqual({ status: "paid", remainingMinor: 0, partlyPaid: false });
  });

  it("gates public payment buttons and sanitizes external payment links", () => {
    expect(isPayablePublicInvoice("sent", 5000)).toBe(true);
    expect(isPayablePublicInvoice("sent", 0)).toBe(false);
    expect(isPayablePublicInvoice("paid", 0)).toBe(false);
    expect(isPayablePublicInvoice("void", 5000)).toBe(false);
    expect(isPayablePublicInvoice("draft", 5000)).toBe(false);

    expect(safeExternalPaymentLink("https://pay.stripe.com/abc")).toBe("https://pay.stripe.com/abc");
    expect(safeExternalPaymentLink("http://insecure.example.com")).toBeNull();
    expect(safeExternalPaymentLink("javascript:alert(1)")).toBeNull();
    expect(safeExternalPaymentLink("")).toBeNull();
  });
});
