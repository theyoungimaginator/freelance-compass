import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown, Hourglass, Play, Plus, Square, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { AdvisorCallout } from "@/components/advisor-callout";
import { Bar, EmptyState, NothingYet, Page, Panel, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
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
import type { WorkspaceData } from "@/lib/types";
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

function Projects({ data }: { data: WorkspaceData }) {
  const { projects } = useInsights(data);
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const sorted = projects
    .slice()
    .sort((a, z) => ORDER[a.project.status] - ORDER[z.project.status] || (a.deadline ?? "9").localeCompare(z.deadline ?? "9"));
  const openId = search.project ?? sorted[0]?.project.id;

  return (
    <Page title="Projects" description="Tasks, time and revisions for each job." actions={data.clients.length > 0 ? <AddProject data={data} /> : undefined}>
      {data.clients.length === 0 ? (
        <NothingYet data={data} what="projects" />
      ) : sorted.length === 0 ? (
        <Panel>
          <EmptyState title="No projects yet" body="Add a project to track its tasks, time and revisions." />
        </Panel>
      ) : (
        <div className="space-y-3">
          {sorted.map((pv) => {
            const open = pv.project.id === openId;
            const p = pv.project;
            return (
              <Panel key={p.id}>
                <button
                  type="button"
                  aria-expanded={open}
                  className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 text-left"
                  onClick={() => void navigate({ to: ".", search: open ? {} : { project: p.id }, replace: true })}
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{p.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {pv.client?.name ?? "Unknown client"} · {statusText(pv)}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-3">
                    {pv.running ? <span className="text-xs font-medium text-primary">Timer running</span> : null}
                    <span className="num text-xs text-muted-foreground">{hours(pv.hoursTracked)}</span>
                    <ChevronDown className={cn("size-4 text-muted-foreground transition-transform", open && "rotate-180")} aria-hidden="true" />
                  </span>
                </button>
                {open ? <ProjectDetail data={data} pv={pv} /> : null}
              </Panel>
            );
          })}
        </div>
      )}
    </Page>
  );
}

function statusText(pv: ProjectView): string {
  if (pv.project.status === "done") return pv.project.completed_at ? `Done ${day(pv.project.completed_at)}` : "Done";
  if (pv.openWaiting) return `Waiting on client · deadline paused, now ${day(pv.deadline)}`;
  return pv.deadline ? `Due ${day(pv.deadline)}` : "No deadline";
}

function ProjectDetail({ data, pv }: { data: WorkspaceData; pv: ProjectView }) {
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
    if (nextDep && wouldCreateProjectCycle(nextDep)) return;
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
    if (nextDep && wouldCreateTaskCycle(taskId, nextDep)) return;
    updateLocalExt(data.workspace.id, (prev) => {
      const nextDeps = { ...prev.taskDeps };
      if (nextDep) nextDeps[taskId] = nextDep;
      else delete nextDeps[taskId];
      return { ...prev, taskDeps: nextDeps };
    });
    db.update("tasks", taskId, { depends_on_task_id: nextDep });
  };

  const toggleWaiting = () => {
    const now = new Date().toISOString();
    if (pv.openWaiting) {
      db.update("waiting_periods", pv.openWaiting.id, { ended_at: now });
      db.update("projects", p.id, { status: "active" });
    } else {
      db.insert("waiting_periods", { project_id: p.id, reason: null, started_at: now, ended_at: null });
      db.update("projects", p.id, { status: "waiting" });
    }
  };

  const toggleTimer = () => {
    const now = new Date();
    if (pv.running) {
      const minutes = Math.max(1, Math.round((now.getTime() - new Date(pv.running.started_at).getTime()) / 60000));
      db.update("time_entries", pv.running.id, { ended_at: now.toISOString(), minutes });
    } else {
      db.insert("time_entries", {
        project_id: p.id,
        task_id: null,
        user_id: data.member.user_id,
        started_at: now.toISOString(),
        ended_at: null,
        minutes: 0,
        note: null,
        billable: true,
      });
    }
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
              <p className="mt-1 text-xs text-warn">
                Paused: working days waiting move the deadline and dependent tasks forward.
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {p.status !== "done" ? (
                <Button variant={pv.openWaiting ? "default" : "outline"} size="sm" onClick={toggleWaiting}>
                  <Hourglass /> {pv.openWaiting ? "Client replied, resume" : "Waiting on client"}
                </Button>
              ) : null}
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
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Timer &amp; manual time</h3>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <Button variant={pv.running ? "destructive" : "default"} size="sm" onClick={toggleTimer}>
                {pv.running ? <Square /> : <Play />} {pv.running ? "Stop timer" : "Start timer"}
              </Button>
              {pv.running ? <Elapsed since={pv.running.started_at} /> : null}
              <span className="text-xs text-muted-foreground">
                {hours(pv.hoursTracked)} total ({hours(billableMinutes / 60)} billable, {hours(nonBillableMinutes / 60)} non-billable)
              </span>
            </div>

            <form onSubmit={addManualTime} className="mt-3 space-y-2 border-t pt-2.5">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-[5rem_8.5rem_minmax(0,1fr)]">
                <Input
                  aria-label="Manual hours"
                  type="number"
                  min={0.25}
                  step={0.25}
                  value={manualHours}
                  onChange={(e) => setManualHours(e.target.value)}
                  className="h-8 num text-xs"
                  placeholder="Hours"
                />
                <Input
                  aria-label="Time entry date"
                  type="date"
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                  className="h-8 text-xs"
                />
                <Input
                  aria-label="Time entry note"
                  placeholder="Note (optional)"
                  value={manualNote}
                  onChange={(e) => setManualNote(e.target.value)}
                  className="col-span-2 h-8 text-xs sm:col-span-1"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs">
                  <Switch checked={manualBillable} onCheckedChange={setManualBillable} />
                  <span>{manualBillable ? "Billable" : "Non-billable"}</span>
                </label>
                <Button type="submit" size="xs" variant="outline">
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
              <Input aria-label="New task" placeholder="Add a task" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={240} className="col-span-2 h-8 sm:col-span-1" />
              <Input aria-label="Estimate in hours" type="number" min={0} step={0.5} value={estimate} onChange={(e) => setEstimate(e.target.value)} className="h-8" />
              <Input aria-label="Task due date" type="date" value={taskDue} onChange={(e) => setTaskDue(e.target.value)} className="h-8 text-xs" />
              <Button type="submit" size="sm" variant="outline" disabled={!title.trim()} className="col-span-2 sm:col-span-1">
                Add
              </Button>
            </form>
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              Task dependencies are stored locally until the database column is added.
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
