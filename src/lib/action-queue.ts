/**
 * Pure helpers for Today's prioritised action queue, multi-currency honesty,
 * forecast scenarios, and salary currency mismatch detection.
 */
import type { ForecastResult, StageProbabilities } from "./forecast";
import type { LocalExt } from "./local-ext";
import type { ClientView, InvoiceView, ProjectView } from "./metrics";
import { addMinor, formatMinor } from "./money";
import type { WorkspaceData } from "./types";

export interface CurrencyBucket {
  currency: string;
  totalMinor: number;
}

export interface CurrencySummary {
  currencies: string[];
  mixed: boolean;
  singleTotalMinor: number;
  byCurrency: CurrencyBucket[];
  /** Human-readable display; never silently sums different currencies. */
  label: string;
}

export function summarizeCurrencyMinor(
  items: readonly { amountMinor: number; currency: string }[],
  fallbackCurrency: string,
  options?: { decimals?: boolean },
): CurrencySummary {
  const fallback = (fallbackCurrency || "USD").toUpperCase();
  const map = new Map<string, number>();
  for (const item of items) {
    const code = (item.currency || fallback).toUpperCase();
    map.set(code, addMinor(map.get(code) ?? 0, item.amountMinor));
  }
  const byCurrency = Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, totalMinor]) => ({ currency, totalMinor }));
  const currencies = byCurrency.map((b) => b.currency);
  const mixed = currencies.length > 1;
  const decimals = options?.decimals ?? false;
  if (byCurrency.length === 0) {
    return {
      currencies: [fallback],
      mixed: false,
      singleTotalMinor: 0,
      byCurrency: [{ currency: fallback, totalMinor: 0 }],
      label: formatMinor(0, fallback, { decimals }),
    };
  }
  if (!mixed) {
    const only = byCurrency[0]!;
    return {
      currencies,
      mixed: false,
      singleTotalMinor: only.totalMinor,
      byCurrency,
      label: formatMinor(only.totalMinor, only.currency, { decimals }),
    };
  }
  return {
    currencies,
    mixed: true,
    singleTotalMinor: 0,
    byCurrency,
    label: byCurrency.map((b) => formatMinor(b.totalMinor, b.currency, { decimals })).join(" + "),
  };
}

export type ActionFilter = "all" | "overdue" | "due_soon" | "waiting" | "low_week" | "score_drop";

export type ActionItemKind =
  | "overdue_invoice"
  | "due_soon_invoice"
  | "waiting_project"
  | "low_forecast_week"
  | "score_drop";

export interface ActionItem {
  id: string;
  kind: ActionItemKind;
  filter: Exclude<ActionFilter, "all">;
  urgency: number;
  tone: "bad" | "warn" | "neutral";
  title: string;
  subtitle: string;
  reason: string;
  stake: string;
  dateLabel: string;
  actionLabel: string;
  link?:
    | { to: "/app/invoices/$invoiceId"; params: { invoiceId: string } }
    | { to: "/app/projects"; search: { project: string } }
    | { to: "/app/forecast"; hash: string }
    | { to: "/app/clients/$clientId"; params: { clientId: string } };
  invoiceView?: InvoiceView;
}

export function hasScoreHistory(data: Pick<WorkspaceData, "score_snapshots">): boolean {
  return data.score_snapshots.length > 0;
}

export function buildActionQueue(input: {
  invoices: readonly InvoiceView[];
  projects: readonly ProjectView[];
  ranked: readonly ClientView[];
  forecast: ForecastResult;
  scoreHistoryPresent: boolean;
  formatWeekDate: (iso: string) => string;
  formatDueDate: (iso: string) => string;
  invoiceActionText: (v: InvoiceView) => string;
  clientActionText: (v: ClientView) => string;
  weakestFactorLabel: (v: ClientView) => string | null;
}): ActionItem[] {
  const items: ActionItem[] = [];
  const seen = new Set<string>();
  const push = (item: ActionItem) => {
    if (seen.has(item.id)) return;
    seen.add(item.id);
    items.push(item);
  };

  // 1. Overdue invoices (highest urgency)
  for (const v of input.invoices) {
    if (v.overdueDays <= 0 || v.dueCents <= 0) continue;
    push({
      id: `invoice:${v.invoice.id}`,
      kind: "overdue_invoice",
      filter: "overdue",
      urgency: 1000 + Math.min(200, v.overdueDays),
      tone: "bad",
      title: v.client?.name ?? "Unknown client",
      subtitle: `${v.invoice.number}${v.partlyPaid ? " · partly paid" : ""}`,
      reason: input.invoiceActionText(v),
      stake: formatMinor(v.dueCents, v.currency, { decimals: true }),
      dateLabel: `${v.overdueDays}d overdue (due ${input.formatDueDate(v.invoice.due_date)})`,
      actionLabel: "Draft reminder",
      invoiceView: v,
    });
  }

  // 2. Invoices due in next 7 days (disjoint from overdue; deduped by invoice ID)
  for (const v of input.invoices) {
    if (v.dueInDays === null || v.dueInDays < 0 || v.dueInDays > 7 || v.dueCents <= 0) continue;
    push({
      id: `invoice:${v.invoice.id}`,
      kind: "due_soon_invoice",
      filter: "due_soon",
      urgency: 700 + (7 - v.dueInDays),
      tone: v.dueInDays <= 2 ? "warn" : "neutral",
      title: v.client?.name ?? "Unknown client",
      subtitle: `${v.invoice.number}${v.partlyPaid ? " · partly paid" : ""}`,
      reason: input.invoiceActionText(v),
      stake: formatMinor(v.dueCents, v.currency, { decimals: true }),
      dateLabel:
        v.dueInDays === 0
          ? "Due today"
          : `Due ${input.formatDueDate(v.invoice.due_date)} (in ${v.dueInDays}d)`,
      actionLabel: "Open invoice",
      link: { to: "/app/invoices/$invoiceId", params: { invoiceId: v.invoice.id } },
    });
  }

  // 3. Projects waiting on client for >= 5 working days
  for (const pv of input.projects) {
    if (!pv.openWaiting || pv.project.status === "done" || pv.waitingDays < 5) continue;
    const reasonText = pv.openWaiting.reason?.trim()
      ? `Waiting on: ${pv.openWaiting.reason.trim()}`
      : "Waiting on client (no reason recorded)";
    push({
      id: `project:${pv.project.id}`,
      kind: "waiting_project",
      filter: "waiting",
      urgency: 600 + Math.min(100, pv.waitingDays),
      tone: "warn",
      title: pv.project.name,
      subtitle: pv.client?.name ?? "Unknown client",
      reason: reasonText,
      stake: `${Math.round(pv.remainingHours * 10) / 10}h remaining`,
      dateLabel: pv.deadline
        ? `Paused ${pv.waitingDays} working d · now due ${input.formatDueDate(pv.deadline)}`
        : `Paused ${pv.waitingDays} working d`,
      actionLabel: "Open project",
      link: { to: "/app/projects", search: { project: pv.project.id } },
    });
  }

  // 4. Score drops (<= -5 pts with actual snapshot history)
  if (input.scoreHistoryPresent) {
    for (const cv of input.ranked) {
      if (cv.trend === null || cv.trend > -5) continue;
      const weak = input.weakestFactorLabel(cv);
      push({
        id: `client:${cv.client.id}`,
        kind: "score_drop",
        filter: "score_drop",
        urgency: 500 + Math.min(100, Math.abs(Math.round(cv.trend))),
        tone: "warn",
        title: cv.client.name,
        subtitle: `Score ${cv.score === null ? "—" : Math.round(cv.score)} (${Math.round(cv.trend)} pts)`,
        reason: `${weak ? `Weakest: ${weak}. ` : ""}${input.clientActionText(cv)}`,
        stake: `${Math.round(cv.trend)} pts (4 wk)`,
        dateLabel: "Compared vs ~4 weeks ago",
        actionLabel: "Review client",
        link: { to: "/app/clients/$clientId", params: { clientId: cv.client.id } },
      });
    }
  }

  // 5. Low forecast weeks (weeks 3–8 ahead)
  for (const w of input.forecast.radarLowWeeks) {
    const gap = Math.max(0, Math.round((w.threshold - w.bookedHours) * 10) / 10);
    push({
      id: `forecast:${w.start}`,
      kind: "low_forecast_week",
      filter: "low_week",
      urgency: 400 - w.index,
      tone: "warn",
      title: `${w.label}`,
      subtitle: "Forecast gap (booked work)",
      reason: `Booked ${w.bookedHours}h of ${w.capacity}h capacity (under ${input.forecast.minCapacityPct}% target)`,
      stake: `${gap}h below target`,
      dateLabel: `${input.formatWeekDate(w.start)} – ${input.formatWeekDate(w.end)}`,
      actionLabel: "Review forecast",
      link: { to: "/app/forecast", hash: "outreach" },
    });
  }

  return items.sort((a, b) => b.urgency - a.urgency || a.title.localeCompare(b.title));
}

export type ForecastScenario = "conservative" | "base" | "optimistic";

export function scaleStageProbabilities(
  base: StageProbabilities,
  scenario: ForecastScenario,
): StageProbabilities {
  if (scenario === "conservative") {
    return { new: 0, quote_due: 0, quoted: 0 };
  }
  if (scenario === "optimistic") {
    return {
      new: Math.min(100, Math.max(0, Math.round(base.new + 20))),
      quote_due: Math.min(100, Math.max(0, Math.round(base.quote_due + 20))),
      quoted: Math.min(100, Math.max(0, Math.round(base.quoted + 20))),
    };
  }
  return {
    new: Math.min(100, Math.max(0, Math.round(base.new))),
    quote_due: Math.min(100, Math.max(0, Math.round(base.quote_due))),
    quoted: Math.min(100, Math.max(0, Math.round(base.quoted))),
  };
}

export function detectPaymentCurrencies(
  data: Pick<WorkspaceData, "workspace" | "payments" | "invoices">,
  ext?: Pick<LocalExt, "paymentCents" | "invoiceMeta">,
): { currencies: string[]; mixed: boolean; workspaceCurrency: string } {
  const workspaceCurrency = (data.workspace.currency || "USD").toUpperCase();
  const set = new Set<string>();
  const voidIds = new Set(data.invoices.filter((i) => i.status === "void").map((i) => i.id));
  for (const p of data.payments) {
    if (voidIds.has(p.invoice_id)) continue;
    const payCur = ext?.paymentCents[p.id]?.currency ?? ext?.invoiceMeta[p.invoice_id]?.currency ?? workspaceCurrency;
    if (payCur) set.add(payCur.toUpperCase());
  }
  const currencies = Array.from(set).sort();
  return {
    currencies: currencies.length > 0 ? currencies : [workspaceCurrency],
    mixed: currencies.length > 1 || (currencies.length === 1 && currencies[0] !== workspaceCurrency),
    workspaceCurrency,
  };
}
