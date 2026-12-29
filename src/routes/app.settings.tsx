import { useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Page, Panel, WorkspaceGate } from "@/components/bits";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { setToolsFlag, useToolsFlag } from "@/lib/flags";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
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
  const [linkError, setLinkError] = useState<string | null>(null);
  const toolsEnabled = useToolsFlag();
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const currentPlan = PLANS.find((p) => p.key === data.workspace.plan) ?? PLANS[0];

  const exportJson = () => {
    const payload: Record<string, unknown> = {
      exported_at: new Date().toISOString(),
      workspace: data.workspace,
      members: data.members,
    };
    for (const table of LIST_TABLES) {
      payload[table] = data[table];
    }
    downloadBlob(`clientrank-export-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(payload, null, 2), "application/json");
    toast.success("Exported JSON backup");
  };

  const exportClientsCsv = () => {
    if (data.clients.length === 0) {
      toast.info("No clients to export yet");
      return;
    }
    const csv = toCsv(data.clients as unknown as Record<string, unknown>[]);
    downloadBlob(`clientrank-clients-${new Date().toISOString().slice(0, 10)}.csv`, csv, "text/csv;charset=utf-8");
    toast.success("Exported clients CSV");
  };

  const exportInvoicesCsv = () => {
    if (data.invoices.length === 0) {
      toast.info("No invoices to export yet");
      return;
    }
    const csv = toCsv(data.invoices as unknown as Record<string, unknown>[]);
    downloadBlob(`clientrank-invoices-${new Date().toISOString().slice(0, 10)}.csv`, csv, "text/csv;charset=utf-8");
    toast.success("Exported invoices CSV");
  };

  const handlePaymentLink = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed === "") {
      setLinkError(null);
      db.updateWorkspace({ payment_link: null });
      return;
    }
    if (!trimmed.startsWith("https://")) {
      setLinkError("Payment link must start with https:// (Stripe, PayPal, Wise, etc.).");
      return;
    }
    setLinkError(null);
    db.updateWorkspace({ payment_link: trimmed.slice(0, 500) });
    toast.success("Payment link saved");
  };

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
            <Label htmlFor="settings-currency">Default currency</Label>
            <Select
              value={currency}
              onValueChange={(nextCurrency) => {
                db.updateWorkspace({ currency: nextCurrency });
                toast.success(`Default currency set to ${nextCurrency}`);
              }}
            >
              <SelectTrigger id="settings-currency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SUPPORTED_CURRENCIES.map((code) => (
                  <SelectItem key={code} value={code}>
                    {code}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-rate">Target hourly rate ({currency})</Label>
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

      <Panel title="Plan" aside="Current workspace plan">
        <div className="flex flex-wrap items-start justify-between gap-3 p-3">
          <div className="space-y-1">
            <p className="font-medium">
              {currentPlan.name}{" "}
              <span className="num text-muted-foreground">
                (${currentPlan.price}/mo)
              </span>
            </p>
            <p className="text-xs text-muted-foreground">{currentPlan.blurb}</p>
          </div>
          <ul className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
            {currentPlan.features.map((feat) => (
              <li key={feat} className="rounded border bg-secondary/50 px-2 py-0.5 text-foreground">
                {feat}
              </li>
            ))}
          </ul>
        </div>
      </Panel>

      <Panel title="Data export" aside="Always free">
        <div className="flex flex-wrap items-center gap-2 p-3">
          <Button variant="outline" size="sm" onClick={exportJson}>
            <Download /> Export full JSON
          </Button>
          <Button variant="outline" size="sm" onClick={exportClientsCsv}>
            <Download /> Export clients CSV
          </Button>
          <Button variant="outline" size="sm" onClick={exportInvoicesCsv}>
            <Download /> Export invoices CSV
          </Button>
        </div>
      </Panel>

      <Panel title="Tools preview" aside={toolsEnabled ? "Enabled in this browser" : "Hidden"}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div className="space-y-0.5">
            <Label htmlFor="settings-tools-flag" className="font-medium">
              Enable /app/tools preview
            </Label>
            <p className="text-xs text-muted-foreground">
              Shows the 7 extra tools (Contract Reader, Fee Leaks, Income Goal, Price Rise, Vacation Mode, Burnout Meter, Case Studies) in this browser.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {toolsEnabled ? (
              <Link to="/app/tools" className="text-xs font-medium text-primary underline-offset-4 hover:underline">
                Open Tools
              </Link>
            ) : null}
            <Switch
              id="settings-tools-flag"
              checked={toolsEnabled}
              onCheckedChange={(checked) => {
                setToolsFlag(checked);
                toast.success(checked ? "Tools preview enabled" : "Tools preview hidden");
              }}
            />
          </div>
        </div>
      </Panel>

      <Panel title="Danger zone">
        <div className="flex flex-wrap items-center justify-between gap-3 p-3">
          <div>
            <p className="font-medium">Delete account</p>
            <p className="text-xs text-muted-foreground">
              Permanently deletes your account and any workspaces you own. This cannot be undone.
            </p>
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
