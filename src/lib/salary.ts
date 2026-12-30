/**
 * Freelancer Salary calculator (docs/SPEC.md section 3c).
 * - Uses money ACTUALLY RECEIVED (data.payments only). Unpaid invoices NEVER count.
 * - Monthly salary = min(average net monthly income over last 6 months, buffer / runway months).
 * - Under 3 months of payment history => labelled as an early estimate.
 * - Planning estimate only, not tax or financial advice.
 */
import { differenceInCalendarMonths, format, parseISO, subMonths } from "date-fns";
import { addMinor, formatMinor, pctOfMinor, subMinor, toMinor } from "./money";
import type { WorkspaceData } from "./types";

export interface MonthlyCashBucket {
  month: string; // YYYY-MM
  label: string;
  receivedMinor: number;
  taxMinor: number;
  expensesMinor: number;
  netMinor: number;
  includedInAverage: boolean;
}

export interface SalaryPlan {
  currency: string;
  taxRatePct: number;
  monthlyExpensesMinor: number;
  bufferBalanceMinor: number;
  runwayTargetMonths: number;
  monthsOfData: number;
  isEarlyEstimate: boolean;
  /** Last 6 calendar months up to and including `now`. */
  history: MonthlyCashBucket[];
  avgNetMonthlyMinor: number;
  bufferCapMinor: number;
  salaryMinor: number;
  previousSalaryMinor: number;
  salaryDeltaMinor: number;
  limitedBy: "income" | "buffer" | "both" | "none";
  receivedThisMonthMinor: number;
  taxThisMonthMinor: number;
  availableThisMonthMinor: number;
  surplusThisMonthMinor: number;
  shortfallThisMonthMinor: number;
  safeToSpendMinor: number;
  bufferTargetMinor: number;
  runwayMonths: number;
  unpaidExcludedMinor: number;
  whyItChanged: string;
  disclaimer: string;
}

export const SALARY_DISCLAIMER = "Planning estimate only — not tax or financial advice. No money is moved automatically.";

function monthKey(date: Date): string {
  return format(date, "yyyy-MM");
}

function monthLabel(key: string): string {
  const parsed = parseISO(`${key}-01`);
  return Number.isNaN(parsed.getTime()) ? key : format(parsed, "MMM yyyy");
}

function computeWindowSalary(
  buckets: { month: string; receivedMinor: number }[],
  taxRatePct: number,
  expensesMinor: number,
  bufferMinor: number,
  runwayTargetMonths: number,
  activeMonthCount: number,
): { avgNetMinor: number; bufferCapMinor: number; salaryMinor: number } {
  const windowSlice = activeMonthCount > 0 ? buckets.slice(-activeMonthCount) : [];
  const netSum = addMinor(
    ...windowSlice.map((b) => {
      const tax = pctOfMinor(b.receivedMinor, taxRatePct);
      return subMinor(subMinor(b.receivedMinor, tax), expensesMinor);
    }),
  );
  const rawAvg = windowSlice.length > 0 ? Math.round(netSum / windowSlice.length) : 0;
  const avgNetMinor = Math.max(0, rawAvg);
  const bufferCapMinor = runwayTargetMonths > 0 ? Math.round(bufferMinor / runwayTargetMonths) : bufferMinor;
  const salaryMinor = Math.max(0, Math.min(avgNetMinor, bufferCapMinor));
  return { avgNetMinor, bufferCapMinor, salaryMinor };
}

/**
 * Pure Freelancer Salary calculation following SPEC section 3c.
 * Strictly reads `data.payments` — unpaid invoices are NEVER counted.
 */
export function computeSalaryPlan(
  data: WorkspaceData,
  now: Date,
  overrides?: {
    taxRatePct?: number;
    monthlyExpenses?: number;
    bufferBalance?: number;
    runwayTargetMonths?: number;
  },
): SalaryPlan {
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const s = data.salary_settings[0];
  const taxRatePct = Math.max(0, Math.min(100, overrides?.taxRatePct ?? s?.tax_rate_pct ?? 25));
  const monthlyExpensesMinor = Math.max(0, toMinor(overrides?.monthlyExpenses ?? s?.monthly_expenses ?? 0, currency));
  const bufferBalanceMinor = Math.max(0, toMinor(overrides?.bufferBalance ?? s?.buffer_balance ?? 0, currency));
  const runwayTargetMonths = Math.max(1, overrides?.runwayTargetMonths ?? s?.buffer_target_months ?? 3);

  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const currentKey = monthKey(currentMonthStart);

  // Sum ONLY actually received payments (never unpaid/sent/draft/void invoices).
  const voidInvoiceIds = new Set(data.invoices.filter((i) => i.status === "void").map((i) => i.id));
  const byMonth = new Map<string, number>();
  let earliestPaymentMonth: Date | null = null;
  for (const p of data.payments) {
    if (voidInvoiceIds.has(p.invoice_id)) continue;
    if (!p.paid_at || typeof p.amount !== "number" || p.amount <= 0) continue;
    const pDate = parseISO(p.paid_at.slice(0, 10));
    if (Number.isNaN(pDate.getTime())) continue;
    const pMonth = new Date(pDate.getFullYear(), pDate.getMonth(), 1);
    // Ignore future-dated payments when computing historical income.
    if (pMonth > currentMonthStart) continue;
    const key = monthKey(pMonth);
    byMonth.set(key, addMinor(byMonth.get(key) ?? 0, toMinor(p.amount, currency)));
    if (!earliestPaymentMonth || pMonth < earliestPaymentMonth) earliestPaymentMonth = pMonth;
  }

  // Span of history in months (up to 6) so zero-revenue gap months inside the span are honestly averaged.
  const monthsOfData = earliestPaymentMonth
    ? Math.min(6, Math.max(1, differenceInCalendarMonths(currentMonthStart, earliestPaymentMonth) + 1))
    : 0;
  const isEarlyEstimate = monthsOfData < 3;

  // Build 6-month history oldest -> newest ending in current month.
  const history: MonthlyCashBucket[] = Array.from({ length: 6 }, (_, idx) => {
    const mDate = subMonths(currentMonthStart, 5 - idx);
    const key = monthKey(mDate);
    const receivedMinor = byMonth.get(key) ?? 0;
    const taxMinor = pctOfMinor(receivedMinor, taxRatePct);
    const netMinor = subMinor(subMinor(receivedMinor, taxMinor), monthlyExpensesMinor);
    const includedInAverage = monthsOfData > 0 && idx >= 6 - monthsOfData;
    return {
      month: key,
      label: monthLabel(key),
      receivedMinor,
      taxMinor,
      expensesMinor: monthlyExpensesMinor,
      netMinor,
      includedInAverage,
    };
  });

  const currentWindow = computeWindowSalary(history, taxRatePct, monthlyExpensesMinor, bufferBalanceMinor, runwayTargetMonths, monthsOfData);

  // Previous month snapshot for "why it changed" comparison.
  const prevMonthStart = subMonths(currentMonthStart, 1);
  const prevMonthsOfData = earliestPaymentMonth && earliestPaymentMonth <= prevMonthStart
    ? Math.min(6, Math.max(1, differenceInCalendarMonths(prevMonthStart, earliestPaymentMonth) + 1))
    : 0;
  const prevBuckets = Array.from({ length: 6 }, (_, idx) => {
    const mDate = subMonths(prevMonthStart, 5 - idx);
    const key = monthKey(mDate);
    return { month: key, receivedMinor: byMonth.get(key) ?? 0 };
  });
  const currentBucketNet = history[5]?.netMinor ?? 0;
  const estimatedPrevBuffer = Math.max(0, subMinor(bufferBalanceMinor, currentBucketNet));
  const previousWindow = computeWindowSalary(prevBuckets, taxRatePct, monthlyExpensesMinor, estimatedPrevBuffer, runwayTargetMonths, prevMonthsOfData);

  const avgNetMonthlyMinor = currentWindow.avgNetMinor;
  const bufferCapMinor = currentWindow.bufferCapMinor;
  const salaryMinor = currentWindow.salaryMinor;
  const previousSalaryMinor = previousWindow.salaryMinor;
  const salaryDeltaMinor = subMinor(salaryMinor, previousSalaryMinor);

  const limitedBy: SalaryPlan["limitedBy"] =
    salaryMinor === 0 && monthsOfData === 0
      ? "none"
      : Math.abs(avgNetMonthlyMinor - bufferCapMinor) <= 100
        ? "both"
        : bufferCapMinor < avgNetMonthlyMinor
          ? "buffer"
          : "income";

  const receivedThisMonthMinor = byMonth.get(currentKey) ?? 0;
  const taxThisMonthMinor = pctOfMinor(receivedThisMonthMinor, taxRatePct);
  const availableThisMonthMinor = subMinor(subMinor(receivedThisMonthMinor, taxThisMonthMinor), monthlyExpensesMinor);
  const surplusThisMonthMinor = Math.max(0, subMinor(availableThisMonthMinor, salaryMinor));
  const shortfallThisMonthMinor = Math.max(0, subMinor(salaryMinor, Math.max(0, availableThisMonthMinor)));

  // Safe to spend this month is smoothed salary (capped by current buffer balance).
  const safeToSpendMinor = Math.max(0, Math.min(salaryMinor, bufferBalanceMinor));
  const burnMinor = addMinor(salaryMinor, monthlyExpensesMinor);
  const bufferTargetMinor = burnMinor * runwayTargetMonths;
  const runwayMonths = burnMinor > 0 ? Math.round((bufferBalanceMinor / burnMinor) * 10) / 10 : 0;

  // Transparently report unpaid sent/overdue invoices that are strictly excluded.
  const unpaidExcludedMinor = addMinor(
    ...data.invoices
      .filter((inv) => inv.status === "sent")
      .map((inv) => {
        const items = data.invoice_items.filter((it) => it.invoice_id === inv.id);
        const subtotal = addMinor(...items.map((it) => toMinor(it.quantity * it.unit_price, currency)));
        const total = addMinor(subtotal, pctOfMinor(subtotal, Math.max(0, inv.tax_rate)));
        const paid = addMinor(...data.payments.filter((p) => p.invoice_id === inv.id).map((p) => toMinor(p.amount, currency)));
        return Math.max(0, subMinor(total, paid));
      }),
  );

  // Plain-language "why it changed" explanation.
  const fmt = (m: number) => formatMinor(m, currency, { decimals: false });
  let whyItChanged: string;
  if (monthsOfData === 0) {
    whyItChanged = "No received payments recorded yet. Record a payment to calculate your salary — unpaid invoices are excluded.";
  } else if (limitedBy === "buffer") {
    whyItChanged = `Limited by your buffer (${fmt(bufferBalanceMinor)} ÷ ${runwayTargetMonths} mo = ${fmt(bufferCapMinor)}), below your ${monthsOfData}-month average net income (${fmt(avgNetMonthlyMinor)}).`;
  } else if (limitedBy === "income") {
    whyItChanged = `Set by your ${monthsOfData}-month average net income (${fmt(avgNetMonthlyMinor)}), below your buffer ceiling (${fmt(bufferCapMinor)}).`;
  } else {
    whyItChanged = `Your average net income (${fmt(avgNetMonthlyMinor)}) and buffer limit (${fmt(bufferCapMinor)}) match.`;
  }

  if (monthsOfData > 0 && prevMonthsOfData > 0 && Math.abs(salaryDeltaMinor) >= toMinor(10, currency)) {
    const dir = salaryDeltaMinor > 0 ? "Up" : "Down";
    whyItChanged += ` ${dir} ${fmt(Math.abs(salaryDeltaMinor))} from last month (${fmt(previousSalaryMinor)}).`;
  }
  if (isEarlyEstimate && monthsOfData > 0) {
    whyItChanged += ` Early estimate based on ${monthsOfData} ${monthsOfData === 1 ? "month" : "months"} of payments.`;
  }

  return {
    currency,
    taxRatePct,
    monthlyExpensesMinor,
    bufferBalanceMinor,
    runwayTargetMonths,
    monthsOfData,
    isEarlyEstimate,
    history,
    avgNetMonthlyMinor,
    bufferCapMinor,
    salaryMinor,
    previousSalaryMinor,
    salaryDeltaMinor,
    limitedBy,
    receivedThisMonthMinor,
    taxThisMonthMinor,
    availableThisMonthMinor,
    surplusThisMonthMinor,
    shortfallThisMonthMinor,
    safeToSpendMinor,
    bufferTargetMinor,
    runwayMonths,
    unpaidExcludedMinor,
    whyItChanged,
    disclaimer: SALARY_DISCLAIMER,
  };
}
