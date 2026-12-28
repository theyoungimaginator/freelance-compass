import { createFileRoute, Link } from "@tanstack/react-router";
import { Mail } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, NothingYet, Page, Panel, Soon, Stat, TierBadge, Trend, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { useInsights } from "@/hooks/use-insights";
import { clientAction, invoiceAction, weakestFactor } from "@/lib/advice";
import { day, money, plural } from "@/lib/format";
import type { InvoiceView } from "@/lib/metrics";
import type { WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/today")({
  head: () => ({ meta: [{ title: "Today · ClientRank" }] }),
  component: () => (
    <Page title="Today" description="What needs you now, with one suggested action each.">
      <WorkspaceGate>{(data) => <Today data={data} />}</WorkspaceGate>
    </Page>
  ),
});

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

function Today({ data }: { data: WorkspaceData }) {
  const { invoices, ranked } = useInsights(data);
  if (data.clients.length === 0) return <NothingYet data={data} what="clients" />;

  const overdue = invoices.filter((v) => v.overdueDays > 0).sort((a, z) => z.overdueDays - a.overdueDays);
  const dueSoon = invoices
    .filter((v) => v.dueInDays !== null && v.dueInDays <= 7)
    .sort((a, z) => (a.dueInDays ?? 0) - (z.dueInDays ?? 0));
  const dropped = ranked.filter((v) => v.trend !== null && v.trend <= -5).sort((a, z) => (a.trend ?? 0) - (z.trend ?? 0));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Overdue" value={money(sum(overdue.map((v) => v.due)))} note={plural(overdue.length, "invoice")} tone={overdue.length ? "bad" : "good"} />
        <Stat label="Due this week" value={money(sum(dueSoon.map((v) => v.due)))} note={plural(dueSoon.length, "invoice")} />
        <Stat label="Owed in total" value={money(sum(invoices.map((v) => v.due)))} note="All sent, unpaid invoices" />
        <Stat label="Scores dropping" value={String(dropped.length)} note="Down 5 or more in four weeks" tone={dropped.length ? "warn" : "good"} />
      </div>

      <Panel title="Money overdue" aside={<Soon>Email reminders: placeholder</Soon>}>
        {overdue.length === 0 ? (
          <EmptyState title="Nothing overdue" body="Every sent invoice is still inside its payment terms." />
        ) : (
          <ul className="divide-y">
            {overdue.map((v) => (
              <InvoiceRow key={v.invoice.id} view={v} meta={`${v.overdueDays} days overdue`} bad remind />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Invoices due this week">
        {dueSoon.length === 0 ? (
          <EmptyState title="No invoices due in the next 7 days" />
        ) : (
          <ul className="divide-y">
            {dueSoon.map((v) => (
              <InvoiceRow
                key={v.invoice.id}
                view={v}
                meta={v.dueInDays === 0 ? "Due today" : `Due ${day(v.invoice.due_date)} · in ${plural(v.dueInDays ?? 0, "day")}`}
              />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Clients whose score dropped">
        {dropped.length === 0 ? (
          <EmptyState title="No scores dropped" body="No client is down 5 points or more against four weeks ago." />
        ) : (
          <ul className="divide-y">
            {dropped.map((v) => {
              const weak = weakestFactor(v);
              return (
                <li key={v.client.id} className="grid gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <Link to="/app/clients/$clientId" params={{ clientId: v.client.id }} className="truncate font-medium hover:underline">
                      {v.client.name}
                    </Link>
                    <span className="num">{v.score === null ? "—" : Math.round(v.score)}</span>
                    <TierBadge tier={v.tier} />
                    <Trend value={v.trend} />
                  </div>
                  <p className="min-w-0 text-muted-foreground">
                    {weak ? <span>Weakest: {weak.label.toLowerCase()} ({Math.round(weak.value)}). </span> : null}
                    <span className="text-foreground">{clientAction(v)}</span>
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function InvoiceRow({ view, meta, bad, remind }: { view: InvoiceView; meta: string; bad?: boolean; remind?: boolean }) {
  return (
    <li className="grid gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] sm:items-center">
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3">
        <div className="min-w-0">
          <Link to="/app/invoices/$invoiceId" params={{ invoiceId: view.invoice.id }} className="block truncate font-medium hover:underline">
            {view.client?.name ?? "Unknown client"}
          </Link>
          <span className={bad ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
            {view.invoice.number} · {meta}
          </span>
        </div>
        <span className="num shrink-0 font-medium">{money(view.due)}</span>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <p className="min-w-0">{invoiceAction(view)}</p>
        {remind ? (
          <Button
            variant="outline"
            size="xs"
            className="shrink-0"
            onClick={() => toast.info("Reminder emails are a placeholder", { description: "Sending email will be added later." })}
          >
            <Mail /> Draft reminder
          </Button>
        ) : null}
      </div>
    </li>
  );
}
