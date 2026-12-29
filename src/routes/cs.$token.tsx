import { createFileRoute } from "@tanstack/react-router";
import { CheckCircle2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState } from "@/components/bits";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { dayYear } from "@/lib/format";
import {
  approvePublicCaseStudy,
  getPublicCaseStudy,
  type SanitizedCaseStudy,
} from "@/lib/local-ext";

export const Route = createFileRoute("/cs/$token")({
  head: () => ({
    meta: [
      { title: "Case Study Approval · ClientRank" },
      { name: "description", content: "Review and approve this portfolio case study." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PublicCaseStudyPage,
});

type LoadState =
  | { status: "loading" }
  | { status: "not_found" }
  | { status: "error"; message: string }
  | { status: "ready"; study: SanitizedCaseStudy };

function PublicCaseStudyPage() {
  const { token } = Route.useParams();
  const [state, setState] = useState<LoadState>({ status: "loading" });
  const [approvedBy, setApprovedBy] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const loadStudy = () => {
    setState({ status: "loading" });
    try {
      const cleanToken = token.trim();
      if (!cleanToken) {
        setState({ status: "not_found" });
        return;
      }
      const found = getPublicCaseStudy(cleanToken);
      if (!found) {
        setState({ status: "not_found" });
        return;
      }
      setState({ status: "ready", study: found });
    } catch (err) {
      setState({
        status: "error",
        message: err instanceof Error ? err.message : "Could not load case study.",
      });
    }
  };

  useEffect(() => {
    loadStudy();
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === null || ev.key.includes(token)) {
        const next = getPublicCaseStudy(token.trim());
        if (next) setState({ status: "ready", study: next });
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleApprove = (e: React.FormEvent) => {
    e.preventDefault();
    if (state.status !== "ready") return;
    setSubmitting(true);
    try {
      const updated = approvePublicCaseStudy(token.trim(), approvedBy.trim() || "Client");
      if (!updated) {
        setState({
          status: "error",
          message: "This case study link could not be found in browser storage.",
        });
        return;
      }
      setState({ status: "ready", study: updated });
      toast.success("Case study approved for portfolio");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save approval.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-secondary/50 px-4 py-6">
      <main className="mx-auto max-w-2xl">
        {state.status === "loading" ? (
          <div
            className="space-y-3 rounded-lg border bg-card p-6"
            aria-busy="true"
            aria-label="Loading case study"
          >
            <Skeleton className="h-5 w-36" />
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
        ) : state.status === "error" ? (
          <ErrorState message={state.message} onRetry={loadStudy} />
        ) : state.status === "not_found" ? (
          <div className="rounded-lg border bg-card">
            <EmptyState
              title="Case study not found"
              body="This approval link is invalid, expired, or has not been shared from this browser yet. Ask the sender for a fresh link."
            />
          </div>
        ) : (
          <CaseStudySheet
            study={state.study}
            approvedBy={approvedBy}
            onApprovedByChange={setApprovedBy}
            submitting={submitting}
            onApprove={handleApprove}
          />
        )}
        <p className="mt-4 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          Shared with <Logo className="text-xs" />
        </p>
      </main>
    </div>
  );
}

function CaseStudySheet({
  study,
  approvedBy,
  onApprovedByChange,
  submitting,
  onApprove,
}: {
  study: SanitizedCaseStudy;
  approvedBy: string;
  onApprovedByChange: (val: string) => void;
  submitting: boolean;
  onApprove: (e: React.FormEvent) => void;
}) {
  const isApproved = study.approved_at !== null || study.status === "approved" || study.status === "published";
  const statusLabel =
    study.status === "published"
      ? "Published"
      : isApproved
        ? "Approved"
        : "Awaiting approval";

  return (
    <article className="rounded-lg border bg-card text-foreground">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b p-5">
        <div className="min-w-0 space-y-1">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">
            Portfolio case study · Client review
          </p>
          <h1 className="text-xl font-semibold tracking-tight">{study.title}</h1>
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">{study.client_name}</span>
            {study.summary ? ` · ${study.summary}` : ""}
          </p>
        </div>
        <span
          className={
            isApproved
              ? "inline-flex shrink-0 items-center gap-1 rounded border border-primary/40 bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary"
              : "inline-flex shrink-0 rounded border border-dashed px-2 py-0.5 text-xs font-medium text-muted-foreground"
          }
        >
          {statusLabel}
        </span>
      </header>

      <div className="divide-y">
        <section className="space-y-1 p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Challenge
          </h2>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{study.challenge}</p>
        </section>

        <section className="space-y-1 p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Approach
          </h2>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{study.approach}</p>
        </section>

        <section className="space-y-1.5 p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Deliverables
          </h2>
          {study.deliverables.length > 0 ? (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {study.deliverables.map((item, idx) => (
                <li key={`${item}-${idx}`}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Project deliverables</p>
          )}
        </section>

        <section className="space-y-1 p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Outcome
          </h2>
          <p className="whitespace-pre-wrap text-sm leading-relaxed">{study.outcome}</p>
        </section>
      </div>

      <footer className="border-t p-5">
        {isApproved ? (
          <div className="flex flex-wrap items-center gap-2 text-sm text-primary">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
            <span>
              Approved for portfolio
              {study.approved_by ? ` by ${study.approved_by}` : ""}
              {study.approved_at ? ` on ${dayYear(study.approved_at.slice(0, 10))}` : ""}.
            </span>
          </div>
        ) : (
          <form onSubmit={onApprove} className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Private rates, budgets, margins, and internal notes have been stripped. Approving
              lets the freelancer publish this case study in their portfolio.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1">
                <Label htmlFor="cs-approver-name">Your name (optional)</Label>
                <Input
                  id="cs-approver-name"
                  placeholder={study.client_name || "Client name"}
                  value={approvedBy}
                  onChange={(e) => onApprovedByChange(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={submitting} className="sm:shrink-0">
                Approve for portfolio
              </Button>
            </div>
          </form>
        )}
      </footer>
    </article>
  );
}
