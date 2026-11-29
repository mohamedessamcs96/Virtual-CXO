"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Bell,
  ChevronDown,
  ChevronRight,
  FlaskConical,
  LoaderCircle,
  MessagesSquare,
  TriangleExclamationPoint,
  User,
} from "lucide-react";
import { AGENTS, CLASS_LABEL } from "@/lib/agents";
import { useAlerts, useCreateSession, useDriverTree, useKpis, useLevers } from "@/lib/api";
import type { DriverNode, KpiTile, QueueItem } from "@/lib/types";
import { cn, fmtDate, fmtPct, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { HistoryChart, Sparkline } from "@/components/charts/charts";
import { EstimateText, Num } from "@/components/num";
import { TierBadge } from "@/components/tier-badge";
import { useAsk } from "@/components/providers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { PageHeader, Skeleton } from "@/components/ui/misc";
import { Tooltip } from "@/components/ui/tooltip";

export default function CockpitPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={`Good morning · ${fmtDate("2026-11-29T08:00:00Z", { weekday: "long", month: "long", day: "numeric" })}`}
        title="Cockpit"
        description="Where the company stands against plan, and what the board thinks needs a decision."
        actions={
          <Button variant="secondary" asChild>
            <Link href="/app/scenario-lab">
              <FlaskConical /> Open Scenario Lab
            </Link>
          </Button>
        }
      />
      <KpiBand />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <DriverTreeCard />
        <DecisionQueue />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// KPI band
// ---------------------------------------------------------------------------

function KpiBand() {
  const { data, isLoading } = useKpis();
  if (isLoading || !data)
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Skeleton key={i} className="h-[150px] rounded-xl" />
        ))}
      </div>
    );
  return (
    <section aria-label="Key metrics" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {data.kpis.map((k) => (
        <KpiCard key={k.id} k={k} />
      ))}
      {data.risk_flags.map((r) => (
        <Card key={r.id} className="border-warning/40 bg-warning-soft/40">
          <CardHeader className="pb-2">
            <div className="flex items-center gap-2 text-[13px] font-medium text-warning">
              <TriangleExclamationPoint className="size-4" aria-hidden /> Risk flag
            </div>
            <AgentAvatar id="risk" size="sm" />
          </CardHeader>
          <CardContent className="space-y-2">
            <p className="text-sm font-semibold leading-snug">{r.title}</p>
            <p className="text-[13px] text-muted-foreground">
              Largest client is <Num prov={r.prov}>27.4%</Num> of trailing-3-month revenue. Monitoring rule fires at 30%.
            </p>
          </CardContent>
        </Card>
      ))}
    </section>
  );
}

function KpiCard({ k }: { k: KpiTile }) {
  const good = k.delta_pct == null ? null : k.direction === "higher_is_better" ? k.delta_pct >= 0 : k.delta_pct <= 0;
  const isRevenue = k.id === "revenue_vs_plan";
  return (
    <Card>
      <CardHeader className="pb-1">
        <span className="text-[13px] font-medium text-muted-foreground">{k.label}</span>
        <Tooltip content={`Owned by the ${AGENTS[k.owner_agent].name}`}>
          <span tabIndex={0}>
            <AgentAvatar id={k.owner_agent} size="sm" />
          </span>
        </Tooltip>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <EstimateText e={k.value} className="text-2xl font-semibold tracking-tight" />
          {k.delta_pct != null ? (
            <span className={cn("num shrink-0 text-xs font-medium", good ? "text-success" : "text-danger")}>
              {fmtPct(k.delta_pct, { sign: true })} {isRevenue ? "vs plan" : k.id === "gross_margin_pct" ? "pts m/m" : "m/m"}
            </span>
          ) : null}
        </div>
        <Sparkline data={k.series} unit={k.value.unit} />
        {k.target != null ? (
          <p className="text-[11px] text-muted-foreground">
            {isRevenue ? "Plan" : "Target"} {fmtValue(k.target, k.value.unit)} · dashed = 3-month forecast
          </p>
        ) : null}
      </CardContent>
    </Card>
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

function DriverTreeCard() {
  const { data, isLoading } = useDriverTree();
  const [selected, setSelected] = React.useState<DriverNode | null>(null);
  return (
    <Card className="min-w-0">
      <CardHeader>
        <div>
          <CardTitle>Driver tree</CardTitle>
          <CardDescription>From the objective down to the levers you can pull. Colour shows variance against forecast. Select a node for its history.</CardDescription>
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
          <ul role="tree" aria-label="Driver tree" className="space-y-0.5">
            <TreeRow node={data.root} depth={0} onSelect={setSelected} defaultOpen />
          </ul>
        )}
      </CardContent>
      <NodeDrawer node={selected} onClose={() => setSelected(null)} />
    </Card>
  );
}

function TreeRow({ node, depth, onSelect, defaultOpen }: { node: DriverNode; depth: number; onSelect: (n: DriverNode) => void; defaultOpen?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen || depth < 3);
  const hasChildren = !!node.children?.length;
  const v = varianceTone(node);
  return (
    <li role="treeitem" aria-expanded={hasChildren ? open : undefined} aria-selected={false}>
      <div className="group flex items-center gap-1 rounded-lg pr-2 hover:bg-muted/70" style={{ paddingLeft: depth * 20 }}>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className={cn("flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted", !hasChildren && "invisible")}
          aria-label={open ? `Collapse ${node.label}` : `Expand ${node.label}`}
          tabIndex={hasChildren ? 0 : -1}
        >
          {open ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        </button>
        <button type="button" onClick={() => onSelect(node)} className="flex min-w-0 flex-1 items-center gap-3 py-2 text-left">
          <span className={cn("h-7 w-1 shrink-0 rounded-full", TONE_BAR[v.tone])} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className={cn("block truncate text-sm", depth === 0 ? "font-semibold" : "font-medium")}>{node.label}</span>
            <span className="block text-[11px] text-muted-foreground">
              {AGENTS[node.owner_agent].short}
              {node.levers.length ? ` · ${node.levers.length} lever${node.levers.length > 1 ? "s" : ""}` : ""}
            </span>
          </span>
          <span className="num hidden w-28 text-right text-[13px] text-muted-foreground sm:block">fcst {fmtValue(node.forecast, node.unit)}</span>
          <span className="num w-24 text-right text-sm font-medium">{fmtValue(node.value, node.unit)}</span>
          <Badge tone={v.tone} className="num w-16 justify-center">
            {fmtPct(node.variance * 100, { sign: true })}
            <span className="sr-only"> {v.label}</span>
          </Badge>
        </button>
      </div>
      {hasChildren && open ? (
        <ul role="group" className="space-y-0.5">
          {node.children!.map((c) => (
            <TreeRow key={c.id} node={c} depth={depth + 1} onSelect={onSelect} />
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

function DecisionQueue() {
  const { data, isLoading } = useAlerts();
  return (
    <Card className="self-start xl:sticky xl:top-20">
      <CardHeader>
        <div>
          <CardTitle>Decision queue</CardTitle>
          <CardDescription>Your questions and decisions the system raised from monitoring rules.</CardDescription>
        </div>
        {data ? <Badge tone="primary">{data.items.length} open</Badge> : null}
      </CardHeader>
      <CardContent className="space-y-2.5">
        {isLoading || !data
          ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-xl" />)
          : data.items.map((q) => <QueueCard key={q.id} q={q} />)}
        <Button variant="ghost" className="w-full" asChild>
          <Link href="/app/decision-room">
            Ask the board something new <ArrowRight />
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

function QueueCard({ q }: { q: QueueItem }) {
  const router = useRouter();
  const create = useCreateSession();
  const convene = () => {
    create.mutate(
      { question: q.title, horizon_months: 12, depth: "standard", participants: ["cfo", "cmo", "cso", "chro"] },
      { onSuccess: (s) => router.push(`/app/decision-room/${s.id}`) },
    );
  };
  return (
    <article className="rounded-xl border p-3.5 transition-colors hover:border-primary/40">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          {q.source === "system" ? <Bell className="size-3.5" aria-hidden /> : <User className="size-3.5" aria-hidden />}
          {q.source === "system" ? "System raised" : "You asked"} · {CLASS_LABEL[q.decision_class]}
        </span>
        <TierBadge tier={q.tier} />
      </div>
      <h3 className="text-sm font-semibold leading-snug">{q.title}</h3>
      {q.trigger ? <p className="mt-1 text-xs text-muted-foreground">{q.trigger}</p> : null}
      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="text-xs">
          <div className="text-muted-foreground">Value at stake, 12m</div>
          <EstimateText e={q.value_at_stake} className="text-sm font-semibold" />
        </div>
        <Button size="sm" variant={q.source === "ceo" ? "primary" : "secondary"} onClick={convene} disabled={create.isPending}>
          {create.isPending ? <LoaderCircle className="animate-spin" /> : null}
          Convene board
        </Button>
      </div>
    </article>
  );
}
