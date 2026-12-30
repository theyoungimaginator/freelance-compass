// Row types mirror supabase/migrations. Dates are ISO strings.
export interface Workspace {
  id: string;
  name: string;
  owner_id: string | null;
  currency: string;
  target_hourly_rate: number;
  payment_link: string | null;
  /** DB plan key. "agency" is displayed as "Studio" in UI. */
  plan: "free" | "solo" | "agency";
}
interface Base {
  id: string;
  workspace_id: string;
}
export interface Member extends Base {
  user_id: string | null;
  role: string;
  display_name: string | null;
  email: string | null;
}
export interface Client extends Base {
  name: string;
  contact_name: string | null;
  email: string | null;
  status: "active" | "paused" | "archived";
  notes: string | null;
  first_worked_on: string | null;
  referrals?: number | null;
}
export interface Project extends Base {
  client_id: string;
  name: string;
  status: "active" | "waiting" | "done";
  billing_type: "fixed" | "hourly";
  budget: number | null;
  hourly_rate: number | null;
  included_revisions: number;
  used_revisions: number;
  start_date: string | null;
  deadline: string | null;
  completed_at?: string | null;
  depends_on_project_id?: string | null;
}
export interface Task extends Base {
  project_id: string;
  title: string;
  done: boolean;
  estimate_hours: number;
  due_date: string | null;
  position: number;
  depends_on_task_id?: string | null;
}
export interface TimeEntry extends Base {
  project_id: string;
  task_id: string | null;
  user_id: string | null;
  started_at: string;
  ended_at: string | null;
  minutes: number;
  note: string | null;
  billable: boolean;
}
export interface Interaction extends Base {
  client_id: string;
  kind: "headache" | "note" | "email" | "call" | "meeting";
  label: string;
  /** Headache severity on a 0 (calm) to 4 (awful) scale, or null for non-headache interactions. */
  severity: number | null;
  occurred_at: string;
  note: string | null;
}
export interface ChangeRequest extends Base {
  project_id: string;
  title: string;
  status: "requested" | "quoted" | "approved" | "declined" | "absorbed";
  amount: number | null;
  requested_at: string;
}
export interface Invoice extends Base {
  client_id: string;
  project_id: string | null;
  number: string;
  status: "draft" | "sent" | "paid" | "void";
  issue_date: string;
  due_date: string;
  paid_at: string | null;
  notes: string | null;
  tax_rate: number;
  public_token: string;
}
export interface InvoiceItem extends Base {
  invoice_id: string;
  description: string;
  quantity: number;
  unit_price: number;
  position: number;
}
export interface Payment extends Base {
  invoice_id: string;
  amount: number;
  paid_at: string;
  method: string | null;
}
export interface ScoreSettings extends Base {
  w_profit: number;
  w_payment: number;
  w_scope: number;
  w_calm: number;
  w_volume: number;
  w_loyalty: number;
  w_headache?: number;
  w_speed?: number;
  w_referrals?: number;
}
export interface ScoreSnapshot extends Base {
  client_id: string;
  score: number;
  tier: string;
  taken_on: string;
}
export interface Deliverable extends Base {
  project_id: string;
  title: string;
  status: "pending" | "sent" | "approved";
  due_date: string | null;
  delivered_at: string | null;
}
export interface Lead extends Base {
  name: string;
  company: string | null;
  stage: "new" | "quote_due" | "quoted" | "won" | "lost";
  est_value: number | null;
  probability: number;
  expected_start: string | null;
  est_weeks: number | null;
  weekly_hours: number | null;
  note: string | null;
}
export interface WaitingPeriod extends Base {
  project_id: string;
  reason: string | null;
  started_at: string;
  ended_at: string | null;
}
export interface ForecastSettings extends Base {
  weekly_capacity_hours: number;
  low_week_threshold_hours: number;
}
export interface SalarySettings extends Base {
  monthly_salary: number;
  tax_rate_pct: number;
  monthly_expenses: number;
  buffer_balance: number;
  buffer_target_months: number;
}
export interface ReviewItem extends Base {
  week_start: string;
  kind: "chase" | "waiting" | "quote" | "low_week" | "reprice";
  ref_id: string;
  title: string;
  done: boolean;
}
export interface ContractReview extends Base {
  client_id: string | null;
  title: string;
  status: string;
  summary: string | null;
  created_at?: string;
}
export interface PaymentFee extends Base {
  payment_id?: string | null;
  provider: string;
  amount: number;
  incurred_on: string;
}
export interface Goal extends Base {
  kind: string;
  target_amount: number;
  period_start: string;
  period_end: string;
}
export interface LeavePeriod extends Base {
  label: string | null;
  starts_on: string;
  ends_on: string;
}
export interface CaseStudy extends Base {
  client_id: string | null;
  project_id: string | null;
  title: string;
  status: string;
  body: string | null;
  created_at?: string;
}
export type LooseRow = Base & Record<string, unknown>;

export interface WorkspaceData {
  mode: "demo" | "live";
  workspace: Workspace;
  member: Member;
  members: Member[];
  clients: Client[];
  projects: Project[];
  tasks: Task[];
  time_entries: TimeEntry[];
  interactions: Interaction[];
  change_requests: ChangeRequest[];
  invoices: Invoice[];
  invoice_items: InvoiceItem[];
  payments: Payment[];
  score_settings: ScoreSettings[];
  score_snapshots: ScoreSnapshot[];
  deliverables: Deliverable[];
  leads: Lead[];
  waiting_periods: WaitingPeriod[];
  forecast_settings: ForecastSettings[];
  salary_settings: SalarySettings[];
  contract_reviews: LooseRow[];
  payment_fees: LooseRow[];
  goals: LooseRow[];
  leave_periods: LooseRow[];
  case_studies: LooseRow[];
  review_items: ReviewItem[];
}

/** Workspace-scoped tables in an order that satisfies foreign keys on insert. */
export const LIST_TABLES = [
  "clients",
  "projects",
  "tasks",
  "time_entries",
  "interactions",
  "change_requests",
  "invoices",
  "invoice_items",
  "payments",
  "score_settings",
  "score_snapshots",
  "deliverables",
  "leads",
  "waiting_periods",
  "forecast_settings",
  "salary_settings",
  "contract_reviews",
  "payment_fees",
  "goals",
  "leave_periods",
  "case_studies",
  "review_items",
] as const;
export type ListTable = (typeof LIST_TABLES)[number];
export type RowOf<T extends ListTable> = WorkspaceData[T][number];
