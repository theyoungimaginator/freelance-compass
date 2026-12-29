import { differenceInCalendarDays, parseISO } from "date-fns";
import { DEFAULT_DEPOSIT_RULES, type DepositRuleConfig } from "./local-ext";
import type { ClientView, InvoiceView } from "./metrics";
import { FACTORS, type FactorKey, type TierKey } from "./score";
import type { WorkspaceData } from "./types";

export { DEFAULT_DEPOSIT_RULES, type DepositRuleConfig };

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

export interface DepositAdvice {
  pct: number;
  basePct: number;
  latenessBonusPct: number;
  avgDaysLate: number | null;
  reason: string;
}

const TIER_LABELS: Record<TierKey, string> = {
  keep: "Keep and grow",
  improve: "Improve",
  raise: "Raise price",
  let_go: "Let go",
  none: "New client / not enough data",
};

export function adviseDeposit(
  tierKey: TierKey,
  avgDaysLate: number | null,
  rules?: Partial<DepositRuleConfig>,
): DepositAdvice {
  const cfg: DepositRuleConfig = { ...DEFAULT_DEPOSIT_RULES, ...rules };
  const basePct = Math.min(100, Math.max(0, Math.round(cfg[tierKey])));
  const isLate = avgDaysLate !== null && avgDaysLate > cfg.latenessThresholdDays;
  const latenessBonusPct = isLate ? Math.max(0, Math.round(cfg.latenessBonusPct)) : 0;
  const pct = Math.min(100, Math.max(0, basePct + latenessBonusPct));
  const tierLabel = TIER_LABELS[tierKey];
  const reason =
    isLate && avgDaysLate !== null
      ? `${tierLabel} (${basePct}% base) + ${latenessBonusPct}% for averaging ${Math.round(avgDaysLate)} days late (> ${cfg.latenessThresholdDays} days), capped at ${pct}%.`
      : `${tierLabel} (${basePct}% upfront).`;

  return {
    pct,
    basePct,
    latenessBonusPct,
    avgDaysLate,
    reason,
  };
}

export interface OutreachSuggestion {
  id: string;
  kind: "quiet_client" | "open_lead";
  name: string;
  subtitle: string;
  score: number | null;
  daysQuiet: number | null;
  draft: string;
  clientId?: string;
  leadId?: string;
}

export function computeWarmOutreach(
  data: WorkspaceData,
  ranked: ClientView[],
  now: Date,
  limit = 5,
): OutreachSuggestion[] {
  const quietCandidates: OutreachSuggestion[] = [];
  const projectIdsByClient = new Map<string, Set<string>>();
  for (const p of data.projects) {
    let set = projectIdsByClient.get(p.client_id);
    if (!set) {
      set = new Set<string>();
      projectIdsByClient.set(p.client_id, set);
    }
    set.add(p.id);
  }

  for (const v of ranked) {
    if (v.client.status === "archived" || v.score === null || v.score < 75) continue;
    const dates: string[] = [];
    for (const i of data.interactions) {
      if (i.client_id === v.client.id) dates.push(i.occurred_at.slice(0, 10));
    }
    for (const inv of data.invoices) {
      if (inv.client_id === v.client.id) dates.push(inv.issue_date.slice(0, 10));
    }
    for (const p of data.projects) {
      if (p.client_id === v.client.id && p.start_date) dates.push(p.start_date.slice(0, 10));
    }
    if (dates.length === 0) continue;
    dates.sort();
    const latest = dates[dates.length - 1]!;
    const daysQuiet = differenceInCalendarDays(now, parseISO(latest));
    if (daysQuiet < 60) continue;

    const firstName = v.client.contact_name?.split(" ")[0] || "there";
    quietCandidates.push({
      id: `client:${v.client.id}`,
      kind: "quiet_client",
      name: v.client.name,
      subtitle: `Score ${Math.round(v.score)} · quiet ${daysQuiet} days`,
      score: v.score,
      daysQuiet,
      clientId: v.client.id,
      draft: `Hi ${firstName},\n\nHope things are going well at ${v.client.name}. It has been a little while since our last project together, and I have some availability opening up over the next few weeks.\n\nIs there anything coming up where an extra pair of hands would help?\n\nBest,`,
    });
  }

  quietCandidates.sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || (b.daysQuiet ?? 0) - (a.daysQuiet ?? 0));

  const openLeads = data.leads
    .filter((l) => l.stage === "new" || l.stage === "quote_due" || l.stage === "quoted")
    .slice()
    .sort((a, b) => {
      const aStart = a.expected_start ?? "9999-12-31";
      const bStart = b.expected_start ?? "9999-12-31";
      if (aStart !== bStart) return aStart.localeCompare(bStart);
      return (b.est_value ?? 0) - (a.est_value ?? 0);
    })
    .map<OutreachSuggestion>((lead) => ({
      id: `lead:${lead.id}`,
      kind: "open_lead",
      name: lead.company ? `${lead.name} (${lead.company})` : lead.name,
      subtitle: `Open lead · ${lead.stage.replace("_", " ")} (${lead.probability}%)`,
      score: null,
      daysQuiet: null,
      leadId: lead.id,
      draft: `Hi,\n\nFollowing up on ${lead.name}${lead.company ? ` for ${lead.company}` : ""}. Let me know if you have any questions or would like to lock in dates on the schedule.\n\nBest,`,
    }));

  return [...quietCandidates, ...openLeads].slice(0, Math.max(0, limit));
}
