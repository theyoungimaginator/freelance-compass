import { addDays, differenceInCalendarDays, differenceInCalendarMonths, parseISO, startOfWeek } from "date-fns";
import { clamp, computeScore, DEFAULT_WEIGHTS, tierFor, type Factors, type Tier, type Weights } from "./score";
import { isoDate } from "./format";
import type { Client, Invoice, Lead, Project, ScoreSettings, WaitingPeriod, WorkspaceData } from "./types";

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

export function weightsFrom(settings: ScoreSettings | undefined): Weights {
  if (!settings) return DEFAULT_WEIGHTS;
  return {
    profit: settings.w_profit,
    payment: settings.w_payment,
    scope: settings.w_scope,
    calm: settings.w_calm,
    volume: settings.w_volume,
    loyalty: settings.w_loyalty,
  };
}

/** "Waiting on client" pauses the deadline: every waiting day moves it one day later. */
export function waitingDays(periods: Pick<WaitingPeriod, "started_at" | "ended_at">[], now: Date): number {
  return sum(
    periods.map((p) => Math.max(0, differenceInCalendarDays(p.ended_at ? parseISO(p.ended_at) : now, parseISO(p.started_at)))),
  );
}
export function effectiveDeadline(
  deadline: string | null,
  periods: Pick<WaitingPeriod, "started_at" | "ended_at">[],
  now: Date,
): string | null {
  if (!deadline) return null;
  return isoDate(addDays(parseISO(deadline), waitingDays(periods, now)));
}

export interface InvoiceView {
  invoice: Invoice;
  client: Client | undefined;
  total: number;
  paid: number;
  due: number;
  /** > 0 when the invoice is sent, unpaid and past its due date. */
  overdueDays: number;
  /** Days until due for sent, unpaid invoices that are not overdue. */
  dueInDays: number | null;
}
export interface ProjectView {
  project: Project;
  client: Client | undefined;
  hoursTracked: number;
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
  realRate: number | null;
  owed: number;
  overdue: number;
}
export interface ClientView extends ClientBase {
  score: number | null;
  used: number;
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
  for (let d = from; d <= to; d = addDays(d, 1)) if (d.getDay() !== 0 && d.getDay() !== 6) n += 1;
  return n;
}

export function computeInsights(data: WorkspaceData, now: Date): Insights {
  const today = parseISO(isoDate(now));
  const target = data.workspace.target_hourly_rate;
  const clientById = new Map(data.clients.map((c) => [c.id, c]));
  const itemsByInvoice = groupBy(data.invoice_items, (i) => i.invoice_id);
  const paymentsByInvoice = groupBy(data.payments, (p) => p.invoice_id);
  const projectsByClient = groupBy(data.projects, (p) => p.client_id);
  const tasksByProject = groupBy(data.tasks, (t) => t.project_id);
  const timeByProject = groupBy(data.time_entries, (t) => t.project_id);
  const waitsByProject = groupBy(data.waiting_periods, (w) => w.project_id);
  const crByProject = groupBy(data.change_requests, (c) => c.project_id);
  const interactionsByClient = groupBy(data.interactions, (i) => i.client_id);

  const invoices: InvoiceView[] = data.invoices.map((invoice) => {
    const subtotal = sum((itemsByInvoice.get(invoice.id) ?? []).map((i) => i.quantity * i.unit_price));
    const total = subtotal * (1 + invoice.tax_rate / 100);
    const paid = sum((paymentsByInvoice.get(invoice.id) ?? []).map((p) => p.amount));
    const open = invoice.status === "sent";
    const days = differenceInCalendarDays(today, parseISO(invoice.due_date));
    return {
      invoice,
      client: clientById.get(invoice.client_id),
      total,
      paid,
      due: open ? Math.max(0, total - paid) : 0,
      overdueDays: open && days > 0 ? days : 0,
      dueInDays: open && days <= 0 ? -days : null,
    };
  });
  const invoicesByClient = groupBy(invoices, (v) => v.invoice.client_id);

  const projects: ProjectView[] = data.projects.map((project) => {
    const tasks = tasksByProject.get(project.id) ?? [];
    const entries = timeByProject.get(project.id) ?? [];
    const waits = waitsByProject.get(project.id) ?? [];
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
      hoursTracked: sum(entries.map((e) => e.minutes)) / 60,
      remainingHours: sum(tasks.filter((t) => !t.done).map((t) => t.estimate_hours)),
      rate,
      waitingDays: waitingDays(waits, now),
      openWaiting: waits.find((w) => !w.ended_at),
      deadline: effectiveDeadline(project.deadline, waits, now),
      running: entries.find((e) => !e.ended_at),
    };
  });
  const projectViewById = new Map(projects.map((p) => [p.project.id, p]));

  const yearAgo = addDays(today, -365);
  const billed = (v: InvoiceView) => v.invoice.status === "sent" || v.invoice.status === "paid";
  const revenue12 = new Map<string, number>();
  for (const c of data.clients) {
    const list = (invoicesByClient.get(c.id) ?? []).filter(
      (v) => billed(v) && parseISO(v.invoice.issue_date) >= yearAgo,
    );
    revenue12.set(c.id, sum(list.map((v) => v.total)));
  }
  const topRevenue = Math.max(0, ...revenue12.values());

  const clients: ClientBase[] = data.clients.map((client) => {
    const cProjects = projectsByClient.get(client.id) ?? [];
    const cInvoices = invoicesByClient.get(client.id) ?? [];
    const hours = sum(cProjects.map((p) => projectViewById.get(p.id)?.hoursTracked ?? 0));
    const revenue = sum(cInvoices.filter(billed).map((v) => v.total));
    const realRate = hours >= 1 && revenue > 0 ? revenue / hours : null;

    // Payment speed: 0 days late = 100, 30 days late or more = 0.
    const lateness: number[] = [];
    for (const v of cInvoices) {
      if (v.invoice.status === "paid" && v.invoice.paid_at) {
        lateness.push(Math.max(0, differenceInCalendarDays(parseISO(v.invoice.paid_at), parseISO(v.invoice.due_date))));
      } else if (v.overdueDays > 0) lateness.push(v.overdueDays);
    }
    const over = sum(cProjects.map((p) => Math.max(0, p.used_revisions - p.included_revisions)));
    const absorbed = sum(
      cProjects.map((p) => (crByProject.get(p.id) ?? []).filter((c) => c.status === "absorbed").length),
    );
    const cInteractions = interactionsByClient.get(client.id) ?? [];
    const since = addDays(today, -90);
    const pain = sum(
      cInteractions
        .filter((i) => i.kind === "headache" && parseISO(i.occurred_at) >= since)
        .map((i) => i.severity ?? 1),
    );
    const rev12 = revenue12.get(client.id) ?? 0;
    const months = client.first_worked_on ? differenceInCalendarMonths(today, parseISO(client.first_worked_on)) : 0;

    const factors: Factors = {
      profit: realRate === null || target <= 0 ? null : clamp((realRate / target) * 80),
      payment: lateness.length === 0 ? null : clamp(100 - (sum(lateness) / lateness.length) * (100 / 30)),
      scope: cProjects.length === 0 ? null : clamp(100 - 20 * over - 10 * absorbed),
      calm: cInteractions.length === 0 ? null : clamp(100 - 12 * pain),
      volume: rev12 <= 0 || topRevenue <= 0 ? null : clamp((rev12 / topRevenue) * 100),
      loyalty: cProjects.length === 0 ? null : clamp(cProjects.length * 20 + months * 4),
    };
    return {
      client,
      factors,
      hours,
      revenue,
      realRate,
      owed: sum(cInvoices.map((v) => v.due)),
      overdue: sum(cInvoices.filter((v) => v.overdueDays > 0).map((v) => v.due)),
    };
  });

  // Forecast: remaining task hours spread over the working days left until each deadline.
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
    const pipelineHours = sum(data.leads.map((l) => leadHours(l, start, end)));
    const booked = sum(items.map((x) => x.hours));
    const threshold = i === 0 ? (lowAt * workdaysBetween(from, end)) / 5 : lowAt;
    return { start: isoDate(start), hours: booked, value, pipelineHours, threshold, low: booked < threshold, items };
  });

  return { invoices, projects, clients, weeks, capacity };
}

function leadHours(lead: Lead, start: Date, end: Date): number {
  if ((lead.stage !== "quoted" && lead.stage !== "quote_due") || !lead.expected_start) return 0;
  const from = parseISO(lead.expected_start);
  const to = addDays(from, (lead.est_weeks ?? 1) * 7 - 1);
  if (to < start || from > end) return 0;
  return ((lead.weekly_hours ?? 0) * lead.probability) / 100;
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
    const { score, used } = computeScore(b.factors, weights);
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
      tier: tierFor(score),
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
  const received = sum(data.payments.filter((p) => p.paid_at.startsWith(month)).map((p) => p.amount));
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
