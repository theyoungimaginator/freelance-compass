import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Printer } from "lucide-react";
import { ErrorState, Soon } from "@/components/bits";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { dayYear, money2 } from "@/lib/format";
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
    <div className="min-h-screen bg-secondary/50 px-4 py-6 print:bg-transparent print:p-0">
      <main className="mx-auto max-w-2xl">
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
  const subtotal = invoice.items.reduce((a, i) => a + Number(i.quantity) * Number(i.unit_price), 0);
  const total = subtotal * (1 + Number(invoice.tax_rate) / 100);
  const due = Math.max(0, total - Number(invoice.paid));
  const paid = invoice.status === "paid" || due <= 0;
  const link = invoice.payment_link?.startsWith("https://") ? invoice.payment_link : null;

  return (
    <article className="rounded-lg border bg-card print:border-0">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] gap-4 border-b p-5">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-wider text-muted-foreground">Invoice from</p>
          <h1 className="truncate text-lg font-semibold">{invoice.from_name}</h1>
          <p className="mt-2 text-xs uppercase tracking-wider text-muted-foreground">Billed to</p>
          <p className="truncate font-medium">{invoice.client_name}</p>
        </div>
        <div className="text-right">
          <p className="num font-medium">{invoice.number}</p>
          <p className="text-muted-foreground">Issued {dayYear(invoice.issue_date)}</p>
          <p className="text-muted-foreground">Due {dayYear(invoice.due_date)}</p>
          <p className={paid ? "mt-2 inline-block rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-xs font-medium text-primary" : "mt-2 inline-block rounded border px-1.5 py-0.5 text-xs font-medium"}>
            {paid ? "Paid" : "Awaiting payment"}
          </p>
        </div>
      </header>
      <table className="w-full text-left">
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-5 py-2 font-medium">Description</th>
            <th scope="col" className="px-2 py-2 text-right font-medium">Qty</th>
            <th scope="col" className="hidden px-2 py-2 text-right font-medium sm:table-cell">Price</th>
            <th scope="col" className="px-5 py-2 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {invoice.items.map((item, i) => (
            <tr key={i}>
              <td className="px-5 py-2">{item.description || "—"}</td>
              <td className="num px-2 py-2 text-right">{Number(item.quantity)}</td>
              <td className="num hidden px-2 py-2 text-right sm:table-cell">{money2(Number(item.unit_price))}</td>
              <td className="num px-5 py-2 text-right">{money2(Number(item.quantity) * Number(item.unit_price))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="ml-auto grid max-w-xs grid-cols-2 gap-y-1 border-t p-5">
        {Number(invoice.tax_rate) > 0 ? (
          <>
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd className="num text-right">{money2(subtotal)}</dd>
            <dt className="text-muted-foreground">Tax {Number(invoice.tax_rate)}%</dt>
            <dd className="num text-right">{money2(total - subtotal)}</dd>
          </>
        ) : null}
        <dt className="font-medium">Total</dt>
        <dd className="num text-right font-medium">{money2(total)}</dd>
        <dt className="font-medium">Amount due</dt>
        <dd className="num text-right text-lg font-medium">{money2(due)}</dd>
      </dl>
      {invoice.notes ? <p className="border-t px-5 py-3 text-muted-foreground">{invoice.notes}</p> : null}
      <footer className="flex flex-wrap items-center gap-2 border-t p-5 print:hidden">
        {paid ? null : link ? (
          <Button asChild>
            <a href={link} target="_blank" rel="noopener noreferrer">
              Pay {money2(due)}
            </a>
          </Button>
        ) : (
          <>
            <Button disabled>Pay {money2(due)}</Button>
            <Soon>Online payment: placeholder</Soon>
          </>
        )}
        <Button variant="outline" onClick={() => window.print()}>
          <Printer /> Print or save as PDF
        </Button>
      </footer>
    </article>
  );
}
