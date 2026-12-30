import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, format } from "date-fns";
import { useCallback, useSyncExternalStore } from "react";
import { SCORE_PRESETS, type PresetKey } from "./score";
import type { Lead } from "./types";

export interface DepositRuleConfig {
  keep: number;
  improve: number;
  raise: number;
  let_go: number;
  none: number;
  latenessThresholdDays: number;
  latenessBonusPct: number;
}

export const DEFAULT_DEPOSIT_RULES: DepositRuleConfig = {
  keep: 30,
  improve: 40,
  raise: 50,
  let_go: 100,
  none: 50,
  latenessThresholdDays: 14,
  latenessBonusPct: 20,
};

export interface ProjectExpense {
  id: string;
  project_id: string;
  description: string;
  amount_cents: number;
  currency: string;
  incurred_on: string;
}

export interface InvoiceExtMeta {
  currency: string;
  discount_cents: number;
  late_fee_cents: number;
  voided_from_id?: string | null;
  reissued_to_id?: string | null;
  reminders_enabled: boolean;
  viewed_at?: string | null;
}

export interface FeeRoute {
  id: string;
  name: string;
  fixed_cents: number;
  pct_bps: number;
  fx_bps: number;
}

export interface PaymentFeeDetail {
  client_id?: string;
  platform_cents: number;
  processor_cents: number;
  transfer_cents: number;
  fx_cents: number;
  currency: string;
}

export interface SanitizedCaseStudy {
  id: string;
  share_token: string;
  title: string;
  client_name: string;
  project_name: string;
  summary: string;
  challenge: string;
  approach: string;
  outcome: string;
  deliverables: string[];
  status: "draft" | "approved" | "published";
  approved_at: string | null;
  approved_by: string | null;
  updated_at: string;
}

export interface CsvImportBatch {
  id: string;
  kind: "clients" | "invoices";
  importedAt: string;
  insertedIds: {
    clients: string[];
    invoices: string[];
    invoice_items: string[];
    payments: string[];
  };
}

export interface ScoreWeightsExtra {
  w_headache?: number;
  w_speed?: number;
  w_referrals?: number;
  wizardCompleted: boolean;
  selectedPreset?: PresetKey;
}

export interface LocalExt {
  scoreWeightsExtra: ScoreWeightsExtra;
  clientReferrals: Record<string, number>;
  projectMeta: Record<string, { completed_at?: string | null; depends_on_project_id?: string | null }>;
  taskDeps: Record<string, string | null>;
  projectExpenses: ProjectExpense[];
  invoiceMeta: Record<string, InvoiceExtMeta>;
  itemUnitPriceCents: Record<string, number>;
  paymentCents: Record<string, { amount_cents: number; currency: string }>;
  depositRules: DepositRuleConfig;
  leadStageProbabilities: Record<Lead["stage"], number>;
  reminderSchedule: { offsets: number[]; enabled: boolean };
  reviewSnoozedUntil: Record<string, string>;
  reviewReminderPref: { dayOfWeek: number; time: string; enabled: boolean };
  pauseRemindersDuringLeave: boolean;
  feeRoutes: FeeRoute[];
  paymentFeeDetails: Record<string, PaymentFeeDetail>;
  priceRiseScenarios: Record<string, { increasePct: number; churnPct: number }>;
  caseStudyMeta: Record<
    string,
    {
      share_token: string;
      approved_at?: string | null;
      approved_by?: string | null;
      public_snapshot?: SanitizedCaseStudy;
    }
  >;
  lastCsvBatch: CsvImportBatch | null;
}

export const DEFAULT_LEAD_STAGE_PROBABILITIES: Record<Lead["stage"], number> = {
  new: 20,
  quote_due: 40,
  quoted: 65,
  won: 100,
  lost: 0,
};

function createDefaultLocalExt(): LocalExt {
  return {
    scoreWeightsExtra: { wizardCompleted: false },
    clientReferrals: {},
    projectMeta: {},
    taskDeps: {},
    projectExpenses: [],
    invoiceMeta: {},
    itemUnitPriceCents: {},
    paymentCents: {},
    depositRules: { ...DEFAULT_DEPOSIT_RULES },
    leadStageProbabilities: { ...DEFAULT_LEAD_STAGE_PROBABILITIES },
    reminderSchedule: { offsets: [-3, 0, 3, 7, 14], enabled: true },
    reviewSnoozedUntil: {},
    reviewReminderPref: { dayOfWeek: 5, time: "09:00", enabled: false },
    pauseRemindersDuringLeave: false,
    feeRoutes: [],
    paymentFeeDetails: {},
    priceRiseScenarios: {},
    caseStudyMeta: {},
    lastCsvBatch: null,
  };
}

const SSR_DEFAULT_EXT: LocalExt = createDefaultLocalExt();

const EXT_EVENT = "clientrank-ext";
const EXT_KEY_PREFIX = "clientrank.ext.v1.";
const DEMO_KEY = "clientrank.demo_clients.v1";
const ONBOARDING_DEMO_KEY = "clientrank.onboarding.demo_clients.v1";
const ONBOARDING_PRESET_KEY = "clientrank.onboarding.preset.v1";
const BURNOUT_KEY_PREFIX = "clientrank.private.burnout.v1.";
const CASE_STUDY_KEY_PREFIX = "clientrank.public_case_studies.v1.";

const extCache = new Map<string, { raw: string | null; value: LocalExt }>();

function extKey(workspaceId: string): string {
  return `${EXT_KEY_PREFIX}${workspaceId || "demo-workspace"}`;
}

function mergeLocalExt(parsed: Partial<LocalExt> | null | undefined): LocalExt {
  const base = createDefaultLocalExt();
  if (!parsed || typeof parsed !== "object") return base;
  return {
    ...base,
    ...parsed,
    scoreWeightsExtra: { ...base.scoreWeightsExtra, ...(parsed.scoreWeightsExtra ?? {}) },
    clientReferrals: { ...base.clientReferrals, ...(parsed.clientReferrals ?? {}) },
    projectMeta: { ...base.projectMeta, ...(parsed.projectMeta ?? {}) },
    taskDeps: { ...base.taskDeps, ...(parsed.taskDeps ?? {}) },
    projectExpenses: Array.isArray(parsed.projectExpenses) ? parsed.projectExpenses : base.projectExpenses,
    invoiceMeta: { ...base.invoiceMeta, ...(parsed.invoiceMeta ?? {}) },
    itemUnitPriceCents: { ...base.itemUnitPriceCents, ...(parsed.itemUnitPriceCents ?? {}) },
    paymentCents: { ...base.paymentCents, ...(parsed.paymentCents ?? {}) },
    depositRules: { ...base.depositRules, ...(parsed.depositRules ?? {}) },
    leadStageProbabilities: { ...base.leadStageProbabilities, ...(parsed.leadStageProbabilities ?? {}) },
    reminderSchedule: {
      offsets: Array.isArray(parsed.reminderSchedule?.offsets)
        ? parsed.reminderSchedule.offsets
        : base.reminderSchedule.offsets,
      enabled: parsed.reminderSchedule?.enabled ?? base.reminderSchedule.enabled,
    },
    reviewSnoozedUntil: { ...base.reviewSnoozedUntil, ...(parsed.reviewSnoozedUntil ?? {}) },
    reviewReminderPref: { ...base.reviewReminderPref, ...(parsed.reviewReminderPref ?? {}) },
    pauseRemindersDuringLeave: parsed.pauseRemindersDuringLeave ?? base.pauseRemindersDuringLeave,
    feeRoutes: Array.isArray(parsed.feeRoutes) ? parsed.feeRoutes : base.feeRoutes,
    paymentFeeDetails: { ...base.paymentFeeDetails, ...(parsed.paymentFeeDetails ?? {}) },
    priceRiseScenarios: { ...base.priceRiseScenarios, ...(parsed.priceRiseScenarios ?? {}) },
    caseStudyMeta: { ...base.caseStudyMeta, ...(parsed.caseStudyMeta ?? {}) },
    lastCsvBatch: parsed.lastCsvBatch ?? null,
  };
}

export function getLocalExt(workspaceId: string): LocalExt {
  if (typeof window === "undefined") return SSR_DEFAULT_EXT;
  const key = extKey(workspaceId);
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return SSR_DEFAULT_EXT;
  }
  const cached = extCache.get(key);
  if (cached && cached.raw === raw) return cached.value;
  let parsed: Partial<LocalExt> | null = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw) as Partial<LocalExt>;
    } catch {
      parsed = null;
    }
  }
  const merged = mergeLocalExt(parsed);
  extCache.set(key, { raw, value: merged });
  return merged;
}

export function updateLocalExt(workspaceId: string, updater: (prev: LocalExt) => LocalExt): LocalExt {
  const prev = getLocalExt(workspaceId);
  const next = mergeLocalExt(updater(prev));
  if (typeof window === "undefined") return next;
  const key = extKey(workspaceId);
  const raw = JSON.stringify(next);
  try {
    window.localStorage.setItem(key, raw);
  } catch {
    // Ignore storage quota errors cleanly.
  }
  extCache.set(key, { raw, value: next });
  window.dispatchEvent(new CustomEvent(EXT_EVENT, { detail: { workspaceId } }));
  return next;
}

export function useLocalExt(workspaceId: string): LocalExt {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === "undefined") return () => {};
      const key = extKey(workspaceId);
      const handleCustom = (ev: Event) => {
        const detail = (ev as CustomEvent<{ workspaceId?: string }>).detail;
        if (!detail?.workspaceId || detail.workspaceId === workspaceId) onStoreChange();
      };
      const handleStorage = (ev: StorageEvent) => {
        if (ev.key === null || ev.key === key) onStoreChange();
      };
      window.addEventListener(EXT_EVENT, handleCustom);
      window.addEventListener("storage", handleStorage);
      return () => {
        window.removeEventListener(EXT_EVENT, handleCustom);
        window.removeEventListener("storage", handleStorage);
      };
    },
    [workspaceId],
  );
  const getSnapshot = useCallback(() => getLocalExt(workspaceId), [workspaceId]);
  const getServerSnapshot = useCallback(() => SSR_DEFAULT_EXT, []);
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// ---------------------------------------------------------------------------
// Landing 3-client demo store & carry-over
// ---------------------------------------------------------------------------

export interface LandingDemoClient {
  name: string;
  hourlyRate?: number;
  avgDaysLate?: number;
  headacheLevel?: number; // 0 (calm) .. 4 (awful)
  revenue?: number;
  hours?: number;
  notes?: string | null;
}

export interface LandingDemoState {
  clients: LandingDemoClient[];
  preset?: PresetKey;
}

const ONBOARDING_PRESET_MAP: Record<string, PresetKey> = {
  cash: "cash_now",
  peace: "peace_of_mind",
  grow: "grow_revenue",
  balanced: "balanced",
  cash_now: "cash_now",
  peace_of_mind: "peace_of_mind",
  grow_revenue: "grow_revenue",
};

function mapDemoClient(raw: unknown): LandingDemoClient | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  if (typeof c["name"] !== "string" || c["name"].trim().length === 0) return null;
  const out: LandingDemoClient = { name: c["name"] };
  if (typeof c["hourlyRate"] === "number" && Number.isFinite(c["hourlyRate"])) out.hourlyRate = c["hourlyRate"];
  if (typeof c["avgDaysLate"] === "number" && Number.isFinite(c["avgDaysLate"])) out.avgDaysLate = c["avgDaysLate"];
  if (typeof c["headacheLevel"] === "number" && Number.isFinite(c["headacheLevel"])) out.headacheLevel = c["headacheLevel"];
  if (typeof c["revenue"] === "number" && Number.isFinite(c["revenue"])) out.revenue = c["revenue"];
  if (typeof c["hours"] === "number" && Number.isFinite(c["hours"])) out.hours = c["hours"];
  if (typeof c["notes"] === "string" || c["notes"] === null) out.notes = c["notes"];
  return out;
}

export function getLandingDemo(): LandingDemoState {
  if (typeof window === "undefined") return { clients: [] };
  let clients: LandingDemoClient[] = [];
  let preset: PresetKey | undefined;

  try {
    const onboardingRaw = window.localStorage.getItem(ONBOARDING_DEMO_KEY);
    if (onboardingRaw) {
      const parsed = JSON.parse(onboardingRaw) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed && typeof parsed === "object" && Array.isArray((parsed as { clients?: unknown[] }).clients)
          ? (parsed as { clients: unknown[] }).clients
          : [];
      clients = list.map(mapDemoClient).filter((c): c is LandingDemoClient => c !== null).slice(0, 3);
    }
  } catch {
    // Ignore parse errors.
  }

  try {
    const legacyRaw = window.localStorage.getItem(DEMO_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw) as Partial<LandingDemoState>;
      if (clients.length === 0 && Array.isArray(parsed.clients)) {
        clients = parsed.clients.map(mapDemoClient).filter((c): c is LandingDemoClient => c !== null).slice(0, 3);
      }
      if (parsed.preset && parsed.preset in ONBOARDING_PRESET_MAP) {
        preset = ONBOARDING_PRESET_MAP[parsed.preset];
      }
    }
  } catch {
    // Ignore parse errors.
  }

  if (!preset) {
    try {
      const presetRaw = window.localStorage.getItem(ONBOARDING_PRESET_KEY);
      if (presetRaw && presetRaw in ONBOARDING_PRESET_MAP) {
        preset = ONBOARDING_PRESET_MAP[presetRaw];
      }
    } catch {
      // Ignore storage errors.
    }
  }

  return {
    clients,
    ...(preset ? { preset } : {}),
  };
}

export function saveLandingDemo(state: LandingDemoState): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized: LandingDemoState = {
      clients: state.clients.slice(0, 3),
      ...(state.preset ? { preset: state.preset } : {}),
    };
    window.localStorage.setItem(DEMO_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage errors.
  }
}

export function clearLandingDemo(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(DEMO_KEY);
    window.localStorage.removeItem(ONBOARDING_DEMO_KEY);
  } catch {
    // Ignore.
  }
}

/**
 * Idempotently imports up to 3 visitor-entered clients from `clientrank.demo_clients.v1`
 * into a newly created live workspace (only when the workspace currently has 0 clients).
 * Clears `clientrank.demo_clients.v1` ONLY after all DB writes succeed.
 */
export async function carryOverLandingDemo(workspaceId: string, supabase: SupabaseClient): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const demo = getLandingDemo();
  if (demo.clients.length === 0) return false;

  const { count, error: countError } = await supabase
    .from("clients")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId);
  if (countError || (count ?? 0) > 0) return false;

  const today = new Date();
  const todayIso = format(today, "yyyy-MM-dd");
  let invCounter = 1001;

  for (const dc of demo.clients.slice(0, 3)) {
    const clientId = crypto.randomUUID();
    const { error: clientErr } = await supabase.from("clients").insert({
      id: clientId,
      workspace_id: workspaceId,
      name: dc.name.trim().slice(0, 160),
      contact_name: null,
      email: null,
      status: "active",
      notes: dc.notes ?? null,
      first_worked_on: todayIso,
    });
    if (clientErr) return false;

    const hours = typeof dc.hours === "number" && dc.hours > 0 ? dc.hours : 0;
    const revenue =
      typeof dc.revenue === "number" && dc.revenue > 0
        ? dc.revenue
        : typeof dc.hourlyRate === "number" && dc.hourlyRate > 0 && hours > 0
          ? dc.hourlyRate * hours
          : typeof dc.hourlyRate === "number" && dc.hourlyRate > 0
            ? dc.hourlyRate * 10
            : 0;
    const effectiveHours = hours > 0 ? hours : revenue > 0 ? 10 : 0;

    if (revenue > 0 || effectiveHours > 0) {
      const projectId = crypto.randomUUID();
      const { error: projErr } = await supabase.from("projects").insert({
        id: projectId,
        workspace_id: workspaceId,
        client_id: clientId,
        name: `${dc.name.trim().slice(0, 120)} project`,
        status: "active",
        billing_type: "hourly",
        budget: null,
        hourly_rate: dc.hourlyRate ?? (effectiveHours > 0 ? Math.round((revenue / effectiveHours) * 100) / 100 : null),
        included_revisions: 2,
        used_revisions: 0,
        start_date: todayIso,
        deadline: null,
      });
      if (projErr) return false;

      if (effectiveHours > 0) {
        const minutes = Math.max(1, Math.round(effectiveHours * 60));
        const { error: timeErr } = await supabase.from("time_entries").insert({
          id: crypto.randomUUID(),
          workspace_id: workspaceId,
          project_id: projectId,
          task_id: null,
          user_id: null,
          started_at: today.toISOString(),
          ended_at: new Date(today.getTime() + minutes * 60000).toISOString(),
          minutes,
          note: "Imported from quick score demo",
          billable: true,
        });
        if (timeErr) return false;
      }

      if (revenue > 0) {
        const invoiceId = crypto.randomUUID();
        const daysLate = Math.max(0, Math.round(dc.avgDaysLate ?? 0));
        const dueDate = format(addDays(today, -daysLate - 1), "yyyy-MM-dd");
        const issueDate = format(addDays(today, -daysLate - 15), "yyyy-MM-dd");
        const { error: invErr } = await supabase.from("invoices").insert({
          id: invoiceId,
          workspace_id: workspaceId,
          client_id: clientId,
          project_id: projectId,
          number: `INV-${invCounter++}`,
          status: "paid",
          issue_date: issueDate,
          due_date: dueDate,
          paid_at: format(addDays(today, -1), "yyyy-MM-dd"),
          notes: "Imported from quick score demo",
          tax_rate: 0,
          public_token: crypto.randomUUID(),
        });
        if (invErr) return false;

        const { error: itemErr } = await supabase.from("invoice_items").insert({
          id: crypto.randomUUID(),
          workspace_id: workspaceId,
          invoice_id: invoiceId,
          description: "Project work",
          quantity: 1,
          unit_price: Math.round(revenue * 100) / 100,
          position: 0,
        });
        if (itemErr) return false;

        const { error: payErr } = await supabase.from("payments").insert({
          id: crypto.randomUUID(),
          workspace_id: workspaceId,
          invoice_id: invoiceId,
          amount: Math.round(revenue * 100) / 100,
          paid_at: format(addDays(today, -1), "yyyy-MM-dd"),
          method: "Demo carry-over",
        });
        if (payErr) return false;
      }
    }

    if (typeof dc.headacheLevel === "number" && dc.headacheLevel > 0) {
      const severity = Math.min(3, Math.max(1, Math.round(dc.headacheLevel)));
      const { error: intErr } = await supabase.from("interactions").insert({
        id: crypto.randomUUID(),
        workspace_id: workspaceId,
        client_id: clientId,
        kind: "headache",
        label: "Demo headache log",
        severity,
        occurred_at: today.toISOString(),
        note: null,
      });
      if (intErr) return false;
    }
  }

  if (demo.preset) {
    const w = SCORE_PRESETS[demo.preset].weights;
    const { data: existingSettings } = await supabase
      .from("score_settings")
      .select("id")
      .eq("workspace_id", workspaceId)
      .limit(1)
      .maybeSingle();
    if (existingSettings?.id) {
      const { error: ssErr } = await supabase
        .from("score_settings")
        .update({
          w_profit: w.profit,
          w_payment: w.payment,
          w_scope: w.scope,
          w_calm: w.headache,
          w_volume: 0,
          w_loyalty: w.loyalty,
        })
        .eq("id", existingSettings.id);
      if (ssErr) return false;
    }
    updateLocalExt(workspaceId, (prev) => ({
      ...prev,
      scoreWeightsExtra: {
        ...prev.scoreWeightsExtra,
        w_headache: w.headache,
        w_speed: w.speed,
        w_referrals: w.referrals,
        selectedPreset: demo.preset!,
      },
    }));
  }

  clearLandingDemo();
  return true;
}

// ---------------------------------------------------------------------------
// User-private Burnout store (never synced to shared workspace tables)
// ---------------------------------------------------------------------------

export interface BurnoutEntry {
  id: string;
  occurred_on: string; // YYYY-MM-DD
  lateOrWeekend: boolean;
  extraHours: number;
  note: string;
}

function burnoutKey(userId: string | null | undefined): string {
  return `${BURNOUT_KEY_PREFIX}${userId || "demo"}`;
}

export function getPrivateBurnout(userId: string | null | undefined): BurnoutEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(burnoutKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as BurnoutEntry[]) : [];
  } catch {
    return [];
  }
}

export function savePrivateBurnout(userId: string | null | undefined, entries: BurnoutEntry[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(burnoutKey(userId), JSON.stringify(entries));
  } catch {
    // Ignore storage errors.
  }
}

// ---------------------------------------------------------------------------
// Public Case Study store (sanitized, client-reviewable snapshot)
// ---------------------------------------------------------------------------

function caseStudyKey(shareToken: string): string {
  return `${CASE_STUDY_KEY_PREFIX}${shareToken}`;
}

export function getPublicCaseStudy(shareToken: string): SanitizedCaseStudy | null {
  if (typeof window === "undefined" || !shareToken) return null;
  try {
    const raw = window.localStorage.getItem(caseStudyKey(shareToken));
    if (!raw) return null;
    return JSON.parse(raw) as SanitizedCaseStudy;
  } catch {
    return null;
  }
}

export function savePublicCaseStudy(shareToken: string, study: SanitizedCaseStudy): void {
  if (typeof window === "undefined" || !shareToken) return;
  try {
    window.localStorage.setItem(caseStudyKey(shareToken), JSON.stringify(study));
  } catch {
    // Ignore storage errors.
  }
}

export function approvePublicCaseStudy(shareToken: string, approvedBy: string): SanitizedCaseStudy | null {
  const existing = getPublicCaseStudy(shareToken);
  if (!existing) return null;
  const updated: SanitizedCaseStudy = {
    ...existing,
    status: "approved",
    approved_at: new Date().toISOString(),
    approved_by: approvedBy.trim() || "Client",
    updated_at: new Date().toISOString(),
  };
  savePublicCaseStudy(shareToken, updated);
  return updated;
}
