import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Check, Moon, Sun } from "lucide-react";
import { useMemo, useState } from "react";
import { TierBadge } from "@/components/bits";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { WeightSliders } from "@/components/weight-sliders";
import { useTheme } from "@/hooks/use-theme";
import { money } from "@/lib/format";
import { computeInsights, rankClients } from "@/lib/metrics";
import { PLANS } from "@/lib/plans";
import { buildSample } from "@/lib/sample";
import { DEFAULT_WEIGHTS, type Weights } from "@/lib/score";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "ClientRank — Know who is worth it, get paid, and never run dry" },
      { name: "description", content: "Client ranking, invoicing, and cash forecasting for freelancers and small agencies." },
    ],
  }),
  component: LandingPage,
});

const FAQ = [
  {
    q: "How is the Client Score calculated?",
    a: "Every client gets a weighted score from 0 to 100 across 7 factors: Profit, Payment speed, Headache, Completion speed, Scope discipline, Loyalty, and Referrals. Factors without data are left out of both sums, and scores under 50% confidence are labelled 'Not enough data'.",
  },
  {
    q: "Can clients see their score or my headache logs?",
    a: "No. Scores, headache logs, internal notes, and hourly margins are strictly private to your workspace. When you share an invoice link, the client sees only that invoice.",
  },
  {
    q: "Is my data isolated from other accounts?",
    a: "Yes. Every table uses row-level security scoped to workspace_id, so you can read and write only rows belonging to workspaces you are a member of.",
  },
  {
    q: "Do I need to enter a credit card to try it?",
    a: "No. The Free plan supports up to 3 clients with full score sliders and presets. You can export your data or delete your account at any time.",
  },
] as const;

function LandingPage() {
  const [theme, setTheme] = useTheme();
  const [weights, setWeights] = useState<Weights>(DEFAULT_WEIGHTS);

  const sample = useMemo(() => {
    const now = new Date();
    const data = buildSample(now);
    const insights = computeInsights(data, now);
    return { now, data, insights };
  }, []);

  const ranked = useMemo(
    () => rankClients(sample.insights.clients, weights, sample.data, sample.now),
    [sample, weights],
  );

  const target = sample.data.workspace.target_hourly_rate;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="shrink-0">
            <Logo />
          </Link>
          <nav aria-label="Primary" className="hidden items-center gap-6 text-sm text-muted-foreground sm:flex">
            <a href="#demo" className="hover:text-foreground">Live demo</a>
            <a href="#pricing" className="hover:text-foreground">Pricing</a>
            <a href="#faq" className="hover:text-foreground">FAQ</a>
          </nav>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            >
              {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link to="/auth">Sign in</Link>
            </Button>
            <Button asChild size="sm">
              <Link to="/auth">Get started</Link>
            </Button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="border-b">
          <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
            <div className="max-w-2xl space-y-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">For freelancers &amp; small agencies</p>
              <h1 className="text-3xl font-semibold tracking-tight sm:text-5xl">
                Know who is worth it, get paid, and never run dry.
              </h1>
              <p className="text-base text-muted-foreground sm:text-lg">
                ClientRank ranks every client by profit, payment speed, headaches, and scope discipline.
                Move the sliders to match what matters to you—and see who to keep, improve, or re-price.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <Button asChild size="lg">
                  <Link to="/auth">
                    Start free <ArrowRight />
                  </Link>
                </Button>
                <Button asChild variant="outline" size="lg">
                  <a href="#demo">Try the live sliders</a>
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Live Demo */}
        <section id="demo" className="scroll-mt-14 border-b bg-secondary/30">
          <div className="mx-auto max-w-6xl space-y-4 px-4 py-12 sm:px-6 sm:py-16">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Live score demo</h2>
              <p className="text-sm text-muted-foreground">
                Sample studio data. Drag any slider and watch the client ranking recalculate instantly.
              </p>
            </div>

            <div className="rounded-lg border bg-card p-4">
              <WeightSliders weights={weights} onChange={setWeights} />
            </div>

            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-[40rem] text-left">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-10 px-3 py-2 font-medium">#</th>
                    <th scope="col" className="px-3 py-2 font-medium">Client</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Score</th>
                    <th scope="col" className="px-3 py-2 font-medium">Tier</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Real rate</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Owed</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Suggested tax</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {ranked.map((v) => (
                    <tr key={v.client.id} className="hover:bg-accent/40">
                      <td className="num px-3 py-2 text-muted-foreground">{v.rank}</td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{v.client.name}</span>
                        {v.used < 7 && v.score !== null ? (
                          <span className="ml-2 text-xs text-muted-foreground">{v.used} of 7 factors</span>
                        ) : null}
                      </td>
                      <td className="num px-3 py-2 text-right text-base font-medium">
                        {v.score === null ? "—" : Math.round(v.score)}
                      </td>
                      <td className="px-3 py-2">
                        <TierBadge tier={v.tier} />
                      </td>
                      <td className={v.realRate !== null && v.realRate < target ? "num px-3 py-2 text-right text-destructive" : "num px-3 py-2 text-right"}>
                        {v.realRate === null ? <span className="text-muted-foreground">—</span> : `${money(v.realRate)}/h`}
                      </td>
                      <td className={v.overdue > 0 ? "num px-3 py-2 text-right text-destructive" : "num px-3 py-2 text-right"}>
                        {v.owed > 0 ? money(v.owed) : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="num px-3 py-2 text-right text-xs text-muted-foreground">
                        {v.multiplier !== null && v.multiplier > 1 ? `${v.multiplier.toFixed(2)}×` : "1.00×"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-14 border-b">
          <div className="mx-auto max-w-6xl space-y-6 px-4 py-12 sm:px-6 sm:py-16">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Simple pricing (USD)</h2>
              <p className="text-sm text-muted-foreground">Billing is not active yet—create a free account to start ranking clients.</p>
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {PLANS.map((plan) => (
                <div key={plan.key} className="flex flex-col rounded-lg border bg-card p-5">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold">{plan.name}</h3>
                    <span className="num text-2xl font-semibold">
                      ${plan.price}
                      <span className="text-xs font-normal text-muted-foreground">/mo</span>
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-muted-foreground">{plan.blurb}</p>
                  <ul className="mt-4 flex-1 space-y-2 text-sm">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                  <Button asChild variant={plan.key === "solo" ? "default" : "outline"} className="mt-5 w-full">
                    <Link to="/auth">{plan.price === 0 ? "Start free" : `Start with ${plan.name}`}</Link>
                  </Button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section id="faq" className="scroll-mt-14">
          <div className="mx-auto max-w-3xl space-y-4 px-4 py-12 sm:px-6 sm:py-16">
            <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">FAQ</h2>
            <div className="divide-y rounded-lg border bg-card">
              {FAQ.map((item) => (
                <details key={item.q} className="group px-4 py-3">
                  <summary className="cursor-pointer list-none font-medium marker:hidden">
                    {item.q}
                  </summary>
                  <p className="mt-2 text-sm text-muted-foreground">{item.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t py-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 text-xs text-muted-foreground sm:px-6">
          <Logo className="text-xs" />
          <div className="flex items-center gap-4">
            <Link to="/terms" className="hover:text-foreground">Terms</Link>
            <Link to="/privacy" className="hover:text-foreground">Privacy</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
