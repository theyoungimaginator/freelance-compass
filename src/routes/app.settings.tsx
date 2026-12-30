import { useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Download, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Page, Panel, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { setToolsFlag, useToolsFlag } from "@/lib/flags";
import { SUPPORTED_CURRENCIES } from "@/lib/money";
import { getPlan } from "@/lib/plans";
import { useDb } from "@/lib/store";
import { getSupabase } from "@/lib/supabase";
import { LIST_TABLES, type WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/settings")({
  head: () => ({ meta: [{ title: "Settings · ClientRank" }] }),
  component: () => (
    <Page title="Settings" description="Profile, workspace defaults, billing plan, export, and account controls.">
      <WorkspaceGate>{(data) => <SettingsView data={data} />}</WorkspaceGate>
    </Page>
  ),
});

function downloadBlob(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  const isPlainNumber = typeof value === "number" && Number.isFinite(value);
  const safe = !isPlainNumber && /^[\s]*[=+\-@|\t\r\n]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function toCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return "";
  const headers = Object.keys(rows[0]!);
  const lines = [headers.map(csvCell).join(",")];
  for (const row of rows) {
    lines.push(headers.map((h) => csvCell(row[h])).join(","));
  }
  return lines.join("\n");
}

function SettingsView({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const [linkError, setLinkError] = useState<string | null>(null);
  const toolsEnabled = useToolsFlag();
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const currentPlan = getPlan(data.workspace.plan);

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
    const rows = data.invoices.map(({ public_token: _token, ...rest }) => rest as Record<string, unknown>);
    const csv = toCsv(rows);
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
    <div className="space-y-4">
      <Panel title="Profile">
        <div className="grid gap-3 p-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="settings-name">Display name</Label>
            <CommitInput
              id="settings-name"
              value={data.member.display_name ?? ""}
              maxLength={120}
              placeholder="Your name"
              onCommit={(v) => {
                db.updateMember({ display_name: v.trim() || null });
                toast.success("Profile updated");
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="settings-email">Email</Label>
            <Input id="settings-email" value={data.member.email ?? ""} disabled />
          </div>
        </div>
      </Panel>

      <Panel title="Workspace">
        <div className="grid gap-3 p-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="settings-workspace">Workspace name</Label>
            <CommitInput
              id="settings-workspace"
              value={data.workspace.name}
              maxLength={120}
              onCommit={(v) => {
                const name = v.trim();
                if (!name) return;
                db.updateWorkspace({ name });
                toast.success("Workspace updated");
              }}
            />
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
              id="settings-rate"
              type="number"
              min={0}
              step="1"
              value={data.workspace.target_hourly_rate}
              onCommit={(v) => {
                const rate = toNumber(v, data.workspace.target_hourly_rate, 10000);
                db.updateWorkspace({ target_hourly_rate: rate });
                toast.success("Target rate updated");
              }}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="settings-paylink">Payment link (shown on public invoices)</Label>
            <CommitInput
              id="settings-paylink"
              type="url"
              placeholder="https://buy.stripe.com/..."
              value={data.workspace.payment_link ?? ""}
              maxLength={500}
              onCommit={handlePaymentLink}
            />
            {linkError ? (
              <p className="text-xs text-destructive" role="alert">
                {linkError}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">Optional. Paste your own Stripe, PayPal, or Wise link.</p>
            )}
          </div>
        </div>
      </Panel>

      <Panel title="Plan" aside="Billing coming soon — upgrades are disabled">
        <div className="flex flex-wrap items-start justify-between gap-3 p-3">
          <div className="space-y-1">
            <p className="font-medium">
              {currentPlan.name}{" "}
              <span className="num text-muted-foreground">
                (${currentPlan.price}/mo)
              </span>
            </p>
            <p className="text-xs text-muted-foreground">{currentPlan.blurb}</p>
            <p className="text-xs text-muted-foreground">
              Billing coming soon — upgrades are disabled. Plans: Free $0, Solo $29, Studio $39.
            </p>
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
          <DeleteAccountButton />
        </div>
      </Panel>
    </div>
  );
}

function DeleteAccountButton() {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const handleDelete = async () => {
    const supabase = getSupabase();
    if (!supabase) {
      toast.error("Supabase is not configured.");
      return;
    }
    setDeleting(true);
    try {
      const { error } = await supabase.rpc("delete_my_account");
      if (error) {
        toast.error("Could not delete account", { description: error.message });
        return;
      }
      await supabase.auth.signOut();
      try {
        const toClear: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (key && (key.startsWith("clientrank.") || key.startsWith("clientrank:"))) {
            toClear.push(key);
          }
        }
        for (const key of toClear) {
          window.localStorage.removeItem(key);
        }
      } catch {
        // Ignore storage restrictions.
      }
      qc.clear();
      setOpen(false);
      toast.success("Account deleted");
      void navigate({ to: "/", replace: true });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="destructive" size="sm">
          <Trash2 /> Delete account
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>
            This permanently deletes your login and every workspace you own. Type <strong>DELETE</strong> to confirm.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5 py-2">
          <Label htmlFor="confirm-delete">Confirmation</Label>
          <Input
            id="confirm-delete"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            placeholder="DELETE"
            autoComplete="off"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={confirmText !== "DELETE" || deleting}
            onClick={() => void handleDelete()}
          >
            {deleting ? "Deleting..." : "Confirm delete"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
