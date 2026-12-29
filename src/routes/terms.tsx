import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/terms")({
  head: () => ({ meta: [{ title: "Terms · ClientRank" }] }),
  component: () => (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-10 sm:px-6">
      <div className="flex items-center justify-between">
        <Logo />
        <Button asChild variant="ghost" size="sm">
          <Link to="/">
            <ArrowLeft /> Home
          </Link>
        </Button>
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">Terms of Service</h1>
      <p className="text-xs text-muted-foreground">
        Summary of service terms. Have legal counsel review before commercial launch.
      </p>
      <div className="space-y-4 text-sm">
        <section className="space-y-1">
          <h2 className="font-medium text-foreground">1. Service scope</h2>
          <p className="text-muted-foreground">
            ClientRank provides client scoring, project and time tracking, cashflow forecasting, and invoicing tools for solo freelancers and small agencies.
          </p>
        </section>
        <section className="space-y-1">
          <h2 className="font-medium text-foreground">2. Estimates &amp; disclaimers</h2>
          <p className="text-muted-foreground">
            Scores, deposit suggestions, salary calculations, and contract red-flag highlights are planning aids only and do not constitute legal, tax, or financial advice. ClientRank never holds client funds or moves money on your behalf.
          </p>
        </section>
        <section className="space-y-1">
          <h2 className="font-medium text-foreground">3. Your data</h2>
          <p className="text-muted-foreground">
            You retain full ownership of your workspace data. You may export your records (JSON and CSV) or permanently delete your account and owned workspaces at any time from Settings.
          </p>
        </section>
      </div>
    </div>
  ),
});
