import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Outlet, useNavigate } from "@tanstack/react-router";
import { addDays } from "date-fns";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/components/app-shell";
import { LoadingState } from "@/components/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useInsights } from "@/hooks/use-insights";
import { useSession } from "@/hooks/use-session";
import { isoDate } from "@/lib/format";
import {
  buildCarryOverPayloads,
  clearDemoClients,
  getPreset,
  isWizardCompleted,
  loadDemoClients,
  markWizardCompleted,
  PRESET_QUESTIONS,
  PRESETS,
  recommendPreset,
  savePresetChoice,
  type PresetAnswers,
  type PresetKey,
} from "@/lib/onboarding";
import { FACTORS, type Weights } from "@/lib/score";
import { useDb, useWorkspace } from "@/lib/store";
import { getSupabase } from "@/lib/supabase";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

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
  const db = useDb();
  const carriedOverWsRef = useRef<string | null>(null);
  const wizardCheckedWsRef = useRef<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);

  const liveData = query.data?.mode === "live" ? query.data : null;

  useEffect(() => {
    if (!liveData) return;
    const wsId = liveData.workspace.id;
    if (carriedOverWsRef.current === wsId) return;
    carriedOverWsRef.current = wsId;

    const demoClients = loadDemoClients();
    if (demoClients.length > 0 && liveData.clients.length === 0) {
      const plan = buildCarryOverPayloads(demoClients, liveData.clients);
      const now = new Date();
      const todayIso = isoDate(now);
      const nowIso = now.toISOString();
      const endedIso = new Date(now.getTime() + 600 * 60000).toISOString();
      const usedNumbers = new Set(liveData.invoices.map((i) => i.number.toUpperCase()));
      let invSeq = 1001;
      for (const item of plan.toInsert) {
        const created = db.insert("clients", item.client);
        if (item.initialHeadache) {
          db.insert("interactions", { ...item.initialHeadache, client_id: created.id });
        }
        if (item.starterHourlyRate && item.starterHourlyRate > 0) {
          const rate = Math.round(item.starterHourlyRate * 100) / 100;
          const daysLate = Math.max(0, Math.round(item.starterDaysLate ?? 0));
          const dueDate = isoDate(addDays(now, -daysLate));
          const issueDate = isoDate(addDays(now, -daysLate - 14));
          const proj = db.insert("projects", {
            client_id: created.id,
            name: `${created.name.slice(0, 120)} starter project`,
            status: "active",
            billing_type: "hourly",
            budget: null,
            hourly_rate: rate,
            included_revisions: 2,
            used_revisions: 0,
            start_date: issueDate,
            deadline: null,
          });
          db.insert("time_entries", {
            project_id: proj.id,
            task_id: null,
            user_id: null,
            started_at: nowIso,
            ended_at: endedIso,
            minutes: 600,
            note: "Quick-start baseline",
            billable: true,
          });
          let invNumber = `INV-${invSeq++}`;
          while (usedNumbers.has(invNumber.toUpperCase())) {
            invNumber = `INV-${invSeq++}`;
          }
          usedNumbers.add(invNumber.toUpperCase());
          const inv = db.insert("invoices", {
            client_id: created.id,
            project_id: proj.id,
            number: invNumber,
            status: "paid",
            issue_date: issueDate,
            due_date: dueDate,
            paid_at: todayIso,
            notes: "Carried over from quick-start score preview",
            tax_rate: 0,
            public_token: crypto.randomUUID(),
          });
          db.insert("invoice_items", {
            invoice_id: inv.id,
            description: "Quick-start baseline",
            quantity: 10,
            unit_price: rate,
            position: 0,
          });
          const starterAmount = Math.round(rate * 10 * 100) / 100;
          if (starterAmount > 0) {
            db.insert("payments", {
              invoice_id: inv.id,
              amount: starterAmount,
              paid_at: todayIso,
              method: "Quick-start carry-over",
            });
          }
        }
      }
      clearDemoClients();
      if (plan.toInsert.length > 0) {
        toast.success("Carried over your quick-start clients");
      }
    }
  }, [liveData, db]);

  useEffect(() => {
    if (!liveData) return;
    const wsId = liveData.workspace.id;
    if (wizardCheckedWsRef.current === wsId) return;
    wizardCheckedWsRef.current = wsId;
    if (!isWizardCompleted(wsId)) {
      setWizardOpen(true);
    }
  }, [liveData]);

  const applyFirstLoginPreset = (weights: Weights, presetKey: PresetKey) => {
    if (!liveData) return;
    db.saveSettings("score_settings", {
      w_profit: weights.profit,
      w_payment: weights.payment,
      w_scope: weights.scope,
      w_calm: weights.headache,
      w_volume: 0,
      w_loyalty: weights.loyalty,
      w_headache: weights.headache,
      w_speed: weights.speed,
      w_referrals: weights.referrals,
    });
    savePresetChoice(presetKey);
    markWizardCompleted(liveData.workspace.id);
    setWizardOpen(false);
  };

  const dismissWizard = () => {
    if (liveData) markWizardCompleted(liveData.workspace.id);
    setWizardOpen(false);
  };

  return (
    <AppShell>
      {liveData ? <SnapshotWriter data={liveData} /> : null}
      {liveData ? (
        <FirstLoginWizardDialog
          open={wizardOpen}
          onOpenChange={(next) => {
            if (!next) dismissWizard();
            else setWizardOpen(true);
          }}
          onApply={applyFirstLoginPreset}
          onSkip={dismissWizard}
        />
      ) : null}
      <Outlet />
    </AppShell>
  );
}

function FirstLoginWizardDialog({
  open,
  onOpenChange,
  onApply,
  onSkip,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onApply: (weights: Weights, presetKey: PresetKey) => void;
  onSkip: () => void;
}) {
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<PresetAnswers>({});
  const [overridePreset, setOverridePreset] = useState<PresetKey | null>(null);

  const recommended = recommendPreset(answers);
  const selected = overridePreset ? getPreset(overridePreset) : recommended;
  const currentQuestion = PRESET_QUESTIONS[step];

  const reset = () => {
    setStep(0);
    setAnswers({});
    setOverridePreset(null);
  };

  const apply = () => {
    onApply(selected.weights, selected.key);
    toast.success(`Applied "${selected.label}" preset`, {
      description: "Your ranking weights have been updated. You can tweak any slider anytime.",
    });
    reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) reset();
      }}
    >
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Choose your ranking priorities</DialogTitle>
          <DialogDescription>
            Answer three quick questions to pick a starting preset. You can adjust any slider afterward.
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-1.5" aria-label={`Step ${Math.min(step + 1, 4)} of 4`}>
          {[0, 1, 2, 3].map((i) => (
            <div
              key={i}
              className={cn("h-1 flex-1 rounded-full bg-secondary", i <= step && "bg-primary")}
            />
          ))}
        </div>

        {step < PRESET_QUESTIONS.length && currentQuestion ? (
          <div className="space-y-3 py-1">
            <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
              Question {step + 1} of {PRESET_QUESTIONS.length}
            </p>
            <h3 className="text-base font-medium">{currentQuestion.prompt}</h3>
            <div className="space-y-2" role="radiogroup" aria-label={currentQuestion.prompt}>
              {currentQuestion.options.map((opt) => {
                const active = answers[currentQuestion.id] === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => {
                      setAnswers((prev) => ({ ...prev, [currentQuestion.id]: opt.value }));
                      setOverridePreset(null);
                    }}
                    className={cn(
                      "w-full rounded-md border px-3 py-2.5 text-left transition-colors hover:bg-accent/50",
                      active && "border-primary bg-primary/5",
                    )}
                  >
                    <div className="font-medium">{opt.label}</div>
                    <div className="text-xs text-muted-foreground">{opt.detail}</div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-4 py-1">
            <div className="space-y-1">
              <p className="text-xs font-medium uppercase tracking-wider text-primary">
                {overridePreset ? "Selected preset" : "Recommended preset"}
              </p>
              <h3 className="text-lg font-semibold">{selected.label}</h3>
              <p className="text-sm text-muted-foreground">{selected.summary}</p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((p) => (
                <Button
                  key={p.key}
                  type="button"
                  size="xs"
                  variant={selected.key === p.key ? "default" : "outline"}
                  onClick={() => setOverridePreset(p.key === recommended.key ? null : p.key)}
                >
                  {p.label}
                </Button>
              ))}
            </div>

            <div className="divide-y rounded-md border">
              {FACTORS.map((f) => (
                <div key={f.key} className="flex items-center justify-between gap-3 px-3 py-1.5 text-sm">
                  <span>{f.label}</span>
                  <span className="num font-medium">{selected.weights[f.key]} / 10</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:justify-between">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={step === 0}
              onClick={() => setStep((s) => Math.max(0, s - 1))}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                onSkip();
                reset();
              }}
            >
              Skip
            </Button>
          </div>
          {step < PRESET_QUESTIONS.length ? (
            <Button
              type="button"
              size="sm"
              disabled={!currentQuestion || !answers[currentQuestion.id]}
              onClick={() => setStep((s) => s + 1)}
            >
              {step === PRESET_QUESTIONS.length - 1 ? "See preset" : "Next"}
            </Button>
          ) : (
            <Button type="button" size="sm" onClick={apply}>
              Apply {selected.label}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Keeps score history alive: stores a snapshot daily and whenever ranking weights change. */
function SnapshotWriter({ data }: { data: WorkspaceData }) {
  const { ranked, weights, now } = useInsights(data);
  const db = useDb();
  const todayIso = isoDate(now);
  const weightsKey = JSON.stringify(weights);

  const lastDayRef = useRef<string>(todayIso);
  const recordedDailyRef = useRef<Set<string>>(new Set());
  const lastWeightsRef = useRef<{ workspaceId: string; key: string } | null>(null);
  const recordedForWeightsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (ranked.length === 0) return;

    if (lastDayRef.current !== todayIso) {
      lastDayRef.current = todayIso;
      recordedDailyRef.current.clear();
    }

    const wsId = data.workspace.id;
    const weightsChanged =
      lastWeightsRef.current !== null &&
      lastWeightsRef.current.workspaceId === wsId &&
      lastWeightsRef.current.key !== weightsKey;

    if (lastWeightsRef.current?.workspaceId !== wsId || weightsChanged) {
      lastWeightsRef.current = { workspaceId: wsId, key: weightsKey };
      if (weightsChanged) {
        recordedForWeightsRef.current.clear();
      }
    }

    for (const v of ranked) {
      if (v.score === null) continue;
      const roundedScore = Math.round(v.score * 10) / 10;
      const dailyToken = `${wsId}:${v.client.id}:${todayIso}`;
      const hasTodaySnapshot = data.score_snapshots.some(
        (s) => s.client_id === v.client.id && s.taken_on === todayIso,
      );

      if (!hasTodaySnapshot && !recordedDailyRef.current.has(dailyToken)) {
        recordedDailyRef.current.add(dailyToken);
        recordedForWeightsRef.current.add(v.client.id);
        db.insert("score_snapshots", {
          client_id: v.client.id,
          score: roundedScore,
          tier: v.tier.key,
          taken_on: todayIso,
        });
        continue;
      }

      if (weightsChanged && !recordedForWeightsRef.current.has(v.client.id)) {
        recordedForWeightsRef.current.add(v.client.id);
        const clientSnaps = data.score_snapshots
          .filter((s) => s.client_id === v.client.id)
          .sort((a, z) => a.taken_on.localeCompare(z.taken_on));
        const latest = clientSnaps[clientSnaps.length - 1];
        if (!latest || latest.score !== roundedScore || latest.tier !== v.tier.key) {
          db.insert("score_snapshots", {
            client_id: v.client.id,
            score: roundedScore,
            tier: v.tier.key,
            taken_on: todayIso,
          });
        }
      }
    }
  }, [ranked, weightsKey, data.workspace.id, data.score_snapshots, db, todayIso]);

  return null;
}
