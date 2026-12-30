import { Link, createFileRoute } from "@tanstack/react-router";
import { addDays, parseISO, startOfWeek } from "date-fns";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileWarning,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, Page, Panel, Stat, TierBadge, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useInsights } from "@/hooks/use-insights";
import { setToolsFlag, useToolsFlag } from "@/lib/flags";
import { day, hours, isoDate, money, money2 } from "@/lib/format";
import {
  getPrivateBurnout,
  getPublicCaseStudy,
  savePrivateBurnout,
  savePublicCaseStudy,
  updateLocalExt,
  useLocalExt,
  type BurnoutEntry,
} from "@/lib/local-ext";
import type { computeInsights, rankClients } from "@/lib/metrics";
import { useDb } from "@/lib/store";
import {
  analyzeContractText,
  assessBurnout,
  buildCaseStudyDraft,
  buildWeeklyWorkloadFromData,
  canPublishCaseStudy,
  draftPriceRiseNotice,
  extractContractFileText,
  findCheapestRoute,
  paymentFeesFromRows,
  planIncomeGoal,
  planVacation,
  publishCaseStudy,
  recordClientApproval,
  requestClientApproval,
  simulatePriceRise,
  stripPrivateText,
  summarizePaymentFees,
  unpublishCaseStudy,
  type CaseStudyDraft,
  type DeadlineItem,
  type FeeRoute,
} from "@/lib/tools";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/tools")({
  head: () => ({ meta: [{ title: "Tools · ClientRank" }] }),
  component: ToolsPage,
});

function ToolsPage() {
  const enabled = useToolsFlag();

  if (!enabled) {
    return (
      <Page title="Tools" description="Optional planning and review utilities.">
        <Panel>
          <EmptyState
            title="Tools preview is turned off"
            body="Enable the Tools preview toggle in Settings to explore Contract Reader, Fee Leak Finder, Income Goal Planner, Price-Rise Planner, Vacation Mode, Burnout Meter, and Case Study Builder."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button size="sm" onClick={() => setToolsFlag(true)}>
                  Enable in this browser
                </Button>
                <Button variant="outline" size="sm" asChild>
                  <Link to="/app/settings">Go to Settings</Link>
                </Button>
              </div>
            }
          />
        </Panel>
      </Page>
    );
  }

  return (
    <Page
      title="Tools"
      description="Seven deterministic calculators and review helpers. Drafts never send or modify contracts automatically."
    >
      <WorkspaceGate>{(data) => <ToolsWorkspace data={data} />}</WorkspaceGate>
    </Page>
  );
}

function copyText(text: string, label = "Copied to clipboard") {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    void navigator.clipboard
      .writeText(text)
      .then(() => toast.success(label))
      .catch(() => toast.error("Could not copy automatically. Select and copy manually."));
  } else {
    toast.info("Clipboard unavailable in this browser. Select and copy manually.");
  }
}

function CopyButton({ text, label = "Copy draft" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        copyText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? "Copied" : label}
    </Button>
  );
}

function ToolsWorkspace({ data }: { data: WorkspaceData }) {
  const { ranked, now, projects, clients, invoices, weeks, capacity } = useInsights(data);
  const insights = { projects, clients, invoices, weeks, capacity };

  return (
    <Tabs defaultValue="fees" className="min-w-0 space-y-4">
      <div className="max-w-full overflow-x-auto pb-1">
        <TabsList className="inline-flex h-auto min-w-max flex-nowrap gap-1 p-1">
          <TabsTrigger value="fees" className="text-xs sm:text-sm">
            Fee leaks
          </TabsTrigger>
          <TabsTrigger value="goals" className="text-xs sm:text-sm">
            Income goal
          </TabsTrigger>
          <TabsTrigger value="price-rise" className="text-xs sm:text-sm">
            Price rise
          </TabsTrigger>
          <TabsTrigger value="vacation" className="text-xs sm:text-sm">
            Vacation
          </TabsTrigger>
          <TabsTrigger value="contract" className="text-xs sm:text-sm">
            Contract check
          </TabsTrigger>
          <TabsTrigger value="burnout" className="text-xs sm:text-sm">
            Burnout meter
          </TabsTrigger>
          <TabsTrigger value="case-study" className="text-xs sm:text-sm">
            Case studies
          </TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="fees" className="min-w-0">
        <FeeLeakTool data={data} />
      </TabsContent>
      <TabsContent value="goals" className="min-w-0">
        <IncomeGoalTool data={data} insights={insights} now={now} />
      </TabsContent>
      <TabsContent value="price-rise" className="min-w-0">
        <PriceRiseTool data={data} ranked={ranked} />
      </TabsContent>
      <TabsContent value="vacation" className="min-w-0">
        <VacationTool data={data} insights={insights} now={now} />
      </TabsContent>
      <TabsContent value="contract" className="min-w-0">
        <ContractReaderTool data={data} />
      </TabsContent>
      <TabsContent value="burnout" className="min-w-0">
        <BurnoutTool data={data} now={now} />
      </TabsContent>
      <TabsContent value="case-study" className="min-w-0">
        <CaseStudyTool data={data} insights={insights} />
      </TabsContent>
    </Tabs>
  );
}

// ---------------------------------------------------------------------------
// 1. Fee Leak Finder (SPEC 3g)
// ---------------------------------------------------------------------------

function FeeLeakTool({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const storageKey = `clientrank.tools.feeRoutes.${data.workspace.id}`;
  // Route rate presets stay in localStorage because payment_fees stores incurred fee rows only.
  // Optional Lovable/Supabase setup: add a fee_routes table later to sync across devices.
  const [routes, setRoutes] = useState<FeeRoute[]>([]);
  const [compareAmount, setCompareAmount] = useState("2500");

  const [newRouteName, setNewRouteName] = useState("");
  const [platformPct, setPlatformPct] = useState("0");
  const [processorPct, setProcessorPct] = useState("0");
  const [processorFixed, setProcessorFixed] = useState("0");
  const [transferFixed, setTransferFixed] = useState("0");
  const [fxPct, setFxPct] = useState("0");

  const [feeProvider, setFeeProvider] = useState("");
  const [feeAmount, setFeeAmount] = useState("");
  const [feeDate, setFeeDate] = useState(isoDate(new Date()));
  const [feePaymentId, setFeePaymentId] = useState("");

  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as FeeRoute[];
        if (Array.isArray(parsed)) setRoutes(parsed);
      }
    } catch {
      // Ignore corrupt localStorage entries.
    }
  }, [storageKey]);

  const saveRoutes = (next: FeeRoute[]) => {
    setRoutes(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors.
    }
  };

  const addRoute = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newRouteName.trim();
    if (!name) {
      toast.error("Enter a route name (e.g. Direct bank transfer).");
      return;
    }
    const route: FeeRoute = {
      id: crypto.randomUUID(),
      name,
      platformPct: Number(platformPct) || 0,
      platformFixed: 0,
      processorPct: Number(processorPct) || 0,
      processorFixed: Number(processorFixed) || 0,
      transferFixed: Number(transferFixed) || 0,
      fxPct: Number(fxPct) || 0,
    };
    saveRoutes([...routes, route]);
    setNewRouteName("");
    toast.success("Payment route added");
  };

  const addFeeRow = (e: React.FormEvent) => {
    e.preventDefault();
    const provider = feeProvider.trim();
    const amount = Number(feeAmount);
    if (!provider || !Number.isFinite(amount) || amount < 0) {
      toast.error("Enter a provider/route label and a non-negative fee amount.");
      return;
    }
    db.insert("payment_fees", {
      provider,
      amount,
      incurred_on: feeDate,
      payment_id: feePaymentId || null,
    });
    setFeeProvider("");
    setFeeAmount("");
    toast.success("Fee recorded");
  };

  const records = useMemo(() => paymentFeesFromRows(data.payment_fees), [data.payment_fees]);
  const summary = useMemo(
    () => summarizePaymentFees(records, data.clients, data.payments, data.invoices),
    [records, data.clients, data.payments, data.invoices],
  );
  const comparison = useMemo(
    () => findCheapestRoute(routes, Number(compareAmount) || 0),
    [routes, compareAmount],
  );

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat
          label="Total fees recorded"
          value={money2(summary.totalLost, currency)}
          tone={summary.totalLost > 0 ? "warn" : undefined}
        />
        <Stat label="Avg lost per month" value={money2(summary.avgMonthlyLost, currency)} />
        <Stat
          label="Cheapest route fee"
          value={comparison.cheapest ? money2(comparison.cheapest.totalFee, currency) : "—"}
          note={comparison.cheapest ? comparison.cheapest.routeName : "Add routes below"}
          tone={comparison.cheapest ? "good" : undefined}
        />
      </div>

      <Panel title="Compare your payment routes" aside="Enter your own rates — no prices hardcoded">
        <div className="min-w-0 space-y-4 p-3">
          <div className="max-w-xs space-y-1.5">
            <Label htmlFor="fee-compare-amt">Payment amount to compare ({currency})</Label>
            <Input
              id="fee-compare-amt"
              type="number"
              min={0}
              step="10"
              value={compareAmount}
              onChange={(e) => setCompareAmount(e.target.value)}
            />
          </div>

          {comparison.ranked.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No payment routes configured yet. Add two or more routes with your actual fee rates to
              find the cheapest option.
            </p>
          ) : (
            <div className="max-w-full overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Route</th>
                    <th className="py-2 pr-3 text-right font-medium">Platform</th>
                    <th className="py-2 pr-3 text-right font-medium">Processor</th>
                    <th className="py-2 pr-3 text-right font-medium">Transfer</th>
                    <th className="py-2 pr-3 text-right font-medium">FX</th>
                    <th className="py-2 pr-3 text-right font-medium">Total fee</th>
                    <th className="py-2 pr-3 text-right font-medium">Net</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {comparison.ranked.map((r, idx) => (
                    <tr key={r.routeId}>
                      <td className="py-2 pr-3 font-medium">
                        {r.routeName}{" "}
                        {idx === 0 ? (
                          <span className="ml-1 rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[0.6875rem] font-medium text-primary">
                            Cheapest
                          </span>
                        ) : null}
                      </td>
                      <td className="num py-2 pr-3 text-right text-muted-foreground">
                        {money2(r.platformFee, currency)}
                      </td>
                      <td className="num py-2 pr-3 text-right text-muted-foreground">
                        {money2(r.processorFee, currency)}
                      </td>
                      <td className="num py-2 pr-3 text-right text-muted-foreground">
                        {money2(r.transferFee, currency)}
                      </td>
                      <td className="num py-2 pr-3 text-right text-muted-foreground">
                        {money2(r.fxFee, currency)}
                      </td>
                      <td className="num py-2 pr-3 text-right font-medium">
                        {money2(r.totalFee, currency)}{" "}
                        <span className="text-xs text-muted-foreground">({r.effectivePct}%)</span>
                      </td>
                      <td className="num py-2 pr-3 text-right">{money2(r.netAmount, currency)}</td>
                      <td className="py-2 text-right">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${r.routeName}`}
                          onClick={() => saveRoutes(routes.filter((x) => x.id !== r.routeId))}
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {comparison.savingsVsWorst > 0 ? (
                <p className="mt-2 text-xs text-muted-foreground">
                  Using{" "}
                  <strong className="text-foreground">{comparison.cheapest?.routeName}</strong>{" "}
                  saves{" "}
                  <strong className="num text-primary">
                    {money2(comparison.savingsVsWorst, currency)}
                  </strong>{" "}
                  vs your priciest route on{" "}
                  <span className="num">{money2(Number(compareAmount) || 0, currency)}</span>.
                </p>
              ) : null}
            </div>
          )}

          <form onSubmit={addRoute} className="grid gap-2 border-t pt-3 sm:grid-cols-6">
            <div className="min-w-0 space-y-1 sm:col-span-2">
              <Label htmlFor="route-name">Route label</Label>
              <Input
                id="route-name"
                placeholder="e.g. Bank transfer"
                value={newRouteName}
                onChange={(e) => setNewRouteName(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="route-plat">Platform %</Label>
              <Input
                id="route-plat"
                type="number"
                step="0.1"
                min={0}
                value={platformPct}
                onChange={(e) => setPlatformPct(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="route-proc">Processor %</Label>
              <Input
                id="route-proc"
                type="number"
                step="0.1"
                min={0}
                value={processorPct}
                onChange={(e) => setProcessorPct(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="route-proc-fix">Proc. fixed ({currency})</Label>
              <Input
                id="route-proc-fix"
                type="number"
                step="0.05"
                min={0}
                value={processorFixed}
                onChange={(e) => setProcessorFixed(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="route-xfer">Transfer ({currency})</Label>
              <Input
                id="route-xfer"
                type="number"
                step="0.5"
                min={0}
                value={transferFixed}
                onChange={(e) => setTransferFixed(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="route-fx">FX %</Label>
              <Input
                id="route-fx"
                type="number"
                step="0.1"
                min={0}
                value={fxPct}
                onChange={(e) => setFxPct(e.target.value)}
              />
            </div>
            <div className="flex items-end sm:col-span-5">
              <Button type="submit" size="sm">
                <Plus /> Add route
              </Button>
            </div>
          </form>
        </div>
      </Panel>

      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <Panel title="Lost by month" className="min-w-0">
          {summary.lostByMonth.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">No fees logged yet.</p>
          ) : (
            <div className="divide-y">
              {summary.lostByMonth.map((m) => (
                <div
                  key={m.month}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <span className="num min-w-0 truncate">{m.month}</span>
                  <span className="num shrink-0 font-medium">{money2(m.total, currency)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Lost by client" className="min-w-0">
          {summary.lostByClient.length === 0 ? (
            <p className="p-3 text-sm text-muted-foreground">
              Link recorded fees to a payment to attribute them per client.
            </p>
          ) : (
            <div className="divide-y">
              {summary.lostByClient.map((c) => (
                <div
                  key={c.clientId}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                >
                  <span className="min-w-0 truncate">{c.clientName}</span>
                  <span className="num shrink-0 font-medium">{money2(c.total, currency)}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      <Panel title="Record payment fee" aside="Saved to payment_fees">
        <form onSubmit={addFeeRow} className="grid gap-2 p-3 sm:grid-cols-4">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="fee-prov">Route / provider</Label>
            <Input
              id="fee-prov"
              placeholder="e.g. Card processor"
              value={feeProvider}
              onChange={(e) => setFeeProvider(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="fee-amt">Fee amount ({currency})</Label>
            <Input
              id="fee-amt"
              type="number"
              step="0.01"
              min={0}
              value={feeAmount}
              onChange={(e) => setFeeAmount(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="fee-date">Date</Label>
            <Input
              id="fee-date"
              type="date"
              value={feeDate}
              onChange={(e) => setFeeDate(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="fee-payment">Payment (optional)</Label>
            <select
              id="fee-payment"
              value={feePaymentId}
              onChange={(e) => setFeePaymentId(e.target.value)}
              className="flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
            >
              <option value="">Unassigned</option>
              {data.payments.map((p) => {
                const inv = data.invoices.find((i) => i.id === p.invoice_id);
                const client = inv ? data.clients.find((c) => c.id === inv.client_id) : undefined;
                return (
                  <option key={p.id} value={p.id}>
                    {client?.name ?? "Client"} · {money(p.amount, currency)} ({p.paid_at})
                  </option>
                );
              })}
            </select>
          </div>
          <div className="sm:col-span-4">
            <Button type="submit" size="sm">
              <Plus /> Log fee
            </Button>
          </div>
        </form>
        {records.length > 0 ? (
          <div className="divide-y border-t">
            {records.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 truncate">
                  <span className="font-medium">{r.provider}</span>{" "}
                  <span className="text-xs text-muted-foreground">{day(r.incurredOn)}</span>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="num">{money2(r.amount, currency)}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`Delete fee ${r.provider}`}
                    onClick={() => db.remove("payment_fees", r.id)}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Income Goal Planner (SPEC 3h)
// ---------------------------------------------------------------------------

function IncomeGoalTool({
  data,
  insights,
  now,
}: {
  data: WorkspaceData;
  insights: ReturnType<typeof computeInsights>;
  now: Date;
}) {
  const db = useDb();
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const savedGoal = data.goals.find((g) => g["kind"] === "monthly_income");
  const initialMonthlyTarget = savedGoal
    ? String(savedGoal["target_amount"] ?? 8000)
    : (() => {
        const annual = data.goals.find((g) => g["kind"] === "annual_income");
        return annual
          ? String(Math.round((Number(annual["target_amount"]) || 96000) / 12))
          : "8000";
      })();

  const recentAvgIncome = useMemo(() => {
    const months = new Map<string, number>();
    for (const p of data.payments) {
      const m = p.paid_at.slice(0, 7);
      months.set(m, (months.get(m) ?? 0) + p.amount);
    }
    const vals = Array.from(months.values());
    return vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
  }, [data.payments]);

  const [monthlyTarget, setMonthlyTarget] = useState(initialMonthlyTarget);
  const [avgIncome, setAvgIncome] = useState(String(recentAvgIncome));
  const [capacity, setCapacity] = useState(String(insights.capacity));
  const [billableWk, setBillableWk] = useState("22");
  const [unpaidWk, setUnpaidWk] = useState("5");
  const [rate, setRate] = useState(String(data.workspace.target_hourly_rate || 95));
  const [avgRetainer, setAvgRetainer] = useState("1500");
  const [avgProject, setAvgProject] = useState("3000");
  const [avgProjectHrs, setAvgProjectHrs] = useState("30");

  const plan = useMemo(
    () =>
      planIncomeGoal({
        monthlyTarget: Number(monthlyTarget) || 0,
        avgMonthlyIncome: Number(avgIncome) || 0,
        weeklyCapacityHours: Number(capacity) || 0,
        currentBillableHoursPerWeek: Number(billableWk) || 0,
        currentUnpaidHoursPerWeek: Number(unpaidWk) || 0,
        currentEffectiveRate: Number(rate) || 0,
        avgRetainerMonthly: Number(avgRetainer) || 0,
        avgProjectValue: Number(avgProject) || 0,
        avgProjectHours: Number(avgProjectHrs) || 0,
      }),
    [
      monthlyTarget,
      avgIncome,
      capacity,
      billableWk,
      unpaidWk,
      rate,
      avgRetainer,
      avgProject,
      avgProjectHrs,
    ],
  );

  const saveGoal = () => {
    const start = isoDate(now).slice(0, 8) + "01";
    const end = isoDate(addDays(parseISO(start), 30));
    const target_amount = Number(monthlyTarget) || 0;
    if (savedGoal) {
      db.update("goals", savedGoal.id, { target_amount, period_start: start, period_end: end });
    } else {
      db.insert("goals", {
        kind: "monthly_income",
        target_amount,
        period_start: start,
        period_end: end,
      });
    }
    toast.success("Monthly income goal saved");
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Monthly target" value={money(plan.monthlyTarget, currency)} />
        <Stat label="Avg monthly income" value={money(plan.avgMonthlyIncome, currency)} />
        <Stat
          label="Monthly gap"
          value={money(plan.monthlyGap, currency)}
          note={plan.monthlyGap > 0 ? `${money(plan.annualGap, currency)} / year` : "On target"}
          tone={plan.monthlyGap > 0 ? "warn" : "good"}
        />
        <Stat
          label="Free weekly capacity"
          value={hours(plan.availableWeeklyHours)}
          note={`${hours(plan.currentTotalWeeklyHours)} of ${hours(plan.weeklyCapacityHours)}`}
          tone={plan.availableWeeklyHours < 0 ? "bad" : undefined}
        />
      </div>

      <Panel
        title="Inputs"
        aside={
          <Button variant="outline" size="sm" onClick={saveGoal}>
            Save goal
          </Button>
        }
      >
        <div className="grid gap-3 p-3 sm:grid-cols-3">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-target">Monthly target ({currency})</Label>
            <Input
              id="goal-target"
              type="number"
              min={0}
              value={monthlyTarget}
              onChange={(e) => setMonthlyTarget(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-avg">Avg monthly income ({currency})</Label>
            <Input
              id="goal-avg"
              type="number"
              min={0}
              value={avgIncome}
              onChange={(e) => setAvgIncome(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-cap">Weekly capacity (hours)</Label>
            <Input
              id="goal-cap"
              type="number"
              min={0}
              value={capacity}
              onChange={(e) => setCapacity(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-bill">Billable hours / week</Label>
            <Input
              id="goal-bill"
              type="number"
              min={0}
              value={billableWk}
              onChange={(e) => setBillableWk(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-unpaid">Unpaid hours / week</Label>
            <Input
              id="goal-unpaid"
              type="number"
              min={0}
              value={unpaidWk}
              onChange={(e) => setUnpaidWk(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-rate">Current hourly rate ({currency})</Label>
            <Input
              id="goal-rate"
              type="number"
              min={0}
              value={rate}
              onChange={(e) => setRate(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-ret">Avg retainer / month ({currency})</Label>
            <Input
              id="goal-ret"
              type="number"
              min={0}
              value={avgRetainer}
              onChange={(e) => setAvgRetainer(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-proj">Avg project value ({currency})</Label>
            <Input
              id="goal-proj"
              type="number"
              min={0}
              value={avgProject}
              onChange={(e) => setAvgProject(e.target.value)}
            />
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="goal-proj-h">Avg project hours</Label>
            <Input
              id="goal-proj-h"
              type="number"
              min={0}
              value={avgProjectHrs}
              onChange={(e) => setAvgProjectHrs(e.target.value)}
            />
          </div>
        </div>
      </Panel>

      <Panel title="Ways to close the gap" aside="Arithmetic checked vs weekly capacity">
        <div className="divide-y">
          {plan.options.map((o) => (
            <div
              key={o.key}
              className="grid gap-2 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{o.label}</span>
                  <span
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium",
                      o.fitsCapacity
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-warn/40 bg-warn/10 text-warn",
                    )}
                  >
                    {o.fitsCapacity ? "Fits capacity" : "Exceeds capacity"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">{o.description}</p>
                <p className="break-words font-mono text-xs text-muted-foreground">
                  {o.arithmetic}
                </p>
              </div>
              <div className="text-left sm:text-right">
                <div className="num text-lg font-medium">
                  {o.key === "price" ? money2(o.needed, currency) : o.needed}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    {o.key === "price" ? `+${currency}/hr` : o.unit}
                  </span>
                </div>
                <div className="num text-xs text-muted-foreground">
                  {hours(o.projectedWeeklyHours)} / {hours(plan.weeklyCapacityHours)} wk
                </div>
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Price-Rise Planner (SPEC 3i)
// ---------------------------------------------------------------------------

function PriceRiseTool({
  data,
  ranked,
}: {
  data: WorkspaceData;
  ranked: ReturnType<typeof rankClients>;
}) {
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const ext = useLocalExt(data.workspace.id);
  const [risePct, setRisePct] = useState(() => {
    const saved = Object.values(ext.priceRiseScenarios)[0]?.increasePct;
    return typeof saved === "number" && Number.isFinite(saved) ? String(saved) : "15";
  });
  const [effectiveDate, setEffectiveDate] = useState(isoDate(addDays(new Date(), 30)));
  const [selectedClientId, setSelectedClientId] = useState<string>("");

  const inputs = useMemo(
    () =>
      ranked.map((r) => ({
        id: r.client.id,
        name: r.client.name,
        contactName: r.client.contact_name,
        currentMonthlyRevenue: Math.round(r.revenue / 6),
        score: r.score,
        profitFactor: r.factors.profit,
        hoursPerMonth: Math.round((r.hours / 6) * 10) / 10,
        churnChancePct:
          ext.priceRiseScenarios[r.client.id]?.churnPct ??
          (r.score !== null && r.score >= 75 ? 10 : 25),
      })),
    [ranked, ext.priceRiseScenarios],
  );

  const sim = useMemo(() => simulatePriceRise(inputs, Number(risePct) || 0), [inputs, risePct]);
  const selectedRow = sim.rows.find((r) => r.id === selectedClientId) ?? sim.rows[0];
  const draft = selectedRow
    ? draftPriceRiseNotice({
        clientName: selectedRow.name,
        contactName: selectedRow.contactName,
        senderName: data.member.display_name ?? "Your name",
        risePct: sim.risePct,
        effectiveDate,
        currentRate:
          selectedRow.hoursPerMonth > 0
            ? selectedRow.currentMonthlyRevenue / selectedRow.hoursPerMonth
            : null,
        newRate: selectedRow.newEffectiveHourlyRate || null,
      })
    : "";

  if (ranked.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No clients yet"
          body="Add clients to simulate a price rise and draft notice messages."
        />
      </Panel>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Current est. monthly" value={money(sim.currentTotalMonthly, currency)} />
        <Stat
          label="Expected after churn"
          value={money(sim.expectedTotalMonthly, currency)}
          tone={sim.expectedMonthlyDelta >= 0 ? "good" : "warn"}
        />
        <Stat
          label="Expected monthly delta"
          value={`${sim.expectedMonthlyDelta >= 0 ? "+" : ""}${money(sim.expectedMonthlyDelta, currency)}`}
          tone={sim.expectedMonthlyDelta >= 0 ? "good" : "bad"}
        />
        <Stat label="Expected hours freed" value={hours(sim.expectedHoursFreed)} note="Per month" />
      </div>

      <Panel title="Simulate price rise" aside="Never edits active contracts">
        <div className="min-w-0 space-y-3 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="pr-pct">Increase percentage (%)</Label>
              <Input
                id="pr-pct"
                type="number"
                min={0}
                max={200}
                step="1"
                value={risePct}
                onChange={(e) => {
                  const val = e.target.value;
                  setRisePct(val);
                  const nextIncrease = Math.max(0, Number(val) || 0);
                  if (Object.keys(ext.priceRiseScenarios).length > 0) {
                    updateLocalExt(data.workspace.id, (prev) => ({
                      ...prev,
                      priceRiseScenarios: Object.fromEntries(
                        Object.entries(prev.priceRiseScenarios).map(([id, s]) => [
                          id,
                          { ...s, increasePct: nextIncrease },
                        ]),
                      ),
                    }));
                  }
                }}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="pr-date">Effective date</Label>
              <Input
                id="pr-date"
                type="date"
                value={effectiveDate}
                onChange={(e) => setEffectiveDate(e.target.value)}
              />
            </div>
          </div>

          <div className="max-w-full overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Client</th>
                  <th className="py-2 pr-3 text-right font-medium">Profit</th>
                  <th className="py-2 pr-3 text-right font-medium">Score</th>
                  <th className="py-2 pr-3 text-right font-medium">Current/mo</th>
                  <th className="py-2 pr-3 text-right font-medium">Churn %</th>
                  <th className="py-2 pr-3 text-right font-medium">Expected/mo</th>
                  <th className="py-2 text-right font-medium">Draft</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {sim.rows.map((row) => {
                  const rv = ranked.find((r) => r.client.id === row.id);
                  return (
                    <tr key={row.id}>
                      <td className="py-2 pr-3">
                        <div className="font-medium">{row.name}</div>
                        {rv ? (
                          <div className="mt-0.5">
                            <TierBadge tier={rv.tier} />
                          </div>
                        ) : null}
                      </td>
                      <td className="num py-2 pr-3 text-right">
                        {row.profitFactor !== null ? Math.round(row.profitFactor) : "—"}
                      </td>
                      <td className="num py-2 pr-3 text-right">
                        {row.score !== null ? Math.round(row.score) : "—"}
                      </td>
                      <td className="num py-2 pr-3 text-right">
                        {money(row.currentMonthlyRevenue, currency)}
                      </td>
                      <td className="py-2 pr-3 text-right">
                        <Input
                          aria-label={`Churn chance for ${row.name}`}
                          type="number"
                          min={0}
                          max={100}
                          className="ml-auto h-8 w-20 text-right"
                          value={row.churnChancePct}
                          onChange={(e) => {
                            const nextChurn = Math.max(
                              0,
                              Math.min(100, Number(e.target.value) || 0),
                            );
                            const nextIncrease = Math.max(0, Number(risePct) || 0);
                            updateLocalExt(data.workspace.id, (prev) => ({
                              ...prev,
                              priceRiseScenarios: {
                                ...prev.priceRiseScenarios,
                                [row.id]: {
                                  increasePct: nextIncrease,
                                  churnPct: nextChurn,
                                },
                              },
                            }));
                          }}
                        />
                      </td>
                      <td className="num py-2 pr-3 text-right font-medium">
                        {money(row.expectedRevenue, currency)}
                      </td>
                      <td className="py-2 text-right">
                        <Button
                          variant={selectedRow?.id === row.id ? "default" : "outline"}
                          size="sm"
                          onClick={() => setSelectedClientId(row.id)}
                        >
                          Notice
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </Panel>

      {selectedRow ? (
        <Panel
          title={`Notice draft · ${selectedRow.name}`}
          aside={<CopyButton text={draft} label="Copy notice" />}
        >
          <div className="space-y-2 p-3">
            <pre className="whitespace-pre-wrap break-words bg-muted/40 px-3 py-2.5 font-sans text-sm leading-relaxed">
              {draft}
            </pre>
            <p className="text-xs text-muted-foreground">
              Review before sending. ClientRank never sends this automatically or alters existing
              agreed contracts.
            </p>
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. Vacation Mode (SPEC 3j)
// ---------------------------------------------------------------------------

function VacationTool({
  data,
  insights,
  now,
}: {
  data: WorkspaceData;
  insights: ReturnType<typeof computeInsights>;
  now: Date;
}) {
  const db = useDb();
  const ext = useLocalExt(data.workspace.id);
  const pauseReminders = ext.pauseRemindersDuringLeave;
  const [label, setLabel] = useState("Time off");
  const [startsOn, setStartsOn] = useState(isoDate(addDays(now, 14)));
  const [endsOn, setEndsOn] = useState(isoDate(addDays(now, 21)));

  const deadlines = useMemo<DeadlineItem[]>(() => {
    const items: DeadlineItem[] = [];
    for (const pv of insights.projects) {
      if (pv.project.status === "done") continue;
      if (pv.deadline) {
        items.push({
          id: `p-${pv.project.id}`,
          kind: "project",
          title: pv.project.name,
          clientId: pv.project.client_id,
          clientName: pv.client?.name ?? "Client",
          deadline: pv.deadline,
        });
      }
    }
    for (const t of data.tasks) {
      if (t.done || !t.due_date) continue;
      const proj = data.projects.find((p) => p.id === t.project_id);
      if (!proj) continue;
      const client = data.clients.find((c) => c.id === proj.client_id);
      items.push({
        id: `t-${t.id}`,
        kind: "task",
        title: t.title,
        clientId: proj.client_id,
        clientName: client?.name ?? "Client",
        deadline: t.due_date,
      });
    }
    return items;
  }, [insights.projects, data.tasks, data.projects, data.clients]);

  const plan = useMemo(
    () =>
      planVacation({ label, startsOn, endsOn }, deadlines, {
        pauseReminders,
        senderName: data.member.display_name ?? "Your name",
      }),
    [label, startsOn, endsOn, deadlines, pauseReminders, data.member.display_name],
  );

  const saveLeave = () => {
    if (!startsOn || !endsOn || endsOn < startsOn) {
      toast.error("End date must be on or after start date.");
      return;
    }
    db.insert("leave_periods", {
      label: label.trim() || "Leave",
      starts_on: startsOn,
      ends_on: endsOn,
    });
    toast.success("Leave period saved (used by Dry-spell radar)");
  };

  return (
    <div className="min-w-0 space-y-4">
      <Panel title="Plan leave dates" aside="Synced with Dry-spell radar via leave_periods">
        <div className="space-y-3 p-3">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="vac-label">Label</Label>
              <Input id="vac-label" value={label} onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="vac-start">Start date</Label>
              <Input
                id="vac-start"
                type="date"
                value={startsOn}
                onChange={(e) => setStartsOn(e.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="vac-end">End date</Label>
              <Input
                id="vac-end"
                type="date"
                value={endsOn}
                onChange={(e) => setEndsOn(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={pauseReminders}
                onCheckedChange={(v) => {
                  const next = v === true;
                  updateLocalExt(data.workspace.id, (prev) => ({
                    ...prev,
                    pauseRemindersDuringLeave: next,
                  }));
                }}
              />
              Pause reminders while away (optional)
            </label>
            <Button size="sm" onClick={saveLeave}>
              <Plus /> Save leave period
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {pauseReminders
              ? "Polite Reminder Ladder pauses during active leave periods."
              : "When enabled, active leave periods pause the Polite Reminder Ladder."}
          </p>
          <p className="text-xs text-muted-foreground">
            {plan.leaveWorkdays} working {plan.leaveWorkdays === 1 ? "day" : "days"} off (Mon–Fri).
            {plan.clashes.length > 0
              ? ` ${plan.clashes.length} clashing ${plan.clashes.length === 1 ? "deadline" : "deadlines"} detected.`
              : " No clashing deadlines found in that window."}
          </p>
        </div>
      </Panel>

      {plan.clashes.length > 0 ? (
        <Panel title="Clashing deadlines & proposed dates">
          <div className="divide-y">
            {plan.clashes.map((c) => (
              <div
                key={c.item.id}
                className="grid gap-1 px-3 py-2.5 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
              >
                <div className="min-w-0">
                  <span className="font-medium">{c.item.title}</span>{" "}
                  <span className="text-xs text-muted-foreground">
                    · {c.item.clientName} ({c.item.kind})
                  </span>
                  <p className="text-xs text-muted-foreground">{c.reason}</p>
                </div>
                <div className="num text-xs font-medium">
                  {c.item.deadline} → <span className="text-primary">{c.proposedDeadline}</span>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      {plan.notices.length > 0 ? (
        <Panel title="Client notice drafts" aside="Edit before sending">
          <div className="divide-y">
            {plan.notices.map((n) => (
              <div key={n.clientId} className="space-y-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{n.clientName}</p>
                    <p className="text-xs text-muted-foreground">{n.subject}</p>
                  </div>
                  <CopyButton text={`${n.subject}\n\n${n.body}`} label="Copy notice" />
                </div>
                <pre className="whitespace-pre-wrap break-words bg-muted/40 px-3 py-2.5 font-sans text-sm leading-relaxed">
                  {n.body}
                </pre>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel title="Saved leave periods">
        {data.leave_periods.length === 0 ? (
          <p className="p-3 text-sm text-muted-foreground">No leave periods saved yet.</p>
        ) : (
          <div className="divide-y">
            {data.leave_periods.map((lp) => (
              <div
                key={lp.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <div className="min-w-0 truncate">
                  <span className="font-medium">{String(lp["label"] ?? "Leave")}</span>{" "}
                  <span className="num text-xs text-muted-foreground">
                    {String(lp["starts_on"] ?? "")} – {String(lp["ends_on"] ?? "")}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Remove leave period"
                  onClick={() => db.remove("leave_periods", lp.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 5. Contract Red-Flag Reader (SPEC 3e)
// ---------------------------------------------------------------------------

function ContractReaderTool({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const [text, setText] = useState("");
  const [title, setTitle] = useState("Client contract");
  const [extracting, setExtracting] = useState(false);
  const [uploadNote, setUploadNote] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const analysis = useMemo(() => analyzeContractText(text), [text]);

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadError(null);
    setUploadNote(null);
    const file = e.target.files?.[0];
    if (!file) return;
    setTitle(file.name);
    setExtracting(true);
    try {
      const res = await extractContractFileText(file);
      if (res.error) {
        setUploadError(res.error);
      } else {
        setText(res.text);
        if (res.note) setUploadNote(res.note);
      }
    } finally {
      setExtracting(false);
    }
  };

  const saveReview = () => {
    if (!text.trim()) {
      toast.error("Paste or upload contract text first.");
      return;
    }
    const summary =
      analysis.flags.length > 0
        ? `${analysis.flags.length} red ${analysis.flags.length === 1 ? "flag" : "flags"} verified; ${analysis.missingProtections.length} missing protections.`
        : `No explicit red flags matched; ${analysis.missingProtections.length} missing protections noted.`;
    db.insert("contract_reviews", {
      title: title.trim() || "Contract check",
      status: analysis.flags.length > 0 ? "flagged" : "reviewed",
      summary,
      client_id: null,
    });
    toast.success("Summary saved to contract_reviews");
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs">
        <FileWarning className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
        <div>
          <strong className="font-semibold">Not legal advice.</strong> Automated clause check across
          the 8 common freelancer risks. Uploaded and pasted contract text is treated as strictly
          untrusted data.
        </div>
      </div>

      <Panel
        title="Contract input"
        aside={
          <Button variant="outline" size="sm" onClick={saveReview} disabled={!text.trim()}>
            Save summary
          </Button>
        }
      >
        <div className="space-y-3 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="contract-title">Label</Label>
              <Input id="contract-title" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="min-w-0 space-y-1">
              <Label htmlFor="contract-file">Upload (.txt, .md, .csv, .pdf, .docx · max 5 MB)</Label>
              <div className="flex min-w-0 items-center gap-2">
                <Input
                  id="contract-file"
                  type="file"
                  accept=".txt,.md,.csv,.pdf,.docx"
                  className="min-w-0 flex-1"
                  disabled={extracting}
                  onChange={(e) => void handleFile(e)}
                />
                <Upload className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              </div>
            </div>
          </div>

          {extracting ? (
            <p className="text-xs text-muted-foreground" aria-live="polite">
              Extracting contract text in your browser…
            </p>
          ) : null}
          {uploadNote ? <p className="text-xs text-muted-foreground">{uploadNote}</p> : null}
          {uploadError ? (
            <p role="alert" className="text-xs text-destructive">
              {uploadError}
            </p>
          ) : null}

          <div className="space-y-1">
            <Label htmlFor="contract-text">Paste contract text</Label>
            <Textarea
              id="contract-text"
              rows={8}
              placeholder="Paste the contract clauses here. Quotes are verified literally against this exact text."
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </div>
        </div>
      </Panel>

      {text.trim().length > 0 ? (
        <>
          <Panel
            title="Verified red flags"
            aside={`${analysis.flags.length} found / ${analysis.checkedCount} rules checked`}
          >
            {analysis.flags.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                No explicit clauses matched the 8 red-flag patterns. Review missing protections
                below and consult a lawyer.
              </p>
            ) : (
              <div className="divide-y">
                {analysis.flags.map((flag) => (
                  <div key={flag.id} className="space-y-2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{flag.title}</span>
                      <span
                        className={cn(
                          "rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium uppercase",
                          flag.severity === "high"
                            ? "border-destructive/40 bg-destructive/10 text-destructive"
                            : "border-warn/40 bg-warn/10 text-warn",
                        )}
                      >
                        {flag.severity}
                      </span>
                      <span className="text-[0.6875rem] text-muted-foreground">
                        Quote verified in text
                      </span>
                    </div>
                    <blockquote className="break-words border-l-2 border-border pl-3 text-sm italic text-muted-foreground">
                      {flag.quote}
                    </blockquote>
                    <p className="break-words text-sm">{flag.explanation}</p>
                    <div className="flex flex-wrap items-start justify-between gap-2 bg-muted/40 px-3 py-2 text-xs">
                      <div className="min-w-0 flex-1 break-words">
                        <span className="font-medium text-foreground">Suggested wording: </span>
                        {flag.suggestedWording}
                      </div>
                      <CopyButton text={flag.suggestedWording} label="Copy wording" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel title="Missing protections" aside="Reported separately — no invented quotes">
            {analysis.missingProtections.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">
                All standard baseline protections were detected.
              </p>
            ) : (
              <div className="divide-y">
                {analysis.missingProtections.map((m) => (
                  <div key={m.id} className="space-y-1.5 p-3">
                    <div className="font-medium text-sm">{m.title}</div>
                    <p className="text-xs text-muted-foreground">{m.explanation}</p>
                    <p className="text-xs">
                      <span className="font-medium">Suggested wording: </span>
                      {m.suggestedWording}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </>
      ) : null}

      {data.contract_reviews.length > 0 ? (
        <Panel title="Saved contract review summaries">
          <div className="divide-y">
            {data.contract_reviews.map((r) => (
              <div key={r.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <div className="min-w-0 truncate">
                  <span className="font-medium">{String(r["title"] ?? "Contract")}</span>{" "}
                  <span className="text-xs text-muted-foreground">
                    {String(r["summary"] ?? "")}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Delete saved review"
                  onClick={() => db.remove("contract_reviews", r.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. Burnout Meter (SPEC 3k)
// ---------------------------------------------------------------------------

function parseBurnoutOverride(
  entry: BurnoutEntry | undefined,
): { hours: string; late: string; headaches: string } | null {
  if (!entry) return null;
  try {
    const parsed = JSON.parse(entry.note) as {
      hours?: unknown;
      late?: unknown;
      headaches?: unknown;
    };
    if (parsed && typeof parsed === "object") {
      return {
        hours: String(Number(parsed.hours ?? entry.extraHours) || 0),
        late: String(Number(parsed.late ?? (entry.lateOrWeekend ? 1 : 0)) || 0),
        headaches: String(Number(parsed.headaches ?? 0) || 0),
      };
    }
  } catch {
    // Fall through to legacy/plain BurnoutEntry shape.
  }
  return {
    hours: String(entry.extraHours || 0),
    late: String(entry.lateOrWeekend ? 1 : 0),
    headaches: "0",
  };
}

function BurnoutTool({ data, now }: { data: WorkspaceData; now: Date }) {
  const privateUserId = data.member.user_id ?? data.member.id;
  const { current, prior } = useMemo(() => buildWeeklyWorkloadFromData(data, now), [data, now]);
  const weekStart = current.weekStart || isoDate(startOfWeek(now, { weekStartsOn: 1 }));
  const overrideId = `override-${weekStart}`;

  const [overrideHours, setOverrideHours] = useState(String(current.hours));
  const [overrideLate, setOverrideLate] = useState(String(current.weekendOrLateCount));
  const [overrideHeadaches, setOverrideHeadaches] = useState(String(current.headacheCount));
  const [hasPrivateOverride, setHasPrivateOverride] = useState(false);

  useEffect(() => {
    const entries = getPrivateBurnout(privateUserId);
    const saved = parseBurnoutOverride(entries.find((e) => e.id === overrideId));
    if (saved) {
      setOverrideHours(saved.hours);
      setOverrideLate(saved.late);
      setOverrideHeadaches(saved.headaches);
      setHasPrivateOverride(true);
    } else {
      setOverrideHours(String(current.hours));
      setOverrideLate(String(current.weekendOrLateCount));
      setOverrideHeadaches(String(current.headacheCount));
      setHasPrivateOverride(false);
    }
  }, [privateUserId, overrideId, current.hours, current.weekendOrLateCount, current.headacheCount]);

  const persistPrivateCheckIn = (nextHours: string, nextLate: string, nextHeadaches: string) => {
    const h = Math.max(0, Number(nextHours) || 0);
    const l = Math.max(0, Number(nextLate) || 0);
    const hd = Math.max(0, Number(nextHeadaches) || 0);
    const existing = getPrivateBurnout(privateUserId).filter((e) => e.id !== overrideId);
    const entry: BurnoutEntry = {
      id: overrideId,
      occurred_on: weekStart,
      lateOrWeekend: l > 0,
      extraHours: h,
      note: JSON.stringify({ hours: h, late: l, headaches: hd }),
    };
    savePrivateBurnout(privateUserId, [...existing, entry]);
    setHasPrivateOverride(true);
  };

  const resetToTracked = () => {
    const existing = getPrivateBurnout(privateUserId).filter((e) => e.id !== overrideId);
    savePrivateBurnout(privateUserId, existing);
    setOverrideHours(String(current.hours));
    setOverrideLate(String(current.weekendOrLateCount));
    setOverrideHeadaches(String(current.headacheCount));
    setHasPrivateOverride(false);
    toast.success("Reset to your tracked weekly workload");
  };

  const assessment = useMemo(
    () =>
      assessBurnout(
        {
          weekStart,
          hours: Number(overrideHours) || 0,
          weekendOrLateCount: Number(overrideLate) || 0,
          headacheCount: Number(overrideHeadaches) || 0,
        },
        prior,
      ),
    [weekStart, overrideHours, overrideLate, overrideHeadaches, prior],
  );

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex items-start gap-2 rounded-lg border bg-secondary px-3 py-2 text-xs">
        <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div>
          <strong className="font-semibold">
            Private to you — never visible to agency admins.
          </strong>{" "}
          {assessment.disclaimer} Stored only in your browser for your account.
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {assessment.signals.map((sig) => (
          <Stat
            key={sig.metric}
            label={sig.label}
            value={sig.metric === "hours" ? hours(sig.current) : String(sig.current)}
            note={`8-wk baseline: ${sig.metric === "hours" ? hours(sig.baseline) : sig.baseline}${sig.aboveBaseline ? " (above)" : " (at/below)"}`}
            tone={sig.aboveBaseline ? "warn" : "good"}
          />
        ))}
      </div>

      <Panel
        title="Current week check"
        aside={
          assessment.flagged ? (
            <span className="inline-flex items-center gap-1 rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[0.6875rem] font-medium text-warn">
              <AlertTriangle className="size-3" /> Workload elevated
            </span>
          ) : (
            <span>Not flagged</span>
          )
        }
      >
        <div className="space-y-3 p-3">
          <p className="text-xs text-muted-foreground">
            Flag triggers only when all three signals (hours, weekend/late sessions, and headache
            logs) exceed your own 8-week baseline ({assessment.baselineWeeksUsed} weeks loaded).
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="bo-hours">This week hours</Label>
              <Input
                id="bo-hours"
                type="number"
                min={0}
                step="0.5"
                value={overrideHours}
                onChange={(e) => {
                  const val = e.target.value;
                  setOverrideHours(val);
                  persistPrivateCheckIn(val, overrideLate, overrideHeadaches);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="bo-late">Weekend / late sessions</Label>
              <Input
                id="bo-late"
                type="number"
                min={0}
                value={overrideLate}
                onChange={(e) => {
                  const val = e.target.value;
                  setOverrideLate(val);
                  persistPrivateCheckIn(overrideHours, val, overrideHeadaches);
                }}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="bo-head">Headache logs</Label>
              <Input
                id="bo-head"
                type="number"
                min={0}
                value={overrideHeadaches}
                onChange={(e) => {
                  const val = e.target.value;
                  setOverrideHeadaches(val);
                  persistPrivateCheckIn(overrideHours, overrideLate, val);
                }}
              />
            </div>
          </div>

          {hasPrivateOverride ? (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>Private weekly check-in saved to your browser only.</span>
              <Button type="button" variant="outline" size="sm" onClick={resetToTracked}>
                Reset to tracked hours
              </Button>
            </div>
          ) : null}

          <div className="border-t pt-3">
            <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Workload suggestions
            </h3>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {assessment.suggestions.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
        </div>
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 7. Case Study Builder (SPEC 3l)
// ---------------------------------------------------------------------------

function CaseStudyTool({
  data,
  insights,
}: {
  data: WorkspaceData;
  insights: ReturnType<typeof computeInsights>;
}) {
  const db = useDb();
  const ext = useLocalExt(data.workspace.id);
  const projects = data.projects;
  const [selectedProjectId, setSelectedProjectId] = useState(
    projects.find((p) => p.status === "done")?.id ?? projects[0]?.id ?? "",
  );
  const [challenge, setChallenge] = useState("");
  const [approach, setApproach] = useState("");
  const [outcome, setOutcome] = useState("");
  const [draft, setDraft] = useState<CaseStudyDraft | null>(null);
  const [savedStudyId, setSavedStudyId] = useState<string | null>(null);

  const selectedProject = projects.find((p) => p.id === selectedProjectId);
  const selectedClient = selectedProject
    ? data.clients.find((c) => c.id === selectedProject.client_id)
    : undefined;
  const selectedPv = insights.projects.find((p) => p.project.id === selectedProjectId);

  const toSanitizedSnapshot = useCallback(
    (studyId: string, token: string, studyDraft: CaseStudyDraft, status: "draft" | "approved" | "published") => ({
      id: studyId,
      share_token: token,
      title: studyDraft.title,
      client_name: studyDraft.clientDisplayName,
      project_name: selectedProject?.name
        ? stripPrivateText(selectedProject.name).cleaned || studyDraft.title
        : studyDraft.title,
      summary: studyDraft.timelineLabel,
      challenge: studyDraft.challenge,
      approach: studyDraft.approach,
      outcome: studyDraft.outcome,
      deliverables: studyDraft.deliverables,
      status,
      approved_at: studyDraft.approvedAt,
      approved_by: null,
      updated_at: new Date().toISOString(),
    }),
    [selectedProject?.name],
  );

  const syncFromPublicApproval = useCallback(
    (notify = false) => {
      if (!draft?.approvalToken) return;
      const pub = getPublicCaseStudy(draft.approvalToken);
      if (pub?.approved_at && !draft.approvedAt) {
        const res = recordClientApproval(draft, draft.approvalToken, pub.approved_at);
        if (res.ok) {
          const next =
            pub.status === "published"
              ? { ...res.study, approvalStatus: "published" as const, publishedAt: pub.updated_at }
              : res.study;
          setDraft(next);
          if (savedStudyId) {
            db.update("case_studies", savedStudyId, { status: next.approvalStatus });
          }
          if (notify) toast.success("Client approval synced — ready to publish");
        }
      } else if (notify) {
        toast.info("Client has not approved via the link yet.");
      }
    },
    [db, draft, savedStudyId],
  );

  // Restore the latest saved case study draft when returning from /cs/$token
  useEffect(() => {
    if (draft || data.case_studies.length === 0) return;
    const latest = data.case_studies[data.case_studies.length - 1];
    if (!latest) return;
    try {
      const parsed = JSON.parse(String(latest["body"] ?? "{}")) as {
        shareToken?: string;
        clientDisplayName?: string;
        timelineLabel?: string;
        challenge?: string;
        approach?: string;
        deliverables?: string[];
        outcome?: string;
      };
      const meta = ext.caseStudyMeta[latest.id];
      const token = meta?.share_token ?? parsed.shareToken ?? null;
      const pub = token ? getPublicCaseStudy(token) : null;
      const rawStatus = String(latest["status"] ?? "draft");
      const approvalStatus: CaseStudyDraft["approvalStatus"] = pub?.approved_at
        ? pub.status === "published"
          ? "published"
          : "approved"
        : rawStatus === "published" ||
            rawStatus === "approved" ||
            rawStatus === "awaiting_approval" ||
            rawStatus === "unpublished"
          ? rawStatus
          : "draft";
      setDraft({
        title: String(latest["title"] ?? pub?.title ?? "Case Study"),
        clientDisplayName: parsed.clientDisplayName ?? pub?.client_name ?? "Client",
        timelineLabel: parsed.timelineLabel ?? pub?.summary ?? "Completed project",
        challenge: parsed.challenge ?? pub?.challenge ?? "",
        approach: parsed.approach ?? pub?.approach ?? "",
        deliverables: Array.isArray(parsed.deliverables)
          ? parsed.deliverables
          : (pub?.deliverables ?? []),
        outcome: parsed.outcome ?? pub?.outcome ?? "",
        strippedFields: [],
        approvalStatus,
        approvalToken: token,
        approvedAt: pub?.approved_at ?? meta?.approved_at ?? null,
        publishedAt: approvalStatus === "published" ? (pub?.updated_at ?? null) : null,
      });
      setSavedStudyId(latest.id);
    } catch {
      // Ignore malformed stored case study body.
    }
  }, [data.case_studies, draft, ext.caseStudyMeta]);

  useEffect(() => {
    if (!draft?.approvalToken) return;
    syncFromPublicApproval(false);
    const onFocus = () => syncFromPublicApproval(false);
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === null || ev.key.includes(draft.approvalToken!)) {
        syncFromPublicApproval(false);
      }
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("storage", onStorage);
    };
  }, [draft?.approvalToken, syncFromPublicApproval]);

  const generateDraft = () => {
    if (!selectedProject) return;
    const deliverables = data.deliverables
      .filter((d) => d.project_id === selectedProject.id)
      .map((d) => d.title);
    const invoiceTotal = data.invoices
      .filter((i) => i.project_id === selectedProject.id)
      .reduce(
        (sum, inv) =>
          sum +
          data.invoice_items
            .filter((item) => item.invoice_id === inv.id)
            .reduce((s, item) => s + item.quantity * item.unit_price, 0),
        0,
      );
    const headacheNotes = data.interactions
      .filter((i) => i.client_id === selectedProject.client_id && i.kind === "headache")
      .map((i) => i.label)
      .join("; ");

    const built = buildCaseStudyDraft({
      projectName: selectedProject.name,
      clientName: selectedClient?.name ?? "Client",
      startDate: selectedProject.start_date,
      completedAt: selectedProject.completed_at ?? isoDate(new Date()),
      deliverables: deliverables.length > 0 ? deliverables : ["Project deliverables"],
      challenge,
      approach,
      outcome,
      internalNotes: selectedClient?.notes ?? null,
      hourlyRate: selectedPv?.rate ?? selectedProject.hourly_rate ?? null,
      budget: selectedProject.budget,
      invoiceTotal: invoiceTotal > 0 ? invoiceTotal : null,
      headacheNotes: headacheNotes || null,
    });
    setDraft(built);
    setSavedStudyId(null);
    toast.success("Public draft generated with private figures stripped");
  };

  const handleRequestApproval = () => {
    if (!draft) return;
    const token = crypto.randomUUID().slice(0, 12);
    const next = requestClientApproval(draft, token);
    setDraft(next);
    const inserted = db.insert("case_studies", {
      client_id: selectedProject?.client_id ?? null,
      project_id: selectedProject?.id ?? null,
      title: next.title,
      status: next.approvalStatus,
      body: JSON.stringify({
        shareToken: token,
        clientDisplayName: next.clientDisplayName,
        timelineLabel: next.timelineLabel,
        challenge: next.challenge,
        approach: next.approach,
        deliverables: next.deliverables,
        outcome: next.outcome,
      }),
    });
    const snapshot = toSanitizedSnapshot(inserted.id, token, next, "draft");
    savePublicCaseStudy(token, snapshot);
    updateLocalExt(data.workspace.id, (prev) => ({
      ...prev,
      caseStudyMeta: {
        ...prev.caseStudyMeta,
        [inserted.id]: {
          share_token: token,
          approved_at: null,
          approved_by: null,
          public_snapshot: snapshot,
        },
      },
    }));
    setSavedStudyId(inserted.id);
    toast.success("Client approval link ready");
  };

  const handlePublish = () => {
    if (!draft) return;
    const res = publishCaseStudy(draft, new Date().toISOString());
    if (res.ok) {
      setDraft(res.study);
      if (res.study.approvalToken) {
        const existing = getPublicCaseStudy(res.study.approvalToken);
        if (existing) {
          savePublicCaseStudy(res.study.approvalToken, {
            ...existing,
            status: "published",
            updated_at: new Date().toISOString(),
          });
        }
      }
      if (savedStudyId)
        db.update("case_studies", savedStudyId, { status: res.study.approvalStatus });
      toast.success("Case study published");
    } else {
      toast.error(res.error);
    }
  };

  const handleUnpublish = () => {
    if (!draft) return;
    const next = unpublishCaseStudy(draft);
    setDraft(next);
    if (next.approvalToken) {
      const existing = getPublicCaseStudy(next.approvalToken);
      if (existing) {
        savePublicCaseStudy(next.approvalToken, {
          ...existing,
          status: existing.approved_at ? "approved" : "draft",
          updated_at: new Date().toISOString(),
        });
      }
    }
    if (savedStudyId) db.update("case_studies", savedStudyId, { status: next.approvalStatus });
    toast.success("Case study unpublished");
  };

  const approvalUrl =
    draft?.approvalToken && typeof window !== "undefined"
      ? `${window.location.origin}/cs/${draft.approvalToken}`
      : draft?.approvalToken
        ? `/cs/${draft.approvalToken}`
        : "";

  if (projects.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No projects yet"
          body="Finish a project first to draft a client-approved case study."
        />
      </Panel>
    );
  }

  return (
    <div className="min-w-0 space-y-4">
      <Panel title="Draft portfolio case study" aside="Private figures always stripped">
        <div className="space-y-3 p-3">
          <div className="space-y-1">
            <Label htmlFor="cs-project">Project</Label>
            <select
              id="cs-project"
              value={selectedProjectId}
              onChange={(e) => setSelectedProjectId(e.target.value)}
              className="flex h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-sm focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-ring"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.status})
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="cs-challenge">Challenge</Label>
              <Textarea
                id="cs-challenge"
                rows={3}
                placeholder="What problem did the client need solved?"
                value={challenge}
                onChange={(e) => setChallenge(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-approach">Approach</Label>
              <Textarea
                id="cs-approach"
                rows={3}
                placeholder="How did you deliver the work?"
                value={approach}
                onChange={(e) => setApproach(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="cs-outcome">Outcome</Label>
              <Textarea
                id="cs-outcome"
                rows={3}
                placeholder="Public-safe results (currency/rates are auto-stripped)."
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
              />
            </div>
          </div>
          <Button size="sm" onClick={generateDraft}>
            Generate stripped preview
          </Button>
        </div>
      </Panel>

      {draft ? (
        <Panel
          title="Public preview"
          aside={
            <span className="rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium uppercase">
              {draft.approvalStatus.replace("_", " ")}
            </span>
          }
        >
          {draft.strippedFields.length > 0 ? (
            <p className="border-b bg-secondary/60 px-3 py-2 text-xs text-muted-foreground">
              <strong className="text-foreground">Stripped from public view:</strong>{" "}
              {draft.strippedFields.join(", ")}.
            </p>
          ) : null}

          <div className="space-y-3 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-semibold">{draft.title}</h3>
              <span className="text-xs text-muted-foreground">
                {draft.clientDisplayName} · {draft.timelineLabel}
              </span>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Challenge
              </p>
              <p className="text-sm">{draft.challenge}</p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Approach
              </p>
              <p className="text-sm">{draft.approach}</p>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Deliverables
              </p>
              <ul className="list-disc pl-5 text-sm">
                {draft.deliverables.map((d, i) => (
                  <li key={`${d}-${i}`}>{d}</li>
                ))}
              </ul>
            </div>
            <div>
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Outcome
              </p>
              <p className="text-sm">{draft.outcome}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              {draft.approvalStatus === "draft" ? (
                <Button size="sm" onClick={handleRequestApproval}>
                  Request client approval link
                </Button>
              ) : null}
              {draft.approvalToken ? (
                <>
                  <Button variant="outline" size="sm" asChild>
                    <Link to="/cs/$token" params={{ token: draft.approvalToken }}>
                      <ExternalLink className="size-3.5" /> Open approval link
                    </Link>
                  </Button>
                  <CopyButton text={approvalUrl} label="Copy approval link" />
                </>
              ) : null}
              {draft.approvalStatus === "awaiting_approval" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => syncFromPublicApproval(true)}
                >
                  <RefreshCw className="size-3.5" /> Refresh approval status
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={!canPublishCaseStudy(draft) || draft.approvalStatus === "published"}
                onClick={handlePublish}
              >
                Publish
              </Button>
              {draft.approvalStatus === "published" ? (
                <Button variant="outline" size="sm" onClick={handleUnpublish}>
                  Unpublish
                </Button>
              ) : null}
              {!canPublishCaseStudy(draft) ? (
                <span className="text-xs text-muted-foreground">
                  Client approval is required before publishing.
                </span>
              ) : null}
            </div>
          </div>
        </Panel>
      ) : null}

      {data.case_studies.length > 0 ? (
        <Panel title="Saved case study drafts">
          <div className="divide-y">
            {data.case_studies.map((cs) => (
              <div
                key={cs.id}
                className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
              >
                <div className="min-w-0 truncate">
                  <span className="font-medium">{String(cs["title"] ?? "Case study")}</span>{" "}
                  <span className="text-xs uppercase text-muted-foreground">
                    {String(cs["status"] ?? "draft")}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Delete case study"
                  onClick={() => db.remove("case_studies", cs.id)}
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}
