import { execSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, RouterProvider } from "@tanstack/react-router";
import type { Session } from "@supabase/supabase-js";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TierBadge } from "@/components/bits";
import { useTheme } from "@/hooks/use-theme";
import { setToolsFlag } from "@/lib/flags";
import { updateLocalExt } from "@/lib/local-ext";
import { markWizardCompleted } from "@/lib/onboarding";
import { buildReminderSchedule, DEFAULT_REMINDER_LADDER, isReminderActive } from "@/lib/reminders";
import { buildSample } from "@/lib/sample";
import type { Tier } from "@/lib/score";
import type { WorkspaceData } from "@/lib/types";
import { routeTree } from "@/routeTree.gen";

const sessionState: { value: Session | null | undefined } = {
  value: { user: { id: "u-test", email: "maya@northlight.example" } } as Session,
};

let workspaceOverride:
  | { isPending: true; isError: false; data: undefined }
  | { isPending: false; isError: true; data: undefined; error: Error; refetch: () => void }
  | null = null;

vi.mock("@/lib/supabase", () => ({
  SUPABASE_URL: "",
  SUPABASE_PUBLISHABLE_KEY: "",
  isSupabaseConfigured: false,
  getSupabase: () => null,
}));

vi.mock("@/hooks/use-session", () => ({
  useSession: () => sessionState.value,
}));

vi.mock("@/lib/store", async () => {
  const actual = await vi.importActual<typeof import("@/lib/store")>("@/lib/store");
  return {
    ...actual,
    useWorkspace: () => {
      const q = actual.useWorkspace();
      if (workspaceOverride) {
        return { ...q, ...workspaceOverride } as ReturnType<typeof actual.useWorkspace>;
      }
      return q;
    },
  };
});

let originalShell: unknown;

function evalMediaQuery(query: string, width: number): boolean {
  const minMatch = query.match(/min-width:\s*(\d+)px/);
  if (minMatch) return width >= Number(minMatch[1]);
  const maxMatch = query.match(/max-width:\s*(\d+)px/);
  if (maxMatch) return width <= Number(maxMatch[1]);
  return false;
}

function setViewport(width: number) {
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: evalMediaQuery(query, width),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });
  window.dispatchEvent(new Event("resize"));
}

beforeAll(() => {
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }
  if (!Element.prototype.hasPointerCapture) Element.prototype.hasPointerCapture = () => false;
  if (!Element.prototype.setPointerCapture) Element.prototype.setPointerCapture = () => {};
  if (!Element.prototype.releasePointerCapture) Element.prototype.releasePointerCapture = () => {};
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

  const opts = routeTree.options as { shellComponent?: unknown };
  originalShell = opts.shellComponent;
  opts.shellComponent = undefined;
});

afterAll(() => {
  const opts = routeTree.options as { shellComponent?: unknown };
  opts.shellComponent = originalShell;
});

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  setToolsFlag(false);
  workspaceOverride = null;
  sessionState.value = { user: { id: "u-test", email: "maya@northlight.example" } } as Session;
  setViewport(1280);
});

afterEach(() => {
  cleanup();
});

async function renderAt(path: string, data: WorkspaceData = buildSample(new Date())) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  queryClient.setQueryData(["workspace"], data);

  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({
    routeTree,
    history,
    context: { queryClient },
  });

  await router.load();
  const utils = render(<RouterProvider router={router} />);
  return { ...utils, router, queryClient };
}

function buildEmptyWorkspace(): WorkspaceData {
  const base = buildSample(new Date());
  return {
    ...base,
    mode: "live",
    workspace: { ...base.workspace, id: "empty-ws" },
    member: { ...base.member, workspace_id: "empty-ws" },
    members: [{ ...base.member, workspace_id: "empty-ws" }],
    clients: [],
    projects: [],
    tasks: [],
    time_entries: [],
    interactions: [],
    change_requests: [],
    invoices: [],
    invoice_items: [],
    payments: [],
    score_snapshots: [],
    deliverables: [],
    leads: [],
    waiting_periods: [],
    contract_reviews: [],
    payment_fees: [],
    goals: [],
    leave_periods: [],
    case_studies: [],
    review_items: [],
  };
}

function collectFiles(dir: string, exts: string[], excludeDirs: string[] = []): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (excludeDirs.includes(entry.name)) continue;
      out.push(...collectFiles(full, exts, excludeDirs));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

describe("Responsive desktop (1280px) & mobile (375px) layout safety", () => {
  const keyRoutes = [
    "/",
    "/app/today",
    "/app/clients",
    "/app/clients/c-harborvine",
    "/app/projects",
    "/app/invoices",
    "/app/forecast",
    "/app/salary",
    "/app/review",
    "/app/tools",
    "/app/settings",
  ];

  it("renders AppShell mobile header, bottom quick nav (grid-cols-4), and drawer trigger at 375px", async () => {
    setViewport(375);
    const { container } = await renderAt("/app/today");
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();

    const drawerTrigger = screen.getByRole("button", { name: "Open menu" });
    expect(drawerTrigger).toBeInTheDocument();

    const quickNav = screen.getByRole("navigation", { name: "Quick" });
    expect(quickNav.className).toContain("grid-cols-4");
    expect(quickNav.className).toContain("md:hidden");
    expect(quickNav.querySelectorAll("a")).toHaveLength(4);

    const shellRoot = container.querySelector(".overflow-x-clip");
    expect(shellRoot).not.toBeNull();
    expect(container.querySelector(".min-w-0")).not.toBeNull();
  });

  it.each(keyRoutes)("renders %s cleanly at 375px and 1280px without overflowing tables or fixed widths", async (path) => {
    setToolsFlag(true);
    for (const width of [375, 1280]) {
      setViewport(width);
      const { container } = await renderAt(path);

      await waitFor(() => {
        expect(container.querySelector("h1")).not.toBeNull();
      });

      // Every data table must sit inside an overflow-x-auto scroll wrapper.
      const tables = Array.from(container.querySelectorAll("table"));
      for (const table of tables) {
        expect(table.closest(".overflow-x-auto")).not.toBeNull();
      }

      // No element may declare a fixed pixel width > 375px.
      for (const el of Array.from(container.querySelectorAll<HTMLElement>("*"))) {
        const inlineWidth = el.style.width;
        if (inlineWidth && inlineWidth.endsWith("px")) {
          expect(parseFloat(inlineWidth)).toBeLessThanOrEqual(375);
        }
        const arbitraryPx = el.className?.toString().match(/\bw-\[(\d+)px\]/);
        if (arbitraryPx) {
          expect(Number(arbitraryPx[1])).toBeLessThanOrEqual(375);
        }
      }

      cleanup();
    }
  });
});

describe("Light and dark theme support", () => {
  it("toggles .dark on documentElement and persists to localStorage['clientrank.theme']", () => {
    function ThemeHarness() {
      const [theme, setTheme] = useTheme();
      return (
        <div>
          <span data-testid="theme-val">{theme}</span>
          <button type="button" onClick={() => setTheme("dark")}>
            Set dark
          </button>
          <button type="button" onClick={() => setTheme("light")}>
            Set light
          </button>
        </div>
      );
    }

    render(<ThemeHarness />);
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Set dark" }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("clientrank.theme")).toBe("dark");
    expect(screen.getByTestId("theme-val")).toHaveTextContent("dark");

    fireEvent.click(screen.getByRole("button", { name: "Set light" }));
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(localStorage.getItem("clientrank.theme")).toBe("light");
    expect(screen.getByTestId("theme-val")).toHaveTextContent("light");
  });

  it("toggles dark mode from Landing header button and defines :root + .dark tokens in src/styles.css", async () => {
    await renderAt("/");
    const toggle = await screen.findByRole("button", { name: /Switch to dark mode/i });
    fireEvent.click(toggle);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(localStorage.getItem("clientrank.theme")).toBe("dark");

    const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf8");
    expect(css).toMatch(/:root\s*\{/);
    expect(css).toMatch(/\.dark\s*\{/);
    for (const token of ["--background", "--foreground", "--primary", "--warn", "--destructive", "--card", "--border"]) {
      expect(css).toContain(token);
    }
  });
});

describe("Hidden unbuilt nav links & zero dead stubs", () => {
  it("hides Tools nav link when useToolsFlag() is false and shows /app/tools when true", async () => {
    setToolsFlag(false);
    await renderAt("/app/today");
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    const mainNavOff = screen.getByRole("navigation", { name: "Main" });
    expect(mainNavOff.querySelector('a[href="/app/tools"]')).toBeNull();

    cleanup();
    setToolsFlag(true);
    await renderAt("/app/today");
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    const mainNavOn = screen.getByRole("navigation", { name: "Main" });
    expect(mainNavOn.querySelector('a[href="/app/tools"]')).not.toBeNull();
  });

  it.each([
    "/",
    "/app/today",
    "/app/clients",
    "/app/projects",
    "/app/invoices",
    "/app/invoices/inv-1047",
    "/app/forecast",
    "/app/salary",
    "/app/review",
    "/app/tools",
    "/app/settings",
  ])("renders zero dead stubs (Placeholder, Soon, MicButton, disabled Manage plan) on %s", async (path) => {
    setToolsFlag(true);
    const { container } = await renderAt(path);
    await waitFor(() => expect(container.querySelector("h1")).not.toBeNull());
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/Voice:\s*placeholder/i);
    expect(text).not.toMatch(/Say it, send it/i);
    expect(text).not.toMatch(/\bManage plan\b/i);
    expect(screen.queryByRole("button", { name: /Dictate an invoice/i })).not.toBeInTheDocument();
  });

  it("never imports or references MicButton or Soon in src/routes/", () => {
    const routeFiles = collectFiles(resolve(process.cwd(), "src/routes"), [".tsx"]);
    for (const file of routeFiles) {
      const src = readFileSync(file, "utf8");
      expect(src, `${file} must not reference MicButton`).not.toMatch(/\bMicButton\b/);
      expect(src, `${file} must not import Soon`).not.toMatch(/\bSoon\b/);
    }
  });
});

describe("Loading, empty, and error states across screens", () => {
  it("renders WorkspaceGate loading (aria-busy='true') and error (role='alert' + retry) states", async () => {
    workspaceOverride = { isPending: true, isError: false, data: undefined };
    await renderAt("/app/today");
    const busy = await screen.findByLabelText("Loading");
    expect(busy).toHaveAttribute("aria-busy", "true");

    cleanup();
    const refetch = vi.fn();
    workspaceOverride = {
      isPending: false,
      isError: true,
      data: undefined,
      error: new Error("Simulated workspace failure"),
      refetch,
    };
    await renderAt("/app/today");
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("This didn't load");
    expect(alert).toHaveTextContent("Simulated workspace failure");
    fireEvent.click(screen.getByRole("button", { name: /Try again/i }));
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("renders explicit empty states on Today, Clients, Projects, Invoices, Forecast, Salary, Review, Tools, and public routes", async () => {
    const empty = buildEmptyWorkspace();
    markWizardCompleted(empty.workspace.id);

    await renderAt("/app/today", empty);
    expect(await screen.findByText("No clients yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Load sample data/i })).toBeInTheDocument();
    cleanup();

    await renderAt("/app/clients", empty);
    expect(await screen.findByText("No clients yet")).toBeInTheDocument();
    cleanup();

    await renderAt("/app/projects", empty);
    expect(await screen.findByText("No projects yet")).toBeInTheDocument();
    cleanup();

    await renderAt("/app/invoices", empty);
    expect(await screen.findByText("No invoices yet")).toBeInTheDocument();
    cleanup();

    await renderAt("/app/forecast", empty);
    expect(await screen.findByText("No project or payment history yet")).toBeInTheDocument();
    expect(screen.getByText("No leads yet")).toBeInTheDocument();
    expect(screen.getByText("No outreach suggestions right now")).toBeInTheDocument();
    cleanup();

    await renderAt("/app/salary", empty);
    expect(await screen.findByText("No payments recorded yet")).toBeInTheDocument();
    cleanup();

    await renderAt("/app/review", empty);
    expect(await screen.findByText("No overdue invoices to chase.")).toBeInTheDocument();
    expect(screen.getByText("Nothing currently blocked on clients.")).toBeInTheDocument();
    expect(screen.getByText("No open quotes waiting right now.")).toBeInTheDocument();
    cleanup();

    setToolsFlag(true);
    await renderAt("/app/tools", empty);
    expect(await screen.findByText(/No payment routes configured yet/i)).toBeInTheDocument();
    cleanup();

    await renderAt("/i/nonexistent-token", empty);
    expect(await screen.findByText("Invoice not found")).toBeInTheDocument();
    cleanup();

    await renderAt("/cs/nonexistent-token", empty);
    expect(await screen.findByText("Case study not found")).toBeInTheDocument();
  });
});

describe("Client score tiers show BOTH text label and semantic colour", () => {
  const tiers: [Tier, string][] = [
    [{ key: "keep", label: "Keep and grow" }, "text-primary"],
    [{ key: "improve", label: "Improve" }, "text-foreground"],
    [{ key: "raise", label: "Raise price" }, "text-warn"],
    [{ key: "let_go", label: "Let go" }, "text-destructive"],
    [{ key: "none", label: "Not enough data" }, "text-muted-foreground"],
  ];

  it.each(tiers)("renders TierBadge %s with semantic colour class %s", (tier, expectedClass) => {
    render(<TierBadge tier={tier} />);
    const badge = screen.getByText(tier.label);
    expect(badge).toBeInTheDocument();
    expect(badge.className).toContain(expectedClass);
    cleanup();
  });

  it("renders tier badges with both label and semantic colour in Clients table", async () => {
    const sample = buildSample(new Date());
    // Ensure at least one client reaches >= 75 ("Keep and grow") in addition to Improve / Raise price / Not enough data.
    sample.payments.push({
      id: "pay-boost",
      workspace_id: sample.workspace.id,
      invoice_id: "inv-1031",
      amount: 6000,
      paid_at: sample.invoices[0]!.due_date,
      method: "Bank transfer",
    });

    await renderAt("/app/clients", sample);
    const keepBadge = await screen.findByText("Keep and grow");
    expect(keepBadge.className).toContain("text-primary");
    const improveBadges = screen.getAllByText("Improve");
    expect(improveBadges.length).toBeGreaterThan(0);
    expect(improveBadges[0]!.className).toContain("text-foreground");
    const newBadges = screen.getAllByText("Not enough data");
    expect(newBadges.length).toBeGreaterThan(0);
    expect(newBadges[0]!.className).toContain("text-muted-foreground");
  });
});

describe("Invoice Headache Tax & Deposit Advisor integration", () => {
  it("renders interactive apply buttons on draft invoice for low-score late-paying client and applies only on click", async () => {
    const sample = buildSample(new Date());
    const draftInv = {
      id: "inv-brightside-draft",
      workspace_id: sample.workspace.id,
      client_id: "c-brightside",
      project_id: "p-festival",
      number: "NL-1048",
      status: "draft" as const,
      issue_date: sample.invoices[0]!.issue_date,
      due_date: sample.invoices[0]!.due_date,
      paid_at: null,
      notes: "Initial draft.",
      tax_rate: 0,
      public_token: "demo-1048",
    };
    sample.invoices.push(draftInv);
    sample.invoice_items.push({
      id: "ii-brightside-draft",
      workspace_id: sample.workspace.id,
      invoice_id: draftInv.id,
      description: "Festival revisions",
      quantity: 1,
      unit_price: 1000,
      position: 0,
    });

    await renderAt("/app/invoices/inv-brightside-draft", sample);
    expect(await screen.findByText(/Suggested Headache Tax:/i)).toBeInTheDocument();
    expect(screen.getByText(/Suggested deposit:/i)).toBeInTheDocument();

    const applyTaxBtn = screen.getByRole("button", { name: "Apply to price" });
    const applyDepBtn = screen.getByRole("button", { name: "Apply deposit" });
    const unitPriceInput = screen.getByLabelText("Line 1 unit price") as HTMLInputElement;
    expect(unitPriceInput.value).toBe("1000");

    fireEvent.click(applyTaxBtn);
    await waitFor(() => {
      expect(Number((screen.getByLabelText("Line 1 unit price") as HTMLInputElement).value)).toBeGreaterThan(1000);
    });

    fireEvent.click(applyDepBtn);
    await waitFor(() => {
      const notesInput = screen.getByLabelText("Note to client") as HTMLInputElement;
      expect(notesInput.value).toMatch(/Deposit due upfront:/i);
    });
  });

  it("renders Headache Tax & Deposit Advisor read-only on sent locked invoice without Back to draft", async () => {
    await renderAt("/app/invoices/inv-1041");
    expect(await screen.findByRole("heading", { level: 1, name: "Invoice NL-1041" })).toBeInTheDocument();
    expect(screen.getByText(/Suggested Headache Tax:/i)).toBeInTheDocument();
    expect(screen.getByText(/Suggested deposit:/i)).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "Apply to price" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply deposit" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Back to draft/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Void & reissue/i })).toBeInTheDocument();
  });
});

describe("Static design discipline & repository constraints", () => {
  it("has no purple gradients, emoji icons, or nested Panels in src/routes or src/components (excluding ui/)", () => {
    const root = process.cwd();
    const files = [
      ...collectFiles(resolve(root, "src/routes"), [".tsx"]),
      ...collectFiles(resolve(root, "src/components"), [".tsx"], ["ui"]),
    ];

    const bannedGradientOrPurple = /\b(?:bg|from|via|to)-(?:purple|violet|indigo)-\d+|bg-gradient-to-|linear-gradient\(|radial-gradient\(/i;
    const emojiPattern = /\p{Extended_Pictographic}/u;

    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content, `Banned gradient/purple in ${file}`).not.toMatch(bannedGradientOrPurple);
      expect(content, `Banned emoji icon in ${file}`).not.toMatch(emojiPattern);

      // Verify no <Panel> nested inside another <Panel>.
      const panelTags = content.match(/<\/?Panel\b[^>]*>/g) ?? [];
      let depth = 0;
      for (const tag of panelTags) {
        if (tag.startsWith("</Panel")) {
          depth = Math.max(0, depth - 1);
        } else if (!tag.endsWith("/>")) {
          expect(depth, `Nested <Panel> detected in ${file}`).toBe(0);
          depth += 1;
        }
      }
    }
  });

  it("contains no hardcoded Supabase fallback URLs or JWT keys anywhere in product src/", () => {
    const files = collectFiles(resolve(process.cwd(), "src"), [".ts", ".tsx"], ["test"]);
    for (const file of files) {
      const content = readFileSync(file, "utf8");
      expect(content, `Hardcoded supabase.co in ${file}`).not.toMatch(/supabase\.co/i);
      expect(content, `Hardcoded JWT key in ${file}`).not.toMatch(/eyJhbGci/);
    }
  });

  it("leaves supabase/migrations/, drizzle/, and bun.lock untouched", () => {
    const status = execSync("git status --porcelain -- supabase/migrations drizzle bun.lock", {
      encoding: "utf8",
    }).trim();
    expect(status).toBe("");
  });
});

describe("Gate 2 regressions (leave-paused reminders, case study approval gate, Clients weight hydration)", () => {
  it("pauses reminders on a sent invoice when pausedByLeave is true", () => {
    expect(isReminderActive("sent", 10000, true)).toBe(false);
    expect(isReminderActive("sent", 10000, false)).toBe(true);

    const schedule = buildReminderSchedule(
      DEFAULT_REMINDER_LADDER,
      { status: "sent", due_date: "2026-12-20", number: "INV-101" },
      { clientName: "Acme", dueMinor: 10000, currency: "USD", fromName: "Northlight" },
      new Date("2026-12-25"),
      { pausedByLeave: true },
    );

    expect(schedule.active).toBe(false);
    expect(schedule.next).toBeNull();
    expect(schedule.stoppedReason).toMatch(/leave/i);
    expect(schedule.items.every((item) => item.state === "stopped")).toBe(true);
  });

  it("enforces genuine /cs/$token client approval in Tools Case studies tab with no self-approval button", async () => {
    setToolsFlag(true);
    await renderAt("/app/tools");

    const caseStudiesTab = await screen.findByRole("tab", { name: "Case studies" });
    fireEvent.mouseDown(caseStudiesTab, { button: 0 });
    fireEvent.click(caseStudiesTab);

    const generateBtn = await screen.findByRole("button", { name: /Generate stripped preview/i });
    fireEvent.click(generateBtn);

    const requestLinkBtn = await screen.findByRole("button", { name: /Request client approval link/i });
    fireEvent.click(requestLinkBtn);

    expect(await screen.findByText(/Client approval is required before publishing/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Mark client approved/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Publish" })).toBeDisabled();
  });

  it("hydrates localExt weights (w_headache, w_speed, w_referrals) on /app/clients and re-ranks on score_settings updates", async () => {
    const sample = buildSample(new Date());
    updateLocalExt(sample.workspace.id, (prev) => ({
      ...prev,
      scoreWeightsExtra: {
        ...prev.scoreWeightsExtra,
        w_headache: 0,
        w_speed: 10,
        w_referrals: 9,
      },
    }));

    const { container, queryClient } = await renderAt("/app/clients", sample);
    await screen.findByRole("heading", { level: 1, name: "Clients" });

    expect(container.querySelector('#w-headache [role="slider"]')?.getAttribute("aria-valuenow")).toBe("0");
    expect(container.querySelector('#w-speed [role="slider"]')?.getAttribute("aria-valuenow")).toBe("10");
    expect(container.querySelector('#w-referrals [role="slider"]')?.getAttribute("aria-valuenow")).toBe("9");

    // Zero extra weights and switch score_settings to payment-only -> Tallow & Thread (100) outranks Kestrel Analytics (70).
    const paymentOnly: WorkspaceData = {
      ...sample,
      score_settings: [
        {
          ...sample.score_settings[0]!,
          w_profit: 0,
          w_payment: 10,
          w_scope: 0,
          w_calm: 0,
          w_loyalty: 0,
          w_headache: 0,
          w_speed: 0,
          w_referrals: 0,
        },
      ],
    };
    act(() => {
      updateLocalExt(sample.workspace.id, (prev) => ({
        ...prev,
        scoreWeightsExtra: {
          ...prev.scoreWeightsExtra,
          w_headache: 0,
          w_speed: 0,
          w_referrals: 0,
        },
      }));
      queryClient.setQueryData(["workspace"], paymentOnly);
    });

    const rowOrder = () =>
      Array.from(container.querySelectorAll("tbody tr td:nth-child(2) a")).map((a) => a.textContent ?? "");

    await waitFor(() => {
      const order = rowOrder();
      expect(order.indexOf("Tallow & Thread")).toBeLessThan(order.indexOf("Kestrel Analytics"));
    });

    // Switch score_settings to profit-only -> Kestrel Analytics ($67.6/h) outranks Tallow & Thread ($60/h).
    const profitOnly: WorkspaceData = {
      ...sample,
      score_settings: [
        {
          ...sample.score_settings[0]!,
          w_profit: 10,
          w_payment: 0,
          w_scope: 0,
          w_calm: 0,
          w_loyalty: 0,
          w_headache: 0,
          w_speed: 0,
          w_referrals: 0,
        },
      ],
    };
    act(() => {
      queryClient.setQueryData(["workspace"], profitOnly);
    });

    await waitFor(() => {
      expect(container.querySelector('#w-profit [role="slider"]')?.getAttribute("aria-valuenow")).toBe("10");
      const order = rowOrder();
      expect(order.indexOf("Kestrel Analytics")).toBeLessThan(order.indexOf("Tallow & Thread"));
    });
  });
});
