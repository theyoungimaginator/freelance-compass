import { FACTORS, type FactorKey } from "./score";
import type { ClientView, InvoiceView } from "./metrics";

/** One suggested action per item, so nothing on Today is just a number. */
export function invoiceAction(v: InvoiceView): string {
  if (v.overdueDays > 21) return "Pause work and send a final notice";
  if (v.overdueDays > 7) return "Send a firm reminder, then call";
  if (v.overdueDays > 0) return "Send a friendly reminder";
  if (v.dueInDays !== null && v.dueInDays <= 2) return "Check they have the invoice and the payment details";
  return "Nothing to do yet";
}

export function weakestFactor(v: ClientView): { key: FactorKey; label: string; value: number } | null {
  let worst: { key: FactorKey; label: string; value: number } | null = null;
  for (const f of FACTORS) {
    const value = v.factors[f.key];
    if (value !== null && (worst === null || value < worst.value)) worst = { key: f.key, label: f.label, value };
  }
  return worst;
}

const CLIENT_ACTIONS: Record<FactorKey, string> = {
  profit: "Re-price: quote the next job at your target rate",
  payment: "Ask for 50% upfront on the next invoice",
  headache: "Set reply and revision rules in writing, or raise the rate",
  speed: "Break the next project into smaller milestones with check-ins",
  scope: "Quote the next change request instead of absorbing it",
  loyalty: "Check in and ask what is coming up",
  referrals: "Ask if they know one person who could use similar work",
};
export function clientAction(v: ClientView): string {
  const worst = weakestFactor(v);
  return worst ? CLIENT_ACTIONS[worst.key] : "Log some work to get a score";
}
