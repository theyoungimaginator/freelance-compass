// Inline Headache Tax & Deposit Advisor callout — docs/SPEC.md sections 3d & 4.
// Suggestions only: nothing is applied automatically until the user clicks Accept.
import { Settings2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  DEFAULT_DEPOSIT_SETTINGS,
  depositAdvice,
  headacheTaxAdvice,
  loadDepositSettings,
  saveDepositSettings,
  type DepositSettings,
} from "@/lib/advisors";
import type { Tier } from "@/lib/score";
import { cn } from "@/lib/utils";

export function AdvisorCallout({
  score,
  tier,
  avgDaysLate,
  compact = false,
  onAcceptDeposit,
  className,
}: {
  score: number | null;
  tier: Tier;
  avgDaysLate: number | null;
  compact?: boolean;
  onAcceptDeposit?: (percentage: number, reason: string) => void;
  className?: string;
}) {
  const [settings, setSettings] = useState<DepositSettings>(DEFAULT_DEPOSIT_SETTINGS);
  const [draft, setDraft] = useState<DepositSettings>(DEFAULT_DEPOSIT_SETTINGS);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const loaded = loadDepositSettings();
    setSettings(loaded);
    setDraft(loaded);
  }, []);

  const tax = headacheTaxAdvice(score);
  const deposit = depositAdvice({
    tierKey: tier.key,
    tierLabel: tier.label,
    avgDaysLate,
    settings,
  });

  const saveSettings = () => {
    const saved = saveDepositSettings(draft);
    setSettings(saved);
    setDraft(saved);
    setOpen(false);
    toast.success("Deposit rules updated", { description: "Saved locally in this browser." });
  };

  if (compact) {
    return (
      <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground", className)}>
        <span>
          Suggested deposit: <span className="num font-medium text-foreground">{deposit.percentage}%</span>
          <span className="ml-1">({deposit.reason})</span>
        </span>
        {tax.applies && tax.multiplier !== null ? (
          <span>
            Headache Tax: <span className="num font-medium text-warn">{tax.multiplier.toFixed(2)}×</span>
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className={cn("space-y-3 border-t px-3 py-3 text-sm", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Advisors · suggestion only
        </span>
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (next) setDraft(settings);
          }}
        >
          <PopoverTrigger asChild>
            <Button variant="ghost" size="xs">
              <Settings2 /> Edit rules
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72 space-y-3">
            <div className="text-xs font-medium">Deposit advisor rules (%)</div>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ["keep", "Keep & grow"],
                  ["improve", "Improve"],
                  ["raise", "Raise price"],
                  ["let_go", "Let go"],
                  ["none", "New client"],
                  ["lateAddPct", "Late surcharge"],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="space-y-1">
                  <Label htmlFor={`dep-${key}`} className="text-xs">
                    {label}
                  </Label>
                  <Input
                    id={`dep-${key}`}
                    type="number"
                    min={0}
                    max={100}
                    className="h-8 num"
                    value={draft[key]}
                    onChange={(e) => setDraft({ ...draft, [key]: Number(e.target.value) })}
                  />
                </div>
              ))}
            </div>
            <div className="space-y-1">
              <Label htmlFor="dep-threshold" className="text-xs">
                Late threshold (days)
              </Label>
              <Input
                id="dep-threshold"
                type="number"
                min={0}
                max={365}
                className="h-8 num"
                value={draft.lateThresholdDays}
                onChange={(e) => setDraft({ ...draft, lateThresholdDays: Number(e.target.value) })}
              />
            </div>
            <div className="flex items-center justify-between gap-2 pt-1">
              <Button variant="ghost" size="xs" onClick={() => setDraft(DEFAULT_DEPOSIT_SETTINGS)}>
                Reset defaults
              </Button>
              <Button size="xs" onClick={saveSettings}>
                Save rules
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">Headache Tax</span>
            <span className={cn("num text-sm font-medium", tax.applies && "text-warn")}>
              {tax.multiplier === null ? "—" : `${tax.multiplier.toFixed(2)}×`}
              {tax.applies ? ` (+${tax.percentageIncrease}%)` : ""}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{tax.reason}</p>
        </div>

        <div className="space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs text-muted-foreground">Deposit advisor</span>
            <span className="num text-sm font-medium">{deposit.percentage}% upfront</span>
          </div>
          <p className="text-xs text-muted-foreground">{deposit.reason}</p>
          {onAcceptDeposit ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              className="mt-1"
              onClick={() => onAcceptDeposit(deposit.percentage, deposit.reason)}
            >
              Accept {deposit.percentage}% deposit note
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
