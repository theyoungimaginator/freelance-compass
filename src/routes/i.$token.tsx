import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Printer } from "lucide-react";
import { toast } from "sonner";
import { ErrorState, Soon } from "@/components/bits";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { dayYear } from "@/lib/format";
import { downloadInvoiceDocument } from "@/lib/invoice-pdf";
import { computeInvoiceTotalsMinor, formatMinor, mulMinor, toMinor } from "@/lib/money";
import { buildSample } from "@/lib/sample";
import { getSupabase } from "@/lib/supabase";

interface PublicInvoice {
  number: string;
  status: string;
  issue_date: string;
  due_date: string;
  notes: string | null;
  tax_rate: number;
  from_name: string;
  payment_link: string | null;
  client_name: string;
  currency?: string;
  items: { description: string; quantity: number; unit_price: number }[];
  paid: number;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadInvoice(token: string): Promise<PublicInvoice | null> {
  if (token.startsWith("demo-")) {
    const data = buildSample(new Date());
    const inv = data.invoices.find((i) => i.public_token === token && i.status !== "draft");
    if (!inv) return null;
    return {
      number: inv.number,
      status: inv.status,
      issue_date: inv.issue_date,
      due_date: inv.due_date,
      notes: inv.notes,
      tax_rate: inv.tax_rate,
      from_name: data.workspace.name,
      payment_link: data.workspace.payment_link,
      client_name: data.clients.find((c) => c.id === inv.client_id)?.name ?? "",
      currency: data.workspace.currency,
      items: data.invoice_items.filter((i) => i.invoice_id === inv.id),
      paid: data.payments.filter((p) => p.invoice_id === inv.id).reduce((a, p) => a + p.amount, 0),
    };
  }
  const supabase = getSupabase();
  if (!supabase || !UUID.test(token)) return null;
  const { data, error } = await supabase.rpc("get_public_invoice", { p_token: token });
  if (error) throw new Error("The invoice service is not available right now.");
  return (data as PublicInvoice | null) ?? null;
}

export const Route = createFileRoute("/i/$token")({
  head: () => ({
    meta: [
      { title: "Invoice · ClientRank" },
      { name: "description", content: "View and pay this invoice." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PublicInvoicePage,
});

function PublicInvoicePage() {
  const { token } = Route.useParams();
  const query = useQuery({ queryKey: ["public-invoice", token], queryFn: () => loadInvoice(token), retry: false });

  return (
    <div className="min-h-screen bg-secondary/50 px-4 py-6 print:min-h-0 print:bg-white print:p-0">
      <main className="mx-auto max-w-2xl print:max-w-none">
        {query.isPending ? (
          <div className="space-y-3 rounded-lg border bg-card p-6" aria-busy="true" aria-label="Loading invoice">
            <Skeleton className="h-8 w-40" />
            <Skeleton className="h-5 w-64" />
            <Skeleton className="h-32" />
          </div>
        ) : query.isError ? (
          <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />
        ) : query.data === null ? (
          <div className="rounded-lg border bg-card px-6 py-12 text-center">
            <h1 className="text-lg font-semibold">Invoice not found</h1>
            <p className="mt-1 text-muted-foreground">This link is wrong, or the invoice is no longer shared. Ask the sender for a new link.</p>
          </div>
        ) : (
          <InvoiceSheet invoice={query.data} />
        )}
        <p className="mt-4 flex items-center justify-center gap-2 text-xs text-muted-foreground print:hidden">
          Sent with <Logo className="text-xs" />
        </p>
      </main>
    </div>
  );
}

function InvoiceSheet({ invoice }: { invoice: PublicInvoice }) {
  const currency = (invoice.currency || "USD").toUpperCase();
  const items = invoice.items.map((item) => ({
    description: item.description,
    quantity: Number(item.quantity),
    unit_price: Number(item.unit_price),
  }));
  const totals = computeInvoiceTotalsMinor(items, Number(invoice.tax_rate), [Number(invoice.paid)], currency);
  const paid = invoice.status === "paid" || totals.dueMinor <= 0;
  const isVoid = invoice.status === "void";
  const link = invoice.payment_link?.startsWith("https://") ? invoice.payment_link : null;
  const fmt = (minor: number) => formatMinor(minor, currency);

  const downloadPdf = () => {
    const filename = downloadInvoiceDocument({
      number: invoice.number,
      status: invoice.status,
      issue_date: invoice.issue_date,
      due_date: invoice.due_date,
      notes: invoice.notes,
      tax_rate: Number(invoice.tax_rate),
      from_name: invoice.from_name,
      client_name: invoice.client_name,
      payment_link: invoice.payment_link,
      currency,
      items,
      paidAmounts: [Number(invoice.paid)],
    });
    toast.success(`Downloaded ${filename}`, { description: "Open in your browser and choose Print → Save as PDF." });
  };

  return (
    <article className="rounded-lg border bg-card text-foreground print:rounded-none print:border-0 print:bg-white print:text-black">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-b p-5 print:px-0 print:pt-0">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">Invoice from</p>
          <h1 className="truncate text-lg font-semibold">{invoice.from_name}</h1>
          <p className="mt-2 text-xs uppercase tracking-wider text-muted-foreground">Billed to</p>
          <p className="truncate font-medium">{invoice.client_name}</p>
        </div>
        <div className="text-right">
          <p className="num text-base font-semibold">{invoice.number}</p>
          <p className="text-sm text-muted-foreground">Issued {dayYear(invoice.issue_date)}</p>
          <p className="text-sm text-muted-foreground">Due {dayYear(invoice.due_date)}</p>
          <p
            className={
              isVoid
                ? "mt-2 inline-block rounded border border-dashed px-1.5 py-0.5 text-xs font-medium text-muted-foreground"
                : paid
                  ? "mt-2 inline-block rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary"
                  : "mt-2 inline-block rounded border px-1.5 py-0.5 text-xs font-medium"
            }
          >
            {isVoid ? "Void" : paid ? "Paid" : "Awaiting payment"}
          </p>
        </div>
      </header>
      <table className="w-full text-left">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-5 py-2 font-medium print:px-0">Description</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">Qty</th>
            <th scope="col" className="hidden px-2 py-2 text-right font-medium sm:table-cell print:table-cell">Price</th>
            <th scope="col" className="px-5 py-2 text-right font-medium print:px-0">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item, i) => {
            const unitMinor = toMinor(item.unit_price, currency);
            const lineMinor = mulMinor(unitMinor, item.quantity);
            return (
              <tr key={i}>
                <td className="px-5 py-2.5 print:px-0">{item.description || "—"}</td>
                <td className="num px-2 py-2.5 text-right">{item.quantity}</td>
                <td className="num hidden px-2 py-2.5 text-right sm:table-cell print:table-cell">{fmt(unitMinor)}</td>
                <td className="num px-5 py-2.5 text-right print:px-0">{fmt(lineMinor)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className="ml-auto grid max-w-xs grid-cols-2 gap-y-1 border-t p-5 print:px-0">
        {Number(invoice.tax_rate) > 0 ? (
          <>
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="num text-right">{fmt(totals.subtotalMinor)}</dd>
            <dt className="text-muted-foreground">Tax {Number(invoice.tax_rate)}%</dt>
            <dd className="num text-right">{fmt(totals.taxMinor)}</dd>
          </>
        ) : null}
        <dt className="font-medium">Total</dt>
        <dd className="num text-right font-medium">{fmt(totals.totalMinor)}</dd>
        {totals.paidMinor > 0 ? (
          <>
            <dt className="text-muted-foreground">Paid</dt>
            <dd className="num text-right">{fmt(totals.paidMinor)}</dd>
          </>
        ) : null}
        <dt className="font-medium">Amount due</dt>
        <dd className="num text-right text-lg font-medium">{fmt(totals.dueMinor)}</dd>
      </dl>
      {invoice.notes ? <p className="whitespace-pre-wrap border-t px-5 py-3 text-muted-foreground print:px-0">{invoice.notes}</p> : null}
      <footer className="flex flex-wrap items-center gap-2 border-t p-5 print:hidden">
        {paid || isVoid ? null : link ? (
          <Button asChild>
            <a href={link} target="_blank" rel="noopener noreferrer">
              Pay {fmt(totals.dueMinor)}
            </a>
          </Button>
        ) : (
          <>
            <Button disabled>Pay {fmt(totals.dueMinor)}</Button>
            <Soon>Online payment: placeholder</Soon>
          </>
        )}
        <Button variant="outline" onClick={downloadPdf}>
          <Download /> Download PDF
        </Button>
        <Button variant="outline" onClick={() => window.print()}>
          <Printer /> Print
        </Button>
      </footer>
    </article>
  );
}
