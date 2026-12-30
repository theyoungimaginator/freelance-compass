// CSV import dialog (clients or invoices) with column mapping, duplicate detection & undo.
// Docs/SPEC.md sections 5 & 7.
import { Upload, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  applyUndoSnapshot,
  detectClientDuplicates,
  detectInvoiceDuplicates,
  fieldsForEntity,
  guessMapping,
  loadImportSnapshot,
  mapClientRows,
  mapInvoiceRows,
  normalizeKey,
  parseCsv,
  saveImportSnapshot,
  type ColumnMapping,
  type ImportBatchSnapshot,
  type ImportEntity,
} from "@/lib/csv-import";
import { isoDate, money } from "@/lib/format";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";

const UNMAPPED = "__unmapped__";

const CLIENT_SAMPLE_CSV = `Client Name,Contact,Email,Status
Mossgate Hotels,Nadia Chen,nadia@mossgate.example,active
Paloma Bakery,Tomas Vega,tomas@paloma.example,active`;

const INVOICE_SAMPLE_CSV = `Invoice #,Client,Total,Issue Date,Due Date,Paid Date,Status
INV-9001,Mossgate Hotels,2400,2026-05-01,2026-05-15,2026-05-14,paid
INV-9002,Paloma Bakery,1500,2026-06-01,2026-06-15,,sent`;

export function CsvImportDialog({
  data,
  onImported,
  triggerVariant = "outline",
}: {
  data: WorkspaceData;
  onImported?: (snapshot: ImportBatchSnapshot) => void;
  triggerVariant?: "default" | "outline" | "ghost";
}) {
  const db = useDb();
  const [open, setOpen] = useState(false);
  const [entity, setEntity] = useState<ImportEntity>("clients");
  const [rawText, setRawText] = useState("");
  const [step, setStep] = useState<"input" | "map" | "review">("input");
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const parsed = useMemo(() => parseCsv(rawText), [rawText]);
  const targetFields = fieldsForEntity(entity);

  const reset = () => {
    setStep("input");
    setRawText("");
    setMapping({});
    setError(null);
    setSkipDuplicates(true);
  };

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2_000_000) {
      setError("Please choose a CSV file smaller than 2 MB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === "string" ? reader.result : "";
      setRawText(content);
      setError(null);
    };
    reader.onerror = () => setError("Could not read that file.");
    reader.readAsText(file);
  };

  const goToMap = () => {
    if (parsed.headers.length === 0 || parsed.rows.length === 0) {
      setError("Paste CSV text or upload a file with a header row and at least one data row.");
      return;
    }
    setError(null);
    setMapping(guessMapping(parsed.headers, entity));
    setStep("map");
  };

  const missingRequired = targetFields.filter((f) => f.required && (mapping[f.key] === undefined || mapping[f.key]! < 0));

  const clientPreview = useMemo(() => {
    if (entity !== "clients") return [];
    return detectClientDuplicates(mapClientRows(parsed, mapping), data.clients);
  }, [entity, parsed, mapping, data.clients]);

  const invoiceTotals = useMemo(() => {
    const sums = new Map<string, number>();
    for (const item of data.invoice_items) {
      sums.set(item.invoice_id, (sums.get(item.invoice_id) ?? 0) + item.quantity * item.unit_price);
    }
    return data.invoices.map((inv) => ({
      number: inv.number,
      client_id: inv.client_id,
      issue_date: inv.issue_date,
      total: (sums.get(inv.id) ?? 0) * (1 + inv.tax_rate / 100),
    }));
  }, [data.invoices, data.invoice_items]);

  const invoicePreview = useMemo(() => {
    if (entity !== "invoices") return [];
    return detectInvoiceDuplicates(mapInvoiceRows(parsed, mapping, isoDate(new Date())), invoiceTotals, data.clients);
  }, [entity, parsed, mapping, invoiceTotals, data.clients]);

  const previewRows = entity === "clients" ? clientPreview : invoicePreview;
  const invalidCount = previewRows.filter((r) => r.row.error !== null).length;
  const dupCount = previewRows.filter((r) => r.duplicateReason !== null).length;
  const readyCount = previewRows.filter((r) => r.row.error === null && (!skipDuplicates || !r.duplicateReason)).length;

  const commitImport = () => {
    const createdIds: ImportBatchSnapshot["createdIds"] = {
      payments: [],
      invoice_items: [],
      invoices: [],
      clients: [],
    };
    let importedRows = 0;

    if (entity === "clients") {
      for (const item of clientPreview) {
        if (item.row.error) continue;
        if (skipDuplicates && item.duplicateReason) continue;
        const created = db.insert("clients", {
          name: item.row.name,
          contact_name: item.row.contact_name,
          email: item.row.email,
          status: item.row.status,
          notes: item.row.notes,
          first_worked_on: item.row.first_worked_on ?? isoDate(new Date()),
          ...(item.row.referrals !== null ? { referrals: item.row.referrals } : {}),
        });
        createdIds.clients.push(created.id);
        importedRows += 1;
      }
    } else {
      const clientByName = new Map(data.clients.map((c) => [normalizeKey(c.name), c.id]));
      const usedNumbers = new Set(data.invoices.map((i) => normalizeKey(i.number)));
      for (const item of invoicePreview) {
        if (item.row.error) continue;
        if (skipDuplicates && item.duplicateReason) continue;
        const nameKey = normalizeKey(item.row.client_name);
        let clientId = clientByName.get(nameKey);
        if (!clientId) {
          const newClient = db.insert("clients", {
            name: item.row.client_name,
            contact_name: null,
            email: null,
            status: "active",
            notes: "Created during CSV invoice import",
            first_worked_on: item.row.issue_date,
          });
          clientId = newClient.id;
          clientByName.set(nameKey, clientId);
          createdIds.clients.push(clientId);
        }
        let invNumber = item.row.number;
        let suffix = 2;
        while (usedNumbers.has(normalizeKey(invNumber))) {
          invNumber = `${item.row.number}-${suffix}`.slice(0, 40);
          suffix += 1;
        }
        usedNumbers.add(normalizeKey(invNumber));

        const inv = db.insert("invoices", {
          client_id: clientId,
          project_id: null,
          number: invNumber,
          status: item.row.status,
          issue_date: item.row.issue_date,
          due_date: item.row.due_date,
          paid_at: item.row.paid_at,
          notes: item.row.notes,
          tax_rate: item.row.tax_rate,
          public_token: crypto.randomUUID(),
        });
        createdIds.invoices.push(inv.id);

        const itemRow = db.insert("invoice_items", {
          invoice_id: inv.id,
          description: item.row.notes?.slice(0, 160) || `Imported invoice ${invNumber}`,
          quantity: 1,
          unit_price: item.row.amount,
          position: 0,
        });
        createdIds.invoice_items.push(itemRow.id);

        const paidAmount = Math.round(item.row.amount * (1 + item.row.tax_rate / 100) * 100) / 100;
        if (item.row.status === "paid" && item.row.paid_at && item.row.amount > 0 && paidAmount > 0) {
          const pay = db.insert("payments", {
            invoice_id: inv.id,
            amount: paidAmount,
            paid_at: item.row.paid_at,
            method: "CSV import",
          });
          createdIds.payments.push(pay.id);
        }
        importedRows += 1;
      }
    }

    if (importedRows === 0) {
      toast.error("Nothing imported", { description: "No valid rows remained after filtering." });
      return;
    }

    const snapshot: ImportBatchSnapshot = {
      id: `imp-${Date.now()}`,
      entity,
      importedAt: new Date().toISOString(),
      rowCount: importedRows,
      label: `${importedRows} ${entity === "clients" ? (importedRows === 1 ? "client" : "clients") : importedRows === 1 ? "invoice" : "invoices"}`,
      createdIds,
    };
    saveImportSnapshot(snapshot);
    onImported?.(snapshot);
    toast.success(`Imported ${snapshot.label}`, {
      description: "You can undo this batch from the Clients page.",
    });
    setOpen(false);
    reset();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button variant={triggerVariant} size="sm">
          <Upload /> Import CSV
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Import from CSV</DialogTitle>
          <DialogDescription>
            Map columns, review duplicates, and undo the last batch anytime.
          </DialogDescription>
        </DialogHeader>

        {step === "input" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={entity === "clients" ? "default" : "outline"}
                onClick={() => setEntity("clients")}
              >
                Clients
              </Button>
              <Button
                type="button"
                size="sm"
                variant={entity === "invoices" ? "default" : "outline"}
                onClick={() => setEntity("invoices")}
              >
                Invoices
              </Button>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="ml-auto"
                onClick={() => setRawText(entity === "clients" ? CLIENT_SAMPLE_CSV : INVOICE_SAMPLE_CSV)}
              >
                Insert example
              </Button>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="csv-file">Upload CSV file</Label>
              <input
                id="csv-file"
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => handleFile(e.target.files?.[0])}
                className="block w-full rounded-md border bg-background px-3 py-1.5 text-sm file:mr-3 file:border-0 file:bg-transparent file:text-xs file:font-medium"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="csv-paste">Or paste CSV rows</Label>
              <Textarea
                id="csv-paste"
                rows={6}
                placeholder={entity === "clients" ? CLIENT_SAMPLE_CSV : INVOICE_SAMPLE_CSV}
                value={rawText}
                onChange={(e) => {
                  setRawText(e.target.value);
                  setError(null);
                }}
                className="font-mono text-xs"
              />
            </div>

            {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
            {parsed.rows.length > 0 ? (
              <p className="text-xs text-muted-foreground">
                Detected {parsed.headers.length} columns and {parsed.rows.length} data {parsed.rows.length === 1 ? "row" : "rows"}.
              </p>
            ) : null}
          </div>
        ) : null}

        {step === "map" ? (
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Match each ClientRank field to a column from your CSV.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              {targetFields.map((field) => {
                const value = mapping[field.key];
                return (
                  <div key={field.key} className="space-y-1">
                    <Label htmlFor={`map-${field.key}`} className="text-xs">
                      {field.label}
                      {field.required ? <span className="ml-1 text-destructive">*</span> : null}
                    </Label>
                    <Select
                      value={value !== undefined && value >= 0 ? String(value) : UNMAPPED}
                      onValueChange={(v) =>
                        setMapping((prev) => ({
                          ...prev,
                          [field.key]: v === UNMAPPED ? -1 : Number(v),
                        }))
                      }
                    >
                      <SelectTrigger id={`map-${field.key}`} className="h-8 text-xs">
                        <SelectValue placeholder="Skip" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={UNMAPPED}>— Skip —</SelectItem>
                        {parsed.headers.map((header, idx) => (
                          <SelectItem key={`${header}-${idx}`} value={String(idx)}>
                            {header}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
            {missingRequired.length > 0 ? (
              <p role="alert" className="text-xs text-destructive">
                Map required field(s): {missingRequired.map((f) => f.label).join(", ")}.
              </p>
            ) : null}
          </div>
        ) : null}

        {step === "review" ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-medium">{readyCount} ready to import</span>
                {dupCount > 0 ? <span className="text-warn">{dupCount} duplicate{dupCount === 1 ? "" : "s"}</span> : null}
                {invalidCount > 0 ? <span className="text-destructive">{invalidCount} invalid</span> : null}
              </div>
              <label className="flex items-center gap-2">
                <Checkbox
                  checked={skipDuplicates}
                  onCheckedChange={(c) => setSkipDuplicates(c === true)}
                />
                <span>Skip duplicates</span>
              </label>
            </div>

            <div className="max-h-64 overflow-auto rounded-md border">
              <table className="w-full min-w-[28rem] text-left text-xs">
                <thead className="sticky top-0 border-b bg-muted/60 text-muted-foreground">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Row</th>
                    <th className="px-2.5 py-1.5 font-medium">{entity === "clients" ? "Client" : "Invoice"}</th>
                    <th className="px-2.5 py-1.5 font-medium">{entity === "clients" ? "Email" : "Amount"}</th>
                    <th className="px-2.5 py-1.5 font-medium">Check</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {previewRows.slice(0, 50).map((item) => {
                    const skipped = item.row.error !== null || (skipDuplicates && item.duplicateReason !== null);
                    return (
                      <tr key={item.row.rowIndex} className={skipped ? "opacity-60" : undefined}>
                        <td className="num px-2.5 py-1.5 text-muted-foreground">{item.row.rowIndex + 1}</td>
                        <td className="px-2.5 py-1.5 font-medium">
                          {entity === "clients"
                            ? (item.row as (typeof clientPreview)[number]["row"]).name || "—"
                            : `${(item.row as (typeof invoicePreview)[number]["row"]).number} · ${(item.row as (typeof invoicePreview)[number]["row"]).client_name}`}
                        </td>
                        <td className="num px-2.5 py-1.5">
                          {entity === "clients"
                            ? (item.row as (typeof clientPreview)[number]["row"]).email ?? "—"
                            : money((item.row as (typeof invoicePreview)[number]["row"]).amount)}
                        </td>
                        <td className="px-2.5 py-1.5">
                          {item.row.error ? (
                            <span className="text-destructive">{item.row.error}</span>
                          ) : item.duplicateReason ? (
                            <span className="text-warn">{item.duplicateReason}</span>
                          ) : (
                            <span className="text-primary">Ready</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {previewRows.length > 50 ? (
              <p className="text-xs text-muted-foreground">Showing first 50 of {previewRows.length} rows.</p>
            ) : null}
          </div>
        ) : null}

        <DialogFooter className="gap-2 sm:justify-between">
          {step === "input" ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          ) : (
            <Button type="button" variant="ghost" size="sm" onClick={() => setStep(step === "review" ? "map" : "input")}>
              Back
            </Button>
          )}
          {step === "input" ? (
            <Button type="button" size="sm" onClick={goToMap}>
              Map columns
            </Button>
          ) : step === "map" ? (
            <Button type="button" size="sm" disabled={missingRequired.length > 0} onClick={() => setStep("review")}>
              Review rows
            </Button>
          ) : (
            <Button type="button" size="sm" disabled={readyCount === 0} onClick={commitImport}>
              Import {readyCount} {readyCount === 1 ? "row" : "rows"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Button to undo the most recent CSV import batch stored in localStorage. */
export function UndoLastImportButton({
  refreshKey = 0,
  onUndone,
}: {
  refreshKey?: number;
  onUndone?: () => void;
}) {
  const db = useDb();
  const [snapshot, setSnapshot] = useState<ImportBatchSnapshot | null>(null);

  useEffect(() => {
    setSnapshot(loadImportSnapshot());
  }, [refreshKey]);

  if (!snapshot) return null;

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      onClick={() => {
        const count = applyUndoSnapshot(snapshot, (table, id) => db.remove(table, id));
        setSnapshot(null);
        onUndone?.();
        toast.success(`Undid import (${snapshot.label})`, {
          description: `Removed ${count} created ${count === 1 ? "record" : "records"}.`,
        });
      }}
    >
      <Undo2 /> Undo last import ({snapshot.rowCount})
    </Button>
  );
}
