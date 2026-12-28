import { describe, expect, it } from "vitest";
import { computeScore, headacheMultiplier, tierFor, type Factors, type Weights } from "@/lib/score";
import { effectiveDeadline, waitingDays } from "@/lib/metrics";

const specWeights: Weights = {
  profit: 8,
  payment: 6,
  headache: 10,
  speed: 3,
  scope: 5,
  loyalty: 2,
  referrals: 1,
};

describe("client score (SPEC section 4)", () => {
  it("matches the required SPEC section 4 example", () => {
    const factors: Factors = {
      profit: 80,
      payment: 50,
      headache: 25,
      speed: 70,
      scope: 40,
      loyalty: 60,
      referrals: 0,
    };
    const result = computeScore(factors, specWeights);
    // (8*80 + 6*50 + 10*25 + 3*70 + 5*40 + 2*60 + 1*0) / 35 = 1720 / 35 = 49.142857...
    expect(result.score).toBeCloseTo(1720 / 35, 6);
    expect(Math.round(result.score!)).toBe(49);
    expect(result.used).toBe(7);
    expect(result.confidence).toBeCloseTo(1, 6);
    expect(tierFor(result.score, result.confidence)).toEqual({ key: "raise", label: "Raise price" });
    expect(headacheMultiplier(result.score)?.toFixed(2)).toBe("1.11");
  });

  it("leaves factors with no data out of both sums and reports confidence", () => {
    const factors: Factors = {
      profit: null,
      payment: null,
      headache: null,
      speed: null,
      scope: 100,
      loyalty: 30,
      referrals: null,
    };
    const result = computeScore(factors, specWeights);
    expect(result.score).toBeCloseTo((5 * 100 + 2 * 30) / 7, 6);
    expect(result.used).toBe(2);
    expect(result.confidence).toBeCloseTo(7 / 35, 6);
    // Under 50% confidence -> "Not enough data", no tier
    expect(tierFor(result.score, result.confidence)).toEqual({ key: "none", label: "Not enough data" });
  });

  it("handles all weights zero", () => {
    const zero: Weights = { profit: 0, payment: 0, headache: 0, speed: 0, scope: 0, loyalty: 0, referrals: 0 };
    const factors: Factors = { profit: 80, payment: 80, headache: 80, speed: 80, scope: 80, loyalty: 80, referrals: 80 };
    const result = computeScore(factors, zero);
    expect(result.score).toBeNull();
    expect(result.allWeightsZero).toBe(true);
    expect(tierFor(result.score, result.confidence).label).toBe("Not enough data");
  });

  it("uses unrounded score boundaries for tiers (25, 50, 75)", () => {
    expect(tierFor(24.99, 1).label).toBe("Let go");
    expect(tierFor(25, 1).label).toBe("Raise price");
    expect(tierFor(49.99, 1).label).toBe("Raise price");
    expect(tierFor(50, 1).label).toBe("Improve");
    expect(tierFor(74.99, 1).label).toBe("Improve");
    expect(tierFor(75, 1).label).toBe("Keep and grow");
  });
});

describe("waiting on client (SPEC section 3a)", () => {
  it("matches the required SPEC test: due Fri 8th, wait Mon 4th to Wed 6th -> Tue 12th", () => {
    // May 2026: Mon 4, Tue 5, Wed 6, Thu 7, Fri 8, Sat 9, Sun 10, Mon 11, Tue 12
    const now = new Date("2026-05-10T12:00:00");
    const periods = [{ started_at: "2026-05-04T09:00:00", ended_at: "2026-05-06T17:00:00" }];
    expect(waitingDays(periods, now)).toBe(2);
    expect(effectiveDeadline("2026-05-08", periods, now)).toBe("2026-05-12");
    expect(effectiveDeadline("2026-05-08", [], now)).toBe("2026-05-08");
  });

  it("counts overlapping waits once and skips weekends", () => {
    const now = new Date("2026-05-15T12:00:00");
    const periods = [
      // Mon May 4 -> Thu May 7 (Mon, Tue, Wed = 3 workdays)
      { started_at: "2026-05-04T09:00:00", ended_at: "2026-05-07T09:00:00" },
      // Tue May 5 -> Mon May 11 (Tue, Wed, Thu, Fri = 4 workdays; Sat/Sun skipped)
      { started_at: "2026-05-05T09:00:00", ended_at: "2026-05-11T09:00:00" },
    ];
    // Union: Mon 4, Tue 5, Wed 6, Thu 7, Fri 8 = 5 workdays
    expect(waitingDays(periods, now)).toBe(5);
  });
});
