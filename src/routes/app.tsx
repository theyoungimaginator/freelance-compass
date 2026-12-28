import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { useEffect, useRef } from "react";
import { AppShell } from "@/components/app-shell";
import { LoadingState } from "@/components/bits";
import { useInsights } from "@/hooks/use-insights";
import { useSession } from "@/hooks/use-session";
import { isoDate } from "@/lib/format";
import { useDb, useWorkspace } from "@/lib/store";
import { getSupabase } from "@/lib/supabase";
import type { WorkspaceData } from "@/lib/types";

// The session lives in the browser, so the signed-in area renders on the client only.
export const Route = createFileRoute("/app")({
  ssr: false,
  head: () => ({ meta: [{ title: "ClientRank" }, { name: "robots", content: "noindex" }] }),
  component: AppLayout,
});

function AppLayout() {
  const session = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const lastUser = useRef<string | null | undefined>(undefined);

  // Redirect signed-out visitors to /auth.
  useEffect(() => {
    if (session === null) {
      void navigate({ to: "/auth", replace: true });
    }
  }, [session, navigate]);

  // Reload the workspace when the signed-in user changes.
  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      const id = nextSession?.user.id ?? null;
      if (lastUser.current !== undefined && lastUser.current !== id) void qc.invalidateQueries({ queryKey: ["workspace"] });
      lastUser.current = id;
    });
    return () => data.subscription.unsubscribe();
  }, [qc]);

  if (session === undefined || session === null) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <LoadingState />
      </div>
    );
  }

  return <AuthedAppShell />;
}

function AuthedAppShell() {
  const query = useWorkspace();
  return (
    <AppShell>
      {query.data?.mode === "live" ? <SnapshotWriter data={query.data} /> : null}
      <Outlet />
    </AppShell>
  );
}

/** Keeps the trend column alive: stores one score snapshot per client per week. */
function SnapshotWriter({ data }: { data: WorkspaceData }) {
  const { ranked, now } = useInsights(data);
  const db = useDb();
  const done = useRef(false);
  useEffect(() => {
    if (done.current || ranked.length === 0) return;
    done.current = true;
    for (const v of ranked) {
      if (v.score === null) continue;
      const recent = data.score_snapshots.some(
        (s) => s.client_id === v.client.id && differenceInCalendarDays(now, parseISO(s.taken_on)) < 7,
      );
      if (!recent)
        db.insert("score_snapshots", {
          client_id: v.client.id,
          score: Math.round(v.score * 10) / 10,
          tier: v.tier.key,
          taken_on: isoDate(now),
        });
    }
  }, [ranked, data.score_snapshots, db, now]);
  return null;
}
