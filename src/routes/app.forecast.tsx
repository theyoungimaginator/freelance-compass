import { createFileRoute } from "@tanstack/react-router";
import { parseISO, addDays, format } from "date-fns";
import { EmptyState, NothingYet, Page, Panel, Stat, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Label } from "@/components/ui/label";
import { useInsights } from "@/hooks/use-insights";
import { day, hours, money, plural } from "@/lib/format";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/forecast")({
  head: () => ({ meta: [{ title: "Forecast · ClientRank" }] }),
  component: () => (
    <Page title="Forecast" description="Booked work for the next 8 weeks. Low weeks are flagged early enough to fill them.">
      <WorkspaceGate>{(data) => <Forecast data={data} />}</WorkspaceGate>
    </Page>
  ),
});

const STAGE = { new: "New", quote_due: "Quote due", quoted: "Quoted", won: "Won", lost: "Lost" } as const;

function Forecast({ data }: { data: WorkspaceData }) {
  const { weeks, capacity } = useInsights(data);
  const db = useDb();
  if (data.clients.length === 0) return <NothingYet data={data} what="booked work" />;

  const settings = data.forecast_settings[0];
  const lowAt = settings?.low_week_threshold_hours ?? 16;
  const low = weeks.filter((w) => w.low);
  const firstLow = low[0];
  const scale = Math.max(capacity, ...weeks.map((w) => w.hours + w.pipelineHours));
  const leads = data.leads.filter((l) => l.stage !== "won" && l.stage !== "lost");
  const save = (changes: { weekly_capacity_hours?: number; low_week_threshold_hours?: number }) =>
    db.saveSettings("forecast_settings", { weekly_capacity_hours: capacity, low_week_threshold_hours: lowAt, ...changes });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Booked, next 8 weeks" value={money(weeks.reduce((a, w) => a + w.value, 0))} note={`${hours(weeks.reduce((a, w) => a + w.hours, 0))} of work`} />
        <Stat label="Low weeks" value={String(low.length)} note={`Under ${hours(lowAt)} booked`} tone={low.length ? "warn" : "good"} />
        <Stat label="Dry spell starts" value={firstLow ? day(firstLow.start) : "None"} note={firstLow ? "First low week" : "Fully booked"} tone={firstLow ? "warn" : "good"} />
        <Stat label="Pipeline" value={money(leads.reduce((a, l) => a + ((l.est_value ?? 0) * l.probability) / 100, 0))} note="Weighted by chance of winning" />
      </div>

      <Panel title="Dry-spell radar" aside={`Capacity ${hours(capacity)} a week`}>
        <ol className="divide-y">
          {weeks.map((w, i) => (
            <li key={w.start} className="grid grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2">
              <div>
                <div className="num font-medium">{day(w.start)}</div>
                <div className="text-xs text-muted-foreground">{i === 0 ? "This week" : `to ${format(addDays(parseISO(w.start), 6), "MMM d")}`}</div>
              </div>
              <div className="min-w-0">
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-secondary" role="img" aria-label={`${hours(w.hours)} booked, ${hours(w.pipelineHours)} in pipeline`}>
                  <div className={cn("h-full", w.low ? "bg-warn" : "bg-primary")} style={{ width: `${(w.hours / scale) * 100}%` }} />
                  <div className="h-full bg-muted-foreground/30" style={{ width: `${(w.pipelineHours / scale) * 100}%` }} />
                </div>
                <p className="mt-1 truncate text-xs text-muted-foreground">
                  {w.items.length === 0 ? "Nothing booked" : w.items.map((x) => `${x.name} ${hours(x.hours)}`).join(" · ")}
                </p>
              </div>
              <div className="text-right">
                <div className="num">
                  {hours(w.hours)}
                  {w.pipelineHours > 0 ? <span className="text-muted-foreground"> +{hours(w.pipelineHours)}</span> : null}
                </div>
                {w.low ? (
                  <span className="inline-block rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-xs font-medium text-warn">Low week</span>
                ) : (
                  <span className="num text-xs text-muted-foreground">{money(w.value)}</span>
                )}
              </div>
            </li>
          ))}
        </ol>
        <p className="border-t px-3 py-2 text-xs text-muted-foreground">
          Solid bar: remaining task hours spread over the working days left until each deadline. Pale bar: quoted work, weighted by its chance of winning. Projects waiting on a client are not counted.
        </p>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title="Pipeline" aside={plural(leads.length, "open lead")}>
          {leads.length === 0 ? (
            <EmptyState title="No open leads" body="Leads you are quoting will show here and fill the pale part of the radar." />
          ) : (
            <ul className="divide-y">
              {leads.map((l) => (
                <li key={l.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <div className="truncate font-medium">{l.company ? `${l.company}: ${l.name}` : l.name}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {STAGE[l.stage]} · {l.probability}% likely{l.expected_start ? ` · starts ${day(l.expected_start)}` : ""}
                    </div>
                  </div>
                  <span className="num">{l.est_value === null ? "—" : money(l.est_value)}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel title="Forecast settings">
          <div className="grid grid-cols-2 gap-3 p-3">
            <div className="space-y-1.5">
              <Label htmlFor="fc-capacity">Hours you can work a week</Label>
              <CommitInput id="fc-capacity" type="number" min={1} max={100} value={capacity} onCommit={(v) => save({ weekly_capacity_hours: toNumber(v, capacity, 100) || capacity })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fc-low">Flag weeks under (hours)</Label>
              <CommitInput id="fc-low" type="number" min={0} max={100} value={lowAt} onCommit={(v) => save({ low_week_threshold_hours: toNumber(v, lowAt, 100) })} />
            </div>
          </div>
        </Panel>
      </div>
    </div>
  );
}
