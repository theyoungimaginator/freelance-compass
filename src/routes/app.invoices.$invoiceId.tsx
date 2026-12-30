import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Ban, Copy, Download, ExternalLink, Lock, Mail, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, InvoiceStatus, Page, Panel, WorkspaceGate } from "@/components/bits";
import { CommitInput, toNumber } from "@/components/commit-input";
import { DepositAdvisorCard, HeadacheTaxNotice } from "@/components/invoice-advisors";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useInsights } from "@/hooks/use-insights";
import type { DepositRuleConfig } from "@/lib/advice";
import { averageDaysLateForInvoices, DEFAULT_DEPOSIT_SETTINGS, loadDepositSettings } from "@/lib/advisors";
import { day, dayYear, isoDate } from "@/lib/format";
import { downloadInvoiceDocument, planVoidAndReissue } from "@/lib/invoice-pdf";
import { updateLocalExt, useLocalExt } from "@/lib/local-ext";
import {
  addMinor,
  computeInvoiceTotalsMinor,
  currencyDecimals,
  formatMinor,
  fromMinor,
  mulMinor,
  toMinor,
} from "@/lib/money";
import { nextInvoiceStateAfterPayment, validatePaymentInput } from "@/lib/receivables";
import {
  buildReminderSchedule,
  DEFAULT_REMINDER_LADDER,
  formatReminderForClipboard,
  loadReminderLadder,
  saveReminderLadder,
  type ReminderStep,
} from "@/lib/reminders";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/invoices/$invoiceId")({
  head: () => ({ meta: [{ title: "Invoice · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <Editor data={data} />}</WorkspaceGate>,
});

function Editor({ data }: { data: WorkspaceData }) {
  const { invoiceId } = Route.useParams();
  const { invoices, ranked, now } = useInsights(data);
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

  return <InvoiceEditor data={data} view={view} ranked={ranked} now={now} />;
}

function PartlyPaidBadge() {
  return (
    <span className="inline-flex whitespace-nowrap rounded border border-warn/40 bg-warn/10 px-1.5 py-0.5 text-xs font-medium leading-none tabular-nums text-warn">
      Partly paid
    </span>
  );
}

function InvoiceEditor({
  data,
  view,
  ranked,
  now,
}: {
  data: WorkspaceData;
  view: ReturnType<typeof useInsights>["invoices"][number];
  ranked: ReturnType<typeof useInsights>["ranked"];
  now: Date;
}) {
  const db = useDb();
  const navigate = Route.useNavigate();
  const ext = useLocalExt(data.workspace.id);
  const inv = view.invoice;
  const invMeta = ext.invoiceMeta[inv.id];
  const currency = (invMeta?.currency || data.workspace.currency || "USD").toUpperCase();
  const decimals = currencyDecimals(currency);

  const [ladder, setLadder] = useState<ReminderStep[]>(() => DEFAULT_REMINDER_LADDER.map((s) => ({ ...s })));
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [editingStepId, setEditingStepId] = useState<string | null>(null);
  const [depositSettings, setDepositSettings] = useState(DEFAULT_DEPOSIT_SETTINGS);

  const [paymentOpen, setPaymentOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(() => isoDate(new Date()));
  const [payMethod, setPayMethod] = useState("Bank transfer");
  const [payReference, setPayReference] = useState("");
  const [allowOverpayment, setAllowOverpayment] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  useEffect(() => {
    setLadder(loadReminderLadder(data.workspace.id));
  }, [data.workspace.id]);

  useEffect(() => {
    setDepositSettings(loadDepositSettings());
  }, []);

  const items = data.invoice_items.filter((i) => i.invoice_id === inv.id).sort((a, z) => a.position - z.position);
  const invoicePayments = useMemo(
    () =>
      data.payments
        .filter((p) => p.invoice_id === inv.id)
        .slice()
        .sort((a, b) => a.paid_at.localeCompare(b.paid_at)),
    [data.payments, inv.id],
  );
  const paidAmounts = invoicePayments.map((p) => p.amount);
  const totals = computeInvoiceTotalsMinor(items, inv.tax_rate, paidAmounts, currency);
  const fmt = (minor: number) => formatMinor(minor, currency);
  const isPartlyPaid = inv.status === "sent" && totals.paidMinor > 0 && totals.dueMinor > 0;

  const voidedFromInvoice = invMeta?.voided_from_id
    ? data.invoices.find((i) => i.id === invMeta.voided_from_id) ?? null
    : null;
  const reissuedToInvoice = invMeta?.reissued_to_id
    ? data.invoices.find((i) => i.id === invMeta.reissued_to_id) ?? null
    : null;

  const clientView = ranked.find((c) => c.client.id === inv.client_id);
  const clientInvoices = data.invoices.filter((i) => i.client_id === inv.client_id);
  const avgLate = averageDaysLateForInvoices(clientInvoices, now);
  const depositRules: DepositRuleConfig = {
    keep: depositSettings.keep,
    improve: depositSettings.improve,
    raise: depositSettings.raise,
    let_go: depositSettings.let_go,
    none: depositSettings.none,
    latenessThresholdDays: depositSettings.lateThresholdDays,
    latenessBonusPct: depositSettings.lateAddPct,
  };
  const clientTier = clientView?.tier ?? { key: "none" as const, label: "Needs data" };

  // SPEC section 5: Sent invoices are never edited directly — void and reissue.
  const locked = inv.status !== "draft";
  const publicPath = `/i/${inv.public_token}`;

  const pausedByLeave = useMemo(() => {
    if (!ext.pauseRemindersDuringLeave) return false;
    const todayIso = isoDate(now);
    return data.leave_periods.some((lp) => {
      const start = typeof lp["starts_on"] === "string" ? lp["starts_on"].slice(0, 10) : "";
      const end = typeof lp["ends_on"] === "string" ? lp["ends_on"].slice(0, 10) : start;
      return Boolean(start && end && start <= todayIso && todayIso <= end);
    });
  }, [ext.pauseRemindersDuringLeave, data.leave_periods, now]);

  const schedule = useMemo(
    () =>
      buildReminderSchedule(
        ladder,
        { status: inv.status, due_date: inv.due_date, number: inv.number },
        {
          clientName: view.client?.contact_name || view.client?.name || "there",
          dueMinor: totals.dueMinor,
          currency,
          fromName: data.workspace.name,
          paymentLink: data.workspace.payment_link,
        },
        now,
        { pausedByLeave },
      ),
    [
      ladder,
      inv.status,
      inv.due_date,
      inv.number,
      view.client?.contact_name,
      view.client?.name,
      totals.dueMinor,
      currency,
      data.workspace.name,
      data.workspace.payment_link,
      now,
      pausedByLeave,
    ],
  );

  const paymentPreview = useMemo(() => {
    if (!paymentOpen) return null;
    return validatePaymentInput(payAmount, payDate, totals.dueMinor, currency, allowOverpayment);
  }, [paymentOpen, payAmount, payDate, totals.dueMinor, currency, allowOverpayment]);

  const openPaymentDialog = () => {
    const dueMajor = fromMinor(totals.dueMinor, currency);
    setPayAmount(dueMajor.toFixed(decimals));
    setPayDate(isoDate(new Date()));
    setPayMethod("Bank transfer");
    setPayReference("");
    setAllowOverpayment(false);
    setPayError(null);
    setPaymentOpen(true);
  };

  const submitPayment = (e: React.FormEvent) => {
    e.preventDefault();
    const result = validatePaymentInput(payAmount, payDate, totals.dueMinor, currency, allowOverpayment);
    if (!result.ok) {
      setPayError(result.error);
      return;
    }
    const methodLabel = [payMethod.trim() || "Manual", payReference.trim()].filter(Boolean).join(" · ");
    const inserted = db.insert("payments", {
      invoice_id: inv.id,
      amount: fromMinor(result.amountMinor, currency),
      paid_at: payDate,
      method: methodLabel,
    });
    updateLocalExt(data.workspace.id, (prev) => ({
      ...prev,
      paymentCents: {
        ...prev.paymentCents,
        [inserted.id]: { amount_cents: result.amountMinor, currency },
      },
    }));

    const newPaidMinor = addMinor(totals.paidMinor, result.amountMinor);
    const nextState = nextInvoiceStateAfterPayment(totals.totalMinor, newPaidMinor);
    if (nextState.status === "paid") {
      db.update("invoices", inv.id, { status: "paid", paid_at: payDate });
      toast.success(`Recorded ${fmt(result.amountMinor)} — invoice marked paid, reminders stopped`);
    } else {
      db.update("invoices", inv.id, { status: "sent", paid_at: null });
      toast.success(`Recorded partial payment of ${fmt(result.amountMinor)} — ${fmt(nextState.remainingMinor)} remaining`);
    }
    setPaymentOpen(false);
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${publicPath}`);
      toast.success("Public link copied");
    } catch {
      toast.error("Could not copy the link", { description: "Open the public page and copy its address instead." });
    }
  };

  const voidInvoiceOnly = () => {
    if (inv.status !== "sent" || totals.paidMinor > 0) {
      toast.error("Cannot void this invoice", {
        description: totals.paidMinor > 0 ? "Invoices with recorded payments cannot be voided." : "Only unpaid sent invoices can be voided.",
      });
      return;
    }
    const voidNote = [inv.notes?.trim(), `Voided on ${isoDate(new Date())}.`].filter(Boolean).join("\n");
    db.update("invoices", inv.id, { status: "void", notes: voidNote });
    toast.success(`Voided ${inv.number}`);
  };

  const voidAndReissue = () => {
    if (inv.status !== "sent" || totals.paidMinor > 0) {
      toast.error("Cannot void and reissue", {
        description: totals.paidMinor > 0 ? "Invoices with recorded payments cannot be voided." : "Only unpaid sent invoices can be voided and reissued.",
      });
      return;
    }
    try {
      const plan = planVoidAndReissue(
        inv,
        items,
        data.invoices.map((i) => i.number),
        new Date(),
        undefined,
        totals.paidMinor,
      );
      db.update("invoices", plan.voidInvoiceId, plan.voidChanges);
      const created = db.insert("invoices", plan.newInvoice);
      for (const item of plan.newItems) {
        db.insert("invoice_items", { invoice_id: created.id, ...item });
      }
      updateLocalExt(data.workspace.id, (prev) => ({
        ...prev,
        invoiceMeta: {
          ...prev.invoiceMeta,
          [plan.voidInvoiceId]: {
            currency: prev.invoiceMeta[plan.voidInvoiceId]?.currency ?? currency,
            discount_cents: prev.invoiceMeta[plan.voidInvoiceId]?.discount_cents ?? 0,
            late_fee_cents: prev.invoiceMeta[plan.voidInvoiceId]?.late_fee_cents ?? 0,
            reminders_enabled: false,
            voided_from_id: prev.invoiceMeta[plan.voidInvoiceId]?.voided_from_id ?? null,
            reissued_to_id: created.id,
          },
          [created.id]: {
            currency,
            discount_cents: prev.invoiceMeta[plan.voidInvoiceId]?.discount_cents ?? 0,
            late_fee_cents: 0,
            reminders_enabled: true,
            voided_from_id: plan.voidInvoiceId,
            reissued_to_id: null,
          },
        },
      }));
      toast.success(`Voided ${inv.number} and created ${created.number}`);
      void navigate({ to: "/app/invoices/$invoiceId", params: { invoiceId: created.id } });
    } catch (err) {
      toast.error("Could not void and reissue", { description: err instanceof Error ? err.message : "Unknown error" });
    }
  };

  const downloadPdf = () => {
    const filename = downloadInvoiceDocument({
      number: inv.number,
      status: inv.status,
      issue_date: inv.issue_date,
      due_date: inv.due_date,
      notes: inv.notes,
      tax_rate: inv.tax_rate,
      from_name: data.workspace.name,
      client_name: view.client?.name ?? "Client",
      payment_link: data.workspace.payment_link,
      currency,
      items,
      paidAmounts,
    });
    toast.success(`Downloaded ${filename}`);
  };

  const updateLadder = (next: ReminderStep[]) => {
    setLadder(next);
    saveReminderLadder(data.workspace.id, next);
  };

  const updateStep = (id: string, changes: Partial<ReminderStep>) => {
    updateLadder(ladder.map((s) => (s.id === id ? { ...s, ...changes } : s)));
  };

  const copyReminder = async (subject: string, body: string) => {
    try {
      await navigator.clipboard.writeText(formatReminderForClipboard({ subject, body }));
      toast.success("Reminder draft copied");
    } catch {
      toast.error("Could not copy email", { description: "Select and copy the preview text manually." });
    }
  };

  const activePreview =
    schedule.items.find((i) => i.step.id === selectedStepId) ?? schedule.next ?? schedule.items[0] ?? null;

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
          {isPartlyPaid ? <PartlyPaidBadge /> : null}
          {inv.status === "draft" ? (
            <Button size="sm" onClick={() => db.update("invoices", inv.id, { status: "sent" })} disabled={totals.subtotalMinor <= 0}>
              Mark as sent
            </Button>
          ) : null}
          {inv.status === "sent" && totals.dueMinor > 0 ? (
            <>
              <Button size="sm" onClick={openPaymentDialog}>
                Record payment
              </Button>
              {totals.paidMinor === 0 ? (
                <>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button size="sm" variant="outline">
                        <Ban /> Void invoice
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Void {inv.number}?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This marks {inv.number} as void and stops all reminders. The invoice number stays reserved in your history.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={voidInvoiceOnly}>Void invoice</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button size="sm" variant="outline">
                        <RotateCcw /> Void &amp; reissue
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Void {inv.number} and reissue?</AlertDialogTitle>
                        <AlertDialogDescription>
                          Sent invoices are locked for record accuracy. This marks {inv.number} as void and creates a new editable draft with the next sequential invoice number.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={voidAndReissue}>Void &amp; reissue</AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </>
              ) : null}
            </>
          ) : null}
          <Button size="sm" variant="outline" onClick={downloadPdf}>
            <Download /> Download PDF
          </Button>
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
        </div>

        {voidedFromInvoice ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/50 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              Reissued replacement for voided invoice{" "}
              <span className="num font-medium text-foreground">{voidedFromInvoice.number}</span>.
            </span>
            <Link
              to="/app/invoices/$invoiceId"
              params={{ invoiceId: voidedFromInvoice.id }}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              View voided invoice
            </Link>
          </div>
        ) : null}

        {reissuedToInvoice ? (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-secondary/50 px-3 py-2 text-xs">
            <span className="text-muted-foreground">
              This invoice was voided and reissued as{" "}
              <span className="num font-medium text-foreground">{reissuedToInvoice.number}</span>.
            </span>
            <Link
              to="/app/invoices/$invoiceId"
              params={{ invoiceId: reissuedToInvoice.id }}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              View reissued invoice
            </Link>
          </div>
        ) : null}

        {locked ? (
          <div role="status" className="flex items-center gap-2 rounded-lg border bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
            <Lock className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {inv.status === "paid" ? (
                <>This invoice is paid in full and locked for record accuracy.</>
              ) : inv.status === "void" ? (
                <>This invoice is void and locked. Its number stays reserved in your history.</>
              ) : totals.paidMinor > 0 ? (
                <>This sent invoice has recorded payments and is locked from direct editing or voiding.</>
              ) : (
                <>
                  This sent invoice is locked from direct editing. Use <strong className="font-medium text-foreground">Void invoice</strong> or{" "}
                  <strong className="font-medium text-foreground">Void &amp; reissue</strong> if you need to cancel or revise it.
                </>
              )}
            </span>
          </div>
        ) : null}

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

        <div className="space-y-2">
          <HeadacheTaxNotice
            clientName={view.client?.name}
            score={clientView?.score ?? null}
            multiplier={clientView?.multiplier ?? null}
            baseAmountCents={totals.subtotalMinor}
            currency={currency}
            onApply={
              !locked
                ? (mult) => {
                    for (const item of items) {
                      const nextPrice = fromMinor(Math.round(toMinor(item.unit_price, currency) * mult), currency);
                      db.update("invoice_items", item.id, { unit_price: nextPrice });
                    }
                    toast.success(`Applied ${mult.toFixed(2)}× Headache Tax suggestion to draft line items`);
                  }
                : undefined
            }
          />
          <DepositAdvisorCard
            tier={clientTier}
            avgDaysLate={avgLate}
            rules={depositRules}
            baseAmountCents={totals.totalMinor}
            currency={currency}
            onApply={
              !locked
                ? (pct) => {
                    const depositCents = Math.round((totals.totalMinor * pct) / 100);
                    const depositLine = `Deposit due upfront: ${pct}% (${formatMinor(depositCents, currency)}).`;
                    const existingLines = (inv.notes ?? "")
                      .split(/\r?\n/)
                      .map((l) => l.trimEnd())
                      .filter((l) => l.trim().length > 0 && !/^Deposit due upfront:/i.test(l.trim()));
                    const nextNotes = [...existingLines, depositLine].join("\n");
                    db.update("invoices", inv.id, { notes: nextNotes });
                    toast.success(`Added ${pct}% deposit note to draft invoice`);
                  }
                : undefined
            }
          />
        </div>

        <Panel title="Line items">
          <div className="space-y-2 p-3">
            {items.length === 0 ? <p className="text-muted-foreground">No lines yet. Add what you are billing for.</p> : null}
            {items.map((item, index) => {
              const lineMinor = mulMinor(toMinor(item.unit_price, currency), item.quantity);
              return (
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
                    <span className="num text-right">{fmt(lineMinor)}</span>
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove line ${index + 1}`} disabled={locked} onClick={() => db.remove("invoice_items", item.id)}>
                      <Trash2 />
                    </Button>
                  </div>
                </div>
              );
            })}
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
            <dd className="num text-right">{fmt(totals.subtotalMinor)}</dd>
            <dt className="flex items-center gap-2 text-muted-foreground">
              <label htmlFor="inv-tax">Tax %</label>
              <CommitInput id="inv-tax" type="number" min={0} max={100} step="any" value={inv.tax_rate} disabled={locked} className="h-7 w-16" onCommit={(v) => db.update("invoices", inv.id, { tax_rate: toNumber(v, inv.tax_rate, 100) })} />
            </dt>
            <dd className="num text-right">{fmt(totals.taxMinor)}</dd>
            <dt className="font-medium">Total</dt>
            <dd className="num text-right text-base font-medium">{fmt(totals.totalMinor)}</dd>
            {totals.paidMinor > 0 ? (
              <>
                <dt className="text-muted-foreground">Paid</dt>
                <dd className="num text-right text-primary">{fmt(totals.paidMinor)}</dd>
                <dt className="font-medium">Remaining</dt>
                <dd className="num text-right font-medium">{fmt(totals.dueMinor)}</dd>
              </>
            ) : null}
          </dl>
        </Panel>

        {inv.status !== "draft" || invoicePayments.length > 0 ? (
          <Panel
            title={`Payments (${invoicePayments.length})`}
            aside={
              inv.status === "sent" && totals.dueMinor > 0 ? (
                <button
                  type="button"
                  className="text-xs font-medium text-primary underline-offset-4 hover:underline"
                  onClick={openPaymentDialog}
                >
                  Record payment
                </button>
              ) : (
                <span className="num">{fmt(totals.paidMinor)} paid</span>
              )
            }
          >
            {invoicePayments.length === 0 ? (
              <p className="px-3 py-4 text-sm text-muted-foreground">
                No payments recorded yet. Remaining balance is <span className="num font-medium text-foreground">{fmt(totals.dueMinor)}</span>.
              </p>
            ) : (
              <ul className="divide-y">
                {invoicePayments.map((p) => {
                  const extPay = ext.paymentCents[p.id];
                  const payCurrency = (extPay?.currency || currency).toUpperCase();
                  const payMinor = extPay?.amount_cents ?? toMinor(p.amount, payCurrency);
                  return (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{p.method || "Manual payment"}</p>
                        <p className="num text-xs text-muted-foreground">{dayYear(p.paid_at)}</p>
                      </div>
                      <span className="num font-medium text-primary">{formatMinor(payMinor, payCurrency)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        ) : null}

        <Panel title="Note to client">
          <div className="p-3">
            <CommitInput aria-label="Note to client" placeholder="Payment terms, thanks, bank details" value={inv.notes ?? ""} maxLength={1000} disabled={locked} onCommit={(v) => db.update("invoices", inv.id, { notes: v.trim() || null })} />
          </div>
        </Panel>

        <Panel
          title="Polite reminder ladder"
          aside={
            <>
              <span className="text-[0.6875rem] text-muted-foreground">Draft preview only — email is not sent automatically</span>
              <button
                type="button"
                className="text-xs underline-offset-4 hover:underline"
                onClick={() => {
                  updateLadder(DEFAULT_REMINDER_LADDER.map((s) => ({ ...s })));
                  toast.success("Reminder templates reset to defaults");
                }}
              >
                Reset defaults
              </button>
            </>
          }
        >
          {!schedule.active && schedule.stoppedReason ? (
            <div className="border-b bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
              {schedule.stoppedReason}
            </div>
          ) : null}
          <ul className="divide-y">
            {schedule.items.map((item) => {
              const selected = activePreview?.step.id === item.step.id;
              const editing = editingStepId === item.step.id;
              const stateLabel =
                item.state === "stopped"
                  ? "Stopped"
                  : item.state === "disabled"
                    ? "Off"
                    : item.state === "due"
                      ? "Due today"
                      : item.state === "past"
                        ? "Ready to copy"
                        : "Upcoming";
              return (
                <li key={item.step.id} className={cn("space-y-2 px-3 py-2.5", selected && "bg-accent/30")}>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <Switch
                        checked={item.step.enabled}
                        onCheckedChange={(checked) => updateStep(item.step.id, { enabled: checked })}
                        aria-label={`Enable ${item.step.label}`}
                      />
                      <button
                        type="button"
                        className="text-left font-medium hover:underline"
                        onClick={() => setSelectedStepId(item.step.id)}
                      >
                        {item.step.label}
                      </button>
                      <span className="num text-xs text-muted-foreground">{day(item.scheduledDate)}</span>
                      <span
                        className={cn(
                          "rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium",
                          item.state === "due" || item.state === "past"
                            ? "border-warn/40 bg-warn/10 text-warn"
                            : item.state === "upcoming"
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-dashed text-muted-foreground",
                        )}
                      >
                        {stateLabel}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Button variant="ghost" size="xs" onClick={() => setEditingStepId(editing ? null : item.step.id)}>
                        {editing ? "Done" : "Edit"}
                      </Button>
                      <Button variant="outline" size="xs" onClick={() => void copyReminder(item.subject, item.body)}>
                        <Copy /> Copy draft
                      </Button>
                    </div>
                  </div>
                  {editing ? (
                    <div className="space-y-2 border-t pt-2">
                      <div className="grid gap-2 sm:grid-cols-[8rem_minmax(0,1fr)]">
                        <div className="space-y-1">
                          <Label htmlFor={`rm-off-${item.step.id}`}>Offset (days)</Label>
                          <CommitInput
                            id={`rm-off-${item.step.id}`}
                            type="number"
                            value={item.step.offsetDays}
                            onCommit={(v) => {
                              const parsed = Number(v);
                              if (Number.isFinite(parsed)) updateStep(item.step.id, { offsetDays: Math.round(parsed) });
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`rm-sub-${item.step.id}`}>Subject template</Label>
                          <CommitInput
                            id={`rm-sub-${item.step.id}`}
                            value={item.step.subjectTemplate}
                            onCommit={(v) => updateStep(item.step.id, { subjectTemplate: v })}
                          />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`rm-body-${item.step.id}`}>Body template</Label>
                        <Textarea
                          id={`rm-body-${item.step.id}`}
                          rows={4}
                          value={item.step.bodyTemplate}
                          onChange={(e) => updateStep(item.step.id, { bodyTemplate: e.target.value })}
                        />
                        <p className="text-[0.6875rem] text-muted-foreground">
                          Variables: {"{{client_name}}"}, {"{{invoice_number}}"}, {"{{amount_due}}"}, {"{{due_date}}"}, {"{{payment_line}}"}, {"{{from_name}}"}
                        </p>
                      </div>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {activePreview ? (
            <div className="space-y-1.5 border-t bg-secondary/25 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                  <Mail className="size-3.5" aria-hidden="true" />
                  Preview: {activePreview.step.label}
                </p>
                <span className="text-[0.6875rem] text-muted-foreground">
                  Draft preview only — email is not sent automatically. Auto-stops on payment.
                </span>
              </div>
              <p className="text-xs">
                <span className="text-muted-foreground">Subject: </span>
                <span className="font-medium">{activePreview.subject}</span>
              </p>
              <pre className="whitespace-pre-wrap font-sans text-xs text-muted-foreground">{activePreview.body}</pre>
            </div>
          ) : null}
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

        <Dialog open={paymentOpen} onOpenChange={setPaymentOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Record payment for {inv.number}</DialogTitle>
              <DialogDescription>
                Supports partial payments. Total <span className="num font-medium text-foreground">{fmt(totals.totalMinor)}</span>
                {totals.paidMinor > 0 ? (
                  <>
                    {" "}· Paid <span className="num font-medium text-foreground">{fmt(totals.paidMinor)}</span>
                  </>
                ) : null}{" "}
                · Remaining <span className="num font-medium text-foreground">{fmt(totals.dueMinor)}</span>.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={submitPayment} className="space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label htmlFor="pay-amount">Amount ({currency})</Label>
                  <div className="flex items-center gap-1.5">
                    {totals.dueMinor >= 2 ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          const half = Math.round(totals.dueMinor / 2);
                          setPayAmount(fromMinor(half, currency).toFixed(decimals));
                          setPayError(null);
                        }}
                      >
                        50%
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      onClick={() => {
                        setPayAmount(fromMinor(totals.dueMinor, currency).toFixed(decimals));
                        setPayError(null);
                      }}
                    >
                      Full balance
                    </Button>
                  </div>
                </div>
                <Input
                  id="pay-amount"
                  type="number"
                  min="0"
                  step={decimals === 0 ? "1" : decimals === 3 ? "0.001" : "0.01"}
                  value={payAmount}
                  onChange={(e) => {
                    setPayAmount(e.target.value);
                    setPayError(null);
                  }}
                  className="num"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="pay-date">Paid date</Label>
                  <Input
                    id="pay-date"
                    type="date"
                    value={payDate}
                    onChange={(e) => {
                      setPayDate(e.target.value);
                      setPayError(null);
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pay-method">Method</Label>
                  <Input
                    id="pay-method"
                    value={payMethod}
                    maxLength={60}
                    placeholder="Bank transfer, ACH, Check"
                    onChange={(e) => setPayMethod(e.target.value)}
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pay-ref">Reference / note (optional)</Label>
                <Input
                  id="pay-ref"
                  value={payReference}
                  maxLength={120}
                  placeholder="Transaction ID, check #, or note"
                  onChange={(e) => setPayReference(e.target.value)}
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={allowOverpayment}
                  onChange={(e) => {
                    setAllowOverpayment(e.target.checked);
                    setPayError(null);
                  }}
                  className="size-4 rounded border-input accent-primary"
                />
                Allow overpayment (exceeds remaining {fmt(totals.dueMinor)})
              </label>

              {payError ? (
                <p role="alert" className="text-xs text-destructive">
                  {payError}
                </p>
              ) : paymentPreview?.ok ? (
                <div role="status" className="rounded-md border bg-secondary/40 px-3 py-2 text-xs text-muted-foreground">
                  <p>
                    Remaining after this payment:{" "}
                    <span className="num font-medium text-foreground">{fmt(paymentPreview.remainingAfterMinor)}</span>
                  </p>
                  <p className="mt-0.5">
                    {paymentPreview.marksPaid
                      ? "This will mark the invoice as Paid and stop all reminders."
                      : "This invoice will stay Sent with a Partly paid badge. Reminders continue for the remaining balance."}
                  </p>
                </div>
              ) : null}

              <DialogFooter className="gap-2 sm:gap-0">
                <Button type="button" variant="outline" onClick={() => setPaymentOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">
                  Save payment
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>
    </Page>
  );
}
