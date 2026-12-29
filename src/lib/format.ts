import { format, parseISO } from "date-fns";
import { formatMinor, toMinor } from "./money";

export const money = (n: number, currency = "USD") =>
  formatMinor(toMinor(n, currency), currency, { maximumFractionDigits: 0 });
export const money2 = (n: number, currency = "USD") => formatMinor(toMinor(n, currency), currency);
export const hours = (n: number) => `${Math.round(n * 10) / 10}h`;
export const day = (iso: string | null) => (iso ? format(parseISO(iso), "MMM d") : "—");
export const dayYear = (iso: string | null) => (iso ? format(parseISO(iso), "MMM d, yyyy") : "—");
export const isoDate = (d: Date) => format(d, "yyyy-MM-dd");
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
