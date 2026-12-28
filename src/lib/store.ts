import { queryOptions, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import { buildSample } from "./sample";
import { getSupabase } from "./supabase";
import { LIST_TABLES, type ListTable, type Member, type RowOf, type Workspace, type WorkspaceData } from "./types";

const KEY = ["workspace"] as const;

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
  const ws = await supabase.from("workspaces").select("*").eq("id", wsId).single();
  if (ws.error) throw new Error(explain(ws.error.message));

  const results = await Promise.all(
    (["members", ...LIST_TABLES] as const).map((t) => supabase.from(t).select("*").eq("workspace_id", wsId)),
  );
  const failed = results.find((r) => r.error);
  if (failed?.error) throw new Error(explain(failed.error.message));

  const lists = Object.fromEntries(["members", ...LIST_TABLES].map((t, i) => [t, results[i]?.data ?? []]));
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

/** Writes update the screen first, then Supabase. In sample mode they stay in memory. */
export function useDb() {
  const qc = useQueryClient();
  return useMemo(() => {
    const current = () => qc.getQueryData<WorkspaceData>(KEY);
    const live = () => (current()?.mode === "live" ? getSupabase() : null);

    return {
      insert<T extends ListTable>(table: T, row: NewRow<T>): RowOf<T> {
        const full = { ...row, id: crypto.randomUUID(), workspace_id: current()?.workspace.id ?? "" } as RowOf<T>;
        patch(qc, (d) => ({ ...d, [table]: [...d[table], full] }));
        void live()
          ?.from(table)
          .insert(full)
          .then(({ error }) => error && failed(qc, error.message));
        return full;
      },
      update<T extends ListTable>(table: T, id: string, changes: Partial<NewRow<T>>) {
        patch(qc, (d) => ({ ...d, [table]: d[table].map((r) => (r.id === id ? { ...r, ...changes } : r)) }));
        void live()
          ?.from(table)
          .update(changes as Record<string, unknown>)
          .eq("id", id)
          .then(({ error }) => error && failed(qc, error.message));
      },
      remove(table: ListTable, id: string) {
        patch(qc, (d) => ({ ...d, [table]: d[table].filter((r) => r.id !== id) }));
        void live()
          ?.from(table)
          .delete()
          .eq("id", id)
          .then(({ error }) => error && failed(qc, error.message));
      },
      /** For the one-row-per-workspace settings tables. */
      saveSettings<T extends "score_settings" | "forecast_settings" | "salary_settings">(table: T, values: NewRow<T>) {
        const existing = current()?.[table][0];
        if (existing) this.update(table, existing.id, values);
        else this.insert(table, values);
      },
      updateWorkspace(changes: Partial<Pick<Workspace, "name" | "target_hourly_rate" | "payment_link">>) {
        patch(qc, (d) => ({ ...d, workspace: { ...d.workspace, ...changes } }));
        const ws = current()?.workspace.id;
        void live()
          ?.from("workspaces")
          .update(changes)
          .eq("id", ws ?? "")
          .then(({ error }) => error && failed(qc, error.message));
      },
      updateMember(changes: Partial<Pick<Member, "display_name">>) {
        const me = current()?.member.id;
        patch(qc, (d) => ({ ...d, member: { ...d.member, ...changes } }));
        void live()
          ?.from("members")
          .update(changes)
          .eq("id", me ?? "")
          .then(({ error }) => error && failed(qc, error.message));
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
            return out;
          });
          if (rows.length === 0) continue;
          const { error } = await supabase.from(t).insert(rows);
          if (error) {
            failed(qc, `${t}: ${error.message}`);
            return;
          }
        }
        const s = sample.workspace;
        await supabase.from("workspaces").update({ target_hourly_rate: s.target_hourly_rate }).eq("id", target.workspace.id);
        await qc.invalidateQueries({ queryKey: KEY });
        toast.success("Sample data loaded");
      },
    };
  }, [qc]);
}
