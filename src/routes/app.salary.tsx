import { createFileRoute } from "@tanstack/react-router";
import { format } from "date-fns";
import { Bar, Page, Panel, Stat, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Label } from "@/components/ui/label";
import { useInsights } from "@/hooks/use-insights";
import { money } from "@/lib/format";
import { computeSalary } from "@/lib/metrics";
import { useDb } from "@/lib/store";
import type { SalarySettings, WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/salary")({
  head: () => ({ meta: [{ title: "Salary · ClientRank" }] }),
  component: () => (
    <Page title="Salary" description="Pay yourself a steady amount, whatever the month brought in.">
      <WorkspaceGate>{(data) => <Salary data={data} />}</WorkspaceGate>
    </Page>
  ),
});

type Values = Omit<SalarySettings, "id" | "workspace_id">;
const FIELDS: { key: keyof Values; label: string; max: number }[] = [
  { key: "monthly_salary", label: "Salary you pay yourself (monthly)", max: 1_000_000 },
  { key: "monthly_expenses", label: "Business costs (monthly)", max: 1_000_000 },
  { key: "tax_rate_pct", label: "Set aside for tax (%)", max: 100 },
  { key: "buffer_balance", label: "Buffer balance today", max: 100_000_000 },
  { key: "buffer_target_months", label: "Buffer target (months)", max: 36 },
];

function Salary({ data }: { data: WorkspaceData }) {
  const { invoices, now } = useInsights(data);
  const db = useDb();
  const s = computeSalary(data, invoices, now);
  const row = data.salary_settings[0];
  const values: Values = {
    monthly_salary: row?.monthly_salary ?? 0,
    tax_rate_pct: row?.tax_rate_pct ?? 25,
    monthly_expenses: row?.monthly_expenses ?? 0,
    buffer_balance: row?.buffer_balance ?? 0,
    buffer_target_months: row?.buffer_target_months ?? 3,
  };
  const unset = values.monthly_salary === 0 && values.monthly_expenses === 0;
  const lines: [string, number, boolean][] = [
    [`Received in ${format(now, "MMMM")}`, s.received, false],
    [`Set aside for tax (${values.tax_rate_pct}%)`, -s.tax, false],
    ["Business costs", -s.expenses, false],
    ["Left after tax and costs", s.available, true],
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat
          label="Safe to spend this month"
          value={money(s.safeToSpend)}
          note={s.shortfall > 0 ? `${money(s.shortfall)} short of your salary: take it from the buffer` : s.surplus > 0 ? `Plus ${money(s.surplus)} surplus to move into the buffer` : "Exactly your salary"}
          tone={s.shortfall > 0 ? "warn" : "good"}
        />
        <Stat label="Buffer" value={money(s.buffer)} note={`Target ${money(s.bufferTarget)}`} />
        <Stat
          label="Runway"
          value={`${s.runwayMonths.toFixed(1)} months`}
          note="Buffer ÷ (salary + costs)"
          tone={unset ? undefined : s.runwayMonths < 1 ? "bad" : s.runwayMonths < values.buffer_target_months ? "warn" : "good"}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="How this month adds up">
          {unset ? <p className="border-b px-3 py-2 text-muted-foreground">Enter your salary and costs to see what is safe to spend.</p> : null}
          <dl className="divide-y">
            {lines.map(([label, amount, strong]) => (
              <div key={label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-3 py-2">
                <dt className={strong ? "font-medium" : "text-muted-foreground"}>{label}</dt>
                <dd className={strong ? "num font-medium" : "num"}>{money(amount)}</dd>
              </div>
            ))}
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-3 py-2">
              <dt className="text-muted-foreground">Still expected this month (unpaid invoices due)</dt>
              <dd className="num text-muted-foreground">{money(s.expected)}</dd>
            </div>
          </dl>
          <div className="border-t px-3 py-3">
            <div className="mb-1.5 flex justify-between text-xs text-muted-foreground">
              <span>Buffer against target</span>
              <span className="num">{s.bufferTarget > 0 ? Math.round((s.buffer / s.bufferTarget) * 100) : 0}%</span>
            </div>
            <Bar value={s.buffer} max={s.bufferTarget} tone={s.buffer < s.bufferTarget ? "warn" : undefined} />
          </div>
        </Panel>

        <Panel title="Your numbers">
          <div className="grid gap-3 p-3 sm:grid-cols-2">
            {FIELDS.map((f) => (
              <div key={f.key} className="space-y-1.5">
                <Label htmlFor={`sal-${f.key}`}>{f.label}</Label>
                <CommitInput
                  id={`sal-${f.key}`}
                  type="number"
                  min={0}
                  max={f.max}
                  step="any"
                  value={values[f.key]}
                  onCommit={(v) => db.saveSettings("salary_settings", { ...values, [f.key]: toNumber(v, values[f.key], f.max) })}
                />
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
