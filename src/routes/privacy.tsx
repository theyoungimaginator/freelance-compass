import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/privacy")({
  head: () => ({ meta: [{ title: "Privacy · ClientRank" }] }),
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
      <h1 className="text-2xl font-semibold tracking-tight">Privacy Policy</h1>
      <p className="text-sm text-muted-foreground">
        Placeholder privacy policy for early development. Replace with lawyer-reviewed copy before public launch.
      </p>
      <div className="space-y-2 text-sm">
        <p>Workspace data is isolated using Postgres row-level security keyed to workspace membership.</p>
        <p>Clients never see internal scores, headache logs, or notes. Public invoice links expose only that single sent or paid invoice.</p>
        <p>No tracking analytics are enabled without consent.</p>
      </div>
    </div>
  ),
});
