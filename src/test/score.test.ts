import { describe, expect, it } from "vitest";
import { computeScore, tierFor, type Factors, type Weights } from "@/lib/score";
import { effectiveDeadline } from "@/lib/metrics";

const weights: Weights = { profit: 8, payment: 7, scope: 5, calm: 6, volume: 3, loyalty: 2 };

describe("client score", () => {
  it("is sum(weight x factor) / sum(weight)", () => {
    const factors: Factors = { profit: 100, payment: 50, scope: 80, calm: 40, volume: 60, loyalty: 20 };
    // (800 + 350 + 400 + 240 + 180 + 40) / 31
    expect(computeScore(factors, weights).score).toBeCloseTo(2010 / 31, 6);
  });

  it("leaves factors with no data out of both sums", () => {
    const factors: Factors = { profit: null, payment: null, scope: 100, calm: null, volume: null, loyalty: 30 };
    const result = computeScore(factors, weights);
    expect(result.score).toBeCloseTo((5 * 100 + 2 * 30) / 7, 6);
    expect(result.used).toBe(2);
  });

  it("has no score when no factor has data", () => {
    const factors: Factors = { profit: null, payment: null, scope: null, calm: null, volume: null, loyalty: null };
    expect(computeScore(factors, weights).score).toBeNull();
    expect(tierFor(null).label).toBe("Unrated");
  });
});

describe("waiting on client", () => {
  it("moves the deadline by the days spent waiting", () => {
    const now = new Date("2026-03-20T12:00:00");
    const periods = [
      { started_at: "2026-03-02T09:00:00", ended_at: "2026-03-05T09:00:00" },
      { started_at: "2026-03-18T09:00:00", ended_at: null },
    ];
    expect(effectiveDeadline("2026-04-01", periods, now)).toBe("2026-04-06");
    expect(effectiveDeadline("2026-04-01", [], now)).toBe("2026-04-01");
  });
});
