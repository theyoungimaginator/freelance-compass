import { AlertCircle, Percent } from "lucide-react";
import { Button } from "@/components/ui/button";
import { adviseDeposit, type DepositRuleConfig } from "@/lib/advice";
import { formatMinor } from "@/lib/money";
import { headacheMultiplier, type Tier } from "@/lib/score";

export function HeadacheTaxNotice({
  clientName,
  score,
  multiplier: multiplierProp,
  baseAmountCents,
  currency = "USD",
  onApply,
}: {
  clientName?: string | undefined;
  score: number | null;
  multiplier?: number | null | undefined;
  baseAmountCents?: number | undefined;
  currency?: string | undefined;
  onApply?: ((multiplier: number) => void) | undefined;
}) {
  const multiplier = multiplierProp ?? headacheMultiplier(score);
  if (score === null || multiplier === null || multiplier <= 1) return null;

  const pctIncrease = Math.round((multiplier - 1) * 100);
  const adjustedCents =
    baseAmountCents !== undefined && baseAmountCents > 0 ? Math.round(baseAmountCents * multiplier) : null;

  return (
    <div
      role="status"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-warn/40 bg-warn/10 px-3 py-2 text-xs"
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlertCircle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          <p className="font-medium text-foreground">
            Suggested Headache Tax: <span className="num">{multiplier.toFixed(2)}×</span> (+{pctIncrease}%)
            {clientName ? ` for ${clientName}` : ""}
          </p>
          <p className="text-muted-foreground">
            Score {Math.round(score)} (under 60). Suggestion only, never applied automatically.
            {adjustedCents !== null ? (
              <span>
                {" "}
                Adjusted quote: <span className="num font-medium text-foreground">{formatMinor(adjustedCents, currency)}</span>.
              </span>
            ) : null}
          </p>
        </div>
      </div>
      {onApply ? (
        <Button type="button" variant="outline" size="xs" className="shrink-0" onClick={() => onApply(multiplier)}>
          Apply to price
        </Button>
      ) : null}
    </div>
  );
}

export function DepositAdvisorCard({
  tier,
  avgDaysLate,
  rules,
  baseAmountCents,
  currency = "USD",
  onApply,
}: {
  tier: Tier;
  avgDaysLate: number | null;
  rules?: Partial<DepositRuleConfig> | undefined;
  baseAmountCents?: number | undefined;
  currency?: string | undefined;
  onApply?: ((pct: number) => void) | undefined;
}) {
  const advice = adviseDeposit(tier.key, avgDaysLate, rules);
  const depositCents =
    baseAmountCents !== undefined && baseAmountCents > 0 ? Math.round((baseAmountCents * advice.pct) / 100) : null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-secondary/40 px-3 py-2 text-xs">
      <div className="flex min-w-0 items-start gap-2">
        <Percent className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          <p className="font-medium text-foreground">
            Suggested deposit: <span className="num">{advice.pct}% upfront</span>
            {depositCents !== null ? (
              <span className="num text-muted-foreground"> ({formatMinor(depositCents, currency)})</span>
            ) : null}
          </p>
          <p className="text-muted-foreground">{advice.reason}</p>
        </div>
      </div>
      {onApply ? (
        <Button type="button" variant="outline" size="xs" className="shrink-0" onClick={() => onApply(advice.pct)}>
          Apply deposit
        </Button>
      ) : null}
    </div>
  );
}
