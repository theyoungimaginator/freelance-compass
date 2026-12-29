import { createFileRoute, Link } from "@tanstack/react-router";
import { startOfWeek } from "date-fns";
import { Bell, Clock, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, Page, Panel, TierBadge, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useInsights } from "@/hooks/use-insights";
import { clientAction } from "@/lib/advice";
import { computeForecast, DEFAULT_STAGE_PROBABILITIES, loadStageProbabilities } from "@/lib/forecast";
import { day, hours, isoDate } from "@/lib/format";
import { formatMajor } from "@/lib/money";
import type { Tier } from "@/lib/score";
import { useDb } from "@/lib/store";
import type { ReviewItem, WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/review")({
  head: () => ({ meta: [{ title: "Friday review · ClientRank" }] }),
  component: () => (
    <Page title="Friday review" description="Five ordered checks, at most 3 items each. Done in 10 minutes.">
      <WorkspaceGate>{(data) => <Review data={data} />}</WorkspaceGate>
    </Page>
  ),
});

type ReviewKind = ReviewItem["kind"];

interface ReminderPref {
  day: string;
  time: string;
}

const PREF_KEY = "clientrank:friday-review-reminder";

function loadReminderPref(): ReminderPref {
  if (typeof window === "undefined") return { day: "Friday", time: "09:00" };
  try {
    const raw = window.localStorage.getItem(PREF_KEY);
    if (!raw) return { day: "Friday", time: "09:00" };
    return JSON.parse(raw) as ReminderPref;
  } catch {
    return { day: "Friday", time: "09:00" };
  }
}

interface ReviewRow {
  kind: ReviewKind;
  refId: string;
  title: string;
  detail: string;
  actionLabel: string;
  to: "/app/invoices/$invoiceId" | "/app/projects" | "/app/forecast" | "/app/clients/$clientId";
  params?: Record<string, string>;
  tier?: Tier;
}

function Review({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const { now, invoices, projects, ranked } = useInsights(data);
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const weekStart = useMemo(() => isoDate(startOfWeek(now, { weekStartsOn: 1 })), [now]);
  const [showSnoozed, setShowSnoozed] = useState(false);
  const [pref, setPref] = useState<ReminderPref>({ day: "Friday", time: "09:00" });
  const [stageProbs, setStageProbs] = useState(() => ({ ...DEFAULT_STAGE_PROBABILITIES }));

  useEffect(() => {
    setPref(loadReminderPref());
    setStageProbs(loadStageProbabilities(data.workspace.id));
  }, [data.workspace.id]);
  const forecast = useMemo(
    () => computeForecast(data, projects, now, { stageProbabilities: stageProbs, useStageProbabilities: true }),
    [data, projects, now, stageProbs],
  );

  const reviewLookup = useMemo(() => {
    const map = new Map<string, ReviewItem>();
    for (const r of data.review_items) {
      if (r.week_start === weekStart) map.set(`${r.kind}:${r.ref_id}`, r);
    }
    return map;
  }, [data.review_items, weekStart]);

  const isSnoozed = (kind: ReviewKind, refId: string) => Boolean(reviewLookup.get(`${kind}:${refId}`)?.done);

  const toggleSnooze = (row: ReviewRow) => {
    const existing = reviewLookup.get(`${row.kind}:${row.refId}`);
    if (existing) {
      db.update("review_items", existing.id, { done: !existing.done });
      toast.success(existing.done ? "Restored to this week's review" : "Snoozed for this week");
    } else {
      db.insert("review_items", {
        week_start: weekStart,
        kind: row.kind,
        ref_id: row.refId,
        title: row.title,
        done: true,
      });
      toast.success("Snoozed for this week");
    }
  };

  const blocks = useMemo(() => {
    const chase: ReviewRow[] = invoices
      .filter((v) => v.overdueDays > 0)
      .sort((a, b) => b.overdueDays - a.overdueDays)
      .map((v) => ({
        kind: "chase",
        refId: v.invoice.id,
        title: `${v.client?.name ?? "Client"} — ${v.invoice.number}`,
        detail: `${formatMajor(v.due, currency)} · ${v.overdueDays}d overdue`,
        actionLabel: "Chase invoice",
        to: "/app/invoices/$invoiceId",
        params: { invoiceId: v.invoice.id },
      }));

    const waiting: ReviewRow[] = projects
      .filter((pv) => Boolean(pv.openWaiting))
      .map((pv) => ({
        kind: "waiting",
        refId: pv.project.id,
        title: `${pv.project.name}${pv.client ? ` · ${pv.client.name}` : ""}`,
        detail: `${pv.openWaiting?.reason ?? "Waiting on client"} · ${pv.waitingDays} working day(s) paused`,
        actionLabel: "Open project",
        to: "/app/projects",
      }));

    const quote: ReviewRow[] = data.leads
      .filter((l) => l.stage === "quote_due" || l.stage === "quoted")
      .sort((a, b) => (a.stage === "quote_due" ? -1 : 1) - (b.stage === "quote_due" ? -1 : 1))
      .map((l) => ({
        kind: "quote",
        refId: l.id,
        title: l.company ? `${l.company} — ${l.name}` : l.name,
        detail: l.stage === "quote_due" ? "Quote due to send" : `Quoted · follow up (${l.probability}%)`,
        actionLabel: "Open lead",
        to: "/app/forecast",
      }));

    const lowWeeks: ReviewRow[] = forecast.radarLowWeeks.map((w) => ({
      kind: "low_week",
      refId: w.start,
      title: `${w.label} (${day(w.start)} – ${day(w.end)})`,
      detail: `${hours(w.bookedHours)} booked of ${hours(w.capacity)} capacity`,
      actionLabel: "Plan outreach",
      to: "/app/forecast",
    }));

    const target = data.workspace.target_hourly_rate;
    const lowestFirst = ranked.slice().reverse();
    const repriceCandidate =
      lowestFirst.find((c) => c.tier.key === "let_go" || c.tier.key === "raise") ??
      lowestFirst.find((c) => c.realRate !== null && c.realRate < target * 0.85);
    const reprice: ReviewRow[] = repriceCandidate
      ? [
          {
            kind: "reprice",
            refId: repriceCandidate.client.id,
            title: repriceCandidate.client.name,
            detail: `${repriceCandidate.realRate ? `${formatMajor(repriceCandidate.realRate, currency, { decimals: false })}/h real rate · ` : ""}${clientAction(repriceCandidate)}`,
            actionLabel: "Review client",
            to: "/app/clients/$clientId",
            params: { clientId: repriceCandidate.client.id },
            tier: repriceCandidate.tier,
          },
        ]
      : [];

    return [
      { id: "chase" as const, title: "1. Money to chase", empty: "No overdue invoices to chase.", rows: chase, max: 3 },
      { id: "waiting" as const, title: "2. Work waiting on clients", empty: "Nothing currently blocked on clients.", rows: waiting, max: 3 },
      { id: "quote" as const, title: "3. Quotes to send or follow up", empty: "No open quotes waiting right now.", rows: quote, max: 3 },
      { id: "low_week" as const, title: "4. Upcoming low weeks", empty: "Weeks 3–8 are all above your minimum capacity.", rows: lowWeeks, max: 3 },
      { id: "reprice" as const, title: "5. One client to re-price", empty: "All scored clients look healthy on price.", rows: reprice, max: 1 },
    ];
  }, [invoices, projects, data.leads, data.workspace.target_hourly_rate, forecast.radarLowWeeks, ranked, currency]);

  const snoozedCount = data.review_items.filter((r) => r.week_start === weekStart && r.done).length;

  const savePref = (next: ReminderPref) => {
    setPref(next);
    try {
      window.localStorage.setItem(PREF_KEY, JSON.stringify(next));
      toast.success(`Weekly reminder set for ${next.day} at ${next.time}`);
    } catch {
      // Ignore storage quota errors.
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Week of {day(weekStart)} · snoozes persist in review history.</span>
        {snoozedCount > 0 ? (
          <Button variant="ghost" size="xs" onClick={() => setShowSnoozed((v) => !v)}>
            <RotateCcw /> {showSnoozed ? "Hide snoozed" : `Show ${snoozedCount} snoozed`}
          </Button>
        ) : null}
      </div>

      {blocks.map((block) => {
        const visible = block.rows
          .filter((r) => showSnoozed || !isSnoozed(r.kind, r.refId))
          .slice(0, block.max);
        return (
          <Panel key={block.id} title={block.title} aside={`Max ${block.max}`}>
            {visible.length === 0 ? (
              <EmptyState title={block.rows.length > 0 ? "All items snoozed for this week" : block.empty} />
            ) : (
              <ul className="divide-y">
                {visible.map((row) => {
                  const snoozed = isSnoozed(row.kind, row.refId);
                  return (
                    <li
                      key={`${row.kind}:${row.refId}`}
                      className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={snoozed ? "font-medium text-muted-foreground line-through" : "font-medium"}>
                            {row.title}
                          </span>
                          {row.tier ? <TierBadge tier={row.tier} /> : null}
                        </div>
                        <p className="text-xs text-muted-foreground">{row.detail}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button variant="ghost" size="xs" onClick={() => toggleSnooze(row)}>
                          <Clock /> {snoozed ? "Restore" : "Snooze"}
                        </Button>
                        {row.params ? (
                          <Button asChild size="xs">
                            <Link to={row.to} params={row.params as never}>
                              {row.actionLabel}
                            </Link>
                          </Button>
                        ) : (
                          <Button asChild size="xs">
                            <Link to={row.to}>{row.actionLabel}</Link>
                          </Button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        );
      })}

      <Panel title="Weekly reminder" aside="Optional · browser preference">
        <div className="flex flex-wrap items-end gap-3 p-3">
          <div className="space-y-1.5">
            <Label htmlFor="rev-day">Day</Label>
            <Select value={pref.day} onValueChange={(d) => savePref({ ...pref, day: d })}>
              <SelectTrigger id="rev-day" className="w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((d) => (
                  <SelectItem key={d} value={d}>
                    {d}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="rev-time">Time</Label>
            <Input
              id="rev-time"
              type="time"
              value={pref.time}
              onChange={(e) => savePref({ ...pref, time: e.target.value })}
              className="w-32"
            />
          </div>
          <p className="flex items-center gap-1.5 pb-1.5 text-xs text-muted-foreground">
            <Bell className="size-3.5 shrink-0" aria-hidden="true" />
            Scheduled email reminders are not yet enabled.
          </p>
        </div>
      </Panel>
    </div>
  );
}
