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
      <p className="text-xs text-muted-foreground">
        Summary of data handling and workspace privacy. Have legal counsel review before commercial launch.
      </p>
      <div className="space-y-4 text-sm">
        <section className="space-y-1">
          <h2 className="font-medium text-foreground">1. Workspace isolation</h2>
          <p className="text-muted-foreground">
            All workspace data is isolated using Postgres row-level security keyed to workspace membership. Only authenticated members of a workspace can read or write its rows.
          </p>
        </section>
        <section className="space-y-1">
          <h2 className="font-medium text-foreground">2. Client privacy &amp; public links</h2>
          <p className="text-muted-foreground">
            Clients never see internal scores, headache logs, hourly margins, or notes. Public invoice links expose only that single sent or paid invoice. External case study approval links are currently disabled until server-backed, expiring, revocable links are enabled.
          </p>
        </section>
        <section className="space-y-1">
          <h2 className="font-medium text-foreground">3. Export, deletion &amp; analytics</h2>
          <p className="text-muted-foreground">
            No third-party tracking analytics are enabled without explicit consent. You may export all workspace data or delete your account permanently from Settings at any time.
          </p>
        </section>
      </div>
    </div>
  ),
});
