import { describe, expect, it } from "vitest";
import {
  analyzeContractText,
  assessBurnout,
  buildCaseStudyDraft,
  calculateRouteFee,
  draftPriceRiseNotice,
  findCheapestRoute,
  planIncomeGoal,
  planVacation,
  publishCaseStudy,
  recordClientApproval,
  requestClientApproval,
  sanitizeContractFindings,
  simulatePriceRise,
  summarizePaymentFees,
  unpublishCaseStudy,
  verifyQuoteInSource,
  type ContractFlag,
  type FeeRoute,
} from "@/lib/tools";

describe("Fee Leak Finder (SPEC 3g)", () => {
  it("calculates route fees and picks the cheapest user-configured route", () => {
    const routes: FeeRoute[] = [
      {
        id: "r1",
        name: "Route A",
        platformPct: 1,
        platformFixed: 0,
        processorPct: 2.9,
        processorFixed: 0.3,
        transferFixed: 2,
        fxPct: 1,
      },
      {
        id: "r2",
        name: "Route B",
        platformPct: 0,
        platformFixed: 0,
        processorPct: 0.5,
        processorFixed: 0,
        transferFixed: 15,
        fxPct: 0.5,
      },
    ];

    const a = calculateRouteFee(routes[0]!, 2000);
    // 20 + 58.3 + 2 + 20 = 100.3
    expect(a.totalFee).toBe(100.3);
    expect(a.netAmount).toBe(1899.7);
    expect(a.effectivePct).toBeCloseTo(5.02, 2);

    const comparison = findCheapestRoute(routes, 2000);
    // Route B: 10 + 15 + 10 = 35
    expect(comparison.cheapest?.routeId).toBe("r2");
    expect(comparison.cheapest?.totalFee).toBe(35);
    expect(comparison.savingsVsWorst).toBe(65.3);

    // For a small amount ($100), Route A (1 + 3.2 + 2 + 1 = 7.2) beats Route B (0.5 + 15 + 0.5 = 16)
    const small = findCheapestRoute(routes, 100);
    expect(small.cheapest?.routeId).toBe("r1");
    expect(small.cheapest?.totalFee).toBe(7.2);
  });

  it("summarizes fees lost by month and by client", () => {
    const summary = summarizePaymentFees(
      [
        { id: "f1", provider: "Processor", amount: 50, incurredOn: "2026-04-10", paymentId: "p1" },
        { id: "f2", provider: "Wire", amount: 25, incurredOn: "2026-04-22", clientId: "c2" },
        { id: "f3", provider: "Processor", amount: 45, incurredOn: "2026-03-15", paymentId: "p1" },
      ],
      [
        { id: "c1", name: "Acme" },
        { id: "c2", name: "Beta" },
      ],
      [{ id: "p1", invoice_id: "i1" }],
      [{ id: "i1", client_id: "c1" }],
    );

    expect(summary.totalLost).toBe(120);
    expect(summary.avgMonthlyLost).toBe(60);
    expect(summary.lostByMonth[0]).toEqual({ month: "2026-04", total: 75, count: 2 });
    expect(summary.lostByMonth[1]).toEqual({ month: "2026-03", total: 45, count: 1 });
    expect(summary.lostByClient[0]).toEqual({
      clientId: "c1",
      clientName: "Acme",
      total: 95,
      count: 2,
    });
    expect(summary.lostByClient[1]).toEqual({
      clientId: "c2",
      clientName: "Beta",
      total: 25,
      count: 1,
    });
  });
});

describe("Income Goal Planner (SPEC 3h)", () => {
  it("computes the monthly gap and checks capacity across all four levers", () => {
    const plan = planIncomeGoal({
      monthlyTarget: 10000,
      avgMonthlyIncome: 7000,
      weeklyCapacityHours: 35,
      currentBillableHoursPerWeek: 24,
      currentUnpaidHoursPerWeek: 6,
      currentEffectiveRate: 100,
      avgRetainerMonthly: 1500,
      avgProjectValue: 3000,
      avgProjectHours: 30,
      weeksPerMonth: 4,
    });

    expect(plan.monthlyGap).toBe(3000);
    expect(plan.annualGap).toBe(36000);
    expect(plan.currentTotalWeeklyHours).toBe(30);
    expect(plan.availableWeeklyHours).toBe(5);

    const retainers = plan.options.find((o) => o.key === "retainers")!;
    expect(retainers.needed).toBe(2);
    expect(retainers.extraWeeklyHours).toBe(7.5);
    expect(retainers.fitsCapacity).toBe(false); // 30 + 7.5 = 37.5 > 35

    const projects = plan.options.find((o) => o.key === "projects")!;
    expect(projects.needed).toBe(1);
    expect(projects.extraWeeklyHours).toBe(7.5);
    expect(projects.fitsCapacity).toBe(false);

    const price = plan.options.find((o) => o.key === "price")!;
    expect(price.needed).toBe(31.25); // 3000 / (24 * 4) = 31.25
    expect(price.fitsCapacity).toBe(true);

    const unpaid = plan.options.find((o) => o.key === "unpaid_hours")!;
    expect(unpaid.needed).toBe(7.5); // 3000 / (100 * 4) = 7.5h/wk
    expect(unpaid.fitsCapacity).toBe(false); // only 6h/wk unpaid available
  });
});

describe("Price-Rise Planner (SPEC 3i)", () => {
  it("ranks by profit & score and simulates expected revenue with churn", () => {
    const sim = simulatePriceRise(
      [
        {
          id: "c1",
          name: "Low Profit Co",
          currentMonthlyRevenue: 2000,
          score: 45,
          profitFactor: 35,
          hoursPerMonth: 25,
          churnChancePct: 50,
        },
        {
          id: "c2",
          name: "High Profit Co",
          currentMonthlyRevenue: 4000,
          score: 88,
          profitFactor: 92,
          hoursPerMonth: 30,
          churnChancePct: 10,
        },
      ],
      20,
    );

    expect(sim.rows[0]!.id).toBe("c2");
    // High Profit Co: 4000 * 1.2 = 4800, * 0.9 = 4320 expected
    expect(sim.rows[0]!.proposedMonthlyRevenue).toBe(4800);
    expect(sim.rows[0]!.expectedRevenue).toBe(4320);
    expect(sim.rows[0]!.expectedHoursFreed).toBe(3);

    // Low Profit Co: 2000 * 1.2 = 2400, * 0.5 = 1200 expected
    expect(sim.rows[1]!.expectedRevenue).toBe(1200);
    expect(sim.rows[1]!.expectedHoursFreed).toBe(12.5);

    expect(sim.currentTotalMonthly).toBe(6000);
    expect(sim.expectedTotalMonthly).toBe(5520);
    expect(sim.expectedMonthlyDelta).toBe(-480);
    expect(sim.expectedHoursFreed).toBe(15.5);

    const notice = draftPriceRiseNotice({
      clientName: "High Profit Co",
      contactName: "Sam",
      senderName: "Maya",
      risePct: 20,
      effectiveDate: "2026-07-01",
    });
    expect(notice).toContain("2026-07-01");
    expect(notice).toContain("20%");
    expect(notice).toMatch(/active contract/i);
  });
});

describe("Vacation Mode (SPEC 3j)", () => {
  it("flags clashing deadlines, proposes post-leave working dates, and drafts notices", () => {
    // Leave: Mon 2026-05-11 through Fri 2026-05-15 (5 workdays)
    const plan = planVacation(
      { label: "Mountain trip", startsOn: "2026-05-11", endsOn: "2026-05-15" },
      [
        {
          id: "p1",
          kind: "project",
          title: "Brand guidelines",
          clientId: "c1",
          clientName: "Acme",
          deadline: "2026-05-13",
        },
        {
          id: "p2",
          kind: "project",
          title: "Site launch",
          clientId: "c2",
          clientName: "Beta",
          deadline: "2026-05-22",
        },
      ],
      { pauseReminders: true, senderName: "Maya" },
    );

    expect(plan.leaveWorkdays).toBe(5);
    expect(plan.clashes).toHaveLength(1);
    expect(plan.clashes[0]!.item.id).toBe("p1");
    // Wed May 13 + 5 workdays = Wed May 20
    expect(plan.clashes[0]!.proposedDeadline).toBe("2026-05-20");
    expect(plan.notices).toHaveLength(1);
    expect(plan.notices[0]!.body).toContain("paused");
    expect(plan.notices[0]!.body).toContain("2026-05-20");
  });
});

describe("Contract Red-Flag Reader (SPEC 3e)", () => {
  const riskyContract = [
    "1. Revisions. Contractor agrees to provide unlimited revisions until Client is satisfied.",
    "2. Payment. Payment is contingent on Client's final approval of the deliverables.",
    "3. Late Fees. No late fee shall apply to overdue invoices.",
    "4. Terms. Invoices are payable Net 60 from receipt.",
    "5. Ownership. All intellectual property transfers upon creation, regardless of payment.",
    "6. Restriction. Contractor agrees to a 24-month non-compete worldwide across any industry.",
    "7. Termination. Client may terminate at any time without notice or penalty.",
    "8. Liability. Contractor accepts unlimited liability for all indirect and consequential damages.",
  ].join("\n");

  it("detects all 8 SPEC red flags with exact quotes verified in source text", () => {
    const analysis = analyzeContractText(riskyContract);
    const ids = new Set(analysis.flags.map((f) => f.id));

    expect(ids).toEqual(
      new Set([
        "unlimited_revisions",
        "approval_payment",
        "no_late_fee",
        "long_payment_terms",
        "ip_before_payment",
        "broad_non_compete",
        "one_sided_termination",
        "uncapped_liability",
      ]),
    );
    expect(analysis.disclaimer).toMatch(/not legal advice/i);
    for (const flag of analysis.flags) {
      expect(flag.verifiedQuote).toBe(true);
      expect(verifyQuoteInSource(riskyContract, flag.quote)).toBe(true);
      expect(riskyContract.includes(flag.quote)).toBe(true);
    }
  });

  it("reports missing protections separately without fabricating quotes", () => {
    const minimal = "Contractor will design one landing page for Client.";
    const analysis = analyzeContractText(minimal);
    expect(analysis.flags).toHaveLength(0);
    expect(analysis.missingProtections.map((m) => m.id)).toContain("no_late_fee");
    expect(analysis.missingProtections.map((m) => m.id)).toContain("change_order_clause");
    expect(analysis.missingProtections.map((m) => m.id)).toContain("kill_fee");
  });

  it("rejects hallucinated quotes that do not exist in the source text", () => {
    const source = "Invoices are due Net 14 from invoice date.";
    const candidates: ContractFlag[] = [
      {
        id: "unlimited_revisions",
        title: "Unlimited revisions",
        severity: "high",
        quote: "Contractor shall provide unlimited revisions forever.",
        explanation: "Hallucinated.",
        suggestedWording: "Cap revisions.",
        verifiedQuote: false,
      },
      {
        id: "long_payment_terms",
        title: "Long payment terms",
        severity: "medium",
        quote: "Invoices are due Net 14 from invoice date.",
        explanation: "Literal quote check.",
        suggestedWording: "Keep Net 14.",
        verifiedQuote: false,
      },
    ];
    const sanitized = sanitizeContractFindings(source, candidates);
    expect(sanitized.rejectedCount).toBe(1);
    expect(sanitized.verified).toHaveLength(1);
    expect(sanitized.verified[0]!.id).toBe("long_payment_terms");
    expect(sanitized.verified[0]!.verifiedQuote).toBe(true);
  });
});

describe("Burnout Meter (SPEC 3k)", () => {
  const baseline = Array.from({ length: 8 }, (_, idx) => ({
    weekStart: `2026-03-0${idx + 1}`,
    hours: 30,
    weekendOrLateCount: 1,
    headacheCount: 1,
  }));

  it("flags only when hours, weekend/late sessions, and headaches are ALL above 8-week baseline", () => {
    const twoAbove = assessBurnout(
      { weekStart: "2026-05-04", hours: 42, weekendOrLateCount: 3, headacheCount: 1 },
      baseline,
    );
    expect(twoAbove.hasBaseline).toBe(true);
    expect(twoAbove.baselineWeeksUsed).toBe(8);
    expect(twoAbove.flagged).toBe(false);

    const allThreeAbove = assessBurnout(
      { weekStart: "2026-05-04", hours: 42, weekendOrLateCount: 3, headacheCount: 2 },
      baseline,
    );
    expect(allThreeAbove.flagged).toBe(true);
    expect(allThreeAbove.disclaimer).toMatch(/no health or medical claims/i);
    expect(allThreeAbove.visibilityNote).toMatch(/shared across workspace members/i);
    expect(allThreeAbove.visibilityNote).toMatch(/Never shown to clients/i);
    expect(allThreeAbove.suggestions.length).toBeGreaterThan(0);
  });
});

describe("Case Study Builder (SPEC 3l)", () => {
  it("strips private figures, rates, margins, and internal notes, and requires client approval before publish", () => {
    const draft = buildCaseStudyDraft({
      projectName: "Northstar Redesign",
      clientName: "Northstar",
      startDate: "2026-01-01",
      completedAt: "2026-02-12",
      deliverables: ["Design system ($8,000)", "Marketing site"],
      challenge: "Client wanted a clearer story.\nINTERNAL: Client was late on round 2 feedback.",
      approach: "Ran weekly sprints at $125/hr with 45% margin.",
      outcome: "Conversion rose after launch; invoice totaled USD 14,500.",
      internalNotes: "Discounted 10% for quick close.",
      hourlyRate: 125,
      budget: 14500,
      invoiceTotal: 14500,
      marginPct: 45,
      headacheNotes: "Two stressful launch nights.",
    });

    const publicText = JSON.stringify({
      title: draft.title,
      challenge: draft.challenge,
      approach: draft.approach,
      deliverables: draft.deliverables,
      outcome: draft.outcome,
    });

    expect(publicText).not.toContain("8,000");
    expect(publicText).not.toContain("125");
    expect(publicText).not.toContain("45%");
    expect(publicText).not.toContain("14,500");
    expect(publicText).not.toContain("INTERNAL");
    expect(publicText).not.toContain("Discounted");
    expect(publicText).not.toContain("stressful");
    expect(publicText).not.toContain("$[rate removed]");
    expect(publicText).not.toContain("$[figure removed]");
    expect(draft.strippedFields).toEqual(
      expect.arrayContaining([
        "Hourly rate",
        "Project budget",
        "Invoice total",
        "Margin",
        "Internal notes",
        "Headache logs",
      ]),
    );

    // Cannot publish before approval
    expect(publishCaseStudy(draft, "2026-03-01T10:00:00Z").ok).toBe(false);

    const awaiting = requestClientApproval(draft, "tok-123");
    expect(recordClientApproval(awaiting, "wrong", "2026-03-01T10:00:00Z").ok).toBe(false);

    const approved = recordClientApproval(awaiting, "tok-123", "2026-03-01T10:00:00Z");
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;

    const published = publishCaseStudy(approved.study, "2026-03-02T10:00:00Z");
    expect(published.ok).toBe(true);
    if (!published.ok) return;
    expect(published.study.approvalStatus).toBe("published");

    const unpublished = unpublishCaseStudy(published.study);
    expect(unpublished.approvalStatus).toBe("unpublished");
    expect(unpublished.publishedAt).toBeNull();
  });
});
