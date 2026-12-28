import { format, parseISO } from "date-fns";

const usd0 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usd2 = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export const money = (n: number) => usd0.format(Math.round(n));
export const money2 = (n: number) => usd2.format(n);
export const hours = (n: number) => `${Math.round(n * 10) / 10}h`;
export const day = (iso: string | null) => (iso ? format(parseISO(iso), "MMM d") : "—");
export const dayYear = (iso: string | null) => (iso ? format(parseISO(iso), "MMM d, yyyy") : "—");
export const isoDate = (d: Date) => format(d, "yyyy-MM-dd");
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
