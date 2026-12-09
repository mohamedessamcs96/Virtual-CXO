"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Info,
  LoaderCircle,
  ChevronDown,
  ChevronRight,
  FileDown,
  FlaskConical,
  MessagesSquare,
  TriangleExclamationPoint,
} from "lucide-react";
import { AGENTS } from "@/lib/agents";
import { errorText, explainError, useCompany, useCreateSession, useDriverTree, useKpis, useLevers, useRecommendations } from "@/lib/api";
import { isGuided } from "@/lib/company";
import { StartHere } from "@/components/start-here";
import { MonthlyCloseCard } from "@/components/monthly-close";
import { RecommendationCard } from "@/components/recommendation-card";
import type { DriverNode, KpiTile, RiskFlag } from "@/lib/types";
import { cn, fmtPct, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { HistoryChart, Sparkline } from "@/components/charts/charts";
import { EstimateText, Num } from "@/components/num";
import { useAsk } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { PageHeader, Skeleton } from "@/components/ui/misc";
import { Tooltip } from "@/components/ui/tooltip";

export default function DashboardPage() {
  // A KPI card can open its node in the driver tree, so the number leads to its explanation.
  const [nodeId, setNodeId] = React.useState<string | null>(null);
  // Guided mode (small firms): a start-here checklist, and the driver tree and Scenario Lab stay out of the way.
  const guided = isGuided(useCompany().data);
  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Your company today"
        title="Dashboard"
        description="What needs your decision first, then where the company stands against plan."
        actions={
          <div className="flex flex-wrap gap-2">
            <ReportButton />
            {/* Asking the board lives in the top bar ("New decision"); a second copy here only splits attention. */}
            {guided ? null : (
              <Button variant="secondary" asChild>
                <Link href="/app/scenario-lab">
                  <FlaskConical /> Open Scenario Lab
                </Link>
              </Button>
            )}
          </div>
        }
      />
      {guided ? <StartHere /> : null}
      <section aria-labelledby="decide" className="space-y-4">
        <StepHeading id="decide" n={1} title="What needs your decision" />
        <TopRecommendations />
        <RiskAlerts />
      </section>
      <div id="monthly-close" className="scroll-mt-20">
        <MonthlyCloseCard />
      </div>
      <section aria-labelledby="stands" className="space-y-4">
        <StepHeading id="stands" n={2} title="Where your company stands" />
        <KpiBand onOpenNode={setNodeId} />
        {guided && !nodeId ? null : <DriverTreeCard selectedId={nodeId} onSelect={setNodeId} />}
      </section>
    </div>
  );
}

/** Numbered section heading: gives the page a reading order (1, then 2). */
function StepHeading({ id, n, title, children }: { id: string; n: number; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <h2 id={id} className="flex items-center gap-2.5 text-lg font-semibold">
        <span className="num flex size-6 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground" aria-hidden>
          {n}
        </span>
        {title}
      </h2>
      {children}
    </div>
  );
}

/** Downloads the board report PDF the backend builds with ReportLab (takes a few seconds). */
function ReportButton() {
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setFailed(null);
    try {
      const res = await fetch("/api/v1/report", { cache: "no-store" });
      if (!res.ok) throw new Error(explainError(res.status, await res.json().catch(() => null)));
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "mashura-board-report.pdf";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setFailed(errorText(e, "The report couldn't be created. Try again."));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Button variant="secondary" onClick={download} disabled={busy}>
        {busy ? <LoaderCircle className="animate-spin" /> : <FileDown />}
        {busy ? "Preparing report…" : failed ? "Try the report again" : "Board report (PDF)"}
      </Button>
      {failed ? (
        <span role="alert" className="max-w-xs text-end text-xs text-danger">
          {failed}
        </span>
      ) : null}
    </span>
  );
}

// ---------------------------------------------------------------------------
// KPI band
// ---------------------------------------------------------------------------

/** Plain definitions, shown on every card: what the number is and how it is worked out. */
const KPI_INFO: Record<string, { what: string; how: string; open?: { node?: string; href?: string; label: string } }> = {
  cash_runway_months: { what: "How many months of total cost your cash could pay for. A liquidity check, not runway.", how: "Cash at month end ÷ average monthly direct cost plus operating expense over the last 3 months.", open: { href: "/app/scenario-lab", label: "Test it in the Scenario Lab" } },
  runway_months: { what: "How long cash lasts if the business keeps losing money at the current rate.", how: "Cash at month end ÷ average monthly operating loss over the last 3 months.", open: { href: "/app/scenario-lab", label: "Test it in the Scenario Lab" } },
  op_profit_month: { what: "What the month earned after every cost.", how: "Revenue − direct cost − operating expense.", open: { node: "operating_profit", label: "See what drives it" } },
  revenue_vs_plan: { what: "Revenue booked in the month against your monthly plan (or its own trend if you set no plan).", how: "Revenue for the month, compared with the plan you entered.", open: { node: "revenue", label: "See what drives it" } },
  gross_margin_pct: { what: "The share of revenue left after the direct cost of delivering it.", how: "(Revenue − direct cost) ÷ revenue for the month.", open: { node: "gross_profit", label: "See what drives it" } },
};

function KpiBand({ onOpenNode }: { onOpenNode: (id: string) => void }) {
  const { data, isLoading } = useKpis();
  if (isLoading || !data)
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[170px] rounded-xl" />
        ))}
      </div>
    );
  return (
    <section aria-label="Key metrics" className="space-y-2">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {data.kpis.map((k) => (
          <KpiCard key={k.id} k={k} onOpenNode={onOpenNode} />
        ))}
      </div>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[11px] text-muted-foreground">
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 rounded" style={{ background: "var(--chart-1)" }} aria-hidden /> Actual</span>
        <span className="flex items-center gap-1.5"><span className="w-4 border-t-2 border-dashed" style={{ borderColor: "var(--chart-1)" }} aria-hidden /> Forecast, next 3 months</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-4 rounded-sm" style={{ background: "var(--chart-band)" }} aria-hidden /> Likely range: 8 in 10 outcomes land inside it</span>
        <span>Hover a chart for each month&apos;s value.</span>
      </p>
    </section>
  );
}

/** The number read out in one plain sentence, always visible, so a card needs no tooltip to be understood. */
function plainLine(k: KpiTile): React.ReactNode {
  const v = k.value.p50;
  const b = (t: string) => <span className="num font-medium text-foreground">{t}</span>;
  switch (k.id) {
    case "cash_runway_months":
      return <>If no money came in, today&apos;s cash would pay every cost for {b(`${v.toFixed(1)} months`)}.</>;
    case "runway_months":
      return <>If losses stay at the last 3 months&apos; average, cash runs out in about {b(`${v.toFixed(0)} months`)}.</>;
    case "revenue_vs_plan":
      return <>Sales booked in the month, before any cost.</>;
    case "gross_margin_pct":
      return <>Of every EGP 100 of sales, {b(`EGP ${v.toFixed(0)}`)} is left after the direct cost of delivering it.</>;
    case "op_profit_month":
      return <>What the month earned after every cost. A minus sign means a loss.</>;
    default:
      return null;
  }
}

function compareText(k: KpiTile) {
  if (k.delta_pct == null) return null;
  if (k.id === "revenue_vs_plan") return `${fmtPct(k.delta_pct, { sign: true })} vs ${(k.target_label ?? "plan").toLowerCase()}`;
  if (k.id === "gross_margin_pct") return `${fmtPct(k.delta_pct, { sign: true }).replace("%", "")} points vs last month`;
  return `${fmtPct(k.delta_pct, { sign: true })} vs last month`;
}

function KpiCard({ k, onOpenNode }: { k: KpiTile; onOpenNode: (id: string) => void }) {
  const good = k.delta_pct == null ? null : k.direction === "higher_is_better" ? k.delta_pct >= 0 : k.delta_pct <= 0;
  const info = KPI_INFO[k.id];
  const isRevenue = k.id === "revenue_vs_plan";
  const gap = k.target != null ? k.value.p50 - k.target : null;
  const open = info?.open;
  return (
    <Card className={cn("relative flex flex-col", open && "transition-colors hover:border-primary/40 hover:bg-muted/20")}>
      <CardHeader className="pb-1">
        <span className="relative z-10 flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
          {k.label}
          {info ? (
            <Tooltip content={<span className="block max-w-64 space-y-1"><span className="block">{info.what}</span><span className="block opacity-80">{info.how}</span></span>}>
              <button type="button" className="inline-flex text-muted-foreground hover:text-foreground" aria-label={`How ${k.label} is calculated`}>
                <Info className="size-3.5" />
              </button>
            </Tooltip>
          ) : null}
        </span>
        <Tooltip content={`Owned by the ${AGENTS[k.owner_agent].name}`}>
          <span tabIndex={0} className="relative z-10">
            <AgentAvatar id={k.owner_agent} size="sm" />
          </span>
        </Tooltip>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <EstimateText e={k.value} className="text-2xl font-semibold tracking-tight" rangeClassName="whitespace-nowrap" />
          {compareText(k) ? (
            <Tooltip content={k.id === "revenue_vs_plan" ? "How far this month's revenue is above (+) or below (−) your plan." : "Change from last month's value. Green is good for this number, red is bad."}>
              <span tabIndex={0} className={cn("num shrink-0 cursor-help text-xs font-medium", good ? "text-success" : "text-danger")}>{compareText(k)}</span>
            </Tooltip>
          ) : null}
        </div>
        {plainLine(k) ? <p className="text-xs leading-relaxed text-muted-foreground">{plainLine(k)}</p> : null}
        <div className="relative z-10">
          <Sparkline data={k.series} unit={k.value.unit} />
        </div>
        {k.target != null && gap != null ? (
          <p className="text-xs text-muted-foreground">
            {k.target_label ?? (isRevenue ? "Plan" : k.id === "cash_runway_months" ? "Safety target" : "Target")} {fmtValue(k.target, k.value.unit)} ·{" "}
            <span className={cn("font-medium", (k.direction === "higher_is_better" ? gap >= 0 : gap <= 0) ? "text-success" : "text-danger")}>
              {fmtValue(Math.abs(gap), k.value.unit)} {(k.direction === "higher_is_better" ? gap >= 0 : gap <= 0) ? "ahead" : "short"}
            </span>
          </p>
        ) : null}
        {open ? (
          <div className="mt-auto pt-1">
            {open.href ? (
              <Link href={open.href} className="inline-flex items-center gap-1 text-xs text-muted-foreground after:absolute after:inset-0 after:rounded-xl hover:text-foreground">
                {open.label} <ArrowRight className="size-3" />
              </Link>
            ) : (
              <button type="button" onClick={() => onOpenNode(open.node!)} className="inline-flex items-center gap-1 text-xs text-muted-foreground after:absolute after:inset-0 after:rounded-xl hover:text-foreground">
                {open.label} <ArrowRight className="size-3" />
              </button>
            )}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

const SEVERITY: Record<RiskFlag["severity"], { label: string; tone: "danger" | "warning" | "neutral"; ring: string }> = {
  high: { label: "High", tone: "danger", ring: "border-danger/40 bg-danger-soft/30" },
  medium: { label: "Medium", tone: "warning", ring: "border-warning/40 bg-warning-soft/30" },
  low: { label: "Low", tone: "neutral", ring: "" },
};

/** Risks the monitoring rules see now: how bad, how far off, and the next step. */
function RiskAlerts() {
  const { data } = useKpis();
  const router = useRouter();
  const create = useCreateSession();
  const flags = [...(data?.risk_flags ?? [])].sort((a, b) => ["high", "medium", "low"].indexOf(a.severity) - ["high", "medium", "low"].indexOf(b.severity));
  if (!flags.length) return null;
  const act = (r: RiskFlag) => {
    if (r.action?.href) return router.push(r.action.href);
    if (r.action?.question) create.mutate({ question: r.action.question, horizon_months: 12, depth: "standard", participants: ["cfo", "cmo", "cso", "chro"] }, { onSuccess: (s) => router.push(`/app/decision-room/${s.id}`) });
  };
  return (
    <section aria-labelledby="risks" className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id="risks" className="px-1 text-[13px] font-medium text-muted-foreground">Risks to watch · {flags.length}</h3>
        <p className="text-xs text-muted-foreground">Most serious first</p>
      </div>
      <div className={cn("grid gap-4", flags.length > 1 && "lg:grid-cols-2")}>
        {flags.map((r) => {
          const sev = SEVERITY[r.severity];
          return (
            <Card key={r.id} className={cn("flex flex-col", sev.ring)}>
              <CardContent className="flex flex-1 flex-col gap-3 pt-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2">
                    <TriangleExclamationPoint className={cn("mt-0.5 size-4 shrink-0", r.severity === "high" ? "text-danger" : "text-warning")} aria-hidden />
                    <div>
                      <h3 className="text-sm font-semibold leading-snug">{r.title}</h3>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {r.detail} <Num prov={r.prov} className="text-xs">source</Num>
                      </p>
                    </div>
                  </div>
                  <Badge tone={sev.tone}>{sev.label} risk</Badge>
                </div>
                {r.gap ? (
                  <dl className="grid grid-cols-3 gap-2 rounded-lg bg-card/70 p-2.5 text-xs">
                    <div>
                      <dt className="text-muted-foreground">Now</dt>
                      <dd className="num font-semibold">{r.gap.now}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Your target</dt>
                      <dd className="num font-semibold">{r.gap.target}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground">Difference</dt>
                      <dd className="num font-semibold">{r.gap.difference}</dd>
                    </div>
                  </dl>
                ) : null}
                {r.action ? (
                  <div className="mt-auto">
                    <Button size="sm" variant="secondary" onClick={() => act(r)} disabled={create.isPending}>
                      {create.isPending ? <LoaderCircle className="animate-spin" /> : r.action.href ? <FlaskConical /> : <MessagesSquare />} {r.action.label}
                    </Button>
                  </div>
                ) : null}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </section>
  );
}


// ---------------------------------------------------------------------------
// Driver tree
// ---------------------------------------------------------------------------

const LOWER_IS_BETTER = new Set(["cac_meta", "direct_cost", "delivery_payroll", "contractors"]);

function varianceTone(n: DriverNode) {
  const bad = LOWER_IS_BETTER.has(n.id) ? n.variance > 0 : n.variance < 0;
  const mag = Math.abs(n.variance);
  if (mag < 0.03) return { tone: "neutral" as const, label: "On forecast" };
  if (!bad) return { tone: "success" as const, label: "Ahead of forecast" };
  return mag < 0.08 ? { tone: "warning" as const, label: "Behind forecast" } : { tone: "danger" as const, label: "Well behind forecast" };
}

const TONE_BAR: Record<string, string> = {
  neutral: "bg-muted-foreground/40",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
};

function findNode(n: DriverNode, id: string): DriverNode | null {
  if (n.id === id) return n;
  for (const c of n.children ?? []) {
    const f = findNode(c, id);
    if (f) return f;
  }
  return null;
}

function DriverTreeCard({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string | null) => void }) {
  const { data, isLoading } = useDriverTree();
  const selected = data && selectedId ? findNode(data.root, selectedId) : null;
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (selectedId) ref.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [selectedId]);
  return (
    <Card className="min-w-0 scroll-mt-20" ref={ref}>
      <CardHeader>
        <div>
          <CardTitle>Why the numbers moved</CardTitle>
          <CardDescription>The driver tree, from operating profit down to the levers you can pull. Select a line for its history and levers.</CardDescription>
          <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
            <li><span className="font-medium text-foreground/80">Forecast:</span> what we expected for the month from your past months.</li>
            <li><span className="font-medium text-foreground/80">Actual:</span> what you entered for the month.</li>
            <li><span className="font-medium text-foreground/80">vs forecast:</span> how far Actual landed above (+) or below (−) Forecast, in percent. The bar colour says whether that is good or bad for this line.</li>
            <li><span className="font-medium text-foreground/80">Small text under a line:</span> the advisor who watches it (Chair for the overall result, CFO for money, CMO for marketing, CSO for sales, COO for delivery).</li>
          </ul>
        </div>
        <div className="hidden shrink-0 items-center gap-3 text-[11px] text-muted-foreground md:flex" aria-hidden>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-success" />Ahead</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-warning" />Behind</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-danger" />Well behind</span>
        </div>
      </CardHeader>
      <CardContent className="px-2 sm:px-3">
        {isLoading || !data ? (
          <div className="space-y-2 px-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-10" style={{ marginLeft: `${(i % 3) * 20}px` }} />
            ))}
          </div>
        ) : (
          <>
            <div className="mb-1 hidden items-center gap-3 border-b px-3 pb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground sm:flex" aria-hidden>
              <span className="flex-1">Line</span>
              <span className="w-28 text-end">Forecast</span>
              <span className="w-24 text-end">Actual</span>
              <span className="w-20 whitespace-nowrap text-center">vs forecast</span>
            </div>
            <ul role="tree" aria-label="Driver tree" className="space-y-0.5">
              <TreeRow node={data.root} depth={0} onSelect={(n) => onSelect(n.id)} selectedId={selectedId} defaultOpen />
            </ul>
          </>
        )}
      </CardContent>
      <NodeDrawer node={selected} onClose={() => onSelect(null)} />
    </Card>
  );
}

function TreeRow({ node, depth, onSelect, selectedId, defaultOpen }: { node: DriverNode; depth: number; onSelect: (n: DriverNode) => void; selectedId: string | null; defaultOpen?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen || depth < 3);
  const hasChildren = !!node.children?.length;
  const v = varianceTone(node);
  const isSel = selectedId === node.id;
  return (
    <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={isSel}>
      <div className={cn("group flex items-center gap-1 rounded-lg pe-2 transition-colors", isSel ? "bg-primary-soft ring-1 ring-primary/30" : "hover:bg-muted/70")}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={cn("flex size-7 shrink-0 items-center justify-center rounded-md border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground", !hasChildren && "invisible")}
          aria-label={open ? `Collapse ${node.label}` : `Expand ${node.label}`}
          tabIndex={hasChildren ? 0 : -1}
        >
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
        <button type="button" onClick={() => onSelect(node)} className="flex min-w-0 flex-1 items-center gap-3 py-2 text-start">
          <span className={cn("h-7 w-1 shrink-0 rounded-full", TONE_BAR[v.tone])} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-sm", depth === 0 ? "font-semibold" : "font-medium")}>{node.label}</span>
            <span className="block text-[11px] text-muted-foreground">
              {AGENTS[node.owner_agent].short}
              {node.levers.length ? ` · ${node.levers.length} lever${node.levers.length > 1 ? "s" : ""}` : ""}
            </span>
          </span>
          <span className="num hidden w-28 text-end text-[13px] text-muted-foreground sm:block">{fmtValue(node.forecast, node.unit)}</span>
          <span className="w-24 text-end">
            <span className="num block text-sm font-medium">{fmtValue(node.value, node.unit)}</span>
            <span className="num block text-[11px] text-muted-foreground sm:hidden">forecast {fmtValue(node.forecast, node.unit)}</span>
          </span>
          <Badge tone={v.tone} className="num w-20 justify-center">
            {fmtPct(node.variance * 100, { sign: true })}
            <span className="sr-only"> {v.label}</span>
          </Badge>
        </button>
      </div>
      {hasChildren && open ? (
        <ul role="group" className="ms-3.5 space-y-0.5 border-s ps-2">
          {node.children!.map((c) => (
            <TreeRow key={c.id} node={c} depth={depth + 1} onSelect={onSelect} selectedId={selectedId} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function NodeDrawer({ node, onClose }: { node: DriverNode | null; onClose: () => void }) {
  const levers = useLevers();
  const { openAsk } = useAsk();
  const attached = levers.data?.levers.filter((l) => node?.levers.includes(l.lever_id)) ?? [];
  return (
    <Dialog open={!!node} onOpenChange={(o) => !o && onClose()}>
      {node ? (
        <DialogContent side="right" title={node.label} description={`Owned by the ${AGENTS[node.owner_agent].name}. 12 months of actuals against forecast.`}>
          <div className="space-y-6 p-5">
            <div className="grid grid-cols-3 gap-3">
              <Stat label="Actual" value={fmtValue(node.value, node.unit)} />
              <Stat label="Forecast" value={fmtValue(node.forecast, node.unit)} sub={`${fmtValue(node.p10, node.unit)} to ${fmtValue(node.p90, node.unit)}`} />
              <Stat label="Variance" value={fmtPct(node.variance * 100, { sign: true })} tone={varianceTone(node).tone} />
            </div>
            <HistoryChart data={node.history} unit={node.unit} />
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Levers attached to this node</h3>
              {attached.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">No lever acts on this node directly. Its children carry the levers.</p>
              ) : (
                <ul className="divide-y rounded-xl border">
                  {attached.map((l) => (
                    <li key={l.lever_id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div>
                        <p className="text-sm font-medium">{l.label}</p>
                        <p className="text-xs text-muted-foreground">
                          Now {l.unit === "%" ? `${l.current_value}%` : `${l.current_value.toLocaleString()} ${l.unit}`} · effect starts after {l.lead_time_days} days · {l.reversibility} to reverse
                        </p>
                      </div>
                      <AgentAvatar id={l.owner_agent} size="sm" />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild>
                <Link href="/app/scenario-lab">
                  <FlaskConical /> Explore in Scenario Lab
                </Link>
              </Button>
              <Button variant="secondary" onClick={() => { onClose(); openAsk(node.owner_agent === "chair" ? "cfo" : node.owner_agent); }}>
                <MessagesSquare /> Ask the {AGENTS[node.owner_agent === "chair" ? "cfo" : node.owner_agent].short}
              </Button>
            </div>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-xl border bg-muted/30 p-3">
      <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
      <div className={cn("num mt-0.5 text-base font-semibold", tone === "danger" && "text-danger", tone === "warning" && "text-warning", tone === "success" && "text-success")}>{value}</div>
      {sub ? <div className="num text-[11px] text-muted-foreground">{sub}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Decision queue (right rail)
// ---------------------------------------------------------------------------

/** The board's top three, ranked by value at stake. The full list is its own tab. */
function TopRecommendations() {
  const { data, isLoading } = useRecommendations();
  const top = (data?.items ?? []).filter((r) => r.kind !== "abstention").slice(0, 3);
  if (isLoading) return <Skeleton className="h-48 rounded-2xl" />;
  if (!top.length)
    return (
      <Card>
        <CardContent className="py-6 text-sm text-muted-foreground">Nothing needs a decision right now. The board checks your numbers again at the next month close.</CardContent>
      </Card>
    );
  const [first, ...rest] = top;
  return (
    <div className="space-y-3">
      <RecommendationCard r={first} layout="hero" />
      {rest.length ? (
        <div className="space-y-2">
          <div className="flex items-baseline justify-between gap-3 px-1">
            <p className="text-[13px] font-medium text-muted-foreground">Also worth a look</p>
            <Link href="/app/recommendations" className="inline-flex items-center gap-1 text-[13px] font-medium text-primary hover:underline">
              All {data?.items.length ?? ""} recommendations <ArrowRight className="size-3.5" />
            </Link>
          </div>
          {rest.map((r) => (
            <RecommendationCard key={r.key} r={r} layout="row" />
          ))}
        </div>
      ) : null}
    </div>
  );
}
