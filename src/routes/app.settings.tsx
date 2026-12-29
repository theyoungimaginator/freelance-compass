import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Page, Panel, Soon, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useTheme } from "@/hooks/use-theme";
import { setToolsFlag, useToolsFlag } from "@/lib/flags";
import { isoDate } from "@/lib/format";
import { PLANS } from "@/lib/plans";
import { useDb } from "@/lib/store";
import { getSupabase } from "@/lib/supabase";
import type { WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/settings")({
  head: () => ({ meta: [{ title: "Settings · ClientRank" }] }),
  component: () => (
    <Page title="Settings">
      <WorkspaceGate>{(data) => <SettingsPage data={data} />}</WorkspaceGate>
    </Page>
  ),
});

function downloadJson(data: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function SettingsPage({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const [theme, setTheme] = useTheme();
  const tools = useToolsFlag();
  const live = data.mode === "live";
  const ws = data.workspace;

  return (
    <div className="max-w-3xl space-y-4">
      <Panel title="Profile">
        <div className="grid gap-3 p-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="set-name">Your name</Label>
            <CommitInput id="set-name" value={data.member.display_name ?? ""} maxLength={120} onCommit={(v) => db.updateMember({ display_name: v.trim() || null })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-email">Email</Label>
            <Input id="set-email" value={data.member.email ?? ""} readOnly disabled />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="set-ws">Business name (shown on invoices)</Label>
            <CommitInput id="set-ws" value={ws.name} maxLength={120} onCommit={(v) => v.trim() && db.updateWorkspace({ name: v.trim() })} />
          </div>
        </div>
      </Panel>

      <Panel title="Rates and payment">
        <div className="grid gap-3 p-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="set-rate">Target hourly rate (USD)</Label>
            <CommitInput id="set-rate" type="number" min={0} max={10000} step="any" value={ws.target_hourly_rate} onCommit={(v) => db.updateWorkspace({ target_hourly_rate: toNumber(v, ws.target_hourly_rate, 10000) })} />
            <p className="text-xs text-muted-foreground">Client profitability is measured against this.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="set-paylink">Payment link</Label>
            <CommitInput
              id="set-paylink"
              type="url"
              placeholder="https://"
              value={ws.payment_link ?? ""}
              maxLength={500}
              onCommit={(v) => {
                const link = v.trim();
                if (link && !link.startsWith("https://")) toast.error("The payment link must start with https://");
                else db.updateWorkspace({ payment_link: link || null });
              }}
            />
            <p className="text-xs text-muted-foreground">The Pay button on public invoices opens this link. Built-in payments are a placeholder.</p>
          </div>
        </div>
      </Panel>

      <Panel title="Plan" aside={<Soon>Billing: placeholder</Soon>}>
        <ul className="divide-y">
          {PLANS.map((plan) => {
            const current = ws.plan === plan.key;
            return (
              <li key={plan.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium">
                    {plan.name} <span className="num font-normal text-muted-foreground">${plan.price}/month</span>
                  </p>
                  <p className="truncate text-xs text-muted-foreground">{plan.features.join(" · ")}</p>
                </div>
                {current ? (
                  <span className="rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary">Current plan</span>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => toast.info("Subscriptions are a placeholder", { description: "Changing plans will be added later." })}>
                    Switch
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>

      <Panel title="Appearance and experiments">
        <div className="divide-y">
          <div className="flex items-center justify-between gap-3 px-3 py-2.5">
            <Label htmlFor="set-dark">Dark mode</Label>
            <Switch id="set-dark" checked={theme === "dark"} onCheckedChange={(on) => setTheme(on ? "dark" : "light")} />
          </div>
          <div className="flex items-center justify-between gap-3 px-3 py-2.5">
            <div>
              <Label htmlFor="set-tools">Experimental tools</Label>
              <p className="text-xs text-muted-foreground">Shows the Tools section in the menu. All of it is placeholder.</p>
            </div>
            <Switch id="set-tools" checked={tools} onCheckedChange={setToolsFlag} />
          </div>
        </div>
      </Panel>

      <Panel title="Your data">
        <div className="divide-y">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
            <div className="min-w-0">
              <p className="font-medium">Export everything</p>
              <p className="text-xs text-muted-foreground">One JSON file with every table in this workspace.</p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const { mode: _mode, ...rest } = data;
                downloadJson({ exported_at: new Date().toISOString(), ...rest }, `clientrank-export-${isoDate(new Date())}.json`);
              }}
            >
              <Download /> Export
            </Button>
          </div>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5">
            <div className="min-w-0">
              <p className="font-medium">Delete account</p>
              <p className="text-xs text-muted-foreground">
                {live ? "Removes your account and every workspace you own. This cannot be undone." : "You are viewing sample data. Sign in to manage an account."}
              </p>
            </div>
            {live ? (
              <DeleteAccount />
            ) : (
              <Button asChild size="sm" variant="outline">
                <Link to="/auth">Sign in</Link>
              </Button>
            )}
          </div>
        </div>
      </Panel>
    </div>
  );
}

function DeleteAccount() {
  const qc = useQueryClient();
  const navigate = Route.useNavigate();
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  const run = async () => {
    const supabase = getSupabase();
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase.rpc("delete_my_account");
    if (error) {
      setBusy(false);
      toast.error("Could not delete the account", { description: error.message });
      return;
    }
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut({ scope: "local" });
    toast.success("Your account has been deleted");
    void navigate({ to: "/", replace: true });
  };

  return (
    <AlertDialog onOpenChange={() => setConfirm("")}>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="destructive">
          <Trash2 /> Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete your account?</AlertDialogTitle>
          <AlertDialogDescription>
            Your clients, projects, invoices and settings will be removed for good. Export your data first if you want a copy.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="delete-confirm">Type DELETE to confirm</Label>
          <Input id="delete-confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep my account</AlertDialogCancel>
          <Button variant="destructive" disabled={confirm !== "DELETE" || busy} onClick={() => void run()}>
            {busy ? "Deleting…" : "Delete account"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
