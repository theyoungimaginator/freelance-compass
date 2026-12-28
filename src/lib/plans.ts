// Subscription plans, in USD (docs/SPEC.md section 8). Billing itself is a placeholder in this build.
export const PLANS = [
  { key: "free", name: "Free", price: 0, blurb: "Try it on real work.", features: ["3 clients", "1 seat", "Score presets and sliders"] },
  { key: "solo", name: "Pro", price: 12, blurb: "For one freelancer ($108/yr).", features: ["Unlimited clients", "1 seat", "Custom formula, score history"] },
  { key: "agency", name: "Agency", price: 39, blurb: "For teams (5 seats, then $8 each).", features: ["Unlimited clients", "5 team seats", "Team reports"] },
] as const;
