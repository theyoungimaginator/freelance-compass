import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { carryOverLandingDemo, getLocalExt, updateLocalExt } from "./local-ext";
import { buildSample } from "./sample";
import { getSupabase } from "./supabase";
import {
  LIST_TABLES,
  type Client,
  type ListTable,
  type Member,
  type Project,
  type ReviewItem,
  type RowOf,
  type ScoreSettings,
  type Task,
  type Workspace,
  type WorkspaceData,
} from "./types";

const KEY = ["workspace"] as const;

const EXTENDED_SCHEMA = (import.meta.env["VITE_SUPABASE_EXTENDED_SCHEMA"] as string | undefined) === "true";

export const DB_BASE_COLUMNS: Record<ListTable, readonly string[]> = {
  clients: ["id", "workspace_id", "name", "contact_name", "email", "status", "notes", "first_worked_on", "created_at"],
  projects: [
    "id",
    "workspace_id",
    "client_id",
    "name",
    "status",
    "billing_type",
    "budget",
    "hourly_rate",
    "included_revisions",
    "used_revisions",
    "start_date",
    "deadline",
    "created_at",
  ],
  tasks: ["id", "workspace_id", "project_id", "title", "done", "estimate_hours", "due_date", "position", "created_at"],
  time_entries: [
    "id",
    "workspace_id",
    "project_id",
    "task_id",
    "user_id",
    "started_at",
    "ended_at",
    "minutes",
    "note",
    "billable",
    "created_at",
  ],
  interactions: ["id", "workspace_id", "client_id", "kind", "label", "severity", "occurred_at", "note", "created_at"],
  change_requests: ["id", "workspace_id", "project_id", "title", "status", "amount", "requested_at", "created_at"],
  invoices: [
    "id",
    "workspace_id",
    "client_id",
    "project_id",
    "number",
    "status",
    "issue_date",
    "due_date",
    "paid_at",
    "notes",
    "tax_rate",
    "public_token",
    "created_at",
  ],
  invoice_items: ["id", "workspace_id", "invoice_id", "description", "quantity", "unit_price", "position"],
  payments: ["id", "workspace_id", "invoice_id", "amount", "paid_at", "method", "created_at"],
  score_settings: ["id", "workspace_id", "w_profit", "w_payment", "w_scope", "w_calm", "w_volume", "w_loyalty"],
  score_snapshots: ["id", "workspace_id", "client_id", "score", "tier", "taken_on"],
  deliverables: ["id", "workspace_id", "project_id", "title", "status", "due_date", "delivered_at"],
  leads: [
    "id",
    "workspace_id",
    "name",
    "company",
    "stage",
    "est_value",
    "probability",
    "expected_start",
    "est_weeks",
    "weekly_hours",
    "note",
    "created_at",
  ],
  waiting_periods: ["id", "workspace_id", "project_id", "reason", "started_at", "ended_at"],
  forecast_settings: ["id", "workspace_id", "weekly_capacity_hours", "low_week_threshold_hours"],
  salary_settings: [
    "id",
    "workspace_id",
    "monthly_salary",
    "tax_rate_pct",
    "monthly_expenses",
    "buffer_balance",
    "buffer_target_months",
  ],
  contract_reviews: ["id", "workspace_id", "client_id", "title", "status", "summary", "created_at"],
  payment_fees: ["id", "workspace_id", "payment_id", "provider", "amount", "incurred_on"],
  goals: ["id", "workspace_id", "kind", "target_amount", "period_start", "period_end"],
  leave_periods: ["id", "workspace_id", "label", "starts_on", "ends_on"],
  case_studies: ["id", "workspace_id", "client_id", "project_id", "title", "status", "body", "created_at"],
  review_items: ["id", "workspace_id", "week_start", "kind", "ref_id", "title", "done", "created_at"],
};

export function filterDbPayload(table: ListTable, payload: Record<string, unknown>): Record<string, unknown> {
  if (EXTENDED_SCHEMA) return payload;
  const allowed = new Set(DB_BASE_COLUMNS[table]);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (allowed.has(k) && v !== undefined) out[k] = v;
  }
  return out;
}

function syncExtendedFields(workspaceId: string, table: ListTable, id: string, row: Record<string, unknown>) {
  if (!workspaceId) return;
  if (table === "clients" && "referrals" in row) {
    const val = row["referrals"];
    updateLocalExt(workspaceId, (prev) => {
      const next = { ...prev.clientReferrals };
      if (typeof val === "number" && Number.isFinite(val)) next[id] = val;
      else delete next[id];
      return { ...prev, clientReferrals: next };
    });
  } else if (table === "projects" && ("completed_at" in row || "depends_on_project_id" in row)) {
    updateLocalExt(workspaceId, (prev) => {
      const existing = prev.projectMeta[id] ?? {};
      const nextMeta = {
        ...existing,
        ...("completed_at" in row ? { completed_at: (row["completed_at"] as string | null | undefined) ?? null } : {}),
        ...("depends_on_project_id" in row
          ? { depends_on_project_id: (row["depends_on_project_id"] as string | null | undefined) ?? null }
          : {}),
      };
      return { ...prev, projectMeta: { ...prev.projectMeta, [id]: nextMeta } };
    });
  } else if (table === "tasks" && "depends_on_task_id" in row) {
    const dep = (row["depends_on_task_id"] as string | null | undefined) ?? null;
    updateLocalExt(workspaceId, (prev) => ({
      ...prev,
      taskDeps: { ...prev.taskDeps, [id]: dep },
    }));
  } else if (table === "score_settings") {
    const w_headache = row["w_headache"];
    const w_speed = row["w_speed"];
    const w_referrals = row["w_referrals"];
    if (typeof w_headache === "number" || typeof w_speed === "number" || typeof w_referrals === "number") {
      updateLocalExt(workspaceId, (prev) => ({
        ...prev,
        scoreWeightsExtra: {
          ...prev.scoreWeightsExtra,
          ...(typeof w_headache === "number" ? { w_headache } : {}),
          ...(typeof w_speed === "number" ? { w_speed } : {}),
          ...(typeof w_referrals === "number" ? { w_referrals } : {}),
        },
      }));
    }
  }
}

function hydrateWorkspaceExtensions(wsId: string, lists: Record<string, unknown[]>): void {
  const ext = getLocalExt(wsId);
  const clients = (lists["clients"] ?? []) as Client[];
  for (const c of clients) {
    const ref = ext.clientReferrals[c.id];
    if (ref !== undefined && c.referrals === undefined) c.referrals = ref;
  }
  const projects = (lists["projects"] ?? []) as Project[];
  for (const p of projects) {
    const meta = ext.projectMeta[p.id];
    if (meta) {
      if (meta.completed_at !== undefined && p.completed_at === undefined) p.completed_at = meta.completed_at;
      if (meta.depends_on_project_id !== undefined && p.depends_on_project_id === undefined) {
        p.depends_on_project_id = meta.depends_on_project_id;
      }
    }
  }
  const tasks = (lists["tasks"] ?? []) as Task[];
  for (const t of tasks) {
    const dep = ext.taskDeps[t.id];
    if (dep !== undefined && t.depends_on_task_id === undefined) t.depends_on_task_id = dep;
  }
  const scoreSettings = (lists["score_settings"] ?? []) as ScoreSettings[];
  for (const ss of scoreSettings) {
    if (ext.scoreWeightsExtra.w_headache !== undefined && ss.w_headache === undefined) {
      ss.w_headache = ext.scoreWeightsExtra.w_headache;
    }
    if (ext.scoreWeightsExtra.w_speed !== undefined && ss.w_speed === undefined) {
      ss.w_speed = ext.scoreWeightsExtra.w_speed;
    }
    if (ext.scoreWeightsExtra.w_referrals !== undefined && ss.w_referrals === undefined) {
      ss.w_referrals = ext.scoreWeightsExtra.w_referrals;
    }
  }
}

async function loadWorkspace(): Promise<WorkspaceData> {
  const supabase = getSupabase();
  if (!supabase) return buildSample(new Date());

  // Visitors who are not signed in explore the sample workspace.
  const { data: auth } = await supabase.auth.getSession();
  const user = auth.session?.user;
  if (!user) return buildSample(new Date());

  let { data: member, error } = await supabase.from("members").select("*").eq("user_id", user.id).limit(1).maybeSingle();
  if (error) throw new Error(explain(error.message));
  if (!member) {
    const created = await supabase.rpc("create_workspace", { p_name: "My workspace" });
    if (created.error) throw new Error(explain(created.error.message));
    const again = await supabase.from("members").select("*").eq("user_id", user.id).limit(1).single();
    if (again.error) throw new Error(explain(again.error.message));
    member = again.data;
  }
  const wsId = (member as Member).workspace_id;
  await carryOverLandingDemo(wsId, supabase);

  const ws = await supabase.from("workspaces").select("*").eq("id", wsId).single();
  if (ws.error) throw new Error(explain(ws.error.message));

  const results = await Promise.all(
    (["members", ...LIST_TABLES] as const).map((t) => supabase.from(t).select("*").eq("workspace_id", wsId)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(explain(failed.error.message));

  const lists = Object.fromEntries(["members", ...LIST_TABLES].map((t, i) => [t, results[i]?.data ?? []]));
  hydrateWorkspaceExtensions(wsId, lists);
  return { mode: "live", workspace: ws.data as Workspace, member: member as Member, ...lists } as WorkspaceData;
}

function explain(message: string): string {
  if (/does not exist|schema cache|Could not find/i.test(message))
    return `${message}. The database tables are missing: run the SQL files in supabase/migrations on your Supabase project.`;
  return message;
}

export const workspaceQuery = queryOptions({
  queryKey: KEY,
  queryFn: loadWorkspace,
  staleTime: Infinity,
  gcTime: Infinity,
  retry: false,
  refetchOnWindowFocus: false,
});

export function useWorkspace() {
  return useQuery(workspaceQuery);
}

function patch(qc: QueryClient, fn: (data: WorkspaceData) => WorkspaceData) {
  qc.setQueryData<WorkspaceData>(KEY, (old) => (old ? fn(old) : old));
}

function failed(qc: QueryClient, message: string) {
  toast.error("Could not save", { description: message });
  void qc.invalidateQueries({ queryKey: KEY });
}

type NewRow<T extends ListTable> = Omit<RowOf<T>, "id" | "workspace_id">;

const writeChains = new WeakMap<QueryClient, Promise<unknown>>();

/** Writes update the screen first, then Supabase. In sample mode they stay in memory. */
export function useDb() {
  const qc = useQueryClient();
  return useMemo(() => {
    const current = () => qc.getQueryData<WorkspaceData>(KEY);
    const live = () => (current()?.mode === "live" ? getSupabase() : null);
    const enqueue = (op: () => PromiseLike<unknown>) => {
      const prev = writeChains.get(qc) ?? Promise.resolve();
      const next = prev.then(op, op).catch(() => {});
      writeChains.set(qc, next);
    };

    return {
      insert<T extends ListTable>(table: T, row: NewRow<T>): RowOf<T> {
        const wsId = current()?.workspace.id ?? "";
        const full = { ...row, id: crypto.randomUUID(), workspace_id: wsId } as RowOf<T>;
        patch(qc, (d) => ({ ...d, [table]: [...d[table], full] }));
        syncExtendedFields(wsId, table, full.id, full as unknown as Record<string, unknown>);
        const payload = filterDbPayload(table, full as unknown as Record<string, unknown>);
        const sb = live();
        if (sb) {
          enqueue(() =>
            sb
              .from(table)
              .insert(payload)
              .then(({ error }) => error && failed(qc, error.message)),
          );
        }
        return full;
      },
      update<T extends ListTable>(table: T, id: string, changes: Partial<NewRow<T>>) {
        const wsId = current()?.workspace.id ?? "";
        patch(qc, (d) => ({ ...d, [table]: d[table].map((r) => (r.id === id ? { ...r, ...changes } : r)) }));
        syncExtendedFields(wsId, table, id, changes as unknown as Record<string, unknown>);
        const payload = filterDbPayload(table, changes as unknown as Record<string, unknown>);
        if (Object.keys(payload).length === 0) return;
        const sb = live();
        if (sb) {
          enqueue(() =>
            sb
              .from(table)
              .update(payload)
              .eq("id", id)
              .then(({ error }) => error && failed(qc, error.message)),
          );
        }
      },
      remove(table: ListTable, id: string) {
        patch(qc, (d) => ({ ...d, [table]: d[table].filter((r) => r.id !== id) }));
        const sb = live();
        if (sb) {
          enqueue(() =>
            sb
              .from(table)
              .delete()
              .eq("id", id)
              .then(({ error }) => error && failed(qc, error.message)),
          );
        }
      },
      upsertReviewItem(row: NewRow<"review_items">): ReviewItem {
        const cur = current();
        const wsId = cur?.workspace.id ?? "";
        const existing = cur?.review_items.find(
          (r) => r.week_start === row.week_start && r.kind === row.kind && r.ref_id === row.ref_id,
        );
        const full: ReviewItem = existing
          ? { ...existing, ...row }
          : { ...row, id: crypto.randomUUID(), workspace_id: wsId };
        patch(qc, (d) => ({
          ...d,
          review_items: existing
            ? d.review_items.map((r) => (r.id === existing.id ? full : r))
            : [...d.review_items, full],
        }));
        const payload = filterDbPayload("review_items", full as unknown as Record<string, unknown>);
        const sb = live();
        if (sb) {
          enqueue(() =>
            sb
              .from("review_items")
              .upsert(payload, { onConflict: "workspace_id,week_start,kind,ref_id" })
              .then(({ error }) => error && failed(qc, error.message)),
          );
        }
        return full;
      },
      /** For the one-row-per-workspace settings tables. */
      saveSettings<T extends "score_settings" | "forecast_settings" | "salary_settings">(table: T, values: NewRow<T>) {
        const existing = current()?.[table][0];
        if (existing) this.update(table, existing.id, values);
        else this.insert(table, values);
      },
      updateWorkspace(changes: Partial<Pick<Workspace, "name" | "currency" | "target_hourly_rate" | "payment_link">>) {
        patch(qc, (d) => ({ ...d, workspace: { ...d.workspace, ...changes } }));
        const ws = current()?.workspace.id;
        const sb = live();
        if (sb) {
          enqueue(() =>
            sb
              .from("workspaces")
              .update(changes)
              .eq("id", ws ?? "")
              .then(({ error }) => error && failed(qc, error.message)),
          );
        }
      },
      updateMember(changes: Partial<Pick<Member, "display_name">>) {
        const me = current()?.member.id;
        patch(qc, (d) => ({ ...d, member: { ...d.member, ...changes } }));
        const sb = live();
        if (sb) {
          enqueue(() =>
            sb
              .from("members")
              .update(changes)
              .eq("id", me ?? "")
              .then(({ error }) => error && failed(qc, error.message)),
          );
        }
      },
      /** Copies the sample workspace into the signed-in user's own workspace. */
      async seedSample() {
        const supabase = live();
        const target = current();
        if (!supabase || !target) return;
        const { data: auth } = await supabase.auth.getUser();
        const sample = buildSample(new Date());
        const ids = new Map<string, string>();
        for (const t of LIST_TABLES) for (const r of sample[t]) ids.set(r.id, crypto.randomUUID());
        for (const t of LIST_TABLES) {
          if ((t === "score_settings" || t === "forecast_settings" || t === "salary_settings") && target[t].length > 0) continue;
          const rows = sample[t].map((r) => {
            const out: Record<string, unknown> = { ...r, workspace_id: target.workspace.id };
            for (const [k, v] of Object.entries(out)) {
              if (k === "workspace_id") continue;
              if (k === "user_id") out[k] = auth.user?.id ?? null;
              else if (k === "public_token") out[k] = crypto.randomUUID();
              else if (typeof v === "string" && (k === "id" || k.endsWith("_id")) && ids.has(v)) out[k] = ids.get(v);
            }
            const newId = String(out["id"]);
            syncExtendedFields(target.workspace.id, t, newId, out);
            return filterDbPayload(t, out);
          });
          if (rows.length === 0) continue;
          const { error } = await supabase.from(t).insert(rows);
          if (error) {
            failed(qc, `${t}: ${error.message}`);
            return;
          }
        }
        const s = sample.workspace;
        await supabase
          .from("workspaces")
          .update({ target_hourly_rate: s.target_hourly_rate, currency: s.currency })
          .eq("id", target.workspace.id);
        await qc.invalidateQueries({ queryKey: KEY });
        toast.success("Sample data loaded");
      },
    };
  }, [qc]);
}
