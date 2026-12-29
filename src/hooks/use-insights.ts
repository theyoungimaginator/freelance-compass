import { useMemo } from "react";
import { useLocalExt } from "@/lib/local-ext";
import { computeInsights, rankClients, weightsFrom } from "@/lib/metrics";
import type { Weights } from "@/lib/score";
import type { WorkspaceData } from "@/lib/types";

export function useInsights(data: WorkspaceData, override?: Weights) {
  const now = useMemo(() => new Date(), []);
  const ext = useLocalExt(data.workspace.id);
  const insights = useMemo(() => computeInsights(data, now, ext), [data, now, ext]);
  const settings = data.score_settings[0];
  const saved = useMemo(() => weightsFrom(settings, ext), [settings, ext]);
  const weights = override ?? saved;
  const ranked = useMemo(() => rankClients(insights.clients, weights, data, now), [insights, weights, data, now]);
  return { now, ext, weights, ranked, ...insights };
}
