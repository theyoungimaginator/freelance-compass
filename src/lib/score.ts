// The client score: sum(weight x factor) / sum(weight).
// Factors are 0-100. A factor with no data is left out of both sums.
export const FACTORS = [
  { key: "profit", label: "Profitability", hint: "Real hourly rate against your target rate" },
  { key: "payment", label: "Payment speed", hint: "Days late on paid and overdue invoices" },
  { key: "scope", label: "Scope discipline", hint: "Revisions over the included number, unpaid extras" },
  { key: "calm", label: "Low headaches", hint: "Headaches logged in the last 90 days" },
  { key: "volume", label: "Revenue share", hint: "Billed in the last 12 months vs your top client" },
  { key: "loyalty", label: "Repeat work", hint: "Number of projects and months together" },
] as const;

export type FactorKey = (typeof FACTORS)[number]["key"];
export type Factors = Record<FactorKey, number | null>;
export type Weights = Record<FactorKey, number>;

export const DEFAULT_WEIGHTS: Weights = {
  profit: 8,
  payment: 7,
  scope: 5,
  calm: 6,
  volume: 3,
  loyalty: 2,
};

export function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

export function computeScore(factors: Factors, weights: Weights): { score: number | null; used: number } {
  let weighted = 0;
  let total = 0;
  let used = 0;
  for (const { key } of FACTORS) {
    const value = factors[key];
    const weight = weights[key];
    if (value === null || !(weight > 0)) continue;
    weighted += weight * clamp(value);
    total += weight;
    used += 1;
  }
  return { score: total > 0 ? weighted / total : null, used };
}

export type TierKey = "A" | "B" | "C" | "D" | "none";
export interface Tier {
  key: TierKey;
  label: string;
}

export function tierFor(score: number | null): Tier {
  if (score === null) return { key: "none", label: "Unrated" };
  if (score >= 80) return { key: "A", label: "A · Keep" };
  if (score >= 65) return { key: "B", label: "B · Solid" };
  if (score >= 50) return { key: "C", label: "C · Watch" };
  return { key: "D", label: "D · Re-price" };
}
