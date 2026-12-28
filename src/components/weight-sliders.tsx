import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { DEFAULT_WEIGHTS, FACTORS, type Weights } from "@/lib/score";

export function WeightSliders({
  weights,
  onChange,
  onCommit,
}: {
  weights: Weights;
  onChange: (next: Weights) => void;
  onCommit?: (next: Weights) => void;
}) {
  return (
    <div>
      <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
        {FACTORS.map((f) => (
          <div key={f.key}>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <label htmlFor={`w-${f.key}`} className="font-medium" title={f.hint}>
                {f.label}
              </label>
              <span className="num text-xs text-muted-foreground">{weights[f.key]}</span>
            </div>
            <Slider
              id={`w-${f.key}`}
              aria-label={`${f.label} weight`}
              min={0}
              max={10}
              step={1}
              value={[weights[f.key]]}
              onValueChange={([v]) => onChange({ ...weights, [f.key]: v ?? 0 })}
              onValueCommit={([v]) => onCommit?.({ ...weights, [f.key]: v ?? 0 })}
            />
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          Score = sum(weight × factor) ÷ sum(weight). Factors with no data are left out of both sums.
        </span>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => {
            onChange(DEFAULT_WEIGHTS);
            onCommit?.(DEFAULT_WEIGHTS);
          }}
        >
          <RotateCcw /> Reset weights
        </Button>
      </div>
    </div>
  );
}
