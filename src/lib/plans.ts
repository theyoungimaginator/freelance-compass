// Subscription plans, in USD. Billing is disabled until server-side subscriptions are enabled.
export type PlanKey = "free" | "solo" | "agency";

export interface PlanLimits {
  /** Maximum active clients, or null for unlimited. */
  clients: number | null;
  /** Included workspace seats. */
  seats: number;
  /** Additional seat price per month in USD, or null when not applicable. */
  extraSeatPrice: number | null;
  customFormula: boolean;
  scoreHistory: boolean;
  teamReports: boolean;
}

export interface PlanDefinition {
  key: PlanKey;
  /** User-facing tier name. DB key "agency" maps to display name "Studio". */
  name: string;
  price: number;
  billingEnabled: false;
  blurb: string;
  features: readonly string[];
  limits: PlanLimits;
}

export const BILLING_ENABLED = false;

export const PLANS: readonly PlanDefinition[] = [
  {
    key: "free",
    name: "Free",
    price: 0,
    billingEnabled: false,
    blurb: "Try it on real work.",
    features: ["3 clients", "1 seat", "Score presets and sliders"],
    limits: {
      clients: 3,
      seats: 1,
      extraSeatPrice: null,
      customFormula: false,
      scoreHistory: false,
      teamReports: false,
    },
  },
  {
    key: "solo",
    name: "Solo",
    price: 29,
    billingEnabled: false,
    blurb: "For one freelancer. Billing coming soon.",
    features: ["Unlimited clients", "1 seat", "Custom formula, score history"],
    limits: {
      clients: null,
      seats: 1,
      extraSeatPrice: null,
      customFormula: true,
      scoreHistory: true,
      teamReports: false,
    },
  },
  {
    key: "agency",
    name: "Studio",
    price: 39,
    billingEnabled: false,
    blurb: "For small studios (5 seats). Billing coming soon.",
    features: ["Unlimited clients", "5 team seats", "Team reports"],
    limits: {
      clients: null,
      seats: 5,
      extraSeatPrice: 8,
      customFormula: true,
      scoreHistory: true,
      teamReports: true,
    },
  },
] as const;

export function getPlan(key: string): PlanDefinition {
  return PLANS.find((p) => p.key === key) ?? PLANS[0]!;
}
