"use client";

import * as React from "react";
import Link from "next/link";
import {
  CalendarDays,
  Check,
  CircleCheck,
  Download,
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
import { useCommitDecision, useOverrideAssumption, useRejectDecision } from "@/lib/api";
import type { Assumption, DecisionPackage, PackageOption } from "@/lib/types";
import { cn, fmtDate, fmtMoney, fmtNumber, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { EstimateText, IntervalBar, Num } from "./num";
import { TierBadge } from "./tier-badge";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Dialog, DialogContent, DialogTrigger } from "./ui/dialog";
import { BandChart, PathCompareChart, TornadoChart } from "./charts/charts";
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

export function DecisionPackageView({ pkg, onAdjust }: { pkg: DecisionPackage; onAdjust?: () => void }) {
  const [commitOpen, setCommitOpen] = React.useState(false);
  const [rejectOpen, setRejectOpen] = React.useState(false);
  const top = pkg.options.find((o) => o.option_id === pkg.recommended_option_id) ?? pkg.options[0];
  const ranked = pkg.tier === "recommended";
  const card = pkg.card;
  const closed = !!pkg.rejected || !!pkg.approved;

  return (
    <div className="space-y-6">
      {pkg.approved ? (
        <p className="flex flex-wrap items-center gap-2 rounded-xl border border-success/30 bg-success-soft px-4 py-3 text-[13px]" role="status">
          <CircleCheck className="size-4 text-success" aria-hidden /> Approved on {fmtDate(pkg.approved.at, { month: "short", day: "numeric" })}. Its steps are now tracked.
          <Link href="/app/ledger?tab=in-flight" className="font-medium text-primary underline-offset-2 hover:underline">See actions</Link>
        </p>
      ) : null}
      {pkg.rejected ? (
        <p className="rounded-xl border bg-muted/60 px-4 py-3 text-[13px]" role="status">
          You declined this recommendation{pkg.rejected.reason ? `: ${pkg.rejected.reason}` : "."} It stays in your history; ask a new question to reshape it.
        </p>
      ) : null}

      <Card className={cn("relative overflow-hidden", ranked && "border-success/30")}>
        <div className={cn("absolute inset-x-0 top-0 h-1", ranked ? "bg-success" : pkg.tier === "directional" ? "bg-warning" : "bg-info")} aria-hidden />
        <CardContent className="space-y-6 pt-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <TierBadge tier={pkg.tier} size="md" />
              <Badge>{CLASS_LABEL[pkg.decision_class]}</Badge>
            </div>
            <h2 className="max-w-4xl text-xl font-semibold leading-snug tracking-tight sm:text-2xl" aria-live="polite">
              {card?.headline ?? pkg.recommendation}
            </h2>
            <p className="text-[13px] text-muted-foreground">{pkg.tier_reason}</p>
            {card?.warning ? (
              <p className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[13px]" role="note">
                <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden /> {card.warning}
              </p>
            ) : null}
          </div>

          {card ? (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <HeroStat label={`Net gain ${card.horizon_label ?? "over 12 months"}, after the plan's own cost`}>
                  <EstimateText e={card.net_value} sign className="text-2xl font-semibold" rangeClassName="text-[13px]" />
                  <span className="mt-0.5 block text-[13px] text-muted-foreground">{pkg.decision_class === "new_location" ? "Set-up and running costs are already deducted." : pkg.decision_class === "pricing" ? "Sales lost to the price change are already counted." : "Spend and hires are already deducted."}</span>
                </HeroStat>
                {pkg.decision_class === "pricing" ? (
                  <PriceHero card={card} />
                ) : (
                <HeroStat label="Return on spend">
                  {card.roi ? (
                    <>
                      <span className="num text-2xl font-semibold">{(1 + card.roi.p50).toFixed(2)}×</span>
                      <Tooltip content="Return on spend: money coming back for every 1 spent on the plan. 1.00× is break-even; above it the plan pays for itself. Calculated as (net gain + incremental spend) ÷ incremental spend.">
                        <span tabIndex={0} className="ms-1.5 inline-flex align-middle text-muted-foreground" aria-label="What is return on spend?">
                          <Info className="size-3.5" />
                        </span>
                      </Tooltip>
                      <span className="mt-0.5 block text-[13px] text-muted-foreground">
                        {fmtMoney(card.incremental_cost)} put in, {fmtMoney(card.incremental_cost * (1 + card.roi.p50))} back
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-2xl font-semibold">No new spend</span>
                      <span className="mt-0.5 block text-[13px] text-muted-foreground">A reallocation of what you already spend.</span>
                    </>
                  )}
                </HeroStat>
                )}
                <HeroStat label={pkg.decision_class === "pricing" ? "Chance it beats today's price" : "Pays for itself in"}>
                  <span className="num text-2xl font-semibold">{pkg.decision_class === "pricing" ? `${Math.round(top.p_positive * 100)}%` : card.incremental_cost <= 0 ? "No new spend" : card.payback_months === 0 ? "Immediately" : card.payback_months == null ? (card.horizon_label ? "Not within 36 mo" : "Beyond 12 mo") : `${card.payback_months} months`}</span>
                  {pkg.decision_class === "pricing" ? (
                    <span className="mt-0.5 block text-[13px] text-muted-foreground">Share of {fmtNumber(pkg.solver.draws)} simulated customer responses where profit rises</span>
                  ) : <span className="mt-0.5 block text-[13px] text-muted-foreground">
                    <Num prov={{ kind: "simulation", ref: `${pkg.program_id}.${top.option_id}.p_positive`, label: "Share of simulated futures where this beats today's plan", detail: `${pkg.solver.draws.toLocaleString()} paired draws` }}>{Math.round(top.p_positive * 100)}%</Num> chance it beats doing nothing
                  </span>}
                </HeroStat>
              </div>

              <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
                <div>
                  <h3 className="mb-2 text-[13px] font-semibold">What changes</h3>
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="text-start text-[11px] uppercase tracking-wide text-muted-foreground">
                        <th className="pb-1.5 font-medium">Measure</th>
                        <th className="pb-1.5 text-end font-medium">Today&apos;s plan</th>
                        <th className="pb-1.5 text-end font-medium">With this plan</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {card.kpis.map((k) => {
                        const f = (v: number) => (k.unit === "money" ? fmtMoney(v) : k.unit === "pct" ? `${v.toFixed(1)}%` : fmtNumber(Math.round(v)));
                        const up = k.after > k.before;
                        return (
                          <tr key={k.id}>
                            <th scope="row" className="py-2 pe-2 text-start font-normal text-muted-foreground">{k.label}</th>
                            <td className="num py-2 text-end">{f(k.before)}</td>
                            <td className={cn("num py-2 text-end font-semibold", k.after === k.before ? "" : up ? "text-success" : "text-danger")}>{f(k.after)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {card.paths.length ? <div>
                  <h3 className="mb-1 flex items-center justify-between text-[13px] font-semibold">
                    Cash (EGP): do nothing vs this plan
                    <span className="flex items-center gap-3 text-[11px] font-normal text-muted-foreground">
                      <span className="flex items-center gap-1"><span className="h-0.5 w-4 border-t-2 border-dashed border-muted-foreground" /> Do nothing</span>
                      <span className="flex items-center gap-1"><span className="h-0.5 w-4" style={{ background: "var(--chart-2)" }} /> This plan</span>
                    </span>
                  </h3>
                  <PathCompareChart data={card.paths} height={200} />
                </div> : null}
              </div>
            </>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5 text-success" aria-hidden />
              Each range is the likely range: 8 in 10 simulated futures land inside it. The numbers come from the arithmetic, not from the advisors.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="ghost" onClick={() => window.print()}>
                <Download /> Export
              </Button>
              <Button variant="secondary" onClick={() => setRejectOpen(true)} disabled={closed || pkg.tier === "abstain"}>
                Reject
              </Button>
              <Button variant="secondary" onClick={onAdjust} disabled={closed || !onAdjust}>
                <Pencil /> Adjust assumptions
              </Button>
              <Button onClick={() => setCommitOpen(true)} disabled={closed || pkg.tier === "abstain"}>
                <CircleCheck /> Approve
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {pkg.analysis ? <AnalysisCard pkg={pkg} /> : null}
      {pkg.test_plan ? <TestPlanCard plan={pkg.test_plan} /> : null}
      <div className="grid gap-6 lg:grid-cols-2">
        <FailureCard pkg={pkg} />
        <WatchCard pkg={pkg} />
      </div>
      <StepsCard pkg={pkg} />

      <CommitDialog pkg={pkg} open={commitOpen} onOpenChange={setCommitOpen} />
      <RejectDialog pkg={pkg} open={rejectOpen} onOpenChange={setRejectOpen} />
    </div>
  );
}

/** Layer 2: everything the board did to get there. */
export function PackageWork({ pkg }: { pkg: DecisionPackage }) {
  const override = useOverrideAssumption(pkg.id);
  const recomputing = override.isPending;
  return (
    <div className="relative space-y-6">
      {recomputing ? (
        <div className="sticky top-16 z-10 flex justify-center" role="status">
          <span className="flex items-center gap-2 rounded-full border bg-card px-4 py-2 text-sm shadow-lg">
            <LoaderCircle className="size-4 animate-spin text-primary" /> Re-running the program with your assumption…
          </span>
        </div>
      ) : null}
      <RationaleCard pkg={pkg} dim={recomputing} />
      <OptionsCard pkg={pkg} dim={recomputing} />
      {pkg.frontier.length > 1 ? <FrontierCard pkg={pkg} /> : null}
      {pkg.assumptions.length ? <AssumptionsCard pkg={pkg} onEdit={(id, value) => override.mutate({ assumption_id: id, value })} onReset={() => override.mutate({ reset: true })} pending={recomputing} /> : null}
      <ChallengerCard pkg={pkg} />
    </div>
  );
}

/** Layer 3: diligence material for the CFO and the auditor. */
export function PackageAudit({ pkg }: { pkg: DecisionPackage }) {
  return <AuditCard pkg={pkg} />;
}

function RejectDialog({ pkg, open, onOpenChange }: { pkg: DecisionPackage; open: boolean; onOpenChange: (o: boolean) => void }) {
  const reject = useRejectDecision(pkg.id);
  const [reason, setReason] = React.useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Decline this recommendation?" description="Optional: tell the board why, so the next question starts from your constraint.">
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            reject.mutate({ reason }, { onSuccess: () => onOpenChange(false) });
          }}
        >
          <Field label="Reason (optional)" htmlFor="reject-reason">
            <Input id="reject-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. We already committed that budget" maxLength={300} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>Cancel</Button>
            {reject.error ? <p role="alert" className="me-auto self-center text-[13px] text-danger">{(reject.error as Error).message}</p> : null}
            <Button type="submit" disabled={reject.isPending}>{reject.isPending ? <LoaderCircle className="animate-spin" /> : null} Decline</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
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
          <CardDescription>12-month operating profit gain, after each option&apos;s own cost, on a shared scale. The bar is the likely range and the tick is the most likely result.</CardDescription>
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
            <div className="text-muted-foreground">Cash cover, month 12</div>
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
          <CardDescription>{pkg.tradeoff_statement}{pkg.card?.cover_today != null ? ` Cash cover today is ${pkg.card.cover_today.toFixed(1)} months of total cost; the figures below are at month 12.` : ""}</CardDescription>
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
                className={cn("rounded-xl border p-4 text-start transition-colors", active ? "border-primary bg-primary-soft/60" : "hover:bg-muted/60")}
              >
                <div className="mb-3 flex items-center justify-between">
                  <span className="text-sm font-semibold">{f.name}</span>
                  {active ? <Check className="size-4 text-primary" aria-hidden /> : null}
                </div>
                <dl className="num space-y-1 text-xs">
                  <div className="flex justify-between"><dt className="text-muted-foreground">12m profit</dt><dd className="font-medium">{fmtMoney(f.profit, { sign: true })}</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Revenue growth</dt><dd className="font-medium">+{f.growth_pct.toFixed(1)}%</dd></div>
                  <div className="flex justify-between"><dt className="text-muted-foreground">Cash cover, month 12</dt><dd className="font-medium">{f.runway_months.toFixed(1)} mo</dd></div>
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
          <Num prov={pkg.failure_scenario.prov} className="whitespace-normal text-start font-medium">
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
          <CalendarDays className="size-4 text-primary" /> What happens next
        </CardTitle>
        <span className="text-xs text-muted-foreground">Tracked as actions once you approve</span>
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

/** A dual of zero on a binding constraint reads as "nothing binds"; say what is actually true. */
function shadow(pkg: DecisionPackage, key: "cash_floor" | "outbound_capacity") {
  const v = pkg.shadow_prices?.[key];
  const binding = pkg.options.find((o) => o.option_id === pkg.recommended_option_id)?.binding.includes(key);
  if (v != null && Math.abs(v) >= 0.0005) return `binding · shadow price ${v.toFixed(3)}${key === "outbound_capacity" ? " per EGP" : ""}`;
  return binding ? "binding at the recommended plan (no slack left)" : "not binding, slack remains";
}

function AuditCard({ pkg }: { pkg: DecisionPackage }) {
  const rows: [string, string][] = [
    ["KPI snapshot", pkg.snapshot_version],
    ["Program", pkg.program_id],
    ["Solver", `${pkg.solver.name} · gap ${pkg.solver.gap_pct}%`],
    ["Simulation", `${fmtNumber(pkg.solver.draws)} draws · seed ${pkg.solver.seed}`],
    ["Groundedness", !pkg.groundedness ? "n/a" : pkg.groundedness.numerals === 0 ? "No free-text figures; every number comes from the solver" : `${pkg.groundedness.resolved} of ${pkg.groundedness.numerals} figures traced${pkg.groundedness.stripped.length ? `, ${pkg.groundedness.stripped.length} removed` : ""}`],
    ["Program size", pkg.solver.variables ? `${pkg.solver.variables} vars · ${pkg.solver.constraints} constraints` : "n/a"],
    ["Agents", pkg.llm ? (pkg.llm.mode === "live" ? `${pkg.llm.model} · ${pkg.llm.calls} calls · ${Math.round((pkg.llm.input_tokens + pkg.llm.output_tokens) / 1000)}K tokens` : "Sample advisors · pre-written text, real arithmetic") : "n/a"],
    ["Cash floor", shadow(pkg, "cash_floor")],
  ];
  if (pkg.decision_class === "budget_allocation" || pkg.decision_class === "headcount") rows.push(["Outbound capacity", shadow(pkg, "outbound_capacity")]);
  const cc = pkg.chance_constraint;
  if (cc && cc.breach != null) {
    const pct = (x: number) => `${Math.round(x * 100)}%`;
    rows.push([
      "Cash-floor safety",
      cc.stress_z > 0
        ? `breach risk ${pct(cc.breach_unprotected ?? cc.breach)} → ${pct(cc.breach)} (target ≤ ${pct(1 - cc.target)})${cc.met ? "" : " · target not reachable"}`
        : `breach risk ${pct(cc.breach)} (target ≤ ${pct(1 - cc.target)})${cc.met ? "" : " · target not reachable"}`,
    ]);
  }
  const cal = pkg.calibration;
  if (cal && cal.n_scored > 0) rows.push(["Learned from results", `${cal.inside}/${cal.n_scored} inside range · ranges ×${cal.sigma_scale.toFixed(2)}`]);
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
          <Tooltip content={pkg.llm.mode === "live" ? `Agents ran on ${pkg.llm.model}${pkg.llm.note ? `. ${pkg.llm.note}` : ""}` : pkg.llm.note ?? "Scripted agent text"}>
            <span tabIndex={0}>
              <Badge tone={pkg.llm.mode === "live" ? "primary" : "neutral"}>{pkg.llm.mode === "live" ? (pkg.llm.note ? "Live advisors · partial" : "Live advisors") : "Sample advisors"}</Badge>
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
          {g.numerals > 0 ? (
            <>
              <ShieldCheck className="size-3.5 text-success" aria-hidden />
              {g.resolved} of {g.numerals} figures traced to source.
            </>
          ) : null}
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
  // Only options that pass your limits can be approved; start on the recommended one if it does, else the first that does.
  const feasibleIds = pkg.options.filter((o) => o.feasible).map((o) => o.option_id);
  const [option, setOption] = React.useState(feasibleIds.includes(pkg.recommended_option_id) ? pkg.recommended_option_id : (feasibleIds[0] ?? pkg.recommended_option_id));
  const noneFeasible = feasibleIds.length === 0;
  // Default start: three days from today (local date), editable.
  const [start, setStart] = React.useState(() => {
    const d = new Date(Date.now() + 3 * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const [ack, setAck] = React.useState(false);
  const chosen = pkg.options.find((o) => o.option_id === option)!;
  const onOpenChange = (o: boolean) => !o && onClose();

  return (
      <DialogContent title={commit.isSuccess ? "Decision approved" : "Approve this decision"} description={commit.isSuccess ? undefined : "Approving records the decision and its prediction in the ledger and turns the next steps into tracked actions. Nothing is executed in your systems."}>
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
                <Link href="/app/ledger?tab=in-flight">See your actions</Link>
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-5 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              commit.mutate({ option_id: option, planned_start: start });
            }}
          >
            <fieldset className="space-y-2">
              <legend className="mb-1 text-[13px] font-medium">Which option are you committing to?</legend>
              <p className="mb-2 rounded-lg bg-muted/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground">
                <span className="font-medium text-foreground">How to read the numbers:</span> <span className="font-medium text-foreground">Expected</span> is the extra operating profit {pkg.card?.horizon_label ?? "over 12 months"} compared with changing nothing, after the option&apos;s own cost (a minus means you lose money). <span className="font-medium text-foreground">Likely range</span> is where 8 in 10 simulated outcomes land: a bad case to a good case. <span className="font-medium text-foreground">Chance of a gain</span> is how often the option made money in the simulations.
              </p>
              {pkg.options.map((o) => (
                <label key={o.option_id} className={cn("flex items-start gap-3 rounded-xl border p-3", o.feasible ? "cursor-pointer" : "cursor-not-allowed opacity-70", option === o.option_id && o.feasible && "border-primary bg-primary-soft/50")}>
                  <input type="radio" name="option" className="mt-1 accent-[var(--primary)]" checked={option === o.option_id && o.feasible} disabled={!o.feasible} onChange={() => setOption(o.option_id)} />
                  <span className="text-sm">
                    <span className="font-medium">{o.title}</span>
                    <span className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
                      <span>
                        Expected{" "}
                        <span className={cn("num font-semibold", o.profit_impact.p50 < 0 ? "text-danger" : "text-foreground")}>{fmtValue(o.profit_impact.p50, "EGP", { sign: true })}</span>
                      </span>
                      <span>
                        Likely range{" "}
                        <span className="num text-foreground">
                          {fmtMoney(o.profit_impact.p10, { sign: true })} to {fmtMoney(o.profit_impact.p90, { sign: true })}
                        </span>
                      </span>
                      <span>
                        Chance of a gain <span className="num text-foreground">{Math.round(o.p_positive * 100)}%</span>
                      </span>
                      {o.option_id === pkg.recommended_option_id && pkg.tier === "recommended" ? <span className="font-medium text-primary">Recommended</span> : null}
                    </span>
                    {!o.feasible ? <span className="mt-1 block text-xs text-danger">Can&apos;t be approved: {o.infeasible_reason ?? "it breaks one of your limits."}</span> : null}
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
              {commit.error ? (
                <p role="alert" className="me-auto self-center text-[13px] text-danger">
                  {(commit.error as Error).message || "Couldn't approve. Try again."}
                </p>
              ) : null}
              {noneFeasible ? (
                <p role="alert" className="me-auto self-center text-[13px] text-danger">
                  None of these options passes your limits, so nothing can be approved. The reasons are under each option. Fix the cause (often today&apos;s cash figure or the cash floor), then ask the board again: it checks against the limits saved when it ran.
                </p>
              ) : null}
              <Button type="submit" disabled={!ack || commit.isPending || noneFeasible}>
                {commit.isPending ? <LoaderCircle className="animate-spin" /> : <CircleCheck />} Approve and start tracking
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
  );
}

// ---------------------------------------------------------------------------

/** Results specific to the location and pricing models: the key figures and the P10–P90 chart. */
function AnalysisCard({ pkg }: { pkg: DecisionPackage }) {
  const a = pkg.analysis!;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>{a.title}</CardTitle>
          <CardDescription>From the model and {fmtNumber(pkg.solver.draws)} simulations. Each range is the likely range.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <dl className="divide-y text-[13px]">
          {a.rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="num text-end font-medium">{v}</dd>
            </div>
          ))}
        </dl>
        {a.chart ? (
          <div>
            <h3 className="mb-1 text-[13px] font-semibold">{a.chart.title}</h3>
            <BandChart data={a.chart.points} xLabel={a.chart.x_label} xMoney={a.chart.x_label === "Price"} mark={a.chart.mark} height={220} />
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** A small ad test sized by Thompson sampling: money goes where each channel is most likely to win. */
function TestPlanCard({ plan }: { plan: NonNullable<DecisionPackage["test_plan"]> }) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Run a small test first</CardTitle>
          <CardDescription>
            {fmtMoney(plan.budget_month)} a month for {plan.months} months, split by how likely each channel is to be the best place for the next pound (Thompson sampling over {fmtNumber(plan.draws)} simulated futures).
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="text-start text-[11px] uppercase tracking-wide text-muted-foreground">
              <th className="pb-1.5 text-start font-medium">Channel</th>
              <th className="pb-1.5 text-end font-medium">Chance it&apos;s the best</th>
              <th className="pb-1.5 text-end font-medium">Test budget / month</th>
              <th className="pb-1.5 text-end font-medium">Chance it pays back</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {plan.channels.map((c) => (
              <tr key={c.channel}>
                <th scope="row" className="py-2 text-start font-normal">
                  {c.label} {c.tried ? null : <Badge className="ms-1">new</Badge>}
                </th>
                <td className="num py-2 text-end">{Math.round(c.p_best * 100)}%</td>
                <td className="num py-2 text-end font-semibold">{c.test_spend > 0 ? fmtMoney(c.test_spend) : "none"}</td>
                <td className="num py-2 text-end">{Math.round(c.p_pays * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-[13px]">{plan.rule}</p>
      </CardContent>
    </Card>
  );
}

/** For a price change the useful headline is the price and the volume it trades, not a return on spend. */
function PriceHero({ card }: { card: NonNullable<DecisionPackage["card"]> }) {
  const price = card.kpis.find((k) => k.id === "price");
  const units = card.kpis.find((k) => k.id === "units");
  return (
    <HeroStat label="Price and volume">
      <span className="num text-2xl font-semibold">{price ? `${fmtMoney(price.before)} → ${fmtMoney(price.after)}` : "n/a"}</span>
      {units ? (
        <span className="mt-0.5 block text-[13px] text-muted-foreground">
          {fmtNumber(Math.round(units.before))} → {fmtNumber(Math.round(units.after))} units a month (median)
        </span>
      ) : null}
    </HeroStat>
  );
}
