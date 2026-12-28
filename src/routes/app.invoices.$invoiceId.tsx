import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Copy, ExternalLink, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, InvoiceStatus, Page, Panel, Soon, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { MicButton } from "@/components/mic-button";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useInsights } from "@/hooks/use-insights";
import { isoDate, money2 } from "@/lib/format";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/invoices/$invoiceId")({
  head: () => ({ meta: [{ title: "Invoice · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <Editor data={data} />}</WorkspaceGate>,
});

function Editor({ data }: { data: WorkspaceData }) {
  const { invoiceId } = Route.useParams();
  const db = useDb();
  const navigate = Route.useNavigate();
  const { invoices } = useInsights(data);
  const view = invoices.find((v) => v.invoice.id === invoiceId);

  if (!view) {
    return (
      <Page title="Invoice not found">
        <Panel>
          <EmptyState
            title="This invoice does not exist"
            body="It may have been deleted, or the link is wrong."
            action={
              <Button asChild size="sm" variant="outline">
                <Link to="/app/invoices">Back to invoices</Link>
              </Button>
            }
          />
        </Panel>
      </Page>
    );
  }

  const inv = view.invoice;
  const items = data.invoice_items.filter((i) => i.invoice_id === inv.id).sort((a, z) => a.position - z.position);
  const subtotal = items.reduce((a, i) => a + i.quantity * i.unit_price, 0);
  const locked = inv.status === "paid" || inv.status === "void";
  const publicPath = `/i/${inv.public_token}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${publicPath}`);
      toast.success("Public link copied");
    } catch {
      toast.error("Could not copy the link", { description: "Open the public page and copy its address instead." });
    }
  };
  const recordPayment = () => {
    const today = isoDate(new Date());
    if (view.due > 0) db.insert("payments", { invoice_id: inv.id, amount: Math.round(view.due * 100) / 100, paid_at: today, method: "Manual" });
    db.update("invoices", inv.id, { status: "paid", paid_at: today });
    toast.success("Marked as paid");
  };

  return (
    <Page
      title={`Invoice ${inv.number}`}
      actions={
        <Button asChild variant="ghost" size="sm">
          <Link to="/app/invoices">
            <ArrowLeft /> Invoices
          </Link>
        </Button>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <InvoiceStatus view={view} />
          {inv.status === "draft" ? (
            <Button size="sm" onClick={() => db.update("invoices", inv.id, { status: "sent" })} disabled={subtotal <= 0}>
              Mark as sent
            </Button>
          ) : null}
          {inv.status === "sent" ? (
            <>
              <Button size="sm" onClick={recordPayment}>
                Record payment of {money2(view.due)}
              </Button>
              <Button size="sm" variant="outline" onClick={() => db.update("invoices", inv.id, { status: "draft" })}>
                Back to draft
              </Button>
            </>
          ) : null}
          {inv.status !== "draft" ? (
            <>
              <Button size="sm" variant="outline" onClick={() => void copyLink()}>
                <Copy /> Copy public link
              </Button>
              <Button asChild size="sm" variant="outline">
                <Link to="/i/$token" params={{ token: inv.public_token }} target="_blank">
                  <ExternalLink /> Open public page
                </Link>
              </Button>
            </>
          ) : (
            <span className="text-xs text-muted-foreground">The public link works once the invoice is sent.</span>
          )}
          <Soon>Email and online payment: placeholders</Soon>
        </div>

        {inv.status === "draft" ? <MicButton /> : null}

        <Panel title="Details">
          <div className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1.5 lg:col-span-2">
              <Label htmlFor="inv-client">Client</Label>
              <Select value={inv.client_id} onValueChange={(v) => db.update("invoices", inv.id, { client_id: v, project_id: null })} disabled={locked}>
                <SelectTrigger id="inv-client">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-number">Number</Label>
              <CommitInput id="inv-number" value={inv.number} maxLength={40} disabled={locked} onCommit={(v) => v.trim() && db.update("invoices", inv.id, { number: v.trim() })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-issue">Issued</Label>
              <CommitInput id="inv-issue" type="date" value={inv.issue_date} disabled={locked} onCommit={(v) => v && db.update("invoices", inv.id, { issue_date: v })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inv-due">Due</Label>
              <CommitInput id="inv-due" type="date" value={inv.due_date} disabled={locked} onCommit={(v) => v && db.update("invoices", inv.id, { due_date: v })} />
            </div>
          </div>
        </Panel>

        <Panel title="Line items">
          <div className="space-y-2 p-3">
            {items.length === 0 ? <p className="text-muted-foreground">No lines yet. Add what you are billing for.</p> : null}
            {items.map((item, index) => (
              <div key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_7rem_6.5rem_auto] sm:items-center">
                <CommitInput
                  aria-label={`Line ${index + 1} description`}
                  placeholder="Description"
                  value={item.description}
                  maxLength={300}
                  disabled={locked}
                  className="col-span-2 sm:col-span-1"
                  onCommit={(v) => db.update("invoice_items", item.id, { description: v })}
                />
                <div className="col-span-2 grid grid-cols-[5rem_7rem_minmax(0,1fr)_auto] items-center gap-2 sm:contents">
                  <CommitInput aria-label={`Line ${index + 1} quantity`} type="number" min={0} step="any" value={item.quantity} disabled={locked} onCommit={(v) => db.update("invoice_items", item.id, { quantity: toNumber(v, item.quantity, 100000) })} />
                  <CommitInput aria-label={`Line ${index + 1} unit price`} type="number" min={0} step="any" value={item.unit_price} disabled={locked} onCommit={(v) => db.update("invoice_items", item.id, { unit_price: toNumber(v, item.unit_price) })} />
                  <span className="num text-right">{money2(item.quantity * item.unit_price)}</span>
                  <Button variant="ghost" size="icon-sm" aria-label={`Remove line ${index + 1}`} disabled={locked} onClick={() => db.remove("invoice_items", item.id)}>
                    <Trash2 />
                  </Button>
                </div>
              </div>
            ))}
            {locked ? null : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => db.insert("invoice_items", { invoice_id: inv.id, description: "", quantity: 1, unit_price: 0, position: (items.at(-1)?.position ?? -1) + 1 })}
              >
                <Plus /> Add line
              </Button>
            )}
          </div>
          <dl className="ml-auto grid w-full max-w-xs grid-cols-2 gap-y-1 border-t p-3 sm:border-t-0">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="num text-right">{money2(subtotal)}</dd>
            <dt className="flex items-center gap-2 text-muted-foreground">
              <label htmlFor="inv-tax">Tax %</label>
              <CommitInput id="inv-tax" type="number" min={0} max={100} step="any" value={inv.tax_rate} disabled={locked} className="h-7 w-16" onCommit={(v) => db.update("invoices", inv.id, { tax_rate: toNumber(v, inv.tax_rate, 100) })} />
            </dt>
            <dd className="num text-right">{money2(view.total - subtotal)}</dd>
            <dt className="font-medium">Total</dt>
            <dd className="num text-right text-base font-medium">{money2(view.total)}</dd>
            {view.paid > 0 ? (
              <>
                <dt className="text-muted-foreground">Paid</dt>
                <dd className="num text-right">{money2(view.paid)}</dd>
              </>
            ) : null}
          </dl>
        </Panel>

        <Panel title="Note to client">
          <div className="p-3">
            <CommitInput aria-label="Note to client" placeholder="Payment terms, thanks, bank details" value={inv.notes ?? ""} maxLength={1000} disabled={locked} onCommit={(v) => db.update("invoices", inv.id, { notes: v.trim() || null })} />
          </div>
        </Panel>

        {inv.status === "draft" ? (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={() => {
              for (const item of items) db.remove("invoice_items", item.id);
              db.remove("invoices", inv.id);
              void navigate({ to: "/app/invoices" });
            }}
          >
            <Trash2 /> Delete draft
          </Button>
        ) : null}
      </div>
    </Page>
  );
}
