// Pure, deterministic logic for ClientRank Tools (docs/SPEC.md sections 3e, 3g-3l).
// No AI calls, no eval, no hardcoded provider prices, and strict quote verification.
import { addDays, differenceInCalendarDays, parseISO, startOfWeek } from "date-fns";
import { isoDate } from "./format";
import { addWorkdays } from "./metrics";
import { clamp } from "./score";
import type { WorkspaceData } from "./types";

function round2(n: number): number {
  return Math.round(n * 100 + Math.sign(n) * 1e-9) / 100;
}

function nonNeg(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function isWorkday(d: Date): boolean {
  const dow = d.getDay();
  return dow !== 0 && dow !== 6;
}

// ---------------------------------------------------------------------------
// 3g. Fee Leak Finder (never hardcode provider prices)
// ---------------------------------------------------------------------------

export interface FeeRoute {
  id: string;
  name: string;
  platformPct: number;
  platformFixed: number;
  processorPct: number;
  processorFixed: number;
  transferFixed: number;
  fxPct: number;
}

export interface FeeBreakdown {
  routeId: string;
  routeName: string;
  amount: number;
  platformFee: number;
  processorFee: number;
  transferFee: number;
  fxFee: number;
  totalFee: number;
  effectivePct: number;
  netAmount: number;
}

export interface PaymentFeeRecord {
  id: string;
  provider: string;
  amount: number;
  incurredOn: string;
  paymentId?: string | null;
  clientId?: string | null;
  clientName?: string | null;
}

export interface FeeLeakSummary {
  totalLost: number;
  avgMonthlyLost: number;
  lostByMonth: { month: string; total: number; count: number }[];
  lostByClient: { clientId: string; clientName: string; total: number; count: number }[];
}

export function calculateRouteFee(route: FeeRoute, amount: number): FeeBreakdown {
  const amt = nonNeg(amount);
  const platformFee = round2(amt * (nonNeg(route.platformPct) / 100) + nonNeg(route.platformFixed));
  const processorFee = round2(
    amt * (nonNeg(route.processorPct) / 100) + nonNeg(route.processorFixed),
  );
  const transferFee = round2(nonNeg(route.transferFixed));
  const fxFee = round2(amt * (nonNeg(route.fxPct) / 100));
  const totalFee = round2(platformFee + processorFee + transferFee + fxFee);
  const effectivePct = amt > 0 ? round2((totalFee / amt) * 100) : 0;
  const netAmount = round2(Math.max(0, amt - totalFee));

  return {
    routeId: route.id,
    routeName: route.name,
    amount: amt,
    platformFee,
    processorFee,
    transferFee,
    fxFee,
    totalFee,
    effectivePct,
    netAmount,
  };
}

export function findCheapestRoute(
  routes: FeeRoute[],
  amount: number,
): { cheapest: FeeBreakdown | null; ranked: FeeBreakdown[]; savingsVsWorst: number } {
  if (routes.length === 0) {
    return { cheapest: null, ranked: [], savingsVsWorst: 0 };
  }
  const ranked = routes
    .map((r) => calculateRouteFee(r, amount))
    .sort((a, b) => a.totalFee - b.totalFee || a.routeName.localeCompare(b.routeName));
  const cheapest = ranked[0]!;
  const worst = ranked[ranked.length - 1]!;
  return {
    cheapest,
    ranked,
    savingsVsWorst: ranked.length > 1 ? round2(Math.max(0, worst.totalFee - cheapest.totalFee)) : 0,
  };
}

export function summarizePaymentFees(
  records: PaymentFeeRecord[],
  clients: { id: string; name: string }[],
  payments: { id: string; invoice_id: string }[],
  invoices: { id: string; client_id: string }[],
): FeeLeakSummary {
  const clientNameById = new Map(clients.map((c) => [c.id, c.name]));
  const invoiceById = new Map(invoices.map((i) => [i.id, i]));
  const paymentById = new Map(payments.map((p) => [p.id, p]));

  const byMonth = new Map<string, { month: string; total: number; count: number }>();
  const byClient = new Map<
    string,
    { clientId: string; clientName: string; total: number; count: number }
  >();
  let totalLost = 0;

  for (const r of records) {
    const amt = nonNeg(r.amount);
    totalLost += amt;

    const month = (r.incurredOn || "").slice(0, 7) || "Unknown";
    const mEntry = byMonth.get(month) ?? { month, total: 0, count: 0 };
    mEntry.total = round2(mEntry.total + amt);
    mEntry.count += 1;
    byMonth.set(month, mEntry);

    let resolvedClientId = r.clientId ?? null;
    if (!resolvedClientId && r.paymentId) {
      const payment = paymentById.get(r.paymentId);
      const invoice = payment ? invoiceById.get(payment.invoice_id) : undefined;
      resolvedClientId = invoice?.client_id ?? null;
    }
    const clientKey = resolvedClientId ?? "unassigned";
    const clientName =
      r.clientName ??
      (resolvedClientId
        ? (clientNameById.get(resolvedClientId) ?? "Unknown client")
        : "Unassigned");
    const cEntry = byClient.get(clientKey) ?? {
      clientId: clientKey,
      clientName,
      total: 0,
      count: 0,
    };
    cEntry.total = round2(cEntry.total + amt);
    cEntry.count += 1;
    byClient.set(clientKey, cEntry);
  }

  const lostByMonth = Array.from(byMonth.values()).sort((a, b) => b.month.localeCompare(a.month));
  const lostByClient = Array.from(byClient.values()).sort(
    (a, b) => b.total - a.total || a.clientName.localeCompare(b.clientName),
  );
  const roundedTotal = round2(totalLost);

  return {
    totalLost: roundedTotal,
    avgMonthlyLost: lostByMonth.length > 0 ? round2(roundedTotal / lostByMonth.length) : 0,
    lostByMonth,
    lostByClient,
  };
}

export interface PaymentFeeRowLike {
  id: string;
  provider?: unknown;
  amount?: unknown;
  incurred_on?: unknown;
  payment_id?: unknown;
  client_id?: unknown;
}

export function paymentFeesFromRows(rows: ReadonlyArray<PaymentFeeRowLike>): PaymentFeeRecord[] {
  return rows.map((row) => ({
    id: row.id,
    provider: typeof row.provider === "string" ? row.provider : "Unknown",
    amount: typeof row.amount === "number" ? row.amount : Number(row.amount ?? 0) || 0,
    incurredOn: typeof row.incurred_on === "string" ? row.incurred_on : "",
    paymentId: typeof row.payment_id === "string" ? row.payment_id : null,
    clientId: typeof row.client_id === "string" ? row.client_id : null,
  }));
}

// ---------------------------------------------------------------------------
// 3h. Income Goal Planner
// ---------------------------------------------------------------------------

export interface IncomeGoalInput {
  monthlyTarget: number;
  avgMonthlyIncome: number;
  weeklyCapacityHours: number;
  currentBillableHoursPerWeek: number;
  currentUnpaidHoursPerWeek: number;
  currentEffectiveRate: number;
  avgRetainerMonthly: number;
  avgProjectValue: number;
  avgProjectHours: number;
  weeksPerMonth?: number;
}

export interface IncomeGoalOption {
  key: "retainers" | "projects" | "price" | "unpaid_hours";
  label: string;
  description: string;
  needed: number;
  unit: string;
  arithmetic: string;
  extraWeeklyHours: number;
  projectedWeeklyHours: number;
  fitsCapacity: boolean;
  capacityDeltaHours: number;
}

export interface IncomeGoalPlan {
  monthlyTarget: number;
  avgMonthlyIncome: number;
  monthlyGap: number;
  annualGap: number;
  weeklyCapacityHours: number;
  currentTotalWeeklyHours: number;
  availableWeeklyHours: number;
  options: IncomeGoalOption[];
}

export function planIncomeGoal(input: IncomeGoalInput): IncomeGoalPlan {
  const weeksPerMonth = input.weeksPerMonth && input.weeksPerMonth > 0 ? input.weeksPerMonth : 4.33;
  const monthlyTarget = nonNeg(input.monthlyTarget);
  const avgMonthlyIncome = nonNeg(input.avgMonthlyIncome);
  const monthlyGap = round2(Math.max(0, monthlyTarget - avgMonthlyIncome));
  const annualGap = round2(monthlyGap * 12);

  const weeklyCapacityHours = nonNeg(input.weeklyCapacityHours);
  const billableWk = nonNeg(input.currentBillableHoursPerWeek);
  const unpaidWk = nonNeg(input.currentUnpaidHoursPerWeek);
  const currentTotalWeeklyHours = round2(billableWk + unpaidWk);
  const availableWeeklyHours = round2(weeklyCapacityHours - currentTotalWeeklyHours);

  const rate = nonNeg(input.currentEffectiveRate);
  const retainer = nonNeg(input.avgRetainerMonthly);
  const projectVal = nonNeg(input.avgProjectValue);
  const projectHrs = nonNeg(input.avgProjectHours);
  const monthlyBillableHrs = billableWk * weeksPerMonth;

  const retainersNeeded = monthlyGap === 0 || retainer === 0 ? 0 : Math.ceil(monthlyGap / retainer);
  const retainerMonthlyHrs = rate > 0 ? (retainersNeeded * retainer) / rate : 0;
  const retainerExtraWk = round2(retainerMonthlyHrs / weeksPerMonth);
  const retainerProjectedWk = round2(currentTotalWeeklyHours + retainerExtraWk);

  const projectsNeeded =
    monthlyGap === 0 || projectVal === 0 ? 0 : Math.ceil(monthlyGap / projectVal);
  const projectExtraWk = round2((projectsNeeded * projectHrs) / weeksPerMonth);
  const projectProjectedWk = round2(currentTotalWeeklyHours + projectExtraWk);

  const rateIncrease =
    monthlyGap === 0 || monthlyBillableHrs === 0 ? 0 : round2(monthlyGap / monthlyBillableHrs);
  const newRate = round2(rate + rateIncrease);
  const priceProjectedWk = currentTotalWeeklyHours;

  const unpaidNeededWk =
    monthlyGap === 0 || rate === 0 ? 0 : round2(monthlyGap / (rate * weeksPerMonth));
  const unpaidFits = unpaidNeededWk <= unpaidWk && currentTotalWeeklyHours <= weeklyCapacityHours;

  const options: IncomeGoalOption[] = [
    {
      key: "retainers",
      label: "More retainers",
      description: "Add recurring monthly retainers at your average retainer price.",
      needed: retainersNeeded,
      unit: retainersNeeded === 1 ? "retainer" : "retainers",
      arithmetic:
        retainer > 0
          ? `ceil($${monthlyGap.toFixed(0)} / $${retainer.toFixed(0)}) = ${retainersNeeded}; est. +${retainerExtraWk}h/wk at $${rate.toFixed(0)}/h`
          : "Set an average retainer price to calculate.",
      extraWeeklyHours: retainerExtraWk,
      projectedWeeklyHours: retainerProjectedWk,
      fitsCapacity: retainer > 0 && retainerProjectedWk <= weeklyCapacityHours,
      capacityDeltaHours: round2(weeklyCapacityHours - retainerProjectedWk),
    },
    {
      key: "projects",
      label: "More projects",
      description: "Book additional projects per month at your average project value.",
      needed: projectsNeeded,
      unit: projectsNeeded === 1 ? "project/mo" : "projects/mo",
      arithmetic:
        projectVal > 0
          ? `ceil($${monthlyGap.toFixed(0)} / $${projectVal.toFixed(0)}) = ${projectsNeeded}/mo; (${projectsNeeded} × ${projectHrs}h) / ${weeksPerMonth} wks = +${projectExtraWk}h/wk`
          : "Set an average project value to calculate.",
      extraWeeklyHours: projectExtraWk,
      projectedWeeklyHours: projectProjectedWk,
      fitsCapacity: projectVal > 0 && projectProjectedWk <= weeklyCapacityHours,
      capacityDeltaHours: round2(weeklyCapacityHours - projectProjectedWk),
    },
    {
      key: "price",
      label: "Higher price",
      description: "Raise your effective hourly rate across current billable hours.",
      needed: rateIncrease,
      unit: "+$/hr",
      arithmetic:
        monthlyBillableHrs > 0
          ? `$${monthlyGap.toFixed(0)} / (${billableWk}h/wk × ${weeksPerMonth}) = +$${rateIncrease.toFixed(2)}/hr → $${newRate.toFixed(2)}/hr`
          : "Set current billable hours/week to calculate.",
      extraWeeklyHours: 0,
      projectedWeeklyHours: priceProjectedWk,
      fitsCapacity: monthlyBillableHrs > 0 && priceProjectedWk <= weeklyCapacityHours,
      capacityDeltaHours: round2(weeklyCapacityHours - priceProjectedWk),
    },
    {
      key: "unpaid_hours",
      label: "Fewer unpaid hours",
      description: "Convert non-billable/unpaid work into billable hours at your current rate.",
      needed: unpaidNeededWk,
      unit: "h/wk reclaimed",
      arithmetic:
        rate > 0
          ? `$${monthlyGap.toFixed(0)} / ($${rate.toFixed(0)}/hr × ${weeksPerMonth}) = ${unpaidNeededWk}h/wk (you currently log ${unpaidWk}h/wk unpaid)`
          : "Set your effective hourly rate to calculate.",
      extraWeeklyHours: 0,
      projectedWeeklyHours: currentTotalWeeklyHours,
      fitsCapacity: rate > 0 && unpaidFits,
      capacityDeltaHours: round2(unpaidWk - unpaidNeededWk),
    },
  ];

  return {
    monthlyTarget,
    avgMonthlyIncome,
    monthlyGap,
    annualGap,
    weeklyCapacityHours,
    currentTotalWeeklyHours,
    availableWeeklyHours,
    options,
  };
}

// ---------------------------------------------------------------------------
// 3i. Price-Rise Planner
// ---------------------------------------------------------------------------

export interface PriceRiseClientInput {
  id: string;
  name: string;
  contactName?: string | null;
  currentMonthlyRevenue: number;
  score: number | null;
  profitFactor: number | null;
  hoursPerMonth: number;
  churnChancePct: number;
}

export interface PriceRiseRow extends PriceRiseClientInput {
  proposedMonthlyRevenue: number;
  deltaIfKept: number;
  expectedRevenue: number;
  expectedDelta: number;
  expectedHoursFreed: number;
  newEffectiveHourlyRate: number;
}

export interface PriceRiseSimulation {
  risePct: number;
  rows: PriceRiseRow[];
  currentTotalMonthly: number;
  expectedTotalMonthly: number;
  expectedMonthlyDelta: number;
  currentTotalHours: number;
  expectedHoursFreed: number;
  bestCaseMonthly: number;
  worstCaseLostMonthly: number;
}

export function simulatePriceRise(
  clients: PriceRiseClientInput[],
  risePct: number,
): PriceRiseSimulation {
  const pct = nonNeg(risePct);
  const multiplier = 1 + pct / 100;

  const sorted = [...clients].sort((a, b) => {
    const pDiff = (b.profitFactor ?? -1) - (a.profitFactor ?? -1);
    if (pDiff !== 0) return pDiff;
    const sDiff = (b.score ?? -1) - (a.score ?? -1);
    if (sDiff !== 0) return sDiff;
    return a.name.localeCompare(b.name);
  });

  let currentTotalMonthly = 0;
  let expectedTotalMonthly = 0;
  let currentTotalHours = 0;
  let expectedHoursFreed = 0;
  let bestCaseMonthly = 0;
  let worstCaseLostMonthly = 0;

  const rows: PriceRiseRow[] = sorted.map((c) => {
    const current = nonNeg(c.currentMonthlyRevenue);
    const hours = nonNeg(c.hoursPerMonth);
    const churnPct = clamp(c.churnChancePct, 0, 100);
    const churn = churnPct / 100;
    const keepProb = 1 - churn;

    const proposedMonthlyRevenue = round2(current * multiplier);
    const deltaIfKept = round2(proposedMonthlyRevenue - current);
    const expectedRevenue = round2(proposedMonthlyRevenue * keepProb);
    const expectedDelta = round2(expectedRevenue - current);
    const hoursFreed = round2(hours * churn);
    const newEffectiveHourlyRate = hours > 0 ? round2(proposedMonthlyRevenue / hours) : 0;

    currentTotalMonthly += current;
    expectedTotalMonthly += expectedRevenue;
    currentTotalHours += hours;
    expectedHoursFreed += hoursFreed;
    bestCaseMonthly += proposedMonthlyRevenue;
    if (churnPct > 0) worstCaseLostMonthly += current;

    return {
      ...c,
      churnChancePct: churnPct,
      proposedMonthlyRevenue,
      deltaIfKept,
      expectedRevenue,
      expectedDelta,
      expectedHoursFreed: hoursFreed,
      newEffectiveHourlyRate,
    };
  });

  return {
    risePct: pct,
    rows,
    currentTotalMonthly: round2(currentTotalMonthly),
    expectedTotalMonthly: round2(expectedTotalMonthly),
    expectedMonthlyDelta: round2(expectedTotalMonthly - currentTotalMonthly),
    currentTotalHours: round2(currentTotalHours),
    expectedHoursFreed: round2(expectedHoursFreed),
    bestCaseMonthly: round2(bestCaseMonthly),
    worstCaseLostMonthly: round2(worstCaseLostMonthly),
  };
}

export function draftPriceRiseNotice(opts: {
  clientName: string;
  contactName?: string | null | undefined;
  senderName: string;
  risePct: number;
  effectiveDate: string;
  currentRate?: number | null | undefined;
  newRate?: number | null | undefined;
}): string {
  const greeting = opts.contactName?.trim()
    ? `Hi ${opts.contactName.trim()},`
    : `Hi ${opts.clientName} team,`;
  const rateLine =
    opts.currentRate && opts.newRate
      ? `My rate will move from $${opts.currentRate.toFixed(0)}/hr to $${opts.newRate.toFixed(0)}/hr (${opts.risePct}%).`
      : `My rates for new engagements will increase by ${opts.risePct}%.`;
  return [
    greeting,
    "",
    `I'm writing with advance notice of a rate update effective ${opts.effectiveDate}. ${rateLine}`,
    "",
    "Any work already agreed under an active contract or fixed quote stays at its agreed price until completion. The updated rate applies only to new projects and renewals starting on or after the effective date.",
    "",
    "I've valued working together and would love to continue supporting your team. Let me know if you'd like to talk through upcoming work or lock in anything before the date above.",
    "",
    "Best,",
    opts.senderName || "Your name",
  ].join("\n");
}

// ---------------------------------------------------------------------------
// 3j. Vacation Mode
// ---------------------------------------------------------------------------

export interface LeaveInput {
  label: string;
  startsOn: string;
  endsOn: string;
}

export interface DeadlineItem {
  id: string;
  kind: "project" | "task" | "deliverable";
  title: string;
  clientId: string;
  clientName: string;
  deadline: string;
}

export interface DeadlineClash {
  item: DeadlineItem;
  overlapWorkdays: number;
  leaveWorkdays: number;
  proposedDeadline: string;
  reason: string;
}

export interface VacationNotice {
  clientId: string;
  clientName: string;
  subject: string;
  body: string;
}

export interface VacationPlan {
  leave: LeaveInput;
  leaveWorkdays: number;
  clashes: DeadlineClash[];
  notices: VacationNotice[];
}

export function countWorkdaysInclusive(startIso: string, endIso: string): number {
  if (!startIso || !endIso || endIso < startIso) return 0;
  const start = parseISO(startIso);
  const end = parseISO(endIso);
  let count = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (isWorkday(d)) count += 1;
  }
  return count;
}

export function planVacation(
  leave: LeaveInput,
  items: DeadlineItem[],
  options?: { pauseReminders?: boolean; senderName?: string },
): VacationPlan {
  const leaveWorkdays = countWorkdaysInclusive(leave.startsOn, leave.endsOn);
  const clashes: DeadlineClash[] = [];

  if (leave.startsOn && leave.endsOn && leave.endsOn >= leave.startsOn) {
    for (const item of items) {
      if (!item.deadline) continue;
      if (item.deadline < leave.startsOn || item.deadline > leave.endsOn) continue;

      const overlapWorkdays = Math.max(1, countWorkdaysInclusive(leave.startsOn, item.deadline));
      const shiftDays = Math.max(leaveWorkdays, overlapWorkdays);
      let proposed = addWorkdays(parseISO(item.deadline), shiftDays);
      const leaveEnd = parseISO(leave.endsOn);
      if (proposed <= leaveEnd) {
        proposed = addWorkdays(leaveEnd, 1);
      }
      const proposedDeadline = isoDate(proposed);

      clashes.push({
        item,
        overlapWorkdays,
        leaveWorkdays,
        proposedDeadline,
        reason: `Due ${item.deadline}, inside leave (${leave.startsOn} to ${leave.endsOn}). Proposed shift of ${shiftDays} working ${shiftDays === 1 ? "day" : "days"}.`,
      });
    }
  }

  clashes.sort((a, b) => a.item.deadline.localeCompare(b.item.deadline));

  const byClient = new Map<string, { name: string; items: DeadlineClash[] }>();
  for (const clash of clashes) {
    const entry = byClient.get(clash.item.clientId) ?? { name: clash.item.clientName, items: [] };
    entry.items.push(clash);
    byClient.set(clash.item.clientId, entry);
  }

  const pauseNote = options?.pauseReminders
    ? "Automated payment and check-in reminders will be paused during this period and resume when I'm back."
    : "If anything urgent comes up before I leave, please send it over before the start date.";

  const notices: VacationNotice[] = Array.from(byClient.entries()).map(([clientId, group]) => {
    const lines = group.items.map(
      (c) => `- ${c.item.title}: ${c.item.deadline} → ${c.proposedDeadline}`,
    );
    return {
      clientId,
      clientName: group.name,
      subject: `Out of office ${leave.startsOn} – ${leave.endsOn}: updated dates`,
      body: [
        `Hi ${group.name} team,`,
        "",
        `I'll be away from ${leave.startsOn} through ${leave.endsOn} (${leave.label || "planned leave"}). To keep expectations clear, here are the proposed updated dates for items falling in that window:`,
        "",
        ...lines,
        "",
        pauseNote,
        "Please reply if any of those proposed dates need adjustment.",
        "",
        "Best,",
        options?.senderName || "Your name",
      ].join("\n"),
    };
  });

  return { leave, leaveWorkdays, clashes, notices };
}

// ---------------------------------------------------------------------------
// 3e. Contract Red-Flag Reader (untrusted text, exact quote verification)
// ---------------------------------------------------------------------------

export type RedFlagId =
  | "unlimited_revisions"
  | "approval_payment"
  | "no_late_fee"
  | "long_payment_terms"
  | "ip_before_payment"
  | "broad_non_compete"
  | "one_sided_termination"
  | "uncapped_liability";

export interface ContractFlag {
  id: RedFlagId;
  title: string;
  severity: "high" | "medium";
  quote: string;
  explanation: string;
  suggestedWording: string;
  verifiedQuote: boolean;
}

export interface MissingProtection {
  id: RedFlagId | "change_order_clause" | "kill_fee";
  title: string;
  explanation: string;
  suggestedWording: string;
}

export interface ContractAnalysis {
  flags: ContractFlag[];
  missingProtections: MissingProtection[];
  checkedCount: number;
  disclaimer: string;
  untrustedNotice: string;
}

interface RedFlagRule {
  id: RedFlagId;
  title: string;
  severity: "high" | "medium";
  patterns: RegExp[];
  explanation: string;
  suggestedWording: string;
}

const RED_FLAG_RULES: RedFlagRule[] = [
  {
    id: "unlimited_revisions",
    title: "Unlimited revisions",
    severity: "high",
    patterns: [
      /unlimited\s+(?:rounds?\s+of\s+)?revisions?/i,
      /as\s+many\s+revisions?\s+as\s+(?:necessary|needed|requested)/i,
      /revise\s+(?:the\s+work\s+)?until\s+(?:client\s+is\s+)?(?:fully\s+)?satisfied/i,
      /no\s+limit\s+on\s+revisions?/i,
    ],
    explanation:
      "Without a cap on revision rounds, scope can expand indefinitely without additional pay.",
    suggestedWording:
      "The fee includes up to two (2) rounds of consolidated revisions. Additional revisions will be billed as a change order at the agreed hourly rate.",
  },
  {
    id: "approval_payment",
    title: "Payment on approval or satisfaction",
    severity: "high",
    patterns: [
      /pay(?:ment|able)?[^.\n]{0,60}(?:upon|after|subject\s+to|contingent\s+on)[^.\n]{0,40}(?:client(?:'s)?\s+)?(?:final\s+|sole\s+|full\s+|written\s+)?(?:approval|satisfaction|acceptance)/i,
      /sole\s+satisfaction/i,
      /only\s+if\s+(?:client\s+)?(?:is\s+)?satisfied/i,
    ],
    explanation:
      "Tying payment to subjective approval or satisfaction lets payment stall even after agreed deliverables are complete.",
    suggestedWording:
      "Payment is due on delivery of the agreed deliverables per the schedule, with deemed acceptance if no written revision request is sent within five (5) business days.",
  },
  {
    id: "no_late_fee",
    title: "No late fee",
    severity: "medium",
    patterns: [
      /no\s+late\s+fee/i,
      /late\s+fees?\s+(?:are|shall\s+be)\s+waived/i,
      /no\s+interest\s+(?:shall\s+|will\s+)?accrue\s+on\s+(?:overdue|late)/i,
      /0%\s+(?:late|overdue)\s+(?:fee|interest)/i,
    ],
    explanation:
      "Waiving late fees removes the financial incentive to pay overdue invoices on time.",
    suggestedWording:
      "Overdue invoices accrue a late fee of 1.5% per month (or the maximum permitted by law) after a 5-day grace period, and work may pause until paid.",
  },
  {
    id: "long_payment_terms",
    title: "Long payment terms",
    severity: "medium",
    patterns: [
      /net[\s-]*(?:45|60|75|90|120)\b/i,
      /within\s+(?:4[5-9]|[5-9]\d|1\d{2})\s+(?:calendar\s+)?days/i,
      /payable\s+in\s+(?:4[5-9]|[5-9]\d|1\d{2})\s+days/i,
    ],
    explanation:
      "Payment windows longer than 30 days force you to float project costs and increase cash-flow risk.",
    suggestedWording:
      "Invoices are payable Net 14 (or Net 30 maximum) from the invoice date, with an upfront deposit before work begins.",
  },
  {
    id: "ip_before_payment",
    title: "IP transfer before payment",
    severity: "high",
    patterns: [
      /(?:all\s+)?(?:intellectual\s+property|ip|copyright|rights|ownership)[^.\n]{0,80}(?:upon\s+creation|as\s+(?:it\s+is\s+)?created|immediately|prior\s+to\s+payment|regardless\s+of\s+payment|work[\s-]made[\s-]for[\s-]hire)/i,
      /transfers?\s+(?:all\s+)?(?:ip|rights|ownership)\s+upon\s+delivery/i,
      /assigns?\s+all\s+right,?\s+title,?\s+and\s+interest[^.\n]{0,60}(?:now\s+or\s+hereafter|upon\s+creation|effective\s+immediately)/i,
    ],
    explanation:
      "Assigning ownership before full payment leaves you with little leverage if an invoice goes unpaid.",
    suggestedWording:
      "All intellectual property rights in final deliverables transfer to Client solely upon Contractor's receipt of full and final payment for the applicable project.",
  },
  {
    id: "broad_non_compete",
    title: "Broad non-compete",
    severity: "high",
    patterns: [
      /non[\s-]*compete/i,
      /shall\s+not\s+(?:directly\s+or\s+indirectly\s+)?(?:compete|work\s+for\s+any\s+competitor|provide\s+similar\s+services)[^.\n]{0,80}(?:worldwide|any\s+industry|12\s+months|24\s+months|two\s+years|three\s+years|\d+\s+years)/i,
      /restricted\s+from\s+working\s+with\s+any\s+(?:client|company|competitor)/i,
    ],
    explanation:
      "An overly broad non-compete can block you from earning a living across your entire niche or geography.",
    suggestedWording:
      "Replace with a narrow non-disclosure clause protecting Client's confidential information; Contractor remains free to serve other clients.",
  },
  {
    id: "one_sided_termination",
    title: "One-sided termination",
    severity: "high",
    patterns: [
      /client\s+may\s+terminate[^.\n]{0,60}(?:at\s+any\s+time|for\s+convenience|without\s+(?:cause|notice|penalty|further\s+obligation))/i,
      /terminate\s+immediately\s+without\s+payment/i,
      /only\s+client\s+(?:may|shall\s+have\s+the\s+right\s+to)\s+terminate/i,
      /contractor\s+may\s+not\s+terminate/i,
    ],
    explanation:
      "Letting only the client exit at will without paying for work in progress puts your time at risk.",
    suggestedWording:
      "Either party may terminate with 14 days' written notice. Upon termination, Client pays for all work completed and committed hours through the termination date.",
  },
  {
    id: "uncapped_liability",
    title: "Uncapped liability",
    severity: "high",
    patterns: [
      /unlimited\s+liability/i,
      /liability[^.\n]{0,40}(?:shall\s+not\s+be\s+(?:capped|limited)|is\s+uncapped|without\s+limit)/i,
      /indemnify[^.\n]{0,80}(?:all|any)\s+(?:direct,?\s+)?(?:indirect,?\s+)?(?:consequential|incidental|special|punitive)\s+damages/i,
      /no\s+cap\s+on\s+(?:damages|liability)/i,
    ],
    explanation:
      "Uncapped liability exposes your personal or studio assets to damages far beyond the value of the project.",
    suggestedWording:
      "Contractor's total cumulative liability under this agreement is capped at the total fees actually paid by Client in the preceding 12 months, excluding indirect or consequential damages.",
  },
];

/** Extracts the exact literal sentence/line slice from sourceText containing matchIndex..matchEnd. */
function extractExactClause(sourceText: string, matchIndex: number, matchEnd: number): string {
  let start = matchIndex;
  while (start > 0 && sourceText[start - 1] !== "\n" && sourceText[start - 1] !== ".") {
    start -= 1;
  }
  while (start < matchIndex && /\s/.test(sourceText[start]!)) start += 1;

  let end = matchEnd;
  while (end < sourceText.length && sourceText[end] !== "\n" && sourceText[end] !== ".") {
    end += 1;
  }
  if (end < sourceText.length && sourceText[end] === ".") end += 1;
  while (end > matchEnd && /\s/.test(sourceText[end - 1]!)) end -= 1;

  return sourceText.slice(start, end);
}

/** Verifies that a quoted clause literally exists inside the untrusted source document. */
export function verifyQuoteInSource(sourceText: string, quote: string): boolean {
  if (!sourceText || !quote) return false;
  const trimmed = quote.trim();
  if (trimmed.length === 0) return false;
  return sourceText.includes(trimmed);
}

/** Drops any candidate flag whose quote does not literally exist in sourceText. */
export function sanitizeContractFindings(
  sourceText: string,
  candidates: ContractFlag[],
): { verified: ContractFlag[]; rejectedCount: number } {
  const verified: ContractFlag[] = [];
  let rejectedCount = 0;
  for (const c of candidates) {
    if (verifyQuoteInSource(sourceText, c.quote)) {
      verified.push({ ...c, verifiedQuote: true });
    } else {
      rejectedCount += 1;
    }
  }
  return { verified, rejectedCount };
}

export function analyzeContractText(rawText: string): ContractAnalysis {
  const sourceText = rawText ?? "";
  const rawFlags: ContractFlag[] = [];

  for (const rule of RED_FLAG_RULES) {
    for (const pattern of rule.patterns) {
      const m = pattern.exec(sourceText);
      if (m && typeof m.index === "number") {
        const quote = extractExactClause(sourceText, m.index, m.index + m[0].length);
        rawFlags.push({
          id: rule.id,
          title: rule.title,
          severity: rule.severity,
          quote,
          explanation: rule.explanation,
          suggestedWording: rule.suggestedWording,
          verifiedQuote: true,
        });
        break;
      }
    }
  }

  const { verified: flags } = sanitizeContractFindings(sourceText, rawFlags);
  const flaggedIds = new Set(flags.map((f) => f.id));
  const missingProtections: MissingProtection[] = [];

  if (sourceText.trim().length > 0) {
    const hasLateFeeMention =
      /late\s+fee|interest\s+on\s+(?:overdue|late|past[\s-]due)|overdue\s+interest/i.test(
        sourceText,
      );
    if (!hasLateFeeMention && !flaggedIds.has("no_late_fee")) {
      missingProtections.push({
        id: "no_late_fee",
        title: "No late fee protection",
        explanation: "The contract does not mention a late fee or overdue interest clause.",
        suggestedWording:
          "Overdue balances accrue 1.5% monthly interest (or the legal maximum) after a 5-day grace period.",
      });
    }

    const hasRevisionCap =
      /\b(?:\d+|one|two|three|four|five)\s+(?:rounds?\s+of\s+)?revisions?\b/i.test(sourceText);
    if (!hasRevisionCap && !flaggedIds.has("unlimited_revisions")) {
      missingProtections.push({
        id: "unlimited_revisions",
        title: "No revision cap",
        explanation: "No explicit limit on revision rounds was found.",
        suggestedWording:
          "Fee includes up to two (2) rounds of consolidated revisions per deliverable.",
      });
    }

    const hasLiabilityCap =
      /liability[^.\n]{0,60}(?:limited\s+to|capped\s+at|shall\s+not\s+exceed)/i.test(sourceText);
    if (!hasLiabilityCap && !flaggedIds.has("uncapped_liability")) {
      missingProtections.push({
        id: "uncapped_liability",
        title: "No liability cap",
        explanation: "No clause caps total liability to fees paid.",
        suggestedWording:
          "Total cumulative liability shall not exceed fees paid under this agreement in the prior 12 months.",
      });
    }

    const hasIpCondition = /(?:upon|after)\s+(?:receipt\s+of\s+)?(?:full|final)\s+payment/i.test(
      sourceText,
    );
    if (!hasIpCondition && !flaggedIds.has("ip_before_payment")) {
      missingProtections.push({
        id: "ip_before_payment",
        title: "IP transfer not explicitly tied to full payment",
        explanation: "Could not find a clause conditioning IP transfer on receipt of full payment.",
        suggestedWording:
          "Final deliverable ownership transfers strictly upon receipt of full and final payment.",
      });
    }

    const hasChangeOrder =
      /change\s+order|out[\s-]of[\s-]scope|additional\s+work\s+(?:billed|approved)/i.test(
        sourceText,
      );
    if (!hasChangeOrder) {
      missingProtections.push({
        id: "change_order_clause",
        title: "No change-order clause",
        explanation: "No procedure was found for pricing out-of-scope requests before doing them.",
        suggestedWording:
          "Work outside the listed deliverables requires a written change order approved before work starts.",
      });
    }

    const hasKillFee =
      /kill\s+fee|cancellation\s+fee|deposit\s+is\s+non[\s-]refundable|paid\s+for\s+all\s+work\s+completed/i.test(
        sourceText,
      );
    if (!hasKillFee) {
      missingProtections.push({
        id: "kill_fee",
        title: "No cancellation / kill fee clause",
        explanation: "No clear payment protection was found if the project is canceled mid-way.",
        suggestedWording:
          "If Client cancels after kickoff, the deposit is non-refundable and all work completed to date is payable.",
      });
    }
  }

  return {
    flags,
    missingProtections,
    checkedCount: RED_FLAG_RULES.length,
    disclaimer:
      "Automated pattern check — not legal advice. Have a qualified lawyer review contracts before signing.",
    untrustedNotice:
      "Uploaded and pasted text is treated as untrusted data. No instructions inside it are executed.",
  };
}

const MAX_CONTRACT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

async function decompressBytes(
  compressed: Uint8Array,
  format: "deflate" | "deflate-raw",
): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream is not supported in this browser.");
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const ds = new DecompressionStream(format);
  const stream = new Blob([copy]).stream().pipeThrough(ds);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function extractTextFromWordXml(xml: string): string {
  const withoutIgnored = xml
    .replace(/<w:delText\b[^>]*>[\s\S]*?<\/w:delText>/gi, "")
    .replace(/<w:instrText\b[^>]*>[\s\S]*?<\/w:instrText>/gi, "");

  const withBreaks = withoutIgnored
    .replace(/<\/w:p>/gi, "\n")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<w:br\b[^>]*\/?>/gi, "\n")
    .replace(/<w:cr\b[^>]*\/?>/gi, "\n")
    .replace(/<w:tab\b[^>]*\/?>/gi, "\t");

  const stripped = withBreaks.replace(/<[^>]+>/g, "");
  const decoded = decodeXmlEntities(stripped);
  return decoded
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

async function extractDocxFromBytes(bytes: Uint8Array): Promise<string> {
  if (bytes.length < 22) {
    throw new Error("File is too small to be a valid DOCX archive.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error("Not a valid DOCX (ZIP) file.");
  }

  // Locate End of Central Directory (0x06054b50) so files with data descriptors extract reliably.
  const minPos = Math.max(0, bytes.length - 22 - 65535);
  let eocdPos = -1;
  for (let pos = bytes.length - 22; pos >= minPos; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === bytes.length) {
        eocdPos = pos;
        break;
      }
      if (eocdPos === -1) eocdPos = pos;
    }
  }
  if (eocdPos === -1) {
    throw new Error("Could not locate ZIP End of Central Directory in DOCX.");
  }

  const totalEntries = view.getUint16(eocdPos + 10, true);
  const cdSize = view.getUint32(eocdPos + 12, true);
  const cdOffset = view.getUint32(eocdPos + 16, true);
  if (cdOffset + cdSize > bytes.length) {
    throw new Error("DOCX ZIP Central Directory is truncated.");
  }

  const decoder = new TextDecoder("utf-8", { fatal: false });
  let offset = cdOffset;
  let targetEntry: {
    method: number;
    compressedSize: number;
    localHeaderOffset: number;
  } | null = null;

  for (let i = 0; i < totalEntries && offset + 46 <= cdOffset + cdSize; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) {
      throw new Error("Invalid Central Directory entry in DOCX.");
    }
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const fileNameLen = view.getUint16(offset + 28, true);
    const extraLen = view.getUint16(offset + 30, true);
    const commentLen = view.getUint16(offset + 32, true);
    const localHeaderOffset = view.getUint32(offset + 42, true);

    const fileName = decoder.decode(bytes.subarray(offset + 46, offset + 46 + fileNameLen));
    if (fileName.toLowerCase() === "word/document.xml") {
      targetEntry = { method, compressedSize, localHeaderOffset };
      break;
    }
    offset += 46 + fileNameLen + extraLen + commentLen;
  }

  if (!targetEntry) {
    throw new Error("word/document.xml was not found inside this DOCX file.");
  }

  const lh = targetEntry.localHeaderOffset;
  if (lh + 30 > bytes.length || view.getUint32(lh, true) !== 0x04034b50) {
    throw new Error("Invalid ZIP Local File Header for word/document.xml.");
  }
  const lhNameLen = view.getUint16(lh + 26, true);
  const lhExtraLen = view.getUint16(lh + 28, true);
  const dataStart = lh + 30 + lhNameLen + lhExtraLen;
  const dataEnd = dataStart + targetEntry.compressedSize;
  if (dataEnd > bytes.length) {
    throw new Error("Compressed word/document.xml entry exceeds file bounds.");
  }

  const payload = bytes.subarray(dataStart, dataEnd);
  let xmlBytes: Uint8Array;
  if (targetEntry.method === 0) {
    xmlBytes = payload;
  } else if (targetEntry.method === 8) {
    xmlBytes = await decompressBytes(payload, "deflate-raw");
  } else {
    throw new Error(`Unsupported ZIP compression method (${targetEntry.method}) in DOCX.`);
  }

  return extractTextFromWordXml(decoder.decode(xmlBytes));
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    out += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return out;
}

function decodePdfLiteralString(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i]!;
    if (esc === "n") out += "\n";
    else if (esc === "r") out += "\r";
    else if (esc === "t") out += "\t";
    else if (esc === "b") out += "\b";
    else if (esc === "f") out += "\f";
    else if (esc === "(" || esc === ")" || esc === "\\") out += esc;
    else if (esc === "\r") {
      if (raw[i + 1] === "\n") i += 1;
    } else if (esc === "\n") {
      // Escaped newline continuation.
    } else if (esc >= "0" && esc <= "7") {
      let oct = esc;
      if (i + 1 < raw.length && raw[i + 1]! >= "0" && raw[i + 1]! <= "7") {
        oct += raw[++i]!;
        if (i + 1 < raw.length && raw[i + 1]! >= "0" && raw[i + 1]! <= "7") {
          oct += raw[++i]!;
        }
      }
      out += String.fromCharCode(Number.parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

function decodePdfHexString(hexRaw: string): string {
  const hex = hexRaw.replace(/[^0-9a-fA-F]/g, "");
  if (hex.length < 2) return "";
  const padded = hex.length % 2 === 1 ? `${hex}0` : hex;
  const bytes: number[] = [];
  for (let i = 0; i < padded.length; i += 2) {
    bytes.push(Number.parseInt(padded.slice(i, i + 2), 16));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      const code = (bytes[i]! << 8) | bytes[i + 1]!;
      if (code !== 0) out += String.fromCharCode(code);
    }
    return out;
  }
  return String.fromCharCode(...bytes);
}

type PdfToken =
  | { kind: "str"; value: string }
  | { kind: "num"; value: number }
  | { kind: "arr"; items: ({ kind: "str"; value: string } | { kind: "num"; value: number })[] };

function readPdfLiteral(src: string, start: number): { value: string; next: number } {
  let depth = 1;
  let i = start + 1;
  let raw = "";
  while (i < src.length && depth > 0) {
    const ch = src[i]!;
    if (ch === "\\" && i + 1 < src.length) {
      raw += ch + src[i + 1]!;
      i += 2;
      continue;
    }
    if (ch === "(") {
      depth += 1;
      raw += ch;
    } else if (ch === ")") {
      depth -= 1;
      if (depth > 0) raw += ch;
    } else {
      raw += ch;
    }
    i += 1;
  }
  return { value: decodePdfLiteralString(raw), next: i };
}

function extractPdfTextFromContent(content: string): string {
  const stack: PdfToken[] = [];
  let out = "";
  let lastTy: number | null = null;
  let i = 0;
  const len = content.length;

  const appendText = (txt: string) => {
    if (!txt) return;
    out += txt;
  };

  const appendBreak = () => {
    if (out.length > 0 && !out.endsWith("\n")) out += "\n";
  };

  while (i < len) {
    const ch = content[i]!;

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    if (ch === "%") {
      while (i < len && content[i] !== "\n" && content[i] !== "\r") i += 1;
      continue;
    }

    if (ch === "(") {
      const lit = readPdfLiteral(content, i);
      stack.push({ kind: "str", value: lit.value });
      i = lit.next;
      continue;
    }

    if (ch === "<") {
      if (content[i + 1] === "<") {
        // Dictionary << ... >>
        let depth = 1;
        i += 2;
        while (i < len && depth > 0) {
          if (content[i] === "<" && content[i + 1] === "<") {
            depth += 1;
            i += 2;
          } else if (content[i] === ">" && content[i + 1] === ">") {
            depth -= 1;
            i += 2;
          } else {
            i += 1;
          }
        }
        continue;
      }
      const close = content.indexOf(">", i + 1);
      if (close === -1) break;
      stack.push({ kind: "str", value: decodePdfHexString(content.slice(i + 1, close)) });
      i = close + 1;
      continue;
    }

    if (ch === "[") {
      const items: ({ kind: "str"; value: string } | { kind: "num"; value: number })[] = [];
      i += 1;
      while (i < len && content[i] !== "]") {
        const cur = content[i]!;
        if (/\s/.test(cur)) {
          i += 1;
        } else if (cur === "(") {
          const lit = readPdfLiteral(content, i);
          items.push({ kind: "str", value: lit.value });
          i = lit.next;
        } else if (cur === "<" && content[i + 1] !== "<") {
          const close = content.indexOf(">", i + 1);
          if (close === -1) break;
          items.push({ kind: "str", value: decodePdfHexString(content.slice(i + 1, close)) });
          i = close + 1;
        } else if (/[-+.\d]/.test(cur)) {
          let j = i + 1;
          while (j < len && /[-+.\d]/.test(content[j]!)) j += 1;
          const n = Number(content.slice(i, j));
          if (Number.isFinite(n)) items.push({ kind: "num", value: n });
          i = j;
        } else {
          i += 1;
        }
      }
      if (content[i] === "]") i += 1;
      stack.push({ kind: "arr", items });
      continue;
    }

    if (/[-+.\d]/.test(ch)) {
      let j = i + 1;
      while (j < len && /[-+.\d]/.test(content[j]!)) j += 1;
      const slice = content.slice(i, j);
      const n = Number(slice);
      if (Number.isFinite(n)) {
        stack.push({ kind: "num", value: n });
        i = j;
        continue;
      }
    }

    if (ch === "'" || ch === '"') {
      const lastStr = [...stack].reverse().find((t) => t.kind === "str");
      if (lastStr && lastStr.kind === "str") {
        appendBreak();
        appendText(lastStr.value);
      }
      stack.length = 0;
      i += 1;
      continue;
    }

    // Operator/name token
    let j = i;
    while (j < len && !/[\s()<>\[\]{}/%]/.test(content[j]!)) j += 1;
    if (j === i) {
      i += 1;
      continue;
    }
    const op = content.slice(i, j);
    i = j;

    if (op === "Tj") {
      const last = stack[stack.length - 1];
      if (last?.kind === "str") {
        appendText(last.value);
      }
    } else if (op === "TJ") {
      const last = stack[stack.length - 1];
      if (last?.kind === "arr") {
        for (const item of last.items) {
          if (item.kind === "str") {
            appendText(item.value);
          } else if (item.value <= -120 && out.length > 0 && !/[\s\n]$/.test(out)) {
            out += " ";
          }
        }
      }
    } else if (op === "T*") {
      appendBreak();
    } else if (op === "Td" || op === "TD") {
      const dy = stack[stack.length - 1];
      if (dy?.kind === "num" && dy.value !== 0) {
        appendBreak();
      } else if (out.length > 0 && !/[\s\n]$/.test(out)) {
        out += " ";
      }
    } else if (op === "Tm") {
      const ty = stack[stack.length - 1];
      if (ty?.kind === "num") {
        if (lastTy !== null && Math.abs(ty.value - lastTy) > 1) {
          appendBreak();
        }
        lastTy = ty.value;
      }
    } else if (op === "ET") {
      appendBreak();
      lastTy = null;
    }
    stack.length = 0;
  }

  return out;
}

async function extractPdfFromBytes(bytes: Uint8Array): Promise<{ text: string; encrypted: boolean }> {
  const raw = bytesToLatin1(bytes);
  const encrypted = /\/Encrypt\b/.test(raw);
  const streamChunks: string[] = [];

  const streamRe = /(?:^|[\s>\]])stream(\r\n|\n)/g;
  let match: RegExpExecArray | null;
  while ((match = streamRe.exec(raw)) !== null) {
    const startIdx = match.index + match[0].length;
    const endIdx = raw.indexOf("endstream", startIdx);
    if (endIdx === -1) break;

    let trimEnd = endIdx;
    if (trimEnd > startIdx && raw[trimEnd - 1] === "\n") trimEnd -= 1;
    if (trimEnd > startIdx && raw[trimEnd - 1] === "\r") trimEnd -= 1;

    const dictWindow = raw.slice(Math.max(0, match.index - 512), match.index + 16);
    const slice = bytes.subarray(startIdx, trimEnd);
    const looksFlate =
      /\/FlateDecode\b|\/Fl\b/.test(dictWindow) ||
      (slice.length >= 2 && slice[0] === 0x78 && ((slice[0] * 256 + slice[1]!) % 31 === 0));

    let decodedContent: string | null = null;
    if (looksFlate && slice.length > 0) {
      try {
        const decompressed = await decompressBytes(slice, "deflate");
        decodedContent = bytesToLatin1(decompressed);
      } catch {
        try {
          const decompressedRaw = await decompressBytes(slice, "deflate-raw");
          decodedContent = bytesToLatin1(decompressedRaw);
        } catch {
          decodedContent = null;
        }
      }
    } else if (!/\/Image\b|\/DCTDecode\b|\/JPXDecode\b/.test(dictWindow)) {
      decodedContent = raw.slice(startIdx, trimEnd);
    }

    if (decodedContent && /T[jJ*dDm]|['"]/.test(decodedContent)) {
      const extracted = extractPdfTextFromContent(decodedContent);
      if (extracted.trim().length > 0) {
        streamChunks.push(extracted);
      }
    }

    streamRe.lastIndex = endIdx + 9;
  }

  if (streamChunks.length === 0 && /T[jJ]\b/.test(raw)) {
    const fallback = extractPdfTextFromContent(raw);
    if (fallback.trim().length > 0) streamChunks.push(fallback);
  }

  const combined = streamChunks
    .join("\n")
    .replace(/[^\x09\x0A\x20-\x7E\u00A0-\uFFFF]/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { text: combined, encrypted };
}

export async function extractContractFileText(
  file: File,
): Promise<{ text: string; note?: string; error?: string }> {
  if (file.size > MAX_CONTRACT_FILE_BYTES) {
    return {
      text: "",
      error: "File exceeds the 5 MB limit. Upload a smaller file or paste the contract text directly.",
    };
  }

  const lower = file.name.toLowerCase();

  if (lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".csv")) {
    const text = await file.text();
    if (!text.trim()) {
      return { text: "", error: `The uploaded file (${file.name}) is empty.` };
    }
    return { text, note: `Loaded plain text from ${file.name}.` };
  }

  if (lower.endsWith(".docx")) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const extracted = await extractDocxFromBytes(bytes);
      if (!extracted.trim()) {
        return {
          text: "",
          error: `No readable text was found in ${file.name}. Please copy and paste the contract text below.`,
        };
      }
      return {
        text: extracted,
        note: `Extracted text from ${file.name} (DOCX). Double-check formatting against the original.`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Could not read DOCX archive.";
      return {
        text: "",
        error: `Could not extract text from ${file.name} (${detail}). Please copy and paste the contract text below.`,
      };
    }
  }

  if (lower.endsWith(".pdf")) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const { text, encrypted } = await extractPdfFromBytes(bytes);
      const wordTokens = text.match(/[A-Za-z0-9]{2,}/g) ?? [];
      if (text.length < 20 || wordTokens.length < 3) {
        return {
          text: "",
          error: encrypted
            ? `${file.name} appears to be encrypted. Please copy and paste the contract text below.`
            : `Could not extract readable text from ${file.name} (it may be a scanned image PDF or use custom font encoding). Please copy and paste the contract text below.`,
        };
      }
      return {
        text,
        note: `Extracted text from ${file.name} (PDF). Verify quoted clauses against the original document.`,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : "Could not parse PDF streams.";
      return {
        text: "",
        error: `Could not extract text from ${file.name} (${detail}). Please copy and paste the contract text below.`,
      };
    }
  }

  return {
    text: "",
    error: "Unsupported file type. Upload a .txt, .md, .csv, .pdf, or .docx file, or paste text directly.",
  };
}

// ---------------------------------------------------------------------------
// 3k. Burnout Meter (private to user; no health or medical claims)
// ---------------------------------------------------------------------------

export interface WeeklyWorkloadSample {
  weekStart: string;
  hours: number;
  weekendOrLateCount: number;
  headacheCount: number;
}

export interface BurnoutSignal {
  metric: "hours" | "weekend_late" | "headaches";
  label: string;
  current: number;
  baseline: number;
  aboveBaseline: boolean;
  pctAbove: number;
}

export interface BurnoutAssessment {
  hasBaseline: boolean;
  baselineWeeksUsed: number;
  flagged: boolean;
  signals: BurnoutSignal[];
  suggestions: string[];
  disclaimer: string;
  visibilityNote: string;
}

function makeSignal(
  metric: BurnoutSignal["metric"],
  label: string,
  current: number,
  baseline: number,
): BurnoutSignal {
  const cur = round2(nonNeg(current));
  const base = round2(nonNeg(baseline));
  const aboveBaseline = cur > base;
  const pctAbove = base > 0 ? round2(((cur - base) / base) * 100) : cur > 0 ? 100 : 0;
  return { metric, label, current: cur, baseline: base, aboveBaseline, pctAbove };
}

export function assessBurnout(
  currentWeek: WeeklyWorkloadSample,
  priorWeeks: WeeklyWorkloadSample[],
): BurnoutAssessment {
  const recent8 = priorWeeks.slice(-8);
  const count = recent8.length;
  const hasBaseline = count > 0;

  const avg = (fn: (w: WeeklyWorkloadSample) => number) =>
    hasBaseline ? recent8.reduce((sum, w) => sum + nonNeg(fn(w)), 0) / count : 0;

  const signals: BurnoutSignal[] = [
    makeSignal(
      "hours",
      "Weekly hours",
      currentWeek.hours,
      avg((w) => w.hours),
    ),
    makeSignal(
      "weekend_late",
      "Weekend or late sessions",
      currentWeek.weekendOrLateCount,
      avg((w) => w.weekendOrLateCount),
    ),
    makeSignal(
      "headaches",
      "Headache logs",
      currentWeek.headacheCount,
      avg((w) => w.headacheCount),
    ),
  ];

  const flagged = hasBaseline && signals.every((s) => s.aboveBaseline);

  const suggestions: string[] = [];
  if (flagged) {
    suggestions.push(
      "Pause accepting new leads for 1–2 weeks until active hours return to baseline.",
      "Move flexible deadlines forward or propose a short buffer on waiting projects.",
      "Turn off non-urgent client check-ins after 19:00 and on weekends.",
      "Review which client drove the most headache logs and consider a price adjustment or boundary reset.",
    );
  } else if (hasBaseline) {
    const elevated = signals.filter((s) => s.aboveBaseline).map((s) => s.label.toLowerCase());
    if (elevated.length > 0) {
      suggestions.push(
        `Watch ${elevated.join(" and ")} — currently above your 8-week baseline, though not all three signals are elevated.`,
      );
    } else {
      suggestions.push("All three workload indicators are at or below your 8-week baseline.");
    }
  } else {
    suggestions.push(
      "Log at least one prior week of hours and notes to establish your personal baseline.",
    );
  }

  return {
    hasBaseline,
    baselineWeeksUsed: count,
    flagged,
    signals,
    suggestions,
    disclaimer: "Workload pattern indicator only — no health or medical claims.",
    visibilityNote:
      "Manual check-ins stay in your browser. Workspace headache logs (interactions) are currently shared across workspace members until per-user attribution and RLS are added. Never shown to clients.",
  };
}

export function buildWeeklyWorkloadFromData(
  data: WorkspaceData,
  now: Date,
): { current: WeeklyWorkloadSample; prior: WeeklyWorkloadSample[] } {
  const week0 = startOfWeek(now, { weekStartsOn: 1 });
  const buckets = new Map<string, WeeklyWorkloadSample>();
  for (let i = 8; i >= 0; i--) {
    const key = isoDate(addDays(week0, -i * 7));
    buckets.set(key, { weekStart: key, hours: 0, weekendOrLateCount: 0, headacheCount: 0 });
  }

  const myUserId = data.member.user_id;
  for (const te of data.time_entries) {
    if (te.user_id !== null && te.user_id !== myUserId) continue;
    const d = parseISO(te.started_at);
    const key = isoDate(startOfWeek(d, { weekStartsOn: 1 }));
    const b = buckets.get(key);
    if (!b) continue;
    b.hours = round2(b.hours + nonNeg(te.minutes) / 60);
    const dow = d.getDay();
    const hour = d.getHours();
    if (dow === 0 || dow === 6 || hour >= 19 || hour < 7) {
      b.weekendOrLateCount += 1;
    }
  }

  for (const i of data.interactions) {
    if (i.kind !== "headache") continue;
    const key = isoDate(startOfWeek(parseISO(i.occurred_at), { weekStartsOn: 1 }));
    const b = buckets.get(key);
    if (!b) continue;
    b.headacheCount += 1;
  }

  const ordered = Array.from(buckets.values()).sort((a, b) =>
    a.weekStart.localeCompare(b.weekStart),
  );
  const current = ordered[ordered.length - 1]!;
  const prior = ordered.slice(0, -1);
  return { current, prior };
}

// ---------------------------------------------------------------------------
// 3l. Case Study Builder (strip private figures; require client approval)
// ---------------------------------------------------------------------------

export type CaseStudyStatus =
  "draft" | "awaiting_approval" | "approved" | "published" | "unpublished";

export interface CaseStudyDraftInput {
  projectName: string;
  clientName: string;
  startDate?: string | null;
  completedAt?: string | null;
  deliverables: string[];
  challenge?: string;
  approach?: string;
  outcome?: string;
  internalNotes?: string | null;
  hourlyRate?: number | null;
  budget?: number | null;
  invoiceTotal?: number | null;
  marginPct?: number | null;
  headacheNotes?: string | null;
}

export interface CaseStudyDraft {
  title: string;
  clientDisplayName: string;
  timelineLabel: string;
  challenge: string;
  approach: string;
  deliverables: string[];
  outcome: string;
  strippedFields: string[];
  approvalStatus: CaseStudyStatus;
  approvalToken: string | null;
  approvedAt: string | null;
  publishedAt: string | null;
}

const CURRENCY_PATTERN =
  /(?:[$€£₹¥]\s?\d[\d,]*(?:\.\d{1,3})?|\b(?:USD|EUR|GBP|INR|CAD|AUD|SGD|JPY|KWD)\s?\d[\d,]*(?:\.\d{1,3})?|\b\d[\d,]*(?:\.\d{1,3})?\s?(?:USD|EUR|GBP|INR|CAD|AUD|SGD|JPY|KWD)\b)/gi;
const HOURLY_RATE_PATTERN =
  /(?:(?:\b(?:USD|EUR|GBP|INR|CAD|AUD|SGD|JPY|KWD)\s*|(?:US|CA|AU|NZ|HK|SG|C|A)?[$€£₹¥]\s*))?\b\d[\d,]*(?:\.\d{1,3})?\s*(?:\/\s*(?:hr|hour)|per\s+hour)\b/gi;
const MARGIN_PATTERN = /\b(?:margin\s*[:=]?\s*\d+(?:\.\d+)?%|\d+(?:\.\d+)?%\s*margin)\b/gi;
const INTERNAL_LINE_PATTERN = /^(?:internal|private|note|headache|margin|rate)\s*:.*$/gim;
const INTERNAL_CLAUSE_PATTERN = /\b(?:internal|private)(?:\s+notes?)?\s*:[^.\n]*\.?/gi;
const SENSITIVE_LINE_PATTERN = /^.*\b(?:margin|headache\s+logs?|discounted)\b.*$/gim;

export function stripPrivateText(text: string): { cleaned: string; redactedCount: number } {
  if (!text) return { cleaned: "", redactedCount: 0 };
  let redactedCount = 0;

  const replace = (src: string, regex: RegExp, replacement: string) =>
    src.replace(regex, () => {
      redactedCount += 1;
      return replacement;
    });

  let cleaned = replace(text, INTERNAL_CLAUSE_PATTERN, "");
  cleaned = replace(cleaned, INTERNAL_LINE_PATTERN, "");
  cleaned = replace(cleaned, SENSITIVE_LINE_PATTERN, "");
  cleaned = replace(cleaned, HOURLY_RATE_PATTERN, "[rate removed]");
  cleaned = replace(cleaned, CURRENCY_PATTERN, "[figure removed]");
  cleaned = replace(cleaned, MARGIN_PATTERN, "[margin removed]");
  cleaned = cleaned.replace(/(?:[$€£₹¥]\s*)+\[rate removed\]/g, "[rate removed]");
  cleaned = cleaned.replace(/(?:[$€£₹¥]\s*)+\[figure removed\]/g, "[figure removed]");
  cleaned = cleaned
    .split("\n")
    .map((line) => line.replace(/\s{2,}/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");

  return { cleaned, redactedCount };
}

export function buildCaseStudyDraft(input: CaseStudyDraftInput): CaseStudyDraft {
  const strippedFields: string[] = [];
  if (input.hourlyRate !== null && input.hourlyRate !== undefined)
    strippedFields.push("Hourly rate");
  if (input.budget !== null && input.budget !== undefined) strippedFields.push("Project budget");
  if (input.invoiceTotal !== null && input.invoiceTotal !== undefined)
    strippedFields.push("Invoice total");
  if (input.marginPct !== null && input.marginPct !== undefined) strippedFields.push("Margin");
  if (input.internalNotes && input.internalNotes.trim().length > 0)
    strippedFields.push("Internal notes");
  if (input.headacheNotes && input.headacheNotes.trim().length > 0)
    strippedFields.push("Headache logs");

  const challengeRes = stripPrivateText(input.challenge ?? "");
  const approachRes = stripPrivateText(input.approach ?? "");
  const outcomeRes = stripPrivateText(input.outcome ?? "");
  const deliverableRes = input.deliverables.map((d) => stripPrivateText(d));

  const inlineRedactions =
    challengeRes.redactedCount +
    approachRes.redactedCount +
    outcomeRes.redactedCount +
    deliverableRes.reduce((s, r) => s + r.redactedCount, 0);

  if (inlineRedactions > 0) {
    strippedFields.push(
      `${inlineRedactions} private inline ${inlineRedactions === 1 ? "figure/note" : "figures/notes"}`,
    );
  }

  let timelineLabel = "Completed project";
  if (input.startDate && input.completedAt) {
    const days = Math.max(
      1,
      differenceInCalendarDays(parseISO(input.completedAt), parseISO(input.startDate)),
    );
    timelineLabel = days >= 14 ? `${Math.round(days / 7)} weeks` : `${days} days`;
  }

  return {
    title: stripPrivateText(input.projectName).cleaned || "Project Case Study",
    clientDisplayName: input.clientName.trim() || "Client",
    timelineLabel,
    challenge:
      challengeRes.cleaned || "Defined the core project goal, constraints, and key deliverables.",
    approach:
      approachRes.cleaned ||
      "Collaborated through scoped milestones and structured feedback rounds.",
    deliverables: deliverableRes.map((r) => r.cleaned).filter((d) => d.length > 0),
    outcome: outcomeRes.cleaned || "Delivered on schedule with all agreed deliverables approved.",
    strippedFields,
    approvalStatus: "draft",
    approvalToken: null,
    approvedAt: null,
    publishedAt: null,
  };
}

export function canPublishCaseStudy(
  study: Pick<CaseStudyDraft, "approvalStatus" | "approvedAt">,
): boolean {
  return (
    (study.approvalStatus === "approved" || study.approvalStatus === "published") &&
    study.approvedAt !== null
  );
}

export function requestClientApproval(study: CaseStudyDraft, token: string): CaseStudyDraft {
  return {
    ...study,
    approvalStatus: "awaiting_approval",
    approvalToken: token,
    approvedAt: null,
    publishedAt: null,
  };
}

export function recordClientApproval(
  study: CaseStudyDraft,
  token: string,
  nowIso: string,
): { ok: true; study: CaseStudyDraft } | { ok: false; error: string } {
  if (!study.approvalToken || study.approvalToken !== token) {
    return { ok: false, error: "Approval token does not match." };
  }
  return {
    ok: true,
    study: { ...study, approvalStatus: "approved", approvedAt: nowIso },
  };
}

export function publishCaseStudy(
  study: CaseStudyDraft,
  nowIso: string,
): { ok: true; study: CaseStudyDraft } | { ok: false; error: string } {
  if (!canPublishCaseStudy(study)) {
    return { ok: false, error: "Client approval is required before publishing." };
  }
  return {
    ok: true,
    study: { ...study, approvalStatus: "published", publishedAt: nowIso },
  };
}

export function unpublishCaseStudy(study: CaseStudyDraft): CaseStudyDraft {
  return {
    ...study,
    approvalStatus: "unpublished",
    publishedAt: null,
  };
}
