// 3-question priority preset wizard — docs/SPEC.md sections 4 & 7.
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  getPreset,
  PRESET_QUESTIONS,
  PRESETS,
  recommendPreset,
  savePresetChoice,
  type PresetAnswers,
  type PresetKey,
} from "@/lib/onboarding";
import { FACTORS, type Weights } from "@/lib/score";
import { cn } from "@/lib/utils";

export function OnboardingWizard({
  onApply,
  triggerLabel = "Priority wizard",
  triggerVariant = "outline",
}: {
  onApply: (weights: Weights, presetKey: PresetKey) => void;
  triggerLabel?: string;
  triggerVariant?: "default" | "outline" | "ghost";
}) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0); // 0..2 questions, 3 summary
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
    savePresetChoice(selected.key);
    toast.success(`Applied "${selected.label}" preset`, {
      description: "Your ranking weights have been updated. You can tweak any slider anytime.",
    });
    setOpen(false);
    reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size="sm">
          <SlidersHorizontal /> {triggerLabel}
        </Button>
      </DialogTrigger>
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
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
          >
            Back
          </Button>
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
