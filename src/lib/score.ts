// ClientRank scoring engine — docs/SPEC.md section 4.
// score = Σ(weight_i × factor_i) / Σ(weight_i), weights 0–10, only factors with data.
export const FACTORS = [
  { key: "profit", label: "Profit", hint: "50 × (effective hourly rate ÷ target rate)" },
  { key: "payment", label: "Payment speed", hint: "100 − 5 × average days late" },
  { key: "headache", label: "Headache", hint: "100 − 25 × average log (0–4, last 90 days count double)" },
  { key: "speed", label: "Completion speed", hint: "100 × (planned days ÷ actual days)" },
  { key: "scope", label: "Scope discipline", hint: "100 × (1 − unpaid extra requests ÷ deliverables)" },
  { key: "loyalty", label: "Loyalty", hint: "20 × completed projects" },
  { key: "referrals", label: "Referrals", hint: "34 × referrals" },
] as const;

export type FactorKey = (typeof FACTORS)[number]["key"];
export type Factors = Record<FactorKey, number | null>;
export type Weights = Record<FactorKey, number>;

export const DEFAULT_WEIGHTS: Weights = {
  profit: 8,
  payment: 6,
  headache: 10,
  speed: 3,
  scope: 5,
  loyalty: 2,
  referrals: 1,
};

export function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

export interface ScoreResult {
  /** Unrounded weighted score 0–100, or null if no weights > 0 or no factors have data. */
  score: number | null;
  /** Number of factors included in the calculation. */
  used: number;
  /** Weight of factors with data divided by total weight (0–1). */
  confidence: number;
  /** True when all weights are zero. */
  allWeightsZero: boolean;
}

export function computeScore(factors: Factors, weights: Weights): ScoreResult {
  let weighted = 0;
  let dataWeight = 0;
  let totalWeight = 0;
  let used = 0;
  for (const { key } of FACTORS) {
    const weight = clamp(weights[key], 0, 10);
    totalWeight += weight;
    const value = factors[key];
    if (value === null || !(weight > 0)) continue;
    weighted += weight * clamp(value);
    dataWeight += weight;
    used += 1;
  }
  const allWeightsZero = totalWeight === 0;
  const confidence = totalWeight > 0 ? dataWeight / totalWeight : 0;
  return {
    score: dataWeight > 0 ? weighted / dataWeight : null,
    used,
    confidence,
    allWeightsZero,
  };
}

/** Suggested price multiplier from SPEC section 4: 1 + max(0, 60 - score) / 100. */
export function headacheMultiplier(score: number | null): number | null {
  if (score === null) return null;
  return 1 + Math.max(0, 60 - score) / 100;
}

export type TierKey = "keep" | "improve" | "raise" | "let_go" | "none";
export interface Tier {
  key: TierKey;
  label: string;
}

/**
 * Tiers use the unrounded score:
 * 75–100 Keep and grow | 50–<75 Improve | 25–<50 Raise price | 0–<25 Let go.
 * Under 50% confidence: "Not enough data", no tier.
 */
export function tierFor(score: number | null, confidence = 1): Tier {
  if (score === null || confidence < 0.5) return { key: "none", label: "Not enough data" };
  if (score >= 75) return { key: "keep", label: "Keep and grow" };
  if (score >= 50) return { key: "improve", label: "Improve" };
  if (score >= 25) return { key: "raise", label: "Raise price" };
  return { key: "let_go", label: "Let go" };
}
