import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, ChevronDown, Hourglass, Play, Plus, Search, Square, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AdvisorCallout } from "@/components/advisor-callout";
import { Bar, EmptyState, NothingYet, Page, Panel, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useInsights } from "@/hooks/use-insights";
import { averageDaysLateForInvoices } from "@/lib/advisors";
import { day, hours, isoDate, plural } from "@/lib/format";
import { updateLocalExt, useLocalExt, type ProjectExpense } from "@/lib/local-ext";
import { effectiveTaskDueDate, type ProjectView, type WaitPeriodRange } from "@/lib/metrics";
import { formatMinor, toMinor } from "@/lib/money";
import { useDb } from "@/lib/store";
import type { Project, TimeEntry, WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/projects")({
  validateSearch: (search: Record<string, unknown>): { project?: string } => {
    const p = search["project"];
    return typeof p === "string" && p ? { project: p } : {};
  },
  head: () => ({ meta: [{ title: "Projects · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <Projects data={data} />}</WorkspaceGate>,
});

const ORDER = { active: 0, waiting: 1, done: 2 } as const;
type StatusFilter = "all" | Project["status"];
type SortKey = "deadline" | "client" | "tracked";

const WAITING_REASON_PRESETS = ["Files", "Feedback", "Approval", "Payment", "Custom"] as const;

function Projects({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const { projects } = useInsights(data);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();

  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("deadline");

  // Shared dialogs for single-running-timer guard and required waiting reason
  const [timerConflictTarget, setTimerConflictTarget] = useState<ProjectView | null>(null);
  const [waitingTarget, setWaitingTarget] = useState<ProjectView | null>(null);

  const runningGlobal = useMemo(() => {
    const entry = data.time_entries.find((t) => !t.ended_at);
    if (!entry) return null;
    const projectView = projects.find((pv) => pv.project.id === entry.project_id);
    return { entry, projectView };
  }, [data.time_entries, projects]);

  const counts = useMemo(() => {
    const active = projects.filter((pv) => pv.project.status === "active").length;
    const waiting = projects.filter((pv) => pv.project.status === "waiting").length;
    const done = projects.filter((pv) => pv.project.status === "done").length;
    const billable = projects.reduce((sum, pv) => sum + pv.billableHours, 0);
    const nonBillable = projects.reduce((sum, pv) => sum + pv.nonBillableHours, 0);
    return { all: projects.length, active, waiting, done, billable, nonBillable };
  }, [projects]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return projects
      .filter((pv) => statusFilter === "all" || pv.project.status === statusFilter)
      .filter((pv) => {
        if (!q) return true;
        return (
          pv.project.name.toLowerCase().includes(q) ||
          (pv.client?.name ?? "").toLowerCase().includes(q)
        );
      })
      .slice()
      .sort((a, z) => {
        if (sortBy === "client") {
          return (
            (a.client?.name ?? "zzz").localeCompare(z.client?.name ?? "zzz") ||
            ORDER[a.project.status] - ORDER[z.project.status] ||
            a.project.name.localeCompare(z.project.name)
          );
        }
        if (sortBy === "tracked") {
          return z.hoursTracked - a.hoursTracked || a.project.name.localeCompare(z.project.name);
        }
        return (
          ORDER[a.project.status] - ORDER[z.project.status] ||
          (a.deadline ?? "9999-12-31").localeCompare(z.deadline ?? "9999-12-31")
        );
      });
  }, [projects, statusFilter, query, sortBy]);

  const openId = search.project && filtered.some((pv) => pv.project.id === search.project)
    ? search.project
    : search.project
      ? search.project
      : filtered[0]?.project.id;

  const stopTimerEntry = (entry: TimeEntry) => {
    const now = new Date();
    const minutes = Math.max(1, Math.round((now.getTime() - new Date(entry.started_at).getTime()) / 60000));
    db.update("time_entries", entry.id, { ended_at: now.toISOString(), minutes });
    return minutes;
  };

  const startTimerOnProject = (pv: ProjectView) => {
    const now = new Date();
    db.insert("time_entries", {
      project_id: pv.project.id,
      task_id: null,
      user_id: data.member.user_id,
      started_at: now.toISOString(),
      ended_at: null,
      minutes: 0,
      note: null,
      billable: true,
    });
    toast.success(`Timer started on ${pv.project.name}`);
  };

  const handleTimerClick = (pv: ProjectView) => {
    if (pv.running) {
      const minutes = stopTimerEntry(pv.running);
      toast.success(`Stopped timer (${hours(minutes / 60)})`);
      return;
    }
    if (runningGlobal && runningGlobal.entry.project_id !== pv.project.id) {
      setTimerConflictTarget(pv);
      return;
    }
    startTimerOnProject(pv);
  };

  const confirmSwitchTimer = () => {
    if (!timerConflictTarget) return;
    if (runningGlobal) {
      stopTimerEntry(runningGlobal.entry);
    }
    startTimerOnProject(timerConflictTarget);
    setTimerConflictTarget(null);
  };

  const handleWaitingClick = (pv: ProjectView) => {
    if (pv.openWaiting) {
      const now = new Date().toISOString();
      db.update("waiting_periods", pv.openWaiting.id, { ended_at: now });
      db.update("projects", pv.project.id, { status: "active" });
      toast.success(`Resumed ${pv.project.name}`);
    } else {
      setWaitingTarget(pv);
    }
  };

  const confirmStartWaiting = (reason: string) => {
    if (!waitingTarget) return;
    const trimmed = reason.trim();
    if (!trimmed) return;
    const now = new Date().toISOString();
    db.insert("waiting_periods", {
      project_id: waitingTarget.project.id,
      reason: trimmed.slice(0, 200),
      started_at: now,
      ended_at: null,
    });
    db.update("projects", waitingTarget.project.id, { status: "waiting" });
    toast.success(`Marked waiting on client: ${trimmed}`);
    setWaitingTarget(null);
  };

  return (
    <Page
      title="Projects"
      description="Tasks, time, revisions, and waiting clocks for each job."
      actions={data.clients.length > 0 ? <AddProject data={data} /> : undefined}
    >
      {data.clients.length === 0 ? (
        <NothingYet data={data} what="projects" />
      ) : projects.length === 0 ? (
        <Panel>
          <EmptyState title="No projects yet" body="Add a project to track its tasks, time and revisions." />
        </Panel>
      ) : (
        <div className="space-y-3">
          {/* Active single-timer banner */}
          {runningGlobal ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-sm"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-medium text-primary">Timer running</span>
                <span className="truncate text-foreground">
                  {runningGlobal.projectView?.project.name ?? "Active project"}
                </span>
                <Elapsed since={runningGlobal.entry.started_at} />
              </div>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-9 sm:h-8"
                onClick={() => {
                  const minutes = stopTimerEntry(runningGlobal.entry);
                  toast.success(`Stopped timer (${hours(minutes / 60)})`);
                }}
              >
                <Square /> Stop timer
              </Button>
            </div>
          ) : null}

          {/* Filter pills, search & sort */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter projects by status">
              {(
                [
                  ["all", `All (${counts.all})`],
                  ["active", `Active (${counts.active})`],
                  ["waiting", `Waiting (${counts.waiting})`],
                  ["done", `Done (${counts.done})`],
                ] as const
              ).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  size="sm"
                  variant={statusFilter === key ? "default" : "outline"}
                  aria-pressed={statusFilter === key}
                  onClick={() => setStatusFilter(key)}
                  className="h-8 rounded-full px-3 text-xs"
                >
                  {label}
                </Button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1 sm:w-52 sm:flex-none">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  aria-label="Search projects or clients"
                  placeholder="Search project or client"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="h-9 pl-8 text-xs sm:h-8"
                />
              </div>
              <Select value={sortBy} onValueChange={(v) => setSortBy(v as SortKey)}>
                <SelectTrigger aria-label="Sort projects" className="h-9 w-36 text-xs sm:h-8">
                  <SelectValue placeholder="Sort" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="deadline">Sort: Deadline</SelectItem>
                  <SelectItem value="client">Sort: Client</SelectItem>
                  <SelectItem value="tracked">Sort: Tracked</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* Compact billable vs non-billable summary strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-card px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              Tracked across all projects:{" "}
              <span className="num font-medium text-foreground">{hours(counts.billable)} billable</span>
              {" · "}
              <span className="num">{hours(counts.nonBillable)} non-billable</span>
            </span>
            <Link to="/app/invoices" className="inline-flex items-center gap-1 font-medium text-primary hover:underline">
              Review invoices <ArrowRight className="size-3" aria-hidden="true" />
            </Link>
          </div>

          {filtered.length === 0 ? (
            <Panel>
              <EmptyState
                title="No matching projects"
                body="Try clearing your search or switching status filter."
                action={
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setStatusFilter("all");
                      setQuery("");
                    }}
                  >
                    Clear filters
                  </Button>
                }
              />
            </Panel>
          ) : (
            <div className="space-y-3">
              {filtered.map((pv) => {
                const open = pv.project.id === openId;
                const p = pv.project;
                const projectInvoices = data.invoices.filter((i) => i.project_id === p.id && i.status !== "void");
                const hasInvoice = projectInvoices.length > 0;
                return (
                  <Panel key={p.id}>
                    <div className="px-3 py-2.5">
                      <button
                        type="button"
                        aria-expanded={open}
                        className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 text-left"
                        onClick={() => void navigate({ to: ".", search: open ? {} : { project: p.id }, replace: true })}
                      >
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-medium">{p.name}</span>
                            <StatusPill status={p.status} />
                          </span>
                          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                            {pv.client?.name ?? "Unknown client"} · {statusText(pv)}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2.5">
                          {pv.running ? <span className="hidden text-xs font-medium text-primary sm:inline">Timer running</span> : null}
                          <span className="num text-xs text-muted-foreground">{hours(pv.hoursTracked)}</span>
                          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
                        </span>
                      </button>

                      {/* Compact per-project unbilled billable hours strip */}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs">
                        <span className="text-muted-foreground">
                          <span className="num font-medium text-foreground">
                            {hours(pv.billableHours)} {hasInvoice ? "billable" : "unbilled billable"}
                          </span>
                          {" · "}
                          <span className="num">{hours(pv.nonBillableHours)} non-billable</span>
                          {hasInvoice ? (
                            <span className="ml-1.5 text-muted-foreground">
                              (linked: {projectInvoices.map((i) => i.number).join(", ")})
                            </span>
                          ) : null}
                        </span>
                        <Link to="/app/invoices" className="font-medium text-primary hover:underline">
                          {hasInvoice ? "View invoices" : "Bill in Invoices"}
                        </Link>
                      </div>

                      {/* Thumb-friendly quick controls visible on mobile without hunting inside detail */}
                      {!open && p.status !== "done" ? (
                        <div className="mt-2 grid grid-cols-2 gap-2 sm:hidden">
                          <Button
                            type="button"
                            size="sm"
                            variant={pv.running ? "destructive" : "outline"}
                            className="h-9"
                            onClick={() => handleTimerClick(pv)}
                          >
                            {pv.running ? <Square /> : <Play />}
                            {pv.running ? "Stop timer" : "Start timer"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={pv.openWaiting ? "default" : "outline"}
                            className="h-9"
                            onClick={() => handleWaitingClick(pv)}
                          >
                            <Hourglass />
                            {pv.openWaiting ? "Resume" : "Waiting"}
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    {open ? (
                      <ProjectDetail
                        data={data}
                        pv={pv}
                        onTimerClick={() => handleTimerClick(pv)}
                        onWaitingClick={() => handleWaitingClick(pv)}
                      />
                    ) : null}
                  </Panel>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Single-running-timer guard dialog */}
      <Dialog open={Boolean(timerConflictTarget)} onOpenChange={(open) => !open && setTimerConflictTarget(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Another timer is running</DialogTitle>
            <DialogDescription>
              Only one timer can run at a time to keep tracked hours accurate.
            </DialogDescription>
          </DialogHeader>
          {runningGlobal && timerConflictTarget ? (
            <div className="space-y-2 rounded-md border bg-secondary/40 px-3 py-2 text-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate font-medium">
                  {runningGlobal.projectView?.project.name ?? "Active project"}
                </span>
                <Elapsed since={runningGlobal.entry.started_at} />
              </div>
              <p className="text-xs text-muted-foreground">
                Stop that timer and start a new one on <span className="font-medium text-foreground">{timerConflictTarget.project.name}</span>?
              </p>
            </div>
          ) : null}
          <DialogFooter className="flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setTimerConflictTarget(null)}>
              Cancel
            </Button>
            <Button type="button" size="sm" onClick={confirmSwitchTimer}>
              Stop &amp; start here
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Required waiting reason dialog */}
      <WaitingReasonDialog
        target={waitingTarget}
        onClose={() => setWaitingTarget(null)}
        onConfirm={confirmStartWaiting}
      />
    </Page>
  );
}

function StatusPill({ status }: { status: Project["status"] }) {
  const style =
    status === "waiting"
      ? "border-warn/40 bg-warn/10 text-warn"
      : status === "done"
        ? "border-primary/40 bg-primary/10 text-primary"
        : "border-border bg-secondary text-foreground";
  const label = status === "waiting" ? "Waiting" : status === "done" ? "Done" : "Active";
  return (
    <span className={cn("inline-flex rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium leading-none", style)}>
      {label}
    </span>
  );
}

function WaitingReasonDialog({
  target,
  onClose,
  onConfirm,
}: {
  target: ProjectView | null;
  onClose: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [preset, setPreset] = useState<(typeof WAITING_REASON_PRESETS)[number]>("Feedback");
  const [reason, setReason] = useState("Client feedback");

  useEffect(() => {
    if (target) {
      setPreset("Feedback");
      setReason("Feedback");
    }
  }, [target]);

  const choosePreset = (p: (typeof WAITING_REASON_PRESETS)[number]) => {
    setPreset(p);
    if (p === "Custom") setReason("");
    else setReason(p);
  };

  return (
    <Dialog open={Boolean(target)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Waiting on client</DialogTitle>
          <DialogDescription>
            Record what you are waiting for on {target?.project.name ?? "this project"}. Working days spent waiting pause the deadline.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!reason.trim()) return;
            onConfirm(reason);
          }}
        >
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Waiting reason presets">
            {WAITING_REASON_PRESETS.map((p) => (
              <Button
                key={p}
                type="button"
                size="xs"
                variant={preset === p ? "default" : "outline"}
                aria-pressed={preset === p}
                onClick={() => choosePreset(p)}
              >
                {p}
              </Button>
            ))}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="waiting-reason-input">What are you waiting for? (required)</Label>
            <Input
              id="waiting-reason-input"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Final brand assets or approval"
              maxLength={200}
              required
            />
          </div>
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!reason.trim()}>
              Start waiting clock
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function statusText(pv: ProjectView): string {
  if (pv.project.status === "done") return pv.project.completed_at ? `Done ${day(pv.project.completed_at)}` : "Done";
  if (pv.openWaiting) {
    const reason = pv.openWaiting.reason?.trim() ? ` (${pv.openWaiting.reason.trim()})` : "";
    return `Waiting on client${reason} · now due ${day(pv.deadline)}`;
  }
  return pv.deadline ? `Due ${day(pv.deadline)}` : "No deadline";
}

function ProjectDetail({
  data,
  pv,
  onTimerClick,
  onWaitingClick,
}: {
  data: WorkspaceData;
  pv: ProjectView;
  onTimerClick: () => void;
  onWaitingClick: () => void;
}) {
  const db = useDb();
  const { ranked, now } = useInsights(data);
  const ext = useLocalExt(data.workspace.id);
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const p = pv.project;
  const tasks = data.tasks.filter((t) => t.project_id === p.id).sort((a, z) => a.position - z.position);
  const entries = data.time_entries
    .filter((t) => t.project_id === p.id && t.ended_at !== null)
    .sort((a, z) => z.started_at.localeCompare(a.started_at));
  const clientView = ranked.find((c) => c.client.id === p.client_id);
  const clientInvoices = data.invoices.filter((i) => i.client_id === p.client_id);
  const avgLate = averageDaysLateForInvoices(clientInvoices);

  const [title, setTitle] = useState("");
  const [estimate, setEstimate] = useState("2");
  const [taskDue, setTaskDue] = useState("");
  const [manualHours, setManualHours] = useState("1");
  const [manualDate, setManualDate] = useState(() => isoDate(new Date()));
  const [manualNote, setManualNote] = useState("");
  const [manualBillable, setManualBillable] = useState(true);

  const [expLabel, setExpLabel] = useState("");
  const [expAmount, setExpAmount] = useState("");

  const mergedProjectMeta = useMemo(() => {
    const map: Record<string, { completed_at?: string | null; depends_on_project_id?: string | null }> = {
      ...ext.projectMeta,
    };
    for (const proj of data.projects) {
      const existing = map[proj.id] ?? {};
      map[proj.id] = {
        ...existing,
        completed_at: existing.completed_at !== undefined ? existing.completed_at : (proj.completed_at ?? null),
        depends_on_project_id:
          existing.depends_on_project_id !== undefined
            ? existing.depends_on_project_id
            : (proj.depends_on_project_id ?? null),
      };
    }
    return map;
  }, [ext.projectMeta, data.projects]);

  const mergedTaskDeps = useMemo(() => {
    const map: Record<string, string | null> = { ...ext.taskDeps };
    for (const task of data.tasks) {
      if (map[task.id] === undefined && task.depends_on_task_id !== undefined) {
        map[task.id] = task.depends_on_task_id ?? null;
      }
    }
    return map;
  }, [ext.taskDeps, data.tasks]);

  const waitsByProject = useMemo(() => {
    const map = new Map<string, WaitPeriodRange[]>();
    for (const w of data.waiting_periods) {
      const list = map.get(w.project_id);
      if (list) list.push(w);
      else map.set(w.project_id, [w]);
    }
    return map;
  }, [data.waiting_periods]);

  const projectExpenses = ext.projectExpenses.filter((e) => e.project_id === p.id);
  const totalExpensesMinor = projectExpenses.reduce((sum, e) => sum + e.amount_cents, 0);
  const over = p.used_revisions > p.included_revisions;
  const completedAt = mergedProjectMeta[p.id]?.completed_at ?? "";
  const projectDepId = mergedProjectMeta[p.id]?.depends_on_project_id ?? null;

  const wouldCreateProjectCycle = (candidateParentId: string): boolean => {
    const seen = new Set<string>();
    let cur: string | null | undefined = candidateParentId;
    while (cur && !seen.has(cur)) {
      if (cur === p.id) return true;
      seen.add(cur);
      cur = mergedProjectMeta[cur]?.depends_on_project_id ?? null;
    }
    return false;
  };

  const wouldCreateTaskCycle = (taskId: string, candidateParentId: string): boolean => {
    const seen = new Set<string>();
    let cur: string | null | undefined = candidateParentId;
    while (cur && !seen.has(cur)) {
      if (cur === taskId) return true;
      seen.add(cur);
      cur = mergedTaskDeps[cur] ?? null;
    }
    return false;
  };

  const availableUpstreamProjects = data.projects.filter(
    (other) => other.id !== p.id && !wouldCreateProjectCycle(other.id),
  );

  const saveExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const label = expLabel.trim();
    const amount = Number(expAmount);
    if (!label || !Number.isFinite(amount) || amount <= 0) return;
    const nextExpense: ProjectExpense = {
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      project_id: p.id,
      description: label.slice(0, 120),
      amount_cents: toMinor(amount, currency),
      currency,
      incurred_on: isoDate(new Date()),
    };
    updateLocalExt(data.workspace.id, (prev) => ({
      ...prev,
      projectExpenses: [...prev.projectExpenses, nextExpense],
    }));
    setExpLabel("");
    setExpAmount("");
  };

  const removeExpense = (id: string) => {
    updateLocalExt(data.workspace.id, (prev) => ({
      ...prev,
      projectExpenses: prev.projectExpenses.filter((e) => e.id !== id),
    }));
  };

  const setProjectDependency = (dependsOnId: string) => {
    const nextDep = !dependsOnId || dependsOnId === "__none__" ? null : dependsOnId;
    if (nextDep && (nextDep === p.id || wouldCreateProjectCycle(nextDep))) {
      toast.error("Circular project dependency blocked.");
      return;
    }
    updateLocalExt(data.workspace.id, (prev) => ({
      ...prev,
      projectMeta: {
        ...prev.projectMeta,
        [p.id]: { ...(prev.projectMeta[p.id] ?? {}), depends_on_project_id: nextDep },
      },
    }));
    db.update("projects", p.id, { depends_on_project_id: nextDep });
  };

  const setTaskDependency = (taskId: string, dependsOnId: string) => {
    const nextDep = !dependsOnId || dependsOnId === "__none__" ? null : dependsOnId;
    if (nextDep && (nextDep === taskId || wouldCreateTaskCycle(taskId, nextDep))) {
      toast.error("Circular task dependency blocked.");
      return;
    }
    updateLocalExt(data.workspace.id, (prev) => {
      const nextDeps = { ...prev.taskDeps };
      if (nextDep) nextDeps[taskId] = nextDep;
      else delete nextDeps[taskId];
      return { ...prev, taskDeps: nextDeps };
    });
    db.update("tasks", taskId, { depends_on_task_id: nextDep });
  };

  const addManualTime = (e: React.FormEvent) => {
    e.preventDefault();
    const h = Number(manualHours);
    if (!Number.isFinite(h) || h <= 0) return;
    const minutes = Math.max(1, Math.round(h * 60));
    const start = new Date(`${manualDate || isoDate(new Date())}T09:00:00`);
    const end = new Date(start.getTime() + minutes * 60000);
    db.insert("time_entries", {
      project_id: p.id,
      task_id: null,
      user_id: data.member.user_id,
      started_at: start.toISOString(),
      ended_at: end.toISOString(),
      minutes,
      note: manualNote.trim() || null,
      billable: manualBillable,
    });
    setManualNote("");
    toast.success(`Logged ${hours(minutes / 60)} (${manualBillable ? "billable" : "non-billable"})`);
  };

  const billableMinutes = entries.filter((e) => e.billable).reduce((sum, e) => sum + e.minutes, 0);
  const nonBillableMinutes = entries.filter((e) => !e.billable).reduce((sum, e) => sum + e.minutes, 0);

  return (
    <div className="space-y-4 border-t p-3">
      {/* Thumb-friendly primary actions bar */}
      {p.status !== "done" ? (
        <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <Button variant={pv.running ? "destructive" : "default"} size="sm" className="h-10 sm:h-8" onClick={onTimerClick}>
            {pv.running ? <Square /> : <Play />} {pv.running ? "Stop timer" : "Start timer"}
          </Button>
          {pv.running ? <Elapsed since={pv.running.started_at} /> : null}
          <Button variant={pv.openWaiting ? "default" : "outline"} size="sm" className="h-10 sm:h-8" onClick={onWaitingClick}>
            <Hourglass /> {pv.openWaiting ? "Client replied, resume" : "Waiting on client"}
          </Button>
        </div>
      ) : null}

      <div className="grid gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="space-y-4">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Deadline &amp; completion</h3>
            <p className="mt-1">
              {p.deadline ? (
                pv.waitingDays > 0 ? (
                  <>
                    <span className="num font-medium">{day(pv.deadline)}</span>
                    <span className="text-muted-foreground">
                      {" "}
                      · moved from {day(p.deadline)} by {plural(pv.waitingDays, "working day")} waiting on the client
                    </span>
                  </>
                ) : (
                  <span className="num font-medium">{day(p.deadline)}</span>
                )
              ) : (
                <span className="text-muted-foreground">No deadline set</span>
              )}
            </p>
            {pv.openWaiting ? (
              <p className="mt-1 rounded border border-warn/40 bg-warn/10 px-2.5 py-1.5 text-xs text-warn">
                Paused on client: <span className="font-medium">{pv.openWaiting.reason?.trim() || "Reason not specified"}</span>. Working days waiting move the deadline and dependent tasks forward.
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (p.status === "done") {
                    db.update("projects", p.id, { status: "active", completed_at: null });
                    updateLocalExt(data.workspace.id, (prev) => ({
                      ...prev,
                      projectMeta: {
                        ...prev.projectMeta,
                        [p.id]: { ...(prev.projectMeta[p.id] ?? {}), completed_at: null },
                      },
                    }));
                  } else {
                    const todayIso = isoDate(new Date());
                    db.update("projects", p.id, { status: "done", completed_at: todayIso });
                    updateLocalExt(data.workspace.id, (prev) => ({
                      ...prev,
                      projectMeta: {
                        ...prev.projectMeta,
                        [p.id]: { ...(prev.projectMeta[p.id] ?? {}), completed_at: todayIso },
                      },
                    }));
                  }
                }}
              >
                {p.status === "done" ? "Reopen project" : "Mark done"}
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Label htmlFor={`completed-${p.id}`} className="text-xs text-muted-foreground">
                Completed on
              </Label>
              <Input
                id={`completed-${p.id}`}
                type="date"
                value={completedAt}
                onChange={(e) => {
                  const val = e.target.value || null;
                  db.update("projects", p.id, {
                    completed_at: val,
                    ...(val ? { status: "done" as const } : {}),
                  });
                  updateLocalExt(data.workspace.id, (prev) => ({
                    ...prev,
                    projectMeta: {
                      ...prev.projectMeta,
                      [p.id]: { ...(prev.projectMeta[p.id] ?? {}), completed_at: val },
                    },
                  }));
                }}
                className="h-8 w-40 text-xs"
              />
            </div>
            {data.projects.length > 1 ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Label htmlFor={`proj-dep-${p.id}`} className="text-xs text-muted-foreground">
                  Depends on project
                </Label>
                <Select value={projectDepId ?? "__none__"} onValueChange={setProjectDependency}>
                  <SelectTrigger id={`proj-dep-${p.id}`} className="h-8 w-full max-w-[14rem] text-xs">
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">None</SelectItem>
                    {availableUpstreamProjects.map((other) => (
                      <SelectItem key={other.id} value={other.id}>
                        {other.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Revisions</h3>
            <p className="mb-1.5 mt-1">
              <span className={cn("num font-medium", over && "text-destructive")}>{p.used_revisions}</span> used of{" "}
              <span className="num">{p.included_revisions}</span> included
              {over ? <span className="text-destructive"> · {p.used_revisions - p.included_revisions} over, bill them</span> : null}
            </p>
            <Bar value={p.used_revisions} max={Math.max(p.included_revisions, p.used_revisions)} tone={over ? "bad" : undefined} />
            <Button variant="outline" size="sm" className="mt-2" onClick={() => db.update("projects", p.id, { used_revisions: p.used_revisions + 1 })}>
              <Plus /> Log a revision round
            </Button>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Manual time entry</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              {hours(pv.hoursTracked)} total ({hours(billableMinutes / 60)} billable, {hours(nonBillableMinutes / 60)} non-billable)
            </p>

            <form onSubmit={addManualTime} className="mt-2 space-y-2 border-t pt-2.5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[5rem_8.5rem_minmax(0,1fr)]">
                <Input
                  aria-label="Manual hours"
                  type="number"
                  min={0.25}
                  step={0.25}
                  value={manualHours}
                  onChange={(e) => setManualHours(e.target.value)}
                  className="h-9 num text-xs sm:h-8"
                  placeholder="Hours"
                />
                <Input
                  aria-label="Time entry date"
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="h-9 text-xs sm:h-8"
                />
                <Input
                  aria-label="Time entry note"
                  placeholder="Note (optional)"
                  value={manualNote}
                  onChange={(e) => setManualNote(e.target.value)}
                  className="col-span-2 h-9 text-xs sm:col-span-1 sm:h-8"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={manualBillable} onCheckedChange={setManualBillable} />
                  <span>{manualBillable ? "Billable" : "Non-billable"}</span>
                </label>
                <Button type="submit" size="sm" variant="outline" className="h-9 sm:h-7 sm:text-xs">
                  <Plus /> Log time
                </Button>
              </div>
            </form>
          </div>

          {/* Per-project expenses synced via local-ext.ts (feeds Profit factor in metrics.ts) */}
          <div className="border-t pt-3">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Project expenses</h3>
              <span className="num text-xs text-muted-foreground">{formatMinor(totalExpensesMinor, currency)}</span>
            </div>
            {projectExpenses.length > 0 ? (
              <ul className="mt-1.5 divide-y text-xs">
                {projectExpenses.map((exp) => (
                  <li key={exp.id} className="flex items-center justify-between gap-2 py-1">
                    <span className="min-w-0 truncate">{exp.description}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="num">{formatMinor(exp.amount_cents, exp.currency || currency)}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Remove ${exp.description}`}
                        onClick={() => removeExpense(exp.id)}
                      >
                        <Trash2 className="size-3" />
                      </Button>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-muted-foreground">No expenses logged for this project.</p>
            )}
            <form onSubmit={saveExpense} className="mt-2 grid grid-cols-[minmax(0,1fr)_5.5rem_auto] gap-2">
              <Input
                aria-label="Expense description"
                placeholder="e.g. Stock photos"
                value={expLabel}
                onChange={(e) => setExpLabel(e.target.value)}
                className="h-8 text-xs"
              />
              <Input
                aria-label="Expense amount"
                type="number"
                min={0.01}
                step={0.01}
                placeholder="Amount"
                value={expAmount}
                onChange={(e) => setExpAmount(e.target.value)}
                className="h-8 num text-xs"
              />
              <Button type="submit" size="xs" variant="outline" disabled={!expLabel.trim() || !expAmount}>
                Add
              </Button>
            </form>
          </div>

          <Link to="/app/clients/$clientId" params={{ clientId: p.client_id }} className="inline-block text-xs text-primary underline-offset-4 hover:underline">
            Open {pv.client?.name ?? "client"}
          </Link>
        </div>

        <div className="space-y-3">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Tasks · {hours(pv.remainingHours)} left
            </h3>
            {tasks.length === 0 ? (
              <p className="py-4 text-muted-foreground">No tasks yet. Add the first one below.</p>
            ) : (
              <ul className="mt-1 divide-y">
                {tasks.map((t) => {
                  const parentId = mergedTaskDeps[t.id] ?? null;
                  const effectiveDue = effectiveTaskDueDate(t, waitsByProject, data.tasks, mergedProjectMeta, now, mergedTaskDeps);
                  const cascaded = Boolean(t.due_date && effectiveDue && effectiveDue !== t.due_date && !t.done);
                  const availableUpstreamTasks = tasks.filter(
                    (other) => other.id !== t.id && !wouldCreateTaskCycle(t.id, other.id),
                  );

                  return (
                    <li key={t.id} className="space-y-1 py-2">
                      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5">
                        <Checkbox id={`task-${t.id}`} checked={t.done} onCheckedChange={(c) => db.update("tasks", t.id, { done: c === true })} />
                        <label htmlFor={`task-${t.id}`} className={cn("min-w-0 truncate", t.done && "text-muted-foreground line-through")}>
                          {t.title}
                        </label>
                        <span className="num text-xs text-muted-foreground">
                          {hours(t.estimate_hours)}
                          {t.due_date && !t.done ? ` · ${day(effectiveDue ?? t.due_date)}` : ""}
                        </span>
                      </div>
                      {tasks.length > 1 || cascaded ? (
                        <div className="flex flex-wrap items-center gap-2 pl-6 text-xs text-muted-foreground">
                          {tasks.length > 1 ? (
                            <>
                              <span>Depends on:</span>
                              <Select value={parentId ?? "__none__"} onValueChange={(v) => setTaskDependency(t.id, v)}>
                                <SelectTrigger className="h-6 w-auto min-w-[8rem] max-w-[14rem] text-xs">
                                  <SelectValue placeholder="None" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="__none__">None</SelectItem>
                                  {availableUpstreamTasks.map((other) => (
                                    <SelectItem key={other.id} value={other.id}>
                                      {other.title}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </>
                          ) : null}
                          {cascaded && effectiveDue ? (
                            <span className="text-warn">
                              Cascaded deadline (from {day(t.due_date)} → {day(effectiveDue)})
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
            <form
              className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-[minmax(0,1fr)_4.5rem_8.5rem_auto]"
              onSubmit={(e) => {
                e.preventDefault();
                const text = title.trim();
                if (!text) return;
                const h = Number(estimate);
                db.insert("tasks", {
                  project_id: p.id,
                  title: text.slice(0, 240),
                  done: false,
                  estimate_hours: Number.isFinite(h) && h >= 0 ? Math.min(h, 999) : 0,
                  due_date: taskDue || null,
                  position: tasks.length,
                });
                setTitle("");
                setTaskDue("");
              }}
            >
              <Input aria-label="New task" placeholder="Add a task" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={240} className="col-span-2 h-9 sm:col-span-1 sm:h-8" />
              <Input aria-label="Estimate in hours" type="number" min={0} step={0.5} value={estimate} onChange={(e) => setEstimate(e.target.value)} className="h-9 sm:h-8" />
              <Input aria-label="Task due date" type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} className="h-9 text-xs sm:h-8" />
              <Button type="submit" size="sm" variant="outline" disabled={!title.trim()} className="col-span-2 h-9 sm:col-span-1 sm:h-8">
                Add
              </Button>
            </form>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Task dependencies are stored locally until the database column is added. Circular dependencies are blocked.
            </p>
          </div>
        </div>
      </div>

      {/* Inline Deposit Advisor hint for this project's client */}
      {clientView ? (
        <AdvisorCallout
          compact
          className="border-t pt-2.5"
          score={clientView.score}
          tier={clientView.tier}
          avgDaysLate={avgLate}
        />
      ) : null}
    </div>
  );
}

function Elapsed({ since }: { since: string }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const s = Math.max(0, Math.floor((Date.now() - new Date(since).getTime()) / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    <span className="num font-medium" role="timer">
      {pad(Math.floor(s / 3600))}:{pad(Math.floor((s % 3600) / 60))}:{pad(s % 60)}
    </span>
  );
}

function AddProject({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [clientId, setClientId] = useState(data.clients[0]?.id ?? "");
  const [deadline, setDeadline] = useState("");
  const [revisions, setRevisions] = useState("2");
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Add project
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add project</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !clientId) return;
            const r = Number(revisions);
            db.insert("projects", {
              client_id: clientId,
              name: name.trim().slice(0, 160),
              status: "active",
              billing_type: "fixed",
              budget: null,
              hourly_rate: null,
              included_revisions: Number.isInteger(r) && r >= 0 ? Math.min(r, 99) : 2,
              used_revisions: 0,
              start_date: isoDate(new Date()),
              deadline: deadline || null,
            });
            setName("");
            setOpen(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="project-name">Project name</Label>
            <Input id="project-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-client">Client</Label>
            <Select value={clientId} onValueChange={setClientId}>
              <SelectTrigger id="project-client">
                <SelectValue placeholder="Choose a client" />
              </SelectTrigger>
              <SelectContent>
                {data.clients.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="project-deadline">Deadline</Label>
              <Input id="project-deadline" type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-revisions">Included revisions</Label>
              <Input id="project-revisions" type="number" min={0} max={99} value={revisions} onChange={(e) => setRevisions(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || !clientId}>
              Add project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
