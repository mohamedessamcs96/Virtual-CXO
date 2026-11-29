"use client";

import * as React from "react";
import Link from "next/link";
import {
  CalendarDays,
  Check,
  CircleCheck,
  Download,
  FlaskConical,
  Info,
  LoaderCircle,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Swords,
  Target,
  TriangleExclamationPoint,
} from "lucide-react";
import { AGENTS, CLASS_LABEL } from "@/lib/agents";
import { useCommitDecision, useOverrideAssumption } from "@/lib/api";
import type { Assumption, DecisionPackage, PackageOption } from "@/lib/types";
import { cn, fmtDate, fmtMoney, fmtNumber, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { EstimateText, IntervalBar, Num } from "./num";
import { TierBadge } from "./tier-badge";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogTrigger } from "./ui/dialog";
import { TornadoChart } from "./charts/charts";
import { Field, Input } from "./ui/input";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Slider } from "./ui/slider";
import { Tooltip } from "./ui/tooltip";

const SOURCE: Record<Assumption["source"], { label: string; tone: "primary" | "neutral" | "info" | "warning" }> = {
  ceo_stated: { label: "You stated", tone: "primary" },
  benchmark: { label: "Industry benchmark", tone: "neutral" },
  model_estimate: { label: "Model estimate", tone: "info" },
  agent_judgment: { label: "Agent judgment", tone: "warning" },
};

export function DecisionPackageView({ pkg }: { pkg: DecisionPackage }) {
  const override = useOverrideAssumption(pkg.id);
  const [commitOpen, setCommitOpen] = React.useState(false);
  const recomputing = override.isPending;
  const top = pkg.options.find((o) => o.option_id === pkg.recommended_option_id) ?? pkg.options[0];
  const ranked = pkg.tier === "recommended";

  return (
    <div className="space-y-6">
      {/* Hero: one-sentence recommendation with its uncertainty */}
      <Card className={cn("relative overflow-hidden", ranked && "border-success/30")}>
        <div className={cn("absolute inset-x-0 top-0 h-1", ranked ? "bg-success" : pkg.tier === "directional" ? "bg-warning" : "bg-info")} aria-hidden />
        <CardContent className="space-y-5 pt-6">
          <div className="flex flex-wrap items-center gap-2">
            <TierBadge tier={pkg.tier} size="md" />
            <Badge>{CLASS_LABEL[pkg.decision_class]}</Badge>
            <span className="text-xs text-muted-foreground">{pkg.tier_reason}</span>
          </div>
          <h2 className="max-w-4xl text-xl font-semibold leading-snug tracking-tight sm:text-2xl" aria-live="polite">
            {pkg.recommendation}
          </h2>
          <div className={cn("grid gap-4 sm:grid-cols-3 transition-opacity", recomputing && "opacity-40")} aria-busy={recomputing}>
            <HeroStat label={ranked ? "Expected 12-month gross profit uplift" : "Leading option, 12-month uplift"}>
              <EstimateText e={top.profit_impact} sign className="text-2xl font-semibold" rangeClassName="text-[13px]" />
            </HeroStat>
            <HeroStat label="Chance it beats today's plan">
              <Num prov={{ kind: "simulation", ref: `${pkg.program_id}.${top.option_id}.p_positive`, label: "Share of Monte Carlo draws where this plan beats today's", detail: `${pkg.solver.draws.toLocaleString()} paired draws · seed ${pkg.solver.seed}` }} className="text-2xl font-semibold">
                {Math.round(top.p_positive * 100)}%
              </Num>
              <span className="mt-0.5 block text-[13px] text-muted-foreground">ROI {top.roi ? `${top.roi.p50.toFixed(2)}×` : "n/a (no net new cost)"}</span>
            </HeroStat>
            <HeroStat label="Change in cash runway">
              <EstimateText e={top.runway_delta} sign className="text-2xl font-semibold" rangeClassName="text-[13px]" />
            </HeroStat>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5 text-success" aria-hidden />
              Every figure is traceable. Select a dotted number to see its source. Ranges are 10th to 90th percentile.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => window.print()}>
                <Download /> Export
              </Button>
              {pkg.tier !== "recommended" ? (
                <Button variant="secondary" asChild>
                  <Link href="/app/scenario-lab">
                    <FlaskConical /> Explore in Scenario Lab
                  </Link>
                </Button>
              ) : null}
              <Button onClick={() => setCommitOpen(true)} disabled={recomputing || pkg.tier === "abstain"}>
                <CircleCheck /> Commit decision
              </Button>
            </div>
          </div>
        </CardContent>
        {recomputing ? (
          <div className="absolute inset-0 flex items-center justify-center bg-card/40" role="status">
            <span className="flex items-center gap-2 rounded-full border bg-card px-4 py-2 text-sm shadow-lg">
              <LoaderCircle className="size-4 animate-spin text-primary" /> Re-running the program with your assumption…
            </span>
          </div>
        ) : null}
      </Card>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="min-w-0 space-y-6">
          <RationaleCard pkg={pkg} dim={recomputing} />
          <OptionsCard pkg={pkg} dim={recomputing} />
          <FrontierCard pkg={pkg} />
          <AssumptionsCard pkg={pkg} onEdit={(id, value) => override.mutate({ assumption_id: id, value })} onReset={() => override.mutate({ reset: true })} pending={recomputing} />
        </div>
        <div className="space-y-6">
          <FailureCard pkg={pkg} />
          <WatchCard pkg={pkg} />
          <StepsCard pkg={pkg} />
          <ChallengerCard pkg={pkg} />
          <AuditCard pkg={pkg} />
        </div>
      </div>

      <CommitDialog pkg={pkg} open={commitOpen} onOpenChange={setCommitOpen} />
    </div>
  );
}

function HeroStat({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-muted/50 p-4">
      <div className="mb-1 text-xs font-medium text-muted-foreground">{label}</div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------

function OptionsCard({ pkg, dim }: { pkg: DecisionPackage; dim: boolean }) {
  const all = pkg.options.flatMap((o) => [o.profit_impact.p10, o.profit_impact.p90]);
  const min = Math.min(0, ...all);
  const max = Math.max(...all) * 1.05;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{pkg.tier === "recommended" ? "Recommendation and two alternatives" : "Options compared"}</CardTitle>
          <CardDescription>12-month gross profit uplift on a shared scale. The bar is the 10th to 90th percentile range and the tick is the median.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className={cn("space-y-3 transition-opacity", dim && "opacity-40")}>
        {pkg.options.map((o) => (
          <OptionRow key={o.option_id} o={o} recommended={pkg.tier === "recommended" && o.option_id === pkg.recommended_option_id} min={min} max={max} />
        ))}
      </CardContent>
    </Card>
  );
}

function OptionRow({ o, recommended, min, max }: { o: PackageOption; recommended: boolean; min: number; max: number }) {
  return (
    <div className={cn("rounded-xl border p-4", recommended && "border-success/40 bg-success-soft/30", !o.feasible && "opacity-60")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num flex size-5 items-center justify-center rounded-full bg-muted text-[11px] font-semibold">{o.rank}</span>
            <h3 className="text-sm font-semibold">{o.title}</h3>
            {recommended ? (
              <Badge tone="success">
                <Check className="size-3" /> Recommended
              </Badge>
            ) : null}
            {!o.feasible ? <Badge tone="danger">Infeasible</Badge> : null}
            {o.binding.map((b) => (
              <Badge key={b} tone="warning">binding: {b.replace(/_/g, " ")}</Badge>
            ))}
          </div>
          <p className="text-[13px] text-muted-foreground">{o.feasible ? o.summary : o.infeasible_reason}</p>
          <p className="text-[11px] text-muted-foreground">Beats today&apos;s plan in {Math.round(o.p_positive * 100)}% of simulations</p>
        </div>
        <div className="flex -space-x-1.5" aria-label={`Proposed by ${o.proposed_by.map((a) => AGENTS[a].short).join(", ")}`}>
          {o.proposed_by.map((a) => (
            <AgentAvatar key={a} id={a} size="sm" className="ring-2 ring-card" />
          ))}
        </div>
      </div>
      <div className="mt-4 grid items-center gap-4 sm:grid-cols-[minmax(0,1fr)_auto]">
        <IntervalBar e={o.profit_impact} min={min} max={max} tone={recommended ? "success" : "primary"} />
        <div className="grid grid-cols-3 gap-4 text-xs sm:w-[360px]">
          <div>
            <div className="text-muted-foreground">Profit uplift</div>
            <EstimateText e={o.profit_impact} sign className="text-sm font-semibold" />
          </div>
          <div>
            <div className="text-muted-foreground">ROI</div>
            {o.roi ? <EstimateText e={o.roi} className="text-sm font-semibold" /> : <span className="text-[13px] text-muted-foreground">n/a · no net new cost</span>}
          </div>
          <div>
            <div className="text-muted-foreground">Runway</div>
            <EstimateText e={o.runway_delta} sign className="text-sm font-semibold" />
          </div>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {o.levers.map((l) => (
          <span key={l.lever_id} className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
            {l.label} <span className="num font-medium text-foreground">{l.delta}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function FrontierCard({ pkg }: { pkg: DecisionPackage }) {
  const [chosen, setChosen] = React.useState<string | null>(null);
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Trade-off frontier</CardTitle>
          <CardDescription>{pkg.tradeoff_statement}</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Choose a plan on the frontier">
          {pkg.frontier.map((f) => {
            const active = chosen ? chosen === f.name : f.option_id === pkg.recommended_option_id;
            return (
              <button
                key={f.name}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setChosen(f.name)}
                className={cn("rounded-xl border p-4 text-left transition-colors", active ? "border-primary bg-primary-soft/60" : "hover:bg-muted/60")}
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold">{f.name}</span>
                  {active ? <Check className="size-4 text-primary" aria-hidden /> : null}
                </div>
                <dl className="num space-y-1 text-xs">
                  <div className="flex justify-between"><dt className="text-muted-foreground">12m profit</dt><dd className="font-medium">{fmtMoney(f.profit, { sign: true })}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Revenue growth</dt><dd className="font-medium">+{f.growth_pct.toFixed(1)}%</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Cash runway</dt><dd className="font-medium">{f.runway_months.toFixed(1)} mo</dd></div>
                </dl>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-muted-foreground" aria-live="polite">
          {chosen
            ? `Saved "${chosen}" as your preference. Future sessions will default toward this risk appetite.`
            : "Your choice here is stored as a revealed preference. The board learns your risk appetite without asking abstract questions."}
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function AssumptionsCard({ pkg, onEdit, onReset, pending }: { pkg: DecisionPackage; onEdit: (id: string, v: number) => void; onReset: () => void; pending: boolean }) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Assumptions this rests on</CardTitle>
          <CardDescription>Edit any assumption to re-run the program live. Everything above updates.</CardDescription>
        </div>
        <Button variant="ghost" size="sm" onClick={onReset} disabled={pending}>
          <RotateCcw /> Reset
        </Button>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        <ul className="divide-y">
          {pkg.assumptions.map((a) => (
            <AssumptionRow key={`${a.id}:${a.value}`} a={a} onEdit={onEdit} pending={pending} />
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function fmtAssumption(a: Assumption, v = a.value) {
  if (a.unit === "%") return `${v}%`;
  if (a.unit === "months") return `${v} months`;
  if (a.unit.startsWith("EGP")) return `${fmtMoney(v)}${a.unit.replace("EGP", "")}`;
  return `${fmtNumber(v)} ${a.unit}`;
}

function AssumptionRow({ a, onEdit, pending }: { a: Assumption; onEdit: (id: string, v: number) => void; pending: boolean }) {
  // Keyed by value in the parent, so the draft resets whenever the stored value changes.
  const [draft, setDraft] = React.useState(a.value);
  const src = SOURCE[a.source];
  const low = a.confidence < 0.7;
  return (
    <li className="grid gap-3 px-5 py-3.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0 space-y-1.5">
        <p className="text-sm">{a.text}</p>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
          <Badge tone={src.tone}>{src.label}</Badge>
          <span className="flex items-center gap-1">
            <AgentAvatar id={a.owner_agent} size="sm" className="size-4 rounded [&_svg]:size-2.5" /> {AGENTS[a.owner_agent].short}
          </span>
          <span aria-hidden>·</span>
          <Tooltip content="How sure the owner is of this value. Low-confidence assumptions widen the intervals.">
            <span tabIndex={0} className={cn("flex items-center gap-1", low && "text-warning")}>
              <span className="flex gap-0.5" aria-hidden>
                {[0.2, 0.4, 0.6, 0.8, 1].map((t) => (
                  <span key={t} className={cn("h-2 w-1 rounded-sm", a.confidence >= t - 0.001 ? (low ? "bg-warning" : "bg-success") : "bg-muted-foreground/25")} />
                ))}
              </span>
              confidence {a.confidence.toFixed(2)}
            </span>
          </Tooltip>
          <span aria-hidden>·</span>
          <span>expires {fmtDate(a.expires, { month: "short", year: "numeric" })}</span>
        </div>
      </div>
      <div className="flex items-center gap-2 sm:justify-end">
        <Num prov={{ kind: "assumption", ref: a.id, label: a.text, detail: `${src.label} · confidence ${a.confidence}` }} className="text-sm font-semibold">
          {fmtAssumption(a)}
        </Num>
        {a.editable ? (
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Edit: ${a.text}`} disabled={pending}>
                <Pencil />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 space-y-4">
              <div>
                <p className="text-sm font-medium">{a.text}</p>
                <p className="text-xs text-muted-foreground">
                  Range {fmtAssumption(a, a.min)} to {fmtAssumption(a, a.max)}
                </p>
              </div>
              <div className="num text-center text-2xl font-semibold">{fmtAssumption(a, draft)}</div>
              <Slider value={[draft]} min={a.min} max={a.max} step={a.step} onValueChange={([v]) => setDraft(v)} aria-label={a.text} />
              <Input
                type="number"
                value={draft}
                min={a.min}
                max={a.max}
                step={a.step}
                onChange={(e) => setDraft(Number(e.target.value))}
                aria-label="Exact value"
              />
              <div className="flex justify-end gap-2">
                <PopoverClose asChild>
                  <Button variant="ghost" size="sm" onClick={() => setDraft(a.value)}>
                    Cancel
                  </Button>
                </PopoverClose>
                <PopoverClose asChild>
                  <Button size="sm" disabled={draft === a.value} onClick={() => onEdit(a.id, draft)}>
                    Re-run with this value
                  </Button>
                </PopoverClose>
              </div>
            </PopoverContent>
          </Popover>
        ) : (
          <Tooltip content="Hard constraint. Change it in Settings → Objective & constraints.">
            <span tabIndex={0} className="inline-flex size-8 items-center justify-center text-muted-foreground">
              <Info className="size-4" />
            </span>
          </Tooltip>
        )}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------

function FailureCard({ pkg }: { pkg: DecisionPackage }) {
  return (
    <Card className="border-warning/40">
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-warning">
          <TriangleExclamationPoint className="size-4" /> What would make this fail
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm">{pkg.failure_scenario.text}</p>
        <div className="rounded-lg bg-warning-soft p-3 text-[13px]">
          <div className="text-xs font-medium text-warning">Reversal trigger</div>
          <Num prov={pkg.failure_scenario.prov} className="whitespace-normal text-left font-medium">
            {pkg.failure_scenario.trigger}
          </Num>
        </div>
      </CardContent>
    </Card>
  );
}

function WatchCard({ pkg }: { pkg: DecisionPackage }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2">
          <Target className="size-4 text-primary" /> Three metrics to watch
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {pkg.watch.map((w) => (
            <li key={w.metric} className="rounded-lg border p-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[13px] font-medium">{w.metric}</span>
                <Num prov={w.prov} className="text-sm font-semibold">
                  {w.current}
                </Num>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">{w.trigger}</p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function StepsCard({ pkg }: { pkg: DecisionPackage }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2">
          <CalendarDays className="size-4 text-primary" /> Implementation steps
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {pkg.steps.map((s, i) => (
            <li key={s.text} className="flex gap-3">
              <span className="num mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary">{i + 1}</span>
              <div className="text-[13px]">
                <p>{s.text}</p>
                <p className="text-xs text-muted-foreground">
                  {s.owner} · by {fmtDate(s.due, { month: "short", day: "numeric" })}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function ChallengerCard({ pkg }: { pkg: DecisionPackage }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2">
          <Swords className="size-4 text-warning" /> What the Challenger found
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {pkg.challenger.map((c) => (
            <li key={c.kind} className="text-[13px]">
              <div className="mb-0.5 flex items-center gap-2">
                <span className="text-xs font-semibold">{c.kind}</span>
                {c.resolved ? <Badge tone="success">Addressed</Badge> : <Badge tone="danger">Unresolved</Badge>}
              </div>
              <p className="text-muted-foreground">{c.text}</p>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function AuditCard({ pkg }: { pkg: DecisionPackage }) {
  const rows: [string, string][] = [
    ["KPI snapshot", pkg.snapshot_version],
    ["Program", pkg.program_id],
    ["Solver", `${pkg.solver.name} · gap ${pkg.solver.gap_pct}%`],
    ["Simulation", `${fmtNumber(pkg.solver.draws)} draws · seed ${pkg.solver.seed}`],
    ["Groundedness", pkg.groundedness ? `${pkg.groundedness.resolved} of ${pkg.groundedness.numerals} numerals resolved` : "n/a"],
    ["Program size", pkg.solver.variables ? `${pkg.solver.variables} vars · ${pkg.solver.constraints} constraints` : "n/a"],
    ["Agents", pkg.llm ? (pkg.llm.mode === "live" ? `${pkg.llm.model} · ${pkg.llm.calls} calls · ${Math.round((pkg.llm.input_tokens + pkg.llm.output_tokens) / 1000)}K tokens` : "scripted (no API key)") : "n/a"],
    ["Shadow price, cash floor", pkg.shadow_prices ? pkg.shadow_prices.cash_floor.toFixed(3) : "n/a"],
    ["Shadow price, outbound cap", pkg.shadow_prices ? `${pkg.shadow_prices.outbound_capacity.toFixed(3)} per EGP` : "n/a"],
  ];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-success" /> Audit trail
        </CardTitle>
        <Badge tone="success">Replayable</Badge>
      </CardHeader>
      <CardContent>
        <dl className="space-y-1.5 text-xs">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="truncate font-mono text-[11px]">{v}</dd>
            </div>
          ))}
        </dl>
        {pkg.constraints_added?.length ? (
          <div className="mt-3 space-y-1">
            <p className="text-[11px] font-medium">Constraints added by the board</p>
            <ul className="space-y-0.5 font-mono text-[11px] text-muted-foreground">
              {pkg.constraints_added.map((c) => (
                <li key={c}>+ {c}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {pkg.omissions.length ? (
          <div className="mt-3 space-y-1">
            <p className="text-[11px] font-medium text-warning">Omissions</p>
            <ul className="space-y-0.5 text-[11px] text-muted-foreground">
              {pkg.omissions.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="mt-3 text-[11px] text-muted-foreground">Same program, solver version and seed reproduce this result exactly.</p>
        {pkg.program_object ? (
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="link" size="sm" className="mt-1 text-xs">
                View program object
              </Button>
            </DialogTrigger>
            <DialogContent title="Program object" description="The canonical mathematical program the Quant compiled from the board's options (spec §9.2). Stored with the decision for replay." className="max-w-2xl">
              <pre className="max-h-[60vh] overflow-auto bg-muted/50 p-4 font-mono text-[11px] leading-relaxed">{JSON.stringify(pkg.program_object, null, 2)}</pre>
            </DialogContent>
          </Dialog>
        ) : null}
      </CardContent>
    </Card>
  );
}

function RationaleCard({ pkg, dim }: { pkg: DecisionPackage; dim: boolean }) {
  if (!pkg.rationale) return null;
  const g = pkg.rationale;
  return (
    <Card>
      <CardHeader className="pb-2">
        <div>
          <CardTitle>Why the board lands here</CardTitle>
          <CardDescription>Written by the Chair. Every number has been checked against the solver output and your data.</CardDescription>
        </div>
        {pkg.llm ? (
          <Tooltip content={pkg.llm.mode === "live" ? `Agents ran on ${pkg.llm.model}` : pkg.llm.note ?? "Scripted agent text"}>
            <span tabIndex={0}>
              <Badge tone={pkg.llm.mode === "live" ? "primary" : "neutral"}>{pkg.llm.mode === "live" ? "Live agents" : "Scripted agents"}</Badge>
            </span>
          </Tooltip>
        ) : null}
      </CardHeader>
      <CardContent className={cn("space-y-3 transition-opacity", dim && "opacity-40")}>
        <p className="text-[15px] leading-relaxed">
          {g.segments.map((seg, i) =>
            seg.t === "text" ? (
              <React.Fragment key={i}>{seg.v}</React.Fragment>
            ) : (
              <Num key={i} prov={seg.prov} className="font-medium">
                {seg.v}
              </Num>
            ),
          )}
        </p>
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5 text-success" aria-hidden />
          {g.resolved} of {g.numerals} numerals traced to source.
          {g.stripped.length ? <span className="text-warning">{g.stripped.length} sentence{g.stripped.length > 1 ? "s" : ""} removed for unsupported numbers.</span> : null}
        </p>
        {pkg.tornado?.length ? (
          <div className="pt-2">
            <p className="mb-1 text-[13px] font-medium">What moves this result most (±25% on each parameter)</p>
            <TornadoChart data={pkg.tornado} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------

function CommitDialog({ pkg, open, onOpenChange }: { pkg: DecisionPackage; open: boolean; onOpenChange: (o: boolean) => void }) {
  // Radix unmounts closed content, so CommitForm's state starts fresh on every open.
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <CommitForm pkg={pkg} onClose={() => onOpenChange(false)} /> : null}
    </Dialog>
  );
}

function CommitForm({ pkg, onClose }: { pkg: DecisionPackage; onClose: () => void }) {
  const commit = useCommitDecision(pkg.id);
  const [option, setOption] = React.useState(pkg.recommended_option_id);
  const [start, setStart] = React.useState("2026-12-05");
  const [ack, setAck] = React.useState(false);
  const chosen = pkg.options.find((o) => o.option_id === option)!;
  const onOpenChange = (o: boolean) => !o && onClose();

  return (
      <DialogContent title={commit.isSuccess ? "Decision committed" : "Commit this decision"} description={commit.isSuccess ? undefined : "Committing records the decision and its prediction in the ledger. The platform tracks it but doesn't execute anything in your systems."}>
        {commit.isSuccess ? (
          <div className="space-y-4 p-5">
            <div className="flex items-start gap-3 rounded-xl bg-success-soft p-4">
              <CircleCheck className="mt-0.5 size-5 shrink-0 text-success" />
              <div className="text-sm">
                <p className="font-medium">{chosen.title}</p>
                <p className="text-muted-foreground">
                  Predicted uplift {fmtValue(chosen.profit_impact.p50, "EGP", { sign: true })} ({fmtMoney(chosen.profit_impact.p10)} to {fmtMoney(chosen.profit_impact.p90)}). Realized impact is scored against this range as data arrives.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                Close
              </Button>
              <Button asChild>
                <Link href="/app/ledger">Open the ledger</Link>
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-5 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              commit.mutate({ option_id: option, approver: "Owner / CEO", planned_start: start });
            }}
          >
            <fieldset className="space-y-2">
              <legend className="mb-1 text-[13px] font-medium">Which option are you committing to?</legend>
              {pkg.options.map((o) => (
                <label key={o.option_id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border p-3", option === o.option_id && "border-primary bg-primary-soft/50")}>
                  <input type="radio" name="option" className="mt-1 accent-[var(--primary)]" checked={option === o.option_id} onChange={() => setOption(o.option_id)} />
                  <span className="text-sm">
                    <span className="font-medium">{o.title}</span>
                    <span className="num block text-xs text-muted-foreground">
                      {fmtValue(o.profit_impact.p50, "EGP", { sign: true })} ({fmtMoney(o.profit_impact.p10)} to {fmtMoney(o.profit_impact.p90)})
                      {o.option_id === pkg.recommended_option_id && pkg.tier === "recommended" ? " · recommended" : ""}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Approver" hint="Only Owner and Executive roles can commit.">
                <Input value="Owner / CEO" readOnly aria-readonly />
              </Field>
              <Field label="Planned start" htmlFor="start">
                <Input id="start" type="date" value={start} onChange={(e) => setStart(e.target.value)} required />
              </Field>
            </div>
            <label className="flex items-start gap-3 rounded-xl bg-muted/60 p-3 text-[13px]">
              <input type="checkbox" className="mt-0.5 accent-[var(--primary)]" checked={ack} onChange={(e) => setAck(e.target.checked)} />
              <span>
                I&apos;ve reviewed the assumptions. I understand this is decision support with a predicted range, not a promised outcome, and that the result depends on how it&apos;s executed.
              </span>
            </label>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!ack || commit.isPending}>
                {commit.isPending ? <LoaderCircle className="animate-spin" /> : <CircleCheck />} Commit to ledger
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
  );
}
