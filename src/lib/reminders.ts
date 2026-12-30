/**
 * Polite invoice reminder ladder (docs/SPEC.md section 5).
 * Steps: before due, on due, +3, +7, +14 days.
 * Editable templates; auto-stops immediately on payment; preview & copy-to-clipboard text.
 */
import { addDays, parseISO } from "date-fns";
import { dayYear, isoDate } from "./format";
import { formatMinor } from "./money";
import type { Invoice } from "./types";

export interface ReminderStep {
  id: string;
  label: string;
  /** Offset relative to due_date in calendar days (negative = before due, 0 = on due, positive = overdue). */
  offsetDays: number;
  enabled: boolean;
  subjectTemplate: string;
  bodyTemplate: string;
}

export const DEFAULT_REMINDER_LADDER: ReminderStep[] = [
  {
    id: "before_due",
    label: "Before due (-3d)",
    offsetDays: -3,
    enabled: true,
    subjectTemplate: "Friendly heads-up: Invoice {{invoice_number}} due {{due_date}}",
    bodyTemplate:
      "Hi {{client_name}},\n\nJust a quick heads-up that invoice {{invoice_number}} for {{amount_due}} is coming due on {{due_date}}.\n\n{{payment_line}}Thanks so much!\n{{from_name}}",
  },
  {
    id: "on_due",
    label: "On due date",
    offsetDays: 0,
    enabled: true,
    subjectTemplate: "Invoice {{invoice_number}} is due today",
    bodyTemplate:
      "Hi {{client_name}},\n\nInvoice {{invoice_number}} for {{amount_due}} is due today ({{due_date}}). Let me know if you need anything else from my side to process payment.\n\n{{payment_line}}Best,\n{{from_name}}",
  },
  {
    id: "plus_3",
    label: "+3 days overdue",
    offsetDays: 3,
    enabled: true,
    subjectTemplate: "Gentle follow-up: Invoice {{invoice_number}}",
    bodyTemplate:
      "Hi {{client_name}},\n\nFollowing up gently on invoice {{invoice_number}} for {{amount_due}}, which was due on {{due_date}}. If payment is already on the way, please ignore this note.\n\n{{payment_line}}Best,\n{{from_name}}",
  },
  {
    id: "plus_7",
    label: "+7 days overdue",
    offsetDays: 7,
    enabled: true,
    subjectTemplate: "One week past due: Invoice {{invoice_number}}",
    bodyTemplate:
      "Hi {{client_name}},\n\nInvoice {{invoice_number}} for {{amount_due}} is now one week past its due date ({{due_date}}). Could you share an expected payment date when you have a moment?\n\n{{payment_line}}Thanks,\n{{from_name}}",
  },
  {
    id: "plus_14",
    label: "+14 days overdue",
    offsetDays: 14,
    enabled: true,
    subjectTemplate: "Checking in on overdue invoice {{invoice_number}}",
    bodyTemplate:
      "Hi {{client_name}},\n\nInvoice {{invoice_number}} for {{amount_due}} is now two weeks past due ({{due_date}}). Please let me know how we can clear this up quickly or if there is an issue with the invoice.\n\n{{payment_line}}Best,\n{{from_name}}",
  },
];

export interface ReminderRenderContext {
  invoiceNumber: string;
  clientName: string;
  dueDate: string;
  dueMinor: number;
  currency?: string;
  fromName: string;
  paymentLink?: string | null;
}

export interface RenderedReminder {
  step: ReminderStep;
  scheduledDate: string;
  state: "stopped" | "disabled" | "upcoming" | "due" | "past";
  subject: string;
  body: string;
}

/** Auto-stop guard: reminders run ONLY while an invoice is sent, has a positive balance due, and is not paused by leave. */
export function isReminderActive(status: Invoice["status"], dueMinor: number, pausedByLeave = false): boolean {
  return !pausedByLeave && status === "sent" && dueMinor > 0;
}

export function isOnLeaveOnDate(
  leavePeriods: readonly ({ starts_on: string; ends_on: string } | Record<string, unknown>)[],
  dayIso: string,
): boolean {
  return leavePeriods.some((lp) => {
    const startsOn = typeof lp["starts_on"] === "string" ? lp["starts_on"] : "";
    const endsOn = typeof lp["ends_on"] === "string" ? lp["ends_on"] : "";
    return Boolean(startsOn && endsOn) && startsOn <= dayIso && dayIso <= endsOn;
  });
}

function interpolate(template: string, ctx: ReminderRenderContext): string {
  const currency = (ctx.currency || "USD").toUpperCase();
  const trimmedLink = ctx.paymentLink?.trim() ?? "";
  const safePaymentLink = trimmedLink.startsWith("https://") ? trimmedLink : null;
  const paymentLine = safePaymentLink
    ? `You can view or pay online here: ${safePaymentLink}\n\n`
    : "";
  return template
    .replaceAll("{{client_name}}", ctx.clientName || "there")
    .replaceAll("{{invoice_number}}", ctx.invoiceNumber)
    .replaceAll("{{amount_due}}", formatMinor(ctx.dueMinor, currency))
    .replaceAll("{{due_date}}", dayYear(ctx.dueDate))
    .replaceAll("{{from_name}}", ctx.fromName)
    .replaceAll("{{payment_line}}", paymentLine)
    .replaceAll("{{payment_link}}", safePaymentLink ?? "");
}

export function buildReminderSchedule(
  steps: ReminderStep[],
  invoice: Pick<Invoice, "status" | "due_date" | "number">,
  ctx: Omit<ReminderRenderContext, "invoiceNumber" | "dueDate">,
  now: Date,
  options: { pausedByLeave?: boolean } = {},
): { active: boolean; stoppedReason: string | null; items: RenderedReminder[]; next: RenderedReminder | null } {
  const todayIso = isoDate(now);
  const pausedByLeave = Boolean(options.pausedByLeave);
  const active = isReminderActive(invoice.status, ctx.dueMinor, pausedByLeave);
  const stoppedReason =
    invoice.status === "paid" || (invoice.status === "sent" && ctx.dueMinor <= 0)
      ? "Stopped automatically because this invoice is paid."
      : invoice.status === "void"
        ? "Stopped automatically because this invoice is void."
        : invoice.status === "draft"
          ? "Reminders start once this invoice is marked as sent."
          : pausedByLeave
            ? "Reminders paused during scheduled leave."
            : null;

  const fullCtx: ReminderRenderContext = {
    ...ctx,
    invoiceNumber: invoice.number,
    dueDate: invoice.due_date,
  };

  const dueBase = parseISO(invoice.due_date);
  const items: RenderedReminder[] = steps
    .slice()
    .sort((a, b) => a.offsetDays - b.offsetDays)
    .map((step) => {
      const scheduledDate = isoDate(addDays(dueBase, step.offsetDays));
      let state: RenderedReminder["state"];
      if (!active) state = "stopped";
      else if (!step.enabled) state = "disabled";
      else if (scheduledDate === todayIso) state = "due";
      else if (scheduledDate < todayIso) state = "past";
      else state = "upcoming";
      return {
        step,
        scheduledDate,
        state,
        subject: interpolate(step.subjectTemplate, fullCtx),
        body: interpolate(step.bodyTemplate, fullCtx),
      };
    });

  const next = active ? (items.find((i) => i.state === "due" || i.state === "upcoming") ?? items.filter((i) => i.state === "past").at(-1) ?? null) : null;
  return { active, stoppedReason, items, next };
}

export function formatReminderForClipboard(rendered: Pick<RenderedReminder, "subject" | "body">): string {
  return `Subject: ${rendered.subject}\n\n${rendered.body}`;
}

const REMINDER_STORAGE_PREFIX = "clientrank:reminder-ladder:";

export function loadReminderLadder(workspaceId: string): ReminderStep[] {
  if (typeof window === "undefined") return DEFAULT_REMINDER_LADDER.map((s) => ({ ...s }));
  try {
    const raw = window.localStorage.getItem(`${REMINDER_STORAGE_PREFIX}${workspaceId}`);
    if (!raw) return DEFAULT_REMINDER_LADDER.map((s) => ({ ...s }));
    const parsed = JSON.parse(raw) as ReminderStep[];
    if (!Array.isArray(parsed) || parsed.length === 0) return DEFAULT_REMINDER_LADDER.map((s) => ({ ...s }));
    return parsed.map((s, idx) => ({
      id: typeof s.id === "string" ? s.id : `step-${idx}`,
      label: typeof s.label === "string" ? s.label : `Step ${idx + 1}`,
      offsetDays: typeof s.offsetDays === "number" && Number.isFinite(s.offsetDays) ? Math.round(s.offsetDays) : 0,
      enabled: Boolean(s.enabled),
      subjectTemplate: typeof s.subjectTemplate === "string" ? s.subjectTemplate : "",
      bodyTemplate: typeof s.bodyTemplate === "string" ? s.bodyTemplate : "",
    }));
  } catch {
    return DEFAULT_REMINDER_LADDER.map((s) => ({ ...s }));
  }
}

export function saveReminderLadder(workspaceId: string, steps: ReminderStep[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${REMINDER_STORAGE_PREFIX}${workspaceId}`, JSON.stringify(steps));
  } catch {
    // Ignore storage quota errors.
  }
}
