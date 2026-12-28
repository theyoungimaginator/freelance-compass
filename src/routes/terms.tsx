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
      <p className="text-sm text-muted-foreground">
        Placeholder terms for early development. Replace with lawyer-reviewed terms before public launch.
      </p>
      <div className="space-y-2 text-sm">
        <p>ClientRank provides scoring, project tracking, and invoicing tools for freelancers and small agencies.</p>
        <p>Calculations and estimates are informational only and do not constitute legal, tax, or financial advice.</p>
        <p>You retain full ownership of your workspace data and may export or delete your account at any time.</p>
      </div>
    </div>
  ),
});
