import { createFileRoute, Link } from "@tanstack/react-router";
import { Copy, ExternalLink, Mail } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, NothingYet, Page, Panel, Stat, TierBadge, Trend, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useInsights } from "@/hooks/use-insights";
import { clientAction, invoiceAction, weakestFactor } from "@/lib/advice";
import { day, isoDate, plural } from "@/lib/format";
import { useLocalExt } from "@/lib/local-ext";
import type { InvoiceView } from "@/lib/metrics";
import { formatMajor, formatMinor } from "@/lib/money";
import {
  buildReminderSchedule,
  DEFAULT_REMINDER_LADDER,
  formatReminderForClipboard,
  loadReminderLadder,
  type ReminderStep,
} from "@/lib/reminders";
import { useDb } from "@/lib/store";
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
  const { invoices, ranked, now } = useInsights(data);
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const [ladder, setLadder] = useState<ReminderStep[]>(() => DEFAULT_REMINDER_LADDER.map((s) => ({ ...s })));
  const [draftTarget, setDraftTarget] = useState<InvoiceView | null>(null);

  useEffect(() => {
    setLadder(loadReminderLadder(data.workspace.id));
  }, [data.workspace.id]);

  if (data.clients.length === 0) return <NothingYet data={data} what="clients" />;

  const overdue = invoices.filter((v) => v.overdueDays > 0).sort((a, z) => z.overdueDays - a.overdueDays);
  const dueSoon = invoices
    .filter((v) => v.dueInDays !== null && v.dueInDays <= 7)
    .sort((a, z) => (a.dueInDays ?? 0) - (z.dueInDays ?? 0));
  const dropped = ranked.filter((v) => v.trend !== null && v.trend <= -5).sort((a, z) => (a.trend ?? 0) - (z.trend ?? 0));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Overdue"
          value={formatMajor(sum(overdue.map((v) => v.due)), currency, { decimals: false })}
          note={plural(overdue.length, "invoice")}
          tone={overdue.length ? "bad" : "good"}
        />
        <Stat
          label="Due this week"
          value={formatMajor(sum(dueSoon.map((v) => v.due)), currency, { decimals: false })}
          note={plural(dueSoon.length, "invoice")}
        />
        <Stat
          label="Owed in total"
          value={formatMajor(sum(invoices.map((v) => v.due)), currency, { decimals: false })}
          note="All sent, unpaid invoices"
        />
        <Stat
          label="Scores dropping"
          value={String(dropped.length)}
          note="Down 5 or more in four weeks"
          tone={dropped.length ? "warn" : "good"}
        />
      </div>

      <Panel title="Money overdue">
        {overdue.length === 0 ? (
          <EmptyState title="Nothing overdue" body="Every sent invoice is still inside its payment terms." />
        ) : (
          <ul className="divide-y">
            {overdue.map((v) => (
              <InvoiceRow
                key={v.invoice.id}
                view={v}
                meta={`${v.overdueDays} days overdue`}
                bad
                onRemind={() => setDraftTarget(v)}
              />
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

function InvoiceRow({
  view,
  meta,
  bad,
  onRemind,
}: {
  view: InvoiceView;
  meta: string;
  bad?: boolean;
  onRemind?: () => void;
}) {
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
        <span className="num shrink-0 font-medium">{formatMinor(view.dueCents, view.currency, { decimals: false })}</span>
      </div>
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <p className="min-w-0">{invoiceAction(view)}</p>
        {onRemind ? (
          <Button variant="outline" size="xs" className="shrink-0" onClick={onRemind}>
            <Mail /> Draft reminder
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
      toast.success("Reminder email copied");
    } catch {
      toast.error("Could not copy email", { description: "Select and copy the message text manually." });
    }
  };

  const logSent = () => {
    if (!view) return;
    db.insert("interactions", {
      client_id: view.invoice.client_id,
      kind: "email",
      label: `Reminder sent for ${view.invoice.number}`,
      severity: null,
      occurred_at: new Date().toISOString(),
      note: subject.trim() || null,
    });
    toast.success("Logged reminder sent");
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
            Review and edit before sending. ClientRank never sends emails automatically.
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
              <Copy /> Copy email
            </Button>
            <Button asChild type="button" variant="outline" size="sm">
              <a href={mailtoHref}>
                <ExternalLink /> Open mail app
              </a>
            </Button>
          </div>
          <Button type="button" size="sm" onClick={logSent}>
            Log reminder sent
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
