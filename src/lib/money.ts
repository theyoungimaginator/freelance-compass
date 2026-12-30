/**
 * Integer minor-unit money math with currency code support (default USD).
 * Implements docs/SPEC.md section 5: money stored and calculated as integer minor units.
 */
import type { Invoice } from "./types";

export const SUPPORTED_CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "INR", "JPY", "SGD"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

const ZERO_DECIMAL = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);
const THREE_DECIMAL = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

export function currencyDecimals(currency = "USD"): number {
  const code = (currency || "USD").trim().toUpperCase();
  if (ZERO_DECIMAL.has(code)) return 0;
  if (THREE_DECIMAL.has(code)) return 3;
  return 2;
}

export function minorFactor(currency = "USD"): number {
  return 10 ** currencyDecimals(currency);
}

function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

/** Converts a major-unit amount (e.g. 12.34 USD) into integer minor units (e.g. 1234). */
export function toMinor(major: number, currency = "USD"): number {
  if (!Number.isFinite(major)) return 0;
  const factor = minorFactor(currency);
  // toPrecision(12) clears IEEE-754 representation artifacts like 19.99 * 100 = 1998.9999999999998.
  return normalizeZero(Math.round(Number((major * factor).toPrecision(12))));
}

/** Converts integer minor units back to a major-unit decimal number. */
export function fromMinor(minor: number, currency = "USD"): number {
  if (!Number.isFinite(minor)) return 0;
  return normalizeZero(Math.trunc(minor) / minorFactor(currency));
}

/** Safely sums integer minor-unit amounts. */
export function addMinor(...amounts: number[]): number {
  let total = 0;
  for (const a of amounts) {
    if (Number.isFinite(a)) total += Math.round(a);
  }
  return normalizeZero(total);
}

export function sumMinor(values: number[]): number {
  return addMinor(...values);
}

export function subMinor(a: number, b: number): number {
  return normalizeZero(Math.round(a) - Math.round(b));
}

/** Multiplies a minor-unit amount by a scalar (e.g. quantity) with half-away rounding. */
export function mulMinor(minor: number, multiplier: number): number {
  if (!Number.isFinite(minor) || !Number.isFinite(multiplier)) return 0;
  const raw = Number((Math.round(minor) * multiplier).toPrecision(12));
  const sign = raw < 0 ? -1 : 1;
  return normalizeZero(sign * Math.round(Math.abs(raw)));
}

/** Computes a rounded percentage (0-100+) of an integer minor-unit amount. */
export function pctOfMinor(minor: number, pct: number): number {
  if (!Number.isFinite(minor) || !Number.isFinite(pct)) return 0;
  const raw = Number(((Math.round(minor) * pct) / 100).toPrecision(12));
  const sign = raw < 0 ? -1 : 1;
  return normalizeZero(sign * Math.round(Math.abs(raw)));
}

export interface MinorLineItem {
  quantity: number;
  unit_price: number;
}

export interface InvoiceTotalsMinor {
  currency: string;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  dueMinor: number;
}

/** Calculates invoice totals in integer minor units from line items and payments. */
export function computeInvoiceTotalsMinor(
  items: MinorLineItem[],
  taxRatePct: number,
  paidAmountsMajor: number[],
  currency = "USD",
): InvoiceTotalsMinor {
  const code = (currency || "USD").toUpperCase();
  const subtotalMinor = addMinor(...items.map((item) => mulMinor(toMinor(item.unit_price, code), item.quantity)));
  const taxMinor = pctOfMinor(subtotalMinor, Math.max(0, taxRatePct));
  const totalMinor = addMinor(subtotalMinor, taxMinor);
  const paidMinor = addMinor(...paidAmountsMajor.map((p) => toMinor(p, code)));
  const dueMinor = Math.max(0, subMinor(totalMinor, paidMinor));
  return { currency: code, subtotalMinor, taxMinor, totalMinor, paidMinor, dueMinor };
}

export interface InvoiceMinorTotals {
  subtotalCents: number;
  discountCents: number;
  taxableCents: number;
  taxCents: number;
  lateFeeCents: number;
  totalCents: number;
  paidCents: number;
  dueCents: number;
}

export function computeInvoiceMinor(params: {
  items: { quantity: number; unitPriceCents: number }[];
  discountCents?: number | undefined;
  taxRatePct?: number | undefined;
  lateFeeCents?: number | undefined;
  paidCents?: number | undefined;
}): InvoiceMinorTotals {
  const subtotalCents = addMinor(...params.items.map((item) => mulMinor(item.unitPriceCents, item.quantity)));
  const discountCents = Math.max(0, Math.round(params.discountCents ?? 0));
  const taxableCents = Math.max(0, subMinor(subtotalCents, discountCents));
  const taxRate = Math.max(0, params.taxRatePct ?? 0);
  const taxCents = pctOfMinor(taxableCents, taxRate);
  const lateFeeCents = Math.max(0, Math.round(params.lateFeeCents ?? 0));
  const totalCents = addMinor(taxableCents, taxCents, lateFeeCents);
  const paidCents = Math.max(0, Math.round(params.paidCents ?? 0));
  const dueCents = Math.max(0, subMinor(totalCents, paidCents));
  return {
    subtotalCents,
    discountCents,
    taxableCents,
    taxCents,
    lateFeeCents,
    totalCents,
    paidCents,
    dueCents,
  };
}

/**
 * Scans all workspace invoice numbers (including void invoices so numbers are never reused)
 * and returns `${prefix}-${maxNum + 1}` (minimum 1001).
 */
export function nextInvoiceNumber(invoices: Pick<Invoice, "number">[], defaultPrefix = "INV"): string {
  let maxNum = 1000;
  let prefix = defaultPrefix;
  let highestPrefixedNum = -1;
  const existing = new Set<string>();

  for (const inv of invoices) {
    existing.add(inv.number);
    const match = inv.number.match(/^([A-Za-z][A-Za-z0-9]*)-(\d+)$/);
    if (match) {
      const num = Number(match[2]);
      if (Number.isFinite(num)) {
        if (num > maxNum) maxNum = num;
        if (num > highestPrefixedNum) {
          highestPrefixedNum = num;
          prefix = match[1] ?? defaultPrefix;
        }
      }
      continue;
    }
    const digits = inv.number.replace(/\D/g, "");
    const num = digits ? Number(digits) : 0;
    if (Number.isFinite(num) && num > maxNum) maxNum = num;
  }

  let next = maxNum + 1;
  let candidate = `${prefix}-${next}`;
  while (existing.has(candidate)) {
    next += 1;
    candidate = `${prefix}-${next}`;
  }
  return candidate;
}

const formatterCache = new Map<string, Intl.NumberFormat>();

function getFormatter(currency: string, maxFrac: number, minFrac: number): Intl.NumberFormat {
  const code = (currency || "USD").trim().toUpperCase() || "USD";
  const key = `${code}:${minFrac}:${maxFrac}`;
  let fmt = formatterCache.get(key);
  if (!fmt) {
    try {
      fmt = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: code,
        minimumFractionDigits: minFrac,
        maximumFractionDigits: maxFrac,
      });
    } catch {
      fmt = new Intl.NumberFormat("en-US", {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: minFrac,
        maximumFractionDigits: maxFrac,
      });
    }
    formatterCache.set(key, fmt);
  }
  return fmt;
}

/** Formats an integer minor-unit amount in the given currency (default USD). */
export function formatMinor(
  minor: number,
  currency = "USD",
  opts?: { decimals?: boolean; maximumFractionDigits?: number },
): string {
  const code = (currency || "USD").trim().toUpperCase() || "USD";
  const decimals = currencyDecimals(code);
  const showDecimals = opts?.decimals ?? true;
  const maxFrac = opts?.maximumFractionDigits ?? (showDecimals ? decimals : 0);
  const minFrac = Math.min(decimals, maxFrac);
  const major = fromMinor(minor, code);
  const rounded = maxFrac === 0 ? Math.round(major) : major;
  return getFormatter(code, maxFrac, minFrac).format(normalizeZero(rounded));
}

/** Convenience wrapper to format a major-unit number through minor-unit rounding. */
export function formatMajor(
  major: number,
  currency = "USD",
  opts?: { decimals?: boolean; maximumFractionDigits?: number },
): string {
  return formatMinor(toMinor(major, currency), currency, opts);
}
