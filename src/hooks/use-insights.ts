import { useMemo } from "react";
import { computeInsights, rankClients, weightsFrom } from "@/lib/metrics";
import type { Weights } from "@/lib/score";
import type { WorkspaceData } from "@/lib/types";

export function useInsights(data: WorkspaceData, override?: Weights) {
  const now = useMemo(() => new Date(), []);
  const insights = useMemo(() => computeInsights(data, now), [data, now]);
  const settings = data.score_settings[0];
  const saved = useMemo(() => weightsFrom(settings), [settings]);
  const weights = override ?? saved;
  const ranked = useMemo(() => rankClients(insights.clients, weights, data, now), [insights, weights, data, now]);
  return { now, weights, ranked, ...insights };
}
