import { createFileRoute, Link } from "@tanstack/react-router";
import { BatteryLow, BookOpen, FileSearch, Palmtree, Percent, Target, TrendingUp } from "lucide-react";
import { EmptyState, Page, Panel, Soon } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { useToolsFlag } from "@/lib/flags";

export const Route = createFileRoute("/app/tools")({
  head: () => ({ meta: [{ title: "Tools · ClientRank" }] }),
  component: Tools,
});

const TOOLS = [
  { icon: FileSearch, name: "Contract check", text: "Upload a contract and get risky clauses flagged: unlimited revisions, late payment terms, IP." },
  { icon: Percent, name: "Fee leaks", text: "See what payment processors and bank transfers cost you, per client." },
  { icon: Target, name: "Income goal", text: "Set a yearly target and see the rate and booked weeks you need to reach it." },
  { icon: TrendingUp, name: "Price rise", text: "Plan a rate increase and draft the notice for each client." },
  { icon: Palmtree, name: "Vacation mode", text: "Block time off, shift deadlines and tell clients in one go." },
  { icon: BatteryLow, name: "Burnout check", text: "Spot weeks over capacity and clients that cost more energy than they pay for." },
  { icon: BookOpen, name: "Case studies", text: "Turn a finished project into a short case study." },
];

function Tools() {
  const enabled = useToolsFlag();
  return (
    <Page title="Tools" description="Extras that are planned but not built yet.">
      <Panel>
        {enabled ? (
          <ul className="divide-y">
            {TOOLS.map((t) => (
              <li key={t.name} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-3 py-3">
                <t.icon className="mt-0.5 size-4 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="font-medium">{t.name}</p>
                  <p className="text-muted-foreground">{t.text}</p>
                </div>
                <Soon />
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState
            title="Tools are switched off"
            body="This section is behind a feature flag. Turn on experimental tools in Settings to preview it."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/app/settings">Open settings</Link>
              </Button>
            }
          />
        )}
      </Panel>
    </Page>
  );
}
