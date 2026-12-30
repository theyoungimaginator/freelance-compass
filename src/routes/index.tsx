import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight, Check, Moon, Plus, Sun, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { TierBadge } from "@/components/bits";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WeightSliders } from "@/components/weight-sliders";
import { useTheme } from "@/hooks/use-theme";
import { money } from "@/lib/format";
import { computeInsights, rankClients } from "@/lib/metrics";
import {
  addDemoClient,
  loadDemoClients,
  MAX_DEMO_CLIENTS,
  removeDemoClient,
  scoreDemoClients,
  type DemoClientEntry,
} from "@/lib/onboarding";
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
    a: "Every client gets a weighted score from 0 to 100 across 7 factors: Profit, Payment speed, Headache, Completion speed, Scope discipline, Loyalty, and Referrals. Factors without data are left out of both sums, and scores under 50% confidence are labelled 'Needs data'.",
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
  const [demoMode, setDemoMode] = useState<"sample" | "yours">("sample");
  const [myClients, setMyClients] = useState<DemoClientEntry[]>([]);
  const [clientName, setClientName] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [daysLate, setDaysLate] = useState("");
  const [headache, setHeadache] = useState("1");
  const [demoError, setDemoError] = useState<string | null>(null);

  useEffect(() => {
    setMyClients(loadDemoClients());
  }, []);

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
  const scoredMine = useMemo(() => scoreDemoClients(myClients, weights, target), [myClients, weights, target]);

  const handleAddDemoClient = (e: React.FormEvent) => {
    e.preventDefault();
    const res = addDemoClient({
      name: clientName,
      hourlyRate: hourlyRate.trim() === "" ? null : Number(hourlyRate),
      avgDaysLate: daysLate.trim() === "" ? null : Number(daysLate),
      headacheLevel: headache.trim() === "" ? null : Number(headache),
    });
    if (!res.ok) {
      setDemoError(res.error);
      return;
    }
    setMyClients(res.clients);
    setClientName("");
    setHourlyRate("");
    setDaysLate("");
    setHeadache("1");
    setDemoError(null);
  };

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
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Live score demo</h2>
                <p className="text-sm text-muted-foreground">
                  {demoMode === "sample"
                    ? "Sample studio data. Drag any slider and watch the client ranking recalculate instantly."
                    : `Add up to ${MAX_DEMO_CLIENTS} of your own clients. Saved in your browser and carried over when you sign up.`}
                </p>
              </div>
              <div className="inline-flex rounded-md border bg-card p-0.5">
                <Button
                  type="button"
                  size="xs"
                  variant={demoMode === "sample" ? "default" : "ghost"}
                  onClick={() => setDemoMode("sample")}
                >
                  Sample studio
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant={demoMode === "yours" ? "default" : "ghost"}
                  onClick={() => setDemoMode("yours")}
                >
                  Your {MAX_DEMO_CLIENTS} clients{myClients.length > 0 ? ` (${myClients.length})` : ""}
                </Button>
              </div>
            </div>

            <div className="rounded-lg border bg-card p-4">
              <WeightSliders weights={weights} onChange={setWeights} />
            </div>

            {demoMode === "yours" ? (
              <div className="space-y-4">
                <form onSubmit={handleAddDemoClient} className="grid gap-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))_auto] lg:items-end">
                  <div className="space-y-1">
                    <Label htmlFor="demo-name" className="text-xs">Client name</Label>
                    <Input
                      id="demo-name"
                      placeholder="e.g. Acme Studio"
                      value={clientName}
                      onChange={(e) => setClientName(e.target.value)}
                      maxLength={160}
                      disabled={myClients.length >= MAX_DEMO_CLIENTS}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="demo-rate" className="text-xs">Est. $/hr</Label>
                    <Input
                      id="demo-rate"
                      type="number"
                      min={0}
                      placeholder={String(target)}
                      value={hourlyRate}
                      onChange={(e) => setHourlyRate(e.target.value)}
                      disabled={myClients.length >= MAX_DEMO_CLIENTS}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="demo-late" className="text-xs">Avg days late</Label>
                    <Input
                      id="demo-late"
                      type="number"
                      min={0}
                      placeholder="0"
                      value={daysLate}
                      onChange={(e) => setDaysLate(e.target.value)}
                      disabled={myClients.length >= MAX_DEMO_CLIENTS}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="demo-headache" className="text-xs">Headache (0–4)</Label>
                    <Input
                      id="demo-headache"
                      type="number"
                      min={0}
                      max={4}
                      step={1}
                      value={headache}
                      onChange={(e) => setHeadache(e.target.value)}
                      disabled={myClients.length >= MAX_DEMO_CLIENTS}
                    />
                  </div>
                  <Button type="submit" size="sm" disabled={myClients.length >= MAX_DEMO_CLIENTS || !clientName.trim()}>
                    <Plus /> Add
                  </Button>
                  {demoError ? (
                    <p role="alert" className="text-xs text-destructive sm:col-span-2 lg:col-span-5">
                      {demoError}
                    </p>
                  ) : null}
                </form>

                {scoredMine.length === 0 ? (
                  <div className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
                    Add your first client above to see how they rank—no account required.
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-lg border bg-card">
                    <table className="w-full text-left">
                      <thead className="border-b text-xs text-muted-foreground">
                        <tr>
                          <th scope="col" className="w-9 px-3 py-2 font-medium">#</th>
                          <th scope="col" className="px-3 py-2 font-medium">Client</th>
                          <th scope="col" className="px-3 py-2 text-right font-medium">Score</th>
                          <th scope="col" className="px-3 py-2 font-medium">Tier</th>
                          <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">Suggested tax</th>
                          <th scope="col" className="w-10 px-3 py-2 font-medium"><span className="sr-only">Remove</span></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {scoredMine.map((v, idx) => (
                          <tr key={v.entry.id}>
                            <td className="num px-3 py-2 text-muted-foreground">{idx + 1}</td>
                            <td className="px-3 py-2">
                              <span className="font-medium">{v.entry.name}</span>
                              <span className="block whitespace-nowrap text-xs text-muted-foreground sm:ml-2 sm:inline">
                                {[
                                  v.entry.hourlyRate !== null ? `$${v.entry.hourlyRate}/h` : null,
                                  v.entry.avgDaysLate !== null ? `${v.entry.avgDaysLate}d late` : null,
                                  v.entry.headacheLevel !== null ? `headache ${v.entry.headacheLevel}/4` : null,
                                ]
                                  .filter(Boolean)
                                  .join(" · ") || "Name only"}
                              </span>
                            </td>
                            <td className="num px-3 py-2 text-right text-base font-medium">
                              {v.score === null ? "—" : Math.round(v.score)}
                            </td>
                            <td className="px-3 py-2">
                              <TierBadge tier={v.tier} />
                            </td>
                            <td className="num hidden px-3 py-2 text-right text-xs text-muted-foreground sm:table-cell">
                              {v.multiplier !== null && v.multiplier > 1 ? `${v.multiplier.toFixed(2)}×` : "1.00×"}
                            </td>
                            <td className="px-3 py-2 text-right">
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Remove ${v.entry.name}`}
                                onClick={() => setMyClients(removeDemoClient(v.entry.id))}
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2.5 text-xs text-muted-foreground">
                      <span>Saved locally in this browser. Sign up to carry them into your workspace.</span>
                      <Button asChild size="xs">
                        <Link to="/auth">
                          Save &amp; continue <ArrowRight />
                        </Link>
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full text-left">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-9 px-3 py-2 font-medium">#</th>
                    <th scope="col" className="px-3 py-2 font-medium">Client</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Score</th>
                    <th scope="col" className="px-3 py-2 font-medium">Tier</th>
                    <th scope="col" className="hidden px-3 py-2 text-right font-medium md:table-cell">Real rate</th>
                    <th scope="col" className="hidden px-3 py-2 text-right font-medium sm:table-cell">Owed</th>
                    <th scope="col" className="hidden px-3 py-2 text-right font-medium md:table-cell">Suggested tax</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {ranked.map((v) => (
                    <tr key={v.client.id} className="hover:bg-accent/40">
                      <td className="num px-3 py-2 text-muted-foreground">{v.rank}</td>
                      <td className="px-3 py-2">
                        <span className="font-medium">{v.client.name}</span>
                        {v.used < 7 && v.score !== null ? (
                          <span className="block whitespace-nowrap text-xs text-muted-foreground sm:ml-2 sm:inline">{v.used} of 7 factors</span>
                        ) : null}
                      </td>
                      <td className="num px-3 py-2 text-right text-base font-medium">
                        {v.score === null ? "—" : Math.round(v.score)}
                      </td>
                      <td className="px-3 py-2">
                        <TierBadge tier={v.tier} />
                      </td>
                      <td className={v.realRate !== null && v.realRate < target ? "num hidden px-3 py-2 text-right text-destructive md:table-cell" : "num hidden px-3 py-2 text-right md:table-cell"}>
                        {v.realRate === null ? <span className="text-muted-foreground">—</span> : `${money(v.realRate)}/h`}
                      </td>
                      <td className={v.overdue > 0 ? "num hidden px-3 py-2 text-right text-destructive sm:table-cell" : "num hidden px-3 py-2 text-right sm:table-cell"}>
                        {v.owed > 0 ? money(v.owed) : <span className="text-muted-foreground">—</span>}
                      </td>
                      <td className="num hidden px-3 py-2 text-right text-xs text-muted-foreground md:table-cell">
                        {v.multiplier !== null && v.multiplier > 1 ? `${v.multiplier.toFixed(2)}×` : "1.00×"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            )}
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="scroll-mt-14 border-b">
          <div className="mx-auto max-w-6xl space-y-6 px-4 py-12 sm:px-6 sm:py-16">
            <div className="space-y-1">
              <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">Simple pricing (USD)</h2>
              <p className="text-sm text-muted-foreground">Billing coming soon — start free today to rank your clients.</p>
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
                  {plan.price === 0 ? (
                    <Button asChild variant="outline" className="mt-5 w-full">
                      <Link to="/auth">Start free</Link>
                    </Button>
                  ) : (
                    <Button type="button" variant="outline" disabled className="mt-5 w-full">
                      Billing coming soon
                    </Button>
                  )}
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
