import { createFileRoute, Link } from "@tanstack/react-router";
import { addDays, startOfWeek } from "date-fns";
import { Bell, CheckCircle2, Clock, RotateCcw } from "lucide-react";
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
import { updateLocalExt, useLocalExt } from "@/lib/local-ext";
import { formatMinor } from "@/lib/money";
import type { Tier } from "@/lib/score";
import { useDb } from "@/lib/store";
import type { ReviewItem, WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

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
  link:
    | { to: "/app/invoices/$invoiceId"; params: { invoiceId: string } }
    | { to: "/app/projects"; search: { project: string } }
    | { to: "/app/forecast"; hash: string }
    | { to: "/app/clients/$clientId"; params: { clientId: string } };
  tier?: Tier;
}

function reviewItemKey(weekStart: string, kind: ReviewKind, refId: string): string {
  return `${weekStart}:${kind}:${refId}`;
}

function Review({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const ext = useLocalExt(data.workspace.id);
  const { now, invoices, projects, ranked } = useInsights(data);
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const weekStart = useMemo(() => isoDate(startOfWeek(now, { weekStartsOn: 1 })), [now]);
  const [showHidden, setShowHidden] = useState(false);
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

  const getItemState = (kind: ReviewKind, refId: string): { state: "open" | "handled" | "snoozed"; snoozedUntil: string | null } => {
    const snoozedKey = reviewItemKey(weekStart, kind, refId);
    const snoozedUntil = ext.reviewSnoozedUntil[snoozedKey] ?? null;
    const item = reviewLookup.get(`${kind}:${refId}`);
    if (snoozedUntil) {
      return { state: "snoozed", snoozedUntil };
    }
    if (item?.done) {
      return { state: "handled", snoozedUntil: null };
    }
    return { state: "open", snoozedUntil: null };
  };

  const setSnoozeUntil = (row: ReviewRow, untilDate: string | null) => {
    const snoozedKey = reviewItemKey(weekStart, row.kind, row.refId);
    updateLocalExt(data.workspace.id, (prev) => {
      const next = { ...prev.reviewSnoozedUntil };
      if (untilDate) next[snoozedKey] = untilDate;
      else delete next[snoozedKey];
      return { ...prev, reviewSnoozedUntil: next };
    });
    db.upsertReviewItem({
      week_start: weekStart,
      kind: row.kind,
      ref_id: row.refId,
      title: row.title,
      done: Boolean(untilDate),
    });
    toast.success(untilDate ? `Snoozed until ${day(untilDate)}` : "Restored to this week's review");
  };

  const toggleHandled = (row: ReviewRow) => {
    const { state } = getItemState(row.kind, row.refId);
    const snoozedKey = reviewItemKey(weekStart, row.kind, row.refId);
    // Clear any snooze when explicitly marking handled or reopening
    updateLocalExt(data.workspace.id, (prev) => {
      if (!(snoozedKey in prev.reviewSnoozedUntil)) return prev;
      const next = { ...prev.reviewSnoozedUntil };
      delete next[snoozedKey];
      return { ...prev, reviewSnoozedUntil: next };
    });
    const nextDone = state !== "handled";
    db.upsertReviewItem({
      week_start: weekStart,
      kind: row.kind,
      ref_id: row.refId,
      title: row.title,
      done: nextDone,
    });
    toast.success(nextDone ? "Marked as handled" : "Reopened item");
  };

  const blocks = useMemo(() => {
    const chase: ReviewRow[] = invoices
      .filter((v) => v.overdueDays > 0 && v.dueCents > 0)
      .sort((a, b) => b.overdueDays - a.overdueDays)
      .map((v) => ({
        kind: "chase",
        refId: v.invoice.id,
        title: `${v.client?.name ?? "Client"} — ${v.invoice.number}`,
        detail: `${formatMinor(v.dueCents, v.currency, { decimals: true })} · ${v.overdueDays}d overdue`,
        actionLabel: "Chase invoice",
        link: { to: "/app/invoices/$invoiceId", params: { invoiceId: v.invoice.id } },
      }));

    const waiting: ReviewRow[] = projects
      .filter((pv) => Boolean(pv.openWaiting) && pv.project.status !== "done")
      .map((pv) => ({
        kind: "waiting",
        refId: pv.project.id,
        title: `${pv.project.name}${pv.client ? ` · ${pv.client.name}` : ""}`,
        detail: `${pv.openWaiting?.reason?.trim() || "Waiting on client"} · ${pv.waitingDays} working day(s) paused`,
        actionLabel: "Open project",
        link: { to: "/app/projects", search: { project: pv.project.id } },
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
        link: { to: "/app/forecast", hash: "leads" },
      }));

    const lowWeeks: ReviewRow[] = forecast.radarLowWeeks.map((w) => ({
      kind: "low_week",
      refId: w.start,
      title: `${w.label} (${day(w.start)} – ${day(w.end)})`,
      detail: `${hours(w.bookedHours)} booked of ${hours(w.capacity)} capacity`,
      actionLabel: "Plan outreach",
      link: { to: "/app/forecast", hash: "outreach" },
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
            detail: `${repriceCandidate.realRate ? `${formatMinor(Math.round(repriceCandidate.realRate * 100), currency, { decimals: false })}/h real rate · ` : ""}${clientAction(repriceCandidate)}`,
            actionLabel: "Review client",
            link: { to: "/app/clients/$clientId", params: { clientId: repriceCandidate.client.id } },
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

  const counts = useMemo(() => {
    let open = 0;
    let handled = 0;
    let snoozed = 0;
    for (const block of blocks) {
      for (const row of block.rows.slice(0, block.max)) {
        const s = getItemState(row.kind, row.refId).state;
        if (s === "handled") handled += 1;
        else if (s === "snoozed") snoozed += 1;
        else open += 1;
      }
    }
    return { open, handled, snoozed };
  }, [blocks, reviewLookup, ext.reviewSnoozedUntil, weekStart]);

  const savePref = (next: ReminderPref) => {
    setPref(next);
    try {
      window.localStorage.setItem(PREF_KEY, JSON.stringify(next));
      toast.success(`Preference saved locally for ${next.day} at ${next.time}`);
    } catch {
      // Ignore storage quota errors.
    }
  };

  const nextWeekIso = isoDate(addDays(now, 7));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          Week of {day(weekStart)} ·{" "}
          <span className="font-medium text-foreground">{counts.open} open</span> · {counts.handled} handled · {counts.snoozed} snoozed
        </span>
        {counts.handled + counts.snoozed > 0 ? (
          <Button variant="ghost" size="xs" onClick={() => setShowHidden((v) => !v)}>
            <RotateCcw /> {showHidden ? "Hide handled & snoozed" : `Show ${counts.handled + counts.snoozed} handled / snoozed`}
          </Button>
        ) : null}
      </div>

      {blocks.map((block) => {
        const capped = block.rows.slice(0, block.max);
        const visible = showHidden
          ? capped
          : capped.filter((r) => getItemState(r.kind, r.refId).state === "open");
        return (
          <Panel key={block.id} title={block.title} aside={`Max ${block.max}`}>
            {visible.length === 0 ? (
              <EmptyState
                title={capped.length > 0 ? "All items handled or snoozed for this week" : block.empty}
              />
            ) : (
              <ul className="divide-y">
                {visible.map((row) => {
                  const { state, snoozedUntil } = getItemState(row.kind, row.refId);
                  return (
                    <li
                      key={`${row.kind}:${row.refId}`}
                      className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={cn(
                              "font-medium",
                              state !== "open" && "text-muted-foreground line-through",
                            )}
                          >
                            {row.title}
                          </span>
                          {row.tier ? <TierBadge tier={row.tier} /> : null}
                          {state === "handled" ? (
                            <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[0.6875rem] font-medium text-primary">
                              Handled
                            </span>
                          ) : state === "snoozed" ? (
                            <span className="rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-[0.6875rem] font-medium text-warn">
                              Snoozed{snoozedUntil ? ` until ${day(snoozedUntil)}` : ""}
                            </span>
                          ) : null}
                        </div>
                        <p className="text-xs text-muted-foreground">{row.detail}</p>
                      </div>
                      <div className="flex flex-wrap shrink-0 items-center gap-1.5">
                        <Button variant="ghost" size="xs" onClick={() => toggleHandled(row)}>
                          <CheckCircle2 /> {state === "handled" ? "Reopen" : "Handled"}
                        </Button>
                        {state === "snoozed" ? (
                          <Button variant="ghost" size="xs" onClick={() => setSnoozeUntil(row, null)}>
                            <Clock /> Unsnooze
                          </Button>
                        ) : (
                          <Button variant="ghost" size="xs" onClick={() => setSnoozeUntil(row, nextWeekIso)}>
                            <Clock /> Snooze 7d
                          </Button>
                        )}
                        <Button asChild size="xs">
                          {row.link.to === "/app/invoices/$invoiceId" ? (
                            <Link to={row.link.to} params={row.link.params}>
                              {row.actionLabel}
                            </Link>
                          ) : row.link.to === "/app/clients/$clientId" ? (
                            <Link to={row.link.to} params={row.link.params}>
                              {row.actionLabel}
                            </Link>
                          ) : row.link.to === "/app/projects" ? (
                            <Link to={row.link.to} search={row.link.search}>
                              {row.actionLabel}
                            </Link>
                          ) : (
                            <Link to={row.link.to} hash={row.link.hash}>
                              {row.actionLabel}
                            </Link>
                          )}
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        );
      })}

      <Panel title="Weekly reminder" aside="Saved locally · no background delivery">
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
            Reminder preference is saved locally only. Background email or push delivery is not enabled yet.
          </p>
        </div>
      </Panel>
    </div>
  );
}
