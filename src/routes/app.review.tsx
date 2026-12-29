import { createFileRoute, Link } from "@tanstack/react-router";
import { startOfWeek } from "date-fns";
import type { ReactNode } from "react";
import { NothingYet, Page, Panel, WorkspaceGate } from "@/components/bits";
import { Checkbox } from "@/components/ui/checkbox";
import { useInsights } from "@/hooks/use-insights";
import { day, hours, isoDate, money, plural } from "@/lib/format";
import { useDb } from "@/lib/store";
import type { ReviewItem, WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/review")({
  head: () => ({ meta: [{ title: "Weekly review · ClientRank" }] }),
  component: () => (
    <Page title="Weekly review" description="Ten minutes, once a week: chase, waiting, quote, low weeks, one client to re-price.">
      <WorkspaceGate>{(data) => <Review data={data} />}</WorkspaceGate>
    </Page>
  ),
});

interface Item {
  kind: ReviewItem["kind"];
  ref: string;
  title: string;
  detail: string;
  link?: ReactNode;
}

function Review({ data }: { data: WorkspaceData }) {
  const { invoices, projects, weeks, ranked, now } = useInsights(data);
  const db = useDb();
  if (data.clients.length === 0) return <NothingYet data={data} what="review items" />;

  const week = isoDate(startOfWeek(now, { weekStartsOn: 1 }));
  const target = data.workspace.target_hourly_rate;
  const projectName = new Map(data.projects.map((p) => [p.id, p.name]));
  const reprice = ranked
    .filter((v) => v.realRate !== null && v.realRate < target)
    .sort((a, z) => (a.realRate ?? 0) - (z.realRate ?? 0))[0];

  const sections: { kind: ReviewItem["kind"]; title: string; empty: string; items: Item[] }[] = [
    {
      kind: "chase",
      title: "Chase",
      empty: "No overdue invoices to chase.",
      items: invoices
        .filter((v) => v.overdueDays > 0)
        .map((v) => ({
          kind: "chase",
          ref: v.invoice.id,
          title: `${v.client?.name ?? "Client"}: ${money(v.due)}`,
          detail: `${v.invoice.number}, ${plural(v.overdueDays, "day")} overdue`,
          link: (
            <Link to="/app/invoices/$invoiceId" params={{ invoiceId: v.invoice.id }} className="text-primary underline-offset-4 hover:underline">
              Open
            </Link>
          ),
        })),
    },
    {
      kind: "waiting",
      title: "Waiting on clients",
      empty: "No project is waiting on a client.",
      items: projects
        .filter((p) => p.openWaiting)
        .map((p) => ({
          kind: "waiting",
          ref: p.project.id,
          title: `${p.client?.name ?? "Client"}: ${p.project.name}`,
          detail: `Nudge them. Waiting since ${day(p.openWaiting?.started_at.slice(0, 10) ?? null)}${p.openWaiting?.reason ? ` for: ${p.openWaiting.reason}` : ""}`,
          link: (
            <Link to="/app/projects" search={{ project: p.project.id }} className="text-primary underline-offset-4 hover:underline">
              Open
            </Link>
          ),
        })),
    },
    {
      kind: "quote",
      title: "Quote",
      empty: "No quotes waiting to be written.",
      items: [
        ...data.leads
          .filter((l) => l.stage === "quote_due")
          .map((l): Item => ({
            kind: "quote",
            ref: l.id,
            title: l.company ? `${l.company}: ${l.name}` : l.name,
            detail: `New work${l.est_value ? `, about ${money(l.est_value)}` : ""}${l.note ? `. ${l.note}` : ""}`,
          })),
        ...data.change_requests
          .filter((c) => c.status === "requested")
          .map((c): Item => ({
            kind: "quote",
            ref: c.id,
            title: `Change request: ${c.title}`,
            detail: `${projectName.get(c.project_id) ?? "Project"}. Quote it before starting${c.amount ? `, about ${money(c.amount)}` : ""}`,
          })),
      ],
    },
    {
      kind: "low_week",
      title: "Low weeks",
      empty: "No low weeks in the next 8 weeks.",
      items: weeks
        .filter((w) => w.low)
        .map((w) => ({
          kind: "low_week",
          ref: w.start,
          title: `Week of ${day(w.start)}`,
          detail: `${hours(w.hours)} booked. Line up work or pull a project forward`,
        })),
    },
    {
      kind: "reprice",
      title: "One client to re-price",
      empty: "Every client with tracked time earns your target rate.",
      items: reprice
        ? [
            {
              kind: "reprice",
              ref: reprice.client.id,
              title: reprice.client.name,
              detail: `Earns ${money(reprice.realRate ?? 0)}/h against your ${money(target)}/h target. Raise the next quote by ${Math.round((target / (reprice.realRate ?? target) - 1) * 100)}%`,
              link: (
                <Link to="/app/clients/$clientId" params={{ clientId: reprice.client.id }} className="text-primary underline-offset-4 hover:underline">
                  Open
                </Link>
              ),
            },
          ]
        : [],
    },
  ];

  const saved = (item: Item) => data.review_items.find((r) => r.week_start === week && r.kind === item.kind && r.ref_id === item.ref);
  const toggle = (item: Item, done: boolean) => {
    const row = saved(item);
    if (row) db.update("review_items", row.id, { done });
    else db.insert("review_items", { week_start: week, kind: item.kind, ref_id: item.ref, title: item.title, done });
  };
  const all = sections.flatMap((s) => s.items);
  const doneCount = all.filter((i) => saved(i)?.done).length;

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground">
        Week of {day(week)} · <span className="num text-foreground">{doneCount}</span> of <span className="num text-foreground">{all.length}</span> done
      </p>
      {sections.map((section) => (
        <Panel key={section.kind} title={section.title} aside={section.items.length ? String(section.items.length) : undefined}>
          {section.items.length === 0 ? (
            <p className="px-3 py-3 text-muted-foreground">{section.empty}</p>
          ) : (
            <ul className="divide-y">
              {section.items.map((item) => {
                const done = saved(item)?.done ?? false;
                const id = `review-${item.kind}-${item.ref}`;
                return (
                  <li key={id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-3 py-2">
                    <Checkbox id={id} className="mt-0.5" checked={done} onCheckedChange={(c) => toggle(item, c === true)} />
                    <label htmlFor={id} className={cn("min-w-0", done && "text-muted-foreground line-through")}>
                      <span className="block font-medium">{item.title}</span>
                      <span className="block text-xs text-muted-foreground">{item.detail}</span>
                    </label>
                    {item.link ?? null}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      ))}
    </div>
  );
}
