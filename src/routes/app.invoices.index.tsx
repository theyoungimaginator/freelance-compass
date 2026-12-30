import { createFileRoute, Link } from "@tanstack/react-router";
import { addDays } from "date-fns";
import { AlertTriangle, ArrowDown, ArrowUp, Download, Lock, Plus, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, InvoiceStatus, NothingYet, Page, Panel, WorkspaceGate } from "@/components/bits";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useInsights } from "@/hooks/use-insights";
import { useIsMobile } from "@/hooks/use-mobile";
import { day, isoDate } from "@/lib/format";
import { downloadInvoiceDocument, nextSequentialInvoiceNumber } from "@/lib/invoice-pdf";
import { useLocalExt } from "@/lib/local-ext";
import { formatMinor } from "@/lib/money";
import {
  computeReceivablesSummary,
  filterAndSortInvoices,
  type AgeingBucketKey,
  type InvoiceFilterKey,
  type InvoiceSortKey,
  type SortDir,
} from "@/lib/receivables";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/invoices/")({
  head: () => ({ meta: [{ title: "Invoices · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <Invoices data={data} />}</WorkspaceGate>,
});

const FILTER_LABELS: Record<InvoiceFilterKey, string> = {
  all: "All statuses",
  outstanding: "Outstanding (sent unpaid)",
  overdue: "Overdue",
  due_soon: "Due next 7d",
  collected: "Collected this month",
  draft: "Draft",
  sent: "Sent",
  part_paid: "Partly paid",
  paid: "Paid",
  void: "Void",
};

const SORT_LABELS: Record<InvoiceSortKey, string> = {
  due_date: "Due date",
  total: "Total",
  client: "Client",
  status: "Status",
};

function PartlyPaidBadge() {
  return (
    <span className="inline-flex whitespace-nowrap rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-xs font-medium leading-none tabular-nums text-warn">
      Partly paid
    </span>
  );
}

function DueHint({ overdueDays, dueInDays, status }: { overdueDays: number; dueInDays: number | null; status: string }) {
  if (status !== "sent") return null;
  if (overdueDays > 0) return <span className="num text-xs text-destructive">{overdueDays}d overdue</span>;
  if (dueInDays === 0) return <span className="text-xs text-warn">Due today</span>;
  if (dueInDays !== null && dueInDays > 0 && dueInDays <= 7) {
    return <span className="num text-xs text-warn">In {dueInDays}d</span>;
  }
  if (dueInDays !== null && dueInDays > 7) {
    return <span className="num text-xs text-muted-foreground">In {dueInDays}d</span>;
  }
  return null;
}

function Invoices({ data }: { data: WorkspaceData }) {
  const { invoices, now } = useInsights(data);
  const isMobile = useIsMobile();
  const ext = useLocalExt(data.workspace.id);
  const db = useDb();
  const navigate = Route.useNavigate();
  const workspaceCurrency = (data.workspace.currency || "USD").toUpperCase();

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<InvoiceFilterKey>("all");
  const [ageingBucket, setAgeingBucket] = useState<AgeingBucketKey | null>(null);
  const [sortKey, setSortKey] = useState<InvoiceSortKey>("due_date");
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const [newOpen, setNewOpen] = useState(false);
  const [newClientId, setNewClientId] = useState("");
  const [newProjectId, setNewProjectId] = useState("__none__");
  const [newClientError, setNewClientError] = useState<string | null>(null);

  const todayIso = isoDate(now);
  const summary = useMemo(
    () => computeReceivablesSummary(invoices, data.payments, todayIso, workspaceCurrency, ext.paymentCents),
    [invoices, data.payments, todayIso, workspaceCurrency, ext.paymentCents],
  );

  const filtered = useMemo(
    () =>
      filterAndSortInvoices(invoices, {
        search,
        filter,
        ageingBucket,
        collectedInvoiceIds: summary.collectedInvoiceIds,
        sortKey,
        sortDir,
      }),
    [invoices, search, filter, ageingBucket, summary.collectedInvoiceIds, sortKey, sortDir],
  );

  const nextNumber = useMemo(
    () => nextSequentialInvoiceNumber(data.invoices.map((i) => i.number)),
    [data.invoices],
  );

  const clientProjects = useMemo(
    () => (newClientId ? data.projects.filter((p) => p.client_id === newClientId) : []),
    [data.projects, newClientId],
  );

  const hasActiveFilters = search.trim().length > 0 || filter !== "all" || ageingBucket !== null;

  const toggleSummaryFilter = (target: InvoiceFilterKey) => {
    setAgeingBucket(null);
    setFilter((prev) => (prev === target ? "all" : target));
  };

  const toggleAgeingBucket = (key: AgeingBucketKey) => {
    setFilter("all");
    setAgeingBucket((prev) => (prev === key ? null : key));
  };

  const clearFilters = () => {
    setSearch("");
    setFilter("all");
    setAgeingBucket(null);
  };

  const toggleSort = (key: InvoiceSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir(key === "total" ? "desc" : "asc");
    }
  };

  const openNewDialog = () => {
    setNewClientId("");
    setNewProjectId("__none__");
    setNewClientError(null);
    setNewOpen(true);
  };

  const createInvoice = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newClientId) {
      setNewClientError("Choose a client before creating an invoice.");
      return;
    }
    const client = data.clients.find((c) => c.id === newClientId);
    if (!client) {
      setNewClientError("Selected client was not found. Choose another client.");
      return;
    }
    const number = nextSequentialInvoiceNumber(data.invoices.map((i) => i.number));
    const today = new Date();
    const invoice = db.insert("invoices", {
      client_id: client.id,
      project_id: newProjectId === "__none__" ? null : newProjectId,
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
    setNewOpen(false);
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
      currency: view.currency,
      items,
      paidAmounts,
    });
    toast.success(`Downloaded ${filename}`);
  };

  const fmtSummary = (minor: number) => formatMinor(minor, summary.displayCurrency);

  const summaryItems: {
    key: InvoiceFilterKey;
    label: string;
    value: string;
    note: string;
    tone?: "bad" | "warn" | "good" | "muted" | undefined;
  }[] = [
    {
      key: "outstanding",
      label: "Outstanding",
      value: fmtSummary(summary.outstandingMinor),
      note: `${summary.outstandingCount} sent unpaid`,
    },
    {
      key: "overdue",
      label: "Overdue",
      value: fmtSummary(summary.overdueMinor),
      note: `${summary.overdueCount} past due`,
      tone: summary.overdueMinor > 0 ? "bad" : undefined,
    },
    {
      key: "due_soon",
      label: "Due next 7d",
      value: fmtSummary(summary.dueSoonMinor),
      note: `${summary.dueSoonCount} upcoming`,
      tone: summary.dueSoonMinor > 0 ? "warn" : undefined,
    },
    {
      key: "collected",
      label: "Collected this month",
      value: fmtSummary(summary.collectedThisMonthMinor),
      note: `${summary.collectedPaymentCount} payment${summary.collectedPaymentCount === 1 ? "" : "s"}`,
      tone: summary.collectedThisMonthMinor > 0 ? "good" : undefined,
    },
    {
      key: "draft",
      label: "Draft value",
      value: fmtSummary(summary.draftMinor),
      note: `${summary.draftCount} draft · not cash`,
      tone: "muted",
    },
  ];

  const SortIcon = sortDir === "asc" ? ArrowUp : ArrowDown;

  return (
    <Page
      title="Invoices"
      description="Track receivables, ageing balances, and partial payments. Sent invoices stay locked."
      actions={
        data.clients.length > 0 ? (
          <Button size="sm" onClick={openNewDialog}>
            <Plus /> New invoice
          </Button>
        ) : undefined
      }
    >
      {data.clients.length === 0 ? (
        <NothingYet data={data} what="invoices" />
      ) : (
        <div className="space-y-4">
          {summary.mixedCurrencies ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-warn/40 bg-warn/10 px-3 py-2.5 text-xs text-foreground"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <p className="font-medium">
                  Mixed currencies detected ({summary.currencies.join(", ")}). Summary totals and ageing buckets are unconverted raw sums displayed in {summary.displayCurrency}.
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted-foreground">
                  {summary.byCurrency.map((cur) => (
                    <span key={cur.currency} className="num">
                      {cur.currency}: {formatMinor(cur.outstandingMinor, cur.currency)} outstanding
                      {cur.overdueMinor > 0 ? ` (${formatMinor(cur.overdueMinor, cur.currency)} overdue)` : ""}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Receivables summary filters">
            {summaryItems.map((item) => {
              const active = filter === item.key && ageingBucket === null;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleSummaryFilter(item.key)}
                  className={cn(
                    "cursor-pointer rounded-lg border bg-card px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    active && "border-primary bg-primary/5",
                    item.key === "draft" && "col-span-2 sm:col-span-1",
                  )}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span>{item.label}</span>
                    {active ? <span className="text-[0.6875rem] font-medium text-primary">Active</span> : null}
                  </div>
                  <div
                    className={cn(
                      "num mt-0.5 text-lg font-medium sm:text-xl",
                      item.tone === "bad" && "text-destructive",
                      item.tone === "warn" && "text-warn",
                      item.tone === "good" && "text-primary",
                      item.tone === "muted" && "text-muted-foreground",
                    )}
                  >
                    {item.value}
                  </div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{item.note}</div>
                </button>
              );
            })}
          </div>

          <Panel
            title="Ageing (sent unpaid)"
            aside={
              ageingBucket ? (
                <button
                  type="button"
                  className="text-xs text-primary underline-offset-4 hover:underline"
                  onClick={() => setAgeingBucket(null)}
                >
                  Clear bucket
                </button>
              ) : (
                <span>{summary.mixedCurrencies ? `Unconverted · ${summary.currencies.join(" + ")}` : `In ${summary.displayCurrency}`}</span>
              )
            }
          >
            <div className="grid grid-cols-2 divide-y sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0 sm:divide-x">
              {summary.ageing.map((bucket) => {
                const active = ageingBucket === bucket.key;
                const overdueBucket = bucket.key !== "current";
                return (
                  <button
                    key={bucket.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleAgeingBucket(bucket.key)}
                    className={cn(
                      "flex cursor-pointer flex-col gap-0.5 px-3 py-2.5 text-left transition-colors hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                      active && "bg-primary/10",
                    )}
                  >
                    <span className="text-xs font-medium text-muted-foreground">{bucket.shortLabel}</span>
                    <span
                      className={cn(
                        "num text-sm font-medium",
                        bucket.amountMinor === 0
                          ? "text-muted-foreground"
                          : overdueBucket
                            ? bucket.key === "31_60" || bucket.key === "60_plus"
                              ? "text-destructive"
                              : "text-warn"
                            : "text-foreground",
                      )}
                    >
                      {fmtSummary(bucket.amountMinor)}
                    </span>
                    <span className="num text-[0.6875rem] text-muted-foreground">
                      {bucket.count} invoice{bucket.count === 1 ? "" : "s"}
                    </span>
                  </button>
                );
              })}
            </div>
          </Panel>

          <Panel
            title={`Invoices (${filtered.length}${filtered.length !== invoices.length ? ` of ${invoices.length}` : ""})`}
            aside={
              hasActiveFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="inline-flex items-center gap-1 text-xs text-primary underline-offset-4 hover:underline"
                >
                  <X className="size-3" aria-hidden="true" /> Clear filters
                </button>
              ) : null
            }
          >
            <div className="flex flex-col gap-2.5 border-b p-3 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative min-w-0 flex-1 sm:min-w-[14rem]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search invoice # or client..."
                  aria-label="Search invoices by number or client"
                  className="pl-8"
                />
              </div>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:flex sm:items-center">
                <Select
                  value={filter}
                  onValueChange={(v) => {
                    setFilter(v as InvoiceFilterKey);
                    if (v !== "all") setAgeingBucket(null);
                  }}
                >
                  <SelectTrigger aria-label="Filter invoices by status" className="w-full sm:w-44">
                    <SelectValue>{FILTER_LABELS[filter]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="draft">Draft</SelectItem>
                    <SelectItem value="sent">Sent</SelectItem>
                    <SelectItem value="part_paid">Partly paid</SelectItem>
                    <SelectItem value="paid">Paid</SelectItem>
                    <SelectItem value="overdue">Overdue</SelectItem>
                    <SelectItem value="void">Void</SelectItem>
                    {filter === "outstanding" ? <SelectItem value="outstanding">Outstanding (sent unpaid)</SelectItem> : null}
                    {filter === "due_soon" ? <SelectItem value="due_soon">Due next 7d</SelectItem> : null}
                    {filter === "collected" ? <SelectItem value="collected">Collected this month</SelectItem> : null}
                  </SelectContent>
                </Select>
                <Select value={sortKey} onValueChange={(v) => setSortKey(v as InvoiceSortKey)}>
                  <SelectTrigger aria-label="Sort invoices" className="w-full sm:w-36">
                    <SelectValue>{SORT_LABELS[sortKey]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="due_date">Due date</SelectItem>
                    <SelectItem value="total">Total</SelectItem>
                    <SelectItem value="client">Client</SelectItem>
                    <SelectItem value="status">Status</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label={`Sort ${sortDir === "asc" ? "descending" : "ascending"}`}
                  title={sortDir === "asc" ? "Ascending (click for descending)" : "Descending (click for ascending)"}
                  onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
                >
                  <SortIcon className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>

            {invoices.length === 0 ? (
              <EmptyState
                title="No invoices yet"
                body="Create your first invoice. Each one gets a public link you can send to the client."
                action={
                  <Button size="sm" onClick={openNewDialog}>
                    <Plus /> New invoice
                  </Button>
                }
              />
            ) : filtered.length === 0 ? (
              <EmptyState
                title="No matching invoices"
                body="Try clearing your search, status filter, or ageing bucket."
                action={
                  <Button size="sm" variant="outline" onClick={clearFilters}>
                    Clear filters
                  </Button>
                }
              />
            ) : !isMobile ? (
              <div className="overflow-x-auto">
                  <table className="w-full min-w-[46rem] text-left">
                    <thead className="border-b text-xs uppercase tracking-wider text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">Number</th>
                        <th scope="col" className="px-3 py-2 font-medium" aria-sort={sortKey === "client" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground" onClick={() => toggleSort("client")}>
                            Client
                            {sortKey === "client" ? <SortIcon className="size-3" aria-hidden="true" /> : null}
                          </button>
                        </th>
                        <th scope="col" className="px-3 py-2 font-medium" aria-sort={sortKey === "due_date" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground" onClick={() => toggleSort("due_date")}>
                            Due
                            {sortKey === "due_date" ? <SortIcon className="size-3" aria-hidden="true" /> : null}
                          </button>
                        </th>
                        <th scope="col" className="px-3 py-2 font-medium" aria-sort={sortKey === "status" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground" onClick={() => toggleSort("status")}>
                            Status
                            {sortKey === "status" ? <SortIcon className="size-3" aria-hidden="true" /> : null}
                          </button>
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium" aria-sort={sortKey === "total" ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
                          <button type="button" className="inline-flex cursor-pointer items-center gap-1 hover:text-foreground" onClick={() => toggleSort("total")}>
                            Total
                            {sortKey === "total" ? <SortIcon className="size-3" aria-hidden="true" /> : null}
                          </button>
                        </th>
                        <th scope="col" className="px-3 py-2 text-right font-medium">Paid / Remaining</th>
                        <th scope="col" className="w-24 px-3 py-2 text-right font-medium"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {filtered.map((v) => {
                        const locked = v.invoice.status !== "draft";
                        const invCurrency = v.currency || workspaceCurrency;
                        return (
                          <tr key={v.invoice.id} className="hover:bg-accent/40 focus-within:bg-accent/40">
                            <td className="px-3 py-2.5 align-middle">
                              <Link
                                to="/app/invoices/$invoiceId"
                                params={{ invoiceId: v.invoice.id }}
                                className="inline-flex items-center gap-1.5 num font-medium hover:underline"
                              >
                                {v.invoice.number}
                                {locked ? <Lock className="size-3 text-muted-foreground" aria-label="Locked" /> : null}
                              </Link>
                              {summary.mixedCurrencies ? (
                                <span className="ml-1.5 text-[0.6875rem] uppercase text-muted-foreground">{invCurrency}</span>
                              ) : null}
                            </td>
                            <td className="px-3 py-2.5 align-middle">{v.client?.name ?? "Unknown client"}</td>
                            <td className="px-3 py-2.5 align-middle">
                              <div className="flex flex-col">
                                <span className="num text-sm text-foreground">{day(v.invoice.due_date)}</span>
                                <DueHint overdueDays={v.overdueDays} dueInDays={v.dueInDays} status={v.invoice.status} />
                              </div>
                            </td>
                            <td className="px-3 py-2.5 align-middle">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <InvoiceStatus view={v} />
                                {v.partlyPaid ? <PartlyPaidBadge /> : null}
                              </div>
                            </td>
                            <td className="num px-3 py-2.5 text-right align-middle font-medium">
                              {formatMinor(v.totalCents, invCurrency)}
                            </td>
                            <td className="num px-3 py-2.5 text-right align-middle">
                              {v.invoice.status === "paid" ? (
                                <span className="text-xs text-primary">Paid {formatMinor(v.paidCents, invCurrency)}</span>
                              ) : v.invoice.status === "void" ? (
                                <span className="text-xs text-muted-foreground">—</span>
                              ) : v.invoice.status === "draft" ? (
                                <span className="text-xs text-muted-foreground">Draft</span>
                              ) : v.partlyPaid ? (
                                <div className="flex flex-col items-end">
                                  <span className="text-xs text-muted-foreground">Paid {formatMinor(v.paidCents, invCurrency)}</span>
                                  <span className="font-medium text-foreground">Left {formatMinor(v.dueCents, invCurrency)}</span>
                                </div>
                              ) : (
                                <span className="text-foreground">{formatMinor(v.dueCents, invCurrency)} due</span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 text-right align-middle">
                              <div className="inline-flex items-center gap-1">
                                <Button asChild variant="ghost" size="xs">
                                  <Link to="/app/invoices/$invoiceId" params={{ invoiceId: v.invoice.id }}>
                                    Open
                                  </Link>
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  aria-label={`Download PDF for ${v.invoice.number}`}
                                  onClick={() => downloadPdf(v.invoice.id)}
                                >
                                  <Download />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
            ) : (
              <ul className="divide-y" aria-label="Invoices list">
                  {filtered.map((v) => {
                    const locked = v.invoice.status !== "draft";
                    const invCurrency = v.currency || workspaceCurrency;
                    return (
                      <li key={v.invoice.id} className="space-y-2.5 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <Link
                              to="/app/invoices/$invoiceId"
                              params={{ invoiceId: v.invoice.id }}
                              className="inline-flex items-center gap-1.5 num text-sm font-semibold hover:underline"
                            >
                              {v.invoice.number}
                              {locked ? <Lock className="size-3 text-muted-foreground" aria-label="Locked" /> : null}
                            </Link>
                            <p className="truncate text-sm text-muted-foreground">{v.client?.name ?? "Unknown client"}</p>
                          </div>
                          <div className="flex flex-wrap justify-end gap-1">
                            <InvoiceStatus view={v} />
                            {v.partlyPaid ? <PartlyPaidBadge /> : null}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
                          <div>
                            <span className="text-xs text-muted-foreground">Total </span>
                            <span className="num font-medium">{formatMinor(v.totalCents, invCurrency)}</span>
                          </div>
                          {v.partlyPaid ? (
                            <div className="flex items-baseline gap-3">
                              <span className="num text-xs text-muted-foreground">
                                Paid {formatMinor(v.paidCents, invCurrency)}
                              </span>
                              <span className="num font-semibold text-foreground">
                                Left {formatMinor(v.dueCents, invCurrency)}
                              </span>
                            </div>
                          ) : v.invoice.status === "sent" && v.dueCents > 0 ? (
                            <span className="num font-semibold text-foreground">
                              {formatMinor(v.dueCents, invCurrency)} due
                            </span>
                          ) : v.invoice.status === "paid" ? (
                            <span className="num text-xs text-primary">
                              Paid {formatMinor(v.paidCents, invCurrency)}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs text-muted-foreground">
                            <span className="num">Due {day(v.invoice.due_date)}</span>
                            <DueHint overdueDays={v.overdueDays} dueInDays={v.dueInDays} status={v.invoice.status} />
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Button asChild variant="outline" size="sm" className="min-h-9">
                              <Link to="/app/invoices/$invoiceId" params={{ invoiceId: v.invoice.id }}>
                                Open
                              </Link>
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="size-9"
                              aria-label={`Download PDF for ${v.invoice.number}`}
                              onClick={() => downloadPdf(v.invoice.id)}
                            >
                              <Download className="size-4" />
                            </Button>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
            )}
          </Panel>

          <Dialog open={newOpen} onOpenChange={setNewOpen}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>New invoice</DialogTitle>
                <DialogDescription>
                  Choose a client to create draft <span className="num font-medium text-foreground">{nextNumber}</span>. You can edit line items, tax, and dates before sending.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={createInvoice} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="new-inv-client">Client</Label>
                  <Select
                    value={newClientId}
                    onValueChange={(v) => {
                      setNewClientId(v);
                      setNewProjectId("__none__");
                      setNewClientError(null);
                    }}
                  >
                    <SelectTrigger id="new-inv-client" aria-invalid={Boolean(newClientError)}>
                      <SelectValue placeholder="Select a client..." />
                    </SelectTrigger>
                    <SelectContent>
                      {data.clients.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {newClientError ? (
                    <p role="alert" className="text-xs text-destructive">
                      {newClientError}
                    </p>
                  ) : null}
                </div>

                {newClientId && clientProjects.length > 0 ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="new-inv-project">Project (optional)</Label>
                    <Select value={newProjectId} onValueChange={setNewProjectId}>
                      <SelectTrigger id="new-inv-project">
                        <SelectValue placeholder="No project" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">No project</SelectItem>
                        {clientProjects.map((p) => (
                          <SelectItem key={p.id} value={p.id}>
                            {p.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                <DialogFooter className="gap-2 sm:gap-0">
                  <Button type="button" variant="outline" onClick={() => setNewOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit">Create draft</Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </Page>
  );
}
