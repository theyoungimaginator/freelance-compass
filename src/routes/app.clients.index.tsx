import { createFileRoute, Link } from "@tanstack/react-router";
import { addDays } from "date-fns";
import { Plus } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { NothingYet, Page, Panel, TierBadge, Trend, WorkspaceGate } from "@/components/bits";
import { CsvImportDialog, UndoLastImportButton } from "@/components/csv-import-dialog";
import { OnboardingWizard } from "@/components/onboarding-wizard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WeightSliders } from "@/components/weight-sliders";
import { useInsights } from "@/hooks/use-insights";
import {
  averageDaysLateForInvoices,
  DEFAULT_DEPOSIT_SETTINGS,
  depositAdvice,
  loadDepositSettings,
  type DepositSettings,
} from "@/lib/advisors";
import { isoDate, money } from "@/lib/format";
import { useLocalExt } from "@/lib/local-ext";
import { weightsFrom } from "@/lib/metrics";
import { buildCarryOverPayloads, clearDemoClients, loadDemoClients, type DemoClientEntry } from "@/lib/onboarding";
import type { Weights } from "@/lib/score";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/clients/")({
  head: () => ({ meta: [{ title: "Clients · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <Clients data={data} />}</WorkspaceGate>,
});

function Clients({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const ext = useLocalExt(data.workspace.id);
  const storeWeights = useMemo(() => weightsFrom(data.score_settings[0], ext), [data.score_settings, ext]);
  const [draftWeights, setDraftWeights] = useState<Weights | null>(null);
  const weights = draftWeights ?? storeWeights;
  const [importRefresh, setImportRefresh] = useState(0);
  const [demoClients, setDemoClients] = useState<DemoClientEntry[]>([]);
  const [depositSettings, setDepositSettings] = useState<DepositSettings>(DEFAULT_DEPOSIT_SETTINGS);
  const { ranked } = useInsights(data, weights);
  const target = data.workspace.target_hourly_rate;
  const currency = (data.workspace.currency || "USD").toUpperCase();

  useEffect(() => {
    setDemoClients(loadDemoClients());
    setDepositSettings(loadDepositSettings());
  }, []);

  const save = (w: Weights) => {
    setDraftWeights(null);
    db.saveSettings("score_settings", {
      w_profit: w.profit,
      w_payment: w.payment,
      w_scope: w.scope,
      w_calm: w.headache,
      w_volume: 0,
      w_loyalty: w.loyalty,
      w_headache: w.headache,
      w_speed: w.speed,
      w_referrals: w.referrals,
    });
  };

  const carryOver = () => {
    const plan = buildCarryOverPayloads(demoClients, data.clients);
    const now = new Date();
    const todayIso = isoDate(now);
    const nowIso = now.toISOString();
    const endedIso = new Date(now.getTime() + 600 * 60000).toISOString();
    const usedNumbers = new Set(data.invoices.map((i) => i.number.toUpperCase()));
    let invSeq = 1001;
    for (const item of plan.toInsert) {
      const created = db.insert("clients", item.client);
      if (item.initialHeadache) {
        db.insert("interactions", { ...item.initialHeadache, client_id: created.id });
      }
      if (item.starterHourlyRate && item.starterHourlyRate > 0) {
        const rate = Math.round(item.starterHourlyRate * 100) / 100;
        const daysLate = Math.max(0, Math.round(item.starterDaysLate ?? 0));
        const dueDate = isoDate(addDays(now, -daysLate));
        const issueDate = isoDate(addDays(now, -daysLate - 14));
        const proj = db.insert("projects", {
          client_id: created.id,
          name: `${created.name.slice(0, 120)} starter project`,
          status: "active",
          billing_type: "hourly",
          budget: null,
          hourly_rate: rate,
          included_revisions: 2,
          used_revisions: 0,
          start_date: issueDate,
          deadline: null,
        });
        db.insert("time_entries", {
          project_id: proj.id,
          task_id: null,
          user_id: null,
          started_at: nowIso,
          ended_at: endedIso,
          minutes: 600,
          note: "Quick-start baseline",
          billable: true,
        });
        let invNumber = `INV-${invSeq++}`;
        while (usedNumbers.has(invNumber.toUpperCase())) {
          invNumber = `INV-${invSeq++}`;
        }
        usedNumbers.add(invNumber.toUpperCase());
        const inv = db.insert("invoices", {
          client_id: created.id,
          project_id: proj.id,
          number: invNumber,
          status: "paid",
          issue_date: issueDate,
          due_date: dueDate,
          paid_at: todayIso,
          notes: "Carried over from quick-start score preview",
          tax_rate: 0,
          public_token: crypto.randomUUID(),
        });
        db.insert("invoice_items", {
          invoice_id: inv.id,
          description: "Quick-start baseline",
          quantity: 10,
          unit_price: rate,
          position: 0,
        });
        const starterAmount = Math.round(rate * 10 * 100) / 100;
        if (starterAmount > 0) {
          db.insert("payments", {
            invoice_id: inv.id,
            amount: starterAmount,
            paid_at: todayIso,
            method: "Quick-start carry-over",
          });
        }
      }
    }
    clearDemoClients();
    setDemoClients([]);
    toast.success(`Carried over ${plan.toInsert.length} ${plan.toInsert.length === 1 ? "client" : "clients"}`, {
      description:
        plan.skippedDuplicates.length > 0
          ? `Skipped ${plan.skippedDuplicates.length} duplicate${plan.skippedDuplicates.length === 1 ? "" : "s"}.`
          : "Your quick-start preview list has been added.",
    });
  };

  return (
    <Page
      title="Clients"
      description="Ranked by what matters to you. Move a slider and the table re-ranks."
      actions={<AddClient />}
    >
      <div className="space-y-4">
        {/* Toolbar: CSV import, undo, priority wizard */}
        <div className="flex flex-wrap items-center gap-2">
          <CsvImportDialog data={data} onImported={() => setImportRefresh((k) => k + 1)} />
          <OnboardingWizard onApply={(w) => save(w)} />
          <UndoLastImportButton refreshKey={importRefresh} onUndone={() => setImportRefresh((k) => k + 1)} />
        </div>

        {/* Carry-over banner from landing page 3-client localStorage demo */}
        {demoClients.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2.5 text-sm">
            <div className="min-w-0">
              <p className="font-medium">
                Carry over {demoClients.length} {demoClients.length === 1 ? "client" : "clients"} from your quick-start preview
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {demoClients.map((c) => c.name).join(", ")}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" onClick={carryOver}>
                Carry over
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  clearDemoClients();
                  setDemoClients([]);
                }}
              >
                Dismiss
              </Button>
            </div>
          </div>
        ) : null}

        {data.clients.length === 0 ? (
          <NothingYet data={data} what="clients" />
        ) : (
          <>
            <Panel title="What matters to you">
              <div className="p-3">
                <WeightSliders weights={weights} onChange={setDraftWeights} onCommit={save} />
              </div>
            </Panel>
            <Panel>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-left">
                  <thead className="border-b text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="w-10 px-3 py-2 font-medium">#</th>
                      <th scope="col" className="px-3 py-2 font-medium">Client</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Score</th>
                      <th scope="col" className="px-3 py-2 font-medium">Tier</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium" title={`Billed ÷ hours tracked. Target ${money(target, currency)}/h`}>
                        Real rate
                      </th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Owed</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium" title="Suggestion only — Headache Tax multiplier & upfront deposit">
                        Advisor hint
                      </th>
                      <th scope="col" className="px-3 py-2 font-medium">Trend</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {ranked.map((v) => {
                      const cInvoices = data.invoices.filter((i) => i.client_id === v.client.id);
                      const avgLate = averageDaysLateForInvoices(cInvoices);
                      const deposit = depositAdvice({
                        tierKey: v.tier.key,
                        tierLabel: v.tier.label,
                        avgDaysLate: avgLate,
                        settings: depositSettings,
                      });
                      return (
                        <tr key={v.client.id} className="hover:bg-accent/40">
                          <td className="num px-3 py-2 text-muted-foreground">{v.rank}</td>
                          <td className="px-3 py-2">
                            <Link to="/app/clients/$clientId" params={{ clientId: v.client.id }} className="font-medium hover:underline">
                              {v.client.name}
                            </Link>
                            {v.used < 7 && v.score !== null ? (
                              <span className="ml-2 text-xs text-muted-foreground">{v.used} of 7 factors</span>
                            ) : null}
                          </td>
                          <td className="num px-3 py-2 text-right text-base font-medium">{v.score === null ? "—" : Math.round(v.score)}</td>
                          <td className="px-3 py-2">
                            <TierBadge tier={v.tier} />
                          </td>
                          <td className={cn("num px-3 py-2 text-right", v.realRate !== null && v.realRate < target && "text-destructive")}>
                            {v.realRate === null ? <span className="text-muted-foreground">—</span> : `${money(v.realRate, currency)}/h`}
                          </td>
                          <td className={cn("num px-3 py-2 text-right", v.overdue > 0 && "text-destructive")}>
                            {v.owed > 0 ? money(v.owed, currency) : <span className="text-muted-foreground">—</span>}
                            {v.overdue > 0 ? <span className="ml-1 font-sans text-xs">overdue</span> : null}
                          </td>
                          <td className="num px-3 py-2 text-right text-xs text-muted-foreground" title={`Suggested deposit: ${deposit.reason}`}>
                            <span>{deposit.percentage}% dep</span>
                            {v.multiplier !== null && v.multiplier > 1 ? (
                              <span className="ml-1.5 text-warn">{v.multiplier.toFixed(2)}×</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2">
                            <Trend value={v.trend} history={v.history} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Panel>
            <p className="text-xs text-muted-foreground">
              Real rate is everything billed divided by every hour tracked, against your target of {money(target, currency)}/h. Advisor hints are suggestions only (upfront deposit % and Headache Tax multiplier). Trend compares with four weeks ago.
            </p>
          </>
        )}
      </div>
    </Page>
  );
}

function AddClient() {
  const db = useDb();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const trimmed = name.trim();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Add client
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add client</DialogTitle>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!trimmed) return;
            db.insert("clients", {
              name: trimmed.slice(0, 160),
              contact_name: contact.trim() || null,
              email: email.trim() || null,
              status: "active",
              notes: null,
              first_worked_on: isoDate(new Date()),
            });
            setName("");
            setContact("");
            setEmail("");
            setOpen(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="client-name">Client name</Label>
            <Input id="client-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={160} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="client-contact">Contact person</Label>
            <Input id="client-contact" value={contact} onChange={(e) => setContact(e.target.value)} maxLength={160} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="client-email">Email</Label>
            <Input id="client-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={255} />
          </div>
          <DialogFooter>
            <Button type="submit" disabled={!trimmed}>
              Add client
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
