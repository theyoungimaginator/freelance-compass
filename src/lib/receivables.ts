import type { InvoiceView } from "./metrics";
import { addMinor, subMinor, toMinor } from "./money";
import type { Invoice, Payment } from "./types";

export type AgeingBucketKey = "current" | "1_7" | "8_14" | "15_30" | "31_60" | "60_plus";

export interface AgeingBucketDef {
  key: AgeingBucketKey;
  label: string;
  shortLabel: string;
}

export const AGEING_BUCKETS: readonly AgeingBucketDef[] = [
  { key: "current", label: "Current (not overdue)", shortLabel: "Current" },
  { key: "1_7", label: "1–7 days overdue", shortLabel: "1–7d" },
  { key: "8_14", label: "8–14 days overdue", shortLabel: "8–14d" },
  { key: "15_30", label: "15–30 days overdue", shortLabel: "15–30d" },
  { key: "31_60", label: "31–60 days overdue", shortLabel: "31–60d" },
  { key: "60_plus", label: "60+ days overdue", shortLabel: "60+d" },
] as const;

export type InvoiceFilterKey =
  | "all"
  | "outstanding"
  | "overdue"
  | "due_soon"
  | "collected"
  | "draft"
  | "sent"
  | "part_paid"
  | "paid"
  | "void";

export type InvoiceSortKey = "due_date" | "total" | "client" | "status";
export type SortDir = "asc" | "desc";

export interface AgeingBucketSummary extends AgeingBucketDef {
  count: number;
  amountMinor: number;
}

export interface CurrencyTotals {
  currency: string;
  outstandingMinor: number;
  overdueMinor: number;
  dueSoonMinor: number;
  draftMinor: number;
  collectedMinor: number;
}

export interface ReceivablesSummary {
  displayCurrency: string;
  mixedCurrencies: boolean;
  currencies: string[];
  outstandingMinor: number;
  outstandingCount: number;
  overdueMinor: number;
  overdueCount: number;
  dueSoonMinor: number;
  dueSoonCount: number;
  collectedThisMonthMinor: number;
  collectedPaymentCount: number;
  collectedInvoiceIds: Set<string>;
  draftMinor: number;
  draftCount: number;
  ageing: AgeingBucketSummary[];
  byCurrency: CurrencyTotals[];
}

export function ageingBucketFor(view: Pick<InvoiceView, "invoice" | "dueCents" | "overdueDays">): AgeingBucketKey | null {
  if (view.invoice.status !== "sent" || view.dueCents <= 0) return null;
  const d = view.overdueDays;
  if (d <= 0) return "current";
  if (d <= 7) return "1_7";
  if (d <= 14) return "8_14";
  if (d <= 30) return "15_30";
  if (d <= 60) return "31_60";
  return "60_plus";
}

export function isDueSoon(view: Pick<InvoiceView, "invoice" | "dueCents" | "overdueDays" | "dueInDays">, windowDays = 7): boolean {
  return (
    view.invoice.status === "sent" &&
    view.dueCents > 0 &&
    view.overdueDays === 0 &&
    view.dueInDays !== null &&
    view.dueInDays >= 0 &&
    view.dueInDays <= windowDays
  );
}

export function computeReceivablesSummary(
  invoices: InvoiceView[],
  payments: Payment[],
  nowIsoMonth: string,
  workspaceCurrency = "USD",
  paymentCentsMap?: Record<string, { amount_cents: number; currency: string }>,
): ReceivablesSummary {
  const defaultCurrency = (workspaceCurrency || "USD").trim().toUpperCase() || "USD";
  const monthPrefix = nowIsoMonth.slice(0, 7);
  const currencySet = new Set<string>();
  const invoiceById = new Map<string, InvoiceView>();

  const perCurrency = new Map<string, CurrencyTotals>();
  const ensureCurrency = (code: string): CurrencyTotals => {
    const c = (code || defaultCurrency).trim().toUpperCase() || defaultCurrency;
    let entry = perCurrency.get(c);
    if (!entry) {
      entry = {
        currency: c,
        outstandingMinor: 0,
        overdueMinor: 0,
        dueSoonMinor: 0,
        draftMinor: 0,
        collectedMinor: 0,
      };
      perCurrency.set(c, entry);
    }
    return entry;
  };

  let outstandingMinor = 0;
  let outstandingCount = 0;
  let overdueMinor = 0;
  let overdueCount = 0;
  let dueSoonMinor = 0;
  let dueSoonCount = 0;
  let draftMinor = 0;
  let draftCount = 0;

  const bucketMap = new Map<AgeingBucketKey, AgeingBucketSummary>(
    AGEING_BUCKETS.map((b) => [b.key, { ...b, count: 0, amountMinor: 0 }]),
  );

  for (const view of invoices) {
    const invCurrency = (view.currency || defaultCurrency).trim().toUpperCase() || defaultCurrency;
    invoiceById.set(view.invoice.id, view);
    currencySet.add(invCurrency);
    const cur = ensureCurrency(invCurrency);

    if (view.invoice.status === "draft") {
      draftMinor = addMinor(draftMinor, view.totalCents);
      draftCount += 1;
      cur.draftMinor = addMinor(cur.draftMinor, view.totalCents);
      continue;
    }

    if (view.invoice.status === "sent" && view.dueCents > 0) {
      outstandingMinor = addMinor(outstandingMinor, view.dueCents);
      outstandingCount += 1;
      cur.outstandingMinor = addMinor(cur.outstandingMinor, view.dueCents);

      if (view.overdueDays > 0) {
        overdueMinor = addMinor(overdueMinor, view.dueCents);
        overdueCount += 1;
        cur.overdueMinor = addMinor(cur.overdueMinor, view.dueCents);
      } else if (isDueSoon(view, 7)) {
        dueSoonMinor = addMinor(dueSoonMinor, view.dueCents);
        dueSoonCount += 1;
        cur.dueSoonMinor = addMinor(cur.dueSoonMinor, view.dueCents);
      }

      const bKey = ageingBucketFor(view);
      if (bKey) {
        const b = bucketMap.get(bKey)!;
        b.count += 1;
        b.amountMinor = addMinor(b.amountMinor, view.dueCents);
      }
    }
  }

  let collectedThisMonthMinor = 0;
  let collectedPaymentCount = 0;
  const collectedInvoiceIds = new Set<string>();

  for (const p of payments) {
    if (!p.paid_at.startsWith(monthPrefix)) continue;
    const invView = invoiceById.get(p.invoice_id);
    if (invView && invView.invoice.status === "void") continue;
    const extEntry = paymentCentsMap?.[p.id];
    const payCurrency = (extEntry?.currency || invView?.currency || defaultCurrency).trim().toUpperCase() || defaultCurrency;
    const amountMinor = extEntry?.amount_cents ?? toMinor(p.amount, payCurrency);
    if (amountMinor <= 0) continue;
    currencySet.add(payCurrency);
    const cur = ensureCurrency(payCurrency);
    cur.collectedMinor = addMinor(cur.collectedMinor, amountMinor);
    collectedThisMonthMinor = addMinor(collectedThisMonthMinor, amountMinor);
    collectedPaymentCount += 1;
    collectedInvoiceIds.add(p.invoice_id);
  }

  const currencies = Array.from(currencySet).sort();
  const mixedCurrencies = currencies.length > 1;
  const displayCurrency = currencies.length === 1 ? currencies[0]! : defaultCurrency;

  return {
    displayCurrency,
    mixedCurrencies,
    currencies,
    outstandingMinor,
    outstandingCount,
    overdueMinor,
    overdueCount,
    dueSoonMinor,
    dueSoonCount,
    collectedThisMonthMinor,
    collectedPaymentCount,
    collectedInvoiceIds,
    draftMinor,
    draftCount,
    ageing: AGEING_BUCKETS.map((b) => bucketMap.get(b.key)!),
    byCurrency: currencies.map((c) => ensureCurrency(c)),
  };
}

export function matchesInvoiceFilter(
  view: InvoiceView,
  filter: InvoiceFilterKey,
  collectedInvoiceIds: Set<string>,
  ageingBucket: AgeingBucketKey | null = null,
): boolean {
  if (ageingBucket !== null && ageingBucketFor(view) !== ageingBucket) {
    return false;
  }
  switch (filter) {
    case "all":
      return true;
    case "outstanding":
      return view.invoice.status === "sent" && view.dueCents > 0;
    case "overdue":
      return view.invoice.status === "sent" && view.dueCents > 0 && view.overdueDays > 0;
    case "due_soon":
      return isDueSoon(view, 7);
    case "collected":
      return collectedInvoiceIds.has(view.invoice.id);
    case "draft":
      return view.invoice.status === "draft";
    case "sent":
      return view.invoice.status === "sent";
    case "part_paid":
      return view.partlyPaid;
    case "paid":
      return view.invoice.status === "paid";
    case "void":
      return view.invoice.status === "void";
  }
}

function statusSortRank(view: InvoiceView): number {
  if (view.invoice.status === "sent" && view.overdueDays > 0) return 0;
  if (view.partlyPaid) return 1;
  if (view.invoice.status === "sent") return 2;
  if (view.invoice.status === "draft") return 3;
  if (view.invoice.status === "paid") return 4;
  return 5; // void
}

export function filterAndSortInvoices(
  invoices: InvoiceView[],
  opts: {
    search: string;
    filter: InvoiceFilterKey;
    ageingBucket: AgeingBucketKey | null;
    collectedInvoiceIds: Set<string>;
    sortKey: InvoiceSortKey;
    sortDir: SortDir;
  },
): InvoiceView[] {
  const q = opts.search.trim().toLowerCase();
  const dir = opts.sortDir === "asc" ? 1 : -1;

  return invoices
    .filter((view) => {
      if (!matchesInvoiceFilter(view, opts.filter, opts.collectedInvoiceIds, opts.ageingBucket)) {
        return false;
      }
      if (!q) return true;
      const clientName = (view.client?.name ?? "").toLowerCase();
      return view.invoice.number.toLowerCase().includes(q) || clientName.includes(q);
    })
    .slice()
    .sort((a, b) => {
      let cmp = 0;
      if (opts.sortKey === "due_date") {
        cmp = a.invoice.due_date.localeCompare(b.invoice.due_date);
      } else if (opts.sortKey === "total") {
        cmp = a.totalCents - b.totalCents;
      } else if (opts.sortKey === "client") {
        cmp = (a.client?.name ?? "").localeCompare(b.client?.name ?? "");
      } else {
        cmp = statusSortRank(a) - statusSortRank(b);
      }
      if (cmp !== 0) return cmp * dir;
      return b.invoice.number.localeCompare(a.invoice.number);
    });
}

export type PaymentValidationResult =
  | {
      ok: true;
      amountMinor: number;
      remainingAfterMinor: number;
      marksPaid: boolean;
      isOverpayment: boolean;
    }
  | {
      ok: false;
      error: string;
    };

export function validatePaymentInput(
  rawAmount: string,
  paidAt: string,
  dueMinor: number,
  currency = "USD",
  allowOverpayment = false,
): PaymentValidationResult {
  const cleaned = rawAmount.trim().replace(/,/g, "");
  if (!cleaned) return { ok: false, error: "Enter a payment amount." };
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { ok: false, error: "Amount must be greater than zero." };
  }
  const amountMinor = toMinor(parsed, currency);
  if (amountMinor <= 0) {
    return { ok: false, error: "Amount must be at least one minor currency unit." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidAt) || Number.isNaN(Date.parse(paidAt))) {
    return { ok: false, error: "Choose a valid payment date." };
  }
  const safeDue = Math.max(0, Math.round(dueMinor));
  const isOverpayment = amountMinor > safeDue;
  if (isOverpayment && !allowOverpayment) {
    return {
      ok: false,
      error: "Amount exceeds the remaining balance. Check “Allow overpayment” only if this is intentional.",
    };
  }
  const remainingAfterMinor = Math.max(0, subMinor(safeDue, amountMinor));
  return {
    ok: true,
    amountMinor,
    remainingAfterMinor,
    marksPaid: remainingAfterMinor === 0,
    isOverpayment,
  };
}

export function nextInvoiceStateAfterPayment(
  totalMinor: number,
  newPaidMinor: number,
): { status: Invoice["status"]; remainingMinor: number; partlyPaid: boolean } {
  const remainingMinor = Math.max(0, subMinor(totalMinor, newPaidMinor));
  if (remainingMinor === 0) {
    return { status: "paid", remainingMinor: 0, partlyPaid: false };
  }
  return {
    status: "sent",
    remainingMinor,
    partlyPaid: newPaidMinor > 0,
  };
}

export function isPayablePublicInvoice(status: string, dueMinor: number): boolean {
  return status === "sent" && dueMinor > 0;
}

export function safeExternalPaymentLink(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}
