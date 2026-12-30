import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, Copy, ExternalLink, Mail } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, NothingYet, Page, Panel, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useInsights } from "@/hooks/use-insights";
import {
  buildActionQueue,
  hasScoreHistory,
  summarizeCurrencyMinor,
  type ActionFilter,
  type ActionItem,
} from "@/lib/action-queue";
import { clientAction, invoiceAction, weakestFactor } from "@/lib/advice";
import { computeForecast, DEFAULT_STAGE_PROBABILITIES, loadStageProbabilities } from "@/lib/forecast";
import { day, isoDate, plural } from "@/lib/format";
import { useLocalExt } from "@/lib/local-ext";
import type { InvoiceView } from "@/lib/metrics";
import { formatMinor } from "@/lib/money";
import {
  buildReminderSchedule,
  DEFAULT_REMINDER_LADDER,
  formatReminderForClipboard,
  loadReminderLadder,
  type ReminderStep,
} from "@/lib/reminders";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/today")({
  head: () => ({ meta: [{ title: "Today · ClientRank" }] }),
  component: () => (
    <Page title="Today" description="What needs you now, prioritised with one clear action each.">
      <WorkspaceGate>{(data) => <Today data={data} />}</WorkspaceGate>
    </Page>
  ),
});

function Today({ data }: { data: WorkspaceData }) {
  const { invoices, projects, ranked, now } = useInsights(data);
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const [ladder, setLadder] = useState<ReminderStep[]>(() => DEFAULT_REMINDER_LADDER.map((s) => ({ ...s })));
  const [stageProbs, setStageProbs] = useState(() => ({ ...DEFAULT_STAGE_PROBABILITIES }));
  const [draftTarget, setDraftTarget] = useState<InvoiceView | null>(null);
  const [filter, setFilter] = useState<ActionFilter>("all");

  useEffect(() => {
    setLadder(loadReminderLadder(data.workspace.id));
    setStageProbs(loadStageProbabilities(data.workspace.id));
  }, [data.workspace.id]);

  const forecast = useMemo(
    () =>
      computeForecast(data, projects, now, {
        stageProbabilities: stageProbs,
        useStageProbabilities: true,
      }),
    [data, projects, now, stageProbs],
  );

  const scoreHistoryPresent = useMemo(() => hasScoreHistory(data), [data]);

  const overdue = useMemo(
    () => invoices.filter((v) => v.overdueDays > 0 && v.dueCents > 0),
    [invoices],
  );
  const dueSoon = useMemo(
    () => invoices.filter((v) => v.dueInDays !== null && v.dueInDays >= 0 && v.dueInDays <= 7 && v.dueCents > 0),
    [invoices],
  );
  const waitingLong = useMemo(
    () => projects.filter((pv) => Boolean(pv.openWaiting) && pv.project.status !== "done" && pv.waitingDays >= 5),
    [projects],
  );
  const allWaitingCount = useMemo(
    () => projects.filter((pv) => Boolean(pv.openWaiting) && pv.project.status !== "done").length,
    [projects],
  );

  const overdueTotals = useMemo(
    () => summarizeCurrencyMinor(overdue.map((v) => ({ amountMinor: v.dueCents, currency: v.currency })), currency),
    [overdue, currency],
  );
  const dueSoonTotals = useMemo(
    () => summarizeCurrencyMinor(dueSoon.map((v) => ({ amountMinor: v.dueCents, currency: v.currency })), currency),
    [dueSoon, currency],
  );

  const queue = useMemo(
    () =>
      buildActionQueue({
        invoices,
        projects,
        ranked,
        forecast,
        scoreHistoryPresent,
        formatWeekDate: day,
        formatDueDate: day,
        invoiceActionText: invoiceAction,
        clientActionText: clientAction,
        weakestFactorLabel: (v) => {
          const w = weakestFactor(v);
          return w ? `${w.label.toLowerCase()} (${Math.round(w.value)})` : null;
        },
      }),
    [invoices, projects, ranked, forecast, scoreHistoryPresent],
  );

  const visibleQueue = useMemo(
    () => (filter === "all" ? queue : queue.filter((item) => item.filter === filter)),
    [queue, filter],
  );

  if (data.clients.length === 0) return <NothingYet data={data} what="clients" />;

  const toggleFilter = (next: Exclude<ActionFilter, "all">) => {
    setFilter((prev) => (prev === next ? "all" : next));
  };

  const hasMixedCurrencies = overdueTotals.mixed || dueSoonTotals.mixed;

  return (
    <div className="space-y-4">
      {/* Compact clickable summary strip */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4" role="group" aria-label="Filter action queue">
        <SummaryTile
          label="Money overdue"
          value={overdueTotals.label}
          note={
            overdueTotals.mixed
              ? `${plural(overdue.length, "invoice")} · mixed currencies`
              : plural(overdue.length, "invoice")
          }
          tone={overdue.length > 0 ? "bad" : "good"}
          active={filter === "overdue"}
          onClick={() => toggleFilter("overdue")}
        />
        <SummaryTile
          label="Invoices due this week"
          value={dueSoonTotals.label}
          note={
            dueSoonTotals.mixed
              ? `${plural(dueSoon.length, "invoice")} · mixed currencies`
              : `${plural(dueSoon.length, "invoice")} due in 7d`
          }
          tone={dueSoon.length > 0 ? "warn" : undefined}
          active={filter === "due_soon"}
          onClick={() => toggleFilter("due_soon")}
        />
        <SummaryTile
          label="Waiting on client"
          value={String(allWaitingCount)}
          note={
            waitingLong.length > 0
              ? `${waitingLong.length} paused 5+ working d`
              : "None paused 5+ working d"
          }
          tone={waitingLong.length > 0 ? "warn" : undefined}
          active={filter === "waiting"}
          onClick={() => toggleFilter("waiting")}
        />
        <SummaryTile
          label="Low forecast weeks"
          value={String(forecast.radarLowWeeks.length)}
          note={`Weeks 3–8 under ${forecast.minCapacityPct}%`}
          tone={forecast.radarLowWeeks.length > 0 ? "warn" : "good"}
          active={filter === "low_week"}
          onClick={() => toggleFilter("low_week")}
        />
      </div>

      {hasMixedCurrencies ? (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2 text-xs text-warn">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Mixed currencies detected across unpaid invoices — totals are shown separately by currency and are never summed together.
          </span>
        </div>
      ) : null}

      <Panel
        title="Do these next"
        aside={
          <div className="flex items-center gap-2">
            {filter !== "all" ? (
              <Button type="button" variant="ghost" size="xs" onClick={() => setFilter("all")}>
                Show all ({queue.length})
              </Button>
            ) : (
              <span>{plural(queue.length, "item")}</span>
            )}
          </div>
        }
      >
        {visibleQueue.length === 0 ? (
          <EmptyState
            title={filter === "all" ? "All clear for today" : "Nothing in this filter"}
            body={
              filter === "all"
                ? "No overdue invoices, upcoming 7-day due dates, stalled client waits, score drops, or low forecast weeks right now."
                : "Try showing all items to view other priorities."
            }
            action={
              filter !== "all" ? (
                <Button type="button" variant="outline" size="sm" onClick={() => setFilter("all")}>
                  Show all items
                </Button>
              ) : (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button asChild variant="outline" size="sm">
                    <Link to="/app/projects">Check projects</Link>
                  </Button>
                  <Button asChild variant="outline" size="sm">
                    <Link to="/app/forecast">Review forecast</Link>
                  </Button>
                </div>
              )
            }
          />
        ) : (
          <ul className="divide-y">
            {visibleQueue.map((item) => (
              <ActionQueueRow key={item.id} item={item} onDraftReminder={setDraftTarget} />
            ))}
          </ul>
        )}
      </Panel>

      {/* Compact score-drop status & honest score history disclosure */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs">
        <span className="font-medium text-foreground">Clients whose score dropped</span>
        {!scoreHistoryPresent ? (
          <span className="text-muted-foreground">
            No score history yet — alerts appear once snapshots accumulate over 4 weeks.
          </span>
        ) : (
          <button
            type="button"
            className="text-primary hover:underline"
            onClick={() => toggleFilter("score_drop")}
          >
            {(() => {
              const count = queue.filter((i) => i.kind === "score_drop").length;
              return count === 0
                ? "None down 5+ points in 4 weeks"
                : `${count} down 5+ points — filter queue`;
            })()}
          </button>
        )}
      </div>

      <ReminderPreviewDialog
        data={data}
        view={draftTarget}
        ladder={ladder}
        now={now}
        onClose={() => setDraftTarget(null)}
      />
    </div>
  );
}

function SummaryTile({
  label,
  value,
  note,
  tone,
  active,
  onClick,
}: {
  label: string;
  value: string;
  note: string;
  tone?: "bad" | "warn" | "good" | undefined;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        active && "border-primary bg-primary/5 ring-1 ring-primary",
      )}
    >
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          "num mt-0.5 truncate text-lg font-medium sm:text-xl",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-warn",
          tone === "good" && "text-primary",
        )}
      >
        {value}
      </div>
      <div className="mt-0.5 truncate text-xs text-muted-foreground">{note}</div>
    </button>
  );
}

function ActionQueueRow({
  item,
  onDraftReminder,
}: {
  item: ActionItem;
  onDraftReminder: (v: InvoiceView) => void;
}) {
  return (
    <li className="flex flex-col gap-2 px-3 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="font-medium text-foreground">{item.title}</span>
          <span className="text-xs text-muted-foreground">{item.subtitle}</span>
        </div>
        <p className="text-sm text-foreground/90">{item.reason}</p>
        <p
          className={cn(
            "text-xs",
            item.tone === "bad"
              ? "text-destructive"
              : item.tone === "warn"
                ? "text-warn"
                : "text-muted-foreground",
          )}
        >
          {item.dateLabel}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 sm:shrink-0 sm:flex-nowrap sm:justify-end">
        <span className="num text-sm font-medium text-foreground">{item.stake}</span>
        {item.invoiceView ? (
          <Button type="button" variant="outline" size="sm" onClick={() => onDraftReminder(item.invoiceView!)}>
            <Mail /> {item.actionLabel}
          </Button>
        ) : item.link ? (
          <Button asChild variant="outline" size="sm">
            {item.link.to === "/app/invoices/$invoiceId" ? (
              <Link to={item.link.to} params={item.link.params}>
                {item.actionLabel}
              </Link>
            ) : item.link.to === "/app/clients/$clientId" ? (
              <Link to={item.link.to} params={item.link.params}>
                {item.actionLabel}
              </Link>
            ) : item.link.to === "/app/projects" ? (
              <Link to={item.link.to} search={item.link.search}>
                {item.actionLabel}
              </Link>
            ) : (
              <Link to={item.link.to} hash={item.link.hash}>
                {item.actionLabel}
              </Link>
            )}
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function ReminderPreviewDialog({
  data,
  view,
  ladder,
  now,
  onClose,
}: {
  data: WorkspaceData;
  view: InvoiceView | null;
  ladder: ReminderStep[];
  now: Date;
  onClose: () => void;
}) {
  const db = useDb();
  const ext = useLocalExt(data.workspace.id);

  const pausedByLeave = useMemo(() => {
    if (!ext.pauseRemindersDuringLeave) return false;
    const todayIso = isoDate(now);
    return data.leave_periods.some((lp) => {
      const start = typeof lp["starts_on"] === "string" ? lp["starts_on"].slice(0, 10) : "";
      const end = typeof lp["ends_on"] === "string" ? lp["ends_on"].slice(0, 10) : start;
      return Boolean(start && end && start <= todayIso && todayIso <= end);
    });
  }, [ext.pauseRemindersDuringLeave, data.leave_periods, now]);

  const schedule = useMemo(() => {
    if (!view) return null;
    return buildReminderSchedule(
      ladder,
      { status: view.invoice.status, due_date: view.invoice.due_date, number: view.invoice.number },
      {
        clientName: view.client?.contact_name || view.client?.name || "there",
        dueMinor: view.dueCents,
        currency: view.currency,
        fromName: data.workspace.name,
        paymentLink: data.workspace.payment_link,
      },
      now,
      { pausedByLeave },
    );
  }, [ladder, view, data.workspace.name, data.workspace.payment_link, now, pausedByLeave]);

  const [stepId, setStepId] = useState<string>("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");

  useEffect(() => {
    if (!schedule) return;
    const initial = schedule.next ?? schedule.items.find((i) => i.step.enabled) ?? schedule.items[0];
    if (initial) {
      setStepId(initial.step.id);
      setSubject(initial.subject);
      setBody(initial.body);
    }
  }, [schedule]);

  const handleStepChange = (nextId: string) => {
    setStepId(nextId);
    const picked = schedule?.items.find((i) => i.step.id === nextId);
    if (picked) {
      setSubject(picked.subject);
      setBody(picked.body);
    }
  };

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(formatReminderForClipboard({ subject, body }));
      toast.success("Reminder draft copied");
    } catch {
      toast.error("Could not copy draft", { description: "Select and copy the message text manually." });
    }
  };

  const recordDraftPrepared = () => {
    if (!view) return;
    db.insert("interactions", {
      client_id: view.invoice.client_id,
      kind: "note",
      label: `Reminder draft prepared for ${view.invoice.number}`,
      severity: null,
      occurred_at: new Date().toISOString(),
      note: subject.trim() || null,
    });
    toast.success("Recorded note: reminder draft prepared");
    onClose();
  };

  const recipientEmail = view?.client?.email?.trim() || "";
  const mailtoHref = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  return (
    <Dialog open={Boolean(view)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Reminder preview · {view?.invoice.number}</DialogTitle>
          <DialogDescription>
            Copy/open draft — email is not sent automatically.
          </DialogDescription>
        </DialogHeader>

        {view && schedule ? (
          <div className="space-y-3">
            {!schedule.active && schedule.stoppedReason ? (
              <p role="status" className="rounded border bg-secondary/40 px-2.5 py-1.5 text-xs text-muted-foreground">
                {schedule.stoppedReason}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {view.client?.name ?? "Client"} · {formatMinor(view.dueCents, view.currency)} due
              </span>
              <span>{recipientEmail ? `To: ${recipientEmail}` : "No client email on file"}</span>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="today-reminder-step">Reminder stage</Label>
              <Select value={stepId} onValueChange={handleStepChange}>
                <SelectTrigger id="today-reminder-step">
                  <SelectValue placeholder="Choose a reminder stage" />
                </SelectTrigger>
                <SelectContent>
                  {schedule.items.map((item) => (
                    <SelectItem key={item.step.id} value={item.step.id}>
                      {item.step.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="today-reminder-subject">Subject</Label>
              <Input id="today-reminder-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="today-reminder-body">Message</Label>
              <Textarea id="today-reminder-body" rows={7} value={body} onChange={(e) => setBody(e.target.value)} />
            </div>
          </div>
        ) : null}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => void copyEmail()}>
              <Copy /> Copy draft
            </Button>
            <Button asChild type="button" variant="outline" size="sm">
              <a href={mailtoHref}>
                <ExternalLink /> Open mail app
              </a>
            </Button>
          </div>
          <Button type="button" size="sm" variant="secondary" onClick={recordDraftPrepared}>
            Record draft prepared
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
