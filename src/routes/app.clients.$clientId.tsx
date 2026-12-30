import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Minus, Pencil, Plus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AdvisorCallout } from "@/components/advisor-callout";
import { Bar, EmptyState, InvoiceStatus, Page, Panel, Stat, TierBadge, Trend, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Textarea } from "@/components/ui/textarea";
import { useInsights } from "@/hooks/use-insights";
import { averageDaysLateForInvoices } from "@/lib/advisors";
import { clientAction } from "@/lib/advice";
import {
  concentrationShare,
  scoreDriverAdvice,
  simulateClientScenario,
  validateClientForm,
} from "@/lib/client-econ";
import { day, dayYear, hours, money } from "@/lib/format";
import { FACTORS } from "@/lib/score";
import { useDb } from "@/lib/store";
import type { Client, Interaction, WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/clients/$clientId")({
  head: () => ({ meta: [{ title: "Client · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <ClientPage data={data} />}</WorkspaceGate>,
});

const HEADACHES: [label: string, shortLabel: string, severity: number][] = [
  ["Smooth / calm", "Calm", 0],
  ["Late reply", "Late reply", 1],
  ["Chased payment", "Chased payment", 2],
  ["Scope creep", "Scope creep", 2],
  ["Urgent 'quick' request", "Urgent request", 2],
  ["Ghosted", "Ghosted", 2],
  ["Rude tone", "Rude tone", 3],
  ["Major blow-up", "Awful / blow-up", 4],
];

const QUICK_LOGS: Array<{ label: string; kind: Interaction["kind"]; storedLabel: string; tag: string }> = [
  { label: "Note", kind: "note", storedLabel: "Note", tag: "note" },
  { label: "Call", kind: "call", storedLabel: "Call", tag: "call" },
  { label: "Meeting", kind: "meeting", storedLabel: "Meeting", tag: "meeting" },
  { label: "Praise", kind: "note", storedLabel: "Praise", tag: "praise" },
];

function formatSigned(value: number, currency: string): string {
  const abs = money(Math.abs(value), currency);
  if (value > 0.004) return `+${abs}`;
  if (value < -0.004) return `-${abs}`;
  return abs;
}

function ClientPage({ data }: { data: WorkspaceData }) {
  const { clientId } = Route.useParams();
  const db = useDb();
  const { now, ranked, invoices, projects, weights } = useInsights(data);
  const view = ranked.find((v) => v.client.id === clientId);

  const [quickNote, setQuickNote] = useState("");
  const [priceIncreasePct, setPriceIncreasePct] = useState(15);
  const [exitClient, setExitClient] = useState(false);

  const totalPaidRevenue = useMemo(
    () => ranked.reduce((sum, r) => sum + r.paidRevenue, 0),
    [ranked],
  );

  if (!view) {
    return (
      <Page title="Client not found">
        <Panel>
          <EmptyState
            title="This client does not exist"
            body="It may have been deleted, or the link is wrong."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/app/clients">Back to clients</Link>
              </Button>
            }
          />
        </Panel>
      </Page>
    );
  }

  const { client } = view;
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const cProjects = projects.filter((p) => p.project.client_id === client.id);
  const projectIds = new Set(cProjects.map((p) => p.project.id));
  const cInvoices = invoices
    .filter((v) => v.invoice.client_id === client.id)
    .sort((a, z) => z.invoice.issue_date.localeCompare(a.invoice.issue_date));
  const totalWeight = FACTORS.reduce((a, f) => a + (view.factors[f.key] === null ? 0 : weights[f.key]), 0);
  const avgLate = averageDaysLateForInvoices(
    cInvoices.map((v) => v.invoice),
    now,
  );
  const currentReferrals = client.referrals ?? 0;

  const driver = scoreDriverAdvice(view.factors, weights);
  const concentration = concentrationShare(view.paidRevenue, totalPaidRevenue);
  const scenario = simulateClientScenario({
    paidRevenue: view.paidRevenue,
    billedRevenue: view.revenue,
    hours: view.hours,
    expenses: view.expenses,
    totalPaidRevenue,
    priceIncreasePct,
    exitClient,
  });

  const setReferrals = (next: number) => {
    const clean = Math.max(0, Math.min(99, Math.round(next)));
    // Note: in live Supabase, requires optional clients.referrals column migration.
    db.update("clients", client.id, { referrals: clean });
    toast.success(`Referrals updated to ${clean}`, { description: "Score recalculated immediately." });
  };

  const logInteraction = (payload: {
    kind: Interaction["kind"];
    label: string;
    severity: number | null;
    toastTitle: string;
    toastDescription: string;
  }) => {
    const note = quickNote.trim() || null;
    db.insert("interactions", {
      client_id: client.id,
      kind: payload.kind,
      label: payload.label,
      severity: payload.severity,
      occurred_at: new Date().toISOString(),
      note,
    });
    setQuickNote("");
    toast.success(payload.toastTitle, { description: payload.toastDescription });
  };

  const timeline = [
    ...data.interactions
      .filter((i) => i.client_id === client.id)
      .map((i) => ({
        at: i.occurred_at,
        tag:
          i.kind === "headache"
            ? i.severity === 0
              ? "Calm"
              : "Headache"
            : i.label === "Praise"
              ? "Praise"
              : i.kind[0]?.toUpperCase() + i.kind.slice(1),
        bad: i.kind === "headache" && (i.severity ?? 1) > 0,
        good: i.label === "Praise" || (i.kind === "headache" && i.severity === 0),
        text: i.note ? `${i.label}: ${i.note}` : i.label,
      })),
    ...cInvoices
      .filter((v) => v.invoice.status !== "draft")
      .map((v) => ({
        at: v.invoice.issue_date,
        tag: "Invoice",
        bad: false,
        good: false,
        text: `${v.invoice.number} sent, ${money(v.total, v.currency)}`,
      })),
    ...data.payments
      .filter((p) => cInvoices.some((v) => v.invoice.id === p.invoice_id))
      .map((p) => {
        const inv = cInvoices.find((v) => v.invoice.id === p.invoice_id);
        return {
          at: p.paid_at,
          tag: "Payment",
          bad: false,
          good: true,
          text: `${money(p.amount, inv?.currency ?? currency)} received`,
        };
      }),
    ...data.change_requests
      .filter((c) => projectIds.has(c.project_id))
      .map((c) => ({
        at: c.requested_at,
        tag: "Change",
        bad: c.status === "absorbed",
        good: false,
        text: `${c.title} (${c.status})`,
      })),
    ...data.waiting_periods
      .filter((w) => projectIds.has(w.project_id))
      .map((w) => ({
        at: w.started_at,
        tag: "Waiting",
        bad: false,
        good: false,
        text: `Waiting on client${w.reason ? `: ${w.reason}` : ""}`,
      })),
  ]
    .sort((a, z) => z.at.slice(0, 10).localeCompare(a.at.slice(0, 10)))
    .slice(0, 30);

  const metaDescription = [
    client.contact_name,
    client.email,
    client.status !== "active" ? `Status: ${client.status}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Page
      title={client.name}
      description={metaDescription || undefined}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <EditClientDialog
            client={client}
            onSave={(changes) => {
              db.update("clients", client.id, changes);
              toast.success("Client updated");
            }}
          />
          <Button asChild variant="ghost" size="sm">
            <Link to="/app/clients">
              <ArrowLeft /> Clients
            </Link>
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Concentration risk warning (>40% of collected paid revenue) */}
        {concentration.isHighRisk ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
            <div className="min-w-0 text-xs leading-relaxed text-foreground">
              <span className="font-semibold">
                Concentration risk: {Math.round(concentration.sharePct)}% of collected revenue.
              </span>{" "}
              {client.name} accounts for{" "}
              <span className="num font-medium">{money(view.paidRevenue, currency)}</span> of{" "}
              <span className="num font-medium">{money(totalPaidRevenue, currency)}</span> paid across your workspace. Consider diversifying above 40% so one pause or exit does not disrupt cash flow.
            </div>
          </div>
        ) : null}

        {client.notes ? (
          <div className="rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Notes:</span> {client.notes}
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border bg-card px-3 py-2.5">
            <div className="text-xs text-muted-foreground">
              Score · rank {view.rank} of {ranked.length}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <span className="num text-2xl font-medium">
                {view.score === null ? "—" : Math.round(view.score)}
              </span>
              <TierBadge tier={view.tier} />
            </div>
            <div className="mt-0.5">
              <Trend value={view.trend} />
            </div>
          </div>
          <Stat
            label="Real hourly rate"
            value={view.realRate === null ? "—" : `${money(view.realRate, currency)}/h`}
            note={`Target ${money(data.workspace.target_hourly_rate, currency)}/h`}
            {...(view.realRate !== null && view.realRate < data.workspace.target_hourly_rate
              ? { tone: "bad" as const }
              : {})}
          />
          <Stat
            label="Collected / billed"
            value={money(view.paidRevenue, currency)}
            note={`${money(view.revenue, currency)} billed · ${hours(view.hours)} tracked`}
          />
          <Stat
            label="Owed"
            value={money(view.owed, currency)}
            note={
              view.overdue > 0
                ? `${money(view.overdue, currency)} overdue`
                : "Nothing overdue"
            }
            {...(view.overdue > 0 ? { tone: "bad" as const } : {})}
          />
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Panel
            title="Score breakdown"
            aside={`${view.used} of 7 factors · ${Math.round(view.confidence * 100)}% confidence`}
          >
            {/* Deterministic "What would raise this score most?" explainer */}
            {driver ? (
              <div className="border-b bg-secondary/40 px-3 py-2.5">
                <div className="text-[0.6875rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  What would raise this score most?
                </div>
                <p className="mt-1 text-sm font-medium text-foreground">
                  {driver.primary.headline}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {driver.primary.action}
                </p>
                {driver.secondary ? (
                  <p className="mt-1 text-xs text-muted-foreground">
                    Also notable: {driver.secondary.headline.toLowerCase()}.
                  </p>
                ) : null}
              </div>
            ) : null}

            <ul className="divide-y">
              {FACTORS.map((f) => {
                const value = view.factors[f.key];
                const weight = weights[f.key];
                return (
                  <li
                    key={f.key}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="font-medium">{f.label}</div>
                      <div className="truncate text-xs text-muted-foreground">{f.hint}</div>
                    </div>
                    {value === null ? (
                      <span className="text-xs text-muted-foreground">No data, left out</span>
                    ) : (
                      <div className="text-right">
                        <span className="num text-base font-medium">{Math.round(value)}</span>
                        <span className="num ml-2 text-xs text-muted-foreground">
                          × {weight} ={" "}
                          {totalWeight > 0 ? ((value * weight) / totalWeight).toFixed(1) : "0"} pts
                        </span>
                      </div>
                    )}
                    {value === null ? null : (
                      <div className="col-span-2">
                        <Bar
                          value={value}
                          {...(value < 50
                            ? { tone: "bad" as const }
                            : value < 65
                              ? { tone: "warn" as const }
                              : {})}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              Suggested action:{" "}
              <span className="text-foreground">{clientAction(view)}</span>
            </p>
            <AdvisorCallout
              score={view.score}
              tier={view.tier}
              avgDaysLate={avgLate}
              onAcceptDeposit={(pct, reason) => {
                db.insert("interactions", {
                  client_id: client.id,
                  kind: "note",
                  label: `Deposit term accepted: ${pct}%`,
                  severity: null,
                  occurred_at: new Date().toISOString(),
                  note: reason,
                });
                toast.success(`Saved ${pct}% deposit note to timeline`);
              }}
            />
          </Panel>

          <div className="space-y-4">
            {/* Compact Reprice / Exit Scenario simulator — read-only */}
            <Panel title="Reprice / exit scenario" aside="Read-only preview">
              <div className="space-y-3 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5" role="group" aria-label="Scenario mode">
                    <Button
                      type="button"
                      size="xs"
                      variant={!exitClient ? "default" : "outline"}
                      aria-pressed={!exitClient}
                      onClick={() => setExitClient(false)}
                    >
                      Reprice
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={exitClient ? "destructive" : "outline"}
                      aria-pressed={exitClient}
                      onClick={() => setExitClient(true)}
                    >
                      Exit client
                    </Button>
                  </div>
                  {!exitClient ? (
                    <div className="flex items-center gap-1.5">
                      <Label htmlFor="scenario-pct" className="text-xs text-muted-foreground">
                        Change %
                      </Label>
                      <Input
                        id="scenario-pct"
                        type="number"
                        min={-50}
                        max={200}
                        step={1}
                        value={priceIncreasePct}
                        onChange={(e) => {
                          const n = Number(e.target.value);
                          if (Number.isFinite(n)) setPriceIncreasePct(Math.max(-50, Math.min(200, n)));
                        }}
                        className="num h-7 w-16 text-right text-xs"
                      />
                    </div>
                  ) : null}
                </div>

                {!exitClient ? (
                  <Slider
                    aria-label="Price change percentage"
                    min={-50}
                    max={100}
                    step={5}
                    value={[Math.max(-50, Math.min(100, priceIncreasePct))]}
                    onValueChange={([v]) => setPriceIncreasePct(v ?? 0)}
                  />
                ) : null}

                <div className="grid grid-cols-2 gap-3 border-t pt-2.5 text-xs">
                  <div>
                    <div className="text-muted-foreground">Revenue delta</div>
                    <div
                      className={cn(
                        "num mt-0.5 text-sm font-medium",
                        scenario.revenueDelta > 0 && "text-primary",
                        scenario.revenueDelta < 0 && "text-destructive",
                      )}
                    >
                      {formatSigned(scenario.revenueDelta, currency)}
                    </div>
                    <div className="num text-[0.6875rem] text-muted-foreground">
                      {money(scenario.baseRevenue, currency)} → {money(scenario.projectedRevenue, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">
                      {exitClient ? "Hours freed" : "Projected rate"}
                    </div>
                    <div className="num mt-0.5 text-sm font-medium">
                      {exitClient
                        ? hours(Math.abs(scenario.hoursDelta))
                        : scenario.projectedRealRate === null
                          ? "—"
                          : `${money(scenario.projectedRealRate, currency)}/h`}
                    </div>
                    <div className="num text-[0.6875rem] text-muted-foreground">
                      {exitClient
                        ? `Leaves ${money(scenario.remainingWorkspacePaid, currency)} paid`
                        : scenario.rateDelta !== null
                          ? `${formatSigned(scenario.rateDelta, currency)}/h vs current`
                          : "Needs 1+ hour tracked"}
                    </div>
                  </div>
                </div>

                <p className="text-[0.6875rem] leading-relaxed text-muted-foreground">
                  Assumes same hours ({hours(view.hours)}) and expenses ({money(view.expenses, currency)}), based on {scenario.basis === "paid" ? "collected (paid) revenue" : "billed revenue (no payments yet)"}. Simulation only — never modifies contracts or invoices.
                </p>
              </div>
            </Panel>

            <Panel title="Manual referrals" aside="34 pts each, max 100">
              <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                <p className="text-xs text-muted-foreground">
                  Count qualified clients sent by {client.name}.
                </p>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Decrease referrals"
                    disabled={currentReferrals <= 0}
                    onClick={() => setReferrals(currentReferrals - 1)}
                  >
                    <Minus className="size-3.5" />
                  </Button>
                  <CommitInput
                    aria-label="Referrals count"
                    type="number"
                    min={0}
                    max={99}
                    step={1}
                    value={client.referrals ?? 0}
                    onCommit={(val) => setReferrals(toNumber(val, currentReferrals, 99))}
                    className="num h-8 w-16 text-center"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon-sm"
                    aria-label="Increase referrals"
                    onClick={() => setReferrals(currentReferrals + 1)}
                  >
                    <Plus className="size-3.5" />
                  </Button>
                </div>
              </div>
            </Panel>

            <Panel title="Log a headache" aside="0 calm – 4 awful · lasts 90 days">
              <div className="space-y-3 p-3">
                <Input
                  aria-label="Optional interaction note"
                  placeholder="Optional note for this log..."
                  value={quickNote}
                  maxLength={240}
                  onChange={(e) => setQuickNote(e.target.value)}
                  className="h-8 text-xs"
                />

                <div className="space-y-1.5">
                  <div className="text-[0.6875rem] font-medium uppercase tracking-wider text-muted-foreground">
                    Neutral &amp; positive
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_LOGS.map((item) => (
                      <Button
                        key={item.label}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          logInteraction({
                            kind: item.kind,
                            label: item.storedLabel,
                            severity: null,
                            toastTitle: `Logged: ${item.label}`,
                            toastDescription: "Added to this client's timeline.",
                          })
                        }
                      >
                        {item.label}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 border-t pt-2.5">
                  <div className="text-[0.6875rem] font-medium uppercase tracking-wider text-muted-foreground">
                    Headache scale (0 Calm – 4 Awful)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {HEADACHES.map(([label, shortLabel, severity]) => (
                      <Button
                        key={label}
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`${label} (severity ${severity} of 4)`}
                        onClick={() =>
                          logInteraction({
                            kind: "headache",
                            label,
                            severity,
                            toastTitle: `Logged: ${label} (${severity}/4)`,
                            toastDescription: "The score has been updated.",
                          })
                        }
                      >
                        <span
                          className={cn(
                            "num text-xs",
                            severity === 0
                              ? "text-primary"
                              : severity >= 3
                                ? "text-destructive"
                                : "text-muted-foreground",
                          )}
                        >
                          {severity}
                        </span>
                        <span>{shortLabel}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            </Panel>

            <Panel title="Projects">
              {cProjects.length === 0 ? (
                <EmptyState title="No projects yet" />
              ) : (
                <ul className="divide-y">
                  {cProjects.map((p) => (
                    <li
                      key={p.project.id}
                      className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 px-3 py-2"
                    >
                      <Link
                        to="/app/projects"
                        search={{ project: p.project.id }}
                        className="truncate font-medium hover:underline"
                      >
                        {p.project.name}
                      </Link>
                      <span className="num text-xs text-muted-foreground">
                        {p.project.status === "waiting"
                          ? "Waiting on client"
                          : p.project.status === "done"
                            ? "Done"
                            : `Due ${day(p.deadline)}`}{" "}
                        · {hours(p.hoursTracked)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <Panel title="Invoices">
            {cInvoices.length === 0 ? (
              <EmptyState title="No invoices yet" />
            ) : (
              <ul className="divide-y">
                {cInvoices.map((v) => (
                  <li
                    key={v.invoice.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 px-3 py-2 sm:gap-3"
                  >
                    <Link
                      to="/app/invoices/$invoiceId"
                      params={{ invoiceId: v.invoice.id }}
                      className="min-w-0 truncate hover:underline"
                    >
                      <span className="font-medium">{v.invoice.number}</span>
                      <span className="ml-2 text-xs text-muted-foreground">
                        due {day(v.invoice.due_date)}
                      </span>
                    </Link>
                    <InvoiceStatus view={v} />
                    <span className="num text-right">{money(v.total, v.currency)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel title="Timeline">
            {timeline.length === 0 ? (
              <EmptyState
                title="Nothing logged yet"
                body="Invoices, payments, notes, and headaches will show up here."
              />
            ) : (
              <ol className="divide-y">
                {timeline.map((e, i) => (
                  <li
                    key={i}
                    className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 px-3 py-1.5 sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:gap-3"
                  >
                    <span
                      className="num text-xs text-muted-foreground"
                      title={dayYear(e.at.slice(0, 10))}
                    >
                      {day(e.at.slice(0, 10))}
                    </span>
                    <span className="min-w-0 break-words">
                      <span
                        className={cn(
                          "mr-2 text-xs font-medium",
                          e.bad
                            ? "text-destructive"
                            : e.good
                              ? "text-primary"
                              : "text-muted-foreground",
                        )}
                      >
                        {e.tag}
                      </span>
                      {e.text}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </Page>
  );
}

function EditClientDialog({
  client,
  onSave,
}: {
  client: Client;
  onSave: (changes: Pick<Client, "name" | "contact_name" | "email" | "status" | "notes">) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(client.name);
  const [contact, setContact] = useState(client.contact_name ?? "");
  const [email, setEmail] = useState(client.email ?? "");
  const [status, setStatus] = useState<Client["status"]>(client.status);
  const [notes, setNotes] = useState(client.notes ?? "");
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  const syncFromClient = () => {
    setName(client.name);
    setContact(client.contact_name ?? "");
    setEmail(client.email ?? "");
    setStatus(client.status);
    setNotes(client.notes ?? "");
    setErrors({});
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) syncFromClient();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Pencil /> Edit client
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit client</DialogTitle>
        </DialogHeader>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const res = validateClientForm({ name, email });
            if (!res.ok) {
              setErrors({
                ...(res.nameError ? { name: res.nameError } : {}),
                ...(res.emailError ? { email: res.emailError } : {}),
              });
              if (res.nameError) nameRef.current?.focus();
              else if (res.emailError) emailRef.current?.focus();
              return;
            }
            onSave({
              name: res.cleanName,
              contact_name: contact.trim() || null,
              email: res.cleanEmail,
              status,
              notes: notes.trim() || null,
            });
            setOpen(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="edit-client-name">Client name</Label>
            <Input
              ref={nameRef}
              id="edit-client-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errors.name) setErrors(({ name: _n, ...rest }) => rest);
              }}
              maxLength={160}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "edit-client-name-err" : undefined}
              required
            />
            {errors.name ? (
              <p id="edit-client-name-err" className="text-xs text-destructive">
                {errors.name}
              </p>
            ) : null}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="edit-client-contact">Contact person</Label>
              <Input
                id="edit-client-contact"
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                maxLength={160}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-client-status">Status</Label>
              <select
                id="edit-client-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as Client["status"])}
                className="flex h-9 w-full rounded-md border border-input bg-card px-3 py-1 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="active">Active</option>
                <option value="paused">Paused</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-client-email">Email</Label>
            <Input
              ref={emailRef}
              id="edit-client-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errors.email) setErrors(({ email: _e, ...rest }) => rest);
              }}
              maxLength={255}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "edit-client-email-err" : undefined}
            />
            {errors.email ? (
              <p id="edit-client-email-err" className="text-xs text-destructive">
                {errors.email}
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-client-notes">Private notes</Label>
            <Textarea
              id="edit-client-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Working style, renewal timing, or boundary reminders..."
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Save changes</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
