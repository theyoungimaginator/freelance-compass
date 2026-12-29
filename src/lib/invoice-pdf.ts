/**
 * Invoice PDF / clean printable HTML export and sequential Void & Reissue helpers.
 * Implements docs/SPEC.md section 5: sent invoices are never edited directly — void and reissue.
 */
import { addDays } from "date-fns";
import { dayYear, isoDate } from "./format";
import { computeInvoiceTotalsMinor, formatMinor, mulMinor, toMinor } from "./money";
import type { Invoice, InvoiceItem } from "./types";

export interface InvoiceDocumentItem {
  description: string;
  quantity: number;
  unit_price: number;
}

export interface InvoiceDocumentInput {
  number: string;
  status: string;
  issue_date: string;
  due_date: string;
  notes: string | null;
  tax_rate: number;
  from_name: string;
  client_name: string;
  payment_link?: string | null;
  currency?: string;
  items: InvoiceDocumentItem[];
  paidAmounts?: number[];
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function statusLabel(status: string, dueMinor: number): string {
  if (status === "paid" || (status === "sent" && dueMinor <= 0)) return "Paid";
  if (status === "void") return "Void";
  if (status === "draft") return "Draft";
  return "Awaiting payment";
}

/** Generates a clean, self-contained, XSS-safe HTML invoice document ready for printing or Save as PDF. */
export function buildInvoiceHtml(input: InvoiceDocumentInput): string {
  const currency = (input.currency || "USD").toUpperCase();
  const totals = computeInvoiceTotalsMinor(input.items, input.tax_rate, input.paidAmounts ?? [], currency);
  const badge = statusLabel(input.status, totals.dueMinor);
  const safePayLink = input.payment_link && input.payment_link.startsWith("https://") ? input.payment_link : null;

  const rows = input.items
    .map((item) => {
      const unitMinor = toMinor(item.unit_price, currency);
      const lineMinor = mulMinor(unitMinor, item.quantity);
      return `<tr>
        <td>${escapeHtml(item.description || "—")}</td>
        <td class="num right">${escapeHtml(String(item.quantity))}</td>
        <td class="num right">${escapeHtml(formatMinor(unitMinor, currency))}</td>
        <td class="num right">${escapeHtml(formatMinor(lineMinor, currency))}</td>
      </tr>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Invoice ${escapeHtml(input.number)}</title>
  <style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 32px 24px;
      font-family: -apple-system, BlinkMacSystemFont, "IBM Plex Sans", "Segoe UI", sans-serif;
      font-size: 14px;
      line-height: 1.45;
      color: #1f242c;
      background: #ffffff;
    }
    .sheet {
      max-width: 720px;
      margin: 0 auto;
      border: 1px solid #e2e5e9;
      border-radius: 8px;
      overflow: hidden;
    }
    .header {
      display: flex;
      justify-content: space-between;
      gap: 24px;
      padding: 24px;
      border-bottom: 1px solid #e2e5e9;
    }
    .label {
      margin: 0 0 2px;
      font-size: 11px;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #5c6672;
    }
    .from-name { margin: 0 0 14px; font-size: 18px; font-weight: 600; }
    .client-name { margin: 0; font-size: 15px; font-weight: 500; }
    .meta { text-align: right; }
    .meta p { margin: 0 0 4px; color: #5c6672; }
    .meta .inv-num { font-size: 16px; font-weight: 600; color: #1f242c; margin-bottom: 6px; }
    .status {
      display: inline-block;
      margin-top: 8px;
      padding: 2px 8px;
      border-radius: 4px;
      border: 1px solid #0f766e;
      color: #0f766e;
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }
    .status.void { border-color: #9ca3af; color: #6b7280; }
    table { width: 100%; border-collapse: collapse; }
    th {
      text-align: left;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: #5c6672;
      font-weight: 600;
      padding: 10px 24px;
      border-bottom: 1px solid #e2e5e9;
    }
    td { padding: 12px 24px; border-bottom: 1px solid #f0f2f5; vertical-align: top; }
    .right { text-align: right; }
    .num { font-family: "IBM Plex Mono", ui-monospace, SFMono-Regular, monospace; font-variant-numeric: tabular-nums; }
    .totals {
      width: 280px;
      margin-left: auto;
      padding: 16px 24px 20px;
    }
    .totals-row { display: flex; justify-content: space-between; padding: 3px 0; color: #5c6672; }
    .totals-row.strong { color: #1f242c; font-weight: 600; padding-top: 8px; margin-top: 6px; border-top: 1px solid #e2e5e9; }
    .totals-row.due { color: #1f242c; font-size: 16px; font-weight: 700; padding-top: 6px; }
    .notes { border-top: 1px solid #e2e5e9; padding: 16px 24px; color: #5c6672; white-space: pre-wrap; }
    .pay { border-top: 1px solid #e2e5e9; padding: 14px 24px; font-size: 13px; color: #0f766e; }
    @media print {
      body { padding: 0; }
      .sheet { border: none; border-radius: 0; }
    }
  </style>
</head>
<body>
  <article class="sheet">
    <header class="header">
      <div>
        <p class="label">Invoice from</p>
        <h1 class="from-name">${escapeHtml(input.from_name)}</h1>
        <p class="label">Billed to</p>
        <p class="client-name">${escapeHtml(input.client_name)}</p>
      </div>
      <div class="meta">
        <p class="inv-num num">${escapeHtml(input.number)}</p>
        <p>Issued ${escapeHtml(dayYear(input.issue_date))}</p>
        <p>Due ${escapeHtml(dayYear(input.due_date))}</p>
        <span class="status ${input.status === "void" ? "void" : ""}">${escapeHtml(badge)}</span>
      </div>
    </header>
    <table>
      <thead>
        <tr>
          <th>Description</th>
          <th class="right">Qty</th>
          <th class="right">Price</th>
          <th class="right">Amount</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
    <div class="totals">
      ${
        input.tax_rate > 0
          ? `<div class="totals-row"><span>Subtotal</span><span class="num">${escapeHtml(formatMinor(totals.subtotalMinor, currency))}</span></div>
             <div class="totals-row"><span>Tax ${escapeHtml(String(input.tax_rate))}%</span><span class="num">${escapeHtml(formatMinor(totals.taxMinor, currency))}</span></div>`
          : ""
      }
      <div class="totals-row strong"><span>Total</span><span class="num">${escapeHtml(formatMinor(totals.totalMinor, currency))}</span></div>
      ${
        totals.paidMinor > 0
          ? `<div class="totals-row"><span>Paid</span><span class="num">${escapeHtml(formatMinor(totals.paidMinor, currency))}</span></div>`
          : ""
      }
      <div class="totals-row due"><span>Amount due</span><span class="num">${escapeHtml(formatMinor(totals.dueMinor, currency))}</span></div>
    </div>
    ${input.notes ? `<div class="notes">${escapeHtml(input.notes)}</div>` : ""}
    ${
      safePayLink && totals.dueMinor > 0 && input.status !== "void"
        ? `<div class="pay">Pay online: ${escapeHtml(safePayLink)}</div>`
        : ""
    }
  </article>
</body>
</html>`;
}

export function invoiceFilename(number: string, ext: "html" | "pdf" = "html"): string {
  const safe = number.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "") || "invoice";
  return `${safe}.${ext}`;
}

function toWinAnsiSafeText(value: string): string {
  const replaced = value
    .replaceAll("\r\n", "\n")
    .replaceAll("\r", "\n")
    .replaceAll("\t", "  ")
    .replaceAll("₹", "INR ")
    .replaceAll("€", "EUR ")
    .replaceAll("£", "GBP ")
    .replaceAll("¥", "JPY ")
    .replaceAll("\u2014", "-")
    .replaceAll("\u2013", "-")
    .replaceAll("\u2212", "-")
    .replaceAll("\u2022", "*")
    .replaceAll("\u00B7", "-")
    .replaceAll("\u2018", "'")
    .replaceAll("\u2019", "'")
    .replaceAll("\u201A", "'")
    .replaceAll("\u201C", '"')
    .replaceAll("\u201D", '"')
    .replaceAll("\u201E", '"')
    .replaceAll("\u2026", "...")
    .replaceAll("\u00D7", "x")
    .replaceAll("\u00A0", " ")
    .replaceAll("\u202F", " ")
    .replaceAll("\u2009", " ");

  let out = "";
  for (const ch of replaced) {
    const code = ch.charCodeAt(0);
    if (ch === "\n") {
      out += ch;
    } else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += ch;
    } else {
      const folded = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      if (folded.length > 0 && /^[\x20-\x7e\xa0-\xff]+$/.test(folded)) {
        out += folded;
      } else {
        out += "?";
      }
    }
  }
  return out;
}

function pdfStringBytes(text: string): number[] {
  const safe = toWinAnsiSafeText(text).replaceAll("\n", " ");
  const bytes: number[] = [0x28]; // '('
  for (let i = 0; i < safe.length; i++) {
    const code = safe.charCodeAt(i);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      bytes.push(0x5c, code); // escape '(', ')', '\'
    } else if (code >= 0x20 && code <= 0xff) {
      bytes.push(code);
    } else {
      bytes.push(0x3f); // '?'
    }
  }
  bytes.push(0x29); // ')'
  return bytes;
}

function estimateCharWidth(ch: string, bold: boolean): number {
  if (ch === " ") return 0.28;
  if ("ilIjtfr.,:;!'|".includes(ch)) return bold ? 0.32 : 0.29;
  if ("WMmwGOQ@%".includes(ch)) return bold ? 0.92 : 0.86;
  if (ch >= "0" && ch <= "9") return bold ? 0.58 : 0.56;
  if (ch >= "A" && ch <= "Z") return bold ? 0.72 : 0.67;
  return bold ? 0.56 : 0.52;
}

function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  const safe = toWinAnsiSafeText(text);
  let units = 0;
  for (let i = 0; i < safe.length; i++) {
    units += estimateCharWidth(safe[i]!, bold);
  }
  return units * fontSize;
}

function wrapPdfLines(text: string, maxWidth: number, fontSize: number, bold = false): string[] {
  const safe = toWinAnsiSafeText(text);
  const paragraphs = safe.split("\n");
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trimEnd();
    if (!trimmed) {
      lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      if (!word) continue;
      const candidate = current ? `${current} ${word}` : word;
      if (estimateTextWidth(candidate, fontSize, bold) <= maxWidth) {
        current = candidate;
        continue;
      }
      if (current) {
        lines.push(current);
        current = "";
      }
      if (estimateTextWidth(word, fontSize, bold) <= maxWidth) {
        current = word;
      } else {
        // Hard-wrap long unbroken tokens (e.g. URLs)
        let chunk = "";
        for (const ch of word) {
          if (estimateTextWidth(chunk + ch, fontSize, bold) > maxWidth && chunk) {
            lines.push(chunk);
            chunk = ch;
          } else {
            chunk += ch;
          }
        }
        current = chunk;
      }
    }
    if (current) lines.push(current);
  }

  return lines.length > 0 ? lines : [""];
}

class PdfPageBuilder {
  private ops: number[] = [];

  private pushAscii(s: string): void {
    for (let i = 0; i < s.length; i++) {
      this.ops.push(s.charCodeAt(i) & 0xff);
    }
  }

  setFillRgb(r: number, g: number, b: number): void {
    this.pushAscii(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg\n`);
  }

  setStrokeRgb(r: number, g: number, b: number): void {
    this.pushAscii(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG\n`);
  }

  drawLine(x1: number, y1: number, x2: number, y2: number, width = 0.75): void {
    this.pushAscii(`${width.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S\n`);
  }

  drawRectStroke(x: number, y: number, w: number, h: number, lineWidth = 0.75): void {
    this.pushAscii(`${lineWidth.toFixed(2)} w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S\n`);
  }

  drawText(x: number, y: number, text: string, opts?: { size?: number; bold?: boolean }): void {
    const size = opts?.size ?? 10;
    const font = opts?.bold ? "F2" : "F1";
    this.pushAscii(`BT /${font} ${size.toFixed(2)} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm `);
    for (const b of pdfStringBytes(text)) this.ops.push(b);
    this.pushAscii(" Tj ET\n");
  }

  drawTextRight(rightX: number, y: number, text: string, opts?: { size?: number; bold?: boolean }): void {
    const size = opts?.size ?? 10;
    const bold = opts?.bold ?? false;
    const w = estimateTextWidth(text, size, bold);
    this.drawText(Math.max(48, rightX - w), y, text, { size, bold });
  }

  toBytes(): Uint8Array {
    return new Uint8Array(this.ops);
  }
}

/**
 * Generates a real binary `%PDF-1.4` invoice document with Helvetica / Helvetica-Bold fonts,
 * WinAnsi-safe transliteration, and automatic multi-page pagination.
 */
export function generateInvoicePdfBytes(input: InvoiceDocumentInput): Uint8Array {
  const currency = (input.currency || "USD").toUpperCase();
  const totals = computeInvoiceTotalsMinor(input.items, input.tax_rate, input.paidAmounts ?? [], currency);
  const badge = statusLabel(input.status, totals.dueMinor).toUpperCase();
  const safePayLink = input.payment_link && input.payment_link.startsWith("https://") ? input.payment_link : null;

  const PAGE_W = 612;
  const PAGE_H = 792;
  const LEFT = 48;
  const RIGHT = 564;
  const CONTENT_W = RIGHT - LEFT;
  const TOP = 744;
  const BOTTOM = 56;

  const DARK: [number, number, number] = [0.12, 0.14, 0.17];
  const MUTED: [number, number, number] = [0.36, 0.4, 0.45];
  const ACCENT: [number, number, number] = [0.06, 0.46, 0.43];
  const RULE: [number, number, number] = [0.87, 0.89, 0.91];
  const SOFT_RULE: [number, number, number] = [0.93, 0.94, 0.95];

  const pages: PdfPageBuilder[] = [];
  let page = new PdfPageBuilder();
  pages.push(page);
  let y = TOP;

  const drawTableHeader = () => {
    page.setFillRgb(...MUTED);
    page.drawText(LEFT, y, "DESCRIPTION", { size: 8, bold: true });
    page.drawTextRight(372, y, "QTY", { size: 8, bold: true });
    page.drawTextRight(466, y, "PRICE", { size: 8, bold: true });
    page.drawTextRight(RIGHT, y, "AMOUNT", { size: 8, bold: true });
    y -= 7;
    page.setStrokeRgb(...RULE);
    page.drawLine(LEFT, y, RIGHT, y, 0.75);
    y -= 16;
  };

  const nextPage = (withTableHeader = false) => {
    page = new PdfPageBuilder();
    pages.push(page);
    y = TOP;
    page.setFillRgb(...MUTED);
    page.drawText(LEFT, y, `Invoice ${input.number} (continued)`, { size: 9, bold: true });
    y -= 10;
    page.setStrokeRgb(...RULE);
    page.drawLine(LEFT, y, RIGHT, y, 0.75);
    y -= 18;
    if (withTableHeader) drawTableHeader();
  };

  // --- Header (Page 1) ---
  let leftY = TOP;
  page.setFillRgb(...MUTED);
  page.drawText(LEFT, leftY, "INVOICE FROM", { size: 8, bold: true });
  leftY -= 16;

  page.setFillRgb(...DARK);
  for (const line of wrapPdfLines(input.from_name || "Workspace", 295, 15, true)) {
    page.drawText(LEFT, leftY, line, { size: 15, bold: true });
    leftY -= 18;
  }
  leftY -= 4;
  page.setFillRgb(...MUTED);
  page.drawText(LEFT, leftY, "BILLED TO", { size: 8, bold: true });
  leftY -= 14;
  page.setFillRgb(...DARK);
  for (const line of wrapPdfLines(input.client_name || "Client", 295, 11, true)) {
    page.drawText(LEFT, leftY, line, { size: 11, bold: true });
    leftY -= 14;
  }

  let rightY = TOP;
  page.setFillRgb(...DARK);
  page.drawTextRight(RIGHT, rightY, input.number, { size: 14, bold: true });
  rightY -= 17;
  page.setFillRgb(...MUTED);
  page.drawTextRight(RIGHT, rightY, `Issued ${dayYear(input.issue_date)}`, { size: 9.5 });
  rightY -= 14;
  page.drawTextRight(RIGHT, rightY, `Due ${dayYear(input.due_date)}`, { size: 9.5 });
  rightY -= 18;

  const badgeW = Math.max(54, estimateTextWidth(badge, 8, true) + 14);
  const badgeColor = input.status === "void" || input.status === "draft" ? MUTED : ACCENT;
  page.setStrokeRgb(...badgeColor);
  page.drawRectStroke(RIGHT - badgeW, rightY - 4, badgeW, 15, 0.75);
  page.setFillRgb(...badgeColor);
  page.drawTextRight(RIGHT - 7, rightY, badge, { size: 8, bold: true });
  rightY -= 12;

  y = Math.min(leftY, rightY) - 10;
  page.setStrokeRgb(...RULE);
  page.drawLine(LEFT, y, RIGHT, y, 1);
  y -= 20;

  // --- Line items table ---
  drawTableHeader();

  if (input.items.length === 0) {
    page.setFillRgb(...MUTED);
    page.drawText(LEFT, y, "No line items.", { size: 10 });
    y -= 20;
  } else {
    for (const item of input.items) {
      const descLines = wrapPdfLines(item.description || "-", 264, 10, false);
      const rowHeight = descLines.length * 14 + 10;
      if (y - rowHeight < BOTTOM) {
        nextPage(true);
      }
      const unitMinor = toMinor(item.unit_price, currency);
      const lineMinor = mulMinor(unitMinor, item.quantity);

      page.setFillRgb(...DARK);
      page.drawText(LEFT, y, descLines[0] ?? "-", { size: 10 });
      page.drawTextRight(372, y, String(item.quantity), { size: 10 });
      page.drawTextRight(466, y, formatMinor(unitMinor, currency), { size: 10 });
      page.drawTextRight(RIGHT, y, formatMinor(lineMinor, currency), { size: 10 });

      for (let i = 1; i < descLines.length; i++) {
        y -= 14;
        page.drawText(LEFT, y, descLines[i]!, { size: 10 });
      }
      y -= 8;
      page.setStrokeRgb(...SOFT_RULE);
      page.drawLine(LEFT, y, RIGHT, y, 0.5);
      y -= 15;
    }
  }

  // --- Totals block ---
  const totalsRows = (input.tax_rate > 0 ? 2 : 0) + 1 + (totals.paidMinor > 0 ? 1 : 0) + 1;
  const totalsHeight = totalsRows * 16 + 24;
  if (y - totalsHeight < BOTTOM) {
    nextPage(false);
  }
  y -= 4;
  const labelX = 350;

  if (input.tax_rate > 0) {
    page.setFillRgb(...MUTED);
    page.drawText(labelX, y, "Subtotal", { size: 9.5 });
    page.drawTextRight(RIGHT, y, formatMinor(totals.subtotalMinor, currency), { size: 9.5 });
    y -= 15;
    page.drawText(labelX, y, `Tax (${input.tax_rate}%)`, { size: 9.5 });
    page.drawTextRight(RIGHT, y, formatMinor(totals.taxMinor, currency), { size: 9.5 });
    y -= 15;
  }

  page.setStrokeRgb(...RULE);
  page.drawLine(labelX, y + 7, RIGHT, y + 7, 0.75);

  page.setFillRgb(...DARK);
  page.drawText(labelX, y - 4, "Total", { size: 10, bold: true });
  page.drawTextRight(RIGHT, y - 4, formatMinor(totals.totalMinor, currency), { size: 10, bold: true });
  y -= 20;

  if (totals.paidMinor > 0) {
    page.setFillRgb(...MUTED);
    page.drawText(labelX, y, "Paid", { size: 9.5 });
    page.drawTextRight(RIGHT, y, formatMinor(totals.paidMinor, currency), { size: 9.5 });
    y -= 16;
  }

  page.setFillRgb(...DARK);
  page.drawText(labelX, y, "Amount due", { size: 11.5, bold: true });
  page.drawTextRight(RIGHT, y, formatMinor(totals.dueMinor, currency), { size: 11.5, bold: true });
  y -= 24;

  // --- Notes ---
  const trimmedNotes = input.notes?.trim();
  if (trimmedNotes) {
    const noteLines = wrapPdfLines(trimmedNotes, CONTENT_W, 9.5, false);
    if (y - 34 < BOTTOM) nextPage(false);
    page.setStrokeRgb(...RULE);
    page.drawLine(LEFT, y + 8, RIGHT, y + 8, 0.75);
    y -= 6;
    page.setFillRgb(...MUTED);
    page.drawText(LEFT, y, "NOTES", { size: 8, bold: true });
    y -= 14;
    for (const line of noteLines) {
      if (y - 14 < BOTTOM) {
        nextPage(false);
        page.setFillRgb(...MUTED);
      }
      if (line) page.drawText(LEFT, y, line, { size: 9.5 });
      y -= 13;
    }
    y -= 8;
  }

  // --- Payment link ---
  if (safePayLink && totals.dueMinor > 0 && input.status !== "void") {
    const payLines = wrapPdfLines(`Pay online: ${safePayLink}`, CONTENT_W, 9.5, false);
    if (y - (payLines.length * 13 + 18) < BOTTOM) nextPage(false);
    page.setStrokeRgb(...RULE);
    page.drawLine(LEFT, y + 8, RIGHT, y + 8, 0.75);
    y -= 8;
    page.setFillRgb(...ACCENT);
    for (const line of payLines) {
      if (y - 13 < BOTTOM) {
        nextPage(false);
        page.setFillRgb(...ACCENT);
      }
      page.drawText(LEFT, y, line, { size: 9.5 });
      y -= 13;
    }
  }

  // Add subtle page numbers on every page
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i++) {
    const p = pages[i]!;
    p.setFillRgb(...MUTED);
    p.drawTextRight(RIGHT, 28, `Page ${i + 1} of ${totalPages}`, { size: 8 });
  }

  // --- Serialize PDF 1.4 binary ---
  const chunks: Uint8Array[] = [];
  let byteOffset = 0;
  const encoder = new TextEncoder();

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteOffset += bytes.length;
  };
  const pushAscii = (text: string) => {
    pushBytes(encoder.encode(text));
  };

  // PDF 1.4 header + binary marker
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const totalObjects = 4 + totalPages * 2;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);
  const pageIds = pages.map((_, idx) => 5 + idx * 2);

  // 1: Catalog
  offsets[1] = byteOffset;
  pushAscii("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  // 2: Pages
  offsets[2] = byteOffset;
  pushAscii(`2 0 obj\n<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${totalPages} >>\nendobj\n`);

  // 3: Helvetica
  offsets[3] = byteOffset;
  pushAscii("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n");

  // 4: Helvetica-Bold
  offsets[4] = byteOffset;
  pushAscii("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n");

  // Page & Content stream pairs
  for (let i = 0; i < totalPages; i++) {
    const pageObjId = 5 + i * 2;
    const contentObjId = pageObjId + 1;
    const streamBytes = pages[i]!.toBytes();

    offsets[pageObjId] = byteOffset;
    pushAscii(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`,
    );

    offsets[contentObjId] = byteOffset;
    pushAscii(`${contentObjId} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushAscii("\nendstream\nendobj\n");
  }

  const xrefOffset = byteOffset;
  pushAscii(`xref\n0 ${totalObjects + 1}\n`);
  pushAscii("0000000000 65535 f \n");
  for (let i = 1; i <= totalObjects; i++) {
    pushAscii(`${String(offsets[i]!).padStart(10, "0")} 00000 n \n`);
  }
  pushAscii(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(byteOffset);
  let pos = 0;
  for (const chunk of chunks) {
    out.set(chunk, pos);
    pos += chunk.length;
  }
  return out;
}

/** Downloads a real binary PDF invoice document. */
export function downloadInvoiceDocument(input: InvoiceDocumentInput): string {
  const bytes = generateInvoicePdfBytes(input);
  const filename = invoiceFilename(input.number, "pdf");
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy], { type: "application/pdf" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return filename;
}

/**
 * Computes the next sequential invoice number in a workspace, preserving the existing prefix.
 * Examples:
 * - ["NL-1044", "NL-1047"] => "NL-1048"
 * - ["INV-1001", "INV-1003"] => "INV-1004"
 * - [] => "INV-1001"
 */
export function nextSequentialInvoiceNumber(existingNumbers: string[], fallbackPrefix = "INV-"): string {
  let highest = 1000;
  let prefix = fallbackPrefix;
  let foundPrefixed = false;
  const taken = new Set(existingNumbers.map((n) => n.trim().toUpperCase()));

  for (const raw of existingNumbers) {
    const trimmed = raw.trim();
    const match = trimmed.match(/^(.*?)(\d+)$/);
    if (!match) continue;
    const p = match[1] || "";
    const num = Number(match[2]);
    if (!Number.isFinite(num)) continue;
    if (num > highest || (!foundPrefixed && num >= highest)) {
      highest = num;
      prefix = p || fallbackPrefix;
      foundPrefixed = true;
    }
  }

  let candidateNum = highest + 1;
  let candidate = `${prefix}${candidateNum}`;
  while (taken.has(candidate.toUpperCase())) {
    candidateNum += 1;
    candidate = `${prefix}${candidateNum}`;
  }
  return candidate;
}

export interface VoidAndReissuePlan {
  voidInvoiceId: string;
  voidChanges: { status: "void"; notes: string };
  newInvoice: Omit<Invoice, "id" | "workspace_id">;
  newItems: Omit<InvoiceItem, "id" | "workspace_id" | "invoice_id">[];
}

/**
 * Builds the atomic plan to void a sent invoice and reissue a new sequential draft replacement.
 */
export function planVoidAndReissue(
  original: Invoice,
  items: InvoiceItem[],
  existingNumbers: string[],
  now: Date = new Date(),
  newToken?: string,
  paidMinor = 0,
): VoidAndReissuePlan {
  if (original.status === "void") {
    throw new Error("Cannot reissue an invoice that is already void.");
  }
  if (original.status === "draft") {
    throw new Error("Draft invoices can be edited directly without voiding.");
  }
  if (original.status === "paid" || paidMinor > 0) {
    throw new Error("Paid or partially paid invoices cannot be voided.");
  }

  const nextNumber = nextSequentialInvoiceNumber(existingNumbers);
  const issueDate = isoDate(now);
  const originalDueGap = Math.max(
    7,
    Math.round((Date.parse(original.due_date) - Date.parse(original.issue_date)) / 86_400_000) || 14,
  );
  const dueDate = isoDate(addDays(now, originalDueGap));
  const reissueNote = `Reissued replacement for voided invoice ${original.number}.`;
  const voidNote = [original.notes?.trim(), `Voided on ${issueDate} and reissued as ${nextNumber}.`].filter(Boolean).join("\n");
  const newNotes = [original.notes?.trim(), reissueNote].filter(Boolean).join("\n");

  const token =
    newToken ??
    (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `reissue-${Date.now()}`);

  return {
    voidInvoiceId: original.id,
    voidChanges: { status: "void", notes: voidNote },
    newInvoice: {
      client_id: original.client_id,
      project_id: original.project_id,
      number: nextNumber,
      status: "draft",
      issue_date: issueDate,
      due_date: dueDate,
      paid_at: null,
      notes: newNotes,
      tax_rate: original.tax_rate,
      public_token: token,
    },
    newItems: items
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((item, position) => ({
        description: item.description,
        quantity: item.quantity,
        unit_price: item.unit_price,
        position,
      })),
  };
}
