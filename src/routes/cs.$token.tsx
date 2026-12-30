import { createFileRoute } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { Logo } from "@/components/logo";

export const Route = createFileRoute("/cs/$token")({
  head: () => ({
    meta: [
      { title: "Case Study Approval Unavailable · ClientRank" },
      { name: "description", content: "External case study approval links are not enabled yet." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PublicCaseStudyUnavailablePage,
});

function PublicCaseStudyUnavailablePage() {
  return (
    <div className="min-h-[100dvh] bg-secondary/50 px-4 py-10">
      <main className="mx-auto max-w-lg">
        <article className="rounded-lg border bg-card p-6 text-foreground">
          <div className="flex items-start gap-3">
            <Lock className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="space-y-2">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                Portfolio case study
              </p>
              <h1 className="text-lg font-semibold tracking-tight">
                Case study approval links are unavailable
              </h1>
              <p className="text-sm text-muted-foreground">
                Coming soon — external case study sharing and client approval require server-backed,
                expiring, revocable links before this page can be used.
              </p>
              <p className="text-xs text-muted-foreground">
                No private rates, budgets, margins, notes, or draft contents are exposed here.
              </p>
            </div>
          </div>
        </article>
        <p className="mt-4 flex items-center justify-center gap-2 text-xs text-muted-foreground">
          Shared with <Logo className="text-xs" />
        </p>
      </main>
    </div>
  );
}
