import { createFileRoute, Link } from "@tanstack/react-router";
import { ChevronDown, Hourglass, Play, Plus, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { Bar, EmptyState, NothingYet, Page, Panel, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useInsights } from "@/hooks/use-insights";
import { day, hours, isoDate, plural } from "@/lib/format";
import type { ProjectView } from "@/lib/metrics";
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
  if (pv.project.status === "done") return "Done";
  if (pv.openWaiting) return `Waiting on client · deadline paused, now ${day(pv.deadline)}`;
  return pv.deadline ? `Due ${day(pv.deadline)}` : "No deadline";
}

function ProjectDetail({ data, pv }: { data: WorkspaceData; pv: ProjectView }) {
  const db = useDb();
  const p = pv.project;
  const tasks = data.tasks.filter((t) => t.project_id === p.id).sort((a, z) => a.position - z.position);
  const [title, setTitle] = useState("");
  const [estimate, setEstimate] = useState("2");
  const over = p.used_revisions > p.included_revisions;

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

  return (
    <div className="grid gap-x-6 gap-y-4 border-t p-3 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <div className="space-y-4">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Deadline</h3>
          <p className="mt-1">
            {p.deadline ? (
              pv.waitingDays > 0 ? (
                <>
                  <span className="num font-medium">{day(pv.deadline)}</span>
                  <span className="text-muted-foreground">
                    {" "}
                    · moved from {day(p.deadline)} by {plural(pv.waitingDays, "day")} waiting on the client
                  </span>
                </>
              ) : (
                <span className="num font-medium">{day(p.deadline)}</span>
              )
            ) : (
              <span className="text-muted-foreground">No deadline set</span>
            )}
          </p>
          {pv.openWaiting ? <p className="mt-1 text-xs text-warn">Paused: every day you wait moves the deadline one day later.</p> : null}
          {p.status !== "done" ? (
            <Button variant={pv.openWaiting ? "default" : "outline"} size="sm" className="mt-2" onClick={toggleWaiting}>
              <Hourglass /> {pv.openWaiting ? "Client replied, resume" : "Waiting on client"}
            </Button>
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
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Timer</h3>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <Button variant={pv.running ? "destructive" : "default"} size="sm" onClick={toggleTimer}>
              {pv.running ? <Square /> : <Play />} {pv.running ? "Stop timer" : "Start timer"}
            </Button>
            {pv.running ? <Elapsed since={pv.running.started_at} /> : null}
            <span className="text-xs text-muted-foreground">{hours(pv.hoursTracked)} tracked in total</span>
          </div>
        </div>
        <Link to="/app/clients/$clientId" params={{ clientId: p.client_id }} className="inline-block text-xs text-primary underline-offset-4 hover:underline">
          Open {pv.client?.name ?? "client"}
        </Link>
      </div>

      <div>
        <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Tasks · {hours(pv.remainingHours)} left
        </h3>
        {tasks.length === 0 ? (
          <p className="py-4 text-muted-foreground">No tasks yet. Add the first one below.</p>
        ) : (
          <ul className="mt-1 divide-y">
            {tasks.map((t) => (
              <li key={t.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 py-1.5">
                <Checkbox id={`task-${t.id}`} checked={t.done} onCheckedChange={(c) => db.update("tasks", t.id, { done: c === true })} />
                <label htmlFor={`task-${t.id}`} className={cn("min-w-0 truncate", t.done && "text-muted-foreground line-through")}>
                  {t.title}
                </label>
                <span className="num text-xs text-muted-foreground">
                  {hours(t.estimate_hours)}
                  {t.due_date && !t.done ? ` · ${day(t.due_date)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        <form
          className="mt-2 grid grid-cols-[minmax(0,1fr)_4.5rem_auto] gap-2"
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
              due_date: null,
              position: tasks.length,
            });
            setTitle("");
          }}
        >
          <Input aria-label="New task" placeholder="Add a task" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={240} className="h-8" />
          <Input aria-label="Estimate in hours" type="number" min={0} step={0.5} value={estimate} onChange={(e) => setEstimate(e.target.value)} className="h-8" />
          <Button type="submit" size="sm" variant="outline" disabled={!title.trim()}>
            Add
          </Button>
        </form>
      </div>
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
