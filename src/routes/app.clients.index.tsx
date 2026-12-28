import { createFileRoute, Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";
import { NothingYet, Page, Panel, TierBadge, Trend, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WeightSliders } from "@/components/weight-sliders";
import { useInsights } from "@/hooks/use-insights";
import { isoDate, money } from "@/lib/format";
import { weightsFrom } from "@/lib/metrics";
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
  const [weights, setWeights] = useState<Weights>(() => weightsFrom(data.score_settings[0]));
  const { ranked } = useInsights(data, weights);
  const target = data.workspace.target_hourly_rate;

  const save = (w: Weights) =>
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

  return (
    <Page title="Clients" description="Ranked by what matters to you. Move a slider and the table re-ranks." actions={<AddClient />}>
      {data.clients.length === 0 ? (
        <NothingYet data={data} what="clients" />
      ) : (
        <div className="space-y-4">
          <Panel title="What matters to you">
            <div className="p-3">
              <WeightSliders weights={weights} onChange={setWeights} onCommit={save} />
            </div>
          </Panel>
          <Panel>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left">
                <thead className="border-b text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-10 px-3 py-2 font-medium">#</th>
                    <th scope="col" className="px-3 py-2 font-medium">Client</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Score</th>
                    <th scope="col" className="px-3 py-2 font-medium">Tier</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium" title={`Billed ÷ hours tracked. Target ${money(target)}/h`}>
                      Real rate
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">Owed</th>
                    <th scope="col" className="px-3 py-2 font-medium">Trend</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {ranked.map((v) => (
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
                        {v.realRate === null ? <span className="text-muted-foreground">—</span> : `${money(v.realRate)}/h`}
                      </td>
                      <td className={cn("num px-3 py-2 text-right", v.overdue > 0 && "text-destructive")}>
                        {v.owed > 0 ? money(v.owed) : <span className="text-muted-foreground">—</span>}
                        {v.overdue > 0 ? <span className="ml-1 font-sans text-xs">overdue</span> : null}
                      </td>
                      <td className="px-3 py-2">
                        <Trend value={v.trend} history={v.history} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          <p className="text-xs text-muted-foreground">
            Real rate is everything billed divided by every hour tracked, against your target of {money(target)}/h. Trend compares with four weeks ago.
          </p>
        </div>
      )}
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
