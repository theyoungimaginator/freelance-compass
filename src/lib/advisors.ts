// ClientRank advisors — docs/SPEC.md sections 3d (Deposit Advisor) and 4 (Headache Tax).
// Both are deterministic suggestions only; they never apply changes automatically.
import { differenceInCalendarDays, parseISO } from "date-fns";
import { clamp, headacheMultiplier, type TierKey } from "./score";
import type { Invoice } from "./types";

export const DEPOSIT_SETTINGS_STORAGE_KEY = "clientrank.advisors.deposit_settings.v1";

export interface DepositSettings {
  keep: number;
  improve: number;
  raise: number;
  let_go: number;
  none: number;
  lateThresholdDays: number;
  lateAddPct: number;
}

export const DEFAULT_DEPOSIT_SETTINGS: DepositSettings = {
  keep: 30,
  improve: 40,
  raise: 50,
  let_go: 100,
  none: 50,
  lateThresholdDays: 14,
  lateAddPct: 20,
};

export interface HeadacheTaxAdvice {
  multiplier: number | null;
  /** Whole-percent uplift suggested on the next quote (e.g. 11 for 1.11×). */
  percentageIncrease: number;
  /** True when score < 60 and a >1.00× multiplier is suggested. */
  applies: boolean;
  reason: string;
  suggestionOnly: true;
}

/**
 * Headache Tax multiplier from SPEC section 4:
 * multiplier = 1 + max(0, 60 - score) / 100
 * Shown as a suggestion only, never applied silently.
 */
export function headacheTaxAdvice(score: number | null): HeadacheTaxAdvice {
  const multiplier = headacheMultiplier(score);
  if (multiplier === null || score === null) {
    return {
      multiplier: null,
      percentageIncrease: 0,
      applies: false,
      reason: "Not enough data to suggest a Headache Tax multiplier yet.",
      suggestionOnly: true,
    };
  }
  const applies = multiplier > 1;
  const percentageIncrease = Math.round((multiplier - 1) * 100);
  const roundedScore = Math.round(score);
  return {
    multiplier,
    percentageIncrease,
    applies,
    reason: applies
      ? `Score is ${roundedScore} (below 60). Consider quoting ${multiplier.toFixed(2)}× (+${percentageIncrease}%) on the next job.`
      : `Score is ${roundedScore} (60 or above). Standard rate applies (1.00×).`,
    suggestionOnly: true,
  };
}

/** Computes a suggested quote amount using the Headache Tax multiplier (rounded to 2 decimals). */
export function applyHeadacheTax(amount: number, multiplier: number | null): number {
  if (!Number.isFinite(amount) || amount < 0) return 0;
  if (multiplier === null || !Number.isFinite(multiplier) || multiplier <= 1) {
    return Math.round(amount * 100) / 100;
  }
  return Math.round(amount * multiplier * 100) / 100;
}

export interface DepositAdviceInput {
  tierKey: TierKey;
  tierLabel?: string;
  avgDaysLate: number | null;
  settings?: DepositSettings;
}

export interface DepositAdvice {
  /** Suggested upfront deposit percentage, 0–100. */
  percentage: number;
  basePercentage: number;
  lateSurcharge: number;
  isNewClient: boolean;
  reason: string;
  suggestionOnly: true;
}

const DEFAULT_TIER_LABELS: Record<TierKey, string> = {
  keep: "Keep and grow",
  improve: "Improve",
  raise: "Raise price",
  let_go: "Let go",
  none: "New client / no tier",
};

/**
 * Deposit Advisor per SPEC section 3d:
 * - Keep and grow: 30%
 * - Improve: 40%
 * - Raise price: 50%
 * - Let go: 100%
 * - New client / no tier: 50%
 * - Average lateness strictly over 14 days: +20%
 * - Capped at 100%. All values user-editable.
 */
export function depositAdvice(input: DepositAdviceInput): DepositAdvice {
  const settings = input.settings ?? DEFAULT_DEPOSIT_SETTINGS;
  const isNewClient = input.tierKey === "none";
  const basePercentage = clamp(settings[input.tierKey] ?? DEFAULT_DEPOSIT_SETTINGS.none, 0, 100);
  const avgLate = input.avgDaysLate !== null && Number.isFinite(input.avgDaysLate) ? input.avgDaysLate : null;
  const lateTriggered = avgLate !== null && avgLate > settings.lateThresholdDays;
  const lateSurcharge = lateTriggered ? Math.max(0, settings.lateAddPct) : 0;
  const percentage = clamp(basePercentage + lateSurcharge, 0, 100);

  const label = isNewClient ? "New client / no tier" : (input.tierLabel ?? DEFAULT_TIER_LABELS[input.tierKey]);
  const parts = [`${label} (${basePercentage}%)`];
  if (lateTriggered && avgLate !== null) {
    const daysText = Math.round(avgLate);
    parts.push(`+${lateSurcharge}% for averaging ${daysText}d late (>${settings.lateThresholdDays}d)`);
  }
  const cappedNote = basePercentage + lateSurcharge > 100 ? ", capped at 100%" : "";

  return {
    percentage,
    basePercentage,
    lateSurcharge,
    isNewClient,
    reason: `${parts.join(" ")}${cappedNote}`,
    suggestionOnly: true,
  };
}

/**
 * Computes average days late for a client's invoices (matching src/lib/metrics.ts payment speed rule):
 * - Paid invoices with paid_at: max(0, paid_at - due_date)
 * - Sent unpaid overdue invoices: max(0, today - due_date)
 * Returns null if no invoices have payment/overdue history.
 */
export function averageDaysLateForInvoices(
  invoices: Pick<Invoice, "status" | "due_date" | "paid_at">[],
  now: Date = new Date(),
): number | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const samples: number[] = [];
  for (const inv of invoices) {
    const due = parseISO(inv.due_date);
    if (inv.status === "paid" && inv.paid_at) {
      samples.push(Math.max(0, differenceInCalendarDays(parseISO(inv.paid_at), due)));
    } else if (inv.status === "sent") {
      const overdue = differenceInCalendarDays(today, due);
      if (overdue > 0) samples.push(overdue);
    }
  }
  if (samples.length === 0) return null;
  return samples.reduce((a, b) => a + b, 0) / samples.length;
}

export function sanitizeDepositSettings(raw: Partial<DepositSettings> | null | undefined): DepositSettings {
  const num = (v: unknown, fallback: number, max = 100) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.min(max, Math.round(n)) : fallback;
  };
  return {
    keep: num(raw?.keep, DEFAULT_DEPOSIT_SETTINGS.keep, 100),
    improve: num(raw?.improve, DEFAULT_DEPOSIT_SETTINGS.improve, 100),
    raise: num(raw?.raise, DEFAULT_DEPOSIT_SETTINGS.raise, 100),
    let_go: num(raw?.let_go, DEFAULT_DEPOSIT_SETTINGS.let_go, 100),
    none: num(raw?.none, DEFAULT_DEPOSIT_SETTINGS.none, 100),
    lateThresholdDays: num(raw?.lateThresholdDays, DEFAULT_DEPOSIT_SETTINGS.lateThresholdDays, 365),
    lateAddPct: num(raw?.lateAddPct, DEFAULT_DEPOSIT_SETTINGS.lateAddPct, 100),
  };
}

function getStorage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadDepositSettings(storage: Storage | null = getStorage()): DepositSettings {
  if (!storage) return DEFAULT_DEPOSIT_SETTINGS;
  try {
    const raw = storage.getItem(DEPOSIT_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_DEPOSIT_SETTINGS;
    return sanitizeDepositSettings(JSON.parse(raw) as Partial<DepositSettings>);
  } catch {
    return DEFAULT_DEPOSIT_SETTINGS;
  }
}

export function saveDepositSettings(settings: DepositSettings, storage: Storage | null = getStorage()): DepositSettings {
  const clean = sanitizeDepositSettings(settings);
  if (storage) {
    try {
      storage.setItem(DEPOSIT_SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore quota or storage restrictions.
    }
  }
  return clean;
}
