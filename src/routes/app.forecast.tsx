import { createFileRoute, Link } from "@tanstack/react-router";
import { addDays } from "date-fns";
import { AlertTriangle, CalendarOff, Copy, Mail, Plus, Send, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, Page, Panel, Stat, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useInsights } from "@/hooks/use-insights";
import { scaleStageProbabilities, type ForecastScenario } from "@/lib/action-queue";
import {
  buildOutreachSuggestions,
  computeForecast,
  DEFAULT_STAGE_PROBABILITIES,
  loadOutreachDrafts,
  loadStageProbabilities,
  saveOutreachDrafts,
  saveStageProbabilities,
  type OpenLeadStage,
  type StageProbabilities,
} from "@/lib/forecast";
import { day, hours, isoDate, plural } from "@/lib/format";
import { formatMinor } from "@/lib/money";
import { useDb } from "@/lib/store";
import type { Lead, WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/forecast")({
  head: () => ({ meta: [{ title: "Forecast · ClientRank" }] }),
  component: () => (
    <Page title="Forecast" description="Dry-spell radar: next 8 weeks of booked work, weighted pipeline estimates, and warm outreach.">
      <WorkspaceGate>{(data) => <Forecast data={data} />}</WorkspaceGate>
    </Page>
  ),
});

const STAGE_LABEL: Record<Lead["stage"], string> = {
  new: "New",
  quote_due: "Quote due",
  quoted: "Quoted",
  won: "Won",
  lost: "Lost",
};

const SCENARIO_META: Record<ForecastScenario, { label: string; description: string }> = {
  conservative: {
    label: "Conservative",
    description: "Booked work only — 0% pipeline included.",
  },
  base: {
    label: "Base",
    description: "Booked work plus open leads at your stage probabilities (weighted estimate, never guaranteed revenue).",
  },
  optimistic: {
    label: "Optimistic",
    description: "Booked work plus open leads at +20 percentage points (capped at 100%, estimate only).",
  },
};

function Forecast({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const { now, projects, ranked } = useInsights(data);
  const wsId = data.workspace.id;
  const currency = (data.workspace.currency || "USD").toUpperCase();

  const [stageProbs, setStageProbs] = useState<StageProbabilities>(() => ({ ...DEFAULT_STAGE_PROBABILITIES }));
  const [scenario, setScenario] = useState<ForecastScenario>("base");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [expandedDraft, setExpandedDraft] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => {
    setStageProbs(loadStageProbabilities(wsId));
    setDrafts(loadOutreachDrafts(wsId));
  }, [wsId]);

  const effectiveProbs = useMemo(
    () => scaleStageProbabilities(stageProbs, scenario),
    [stageProbs, scenario],
  );

  const forecast = useMemo(
    () =>
      computeForecast(data, projects, now, {
        stageProbabilities: effectiveProbs,
        useStageProbabilities: true,
      }),
    [data, projects, now, effectiveProbs],
  );

  const suggestions = useMemo(() => buildOutreachSuggestions(data, ranked, now, 5), [data, ranked, now]);

  const totalLeaveHours = Math.round(forecast.weeks.reduce((a, w) => a + w.leaveHours, 0) * 10) / 10;
  const fs = data.forecast_settings[0];
  const capacity = fs?.weekly_capacity_hours ?? 32;
  const lowThreshold = fs?.low_week_threshold_hours ?? Math.round(capacity * 0.5);

  const updateCapacity = (nextCapacity: number) => {
    const ratio = capacity > 0 ? lowThreshold / capacity : 0.5;
    const nextThreshold = Math.round(nextCapacity * ratio * 10) / 10;
    db.saveSettings("forecast_settings", {
      weekly_capacity_hours: nextCapacity,
      low_week_threshold_hours: Math.min(nextCapacity, nextThreshold),
    });
  };

  const updateMinPct = (pct: number) => {
    const clamped = Math.max(0, Math.min(100, pct));
    db.saveSettings("forecast_settings", {
      weekly_capacity_hours: capacity,
      low_week_threshold_hours: Math.round((capacity * clamped) / 10) / 10,
    });
  };

  const updateStageProb = (stage: OpenLeadStage, value: number) => {
    const clamped = Math.max(0, Math.min(100, Math.round(value)));
    const next = { ...stageProbs, [stage]: clamped };
    setStageProbs(next);
    saveStageProbabilities(wsId, next);
  };

  const updateDraft = (id: string, body: string) => {
    const next = { ...drafts, [id]: body };
    setDrafts(next);
    saveOutreachDrafts(wsId, next);
  };

  const copyDraft = async (subject: string, body: string) => {
    try {
      await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
      toast.success("Message draft copied");
    } catch {
      toast.error("Could not copy draft", { description: "Select and copy the message text manually." });
    }
  };

  const addLead = (lead: Omit<Lead, "id" | "workspace_id">) => {
    db.insert("leads", lead);
    setAddOpen(false);
    toast.success("Lead added to forecast");
  };

  const hasAnyData = forecast.hasHistory || data.leads.length > 0;
  const maxBar = Math.max(1, capacity, ...forecast.weeks.map((w) => w.totalHours));

  return (
    <div className="space-y-4">
      {/* Scenario toggle */}
      <div className="flex flex-col gap-2 rounded-lg border bg-card px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-xs font-medium text-foreground">Forecast scenario</p>
          <p className="text-xs text-muted-foreground">{SCENARIO_META[scenario].description}</p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-1.5" role="group" aria-label="Forecast scenario">
          {(["conservative", "base", "optimistic"] as const).map((key) => (
            <Button
              key={key}
              type="button"
              size="sm"
              variant={scenario === key ? "default" : "outline"}
              aria-pressed={scenario === key}
              onClick={() => setScenario(key)}
              className="h-8 text-xs"
            >
              {SCENARIO_META[key].label}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Booked (8 weeks)"
          value={hours(forecast.totalBookedHours)}
          note={formatMinor(forecast.totalBookedValueMinor, currency, { decimals: false })}
        />
        <Stat
          label="Pipeline estimate"
          value={scenario === "conservative" ? "0h" : hours(forecast.totalPipelineHours)}
          note={
            scenario === "conservative"
              ? "Excluded (Conservative)"
              : `${formatMinor(forecast.totalPipelineValueMinor, currency, { decimals: false })} · weighted, not guaranteed`
          }
        />
        <Stat
          label="Low weeks (wk 3–8)"
          value={String(forecast.radarLowWeeks.length)}
          note={`Booked under ${forecast.minCapacityPct}% of capacity`}
          tone={forecast.drySpellWarning ? "warn" : "good"}
        />
        <Stat
          label="Leave deducted"
          value={hours(totalLeaveHours)}
          note={forecast.leavePeriods.length > 0 ? plural(forecast.leavePeriods.length, "leave block") : "From Vacation Mode"}
        />
      </div>

      {!forecast.hasHistory ? (
        <Panel title="Start your forecast">
          <EmptyState
            title="No project or payment history yet"
            body="Add active leads with an expected start date, weekly hours, and estimated value to see upcoming capacity and dry-spell warnings."
            action={
              <Button size="sm" onClick={() => setAddOpen(true)}>
                <Plus /> Add your first lead
              </Button>
            }
          />
        </Panel>
      ) : null}

      {forecast.hasHistory && forecast.drySpellWarning ? (
        <div role="status" className="flex flex-wrap items-start gap-2.5 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="font-medium text-foreground">
              Dry-spell warning: {plural(forecast.radarLowWeeks.length, "week")} ahead below {forecast.minCapacityPct}% booked capacity
            </p>
            <p className="text-xs text-muted-foreground">
              {forecast.radarLowWeeks.map((w) => `${w.label} (${day(w.start)}: ${hours(w.bookedHours)} booked)`).join(" · ")}
            </p>
          </div>
          <Button asChild variant="outline" size="xs">
            <a href="#outreach">Review outreach</a>
          </Button>
        </div>
      ) : null}

      {hasAnyData ? (
        <Panel
          title="Next 8 weeks"
          aside={
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[0.6875rem] sm:gap-x-3 sm:text-xs">
              <span className="rounded border bg-secondary px-1.5 py-0.5 font-medium text-foreground">
                {SCENARIO_META[scenario].label}
              </span>
              <span className="flex items-center gap-1">
                <span className="inline-block size-2 rounded-xs bg-primary" aria-hidden="true" />
                Booked
              </span>
              {scenario !== "conservative" ? (
                <span className="flex items-center gap-1">
                  <span className="inline-block size-2 rounded-xs bg-primary/35" aria-hidden="true" />
                  Weighted estimate (not guaranteed)
                </span>
              ) : null}
            </span>
          }
        >
          <ul className="divide-y">
            {forecast.weeks.map((week) => {
              const bookedPct = Math.min(100, (week.bookedHours / maxBar) * 100);
              const pipePct = Math.min(100 - bookedPct, (week.pipelineHours / maxBar) * 100);
              const thresholdPct = Math.min(100, (week.threshold / maxBar) * 100);
              const fullyOff = week.capacity === 0 && week.leaveHours > 0;
              return (
                <li key={week.start} className="space-y-1.5 px-3 py-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium">{week.label}</span>
                      <span className="text-xs text-muted-foreground">
                        {day(week.start)} – {day(week.end)}
                      </span>
                      {week.leaveHours > 0 ? (
                        <span className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[0.6875rem] text-muted-foreground">
                          <CalendarOff className="size-3" aria-hidden="true" />
                          Leave −{hours(week.leaveHours)}
                        </span>
                      ) : null}
                      {fullyOff ? (
                        <span className="rounded border border-dashed px-1.5 py-0.5 text-xs text-muted-foreground">Off</span>
                      ) : week.low ? (
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.5 text-xs font-medium",
                            week.inRadarWindow ? "border-warn/40 bg-warn/10 text-warn" : "border-border bg-secondary text-foreground",
                          )}
                        >
                          Low week
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-baseline gap-3 text-xs">
                      <span className="num text-muted-foreground">
                        {hours(week.bookedHours)}
                        {week.pipelineHours > 0 ? ` + ${hours(week.pipelineHours)} est.` : ""} / {hours(week.capacity)}
                      </span>
                      <span className="num font-medium">{formatMinor(week.totalValueMinor, currency, { decimals: false })}</span>
                    </div>
                  </div>
                  <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-secondary">
                    <div className="absolute inset-y-0 left-0 bg-primary" style={{ width: `${bookedPct}%` }} />
                    {scenario !== "conservative" ? (
                      <div className="absolute inset-y-0 bg-primary/35" style={{ left: `${bookedPct}%`, width: `${pipePct}%` }} />
                    ) : null}
                    {week.capacity > 0 ? (
                      <div
                        className="absolute inset-y-0 w-px bg-foreground/50"
                        style={{ left: `${thresholdPct}%` }}
                        title={`Minimum target: ${hours(week.threshold)}`}
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                  {week.items.length > 0 || week.leadItems.length > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {[
                        ...week.items.map((it) => `${it.name} (${hours(it.hours)} booked)`),
                        ...week.leadItems.map((li) => `${li.name} (${hours(li.hours)} est. @ ${li.probability}%)`),
                      ].join(" · ")}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </Panel>
      ) : null}

      <div id="leads">
        <Panel
          title="Leads"
          aside={
            <Button size="xs" variant="outline" onClick={() => setAddOpen(true)}>
              <Plus /> Add lead
            </Button>
          }
        >
          {data.leads.length === 0 ? (
            <EmptyState title="No leads yet" body="Track upcoming quotes and prospects to see weighted pipeline estimates in your forecast." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-left">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Lead</th>
                    <th scope="col" className="px-3 py-2 font-medium">Stage</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Est. value</th>
                    <th scope="col" className="px-3 py-2 font-medium">Start</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Weeks</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Hrs/wk</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Weight ({SCENARIO_META[scenario].label})
                    </th>
                    <th scope="col" className="w-10 px-2 py-2"><span className="sr-only">Delete</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.leads.map((lead) => {
                    const effProb = lead.stage === "won" ? 100 : lead.stage === "lost" ? 0 : effectiveProbs[lead.stage];
                    return (
                      <tr key={lead.id}>
                        <td className="px-3 py-2">
                          <div className="font-medium">{lead.name}</div>
                          {lead.company ? <div className="text-xs text-muted-foreground">{lead.company}</div> : null}
                        </td>
                        <td className="px-3 py-2">
                          <Select
                            value={lead.stage}
                            onValueChange={(v) => {
                              const stage = v as Lead["stage"];
                              const probability = stage === "won" ? 100 : stage === "lost" ? 0 : stageProbs[stage];
                              db.update("leads", lead.id, { stage, probability });
                            }}
                          >
                            <SelectTrigger className="h-8 w-28" aria-label={`Stage for ${lead.name}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {(Object.keys(STAGE_LABEL) as Lead["stage"][]).map((s) => (
                                <SelectItem key={s} value={s}>
                                  {STAGE_LABEL[s]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <CommitInput
                            type="number"
                            min={0}
                            value={lead.est_value ?? 0}
                            aria-label={`Estimated value for ${lead.name}`}
                            className="ml-auto h-8 w-24 text-right num"
                            onCommit={(v) => db.update("leads", lead.id, { est_value: toNumber(v, lead.est_value ?? 0) })}
                          />
                        </td>
                        <td className="px-3 py-2">
                          <CommitInput
                            type="date"
                            value={lead.expected_start ?? ""}
                            aria-label={`Expected start for ${lead.name}`}
                            className="h-8 w-36"
                            onCommit={(v) => db.update("leads", lead.id, { expected_start: v || null })}
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <CommitInput
                            type="number"
                            min={1}
                            max={52}
                            value={lead.est_weeks ?? 1}
                            aria-label={`Estimated weeks for ${lead.name}`}
                            className="ml-auto h-8 w-16 text-right num"
                            onCommit={(v) => db.update("leads", lead.id, { est_weeks: Math.max(1, Math.round(toNumber(v, lead.est_weeks ?? 1, 52))) })}
                          />
                        </td>
                        <td className="px-3 py-2 text-right">
                          <CommitInput
                            type="number"
                            min={0}
                            max={80}
                            value={lead.weekly_hours ?? 0}
                            aria-label={`Weekly hours for ${lead.name}`}
                            className="ml-auto h-8 w-16 text-right num"
                            onCommit={(v) => db.update("leads", lead.id, { weekly_hours: toNumber(v, lead.weekly_hours ?? 0, 80) })}
                          />
                        </td>
                        <td className="num px-3 py-2 text-right text-muted-foreground">{effProb}%</td>
                        <td className="px-2 py-2 text-right">
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${lead.name}`}
                            onClick={() => db.remove("leads", lead.id)}
                          >
                            <Trash2 />
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      </div>

      <div id="outreach">
        <Panel title="Warm outreach" aside="Up to 5 suggestions · editable drafts · never sent automatically">
          {suggestions.length === 0 ? (
            <EmptyState
              title="No outreach suggestions right now"
              body="Past clients scoring 75+ and quiet for 60+ days appear here first, followed by open leads."
            />
          ) : (
            <ul className="divide-y">
              {suggestions.map((s) => {
                const body = drafts[s.id] ?? s.draftBody;
                const open = expandedDraft === s.id;
                const mailHref =
                  s.email ? `mailto:${encodeURIComponent(s.email)}?subject=${encodeURIComponent(s.draftSubject)}&body=${encodeURIComponent(body)}` : null;
                return (
                  <li key={s.id} className="space-y-2 px-3 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {s.kind === "client" ? (
                            <Link to="/app/clients/$clientId" params={{ clientId: s.targetId }} className="font-medium hover:underline">
                              {s.name}
                            </Link>
                          ) : (
                            <span className="font-medium">{s.name}</span>
                          )}
                          <span
                            className={cn(
                              "rounded border px-1.5 py-0.5 text-xs font-medium",
                              s.kind === "client" ? "border-primary/40 bg-primary/10 text-primary" : "border-border bg-secondary text-foreground",
                            )}
                          >
                            {s.kind === "client" ? "Past client" : "Open lead"}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-muted-foreground">{s.reason}</p>
                      </div>
                      <Button variant="outline" size="xs" onClick={() => setExpandedDraft(open ? null : s.id)}>
                        <Mail /> {open ? "Hide draft" : "Draft message"}
                      </Button>
                    </div>
                    {open ? (
                      <div className="space-y-2 border-t pt-2.5">
                        <p className="text-xs text-muted-foreground">
                          Subject: <span className="font-medium text-foreground">{s.draftSubject}</span>
                        </p>
                        <Textarea
                          value={body}
                          onChange={(e) => updateDraft(s.id, e.target.value)}
                          rows={5}
                          aria-label={`Draft message for ${s.name}`}
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <Button size="xs" variant="outline" onClick={() => void copyDraft(s.draftSubject, body)}>
                            <Copy /> Copy message
                          </Button>
                          {mailHref ? (
                            <Button asChild size="xs" variant="outline">
                              <a href={mailHref}>
                                <Send /> Open email app
                              </a>
                            </Button>
                          ) : null}
                          <span className="text-xs text-muted-foreground">Edit and send manually — ClientRank never auto-sends.</span>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      <Panel title="Radar settings" aside="Base stage weights saved in browser">
        <div className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="space-y-1.5">
            <Label htmlFor="fc-cap">Weekly capacity (h)</Label>
            <CommitInput
              id="fc-cap"
              type="number"
              min={0}
              max={80}
              step="any"
              value={capacity}
              onCommit={(v) => updateCapacity(toNumber(v, capacity, 80))}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="fc-min-pct">Low-week threshold (%)</Label>
            <CommitInput
              id="fc-min-pct"
              type="number"
              min={0}
              max={100}
              step={5}
              value={forecast.minCapacityPct}
              onCommit={(v) => updateMinPct(toNumber(v, forecast.minCapacityPct, 100))}
            />
          </div>
          {(["new", "quote_due", "quoted"] as OpenLeadStage[]).map((stage) => (
            <div key={stage} className="space-y-1.5">
              <Label htmlFor={`fc-prob-${stage}`}>{STAGE_LABEL[stage]} weight (%)</Label>
              <CommitInput
                id={`fc-prob-${stage}`}
                type="number"
                min={0}
                max={100}
                step={5}
                value={stageProbs[stage]}
                onCommit={(v) => updateStageProb(stage, toNumber(v, DEFAULT_STAGE_PROBABILITIES[stage], 100))}
              />
            </div>
          ))}
        </div>
      </Panel>

      <AddLeadDialog open={addOpen} onOpenChange={setAddOpen} stageProbs={stageProbs} currency={currency} onAdd={addLead} />
    </div>
  );
}

function AddLeadDialog({
  open,
  onOpenChange,
  stageProbs,
  currency,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  stageProbs: StageProbabilities;
  currency: string;
  onAdd: (lead: Omit<Lead, "id" | "workspace_id">) => void;
}) {
  const [name, setName] = useState("");
  const [company, setCompany] = useState("");
  const [stage, setStage] = useState<OpenLeadStage>("quote_due");
  const [estValue, setEstValue] = useState("5000");
  const [expectedStart, setExpectedStart] = useState(() => isoDate(addDays(new Date(), 14)));
  const [estWeeks, setEstWeeks] = useState("4");
  const [weeklyHours, setWeeklyHours] = useState("15");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onAdd({
      name: name.trim(),
      company: company.trim() || null,
      stage,
      est_value: toNumber(estValue, 0) || null,
      probability: stageProbs[stage],
      expected_start: expectedStart || null,
      est_weeks: Math.max(1, Math.round(toNumber(estWeeks, 4, 52))),
      weekly_hours: toNumber(weeklyHours, 10, 80),
      note: null,
    });
    setName("");
    setCompany("");
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add lead</DialogTitle>
          <DialogDescription>Weighted by stage probability as an estimate only — never counted as guaranteed revenue.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="lead-name">Project or lead name</Label>
            <Input id="lead-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Website refresh" required maxLength={160} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="lead-company">Company</Label>
              <Input id="lead-company" value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Optional" maxLength={160} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lead-stage">Stage</Label>
              <Select value={stage} onValueChange={(v) => setStage(v as OpenLeadStage)}>
                <SelectTrigger id="lead-stage">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">New ({stageProbs.new}%)</SelectItem>
                  <SelectItem value="quote_due">Quote due ({stageProbs.quote_due}%)</SelectItem>
                  <SelectItem value="quoted">Quoted ({stageProbs.quoted}%)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="lead-value">Est. value ({currency})</Label>
              <Input id="lead-value" type="number" min={0} value={estValue} onChange={(e) => setEstValue(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lead-start">Expected start</Label>
              <Input id="lead-start" type="date" value={expectedStart} onChange={(e) => setExpectedStart(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="lead-weeks">Duration (weeks)</Label>
              <Input id="lead-weeks" type="number" min={1} max={52} value={estWeeks} onChange={(e) => setEstWeeks(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lead-hours">Hours / week</Label>
              <Input id="lead-hours" type="number" min={0} max={80} value={weeklyHours} onChange={(e) => setWeeklyHours(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Add lead</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
