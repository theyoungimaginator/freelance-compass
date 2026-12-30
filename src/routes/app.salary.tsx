import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, ChevronDown, Info } from "lucide-react";
import { useMemo } from "react";
import { EmptyState, Page, Panel, Stat, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { detectPaymentCurrencies } from "@/lib/action-queue";
import { useLocalExt } from "@/lib/local-ext";
import { fromMinor, formatMinor } from "@/lib/money";
import { computeSalaryPlan, SALARY_DISCLAIMER } from "@/lib/salary";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/salary")({
  head: () => ({ meta: [{ title: "Salary · ClientRank" }] }),
  component: () => (
    <Page title="Salary" description="Turn uneven client payments into a steady monthly paycheck.">
      <WorkspaceGate>{(data) => <Salary data={data} />}</WorkspaceGate>
    </Page>
  ),
});

function Salary({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const ext = useLocalExt(data.workspace.id);
  const now = useMemo(() => new Date(), []);
  const plan = useMemo(() => computeSalaryPlan(data, now), [data, now]);
  const currencyInfo = useMemo(() => detectPaymentCurrencies(data, ext), [data, ext]);
  const currency = plan.currency;
  const s = data.salary_settings[0];
  const fmt = (minor: number) => formatMinor(minor, currency, { decimals: false });

  const save = (changes: Partial<{ tax_rate_pct: number; monthly_expenses: number; buffer_balance: number; buffer_target_months: number }>) => {
    db.saveSettings("salary_settings", {
      monthly_salary: fromMinor(plan.salaryMinor, currency),
      tax_rate_pct: changes.tax_rate_pct ?? (s?.tax_rate_pct ?? 25),
      monthly_expenses: changes.monthly_expenses ?? (s?.monthly_expenses ?? 0),
      buffer_balance: changes.buffer_balance ?? (s?.buffer_balance ?? 0),
      buffer_target_months: changes.buffer_target_months ?? (s?.buffer_target_months ?? 3),
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <Info className="size-3.5 shrink-0" aria-hidden="true" />
          {SALARY_DISCLAIMER}
        </span>
        {plan.isEarlyEstimate ? (
          <span className="rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-xs font-medium text-warn">
            Early estimate ({plan.monthsOfData}/3 mo)
          </span>
        ) : null}
      </div>

      {currencyInfo.mixed ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2.5 text-xs text-warn">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">Multiple payment currencies detected ({currencyInfo.currencies.join(", ")})</p>
            <p className="mt-0.5 text-warn/90">
              Salary calculations currently treat recorded payment numbers in your workspace currency ({currencyInfo.workspaceCurrency}) without live FX conversion. Verify amounts before relying on this estimate.
            </p>
          </div>
        </div>
      ) : null}

      {/* Separated core buckets: Cash received, Unpaid excluded, Buffer, Safe to spend */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Cash received (this mo)"
          value={fmt(plan.receivedThisMonthMinor)}
          note="Paid payments only"
          tone={plan.receivedThisMonthMinor > 0 ? "good" : undefined}
        />
        <Stat
          label="Unpaid excluded"
          value={fmt(plan.unpaidExcludedMinor)}
          note="Sent invoices never count"
        />
        <Stat
          label="Buffer"
          value={fmt(plan.bufferBalanceMinor)}
          note={`Target ${fmt(plan.bufferTargetMinor)} · ${plan.runwayMonths} mo runway`}
          tone={plan.runwayMonths >= plan.runwayTargetMonths ? "good" : plan.runwayMonths < 1.5 ? "bad" : "warn"}
        />
        <Stat
          label="Safe to spend"
          value={fmt(plan.safeToSpendMinor)}
          note={`Suggested pay: ${fmt(plan.salaryMinor)}/mo`}
          tone={plan.safeToSpendMinor > 0 ? "good" : undefined}
        />
      </div>

      <Panel title="Suggested monthly salary & formula disclosure">
        <div className="space-y-3 p-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="text-xs text-muted-foreground">Suggested monthly salary (based on received payments)</p>
              <p className="num text-2xl font-medium">{fmt(plan.salaryMinor)}</p>
            </div>
            <span className="rounded border bg-secondary px-2 py-0.5 text-xs text-muted-foreground">
              {plan.limitedBy === "buffer"
                ? "Capped by buffer"
                : plan.limitedBy === "income"
                  ? "Set by 6-mo avg net"
                  : plan.limitedBy === "both"
                    ? "Income and buffer match"
                    : "No payments yet"}
            </span>
          </div>

          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Why it changed</p>
            <p className="text-sm">{plan.whyItChanged}</p>
          </div>

          <div className="grid gap-3 border-t pt-3 sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">Cash received avg (net/mo)</p>
              <p className="num text-base font-medium">{fmt(plan.avgNetMonthlyMinor)}</p>
              <p className="text-[11px] text-muted-foreground">After {plan.taxRatePct}% tax &amp; expenses</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Buffer ÷ {plan.runwayTargetMonths} runway mo</p>
              <p className="num text-base font-medium">{fmt(plan.bufferCapMinor)}</p>
              <p className="text-[11px] text-muted-foreground">User-entered balance</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Unpaid invoices excluded</p>
              <p className="num text-base font-medium text-muted-foreground">{fmt(plan.unpaidExcludedMinor)}</p>
              <p className="text-[11px] text-muted-foreground">Excluded until paid</p>
            </div>
          </div>

          <details className="rounded-md border bg-secondary/30 px-3 py-2 text-xs">
            <summary className="flex cursor-pointer items-center justify-between font-medium text-foreground">
              <span>Exact formula disclosure</span>
              <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
            </summary>
            <div className="mt-2 space-y-1.5 text-muted-foreground">
              <p>
                <span className="font-medium text-foreground">Monthly net income</span> = Cash received (payments only) − Tax set-aside ({plan.taxRatePct}%) − Business expenses ({fmt(plan.monthlyExpensesMinor)}/mo)
              </p>
              <p>
                <span className="font-medium text-foreground">Suggested monthly salary</span> = min(avg monthly net over active window [{fmt(plan.avgNetMonthlyMinor)}], Buffer ÷ {plan.runwayTargetMonths} runway months [{fmt(plan.bufferCapMinor)}]) = <span className="num font-medium text-foreground">{fmt(plan.salaryMinor)}</span>
              </p>
              <p>
                <span className="font-medium text-foreground">Safe to spend</span> = min(Suggested monthly salary [{fmt(plan.salaryMinor)}], Tracked buffer [{fmt(plan.bufferBalanceMinor)}]) = <span className="num font-medium text-foreground">{fmt(plan.safeToSpendMinor)}</span>
              </p>
              <p>
                <span className="font-medium text-foreground">Runway</span> = Tracked buffer ({fmt(plan.bufferBalanceMinor)}) ÷ (Salary + Expenses [{fmt(plan.salaryMinor + plan.monthlyExpensesMinor)}]) = <span className="num font-medium text-foreground">{plan.runwayMonths} mo</span>
              </p>
              <p>
                Unpaid, draft, and void invoices ({fmt(plan.unpaidExcludedMinor)} sent &amp; unpaid) are strictly excluded from cash received. Tracked buffer is a manual planning figure — ClientRank never connects to your bank or moves money.
              </p>
            </div>
          </details>
        </div>
      </Panel>

      <Panel title="This month cash flow">
        <dl className="grid grid-cols-2 gap-y-2 p-3 sm:max-w-md">
          <dt className="text-muted-foreground">Cash received (payments only)</dt>
          <dd className="num text-right font-medium">{fmt(plan.receivedThisMonthMinor)}</dd>
          <dt className="text-muted-foreground">Tax set-aside ({plan.taxRatePct}%)</dt>
          <dd className="num text-right">−{fmt(plan.taxThisMonthMinor)}</dd>
          <dt className="text-muted-foreground">Business expenses</dt>
          <dd className="num text-right">−{fmt(plan.monthlyExpensesMinor)}</dd>
          <dt className="border-t pt-2 font-medium">Net available</dt>
          <dd className="num border-t pt-2 text-right font-medium">{fmt(plan.availableThisMonthMinor)}</dd>
          <dt className="text-muted-foreground">
            {plan.shortfallThisMonthMinor > 0 ? "Draw from buffer" : "Added to buffer"}
          </dt>
          <dd className={plan.shortfallThisMonthMinor > 0 ? "num text-right text-warn" : "num text-right text-primary"}>
            {plan.shortfallThisMonthMinor > 0 ? `−${fmt(plan.shortfallThisMonthMinor)}` : `+${fmt(plan.surplusThisMonthMinor)}`}
          </dd>
        </dl>
      </Panel>

      <Panel title="Last 6 months received">
        {plan.monthsOfData === 0 ? (
          <EmptyState
            title="No payments recorded yet"
            body="Mark an invoice as paid to start tracking real cash received. Unpaid and sent invoices never count toward your salary."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/app/invoices">Go to invoices</Link>
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[34rem] text-left">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Month</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Cash received</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Tax</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Expenses</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">Net</th>
                  <th scope="col" className="px-3 py-2 text-right font-medium">In avg</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {plan.history.map((m) => (
                  <tr key={m.month} className={m.includedInAverage ? "" : "text-muted-foreground"}>
                    <td className="px-3 py-2 font-medium">{m.label}</td>
                    <td className="num px-3 py-2 text-right">{fmt(m.receivedMinor)}</td>
                    <td className="num px-3 py-2 text-right">{fmt(m.taxMinor)}</td>
                    <td className="num px-3 py-2 text-right">{fmt(m.expensesMinor)}</td>
                    <td className="num px-3 py-2 text-right font-medium">{fmt(m.netMinor)}</td>
                    <td className="px-3 py-2 text-right text-xs">{m.includedInAverage ? "Yes" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Salary settings">
        <div className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="sal-tax">Tax set-aside (%)</Label>
            <CommitInput
              id="sal-tax"
              type="number"
              min={0}
              max={100}
              step="any"
              value={s?.tax_rate_pct ?? 25}
              onCommit={(v) => save({ tax_rate_pct: toNumber(v, s?.tax_rate_pct ?? 25, 100) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sal-exp">Monthly expenses ({currency})</Label>
            <CommitInput
              id="sal-exp"
              type="number"
              min={0}
              step="any"
              value={s?.monthly_expenses ?? 0}
              onCommit={(v) => save({ monthly_expenses: toNumber(v, s?.monthly_expenses ?? 0) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sal-buf">Tracked buffer ({currency})</Label>
            <CommitInput
              id="sal-buf"
              type="number"
              min={0}
              step="any"
              value={s?.buffer_balance ?? 0}
              onCommit={(v) => save({ buffer_balance: toNumber(v, s?.buffer_balance ?? 0) })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sal-runway">Runway months</Label>
            <CommitInput
              id="sal-runway"
              type="number"
              min={1}
              max={24}
              step={1}
              value={s?.buffer_target_months ?? 3}
              onCommit={(v) => save({ buffer_target_months: Math.max(1, Math.round(toNumber(v, s?.buffer_target_months ?? 3, 24))) })}
            />
          </div>
        </div>
      </Panel>
    </div>
  );
}
