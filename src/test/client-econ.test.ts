import { describe, expect, it } from "vitest";
import {
  concentrationShare,
  countActiveFilters,
  DEFAULT_CLIENT_FILTERS,
  detectPreset,
  filterAndSortClients,
  scoreDriverAdvice,
  simulateClientScenario,
  validateClientForm,
} from "@/lib/client-econ";
import type { ClientView } from "@/lib/metrics";
import { DEFAULT_WEIGHTS, SCORE_PRESETS } from "@/lib/score";

function makeClientView(overrides: Partial<ClientView> & { id: string; name: string }): ClientView {
  const { id, name, ...rest } = overrides;
  return {
    client: {
      id,
      workspace_id: "ws-1",
      name,
      contact_name: null,
      email: null,
      status: "active",
      notes: null,
      first_worked_on: "2026-01-01",
    },
    factors: {
      profit: 80,
      payment: 80,
      headache: 80,
      speed: 80,
      scope: 80,
      loyalty: 80,
      referrals: 80,
    },
    hours: 10,
    revenue: 1000,
    paidRevenue: 1000,
    expenses: 0,
    avgDaysLate: 0,
    realRate: 100,
    owed: 0,
    overdue: 0,
    score: 80,
    used: 7,
    confidence: 1,
    allWeightsZero: false,
    multiplier: 1,
    tier: { key: "keep", label: "Grow" },
    rank: 1,
    trend: 0,
    history: [80],
    ...rest,
  };
}

describe("detectPreset", () => {
  it("identifies each built-in preset and returns custom when sliders diverge", () => {
    expect(detectPreset(SCORE_PRESETS.balanced.weights)).toBe("balanced");
    expect(detectPreset(SCORE_PRESETS.cash_now.weights)).toBe("cash_now");
    expect(detectPreset(SCORE_PRESETS.peace_of_mind.weights)).toBe("peace_of_mind");
    expect(detectPreset(SCORE_PRESETS.grow_revenue.weights)).toBe("grow_revenue");
    expect(detectPreset({ ...DEFAULT_WEIGHTS, profit: 9 })).toBe("custom");
  });
});

describe("filterAndSortClients", () => {
  const a = makeClientView({
    id: "c1",
    name: "Alpha Studio",
    rank: 1,
    score: 85,
    realRate: 120,
    owed: 0,
    overdue: 0,
    trend: 5,
    confidence: 1,
    tier: { key: "keep", label: "Grow" },
    client: {
      id: "c1",
      workspace_id: "ws-1",
      name: "Alpha Studio",
      contact_name: "Maya Lin",
      email: "maya@alpha.test",
      status: "active",
      notes: null,
      first_worked_on: "2026-01-01",
    },
  });
  const b = makeClientView({
    id: "c2",
    name: "Bravo LLC",
    rank: 2,
    score: 42,
    realRate: 60,
    owed: 2500,
    overdue: 1500,
    trend: -8,
    confidence: 0.8,
    tier: { key: "raise", label: "Reprice" },
    client: {
      id: "c2",
      workspace_id: "ws-1",
      name: "Bravo LLC",
      contact_name: "Devon Ross",
      email: "billing@bravo.test",
      status: "paused",
      notes: null,
      first_worked_on: "2026-02-01",
    },
  });
  const c = makeClientView({
    id: "c3",
    name: "Charlie Co",
    rank: 3,
    score: null,
    realRate: null,
    owed: 400,
    overdue: 0,
    trend: null,
    confidence: 0.3,
    tier: { key: "none", label: "Needs data" },
  });

  const openProjects = new Set(["c1"]);
  const list = [a, b, c];

  it("searches across name, contact, and email", () => {
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, search: "maya" }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c1"]);
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, search: "billing@bravo" }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c2"]);
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, search: "charlie" }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c3"]);
  });

  it("applies status, tier, overdue, open project, and low confidence filters", () => {
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, status: "paused" }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c2"]);
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, tier: "raise" }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c2"]);
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, hasOverdue: true }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c2"]);
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, hasOpenProject: true }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c1"]);
    expect(filterAndSortClients(list, { ...DEFAULT_CLIENT_FILTERS, lowConfidence: true }, { key: "rank", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c3"]);
    expect(countActiveFilters({ ...DEFAULT_CLIENT_FILTERS, status: "paused", hasOverdue: true, search: "b" })).toBe(3);
  });

  it("sorts columns and keeps nulls at the end", () => {
    expect(filterAndSortClients(list, DEFAULT_CLIENT_FILTERS, { key: "owed", direction: "desc" }, openProjects).map((v) => v.client.id)).toEqual(["c2", "c3", "c1"]);
    expect(filterAndSortClients(list, DEFAULT_CLIENT_FILTERS, { key: "realRate", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c2", "c1", "c3"]);
    expect(filterAndSortClients(list, DEFAULT_CLIENT_FILTERS, { key: "score", direction: "desc" }, openProjects).map((v) => v.client.id)).toEqual(["c1", "c2", "c3"]);
    expect(filterAndSortClients(list, DEFAULT_CLIENT_FILTERS, { key: "trend", direction: "asc" }, openProjects).map((v) => v.client.id)).toEqual(["c2", "c1", "c3"]);
    expect(filterAndSortClients(list, DEFAULT_CLIENT_FILTERS, { key: "client", direction: "desc" }, openProjects).map((v) => v.client.id)).toEqual(["c3", "c2", "c1"]);
  });
});

describe("scoreDriverAdvice", () => {
  it("picks the scored factor with the highest weighted point upside when confidence >= 50%", () => {
    const result = scoreDriverAdvice(
      { profit: 80, payment: 50, headache: 25, speed: 70, scope: 40, loyalty: 60, referrals: 0 },
      DEFAULT_WEIGHTS,
    );
    expect(result?.primary.kind).toBe("improve");
    expect(result?.primary.key).toBe("headache");
    // (100 - 25) * 10 / 35 = 21.428...
    expect(result?.primary.upsidePoints).toBeCloseTo(750 / 35, 4);
    expect(result?.secondary).toBeNull();
  });

  it("surfaces highest-weight missing factor first when confidence is below 50%", () => {
    const result = scoreDriverAdvice(
      { profit: null, payment: null, headache: null, speed: null, scope: 60, loyalty: 40, referrals: null },
      DEFAULT_WEIGHTS,
    );
    expect(result?.primary.kind).toBe("missing");
    expect(result?.primary.key).toBe("headache");
    expect(result?.secondary?.kind).toBe("improve");
    expect(result?.secondary?.key).toBe("scope");
  });

  it("returns null when all weights are zero", () => {
    const result = scoreDriverAdvice(
      { profit: 50, payment: 50, headache: 50, speed: 50, scope: 50, loyalty: 50, referrals: 50 },
      { profit: 0, payment: 0, headache: 0, speed: 0, scope: 0, loyalty: 0, referrals: 0 },
    );
    expect(result).toBeNull();
  });
});

describe("concentrationShare", () => {
  it("flags >40% of collected revenue and ignores zero total revenue", () => {
    expect(concentrationShare(0, 0)).toEqual({ sharePct: 0, isHighRisk: false });
    expect(concentrationShare(400, 1000)).toEqual({ sharePct: 40, isHighRisk: false });
    const high = concentrationShare(450, 1000);
    expect(high.sharePct).toBeCloseTo(45, 5);
    expect(high.isHighRisk).toBe(true);
  });
});

describe("simulateClientScenario", () => {
  it("calculates price increase revenue and real hourly rate deltas without side effects", () => {
    const sim = simulateClientScenario({
      paidRevenue: 4000,
      billedRevenue: 5000,
      hours: 40,
      expenses: 400,
      totalPaidRevenue: 10000,
      priceIncreasePct: 20,
      exitClient: false,
    });
    expect(sim.basis).toBe("paid");
    expect(sim.projectedRevenue).toBeCloseTo(4800, 2);
    expect(sim.revenueDelta).toBeCloseTo(800, 2);
    expect(sim.hoursDelta).toBe(0);
    expect(sim.currentRealRate).toBeCloseTo(90, 2);
    expect(sim.projectedRealRate).toBeCloseTo(110, 2);
    expect(sim.rateDelta).toBeCloseTo(20, 2);
  });

  it("calculates exit delta and freed hours, falling back to billed revenue if unpaid", () => {
    const sim = simulateClientScenario({
      paidRevenue: 0,
      billedRevenue: 3000,
      hours: 30,
      expenses: 0,
      totalPaidRevenue: 5000,
      priceIncreasePct: 15,
      exitClient: true,
    });
    expect(sim.basis).toBe("billed");
    expect(sim.projectedRevenue).toBe(0);
    expect(sim.revenueDelta).toBe(-3000);
    expect(sim.hoursDelta).toBe(-30);
    expect(sim.remainingWorkspacePaid).toBe(5000);
  });
});

describe("validateClientForm", () => {
  it("rejects empty name and malformed email, accepts valid input", () => {
    expect(validateClientForm({ name: "   ", email: "" }).ok).toBe(false);
    expect(validateClientForm({ name: "Acme", email: "not-an-email" }).emailError).toBeTruthy();
    expect(validateClientForm({ name: "  Acme  ", email: " hi@acme.test " })).toEqual({
      ok: true,
      cleanName: "Acme",
      cleanEmail: "hi@acme.test",
    });
  });
});
