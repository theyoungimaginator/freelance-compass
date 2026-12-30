import { createFileRoute, Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Info,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, NothingYet, Page, Panel, TierBadge, Trend, WorkspaceGate } from "@/components/bits";
import { CsvImportDialog, UndoLastImportButton } from "@/components/csv-import-dialog";
import { OnboardingWizard } from "@/components/onboarding-wizard";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WeightSliders } from "@/components/weight-sliders";
import { useInsights } from "@/hooks/use-insights";
import { useIsMobile } from "@/hooks/use-mobile";
import {
  averageDaysLateForInvoices,
  DEFAULT_DEPOSIT_SETTINGS,
  depositAdvice,
  loadDepositSettings,
  type DepositSettings,
} from "@/lib/advisors";
import {
  countActiveFilters,
  DEFAULT_CLIENT_FILTERS,
  defaultDirectionForSort,
  detectPreset,
  filterAndSortClients,
  PRESET_KEYS,
  validateClientForm,
  type ClientFilters,
  type ClientSort,
  type ClientSortKey,
  type ClientStatusFilter,
  type ClientTierFilter,
} from "@/lib/client-econ";
import { isoDate, money } from "@/lib/format";
import { useLocalExt } from "@/lib/local-ext";
import { weightsFrom } from "@/lib/metrics";
import {
  applyCarryOverPlan,
  buildCarryOverPayloads,
  clearDemoClients,
  loadDemoClients,
  type DemoClientEntry,
} from "@/lib/onboarding";
import { getPlan } from "@/lib/plans";
import { SCORE_PRESETS, type PresetKey, type Weights } from "@/lib/score";
import { useDb } from "@/lib/store";
import type { WorkspaceData } from "@/lib/types";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/app/clients/")({
  head: () => ({ meta: [{ title: "Clients · ClientRank" }] }),
  component: () => <WorkspaceGate>{(data) => <Clients data={data} />}</WorkspaceGate>,
});

const STATUS_OPTIONS: Array<{ value: ClientStatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "archived", label: "Archived" },
];

const TIER_OPTIONS: Array<{ value: ClientTierFilter; label: string }> = [
  { value: "all", label: "All tiers" },
  { value: "keep", label: "Grow" },
  { value: "improve", label: "Watch" },
  { value: "raise", label: "Reprice" },
  { value: "let_go", label: "Exit review" },
  { value: "none", label: "Needs data" },
];

function SortIcon({ active, direction }: { active: boolean; direction: "asc" | "desc" }) {
  if (!active) return <ArrowUpDown className="size-3 text-muted-foreground/70" aria-hidden="true" />;
  return direction === "asc" ? (
    <ArrowUp className="size-3 text-foreground" aria-hidden="true" />
  ) : (
    <ArrowDown className="size-3 text-foreground" aria-hidden="true" />
  );
}

function Clients({ data }: { data: WorkspaceData }) {
  const db = useDb();
  const isMobile = useIsMobile();
  const ext = useLocalExt(data.workspace.id);
  const storeWeights = useMemo(() => weightsFrom(data.score_settings[0], ext), [data.score_settings, ext]);
  const [draftWeights, setDraftWeights] = useState<Weights | null>(null);
  const weights = draftWeights ?? storeWeights;
  const [weightsOpen, setWeightsOpen] = useState(false);
  const [filters, setFilters] = useState<ClientFilters>(DEFAULT_CLIENT_FILTERS);
  const [sort, setSort] = useState<ClientSort>({ key: "rank", direction: "asc" });
  const [importRefresh, setImportRefresh] = useState(0);
  const [demoClients, setDemoClients] = useState<DemoClientEntry[]>([]);
  const [depositSettings, setDepositSettings] = useState<DepositSettings>(DEFAULT_DEPOSIT_SETTINGS);

  const { now, ranked } = useInsights(data, weights);
  const target = data.workspace.target_hourly_rate;
  const currency = (data.workspace.currency || "USD").toUpperCase();
  const plan = getPlan(data.workspace.plan);
  const activePreset = useMemo(() => detectPreset(weights), [weights]);

  useEffect(() => {
    setDemoClients(loadDemoClients());
    setDepositSettings(loadDepositSettings());
  }, []);

  const activeClientsCount = useMemo(
    () => data.clients.filter((c) => c.status === "active").length,
    [data.clients],
  );
  const totalOwed = useMemo(() => ranked.reduce((sum, v) => sum + v.owed, 0), [ranked]);

  const openProjectClientIds = useMemo(() => {
    const ids = new Set<string>();
    for (const p of data.projects) {
      if (p.status === "active" || p.status === "waiting") ids.add(p.client_id);
    }
    return ids;
  }, [data.projects]);

  const invoicesByClient = useMemo(() => {
    const map = new Map<string, WorkspaceData["invoices"]>();
    for (const inv of data.invoices) {
      const list = map.get(inv.client_id);
      if (list) list.push(inv);
      else map.set(inv.client_id, [inv]);
    }
    return map;
  }, [data.invoices]);

  const visible = useMemo(
    () => filterAndSortClients(ranked, filters, sort, openProjectClientIds),
    [ranked, filters, sort, openProjectClientIds],
  );
  const activeFilterCount = countActiveFilters(filters);

  const save = (w: Weights) => {
    setDraftWeights(null);
    db.saveSettings("score_settings", {
      w_profit: w.profit,
      w_payment: w.payment,
      w_scope: w.scope,
      w_calm: w.headache,
      w_volume: 0,
      w_loyalty: w.loyalty,
      w_headache: w.headache,
      w_speed: w.speed,
      w_referrals: w.referrals,
    });
  };

  const applyPreset = (key: PresetKey) => {
    const next = { ...SCORE_PRESETS[key].weights };
    save(next);
    toast.success(`Applied "${SCORE_PRESETS[key].label}" preset`);
  };

  const toggleSort = (key: ClientSortKey) => {
    setSort((prev) =>
      prev.key === key
        ? { key, direction: prev.direction === "asc" ? "desc" : "asc" }
        : { key, direction: defaultDirectionForSort(key) },
    );
  };

  const carryOver = () => {
    const planResult = buildCarryOverPayloads(demoClients, data.clients);
    const count = applyCarryOverPlan(planResult, {
      insertClient: (client) => db.insert("clients", client),
      insertInteraction: (interaction) => db.insert("interactions", interaction),
    });
    clearDemoClients();
    setDemoClients([]);
    toast.success(`Carried over ${count} ${count === 1 ? "client" : "clients"}`, {
      description:
        planResult.skippedDuplicates.length > 0
          ? `Skipped ${planResult.skippedDuplicates.length} duplicate${planResult.skippedDuplicates.length === 1 ? "" : "s"}.`
          : "Your quick-start preview list has been added.",
    });
  };

  const renderSortHeader = (key: ClientSortKey, label: string, align: "left" | "right" = "left", className?: string, title?: string) => {
    const isActive = sort.key === key;
    const ariaSort = isActive ? (sort.direction === "asc" ? "ascending" : "descending") : "none";
    return (
      <th
        scope="col"
        aria-sort={ariaSort}
        className={cn("px-3 py-2 font-medium", align === "right" && "text-right", className)}
        title={title}
      >
        <button
          type="button"
          onClick={() => toggleSort(key)}
          className={cn(
            "inline-flex items-center gap-1 whitespace-nowrap rounded transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            isActive ? "text-foreground" : "text-muted-foreground",
            align === "right" && "flex-row-reverse",
          )}
        >
          <span>{label}</span>
          <SortIcon active={isActive} direction={sort.direction} />
        </button>
      </th>
    );
  };

  const freeLimit = plan.limits.clients;
  const atOrOverFreeLimit = freeLimit !== null && activeClientsCount >= freeLimit;

  return (
    <Page
      title="Clients"
      description="Ranked by profitability, reliability, and stress. Move a slider or switch presets to re-rank."
      actions={<AddClient />}
    >
      <div className="space-y-4">
        {/* Toolbar: CSV import, undo, priority wizard, and compact summary */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CsvImportDialog data={data} onImported={() => setImportRefresh((k) => k + 1)} />
            <OnboardingWizard onApply={(w) => save(w)} />
            <UndoLastImportButton refreshKey={importRefresh} onUndone={() => setImportRefresh((k) => k + 1)} />
          </div>
          {data.clients.length > 0 ? (
            <p className="num text-xs text-muted-foreground">
              {activeClientsCount} active
              {freeLimit !== null ? ` of ${freeLimit} (${plan.name} plan)` : ""}
              {totalOwed > 0 ? ` · ${money(totalOwed, currency)} owed` : ""}
            </p>
          ) : null}
        </div>

        {/* Soft Free-plan client limit info banner — never locks existing records */}
        {atOrOverFreeLimit ? (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-lg border border-border bg-secondary/60 px-3 py-2.5 text-sm"
          >
            <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {plan.name} plan includes up to {freeLimit} active clients.
              </span>{" "}
              You currently have {activeClientsCount} active. All existing client records remain accessible and editable while subscription billing is in preview.
            </div>
          </div>
        ) : null}

        {/* Carry-over banner from landing page 3-client localStorage demo */}
        {demoClients.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2.5 text-sm">
            <div className="min-w-0">
              <p className="font-medium">
                Carry over {demoClients.length} {demoClients.length === 1 ? "client" : "clients"} from your quick-start preview
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {demoClients.map((c) => c.name).join(", ")}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" onClick={carryOver}>
                Carry over
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  clearDemoClients();
                  setDemoClients([]);
                }}
              >
                Dismiss
              </Button>
            </div>
          </div>
        ) : null}

        {data.clients.length === 0 ? (
          <NothingYet data={data} what="clients" />
        ) : (
          <>
            <Panel
              title="What matters to you"
              aside={
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      "rounded border px-1.5 py-0.5 text-[0.6875rem] font-medium leading-none",
                      activePreset === "custom"
                        ? "border-dashed border-border text-foreground"
                        : "border-primary/40 bg-primary/10 text-primary",
                    )}
                  >
                    {activePreset === "custom" ? "Custom" : SCORE_PRESETS[activePreset].label}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    className="md:hidden"
                    aria-expanded={weightsOpen}
                    onClick={() => setWeightsOpen((prev) => !prev)}
                  >
                    <SlidersHorizontal className="size-3.5" />
                    {weightsOpen ? "Hide" : "Weights"}
                    {weightsOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  </Button>
                </div>
              }
            >
              <div className="space-y-3 p-3">
                {/* Preset selector */}
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Ranking presets">
                  {PRESET_KEYS.map((key) => {
                    const isCurrent = activePreset === key;
                    return (
                      <Button
                        key={key}
                        type="button"
                        size="xs"
                        variant={isCurrent ? "default" : "outline"}
                        aria-pressed={isCurrent}
                        title={SCORE_PRESETS[key].description}
                        onClick={() => applyPreset(key)}
                      >
                        {SCORE_PRESETS[key].label}
                      </Button>
                    );
                  })}
                  {activePreset === "custom" ? (
                    <span className="ml-1 text-xs text-muted-foreground">
                      Weights adjusted from presets
                    </span>
                  ) : (
                    <span className="ml-1 hidden text-xs text-muted-foreground sm:inline">
                      {SCORE_PRESETS[activePreset].description}
                    </span>
                  )}
                </div>

                {/* Collapsible sliders on mobile, always expanded on desktop */}
                <div className={cn("border-t pt-3", weightsOpen ? "block" : "hidden md:block")}>
                  <WeightSliders weights={weights} onChange={setDraftWeights} onCommit={save} />
                </div>

                <p className="border-t pt-2.5 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">How ranking works:</span> Each client is scored 0–100 from up to 7 factors weighted by your sliders above. Factors with no data are left out so new clients are not penalized; scores under 50% confidence show Needs data.
                </p>
              </div>
            </Panel>

            <Panel>
              {/* Search & filter bar */}
              <div className="space-y-2.5 border-b px-3 py-2.5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative min-w-0 flex-1">
                    <Search
                      className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      aria-label="Search clients"
                      placeholder="Search name, contact, or email..."
                      value={filters.search}
                      onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                      className="h-8 pl-8 text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                    <Select
                      value={filters.status}
                      onValueChange={(value) =>
                        setFilters((prev) => ({ ...prev, status: value as ClientStatusFilter }))
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label="Filter by status"
                        className="h-8 w-full bg-card text-xs sm:w-[8.25rem]"
                      >
                        <SelectValue placeholder="All statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        {STATUS_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value} className="text-xs">
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={filters.tier}
                      onValueChange={(value) =>
                        setFilters((prev) => ({ ...prev, tier: value as ClientTierFilter }))
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        aria-label="Filter by score tier"
                        className="h-8 w-full bg-card text-xs sm:w-[8.25rem]"
                      >
                        <SelectValue placeholder="All tiers" />
                      </SelectTrigger>
                      <SelectContent>
                        {TIER_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value} className="text-xs">
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick filters">
                    <Button
                      type="button"
                      size="xs"
                      variant={filters.hasOverdue ? "default" : "outline"}
                      aria-pressed={filters.hasOverdue}
                      onClick={() => setFilters((prev) => ({ ...prev, hasOverdue: !prev.hasOverdue }))}
                    >
                      Has overdue
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={filters.hasOpenProject ? "default" : "outline"}
                      aria-pressed={filters.hasOpenProject}
                      onClick={() => setFilters((prev) => ({ ...prev, hasOpenProject: !prev.hasOpenProject }))}
                    >
                      Open project
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant={filters.lowConfidence ? "default" : "outline"}
                      aria-pressed={filters.lowConfidence}
                      onClick={() => setFilters((prev) => ({ ...prev, lowConfidence: !prev.lowConfidence }))}
                    >
                      Low confidence (&lt;50%)
                    </Button>
                    {activeFilterCount > 0 ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => setFilters(DEFAULT_CLIENT_FILTERS)}
                      >
                        <X className="size-3" />
                        Clear ({activeFilterCount})
                      </Button>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="num text-xs text-muted-foreground">
                      {visible.length} of {ranked.length}
                    </span>
                    {isMobile ? (
                      <Select
                        value={`${sort.key}:${sort.direction}`}
                        onValueChange={(value) => {
                          const [k, d] = value.split(":") as [ClientSortKey, "asc" | "desc"];
                          setSort({ key: k, direction: d });
                        }}
                      >
                        <SelectTrigger size="sm" aria-label="Sort clients" className="h-7 w-[10.5rem] bg-card text-xs">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="rank:asc" className="text-xs">Rank (best first)</SelectItem>
                          <SelectItem value="rank:desc" className="text-xs">Rank (lowest first)</SelectItem>
                          <SelectItem value="client:asc" className="text-xs">Client (A–Z)</SelectItem>
                          <SelectItem value="score:desc" className="text-xs">Score (high–low)</SelectItem>
                          <SelectItem value="realRate:desc" className="text-xs">Real rate (high–low)</SelectItem>
                          <SelectItem value="owed:desc" className="text-xs">Owed (high–low)</SelectItem>
                          <SelectItem value="trend:desc" className="text-xs">Trend (improving)</SelectItem>
                        </SelectContent>
                      </Select>
                    ) : null}
                  </div>
                </div>
              </div>

              {visible.length === 0 ? (
                <EmptyState
                  title="No matching clients"
                  body="Try adjusting your search or clearing the active filters."
                  action={
                    <Button size="sm" variant="outline" onClick={() => setFilters(DEFAULT_CLIENT_FILTERS)}>
                      Clear filters
                    </Button>
                  }
                />
              ) : isMobile ? (
                /* Purpose-built 375px mobile client summary cards */
                <ul className="divide-y md:hidden" aria-label="Clients list">
                  {visible.map((v) => {
                    const cInvoices = invoicesByClient.get(v.client.id) ?? [];
                    const avgLate = averageDaysLateForInvoices(cInvoices, now);
                    const deposit = depositAdvice({
                      tierKey: v.tier.key,
                      tierLabel: v.tier.label,
                      avgDaysLate: avgLate,
                      settings: depositSettings,
                    });
                    return (
                      <li key={v.client.id}>
                        <Link
                          to="/app/clients/$clientId"
                          params={{ clientId: v.client.id }}
                          className="block space-y-2 px-3 py-3 transition-colors hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="num text-xs text-muted-foreground">#{v.rank}</span>
                                <span className="truncate font-medium">{v.client.name}</span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                <TierBadge tier={v.tier} />
                                {v.client.status !== "active" ? (
                                  <span className="rounded border border-border px-1.5 py-0.5 text-[0.6875rem] capitalize leading-none text-muted-foreground">
                                    {v.client.status}
                                  </span>
                                ) : null}
                                {v.used < 7 && v.score !== null ? (
                                  <span className="num text-xs text-muted-foreground">
                                    {v.used}/7 · {Math.round(v.confidence * 100)}%
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <span className="num text-lg font-medium">
                                {v.score === null ? "—" : Math.round(v.score)}
                              </span>
                              <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                            </div>
                          </div>

                          <div className="grid grid-cols-3 gap-2 border-t border-border/60 pt-2 text-xs">
                            <div>
                              <div className="text-muted-foreground">Real rate</div>
                              <div
                                className={cn(
                                  "num font-medium",
                                  v.realRate !== null && v.realRate < target && "text-destructive",
                                )}
                              >
                                {v.realRate === null ? "—" : `${money(v.realRate, currency)}/h`}
                              </div>
                            </div>
                            <div>
                              <div className="text-muted-foreground">Owed</div>
                              <div className={cn("num font-medium", v.overdue > 0 && "text-destructive")}>
                                {v.owed > 0 ? money(v.owed, currency) : "—"}
                                {v.overdue > 0 ? <span className="ml-1 font-sans font-normal">late</span> : null}
                              </div>
                            </div>
                            <div className="text-right">
                              <div className="text-muted-foreground">Trend</div>
                              <div className="mt-0.5 flex justify-end">
                                <Trend value={v.trend} />
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[0.6875rem] text-muted-foreground">
                            <span>Suggested deposit: {deposit.percentage}%</span>
                            {v.multiplier !== null && v.multiplier > 1 ? (
                              <span className="num text-warn">{v.multiplier.toFixed(2)}× rate hint</span>
                            ) : null}
                          </div>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                /* Desktop ranked table */
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[44rem] text-left">
                    <thead className="border-b text-xs text-muted-foreground">
                      <tr>
                        {renderSortHeader("rank", "#", "left", "w-12")}
                        {renderSortHeader("client", "Client")}
                        {renderSortHeader("score", "Score", "right")}
                        <th scope="col" className="px-3 py-2 font-medium">Tier</th>
                        {renderSortHeader(
                          "realRate",
                          "Real rate",
                          "right",
                          undefined,
                          `Collected minus expenses ÷ hours tracked. Target ${money(target, currency)}/h`,
                        )}
                        {renderSortHeader("owed", "Owed", "right")}
                        <th
                          scope="col"
                          className="px-3 py-2 text-right font-medium"
                          title="Suggestion only — Headache Tax multiplier & upfront deposit"
                        >
                          Advisor hint
                        </th>
                        {renderSortHeader("trend", "Trend")}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {visible.map((v) => {
                        const cInvoices = invoicesByClient.get(v.client.id) ?? [];
                        const avgLate = averageDaysLateForInvoices(cInvoices, now);
                        const deposit = depositAdvice({
                          tierKey: v.tier.key,
                          tierLabel: v.tier.label,
                          avgDaysLate: avgLate,
                          settings: depositSettings,
                        });
                        return (
                          <tr key={v.client.id} className="hover:bg-accent/40">
                            <td className="num px-3 py-2 text-muted-foreground">{v.rank}</td>
                            <td className="px-3 py-2">
                              <Link
                                to="/app/clients/$clientId"
                                params={{ clientId: v.client.id }}
                                className="font-medium hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                              >
                                {v.client.name}
                              </Link>
                              {v.client.status !== "active" ? (
                                <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-[0.6875rem] capitalize leading-none text-muted-foreground">
                                  {v.client.status}
                                </span>
                              ) : null}
                              {v.used < 7 && v.score !== null ? (
                                <span className="ml-2 text-xs text-muted-foreground">
                                  {v.used} of 7 factors
                                </span>
                              ) : null}
                            </td>
                            <td className="num px-3 py-2 text-right text-base font-medium">
                              {v.score === null ? "—" : Math.round(v.score)}
                            </td>
                            <td className="px-3 py-2">
                              <TierBadge tier={v.tier} />
                            </td>
                            <td
                              className={cn(
                                "num px-3 py-2 text-right",
                                v.realRate !== null && v.realRate < target && "text-destructive",
                              )}
                            >
                              {v.realRate === null ? (
                                <span className="text-muted-foreground">—</span>
                              ) : (
                                `${money(v.realRate, currency)}/h`
                              )}
                            </td>
                            <td className={cn("num px-3 py-2 text-right", v.overdue > 0 && "text-destructive")}>
                              {v.owed > 0 ? money(v.owed, currency) : <span className="text-muted-foreground">—</span>}
                              {v.overdue > 0 ? <span className="ml-1 font-sans text-xs">overdue</span> : null}
                            </td>
                            <td
                              className="num px-3 py-2 text-right text-xs text-muted-foreground"
                              title={`Suggested deposit: ${deposit.reason}`}
                            >
                              <span>{deposit.percentage}% dep</span>
                              {v.multiplier !== null && v.multiplier > 1 ? (
                                <span className="ml-1.5 text-warn">{v.multiplier.toFixed(2)}×</span>
                              ) : null}
                            </td>
                            <td className="px-3 py-2">
                              <Trend value={v.trend} history={v.history} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <p className="text-xs text-muted-foreground">
              Real rate is collected revenue minus tracked expenses divided by every hour logged, against your target of {money(target, currency)}/h. Advisor hints are suggestions only (upfront deposit % and Headache Tax multiplier). Trend compares with four weeks ago.
            </p>
          </>
        )}
      </div>
    </Page>
  );
}

function AddClient() {
  const db = useDb();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [email, setEmail] = useState("");
  const [errors, setErrors] = useState<{ name?: string; email?: string }>({});
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setName("");
    setContact("");
    setEmail("");
    setErrors({});
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setErrors({});
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus /> Add client
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Add client</DialogTitle>
        </DialogHeader>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            const res = validateClientForm({ name, email });
            if (!res.ok) {
              setErrors({
                ...(res.nameError ? { name: res.nameError } : {}),
                ...(res.emailError ? { email: res.emailError } : {}),
              });
              if (res.nameError) nameRef.current?.focus();
              else if (res.emailError) emailRef.current?.focus();
              return;
            }
            db.insert("clients", {
              name: res.cleanName,
              contact_name: contact.trim() || null,
              email: res.cleanEmail,
              status: "active",
              notes: null,
              first_worked_on: isoDate(new Date()),
            });
            reset();
            setOpen(false);
            toast.success(`Added ${res.cleanName}`);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="client-name">Client name</Label>
            <Input
              ref={nameRef}
              id="client-name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (errors.name) setErrors(({ name: _n, ...rest }) => rest);
              }}
              maxLength={160}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name ? "client-name-err" : undefined}
              required
            />
            {errors.name ? (
              <p id="client-name-err" className="text-xs text-destructive">
                {errors.name}
              </p>
            ) : null}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="client-contact">Contact person</Label>
            <Input
              id="client-contact"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              maxLength={160}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="client-email">Email</Label>
            <Input
              ref={emailRef}
              id="client-email"
              type="email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (errors.email) setErrors(({ email: _e, ...rest }) => rest);
              }}
              maxLength={255}
              aria-invalid={Boolean(errors.email)}
              aria-describedby={errors.email ? "client-email-err" : undefined}
            />
            {errors.email ? (
              <p id="client-email-err" className="text-xs text-destructive">
                {errors.email}
              </p>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="submit">Add client</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
