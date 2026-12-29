import { createFileRoute, Link } from "@tanstack/react-router";
import { addDays } from "date-fns";
import { Download, Lock, Plus } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, InvoiceStatus, NothingYet, Page, Panel, WorkspaceGate } from "@/components/bits";
import { MicButton } from "@/components/mic-button";
import { Button } from "@/components/ui/button";
import { useInsights } from "@/hooks/use-insights";
import { day, isoDate } from "@/lib/format";
import { downloadInvoiceDocument, nextSequentialInvoiceNumber } from "@/lib/invoice-pdf";
import { formatMajor } from "@/lib/money";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";

export const Route = createFileRoute("/app/invoices/")({
  head: () => ({ meta: [{ title: "Invoices · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <Invoices data={data} />}</WorkspaceGate>,
});

function Invoices({ data }: { data: WorkspaceData }) {
  const { invoices } = useInsights(data);
  const db = useDb();
  const navigate = Route.useNavigate();
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const sorted = invoices
    .slice()
    .sort((a, z) => z.invoice.issue_date.localeCompare(a.invoice.issue_date) || z.invoice.number.localeCompare(a.invoice.number));

  const create = () => {
    const client = data.clients[0];
    if (!client) return;
    const number = nextSequentialInvoiceNumber(data.invoices.map((i) => i.number));
    const today = new Date();
    const invoice = db.insert("invoices", {
      client_id: client.id,
      project_id: null,
      number,
      status: "draft",
      issue_date: isoDate(today),
      due_date: isoDate(addDays(today, 14)),
      paid_at: null,
      notes: null,
      tax_rate: 0,
      public_token: crypto.randomUUID(),
    });
    db.insert("invoice_items", { invoice_id: invoice.id, description: "", quantity: 1, unit_price: 0, position: 0 });
    void navigate({ to: "/app/invoices/$invoiceId", params: { invoiceId: invoice.id } });
  };

  const downloadPdf = (invoiceId: string) => {
    const view = invoices.find((v) => v.invoice.id === invoiceId);
    if (!view) return;
    const items = data.invoice_items.filter((i) => i.invoice_id === invoiceId).sort((a, z) => a.position - z.position);
    const paidAmounts = data.payments.filter((p) => p.invoice_id === invoiceId).map((p) => p.amount);
    const filename = downloadInvoiceDocument({
      number: view.invoice.number,
      status: view.invoice.status,
      issue_date: view.invoice.issue_date,
      due_date: view.invoice.due_date,
      notes: view.invoice.notes,
      tax_rate: view.invoice.tax_rate,
      from_name: data.workspace.name,
      client_name: view.client?.name ?? "Client",
      payment_link: data.workspace.payment_link,
      currency,
      items,
      paidAmounts,
    });
    toast.success(`Downloaded ${filename}`, { description: "Open in your browser and choose Print → Save as PDF." });
  };

  return (
    <Page
      title="Invoices"
      description="Write it, send the link, get paid. Sent invoices stay locked."
      actions={
        data.clients.length > 0 ? (
          <Button size="sm" onClick={create}>
            <Plus /> New invoice
          </Button>
        ) : undefined
      }
    >
      {data.clients.length === 0 ? (
        <NothingYet data={data} what="invoices" />
      ) : (
        <div className="space-y-4">
          <MicButton />
          <Panel>
            {sorted.length === 0 ? (
              <EmptyState title="No invoices yet" body="Create your first invoice. Each one gets a public link you can send to the client." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[36rem] text-left">
                  <thead className="border-b text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-3 py-2 font-medium">Number</th>
                      <th scope="col" className="px-3 py-2 font-medium">Client</th>
                      <th scope="col" className="px-3 py-2 font-medium">Due</th>
                      <th scope="col" className="px-3 py-2 font-medium">Status</th>
                      <th scope="col" className="px-3 py-2 text-right font-medium">Total</th>
                      <th scope="col" className="w-10 px-2 py-2 text-right font-medium"><span className="sr-only">PDF</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {sorted.map((v) => {
                      const locked = v.invoice.status !== "draft";
                      return (
                        <tr key={v.invoice.id} className="hover:bg-accent/40">
                          <td className="px-3 py-2">
                            <Link
                              to="/app/invoices/$invoiceId"
                              params={{ invoiceId: v.invoice.id }}
                              className="inline-flex items-center gap-1.5 num font-medium hover:underline"
                            >
                              {v.invoice.number}
                              {locked ? <Lock className="size-3 text-muted-foreground" aria-label="Locked" /> : null}
                            </Link>
                          </td>
                          <td className="px-3 py-2">{v.client?.name ?? "Unknown client"}</td>
                          <td className="num px-3 py-2 text-muted-foreground">{day(v.invoice.due_date)}</td>
                          <td className="px-3 py-2">
                            <InvoiceStatus view={v} />
                          </td>
                          <td className="num px-3 py-2 text-right">{formatMajor(v.total, currency, { decimals: false })}</td>
                          <td className="px-2 py-2 text-right">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Download PDF for ${v.invoice.number}`}
                              onClick={() => downloadPdf(v.invoice.id)}
                            >
                              <Download />
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}
    </Page>
  );
}
