// ClientRank onboarding — docs/SPEC.md sections 4 (Presets) and 7 (Onboarding and migration).
// Handles 3-client localStorage carry-over before sign-up and the 3-question priority preset wizard.
import { isoDate } from "./format";
import { clamp, computeScore, DEFAULT_WEIGHTS, headacheMultiplier, tierFor, type Factors, type Weights } from "./score";
import type { Client, Interaction } from "./types";

export const DEMO_CLIENTS_STORAGE_KEY = "clientrank.onboarding.demo_clients.v1";
export const LEGACY_DEMO_CLIENTS_STORAGE_KEY = "clientrank.demo_clients.v1";
export const PRESET_STORAGE_KEY = "clientrank.onboarding.preset.v1";
export const WIZARD_DONE_KEY_PREFIX = "clientrank.onboarding.wizard_done.v1.";
export const MAX_DEMO_CLIENTS = 3;

export type PresetKey = "cash" | "peace" | "grow" | "balanced";

export interface PresetDefinition {
  key: PresetKey;
  label: string;
  summary: string;
  weights: Weights;
}

export const PRESETS: readonly PresetDefinition[] = [
  {
    key: "cash",
    label: "Cash now",
    summary: "Prioritizes profitable hourly rates and fast payment so cash stays healthy.",
    weights: {
      profit: 10,
      payment: 9,
      headache: 5,
      speed: 4,
      scope: 6,
      loyalty: 2,
      referrals: 1,
    },
  },
  {
    key: "peace",
    label: "Peace of mind",
    summary: "Prioritizes calm communication, clear scope boundaries, and fewer surprises.",
    weights: {
      profit: 5,
      payment: 6,
      headache: 10,
      speed: 4,
      scope: 9,
      loyalty: 3,
      referrals: 1,
    },
  },
  {
    key: "grow",
    label: "Grow revenue",
    summary: "Prioritizes high-rate repeat clients and people who send referrals your way.",
    weights: {
      profit: 9,
      payment: 5,
      headache: 5,
      speed: 3,
      scope: 4,
      loyalty: 8,
      referrals: 8,
    },
  },
  {
    key: "balanced",
    label: "Balanced",
    summary: "A steady default across profit, payment speed, headaches, scope, and loyalty.",
    weights: { ...DEFAULT_WEIGHTS },
  },
] as const;

export function getPreset(key: PresetKey): PresetDefinition {
  return PRESETS.find((p) => p.key === key) ?? PRESETS[3]!;
}

export interface PresetQuestionOption {
  value: string;
  label: string;
  detail: string;
  scores: Partial<Record<PresetKey, number>>;
}

export interface PresetQuestion {
  id: "pressure" | "frustration" | "goal";
  prompt: string;
  options: PresetQuestionOption[];
}

export const PRESET_QUESTIONS: readonly PresetQuestion[] = [
  {
    id: "pressure",
    prompt: "What matters most in your work over the next 90 days?",
    options: [
      {
        value: "cash",
        label: "Steady cash coming in on time",
        detail: "Late payers and low rates hurt most right now.",
        scores: { cash: 3, balanced: 1 },
      },
      {
        value: "calm",
        label: "Calmer weeks with fewer emergencies",
        detail: "Protect evenings and avoid stressful accounts.",
        scores: { peace: 3, balanced: 1 },
      },
      {
        value: "growth",
        label: "Bigger accounts and more referrals",
        detail: "Focus on clients who expand and introduce you.",
        scores: { grow: 3, balanced: 1 },
      },
      {
        value: "even",
        label: "A fair balance of all three",
        detail: "No single emergency—keep everything healthy.",
        scores: { balanced: 3 },
      },
    ],
  },
  {
    id: "frustration",
    prompt: "Which client habit drains you the fastest?",
    options: [
      {
        value: "late_pay",
        label: "Paying weeks past the due date",
        detail: "Chasing invoices slows everything down.",
        scores: { cash: 2 },
      },
      {
        value: "scope_headache",
        label: "Constant 'quick' extras and tense messages",
        detail: "Scope creep and headaches kill momentum.",
        scores: { peace: 2 },
      },
      {
        value: "one_off",
        label: "One-off jobs that never turn into repeat work",
        detail: "Too much time spent pitching new strangers.",
        scores: { grow: 2 },
      },
      {
        value: "mix",
        label: "A bit of everything",
        detail: "Weight every signal reasonably evenly.",
        scores: { balanced: 2 },
      },
    ],
  },
  {
    id: "goal",
    prompt: "If you had to replace one client next month, who goes first?",
    options: [
      {
        value: "low_rate",
        label: "The lowest-paying or slowest-paying client",
        detail: "Free up hours for work that pays your rate.",
        scores: { cash: 2 },
      },
      {
        value: "stress",
        label: "The client you dread getting an email from",
        detail: "Trade stress for sanity immediately.",
        scores: { peace: 2 },
      },
      {
        value: "dead_end",
        label: "The client with no repeat work or referrals ahead",
        detail: "Double down on long-term relationships.",
        scores: { grow: 2 },
      },
      {
        value: "lowest_overall",
        label: "Whoever scores lowest across the board",
        detail: "Let a balanced score make the call.",
        scores: { balanced: 2 },
      },
    ],
  },
] as const;

export type PresetAnswers = Partial<Record<PresetQuestion["id"], string>>;

/** Deterministic recommendation from the 3 onboarding answers. */
export function recommendPreset(answers: PresetAnswers): PresetDefinition {
  const tally: Record<PresetKey, number> = { cash: 0, peace: 0, grow: 0, balanced: 0 };
  for (const q of PRESET_QUESTIONS) {
    const picked = answers[q.id];
    const opt = q.options.find((o) => o.value === picked);
    if (!opt) continue;
    for (const [k, pts] of Object.entries(opt.scores) as [PresetKey, number][]) {
      tally[k] += pts;
    }
  }
  // Tie-break order favors balanced when no clear winner emerges.
  const order: PresetKey[] = ["balanced", "cash", "peace", "grow"];
  let best: PresetKey = "balanced";
  for (const key of order) {
    if (tally[key] > tally[best]) best = key;
  }
  return getPreset(best);
}

// ---------------------------------------------------------------------------
// 3-client localStorage demo before sign-up + carry-over on sign-up
// ---------------------------------------------------------------------------

export interface DemoClientEntry {
  id: string;
  name: string;
  contact_name: string | null;
  email: string | null;
  /** Optional rough effective hourly rate (used in the pre-signup score preview). */
  hourlyRate: number | null;
  /** Optional average days late (0–30+). */
  avgDaysLate: number | null;
  /** Optional headache rating (0 calm to 4 awful). */
  headacheLevel: number | null;
  createdAt: string;
}

export interface DemoClientInput {
  name: string;
  contact_name?: string | null;
  email?: string | null;
  hourlyRate?: number | null;
  avgDaysLate?: number | null;
  headacheLevel?: number | null;
}

function getStorage(): Storage | null {
  try {
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function normalizeName(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function loadDemoClients(storage: Storage | null = getStorage()): DemoClientEntry[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(DEMO_CLIENTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((r): r is DemoClientEntry => Boolean(r && typeof r.id === "string" && typeof r.name === "string" && r.name.trim()))
      .slice(0, MAX_DEMO_CLIENTS);
  } catch {
    return [];
  }
}

export function saveDemoClients(entries: DemoClientEntry[], storage: Storage | null = getStorage()): DemoClientEntry[] {
  const trimmed = entries.slice(0, MAX_DEMO_CLIENTS);
  if (storage) {
    try {
      storage.setItem(DEMO_CLIENTS_STORAGE_KEY, JSON.stringify(trimmed));
    } catch {
      // Ignore quota errors.
    }
  }
  return trimmed;
}

export function addDemoClient(
  input: DemoClientInput,
  storage: Storage | null = getStorage(),
): { ok: true; entry: DemoClientEntry; clients: DemoClientEntry[] } | { ok: false; error: string } {
  const name = input.name.trim().slice(0, 160);
  if (!name) return { ok: false, error: "Client name is required." };
  const existing = loadDemoClients(storage);
  if (existing.length >= MAX_DEMO_CLIENTS) {
    return { ok: false, error: `You can add up to ${MAX_DEMO_CLIENTS} clients before signing up.` };
  }
  if (existing.some((c) => normalizeName(c.name) === normalizeName(name))) {
    return { ok: false, error: `"${name}" is already in your list.` };
  }
  const cleanNum = (v: number | null | undefined, min: number, max: number): number | null => {
    if (v === null || v === undefined || !Number.isFinite(v)) return null;
    return clamp(v, min, max);
  };
  const entry: DemoClientEntry = {
    id: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name,
    contact_name: input.contact_name?.trim().slice(0, 160) || null,
    email: input.email?.trim().slice(0, 255) || null,
    hourlyRate: cleanNum(input.hourlyRate, 0, 10000),
    avgDaysLate: cleanNum(input.avgDaysLate, 0, 365),
    headacheLevel: cleanNum(input.headacheLevel, 0, 4),
    createdAt: new Date().toISOString(),
  };
  const next = saveDemoClients([...existing, entry], storage);
  return { ok: true, entry, clients: next };
}

export function removeDemoClient(id: string, storage: Storage | null = getStorage()): DemoClientEntry[] {
  const next = loadDemoClients(storage).filter((c) => c.id !== id);
  return saveDemoClients(next, storage);
}

export function clearDemoClients(storage: Storage | null = getStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(DEMO_CLIENTS_STORAGE_KEY);
    storage.removeItem(LEGACY_DEMO_CLIENTS_STORAGE_KEY);
  } catch {
    // Ignore errors.
  }
}

export interface ScoredDemoClient {
  entry: DemoClientEntry;
  factors: Factors;
  score: number | null;
  confidence: number;
  tier: ReturnType<typeof tierFor>;
  multiplier: number | null;
}

/** Scores pre-signup demo clients against the live weight sliders. */
export function scoreDemoClients(
  entries: DemoClientEntry[],
  weights: Weights,
  targetHourlyRate = 95,
): ScoredDemoClient[] {
  const scored = entries.map((entry) => {
    const factors: Factors = {
      profit: entry.hourlyRate !== null && targetHourlyRate > 0 ? clamp(50 * (entry.hourlyRate / targetHourlyRate)) : null,
      payment: entry.avgDaysLate !== null ? clamp(100 - 5 * entry.avgDaysLate) : null,
      headache: entry.headacheLevel !== null ? clamp(100 - 25 * entry.headacheLevel) : null,
      speed: null,
      scope: null,
      loyalty: null,
      referrals: null,
    };
    const result = computeScore(factors, weights);
    return {
      entry,
      factors,
      score: result.score,
      confidence: result.confidence,
      tier: tierFor(result.score, result.confidence),
      multiplier: headacheMultiplier(result.score),
    };
  });
  return scored.sort((a, z) => (z.score ?? -1) - (a.score ?? -1) || a.entry.name.localeCompare(z.entry.name));
}

export interface CarryOverClientPayload {
  client: Omit<Client, "id" | "workspace_id">;
  initialHeadache: Omit<Interaction, "id" | "workspace_id" | "client_id"> | null;
}

export interface CarryOverPlan {
  toInsert: CarryOverClientPayload[];
  skippedDuplicates: DemoClientEntry[];
}

/** Inserts carried-over clients and optional 0–4 baseline headache logs only (no fake financial records). */
export function applyCarryOverPlan(
  plan: CarryOverPlan,
  inserters: {
    insertClient: (client: CarryOverClientPayload["client"]) => { id: string };
    insertInteraction: (interaction: Omit<Interaction, "id" | "workspace_id">) => unknown;
  },
): number {
  for (const item of plan.toInsert) {
    const created = inserters.insertClient(item.client);
    if (item.initialHeadache) {
      inserters.insertInteraction({ ...item.initialHeadache, client_id: created.id });
    }
  }
  return plan.toInsert.length;
}

/** Builds duplicate-safe insert payloads for carrying localStorage demo clients into a workspace. */
export function buildCarryOverPayloads(
  demoClients: DemoClientEntry[],
  existingClients: Pick<Client, "name" | "email">[],
  today: Date = new Date(),
): CarryOverPlan {
  const existingNames = new Set(existingClients.map((c) => normalizeName(c.name)));
  const existingEmails = new Set(
    existingClients.map((c) => c.email?.trim().toLowerCase() ?? "").filter(Boolean),
  );
  const toInsert: CarryOverClientPayload[] = [];
  const skippedDuplicates: DemoClientEntry[] = [];
  const todayIso = isoDate(today);
  const nowIso = today.toISOString();

  for (const dc of demoClients) {
    const normName = normalizeName(dc.name);
    const normEmail = dc.email?.trim().toLowerCase() ?? "";
    if (existingNames.has(normName) || (normEmail && existingEmails.has(normEmail))) {
      skippedDuplicates.push(dc);
      continue;
    }
    existingNames.add(normName);
    if (normEmail) existingEmails.add(normEmail);

    const noteParts: string[] = ["Carried over from quick-start score preview"];
    if (dc.hourlyRate !== null) noteParts.push(`Est. rate: $${dc.hourlyRate}/h`);
    if (dc.avgDaysLate !== null) noteParts.push(`Typical lateness: ${dc.avgDaysLate}d`);

    const sev =
      dc.headacheLevel !== null && Number.isFinite(dc.headacheLevel)
        ? Math.min(4, Math.max(0, Math.round(dc.headacheLevel)))
        : null;

    toInsert.push({
      client: {
        name: dc.name.trim().slice(0, 160),
        contact_name: dc.contact_name,
        email: dc.email,
        status: "active",
        notes: noteParts.join(" · "),
        first_worked_on: todayIso,
      },
      initialHeadache:
        sev !== null
          ? {
              kind: "headache",
              label: sev === 0 ? "Calm baseline" : "Onboarding baseline",
              severity: sev,
              occurred_at: nowIso,
              note: "Logged during quick-start onboarding",
            }
          : null,
    });
  }

  return { toInsert, skippedDuplicates };
}

export function loadPresetChoice(storage: Storage | null = getStorage()): PresetKey | null {
  if (!storage) return null;
  try {
    const val = storage.getItem(PRESET_STORAGE_KEY);
    if (val === "cash" || val === "peace" || val === "grow" || val === "balanced") return val;
    return null;
  } catch {
    return null;
  }
}

export function savePresetChoice(key: PresetKey, storage: Storage | null = getStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(PRESET_STORAGE_KEY, key);
  } catch {
    // Ignore errors.
  }
}

export function isWizardCompleted(workspaceId: string, storage: Storage | null = getStorage()): boolean {
  if (!storage || !workspaceId) return false;
  try {
    return storage.getItem(`${WIZARD_DONE_KEY_PREFIX}${workspaceId}`) === "1";
  } catch {
    return false;
  }
}

export function markWizardCompleted(workspaceId: string, storage: Storage | null = getStorage()): void {
  if (!storage || !workspaceId) return;
  try {
    storage.setItem(`${WIZARD_DONE_KEY_PREFIX}${workspaceId}`, "1");
  } catch {
    // Ignore errors.
  }
}
