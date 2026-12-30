import { QueryClient } from "@tanstack/react-query";
import { createMemoryHistory, createRouter, rootRouteId, RouterProvider } from "@tanstack/react-router";
import type { Session } from "@supabase/supabase-js";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setToolsFlag } from "@/lib/flags";
import { savePublicCaseStudy, type SanitizedCaseStudy } from "@/lib/local-ext";
import { buildSample } from "@/lib/sample";
import type { WorkspaceData } from "@/lib/types";
import { routeTree } from "@/routeTree.gen";

const sessionState: { value: Session | null | undefined } = {
  value: { user: { id: "u-test", email: "maya@northlight.example" } } as Session,
};

vi.mock("@/lib/supabase", () => ({
  SUPABASE_URL: "",
  SUPABASE_PUBLISHABLE_KEY: "",
  isSupabaseConfigured: false,
  getSupabase: () => null,
}));

vi.mock("@/hooks/use-session", () => ({
  useSession: () => sessionState.value,
}));

let originalShell: unknown;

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
  setToolsFlag(false);
  sessionState.value = { user: { id: "u-test", email: "maya@northlight.example" } } as Session;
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

describe("App route matching", () => {
  const allPaths = [
    "/",
    "/auth",
    "/terms",
    "/privacy",
    "/reset-password",
    "/app",
    "/app/today",
    "/app/clients",
    "/app/clients/c-harborvine",
    "/app/projects",
    "/app/invoices",
    "/app/invoices/inv-1047",
    "/app/forecast",
    "/app/salary",
    "/app/review",
    "/app/tools",
    "/app/settings",
    "/i/demo-1044",
    "/cs/demo-case-study",
  ];

  it.each(allPaths)("matches %s without falling back to root not-found", (path) => {
    const router = createRouter({ routeTree, context: { queryClient: new QueryClient() } });
    const matches = router.matchRoutes(path);
    expect(matches.at(-1)?.routeId).not.toBe(rootRouteId);
  });
});

describe("All routes render cleanly in DOM", () => {
  it("renders / (Landing) with headline, live demo table, Free/Solo/Studio pricing, and FAQ", async () => {
    await renderAt("/");
    expect(
      await screen.findByRole("heading", { name: /Know who is worth it, get paid, and never run dry/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Live score demo/i)).toBeInTheDocument();
    expect(screen.getByText("Harbor & Vine")).toBeInTheDocument();
    expect(screen.getByText(/Simple pricing \(USD\)/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Free" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Solo" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Studio" })).toBeInTheDocument();
    expect(screen.getByText("$29")).toBeInTheDocument();
    expect(screen.getByText("$39")).toBeInTheDocument();
    const soonButtons = screen.getAllByRole("button", { name: /Billing coming soon/i });
    expect(soonButtons).toHaveLength(2);
    for (const btn of soonButtons) expect(btn).toBeDisabled();
  });

  it("renders /auth cleanly", async () => {
    await renderAt("/auth");
    expect(await screen.findByRole("heading", { name: /Sign-in is not connected yet/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Explore sample data/i })).toHaveAttribute("href", "/app/today");
  });

  it("redirects /app to /app/today and renders Today", async () => {
    const { router } = await renderAt("/app");
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/today"));
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    expect(screen.getByText("Money overdue")).toBeInTheDocument();
  });

  it("renders /app/today with overdue, due this week, and dropped score panels", async () => {
    await renderAt("/app/today");
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeInTheDocument();
    expect(screen.getByText("Money overdue")).toBeInTheDocument();
    expect(screen.getByText("Invoices due this week")).toBeInTheDocument();
    expect(screen.getByText("Clients whose score dropped")).toBeInTheDocument();
  });

  it("renders /app/clients with ranked table and weight sliders", async () => {
    await renderAt("/app/clients");
    expect(await screen.findByRole("heading", { level: 1, name: "Clients" })).toBeInTheDocument();
    expect(screen.getByText("What matters to you")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Harbor & Vine" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Import CSV/i })).toBeInTheDocument();
  });

  it("renders /app/clients/:id for existing client and handles missing client", async () => {
    await renderAt("/app/clients/c-harborvine");
    expect(await screen.findByRole("heading", { level: 1, name: "Harbor & Vine" })).toBeInTheDocument();
    expect(screen.getByText("Score breakdown")).toBeInTheDocument();
    expect(screen.getByText("Manual referrals")).toBeInTheDocument();
    expect(screen.getByText("Log a headache")).toBeInTheDocument();

    cleanup();
    await renderAt("/app/clients/missing-id");
    expect(await screen.findByRole("heading", { level: 1, name: "Client not found" })).toBeInTheDocument();
  });

  it("renders /app/projects with tasks, timer, revisions, and expenses", async () => {
    await renderAt("/app/projects");
    expect(await screen.findByRole("heading", { level: 1, name: "Projects" })).toBeInTheDocument();
    expect(screen.getByText("Dashboard redesign")).toBeInTheDocument();
    expect(screen.getByText("Project expenses")).toBeInTheDocument();
  });

  it("renders /app/invoices with invoice list", async () => {
    await renderAt("/app/invoices");
    expect(await screen.findByRole("heading", { level: 1, name: "Invoices" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /NL-1044/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /NL-1047/i })).toBeInTheDocument();
  });

  it("renders /app/invoices/:id for draft and sent invoices", async () => {
    await renderAt("/app/invoices/inv-1047");
    expect(await screen.findByRole("heading", { level: 1, name: "Invoice NL-1047" })).toBeInTheDocument();
    expect(screen.getByText("Line items")).toBeInTheDocument();
    expect(screen.getByText("Polite reminder ladder")).toBeInTheDocument();

    cleanup();
    await renderAt("/app/invoices/inv-1041");
    expect(await screen.findByRole("heading", { level: 1, name: "Invoice NL-1041" })).toBeInTheDocument();
    expect(screen.getByText(/This sent invoice is locked from direct editing/i)).toBeInTheDocument();
  });

  it("renders /app/forecast with 8-week radar, leads, and warm outreach", async () => {
    await renderAt("/app/forecast");
    expect(await screen.findByRole("heading", { level: 1, name: "Forecast" })).toBeInTheDocument();
    expect(screen.getByText("Next 8 weeks")).toBeInTheDocument();
    expect(screen.getByText("Leads")).toBeInTheDocument();
    expect(screen.getByText("Warm outreach")).toBeInTheDocument();
    expect(screen.getByText("Radar settings")).toBeInTheDocument();
  });

  it("renders /app/salary with paycheck formula, disclaimer, and cashflow table", async () => {
    await renderAt("/app/salary");
    expect(await screen.findByRole("heading", { level: 1, name: "Salary" })).toBeInTheDocument();
    expect(screen.getByText(/not tax or financial advice/i)).toBeInTheDocument();
    expect(screen.getByText("Why it changed")).toBeInTheDocument();
    expect(screen.getByText("Last 6 months received")).toBeInTheDocument();
  });

  it("renders /app/review with all 5 ordered Friday review blocks", async () => {
    await renderAt("/app/review");
    expect(await screen.findByRole("heading", { level: 1, name: "Friday review" })).toBeInTheDocument();
    expect(screen.getByText("1. Money to chase")).toBeInTheDocument();
    expect(screen.getByText("2. Work waiting on clients")).toBeInTheDocument();
    expect(screen.getByText("3. Quotes to send or follow up")).toBeInTheDocument();
    expect(screen.getByText("4. Upcoming low weeks")).toBeInTheDocument();
    expect(screen.getByText("5. One client to re-price")).toBeInTheDocument();
  });

  it("renders /app/tools gated when flag is false and full 7 tools when flag is true", async () => {
    setToolsFlag(false);
    await renderAt("/app/tools");
    expect(await screen.findByRole("heading", { level: 1, name: "Tools" })).toBeInTheDocument();
    expect(screen.getByText("Tools preview is turned off")).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Fee leaks" })).not.toBeInTheDocument();

    cleanup();
    setToolsFlag(true);
    await renderAt("/app/tools");
    expect(await screen.findByRole("heading", { level: 1, name: "Tools" })).toBeInTheDocument();
    for (const tabName of [
      "Fee leaks",
      "Income goal",
      "Price rise",
      "Vacation",
      "Contract check",
      "Burnout meter",
      "Case studies",
    ]) {
      expect(screen.getByRole("tab", { name: tabName })).toBeInTheDocument();
    }
  });

  it("renders /app/settings with profile, workspace, export, tools toggle, and danger zone", async () => {
    await renderAt("/app/settings");
    expect(await screen.findByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getByText("Profile")).toBeInTheDocument();
    expect(screen.getByText("Data export")).toBeInTheDocument();
    expect(screen.getByText("Tools preview")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Delete account/i })).toBeInTheDocument();
  });

  it("renders /i/$token for sample demo token and not-found for unknown token", async () => {
    await renderAt("/i/demo-1044");
    expect(await screen.findByRole("heading", { level: 1, name: "Northlight Studio" })).toBeInTheDocument();
    expect(screen.getByText("NL-1044")).toBeInTheDocument();
    expect(screen.getByText("Harbor & Vine")).toBeInTheDocument();

    cleanup();
    await renderAt("/i/unknown-token");
    expect(await screen.findByRole("heading", { level: 1, name: "Invoice not found" })).toBeInTheDocument();
  });

  it("renders /cs/$token as honestly unavailable with no approval form or private leakage", async () => {
    const study: SanitizedCaseStudy = {
      id: "cs-1",
      share_token: "cs-demo-token",
      title: "Catalogue Site Refresh",
      client_name: "Harbor & Vine",
      project_name: "Spring catalogue site",
      summary: "Faster storefront checkout",
      challenge: "Legacy pages slowed seasonal launches.",
      approach: "Rebuilt templates with clear navigation.",
      outcome: "Faster campaign turnaround.",
      deliverables: ["Design system", "Responsive templates"],
      status: "draft",
      approved_at: null,
      approved_by: null,
      updated_at: new Date().toISOString(),
    };
    savePublicCaseStudy("cs-demo-token", study);

    await renderAt("/cs/cs-demo-token");
    expect(await screen.findByRole("heading", { level: 1, name: "Case study approval links are unavailable" })).toBeInTheDocument();
    expect(screen.queryByText("Catalogue Site Refresh")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Approve for portfolio/i })).not.toBeInTheDocument();
  });

  it("redirects signed-out visitors on /app/today to /auth", async () => {
    sessionState.value = null;
    const { router } = await renderAt("/app/today");
    await waitFor(() => expect(router.state.location.pathname).toBe("/auth"));
  });
});
