// ClientRank CSV import — docs/SPEC.md sections 5 (CSV import with column mapping and undo) and 7.
// Pure RFC-4180 parser, column mapper, duplicate detector, and last-batch undo snapshot.
import type { Client, Invoice, ListTable } from "./types";

export const LAST_IMPORT_STORAGE_KEY = "clientrank.csv_import.last_batch.v1";

export type ImportEntity = "clients" | "invoices";

export interface ParsedCsv {
  headers: string[];
  rows: string[][];
}

/**
 * RFC-4180 CSV parser supporting BOM stripping, quoted fields, escaped quotes (""),
 * commas/newlines inside quotes, and CRLF/LF/CR line endings.
 */
export function parseCsv(raw: string): ParsedCsv {
  const text = raw.replace(/^\uFEFF/, "");
  if (!text.trim()) return { headers: [], rows: [] };

  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim() !== "")) records.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((cell) => cell.trim() !== "")) records.push(row);

  if (records.length === 0) return { headers: [], rows: [] };
  const headers = records[0]!.map((h, idx) => h.trim() || `Column ${idx + 1}`);
  const rows = records.slice(1).map((r) => headers.map((_, idx) => (r[idx] ?? "").trim()));
  return { headers, rows };
}

export interface TargetFieldDef {
  key: string;
  label: string;
  required?: boolean;
  aliases: string[];
}

export const CLIENT_FIELDS: readonly TargetFieldDef[] = [
  { key: "name", label: "Client name", required: true, aliases: ["client", "clientname", "name", "company", "organization", "account", "customer"] },
  { key: "contact_name", label: "Contact person", aliases: ["contact", "contactname", "person", "primarycontact", "fullname"] },
  { key: "email", label: "Email", aliases: ["email", "emailaddress", "contactemail", "billingemail"] },
  { key: "status", label: "Status", aliases: ["status", "state", "stage"] },
  { key: "notes", label: "Notes", aliases: ["notes", "note", "comments", "description"] },
  { key: "first_worked_on", label: "First worked on", aliases: ["firstworkedon", "startdate", "since", "created", "createdat"] },
  { key: "referrals", label: "Referrals", aliases: ["referrals", "referralcount", "referred"] },
] as const;

export const INVOICE_FIELDS: readonly TargetFieldDef[] = [
  { key: "number", label: "Invoice number", aliases: ["number", "invoicenumber", "invoice", "invoiceno", "invno", "id", "ref"] },
  { key: "client_name", label: "Client name", required: true, aliases: ["client", "clientname", "customer", "company", "organization", "billto"] },
  { key: "amount", label: "Amount", required: true, aliases: ["amount", "total", "invoicetotal", "subtotal", "value", "price", "balance"] },
  { key: "issue_date", label: "Issue date", aliases: ["issuedate", "issued", "date", "invoicedate", "sentdate", "created"] },
  { key: "due_date", label: "Due date", aliases: ["duedate", "due", "paymentdue", "deadline"] },
  { key: "paid_at", label: "Paid date", aliases: ["paidat", "paiddate", "paymentdate", "datepaid", "paidon"] },
  { key: "status", label: "Status", aliases: ["status", "state", "paymentstatus"] },
  { key: "tax_rate", label: "Tax %", aliases: ["taxrate", "taxpct", "taxpercent", "vat", "gst"] },
  { key: "notes", label: "Notes", aliases: ["notes", "note", "memo", "description", "summary"] },
] as const;

export function fieldsForEntity(entity: ImportEntity): readonly TargetFieldDef[] {
  return entity === "clients" ? CLIENT_FIELDS : INVOICE_FIELDS;
}

/** Maps target field key -> header column index (or -1 if unmapped). */
export type ColumnMapping = Record<string, number>;

function normHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function guessMapping(headers: string[], entity: ImportEntity): ColumnMapping {
  const fields = fieldsForEntity(entity);
  const used = new Set<number>();
  const mapping: ColumnMapping = {};
  const normalizedHeaders = headers.map(normHeader);

  // Pass 1: exact alias matches.
  for (const field of fields) {
    let found = -1;
    for (const alias of field.aliases) {
      const idx = normalizedHeaders.findIndex((h, i) => !used.has(i) && h === alias);
      if (idx !== -1) {
        found = idx;
        break;
      }
    }
    if (found !== -1) {
      mapping[field.key] = found;
      used.add(found);
    }
  }
  // Pass 2: substring matches for remaining unmapped fields.
  for (const field of fields) {
    if (mapping[field.key] !== undefined) continue;
    const idx = normalizedHeaders.findIndex(
      (h, i) => !used.has(i) && h.length >= 3 && field.aliases.some((alias) => h.includes(alias) || alias.includes(h)),
    );
    mapping[field.key] = idx;
    if (idx !== -1) used.add(idx);
  }
  return mapping;
}

function getCell(row: string[], idx: number | undefined): string {
  if (idx === undefined || idx < 0) return "";
  return (row[idx] ?? "").trim();
}

export function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function parseCsvNumber(raw: string): number | null {
  const cleaned = raw.replace(/[$€£,\s]/g, "").trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

export function normalizeIsoDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  // Already YYYY-MM-DD (or ISO timestamp)
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    const [, y, m, d] = iso;
    return `${y}-${m!.padStart(2, "0")}-${d!.padStart(2, "0")}`;
  }
  // MM/DD/YYYY or DD/MM/YYYY — assume US M/D/Y unless first token > 12
  const slash = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (slash) {
    const a = Number(slash[1]);
    const b = Number(slash[2]);
    const y = slash[3]!;
    const month = a > 12 ? b : a;
    const day = a > 12 ? a : b;
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  }
  return null;
}

export interface MappedClientRow {
  rowIndex: number;
  name: string;
  contact_name: string | null;
  email: string | null;
  status: Client["status"];
  notes: string | null;
  first_worked_on: string | null;
  referrals: number | null;
  error: string | null;
}

export interface MappedInvoiceRow {
  rowIndex: number;
  number: string;
  client_name: string;
  amount: number;
  issue_date: string;
  due_date: string;
  paid_at: string | null;
  status: Invoice["status"];
  tax_rate: number;
  notes: string | null;
  error: string | null;
}

function mapClientStatus(raw: string): Client["status"] {
  const s = raw.toLowerCase();
  if (s === "paused" || s === "inactive" || s === "hold") return "paused";
  if (s === "archived" || s === "past" || s === "closed") return "archived";
  return "active";
}

function mapInvoiceStatus(raw: string, paidAt: string | null): Invoice["status"] {
  const s = raw.toLowerCase();
  if (s === "paid" || s === "settled") return "paid";
  if (s === "void" || s === "cancelled" || s === "canceled") return "void";
  if (s === "draft" || s === "unsent") return "draft";
  if (s === "sent" || s === "open" || s === "unpaid" || s === "overdue") return "sent";
  return paidAt ? "paid" : "sent";
}

export function mapClientRows(parsed: ParsedCsv, mapping: ColumnMapping): MappedClientRow[] {
  return parsed.rows.map((row, rowIndex) => {
    const name = getCell(row, mapping["name"]).slice(0, 160);
    const contact = getCell(row, mapping["contact_name"]).slice(0, 160);
    const email = getCell(row, mapping["email"]).slice(0, 255);
    const status = mapClientStatus(getCell(row, mapping["status"]));
    const notes = getCell(row, mapping["notes"]);
    const firstRaw = getCell(row, mapping["first_worked_on"]);
    const first_worked_on = firstRaw ? normalizeIsoDate(firstRaw) : null;
    const refRaw = parseCsvNumber(getCell(row, mapping["referrals"]));
    const referrals = refRaw !== null && refRaw >= 0 ? Math.floor(refRaw) : null;
    const error = !name ? "Missing client name" : email && !email.includes("@") ? "Invalid email address" : null;
    return {
      rowIndex,
      name,
      contact_name: contact || null,
      email: email || null,
      status,
      notes: notes || null,
      first_worked_on,
      referrals,
      error,
    };
  });
}

export function mapInvoiceRows(parsed: ParsedCsv, mapping: ColumnMapping, fallbackDate: string): MappedInvoiceRow[] {
  return parsed.rows.map((row, rowIndex) => {
    const client_name = getCell(row, mapping["client_name"]).slice(0, 160);
    const rawNum = getCell(row, mapping["number"]).slice(0, 40);
    const number = rawNum || `IMP-${String(rowIndex + 1).padStart(3, "0")}`;
    const amountRaw = parseCsvNumber(getCell(row, mapping["amount"]));
    const issueRaw = getCell(row, mapping["issue_date"]);
    const dueRaw = getCell(row, mapping["due_date"]);
    const paidRaw = getCell(row, mapping["paid_at"]);
    const issue_date = (issueRaw ? normalizeIsoDate(issueRaw) : null) ?? fallbackDate;
    const due_date = (dueRaw ? normalizeIsoDate(dueRaw) : null) ?? issue_date;
    const paid_at = paidRaw ? normalizeIsoDate(paidRaw) : null;
    const status = mapInvoiceStatus(getCell(row, mapping["status"]), paid_at);
    const taxRaw = parseCsvNumber(getCell(row, mapping["tax_rate"]));
    const tax_rate = taxRaw !== null && taxRaw >= 0 && taxRaw <= 100 ? taxRaw : 0;
    const notes = getCell(row, mapping["notes"]);

    let error: string | null = null;
    if (!client_name) error = "Missing client name";
    else if (amountRaw === null || amountRaw < 0) error = "Invalid or missing amount";

    return {
      rowIndex,
      number,
      client_name,
      amount: amountRaw !== null && amountRaw >= 0 ? Math.round(amountRaw * 100) / 100 : 0,
      issue_date,
      due_date,
      paid_at: status === "paid" ? (paid_at ?? due_date) : paid_at,
      status,
      tax_rate,
      notes: notes || null,
      error,
    };
  });
}

export interface DuplicateCheckResult<T> {
  row: T;
  duplicateReason: string | null;
}

/**
 * Detects duplicate clients against existing workspace records and earlier rows in the same CSV.
 * Matches by normalized name OR normalized non-empty email.
 */
export function detectClientDuplicates(
  mapped: MappedClientRow[],
  existingClients: Pick<Client, "name" | "email">[],
): DuplicateCheckResult<MappedClientRow>[] {
  const seenNames = new Set(existingClients.map((c) => normalizeKey(c.name)));
  const seenEmails = new Set(
    existingClients.map((c) => c.email?.trim().toLowerCase() ?? "").filter(Boolean),
  );
  const fileNames = new Set<string>();
  const fileEmails = new Set<string>();

  return mapped.map((row) => {
    if (row.error) return { row, duplicateReason: null };
    const nameKey = normalizeKey(row.name);
    const emailKey = row.email?.trim().toLowerCase() ?? "";

    let duplicateReason: string | null = null;
    if (seenNames.has(nameKey)) duplicateReason = "Client name already exists";
    else if (emailKey && seenEmails.has(emailKey)) duplicateReason = "Email already exists";
    else if (fileNames.has(nameKey)) duplicateReason = "Duplicate name in CSV";
    else if (emailKey && fileEmails.has(emailKey)) duplicateReason = "Duplicate email in CSV";

    fileNames.add(nameKey);
    if (emailKey) fileEmails.add(emailKey);
    return { row, duplicateReason };
  });
}

/**
 * Detects duplicate invoices against existing workspace invoices and earlier rows in the same CSV.
 * Matches by normalized invoice number OR (client + issue date + amount).
 */
export function detectInvoiceDuplicates(
  mapped: MappedInvoiceRow[],
  existingInvoices: (Pick<Invoice, "number" | "client_id" | "issue_date"> & { total?: number })[],
  existingClients: Pick<Client, "id" | "name">[],
): DuplicateCheckResult<MappedInvoiceRow>[] {
  const clientNameById = new Map(existingClients.map((c) => [c.id, normalizeKey(c.name)]));
  const seenNumbers = new Set(existingInvoices.map((i) => normalizeKey(i.number)));
  const seenFingerprints = new Set(
    existingInvoices
      .filter((i) => i.total !== undefined)
      .map((i) => `${clientNameById.get(i.client_id) ?? i.client_id}|${i.issue_date}|${Math.round((i.total ?? 0) * 100)}`),
  );
  const fileNumbers = new Set<string>();
  const fileFingerprints = new Set<string>();

  return mapped.map((row) => {
    if (row.error) return { row, duplicateReason: null };
    const numKey = normalizeKey(row.number);
    const fp = `${normalizeKey(row.client_name)}|${row.issue_date}|${Math.round(row.amount * 100)}`;

    let duplicateReason: string | null = null;
    if (seenNumbers.has(numKey)) duplicateReason = "Invoice number already exists";
    else if (seenFingerprints.has(fp)) duplicateReason = "Matching client, date, and amount already exists";
    else if (fileNumbers.has(numKey)) duplicateReason = "Duplicate invoice number in CSV";
    else if (fileFingerprints.has(fp)) duplicateReason = "Duplicate invoice row in CSV";

    fileNumbers.add(numKey);
    fileFingerprints.add(fp);
    return { row, duplicateReason };
  });
}

// ---------------------------------------------------------------------------
// Last-import batch undo snapshot (localStorage fallback)
// ---------------------------------------------------------------------------

export interface ImportBatchSnapshot {
  id: string;
  entity: ImportEntity;
  importedAt: string;
  rowCount: number;
  label: string;
  createdIds: {
    payments: string[];
    invoice_items: string[];
    invoices: string[];
    clients: string[];
  };
}

function getStorage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function saveImportSnapshot(snapshot: ImportBatchSnapshot, storage: Storage | null = getStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(LAST_IMPORT_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota issues.
  }
}

export function loadImportSnapshot(storage: Storage | null = getStorage()): ImportBatchSnapshot | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(LAST_IMPORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ImportBatchSnapshot;
    if (!parsed || typeof parsed.id !== "string" || !parsed.createdIds) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function clearImportSnapshot(storage: Storage | null = getStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(LAST_IMPORT_STORAGE_KEY);
  } catch {
    // Ignore errors.
  }
}

/**
 * Deletes rows created by the last CSV import in foreign-key-safe order:
 * payments -> invoice_items -> invoices -> clients, then clears the snapshot.
 */
export function applyUndoSnapshot(
  snapshot: ImportBatchSnapshot,
  removeFn: (table: ListTable, id: string) => void,
  storage: Storage | null = getStorage(),
): number {
  let removed = 0;
  const order: Array<"payments" | "invoice_items" | "invoices" | "clients"> = [
    "payments",
    "invoice_items",
    "invoices",
    "clients",
  ];
  for (const table of order) {
    for (const id of snapshot.createdIds[table] ?? []) {
      removeFn(table, id);
      removed += 1;
    }
  }
  clearImportSnapshot(storage);
  return removed;
}
