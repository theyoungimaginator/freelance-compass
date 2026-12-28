// Subscription plans, in USD. Billing itself is a placeholder in this build.
export const PLANS = [
  { key: "free", name: "Free", price: 0, blurb: "Try it on real work.", features: ["Up to 3 clients", "Client ranking and Today", "5 invoices a month"] },
  { key: "solo", name: "Solo", price: 12, blurb: "For one freelancer.", features: ["Unlimited clients and invoices", "Forecast and Salary", "Weekly review"] },
  { key: "agency", name: "Agency", price: 29, blurb: "For teams of up to 5.", features: ["Everything in Solo", "5 team members", "Shared time tracking"] },
] as const;
