import { createFileRoute, Link } from "@tanstack/react-router";
import { Info } from "lucide-react";
import { useMemo } from "react";
import { EmptyState, Page, Panel, Stat, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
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
  const now = useMemo(() => new Date(), []);
  const plan = useMemo(() => computeSalaryPlan(data, now), [data, now]);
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

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Monthly salary"
          value={fmt(plan.salaryMinor)}
          note={plan.limitedBy === "buffer" ? "Capped by buffer" : plan.limitedBy === "income" ? "Based on 6-mo avg net" : "No payments yet"}
          tone={plan.salaryMinor > 0 ? "good" : undefined}
        />
        <Stat
          label="Safe to spend"
          value={fmt(plan.safeToSpendMinor)}
          note="This month from buffer"
        />
        <Stat
          label="Buffer balance"
          value={fmt(plan.bufferBalanceMinor)}
          note={`Target ${fmt(plan.bufferTargetMinor)}`}
        />
        <Stat
          label="Runway"
          value={`${plan.runwayMonths} mo`}
          note={`Goal: ${plan.runwayTargetMonths} mo`}
          tone={plan.runwayMonths >= plan.runwayTargetMonths ? "good" : plan.runwayMonths < 1.5 ? "bad" : "warn"}
        />
      </div>

      <Panel title="Why it changed">
        <div className="space-y-3 p-3">
          <p>{plan.whyItChanged}</p>
          <div className="grid gap-3 border-t pt-3 sm:grid-cols-3">
            <div>
              <p className="text-xs text-muted-foreground">6-month avg net income</p>
              <p className="num text-base font-medium">{fmt(plan.avgNetMonthlyMinor)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Buffer ÷ {plan.runwayTargetMonths} runway months</p>
              <p className="num text-base font-medium">{fmt(plan.bufferCapMinor)}</p>
            </div>
            <div>
              <p className="text-xs text-muted-foreground">Unpaid invoices excluded</p>
              <p className="num text-base font-medium text-muted-foreground">{fmt(plan.unpaidExcludedMinor)}</p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground">
            Formula: lower of average net monthly income (after tax and expenses) and tracked buffer divided by runway months. Only recorded payments count — unpaid invoices never count.
          </p>
        </div>
      </Panel>

      <Panel title="This month cash flow">
        <dl className="grid grid-cols-2 gap-y-2 p-3 sm:max-w-md">
          <dt className="text-muted-foreground">Received (payments only)</dt>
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
                  <th scope="col" className="px-3 py-2 text-right font-medium">Received</th>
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
