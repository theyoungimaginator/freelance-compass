import { AlertTriangle, ArrowDownRight, ArrowUpRight, Minus, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useDb, useWorkspace } from "@/lib/store";
import type { Tier } from "@/lib/score";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { InvoiceView } from "@/lib/metrics";

export function Page({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string | undefined;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl scroll-mt-14 px-4 py-4 sm:px-6 sm:py-6">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3 sm:flex-nowrap">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
          {description ? (
            <p className="mt-0.5 max-w-[65ch] text-sm text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </div>
  );
}

/** A bordered section. Never nest one inside another. */
export function Panel({
  title,
  aside,
  children,
  className,
}: {
  title?: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-lg border bg-card", className)}>
      {title ? (
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b px-3 py-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            {title}
          </h2>
          {aside ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {aside}
            </div>
          ) : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: string | undefined;
  tone?: "bad" | "warn" | "good" | undefined;
}) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={cn(
          "num mt-0.5 text-2xl font-medium",
          tone === "bad" && "text-destructive",
          tone === "warn" && "text-warn",
          tone === "good" && "text-primary",
        )}
      >
        {value}
      </div>
      {note ? <div className="mt-0.5 text-xs text-muted-foreground">{note}</div> : null}
    </div>
  );
}

export function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <p className="font-medium text-foreground">{title}</p>
      {body ? <p className="max-w-[55ch] text-sm text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-10 text-center"
    >
      <AlertTriangle className="size-5 text-destructive" aria-hidden="true" />
      <p className="font-medium text-foreground">This didn't load</p>
      <p className="max-w-[55ch] text-sm text-muted-foreground">{message}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" className="mt-2" onClick={onRetry}>
          <RefreshCw /> Try again
        </Button>
      ) : null}
    </div>
  );
}

export function LoadingState() {
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[4.5rem]" />
        ))}
      </div>
      <Skeleton className="h-9" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <Skeleton key={i} className="h-7" />
      ))}
    </div>
  );
}

/** Loading and error states for every screen that reads the workspace. */
export function WorkspaceGate({ children }: { children: (data: WorkspaceData) => ReactNode }) {
  const query = useWorkspace();
  if (query.isPending) return <LoadingState />;
  if (query.isError)
    return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  return <>{children(query.data)}</>;
}

/** Empty state for a workspace with nothing in it yet. */
export function NothingYet({ data, what }: { data: WorkspaceData; what: string }) {
  const db = useDb();
  return (
    <Panel>
      <EmptyState
        title={`No ${what} yet`}
        body="Your workspace is empty. Load the sample data to see how everything fits together; you can delete it later."
        action={
          data.mode === "live" ? (
            <Button size="sm" onClick={() => void db.seedSample()}>
              Load sample data
            </Button>
          ) : undefined
        }
      />
    </Panel>
  );
}

const TIER_STYLE: Record<Tier["key"], string> = {
  keep: "border-primary/40 bg-primary/10 text-primary",
  improve: "border-border bg-secondary text-foreground",
  raise: "border-warn/40 bg-warn/10 text-warn",
  let_go: "border-destructive/40 bg-destructive/10 text-destructive",
  none: "border-dashed border-border text-muted-foreground",
};
/** Tier is always shown as text; colour only reinforces it. */
export function TierBadge({ tier }: { tier: Tier }) {
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-medium leading-none tabular-nums",
        TIER_STYLE[tier.key],
      )}
    >
      {tier.label}
    </span>
  );
}

export function Trend({ value, history }: { value: number | null; history?: number[] }) {
  if (value === null) return <span className="text-xs text-muted-foreground">New</span>;
  const rounded = Math.round(value);
  const Icon = rounded > 0 ? ArrowUpRight : rounded < 0 ? ArrowDownRight : Minus;
  const srText =
    rounded > 0
      ? `up ${rounded} points over the last four weeks`
      : rounded < 0
        ? `down ${Math.abs(rounded)} points over the last four weeks`
        : "no change over the last four weeks";
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap",
        rounded <= -5 ? "text-destructive" : rounded >= 5 ? "text-primary" : "text-muted-foreground",
      )}
      title="Change over the last four weeks"
    >
      {history && history.length > 1 ? <Sparkline values={history} /> : null}
      <Icon className="size-3.5" aria-hidden="true" />
      <span className="num text-xs" aria-hidden="true">
        {rounded > 0 ? `+${rounded}` : rounded}
      </span>
      <span className="sr-only">{srText}</span>
    </span>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const min = Math.min(...values);
  const span = Math.max(1, Math.max(...values) - min);
  const points = values
    .map((v, i) => `${(i / (values.length - 1)) * 40},${14 - ((v - min) / span) * 12}`)
    .join(" ");
  return (
    <svg viewBox="0 0 40 16" className="hidden h-4 w-10 sm:block" aria-hidden="true">
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Marks features that are deliberately not built yet. */
export function Soon({ children = "Placeholder" }: { children?: ReactNode }) {
  return (
    <span className="inline-flex whitespace-nowrap rounded border border-dashed px-1.5 py-0.5 text-[0.6875rem] font-medium uppercase leading-none tracking-wide text-muted-foreground">
      {children}
    </span>
  );
}

export function InvoiceStatus({ view }: { view: InvoiceView }) {
  const s = view.invoice.status;
  const [label, style] =
    view.overdueDays > 0
      ? [`Overdue ${view.overdueDays}d`, "border-destructive/40 bg-destructive/10 text-destructive"]
      : s === "paid"
        ? ["Paid", "border-primary/40 bg-primary/10 text-primary"]
        : s === "sent"
          ? ["Sent", "border-border bg-secondary text-foreground"]
          : s === "void"
            ? ["Void", "border-dashed text-muted-foreground"]
            : ["Draft", "border-dashed text-muted-foreground"];
  return (
    <span
      className={cn(
        "inline-flex whitespace-nowrap rounded border px-1.5 py-0.5 text-xs font-medium leading-none tabular-nums",
        style,
      )}
    >
      {label}
    </span>
  );
}

export function Bar({
  value,
  max = 100,
  tone,
  ariaLabel,
}: {
  value: number;
  max?: number;
  tone?: "bad" | "warn" | "muted" | undefined;
  ariaLabel?: string;
}) {
  const safeMax = Math.max(1, max);
  const clamped = Math.max(0, Math.min(safeMax, value));
  const pct = (clamped / safeMax) * 100;
  return (
    <div
      role="progressbar"
      aria-valuenow={Math.round(clamped * 100) / 100}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-label={ariaLabel}
      className="h-1.5 w-full overflow-hidden rounded-full bg-secondary"
    >
      <div
        className={cn(
          "h-full rounded-full bg-primary",
          tone === "bad" && "bg-destructive",
          tone === "warn" && "bg-warn",
          tone === "muted" && "bg-muted-foreground/50",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
