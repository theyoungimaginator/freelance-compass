import { describe, expect, it } from "vitest";
import {
  applyHeadacheTax,
  averageDaysLateForInvoices,
  DEFAULT_DEPOSIT_SETTINGS,
  depositAdvice,
  headacheTaxAdvice,
  loadDepositSettings,
  saveDepositSettings,
} from "@/lib/advisors";
import {
  applyUndoSnapshot,
  clearImportSnapshot,
  detectClientDuplicates,
  detectInvoiceDuplicates,
  guessMapping,
  loadImportSnapshot,
  mapClientRows,
  mapInvoiceRows,
  parseCsv,
  saveImportSnapshot,
  type ImportBatchSnapshot,
} from "@/lib/csv-import";
import {
  addDemoClient,
  applyCarryOverPlan,
  buildCarryOverPayloads,
  clearDemoClients,
  loadDemoClients,
  MAX_DEMO_CLIENTS,
  recommendPreset,
  removeDemoClient,
  scoreDemoClients,
} from "@/lib/onboarding";
import { DEFAULT_WEIGHTS } from "@/lib/score";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe("Headache Tax advisor (SPEC section 4)", () => {
  it("matches SPEC example (score 49.14 -> 1.11× multiplier, suggestion only)", () => {
    const advice = headacheTaxAdvice(1720 / 35);
    expect(advice.suggestionOnly).toBe(true);
    expect(advice.applies).toBe(true);
    expect(advice.multiplier?.toFixed(2)).toBe("1.11");
    expect(advice.percentageIncrease).toBe(11);
    expect(applyHeadacheTax(1000, advice.multiplier)).toBeCloseTo(1108.57, 2);
  });

  it("returns 1.00× (not applied) when score is 60 or higher", () => {
    const at60 = headacheTaxAdvice(60);
    expect(at60.applies).toBe(false);
    expect(at60.multiplier).toBe(1);
    expect(at60.percentageIncrease).toBe(0);

    const high = headacheTaxAdvice(85);
    expect(high.applies).toBe(false);
    expect(high.multiplier).toBe(1);
    expect(applyHeadacheTax(2500, high.multiplier)).toBe(2500);
  });

  it("handles null score gracefully", () => {
    const empty = headacheTaxAdvice(null);
    expect(empty.multiplier).toBeNull();
    expect(empty.applies).toBe(false);
    expect(empty.suggestionOnly).toBe(true);
  });
});

describe("Deposit Advisor (SPEC section 3d)", () => {
  it("suggests 50% for a new client or no tier", () => {
    const advice = depositAdvice({ tierKey: "none", avgDaysLate: null });
    expect(advice.percentage).toBe(50);
    expect(advice.basePercentage).toBe(50);
    expect(advice.lateSurcharge).toBe(0);
    expect(advice.isNewClient).toBe(true);
    expect(advice.suggestionOnly).toBe(true);
  });

  it("matches required SPEC test: Watch client averaging 20 days late -> 60%", () => {
    const advice = depositAdvice({ tierKey: "improve", avgDaysLate: 20 });
    expect(advice.percentage).toBe(60);
    expect(advice.basePercentage).toBe(40);
    expect(advice.lateSurcharge).toBe(20);
    expect(advice.reason).toContain("Watch");
    expect(advice.reason).toContain("20d late");
  });

  it("applies tier defaults, strict >14d boundary, and caps at 100%", () => {
    expect(depositAdvice({ tierKey: "keep", avgDaysLate: 14 }).percentage).toBe(30);
    expect(depositAdvice({ tierKey: "keep", avgDaysLate: 15 }).percentage).toBe(50);
    expect(depositAdvice({ tierKey: "raise", avgDaysLate: 0 }).percentage).toBe(50);
    expect(depositAdvice({ tierKey: "raise", avgDaysLate: 25 }).percentage).toBe(70);
    expect(depositAdvice({ tierKey: "let_go", avgDaysLate: 30 }).percentage).toBe(100);
  });

  it("supports user-editable settings persisted to storage", () => {
    const storage = createMemoryStorage();
    saveDepositSettings({ ...DEFAULT_DEPOSIT_SETTINGS, improve: 45, lateAddPct: 25, lateThresholdDays: 10 }, storage);
    const loaded = loadDepositSettings(storage);
    const advice = depositAdvice({ tierKey: "improve", avgDaysLate: 12, settings: loaded });
    expect(advice.percentage).toBe(70);
  });

  it("computes average days late from paid and open overdue invoices", () => {
    const now = new Date("2026-06-20T12:00:00");
    const avg = averageDaysLateForInvoices(
      [
        { status: "paid", due_date: "2026-06-01", paid_at: "2026-06-11" }, // 10d late
        { status: "sent", due_date: "2026-05-21", paid_at: null }, // 30d overdue
        { status: "draft", due_date: "2026-05-01", paid_at: null }, // ignored
      ],
      now,
    );
    expect(avg).toBe(20);
  });
});

describe("CSV import (SPEC sections 5 and 7)", () => {
  it("parses quoted commas, escaped quotes, BOM, CRLF, and ignores blank lines", () => {
    const raw =
      '\uFEFF"Client Name","Email","Notes"\r\n' +
      '"Acme, Inc.","hello@acme.test","Says ""urgent"" often"\r\n' +
      "\r\n" +
      '"Studio North","team@north.test","Line 1\nLine 2"\r\n';
    const parsed = parseCsv(raw);
    expect(parsed.headers).toEqual(["Client Name", "Email", "Notes"]);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toEqual(["Acme, Inc.", "hello@acme.test", 'Says "urgent" often']);
    expect(parsed.rows[1]).toEqual(["Studio North", "team@north.test", "Line 1\nLine 2"]);
  });

  it("guesses column mapping and flags duplicates for clients (existing + intra-CSV)", () => {
    const csv = [
      "Company,Contact Person,Billing Email,Status",
      "Harbor & Vine,Elena Marsh,elena@harbor.test,active",
      "Brand New Co,Sam Lee,sam@brandnew.test,active",
      "brand new co,Sam Copy,other@copy.test,active",
      "Another Co,Pat,elena@harbor.test,paused",
    ].join("\n");
    const parsed = parseCsv(csv);
    const mapping = guessMapping(parsed.headers, "clients");
    expect(mapping["name"]).toBe(0);
    expect(mapping["contact_name"]).toBe(1);
    expect(mapping["email"]).toBe(2);

    const mapped = mapClientRows(parsed, mapping);
    const checked = detectClientDuplicates(mapped, [{ name: "Harbor & Vine", email: "elena@harbor.test" }]);
    expect(checked[0]?.duplicateReason).toBe("Client name already exists");
    expect(checked[1]?.duplicateReason).toBeNull();
    expect(checked[2]?.duplicateReason).toBe("Duplicate name in CSV");
    expect(checked[3]?.duplicateReason).toBe("Email already exists");
  });

  it("maps invoices and detects duplicates by number or client+date+amount", () => {
    const csv = [
      "Invoice #,Client,Total,Issued,Due,Paid On,Status",
      'NL-1044,Harbor & Vine,"$1,980.00",2026-06-01,2026-06-15,,sent',
      "NL-2001,Kestrel Analytics,3500,2026-06-05,2026-06-19,2026-06-18,paid",
      "NL-2002,Kestrel Analytics,3500,2026-06-05,2026-06-19,,sent",
      "NL-2003,Mossgate Hotels,2400,06/10/2026,06/24/2026,,sent",
    ].join("\n");
    const parsed = parseCsv(csv);
    const mapping = guessMapping(parsed.headers, "invoices");
    const mapped = mapInvoiceRows(parsed, mapping, "2026-06-01");
    expect(mapped[0]?.amount).toBe(1980);
    expect(mapped[3]?.issue_date).toBe("2026-06-10");

    const checked = detectInvoiceDuplicates(
      mapped,
      [{ number: "NL-1044", client_id: "c1", issue_date: "2026-06-01", total: 1980 }],
      [{ id: "c1", name: "Harbor & Vine" }],
    );
    expect(checked[0]?.duplicateReason).toBe("Invoice number already exists");
    expect(checked[1]?.duplicateReason).toBeNull();
    expect(checked[2]?.duplicateReason).toBe("Duplicate invoice row in CSV");
    expect(checked[3]?.duplicateReason).toBeNull();
  });

  it("saves, loads, and undoes the last import batch in FK-safe order", () => {
    const storage = createMemoryStorage();
    const snapshot: ImportBatchSnapshot = {
      id: "batch-1",
      entity: "invoices",
      importedAt: "2026-06-20T10:00:00Z",
      rowCount: 2,
      label: "2 invoices",
      createdIds: {
        payments: ["pay-1"],
        invoice_items: ["ii-1", "ii-2"],
        invoices: ["inv-1", "inv-2"],
        clients: ["cli-1"],
      },
    };
    saveImportSnapshot(snapshot, storage);
    expect(loadImportSnapshot(storage)?.id).toBe("batch-1");

    const deleted: Array<[string, string]> = [];
    const count = applyUndoSnapshot(snapshot, (table, id) => deleted.push([table, id]), storage);
    expect(count).toBe(6);
    expect(deleted).toEqual([
      ["payments", "pay-1"],
      ["invoice_items", "ii-1"],
      ["invoice_items", "ii-2"],
      ["invoices", "inv-1"],
      ["invoices", "inv-2"],
      ["clients", "cli-1"],
    ]);
    expect(loadImportSnapshot(storage)).toBeNull();
    clearImportSnapshot(storage);
  });
});

describe("Onboarding 3-client carry-over & priority wizard (SPEC sections 4 & 7)", () => {
  it("caps pre-signup demo clients at 3 and supports remove/clear", () => {
    const storage = createMemoryStorage();
    expect(addDemoClient({ name: "Alpha Studio", hourlyRate: 120, avgDaysLate: 0, headacheLevel: 0 }, storage).ok).toBe(true);
    expect(addDemoClient({ name: "Beta Corp", hourlyRate: 85, avgDaysLate: 12, headacheLevel: 2 }, storage).ok).toBe(true);
    expect(addDemoClient({ name: "Gamma LLC", hourlyRate: 50, avgDaysLate: 25, headacheLevel: 3 }, storage).ok).toBe(true);
    const fourth = addDemoClient({ name: "Delta Co" }, storage);
    expect(fourth.ok).toBe(false);
    expect(loadDemoClients(storage)).toHaveLength(MAX_DEMO_CLIENTS);

    const scored = scoreDemoClients(loadDemoClients(storage), DEFAULT_WEIGHTS, 95);
    expect(scored[0]?.entry.name).toBe("Alpha Studio");
    expect(scored[2]?.entry.name).toBe("Gamma LLC");
    expect(scored[2]?.multiplier).toBeGreaterThan(1);

    const firstId = loadDemoClients(storage)[0]!.id;
    expect(removeDemoClient(firstId, storage)).toHaveLength(2);
    clearDemoClients(storage);
    expect(loadDemoClients(storage)).toHaveLength(0);
  });

  it("skips duplicate existing clients, preserves 0–4 headache baseline, and inserts no fake financial records", () => {
    const storage = createMemoryStorage();
    addDemoClient({ name: "Harbor & Vine", email: "elena@harbor.test" }, storage);
    addDemoClient({ name: "Fresh Lead Co", email: "hi@fresh.test", hourlyRate: 110, avgDaysLate: 5, headacheLevel: 4 }, storage);
    addDemoClient({ name: "Calm Studio", email: "hi@calm.test", headacheLevel: 0 }, storage);

    const plan = buildCarryOverPayloads(
      loadDemoClients(storage),
      [{ name: "harbor & vine", email: "other@example.com" }],
      new Date("2026-06-20T12:00:00"),
    );
    expect(plan.skippedDuplicates).toHaveLength(1);
    expect(plan.toInsert).toHaveLength(2);
    expect(plan.toInsert[0]?.client.name).toBe("Fresh Lead Co");
    expect(plan.toInsert[0]?.client.notes).toContain("Est. rate: $110/h");
    expect(plan.toInsert[0]?.client.notes).toContain("Typical lateness: 5d");
    expect(plan.toInsert[0]?.initialHeadache?.severity).toBe(4);
    expect("starterHourlyRate" in plan.toInsert[0]!).toBe(false);
    expect("starterDaysLate" in plan.toInsert[0]!).toBe(false);
    expect(plan.toInsert[1]?.client.name).toBe("Calm Studio");
    expect(plan.toInsert[1]?.initialHeadache?.severity).toBe(0);

    const createdClients: string[] = [];
    const createdInteractions: Array<{ client_id: string; severity: number | null }> = [];
    const count = applyCarryOverPlan(plan, {
      insertClient: (c) => {
        const id = `c-${createdClients.length + 1}`;
        createdClients.push(c.name);
        return { id };
      },
      insertInteraction: (i) => {
        createdInteractions.push({ client_id: i.client_id, severity: i.severity });
      },
    });
    expect(count).toBe(2);
    expect(createdClients).toEqual(["Fresh Lead Co", "Calm Studio"]);
    expect(createdInteractions).toEqual([
      { client_id: "c-1", severity: 4 },
      { client_id: "c-2", severity: 0 },
    ]);
  });

  it("recommends each of the 4 priority presets from the 3 questions", () => {
    expect(recommendPreset({ pressure: "cash", frustration: "late_pay", goal: "low_rate" }).key).toBe("cash");
    expect(recommendPreset({ pressure: "calm", frustration: "scope_headache", goal: "stress" }).key).toBe("peace");
    expect(recommendPreset({ pressure: "growth", frustration: "one_off", goal: "dead_end" }).key).toBe("grow");
    expect(recommendPreset({ pressure: "even", frustration: "mix", goal: "lowest_overall" }).key).toBe("balanced");
  });
});
