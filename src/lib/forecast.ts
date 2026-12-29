/**
 * Dry-Spell Radar (docs/SPEC.md section 3b).
 * 8-week forecast of booked work + weighted leads, leave-period capacity subtraction,
 * low-week flagging (default <50% of capacity), and up to 5 warm outreach suggestions.
 * Pure, deterministic module — never auto-sends messages.
 */
import { addDays, differenceInCalendarDays, parseISO, startOfWeek } from "date-fns";
import { isoDate } from "./format";
import { addMinor, formatMinor, toMinor } from "./money";
import type { ClientView, ProjectView } from "./metrics";
import type { Lead, LooseRow, WorkspaceData } from "./types";

export type OpenLeadStage = "new" | "quote_due" | "quoted";
export type StageProbabilities = Record<OpenLeadStage, number>;

export const DEFAULT_STAGE_PROBABILITIES: StageProbabilities = {
  new: 20,
  quote_due: 45,
  quoted: 70,
};

export interface LeaveRange {
  id: string;
  label: string;
  startsOn: string;
  endsOn: string;
}

export interface ForecastWeekDetail {
  index: number;
  start: string;
  end: string;
  label: string;
  baseCapacity: number;
  leaveHours: number;
  leaveLabels: string[];
  capacity: number;
  bookedHours: number;
  bookedValueMinor: number;
  pipelineHours: number;
  pipelineValueMinor: number;
  totalHours: number;
  totalValueMinor: number;
  threshold: number;
  /** True when booked hours fall below threshold and capacity > 0. */
  low: boolean;
  /** True when booked + weighted pipeline hours are still below threshold. */
  lowWithPipeline: boolean;
  /** SPEC 3b warning focuses on weeks 3–8 ahead (indices 2–7). */
  inRadarWindow: boolean;
  items: { name: string; hours: number; valueMinor: number }[];
  leadItems: { leadId: string; name: string; company: string | null; hours: number; probability: number }[];
}

export interface OutreachSuggestion {
  id: string;
  kind: "client" | "lead";
  targetId: string;
  name: string;
  contactName: string | null;
  email: string | null;
  score: number | null;
  daysQuiet: number | null;
  reason: string;
  draftSubject: string;
  draftBody: string;
}

export interface ForecastResult {
  weeks: ForecastWeekDetail[];
  baseCapacity: number;
  minCapacityPct: number;
  lowThreshold: number;
  stageProbabilities: StageProbabilities;
  totalBookedHours: number;
  totalBookedValueMinor: number;
  totalPipelineHours: number;
  totalPipelineValueMinor: number;
  lowWeeks: ForecastWeekDetail[];
  radarLowWeeks: ForecastWeekDetail[];
  drySpellWarning: boolean;
  leavePeriods: LeaveRange[];
  hasHistory: boolean;
  currency: string;
}

function isWorkday(d: Date): boolean {
  const dow = d.getDay();
  return dow !== 0 && dow !== 6;
}

function workdaysBetween(from: Date, to: Date): number {
  if (from > to) return 0;
  let n = 0;
  for (let d = new Date(from.getFullYear(), from.getMonth(), from.getDate()); d <= to; d = addDays(d, 1)) {
    if (isWorkday(d)) n += 1;
  }
  return n;
}

function parseLocalDate(iso: string): Date | null {
  if (!iso || typeof iso !== "string") return null;
  const parsed = parseISO(iso.slice(0, 10));
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/** Extracts normalized leave ranges directly from `data.leave_periods` (Vacation Mode compatible). */
export function extractLeavePeriods(rows: LooseRow[]): LeaveRange[] {
  const out: LeaveRange[] = [];
  for (const row of rows) {
    const rawStart = row["starts_on"];
    const rawEnd = row["ends_on"];
    const rawLabel = row["label"];
    const startsOn = typeof rawStart === "string" ? rawStart.slice(0, 10) : null;
    const endsOn = typeof rawEnd === "string" ? rawEnd.slice(0, 10) : startsOn;
    if (!startsOn || !endsOn) continue;
    if (!parseLocalDate(startsOn) || !parseLocalDate(endsOn)) continue;
    if (endsOn < startsOn) continue;
    out.push({
      id: row.id,
      label: typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : "Leave",
      startsOn,
      endsOn,
    });
  }
  return out.sort((a, b) => a.startsOn.localeCompare(b.startsOn));
}

function overlappingLeaveWorkdays(start: Date, end: Date, leavePeriods: LeaveRange[]): { days: number; labels: string[] } {
  const seen = new Set<string>();
  const labels = new Set<string>();
  for (const lv of leavePeriods) {
    const ls = parseLocalDate(lv.startsOn);
    const le = parseLocalDate(lv.endsOn);
    if (!ls || !le || le < start || ls > end) continue;
    const from = ls > start ? ls : start;
    const to = le < end ? le : end;
    let overlapped = false;
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (isWorkday(d)) {
        seen.add(isoDate(d));
        overlapped = true;
      }
    }
    if (overlapped) labels.add(lv.label);
  }
  return { days: seen.size, labels: Array.from(labels) };
}

function isOpenLead(stage: Lead["stage"]): stage is OpenLeadStage {
  return stage === "new" || stage === "quote_due" || stage === "quoted";
}

function stageProbabilityFor(lead: Lead, stageProbabilities: StageProbabilities, useStageMap: boolean): number {
  if (!isOpenLead(lead.stage)) return 0;
  if (useStageMap) return Math.max(0, Math.min(100, stageProbabilities[lead.stage]));
  return Math.max(0, Math.min(100, lead.probability));
}

/**
 * Computes the 8-week Dry-Spell Radar forecast.
 */
export function computeForecast(
  data: WorkspaceData,
  projects: ProjectView[],
  now: Date,
  options?: {
    stageProbabilities?: StageProbabilities;
    useStageProbabilities?: boolean;
    weeklyCapacityHours?: number;
    lowWeekThresholdHours?: number;
  },
): ForecastResult {
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const fs = data.forecast_settings[0];
  const baseCapacity = Math.max(0, options?.weeklyCapacityHours ?? fs?.weekly_capacity_hours ?? 32);
  const lowThreshold = Math.max(0, options?.lowWeekThresholdHours ?? fs?.low_week_threshold_hours ?? baseCapacity * 0.5);
  const minCapacityPct = baseCapacity > 0 ? Math.min(100, Math.round((lowThreshold / baseCapacity) * 100)) : 50;
  const stageProbabilities = options?.stageProbabilities ?? DEFAULT_STAGE_PROBABILITIES;
  const useStageMap = options?.useStageProbabilities ?? Boolean(options?.stageProbabilities);
  const leavePeriods = extractLeavePeriods(data.leave_periods);

  const activeProjects = projects.filter((pv) => pv.project.status === "active" && pv.remainingHours > 0);
  const hasHistory =
    activeProjects.length > 0 ||
    data.payments.length > 0 ||
    data.projects.some((p) => p.status === "done") ||
    data.invoices.some((i) => i.status === "paid" || i.status === "sent");

  const week0 = startOfWeek(today, { weekStartsOn: 1 });
  const weeks: ForecastWeekDetail[] = Array.from({ length: 8 }, (_, index) => {
    const start = addDays(week0, index * 7);
    const end = addDays(start, 6);
    const from = start < today ? today : start;

    // Leave subtraction applies against the working days inside this week.
    const fullWeekLeave = overlappingLeaveWorkdays(start, end, leavePeriods);
    const remainingWorkdays = workdaysBetween(from, end);
    const activeLeave = overlappingLeaveWorkdays(from, end, leavePeriods);

    const proratedBase = index === 0 ? (baseCapacity * remainingWorkdays) / 5 : baseCapacity;
    const leaveHours = Math.round(((baseCapacity * activeLeave.days) / 5) * 10) / 10;
    const capacity = Math.max(0, Math.round((proratedBase - leaveHours) * 10) / 10);

    // Booked project work spread across working days until each effective deadline.
    const items: { name: string; hours: number; valueMinor: number }[] = [];
    let bookedValueMinor = 0;
    let bookedHours = 0;
    for (const pv of activeProjects) {
      const deadline = pv.deadline ? parseLocalDate(pv.deadline) : addDays(today, 27);
      const last = !deadline || deadline < today ? today : deadline;
      const totalDays = Math.max(1, workdaysBetween(today, last));
      const to = end < last ? end : last;
      const days = from <= to ? workdaysBetween(from, to) : 0;
      const h = (pv.remainingHours * (index === 0 ? Math.max(days, totalDays === 1 ? 1 : 0) : days)) / totalDays;
      if (h > 0.05) {
        const valueMinor = toMinor(h * pv.rate, currency);
        items.push({ name: pv.project.name, hours: Math.round(h * 10) / 10, valueMinor });
        bookedHours += h;
        bookedValueMinor = addMinor(bookedValueMinor, valueMinor);
      }
    }

    // Weighted leads overlapping this week.
    const leadItems: { leadId: string; name: string; company: string | null; hours: number; probability: number }[] = [];
    let pipelineHours = 0;
    let pipelineValueMinor = 0;
    for (const lead of data.leads) {
      if (!isOpenLead(lead.stage) || !lead.expected_start) continue;
      const lStart = parseLocalDate(lead.expected_start);
      if (!lStart) continue;
      const estWeeks = Math.max(1, lead.est_weeks ?? 1);
      const lEnd = addDays(lStart, estWeeks * 7 - 1);
      if (lEnd < start || lStart > end) continue;
      const prob = stageProbabilityFor(lead, stageProbabilities, useStageMap);
      if (prob <= 0) continue;
      const rawHours = lead.weekly_hours ?? 0;
      const weightedHours = (rawHours * prob) / 100;
      if (weightedHours > 0) {
        pipelineHours += weightedHours;
        leadItems.push({
          leadId: lead.id,
          name: lead.name,
          company: lead.company,
          hours: Math.round(weightedHours * 10) / 10,
          probability: prob,
        });
      }
      if (lead.est_value && lead.est_value > 0) {
        const weeklyLeadValue = lead.est_value / estWeeks;
        pipelineValueMinor = addMinor(pipelineValueMinor, toMinor((weeklyLeadValue * prob) / 100, currency));
      }
    }

    const roundedBooked = Math.round(bookedHours * 10) / 10;
    const roundedPipeline = Math.round(pipelineHours * 10) / 10;
    const threshold = Math.round(((capacity * minCapacityPct) / 100) * 10) / 10;
    const low = capacity > 0 && roundedBooked < threshold;
    const lowWithPipeline = capacity > 0 && roundedBooked + roundedPipeline < threshold;
    const label = index === 0 ? "This week" : index === 1 ? "Next week" : `Week ${index + 1}`;

    return {
      index,
      start: isoDate(start),
      end: isoDate(end),
      label,
      baseCapacity: Math.round(proratedBase * 10) / 10,
      leaveHours,
      leaveLabels: fullWeekLeave.labels,
      capacity,
      bookedHours: roundedBooked,
      bookedValueMinor,
      pipelineHours: roundedPipeline,
      pipelineValueMinor,
      totalHours: Math.round((roundedBooked + roundedPipeline) * 10) / 10,
      totalValueMinor: addMinor(bookedValueMinor, pipelineValueMinor),
      threshold,
      low,
      lowWithPipeline,
      inRadarWindow: index >= 2,
      items,
      leadItems,
    };
  });

  const totalBookedHours = Math.round(weeks.reduce((a, w) => a + w.bookedHours, 0) * 10) / 10;
  const totalBookedValueMinor = addMinor(...weeks.map((w) => w.bookedValueMinor));
  const totalPipelineHours = Math.round(weeks.reduce((a, w) => a + w.pipelineHours, 0) * 10) / 10;
  const totalPipelineValueMinor = addMinor(...weeks.map((w) => w.pipelineValueMinor));
  const lowWeeks = weeks.filter((w) => w.low);
  const radarLowWeeks = weeks.filter((w) => w.inRadarWindow && w.low);

  return {
    weeks,
    baseCapacity,
    minCapacityPct,
    lowThreshold,
    stageProbabilities,
    totalBookedHours,
    totalBookedValueMinor,
    totalPipelineHours,
    totalPipelineValueMinor,
    lowWeeks,
    radarLowWeeks,
    drySpellWarning: radarLowWeeks.length > 0,
    leavePeriods,
    hasHistory,
    currency,
  };
}

function lastActivityDate(clientId: string, data: WorkspaceData): Date | null {
  let latest: Date | null = null;
  const consider = (raw: string | null | undefined) => {
    const d = raw ? parseLocalDate(raw) : null;
    if (d && (!latest || d > latest)) latest = d;
  };
  for (const i of data.interactions) if (i.client_id === clientId) consider(i.occurred_at);
  for (const inv of data.invoices) {
    if (inv.client_id !== clientId) continue;
    consider(inv.issue_date);
    consider(inv.paid_at);
  }
  const projectIds = new Set(data.projects.filter((p) => p.client_id === clientId).map((p) => p.id));
  for (const p of data.projects) {
    if (p.client_id !== clientId) continue;
    consider(p.completed_at ?? null);
    consider(p.start_date);
  }
  for (const te of data.time_entries) {
    if (projectIds.has(te.project_id)) consider(te.started_at);
  }
  const client = data.clients.find((c) => c.id === clientId);
  if (!latest && client?.first_worked_on) consider(client.first_worked_on);
  return latest;
}

/**
 * Selects up to 5 warm outreach suggestions per SPEC section 3b:
 * 1. Past/quiet clients scoring 75+ and quiet for 60+ days.
 * 2. Remaining slots filled with open leads.
 * Drafts are editable and never auto-sent.
 */
export function buildOutreachSuggestions(
  data: WorkspaceData,
  rankedClients: ClientView[],
  now: Date,
  limit = 5,
): OutreachSuggestion[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const sender = data.member.display_name || data.workspace.name;
  const currency = (data.workspace.currency || "USD").toUpperCase();

  const quietClients = rankedClients
    .filter((cv) => cv.score !== null && cv.score >= 75 && cv.confidence >= 0.5)
    .map((cv) => {
      const last = lastActivityDate(cv.client.id, data);
      const daysQuiet = last ? Math.max(0, differenceInCalendarDays(today, last)) : null;
      return { cv, daysQuiet };
    })
    .filter((x): x is { cv: ClientView; daysQuiet: number } => x.daysQuiet !== null && x.daysQuiet >= 60)
    .sort((a, b) => (b.cv.score ?? 0) - (a.cv.score ?? 0) || b.daysQuiet - a.daysQuiet);

  const suggestions: OutreachSuggestion[] = [];

  for (const { cv, daysQuiet } of quietClients) {
    if (suggestions.length >= limit) break;
    const first = cv.client.contact_name?.split(" ")[0] || cv.client.name;
    const scoreText = Math.round(cv.score ?? 0);
    suggestions.push({
      id: `client:${cv.client.id}`,
      kind: "client",
      targetId: cv.client.id,
      name: cv.client.name,
      contactName: cv.client.contact_name,
      email: cv.client.email,
      score: scoreText,
      daysQuiet,
      reason: `Scored ${scoreText} (Keep and grow) · quiet for ${daysQuiet} days`,
      draftSubject: `Quick check-in from ${data.workspace.name}`,
      draftBody: `Hi ${first},\n\nHope things are going well at ${cv.client.name}. It has been a couple of months since our last project together, and I have some availability opening up over the next few weeks.\n\nIf you have anything coming up that could use a hand, I would be happy to share a quick plan.\n\nBest,\n${sender}`,
    });
  }

  const openLeads = data.leads
    .filter((l): l is Lead & { stage: OpenLeadStage } => isOpenLead(l.stage))
    .slice()
    .sort((a, b) => (b.probability * (b.est_value ?? 1)) - (a.probability * (a.est_value ?? 1)));

  for (const lead of openLeads) {
    if (suggestions.length >= limit) break;
    const company = lead.company || lead.name;
    const valueNote = lead.est_value ? ` · est. ${formatMinor(toMinor(lead.est_value, currency), currency, { decimals: false })}` : "";
    const stageLabel = lead.stage === "quote_due" ? "Quote due" : lead.stage === "quoted" ? "Quoted" : "New lead";
    const body =
      lead.stage === "quoted"
        ? `Hi ${company},\n\nJust following up on the proposal for "${lead.name}". My schedule is filling up over the next few weeks, so let me know if you have any questions or would like to lock in a start date.\n\nBest,\n${sender}`
        : lead.stage === "quote_due"
          ? `Hi ${company},\n\nThanks again for sharing details on "${lead.name}". I am putting together the scope and timeline now — does a brief call this week help confirm the priorities before I send the quote?\n\nBest,\n${sender}`
          : `Hi ${company},\n\nGood connecting about "${lead.name}". I have capacity opening up in the coming weeks and would love to hear your target timeline so we can see if there is a fit.\n\nBest,\n${sender}`;

    suggestions.push({
      id: `lead:${lead.id}`,
      kind: "lead",
      targetId: lead.id,
      name: lead.company ? `${lead.company} — ${lead.name}` : lead.name,
      contactName: lead.company,
      email: null,
      score: null,
      daysQuiet: null,
      reason: `${stageLabel} (${lead.probability}%)${valueNote}`,
      draftSubject: `Following up: ${lead.name}`,
      draftBody: body,
    });
  }

  return suggestions;
}

const STAGE_STORAGE_PREFIX = "clientrank:forecast-stages:";

export function loadStageProbabilities(workspaceId: string): StageProbabilities {
  if (typeof window === "undefined") return { ...DEFAULT_STAGE_PROBABILITIES };
  try {
    const raw = window.localStorage.getItem(`${STAGE_STORAGE_PREFIX}${workspaceId}`);
    if (!raw) return { ...DEFAULT_STAGE_PROBABILITIES };
    const parsed = JSON.parse(raw) as Partial<StageProbabilities>;
    return {
      new: typeof parsed.new === "number" ? Math.max(0, Math.min(100, parsed.new)) : DEFAULT_STAGE_PROBABILITIES.new,
      quote_due: typeof parsed.quote_due === "number" ? Math.max(0, Math.min(100, parsed.quote_due)) : DEFAULT_STAGE_PROBABILITIES.quote_due,
      quoted: typeof parsed.quoted === "number" ? Math.max(0, Math.min(100, parsed.quoted)) : DEFAULT_STAGE_PROBABILITIES.quoted,
    };
  } catch {
    return { ...DEFAULT_STAGE_PROBABILITIES };
  }
}

export function saveStageProbabilities(workspaceId: string, probs: StageProbabilities): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${STAGE_STORAGE_PREFIX}${workspaceId}`, JSON.stringify(probs));
  } catch {
    // Ignore storage quota errors in restricted browsers.
  }
}

const DRAFT_STORAGE_PREFIX = "clientrank:outreach-drafts:";

export function loadOutreachDrafts(workspaceId: string): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(`${DRAFT_STORAGE_PREFIX}${workspaceId}`);
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, string>;
  } catch {
    return {};
  }
}

export function saveOutreachDrafts(workspaceId: string, drafts: Record<string, string>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${DRAFT_STORAGE_PREFIX}${workspaceId}`, JSON.stringify(drafts));
  } catch {
    // Ignore storage quota errors.
  }
}
