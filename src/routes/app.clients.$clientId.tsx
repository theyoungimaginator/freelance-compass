import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { AdvisorCallout } from "@/components/advisor-callout";
import { Bar, EmptyState, InvoiceStatus, Page, Panel, Stat, TierBadge, Trend, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Button } from "@/components/ui/button";
import { useInsights } from "@/hooks/use-insights";
import { averageDaysLateForInvoices } from "@/lib/advisors";
import { clientAction } from "@/lib/advice";
import { day, dayYear, hours, money } from "@/lib/format";
import { FACTORS } from "@/lib/score";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/clients/$clientId")({
  head: () => ({ meta: [{ title: "Client · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <ClientPage data={data} />}</WorkspaceGate>,
});

const HEADACHES: [label: string, severity: number][] = [
  ["Smooth / calm", 0],
  ["Late reply", 1],
  ["Chased payment", 2],
  ["Scope creep", 2],
  ["Urgent 'quick' request", 2],
  ["Ghosted", 2],
  ["Rude tone", 3],
  ["Major blow-up", 4],
];

function ClientPage({ data }: { data: WorkspaceData }) {
  const { clientId } = Route.useParams();
  const db = useDb();
  const { ranked, invoices, projects, weights } = useInsights(data);
  const view = ranked.find((v) => v.client.id === clientId);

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
  const avgLate = averageDaysLateForInvoices(cInvoices.map((v) => v.invoice));
  const currentReferrals = client.referrals ?? 0;

  const setReferrals = (next: number) => {
    const clean = Math.max(0, Math.min(99, Math.round(next)));
    // Note: in live Supabase, requires optional clients.referrals column migration.
    db.update("clients", client.id, { referrals: clean });
    toast.success(`Referrals updated to ${clean}`, { description: "Score recalculated immediately." });
  };

  const timeline = [
    ...data.interactions
      .filter((i) => i.client_id === client.id)
      .map((i) => ({
        at: i.occurred_at,
        tag: i.kind === "headache" ? (i.severity === 0 ? "Calm" : "Headache") : i.kind[0]?.toUpperCase() + i.kind.slice(1),
        bad: i.kind === "headache" && (i.severity ?? 1) > 0,
        text: i.note ? `${i.label}: ${i.note}` : i.label,
      })),
    ...cInvoices
      .filter((v) => v.invoice.status !== "draft")
      .map((v) => ({ at: v.invoice.issue_date, tag: "Invoice", bad: false, text: `${v.invoice.number} sent, ${money(v.total, v.currency)}` })),
    ...data.payments
      .filter((p) => cInvoices.some((v) => v.invoice.id === p.invoice_id))
      .map((p) => {
        const inv = cInvoices.find((v) => v.invoice.id === p.invoice_id);
        return { at: p.paid_at, tag: "Payment", bad: false, text: `${money(p.amount, inv?.currency ?? currency)} received` };
      }),
    ...data.change_requests
      .filter((c) => projectIds.has(c.project_id))
      .map((c) => ({ at: c.requested_at, tag: "Change", bad: c.status === "absorbed", text: `${c.title} (${c.status})` })),
    ...data.waiting_periods
      .filter((w) => projectIds.has(w.project_id))
      .map((w) => ({ at: w.started_at, tag: "Waiting", bad: false, text: `Waiting on client${w.reason ? `: ${w.reason}` : ""}` })),
  ]
    .sort((a, z) => z.at.slice(0, 10).localeCompare(a.at.slice(0, 10)))
    .slice(0, 30);

  return (
    <Page
      title={client.name}
      description={[client.contact_name, client.email].filter(Boolean).join(" · ") || undefined}
      actions={
        <Button asChild variant="ghost" size="sm">
          <Link to="/app/clients">
            <ArrowLeft /> Clients
          </Link>
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border bg-card px-3 py-2.5">
            <div className="text-xs text-muted-foreground">Score · rank {view.rank} of {ranked.length}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2">
              <span className="num text-2xl font-medium">{view.score === null ? "—" : Math.round(view.score)}</span>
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
            {...(view.realRate !== null && view.realRate < data.workspace.target_hourly_rate ? { tone: "bad" as const } : {})}
          />
          <Stat label="Billed" value={money(view.revenue, currency)} note={`${hours(view.hours)} tracked`} />
          <Stat label="Owed" value={money(view.owed, currency)} note={view.overdue > 0 ? `${money(view.overdue, currency)} overdue` : "Nothing overdue"} {...(view.overdue > 0 ? { tone: "bad" as const } : {})} />
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Panel title="Score breakdown" aside={`${view.used} of 7 factors · ${Math.round(view.confidence * 100)}% confidence`}>
            <ul className="divide-y">
              {FACTORS.map((f) => {
                const value = view.factors[f.key];
                const weight = weights[f.key];
                return (
                  <li key={f.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-3 py-2">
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
                          × {weight} = {totalWeight > 0 ? ((value * weight) / totalWeight).toFixed(1) : "0"} pts
                        </span>
                      </div>
                    )}
                    {value === null ? null : (
                      <div className="col-span-2">
                        <Bar value={value} {...(value < 50 ? { tone: "bad" as const } : value < 65 ? { tone: "warn" as const } : {})} />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="border-t px-3 py-2 text-xs text-muted-foreground">
              Suggested action: <span className="text-foreground">{clientAction(view)}</span>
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
              <div className="flex flex-wrap gap-2 p-3">
                {HEADACHES.map(([label, severity]) => (
                  <Button
                    key={label}
                    variant="outline"
                    size="sm"
                    aria-label={`${label} (severity ${severity} of 4)`}
                    onClick={() => {
                      db.insert("interactions", {
                        client_id: client.id,
                        kind: "headache",
                        label,
                        severity,
                        occurred_at: new Date().toISOString(),
                        note: null,
                      });
                      toast.success(`Logged: ${label} (${severity}/4)`, { description: "The score has been updated." });
                    }}
                  >
                    <span>{label}</span>
                    <span className="num text-xs text-muted-foreground">{severity}/4</span>
                  </Button>
                ))}
              </div>
            </Panel>
            <Panel title="Projects">
              {cProjects.length === 0 ? (
                <EmptyState title="No projects yet" />
              ) : (
                <ul className="divide-y">
                  {cProjects.map((p) => (
                    <li key={p.project.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 px-3 py-2">
                      <Link to="/app/projects" search={{ project: p.project.id }} className="truncate font-medium hover:underline">
                        {p.project.name}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {p.project.status === "waiting" ? "Waiting on client" : p.project.status === "done" ? "Done" : `Due ${day(p.deadline)}`} · {hours(p.hoursTracked)}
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
                  <li key={v.invoice.id} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 px-3 py-2 sm:gap-3">
                    <Link to="/app/invoices/$invoiceId" params={{ invoiceId: v.invoice.id }} className="min-w-0 truncate hover:underline">
                      <span className="font-medium">{v.invoice.number}</span>
                      <span className="ml-2 text-xs text-muted-foreground">due {day(v.invoice.due_date)}</span>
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
              <EmptyState title="Nothing logged yet" body="Invoices, payments and headaches will show up here." />
            ) : (
              <ol className="divide-y">
                {timeline.map((e, i) => (
                  <li key={i} className="grid grid-cols-[4.75rem_minmax(0,1fr)] gap-2 px-3 py-1.5 sm:grid-cols-[5.5rem_minmax(0,1fr)] sm:gap-3">
                    <span className="num text-xs text-muted-foreground" title={dayYear(e.at.slice(0, 10))}>
                      {day(e.at.slice(0, 10))}
                    </span>
                    <span className="min-w-0 break-words">
                      <span className={e.bad ? "mr-2 text-xs font-medium text-destructive" : "mr-2 text-xs font-medium text-muted-foreground"}>{e.tag}</span>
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
