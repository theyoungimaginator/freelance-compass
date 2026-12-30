import { addDays, differenceInCalendarDays, parseISO, startOfWeek } from "date-fns";
import { isoDate } from "./format";
import type { LocalExt } from "./local-ext";
import { computeInvoiceMinor, fromMinor, sumMinor, toMinor } from "./money";
import { clamp, computeScore, DEFAULT_WEIGHTS, headacheMultiplier, tierFor, type Factors, type Tier, type Weights } from "./score";
import type { Client, Invoice, Lead, Project, ScoreSettings, Task, WaitingPeriod, WorkspaceData } from "./types";

function groupBy<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = map.get(k);
    if (list) list.push(row);
    else map.set(k, [row]);
  }
  return map;
}
const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

export function weightsFrom(settings: ScoreSettings | undefined, ext?: LocalExt): Weights {
  const extra = ext?.scoreWeightsExtra;
  if (!settings && !extra) return DEFAULT_WEIGHTS;
  return {
    profit: settings?.w_profit ?? DEFAULT_WEIGHTS.profit,
    payment: settings?.w_payment ?? DEFAULT_WEIGHTS.payment,
    headache: extra?.w_headache ?? settings?.w_headache ?? settings?.w_calm ?? DEFAULT_WEIGHTS.headache,
    speed: extra?.w_speed ?? settings?.w_speed ?? DEFAULT_WEIGHTS.speed,
    scope: settings?.w_scope ?? DEFAULT_WEIGHTS.scope,
    loyalty: settings?.w_loyalty ?? DEFAULT_WEIGHTS.loyalty,
    referrals: extra?.w_referrals ?? settings?.w_referrals ?? DEFAULT_WEIGHTS.referrals,
  };
}

function isWorkday(d: Date): boolean {
  const dow = d.getDay();
  return dow !== 0 && dow !== 6;
}

/** Adds `days` Monday–Friday working days to `date`. */
export function addWorkdays(date: Date, days: number): Date {
  let result = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  let remaining = Math.max(0, Math.round(days));
  while (remaining > 0) {
    result = addDays(result, 1);
    if (isWorkday(result)) remaining -= 1;
  }
  return result;
}

export type WaitPeriodRange = Pick<WaitingPeriod, "started_at" | "ended_at">;

/**
 * "Waiting on client" pauses the deadline: counts Monday–Friday working days lost
 * across all waiting periods, with overlapping waits counted once.
 * Uses half-open [start, end) calendar days so Mon 4th -> Wed 6th is 2 working days.
 */
export function waitingDays(periods: WaitPeriodRange[], now: Date): number {
  const seen = new Set<string>();
  for (const p of periods) {
    const startRaw = parseISO(p.started_at);
    const endRaw = p.ended_at ? parseISO(p.ended_at) : now;
    const start = new Date(startRaw.getFullYear(), startRaw.getMonth(), startRaw.getDate());
    const end = new Date(endRaw.getFullYear(), endRaw.getMonth(), endRaw.getDate());
    for (let d = start; d < end; d = addDays(d, 1)) {
      if (isWorkday(d)) seen.add(isoDate(d));
    }
  }
  return seen.size;
}

export function effectiveDeadline(deadline: string | null, periods: WaitPeriodRange[], now: Date): string | null {
  if (!deadline) return null;
  return isoDate(addWorkdays(parseISO(deadline), waitingDays(periods, now)));
}

function collectCascadePeriods(
  itemId: string,
  getOwnPeriods: (id: string) => WaitPeriodRange[],
  getDependencyId: (id: string) => string | null | undefined,
): WaitPeriodRange[] {
  const allPeriods: WaitPeriodRange[] = [];
  const visited = new Set<string>();
  let cur: string | null | undefined = itemId;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    allPeriods.push(...getOwnPeriods(cur));
    cur = getDependencyId(cur);
  }
  return allPeriods;
}

/**
 * Computes waiting days over the union of an item's own waiting periods and
 * all upstream dependency periods (with cycle detection; overlapping waits counted once).
 */
export function cascadeWaitingDays(
  itemId: string,
  getOwnPeriods: (id: string) => WaitPeriodRange[],
  getDependencyId: (id: string) => string | null | undefined,
  now: Date,
): number {
  return waitingDays(collectCascadePeriods(itemId, getOwnPeriods, getDependencyId), now);
}

/**
 * Computes a task's effective due date by shifting its due_date by the union of
 * waiting periods across its own project (including project dependencies) and
 * any upstream dependency tasks' projects (with cycle detection).
 */
export function effectiveTaskDueDate(
  task: Pick<Task, "id" | "project_id" | "due_date" | "depends_on_task_id">,
  waitsByProject: Map<string, WaitPeriodRange[]> | Record<string, WaitPeriodRange[]>,
  allTasks: Pick<Task, "id" | "project_id" | "due_date" | "depends_on_task_id">[],
  projectMeta: Record<string, { completed_at?: string | null; depends_on_project_id?: string | null }>,
  now: Date,
  taskDeps?: Record<string, string | null>,
): string | null {
  if (!task.due_date) return null;
  const taskMap = new Map(allTasks.map((t) => [t.id, t]));
  const getProjectWaits = (projectId: string): WaitPeriodRange[] =>
    waitsByProject instanceof Map ? (waitsByProject.get(projectId) ?? []) : (waitsByProject[projectId] ?? []);
  const getProjectDep = (projectId: string): string | null | undefined => projectMeta[projectId]?.depends_on_project_id;

  const periods: WaitPeriodRange[] = [];
  const visitedTasks = new Set<string>();
  const visitedProjects = new Set<string>();

  let curTask: Pick<Task, "id" | "project_id" | "due_date" | "depends_on_task_id"> | undefined = task;
  while (curTask && !visitedTasks.has(curTask.id)) {
    visitedTasks.add(curTask.id);
    let curProj: string | null | undefined = curTask.project_id;
    while (curProj && !visitedProjects.has(curProj)) {
      visitedProjects.add(curProj);
      periods.push(...getProjectWaits(curProj));
      curProj = getProjectDep(curProj);
    }
    const nextTaskId: string | null = curTask.depends_on_task_id ?? taskDeps?.[curTask.id] ?? null;
    curTask = nextTaskId ? taskMap.get(nextTaskId) : undefined;
  }

  return effectiveDeadline(task.due_date, periods, now);
}

export interface InvoiceView {
  invoice: Invoice;
  client: Client | undefined;
  total: number;
  paid: number;
  due: number;
  totalCents: number;
  paidCents: number;
  dueCents: number;
  currency: string;
  partlyPaid: boolean;
  viewed: boolean;
  /** > 0 when the invoice is sent, unpaid and past its due date. */
  overdueDays: number;
  /** Days until due for sent, unpaid invoices that are not overdue. */
  dueInDays: number | null;
}
export interface ProjectView {
  project: Project;
  client: Client | undefined;
  hoursTracked: number;
  billableHours: number;
  nonBillableHours: number;
  expensesCents: number;
  remainingHours: number;
  rate: number;
  waitingDays: number;
  openWaiting: WaitingPeriod | undefined;
  deadline: string | null;
  running: WorkspaceData["time_entries"][number] | undefined;
}
export interface ClientBase {
  client: Client;
  factors: Factors;
  hours: number;
  revenue: number;
  paidRevenue: number;
  expenses: number;
  avgDaysLate: number | null;
  realRate: number | null;
  owed: number;
  overdue: number;
}
export interface ClientView extends ClientBase {
  score: number | null;
  used: number;
  confidence: number;
  allWeightsZero: boolean;
  multiplier: number | null;
  tier: Tier;
  rank: number;
  /** Score now minus the score about four weeks ago; null without history. */
  trend: number | null;
  history: number[];
}
export interface ForecastWeek {
  start: string;
  hours: number;
  value: number;
  pipelineHours: number;
  pipelineValue: number;
  capacityHours: number;
  leaveDays: number;
  threshold: number;
  low: boolean;
  items: { name: string; hours: number }[];
}
export interface Insights {
  invoices: InvoiceView[];
  projects: ProjectView[];
  clients: ClientBase[];
  weeks: ForecastWeek[];
  capacity: number;
}

function workdaysBetween(from: Date, to: Date): number {
  let n = 0;
  for (let d = from; d <= to; d = addDays(d, 1)) if (isWorkday(d)) n += 1;
  return n;
}

function leaveWorkdaysInRange(from: Date, to: Date, leavePeriods: WorkspaceData["leave_periods"]): number {
  if (from > to || leavePeriods.length === 0) return 0;
  const seen = new Set<string>();
  const fromIso = isoDate(from);
  const toIso = isoDate(to);
  for (const lp of leavePeriods) {
    const rawStart = typeof lp["starts_on"] === "string" ? lp["starts_on"].slice(0, 10) : "";
    const rawEnd = typeof lp["ends_on"] === "string" ? lp["ends_on"].slice(0, 10) : rawStart;
    if (!rawStart || !rawEnd) continue;
    const startStr = rawStart > fromIso ? rawStart : fromIso;
    const endStr = rawEnd < toIso ? rawEnd : toIso;
    if (startStr > endStr) continue;
    const start = parseISO(startStr);
    const end = parseISO(endStr);
    for (let d = start; d <= end; d = addDays(d, 1)) {
      if (isWorkday(d)) seen.add(isoDate(d));
    }
  }
  return seen.size;
}

export function computeInsights(data: WorkspaceData, now: Date, ext?: LocalExt): Insights {
  const today = parseISO(isoDate(now));
  const workspaceCurrency = data.workspace.currency || "USD";
  const target = data.workspace.target_hourly_rate;
  const clientById = new Map(data.clients.map((c) => [c.id, c]));
  const projectById = new Map(data.projects.map((p) => [p.id, p]));
  const itemsByInvoice = groupBy(data.invoice_items, (i) => i.invoice_id);
  const paymentsByInvoice = groupBy(data.payments, (p) => p.invoice_id);
  const projectsByClient = groupBy(data.projects, (p) => p.client_id);
  const tasksByProject = groupBy(data.tasks, (t) => t.project_id);
  const timeByProject = groupBy(data.time_entries, (t) => t.project_id);
  const waitsByProject = groupBy(data.waiting_periods, (w) => w.project_id);
  const crByProject = groupBy(data.change_requests, (c) => c.project_id);
  const deliverablesByProject = groupBy(data.deliverables, (d) => d.project_id);
  const interactionsByClient = groupBy(data.interactions, (i) => i.client_id);

  const expensesByProject = new Map<string, number>();
  for (const exp of ext?.projectExpenses ?? []) {
    expensesByProject.set(exp.project_id, (expensesByProject.get(exp.project_id) ?? 0) + exp.amount_cents);
  }

  const invoices: InvoiceView[] = data.invoices.map((invoice) => {
    const meta = ext?.invoiceMeta[invoice.id];
    const currency = meta?.currency || workspaceCurrency;
    const items = (itemsByInvoice.get(invoice.id) ?? []).map((i) => ({
      quantity: i.quantity,
      unitPriceCents: ext?.itemUnitPriceCents[i.id] ?? toMinor(i.unit_price, currency),
    }));
    const paidCents = sumMinor(
      (paymentsByInvoice.get(invoice.id) ?? []).map((p) => ext?.paymentCents[p.id]?.amount_cents ?? toMinor(p.amount, currency)),
    );
    const calc = computeInvoiceMinor({
      items,
      discountCents: meta?.discount_cents ?? 0,
      taxRatePct: invoice.tax_rate,
      lateFeeCents: meta?.late_fee_cents ?? 0,
      paidCents,
    });
    const open = invoice.status === "sent";
    const dueCents = open ? calc.dueCents : 0;
    const unpaidOpen = open && dueCents > 0;
    const days = differenceInCalendarDays(today, parseISO(invoice.due_date));
    return {
      invoice,
      client: clientById.get(invoice.client_id),
      total: fromMinor(calc.totalCents, currency),
      paid: fromMinor(calc.paidCents, currency),
      due: open ? fromMinor(dueCents, currency) : 0,
      totalCents: calc.totalCents,
      paidCents: calc.paidCents,
      dueCents,
      currency,
      partlyPaid: open && calc.paidCents > 0 && dueCents > 0,
      viewed: Boolean(meta?.viewed_at),
      overdueDays: unpaidOpen && days > 0 ? days : 0,
      dueInDays: unpaidOpen && days <= 0 ? -days : null,
    };
  });
  const invoicesByClient = groupBy(invoices, (v) => v.invoice.client_id);

  const getProjectDep = (projectId: string): string | null | undefined =>
    ext?.projectMeta[projectId]?.depends_on_project_id ?? projectById.get(projectId)?.depends_on_project_id;

  const projects: ProjectView[] = data.projects.map((project) => {
    const tasks = tasksByProject.get(project.id) ?? [];
    const entries = timeByProject.get(project.id) ?? [];
    const waits = waitsByProject.get(project.id) ?? [];
    const cascadedPeriods = collectCascadePeriods(project.id, (pid) => waitsByProject.get(pid) ?? [], getProjectDep);
    const waitDays = waitingDays(cascadedPeriods, now);
    const billableHours = sum(entries.filter((e) => e.billable).map((e) => e.minutes)) / 60;
    const nonBillableHours = sum(entries.filter((e) => !e.billable).map((e) => e.minutes)) / 60;
    const hoursTracked = billableHours + nonBillableHours;
    const expensesCents = expensesByProject.get(project.id) ?? 0;
    const estimate = sum(tasks.map((t) => t.estimate_hours));
    const rate =
      project.billing_type === "hourly"
        ? (project.hourly_rate ?? target)
        : estimate > 0 && project.budget
          ? project.budget / estimate
          : target;
    return {
      project,
      client: clientById.get(project.client_id),
      hoursTracked,
      billableHours,
      nonBillableHours,
      expensesCents,
      remainingHours: sum(tasks.filter((t) => !t.done).map((t) => t.estimate_hours)),
      rate,
      waitingDays: waitDays,
      openWaiting: waits.find((w) => !w.ended_at),
      deadline: effectiveDeadline(project.deadline, cascadedPeriods, now),
      running: entries.find((e) => !e.ended_at),
    };
  });
  const projectViewById = new Map(projects.map((p) => [p.project.id, p]));

  const billed = (v: InvoiceView) => v.invoice.status === "sent" || v.invoice.status === "paid";

  const clients: ClientBase[] = data.clients.map((client) => {
    const cProjects = projectsByClient.get(client.id) ?? [];
    const cInvoices = invoicesByClient.get(client.id) ?? [];
    const hours = sum(cProjects.map((p) => projectViewById.get(p.id)?.hoursTracked ?? 0));
    const revenue = sum(cInvoices.filter(billed).map((v) => v.total));
    const paidRevenue = sum(
      cInvoices.filter((v) => v.invoice.status !== "void").map((v) => fromMinor(v.paidCents, v.currency)),
    );
    const expenses = sum(
      cProjects.map((p) => fromMinor(projectViewById.get(p.id)?.expensesCents ?? 0, workspaceCurrency)),
    );
    // SPEC §4 Profit: paid amount minus expenses, divided by all hours (billable + non-billable).
    const realRate = hours >= 1 && paidRevenue > 0 ? Math.max(0, (paidRevenue - expenses) / hours) : null;

    // Payment speed: 100 - 5 * avg days late (open overdue invoices count days so far).
    const lateness: number[] = [];
    for (const v of cInvoices) {
      if (v.invoice.status === "paid" && v.invoice.paid_at) {
        lateness.push(Math.max(0, differenceInCalendarDays(parseISO(v.invoice.paid_at), parseISO(v.invoice.due_date))));
      } else if (v.invoice.status === "sent" && v.dueCents > 0 && v.overdueDays > 0) {
        lateness.push(v.overdueDays);
      }
    }
    const avgDaysLate = lateness.length === 0 ? null : sum(lateness) / lateness.length;

    // Headache: 100 - 25 * weighted average log (0–4); recent 90 days count double.
    const cInteractions = interactionsByClient.get(client.id) ?? [];
    const since = addDays(today, -90);
    const headacheLogs = cInteractions.filter((i) => i.kind === "headache");
    let headacheWeight = 0;
    let headacheSum = 0;
    for (const h of headacheLogs) {
      const w = parseISO(h.occurred_at) >= since ? 2 : 1;
      headacheWeight += w;
      headacheSum += w * clamp(h.severity ?? 1, 0, 4);
    }

    // Completion speed: 100 * planned days / actual days (excludes waiting days).
    const speedRatios: number[] = [];
    for (const p of cProjects) {
      const completedAt = ext?.projectMeta[p.id]?.completed_at ?? p.completed_at;
      if (!p.start_date || !p.deadline || !completedAt) continue;
      const start = parseISO(p.start_date);
      const planned = Math.max(1, differenceInCalendarDays(parseISO(p.deadline), start));
      const waited = projectViewById.get(p.id)?.waitingDays ?? waitingDays(waitsByProject.get(p.id) ?? [], now);
      const actual = Math.max(1, differenceInCalendarDays(parseISO(completedAt), start) - waited);
      speedRatios.push(clamp((100 * planned) / actual));
    }

    // Scope discipline: 100 * (1 - unpaid extra requests / deliverables).
    const unpaidExtras = sum(
      cProjects.map((p) => (crByProject.get(p.id) ?? []).filter((c) => c.status === "absorbed").length),
    );
    const deliverablesCount = sum(cProjects.map((p) => (deliverablesByProject.get(p.id) ?? []).length));

    // Loyalty: 20 * completed projects.
    const completedProjects = cProjects.filter((p) => p.status === "done").length;

    // Referrals: 34 * referrals (manual).
    const referralsCount = ext?.clientReferrals[client.id] ?? client.referrals ?? null;

    const factors: Factors = {
      profit: realRate === null || target <= 0 ? null : clamp(50 * (realRate / target)),
      payment: avgDaysLate === null ? null : clamp(100 - 5 * avgDaysLate),
      headache: headacheWeight === 0 ? null : clamp(100 - 25 * (headacheSum / headacheWeight)),
      speed: speedRatios.length === 0 ? null : clamp(sum(speedRatios) / speedRatios.length),
      scope: deliverablesCount === 0 ? null : clamp(100 * (1 - unpaidExtras / deliverablesCount)),
      loyalty: cProjects.length === 0 ? null : clamp(20 * completedProjects),
      referrals: referralsCount === null ? null : clamp(34 * referralsCount),
    };
    return {
      client,
      factors,
      hours,
      revenue,
      paidRevenue,
      expenses,
      avgDaysLate,
      realRate,
      owed: sum(cInvoices.map((v) => v.due)),
      overdue: sum(cInvoices.filter((v) => v.overdueDays > 0).map((v) => v.due)),
    };
  });

  // Forecast: remaining task hours spread over the working days left until each deadline,
  // subtracting leave_periods working days from capacity.
  const fs = data.forecast_settings[0];
  const capacity = fs?.weekly_capacity_hours ?? 32;
  const lowAt = fs?.low_week_threshold_hours ?? 16;
  const week0 = startOfWeek(today, { weekStartsOn: 1 });
  const weeks: ForecastWeek[] = Array.from({ length: 8 }, (_, i) => {
    const start = addDays(week0, i * 7);
    const end = addDays(start, 6);
    const from = start < today ? today : start;
    const items: { name: string; hours: number }[] = [];
    let value = 0;
    for (const pv of projects) {
      if (pv.project.status !== "active" || pv.remainingHours <= 0) continue;
      const deadline = pv.deadline ? parseISO(pv.deadline) : addDays(today, 27);
      const last = deadline < today ? today : deadline;
      const totalDays = Math.max(1, workdaysBetween(today, last));
      const to = end < last ? end : last;
      const days = from <= to ? workdaysBetween(from, to) : 0;
      // Overdue work, or work due on a weekend, lands in the current week.
      const h = (pv.remainingHours * (i === 0 ? Math.max(days, totalDays === 1 ? 1 : 0) : days)) / totalDays;
      if (h > 0.05) {
        items.push({ name: pv.project.name, hours: h });
        value += h * pv.rate;
      }
    }
    const pipelineHours = sum(data.leads.map((l) => leadHours(l, start, end, ext)));
    const pipelineValue = sum(data.leads.map((l) => leadValue(l, start, end, ext)));
    const booked = sum(items.map((x) => x.hours));
    const weekWorkdays = from <= end ? workdaysBetween(from, end) : 0;
    const leaveDays = leaveWorkdaysInRange(from, end, data.leave_periods);
    const effectiveWorkdays = Math.max(0, weekWorkdays - leaveDays);
    const capacityHours = Math.max(0, (capacity * effectiveWorkdays) / 5);
    const threshold = (lowAt * effectiveWorkdays) / 5;
    return {
      start: isoDate(start),
      hours: booked,
      value,
      pipelineHours,
      pipelineValue,
      capacityHours,
      leaveDays,
      threshold,
      low: effectiveWorkdays > 0 && booked < threshold,
      items,
    };
  });

  return { invoices, projects, clients, weeks, capacity };
}

function leadProbability(lead: Lead, ext?: LocalExt): number {
  return ext?.leadStageProbabilities[lead.stage] ?? lead.probability;
}

function leadHours(lead: Lead, start: Date, end: Date, ext?: LocalExt): number {
  if ((lead.stage !== "quoted" && lead.stage !== "quote_due" && lead.stage !== "new") || !lead.expected_start) return 0;
  const from = parseISO(lead.expected_start);
  const to = addDays(from, Math.max(1, lead.est_weeks ?? 1) * 7 - 1);
  if (to < start || from > end) return 0;
  return ((lead.weekly_hours ?? 0) * leadProbability(lead, ext)) / 100;
}

function leadValue(lead: Lead, start: Date, end: Date, ext?: LocalExt): number {
  if ((lead.stage !== "quoted" && lead.stage !== "quote_due" && lead.stage !== "new") || !lead.expected_start) return 0;
  const from = parseISO(lead.expected_start);
  const weeksCount = Math.max(1, lead.est_weeks ?? 1);
  const to = addDays(from, weeksCount * 7 - 1);
  if (to < start || from > end) return 0;
  return (((lead.est_value ?? 0) * leadProbability(lead, ext)) / 100) / weeksCount;
}

/** Applies weights to the factors and ranks clients. Cheap, so sliders can call it on every move. */
export function rankClients(base: ClientBase[], weights: Weights, data: WorkspaceData, now: Date): ClientView[] {
  const snaps = new Map<string, WorkspaceData["score_snapshots"]>();
  for (const s of data.score_snapshots) {
    const list = snaps.get(s.client_id);
    if (list) list.push(s);
    else snaps.set(s.client_id, [s]);
  }
  const views = base.map((b) => {
    const { score, used, confidence, allWeightsZero } = computeScore(b.factors, weights);
    const history = (snaps.get(b.client.id) ?? []).slice().sort((a, z) => a.taken_on.localeCompare(z.taken_on));
    let reference: number | null = null;
    let best = Infinity;
    for (const s of history) {
      const age = differenceInCalendarDays(now, parseISO(s.taken_on));
      if (age >= 14 && Math.abs(age - 28) < best) {
        best = Math.abs(age - 28);
        reference = s.score;
      }
    }
    return {
      ...b,
      score,
      used,
      confidence,
      allWeightsZero,
      multiplier: headacheMultiplier(score),
      tier: tierFor(score, confidence),
      rank: 0,
      trend: score !== null && reference !== null ? score - reference : null,
      history: score !== null ? [...history.map((s) => s.score), score] : [],
    };
  });
  views.sort((a, z) => (z.score ?? -1) - (a.score ?? -1) || a.client.name.localeCompare(z.client.name));
  views.forEach((v, i) => (v.rank = i + 1));
  return views;
}

export interface SalaryView {
  received: number;
  tax: number;
  expenses: number;
  available: number;
  salary: number;
  safeToSpend: number;
  surplus: number;
  shortfall: number;
  buffer: number;
  bufferTarget: number;
  runwayMonths: number;
  expected: number;
}
export function computeSalary(data: WorkspaceData, invoices: InvoiceView[], now: Date): SalaryView {
  const s = data.salary_settings[0];
  const month = isoDate(now).slice(0, 7);
  const nonVoidInvoiceIds = new Set(data.invoices.filter((i) => i.status !== "void").map((i) => i.id));
  const received = sum(
    data.payments.filter((p) => nonVoidInvoiceIds.has(p.invoice_id) && p.paid_at.startsWith(month)).map((p) => p.amount),
  );
  const expected = sum(invoices.filter((v) => v.due > 0 && v.invoice.due_date.startsWith(month)).map((v) => v.due));
  const taxPct = s?.tax_rate_pct ?? 25;
  const expenses = s?.monthly_expenses ?? 0;
  const salary = s?.monthly_salary ?? 0;
  const buffer = s?.buffer_balance ?? 0;
  const tax = (received * taxPct) / 100;
  const available = received - tax - expenses;
  const burn = salary + expenses;
  return {
    received,
    tax,
    expenses,
    available,
    salary,
    safeToSpend: Math.max(0, Math.min(available, salary)),
    surplus: Math.max(0, available - salary),
    shortfall: Math.max(0, salary - Math.max(0, available)),
    buffer,
    bufferTarget: burn * (s?.buffer_target_months ?? 3),
    runwayMonths: burn > 0 ? buffer / burn : 0,
    expected,
  };
}
