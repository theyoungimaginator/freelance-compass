// Pure deterministic helpers for /app/clients and /app/clients/$clientId.
// Never mutates workspace data, contracts, or invoices.
import type { ClientView } from "./metrics";
import {
  clamp,
  FACTORS,
  SCORE_PRESETS,
  type FactorKey,
  type Factors,
  type PresetKey,
  type TierKey,
  type Weights,
} from "./score";
import type { Client } from "./types";

export const PRESET_KEYS: readonly PresetKey[] = [
  "balanced",
  "cash_now",
  "peace_of_mind",
  "grow_revenue",
] as const;

export type PresetSelection = PresetKey | "custom";

/** Returns the matching preset key if every factor weight matches exactly, otherwise "custom". */
export function detectPreset(weights: Weights): PresetSelection {
  for (const key of PRESET_KEYS) {
    const presetWeights = SCORE_PRESETS[key].weights;
    const matches = FACTORS.every((f) => weights[f.key] === presetWeights[f.key]);
    if (matches) return key;
  }
  return "custom";
}

export type ClientStatusFilter = "all" | Client["status"];
export type ClientTierFilter = "all" | TierKey;
export type ClientSortKey = "rank" | "client" | "score" | "realRate" | "owed" | "trend";
export type SortDirection = "asc" | "desc";

export interface ClientFilters {
  search: string;
  status: ClientStatusFilter;
  tier: ClientTierFilter;
  hasOverdue: boolean;
  hasOpenProject: boolean;
  lowConfidence: boolean;
}

export const DEFAULT_CLIENT_FILTERS: ClientFilters = {
  search: "",
  status: "all",
  tier: "all",
  hasOverdue: false,
  hasOpenProject: false,
  lowConfidence: false,
};

export interface ClientSort {
  key: ClientSortKey;
  direction: SortDirection;
}

export function defaultDirectionForSort(key: ClientSortKey): SortDirection {
  return key === "rank" || key === "client" ? "asc" : "desc";
}

export function countActiveFilters(filters: ClientFilters): number {
  let n = 0;
  if (filters.search.trim().length > 0) n += 1;
  if (filters.status !== "all") n += 1;
  if (filters.tier !== "all") n += 1;
  if (filters.hasOverdue) n += 1;
  if (filters.hasOpenProject) n += 1;
  if (filters.lowConfidence) n += 1;
  return n;
}

function compareNullable(a: number | null, b: number | null, direction: SortDirection): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return direction === "asc" ? a - b : b - a;
}

export function filterAndSortClients(
  ranked: ClientView[],
  filters: ClientFilters,
  sort: ClientSort,
  openProjectClientIds: Set<string>,
): ClientView[] {
  const query = filters.search.trim().toLowerCase();
  const filtered = ranked.filter((v) => {
    if (query) {
      const hay = [v.client.name, v.client.contact_name ?? "", v.client.email ?? ""].join(" ").toLowerCase();
      if (!hay.includes(query)) return false;
    }
    if (filters.status !== "all" && v.client.status !== filters.status) return false;
    if (filters.tier !== "all" && v.tier.key !== filters.tier) return false;
    if (filters.hasOverdue && !(v.overdue > 0)) return false;
    if (filters.hasOpenProject && !openProjectClientIds.has(v.client.id)) return false;
    if (filters.lowConfidence && !(v.confidence < 0.5)) return false;
    return true;
  });

  const sorted = filtered.slice().sort((a, b) => {
    let cmp = 0;
    switch (sort.key) {
      case "rank":
        cmp = sort.direction === "asc" ? a.rank - b.rank : b.rank - a.rank;
        break;
      case "client":
        cmp =
          sort.direction === "asc"
            ? a.client.name.localeCompare(b.client.name)
            : b.client.name.localeCompare(a.client.name);
        break;
      case "score":
        cmp = compareNullable(a.score, b.score, sort.direction);
        break;
      case "realRate":
        cmp = compareNullable(a.realRate, b.realRate, sort.direction);
        break;
      case "owed":
        cmp = sort.direction === "asc" ? a.owed - b.owed : b.owed - a.owed;
        break;
      case "trend":
        cmp = compareNullable(a.trend, b.trend, sort.direction);
        break;
    }
    return cmp || a.rank - b.rank || a.client.name.localeCompare(b.client.name);
  });

  return sorted;
}

export interface ScoreDriverItem {
  kind: "missing" | "improve";
  key: FactorKey;
  label: string;
  weight: number;
  currentValue: number | null;
  /** Maximum score point gain on the 0–100 scale if this factor reached 100. */
  upsidePoints: number | null;
  /** Percentage of total configured weights this factor represents. */
  weightSharePct: number;
  headline: string;
  action: string;
}

export interface ScoreDriverResult {
  primary: ScoreDriverItem;
  secondary: ScoreDriverItem | null;
}

const FACTOR_TIPS: Record<FactorKey, { missing: string; improve: string }> = {
  profit: {
    missing: "Track at least 1 hour and record a payment to measure real hourly rate.",
    improve: "Raise prices or reduce unbilled hours on the next engagement.",
  },
  payment: {
    missing: "Send and record a paid invoice to measure payment speed.",
    improve: "Require a higher upfront deposit and send reminders before the due date.",
  },
  headache: {
    missing: "Log a calm or headache interaction to capture relationship stress.",
    improve: "Document reply windows, revision caps, and escalation boundaries.",
  },
  speed: {
    missing: "Complete a project with start and deadline dates to track completion speed.",
    improve: "Split milestones into shorter checkpoints and pause on client waits.",
  },
  scope: {
    missing: "Add deliverables to a project to track absorbed change requests.",
    improve: "Quote out-of-scope requests instead of absorbing them for free.",
  },
  loyalty: {
    missing: "Create or complete a project with this client to measure repeat work.",
    improve: "Check in on upcoming phases or offer a recurring retainer.",
  },
  referrals: {
    missing: "Record manual referral counts once you know whether they refer work.",
    improve: "Ask this client for one warm introduction after the next milestone.",
  },
};

/**
 * Deterministic "What would raise this score most?" explainer.
 * Surfaces the highest-weight missing factor (blind spot) and the scored factor
 * with the largest exact point upside toward 100.
 */
export function scoreDriverAdvice(factors: Factors, weights: Weights): ScoreDriverResult | null {
  let totalWeight = 0;
  let activeWeight = 0;
  for (const f of FACTORS) {
    const w = clamp(weights[f.key], 0, 10);
    totalWeight += w;
    if (factors[f.key] !== null && w > 0) activeWeight += w;
  }
  if (totalWeight <= 0) return null;

  let bestMissing: ScoreDriverItem | null = null;
  let bestImprove: ScoreDriverItem | null = null;

  for (const f of FACTORS) {
    const w = clamp(weights[f.key], 0, 10);
    if (w <= 0) continue;
    const value = factors[f.key];
    const weightSharePct = (w / totalWeight) * 100;

    if (value === null) {
      if (!bestMissing || w > bestMissing.weight) {
        bestMissing = {
          kind: "missing",
          key: f.key,
          label: f.label,
          weight: w,
          currentValue: null,
          upsidePoints: null,
          weightSharePct,
          headline: `Add ${f.label.toLowerCase()} data (${Math.round(weightSharePct)}% of weight)`,
          action: FACTOR_TIPS[f.key].missing,
        };
      }
      continue;
    }

    const clamped = clamp(value);
    const upsidePoints = activeWeight > 0 ? ((100 - clamped) * w) / activeWeight : 0;
    if (upsidePoints > 0.05) {
      if (
        !bestImprove ||
        upsidePoints > (bestImprove.upsidePoints ?? 0) + 0.001 ||
        (Math.abs(upsidePoints - (bestImprove.upsidePoints ?? 0)) <= 0.001 && w > bestImprove.weight)
      ) {
        bestImprove = {
          kind: "improve",
          key: f.key,
          label: f.label,
          weight: w,
          currentValue: clamped,
          upsidePoints,
          weightSharePct,
          headline: `Improve ${f.label.toLowerCase()} (up to +${upsidePoints.toFixed(1)} pts)`,
          action: FACTOR_TIPS[f.key].improve,
        };
      }
    }
  }

  if (!bestMissing && !bestImprove) return null;

  // Prefer the missing factor when confidence is under 50% or there is no scored upside;
  // otherwise surface the factor with the highest concrete point upside first.
  const confidence = activeWeight / totalWeight;
  if (bestMissing && (!bestImprove || confidence < 0.5)) {
    return { primary: bestMissing, secondary: bestImprove };
  }
  return { primary: bestImprove!, secondary: bestMissing };
}

export interface ConcentrationRisk {
  sharePct: number;
  isHighRisk: boolean;
}

/** Concentration risk check: warns when a single client is >40% of collected (paid) revenue. */
export function concentrationShare(clientPaidRevenue: number, totalPaidRevenue: number): ConcentrationRisk {
  if (!(totalPaidRevenue > 0) || !(clientPaidRevenue > 0)) {
    return { sharePct: 0, isHighRisk: false };
  }
  const sharePct = (clientPaidRevenue / totalPaidRevenue) * 100;
  return {
    sharePct,
    isHighRisk: sharePct > 40,
  };
}

export interface ScenarioInput {
  paidRevenue: number;
  billedRevenue: number;
  hours: number;
  expenses: number;
  totalPaidRevenue: number;
  priceIncreasePct: number;
  exitClient: boolean;
}

export interface ScenarioResult {
  basis: "paid" | "billed";
  baseRevenue: number;
  projectedRevenue: number;
  revenueDelta: number;
  hoursDelta: number;
  currentRealRate: number | null;
  projectedRealRate: number | null;
  rateDelta: number | null;
  remainingWorkspacePaid: number;
}

/** Read-only reprice or exit scenario calculator. Never modifies invoices or contracts. */
export function simulateClientScenario(input: ScenarioInput): ScenarioResult {
  const basis: "paid" | "billed" = input.paidRevenue > 0 ? "paid" : "billed";
  const baseRevenue = basis === "paid" ? input.paidRevenue : input.billedRevenue;
  const safeHours = Math.max(0, input.hours);
  const safeExpenses = Math.max(0, input.expenses);
  const currentRealRate =
    safeHours >= 1 && baseRevenue > 0 ? Math.max(0, (baseRevenue - safeExpenses) / safeHours) : null;

  if (input.exitClient) {
    return {
      basis,
      baseRevenue,
      projectedRevenue: 0,
      revenueDelta: -baseRevenue,
      hoursDelta: -safeHours,
      currentRealRate,
      projectedRealRate: null,
      rateDelta: null,
      remainingWorkspacePaid: Math.max(0, input.totalPaidRevenue - Math.max(0, input.paidRevenue)),
    };
  }

  const pct = clamp(Number.isFinite(input.priceIncreasePct) ? input.priceIncreasePct : 0, -50, 200);
  const projectedRevenue = baseRevenue * (1 + pct / 100);
  const projectedRealRate =
    safeHours >= 1 && projectedRevenue > 0 ? Math.max(0, (projectedRevenue - safeExpenses) / safeHours) : null;
  const rateDelta =
    projectedRealRate !== null && currentRealRate !== null ? projectedRealRate - currentRealRate : null;

  return {
    basis,
    baseRevenue,
    projectedRevenue,
    revenueDelta: projectedRevenue - baseRevenue,
    hoursDelta: 0,
    currentRealRate,
    projectedRealRate,
    rateDelta,
    remainingWorkspacePaid: Math.max(0, input.totalPaidRevenue),
  };
}

export interface ClientFormValidation {
  ok: boolean;
  nameError?: string;
  emailError?: string;
  cleanName: string;
  cleanEmail: string | null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateClientForm(values: { name: string; email: string }): ClientFormValidation {
  const cleanName = values.name.trim();
  const rawEmail = values.email.trim();
  let nameError: string | undefined;
  let emailError: string | undefined;

  if (!cleanName) {
    nameError = "Client name is required.";
  } else if (cleanName.length > 160) {
    nameError = "Client name must be 160 characters or fewer.";
  }

  if (rawEmail) {
    if (rawEmail.length > 255) {
      emailError = "Email must be 255 characters or fewer.";
    } else if (!EMAIL_RE.test(rawEmail)) {
      emailError = "Enter a valid email address.";
    }
  }

  return {
    ok: !nameError && !emailError,
    ...(nameError ? { nameError } : {}),
    ...(emailError ? { emailError } : {}),
    cleanName: cleanName.slice(0, 160),
    cleanEmail: rawEmail ? rawEmail.slice(0, 255) : null,
  };
}
