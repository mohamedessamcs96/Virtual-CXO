"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, History, Layers, Lock, LockOpen, LoaderCircle, RefreshCw, Route, TriangleExclamationPoint } from "lucide-react";
import { usePlan, usePlanAction } from "@/lib/api";
import type { PlanInitiative, StandingPlan } from "@/lib/types";
import { cn, fmtDate, fmtMoney } from "@/lib/utils";
import { EstimateText } from "@/components/num";
import { TierBadge } from "@/components/tier-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/misc";

const KIND_DOT: Record<string, string> = { created: "bg-primary", cadence: "bg-info", variance: "bg-warning", completion: "bg-success", approved: "bg-success", replan: "bg-primary", exception: "bg-danger", edit: "bg-muted-foreground" };
const KIND_LABEL: Record<string, string> = { created: "Created", cadence: "Monthly re-forecast", variance: "Variance", completion: "Completion", approved: "Approved", replan: "Re-plan", exception: "Exception", edit: "Edit" };
const ATTR: Record<string, string> = { geo_holdout: "Geo-holdout", before_after: "Before and after", none: "No control" };
const STATUS: Record<PlanInitiative["status"], { label: string; tone: "neutral" | "primary" | "success" | "warning" }> = {
  planned: { label: "Planned", tone: "neutral" },
  approved: { label: "Approved", tone: "primary" },
  at_risk: { label: "At risk", tone: "warning" },
  done: { label: "Scored", tone: "success" },
};

export default function PlanPage() {
  const { data, isLoading } = usePlan();
  const act = usePlanAction();
  const plan = data?.plan ?? null;
  const error = act.error instanceof Error ? act.error.message : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Plan"
        description="The board's standing plan: one annual goal, the initiatives that get you there by quarter, and a changelog of everything it changes. You approve a quarter at a time."
        actions={
          plan ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => act.mutate({ path: "reforecast" })} disabled={act.isPending}>
                <RefreshCw /> Monthly re-forecast
              </Button>
              <Button variant="secondary" onClick={() => act.mutate({ path: "replan" })} disabled={act.isPending}>
                <Layers /> Re-plan open quarters
              </Button>
            </div>
          ) : null
        }
      />

      {error ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px]">
          <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /> {error}
        </p>
      ) : null}

      {isLoading ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : !plan ? (
        <EmptyState
          icon={<Route />}
          title="No plan yet"
          description="The board will quantify the initiatives your numbers support, pick the best set for each quarter under your cash floor and spending limits, and set an annual goal you can hold it to."
          action={
            <Button onClick={() => act.mutate({ path: "generate" })} disabled={act.isPending}>
              {act.isPending ? <LoaderCircle className="animate-spin" /> : <Route />} Build my plan
            </Button>
          }
        />
      ) : (
        <PlanView plan={plan} busy={act.isPending} run={(path, body) => act.mutateAsync({ path, body })} />
      )}
    </div>
  );
}

function PlanView({ plan, busy, run }: { plan: StandingPlan; busy: boolean; run: (path: string, body?: unknown) => Promise<unknown> }) {
  const g = plan.goal;
  const gain = g.target - g.baseline;
  return (
    <>
      <Card>
        <CardContent className="grid gap-5 pt-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <TierBadge tier={g.tier} />
              <Badge>Owner: {g.owner}</Badge>
            </div>
            <h2 className="font-display text-2xl font-medium leading-snug tracking-tight">Annual goal: {g.metric.toLowerCase()}</h2>
            <p className="text-[13px] text-muted-foreground">{g.tier_reason}</p>
          </div>
          <dl className="grid grid-cols-3 gap-3 text-sm">
            <div className="rounded-xl bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">Today&apos;s run-rate</dt>
              <dd className="num mt-1 text-lg font-semibold">{fmtMoney(g.baseline)}</dd>
            </div>
            <div className="rounded-xl bg-primary-soft/60 p-3">
              <dt className="text-xs text-muted-foreground">Target</dt>
              <dd className="num mt-1 text-lg font-semibold">{fmtMoney(g.target)}</dd>
              <dd className="num text-xs text-muted-foreground">at least {fmtMoney(g.target_low)} if estimates land low</dd>
            </div>
            <div className="rounded-xl bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">Gain from the plan</dt>
              <dd className={cn("num mt-1 text-lg font-semibold", gain > 0 && "text-success")}>{fmtMoney(gain, { sign: true })}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {plan.quarters.map((q) => (
          <Quarter key={q.q} plan={plan} q={q} busy={busy} run={run} />
        ))}
      </div>

      {plan.considered.length ? (
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Considered and left out</CardTitle>
              <CardDescription>What the solver looked at and why it isn&apos;t in the plan.</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-[13px]">
              {plan.considered.map((c) => (
                <li key={c.key}>
                  <span className="font-medium">{c.title}.</span> <span className="text-muted-foreground">{c.reason}</span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <History className="size-4 text-primary" /> What the board changed, and why
            </CardTitle>
            <CardDescription>The current quarter stays locked. Estimates are re-forecast monthly, the plan is formally re-planned at quarter boundaries, and nothing changes without an entry here.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <ol className="space-y-3">
            {plan.changelog.map((c, i) => (
              <li key={i} className="flex gap-3 text-[13px]">
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", KIND_DOT[c.kind])} aria-hidden />
                <div>
                  <p>
                    <span className="font-medium">{KIND_LABEL[c.kind]}</span> <span className="text-muted-foreground">· {fmtDate(c.at, { month: "short", day: "numeric" })}</span>
                  </p>
                  <p className="text-muted-foreground">{c.text}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-[11px] text-muted-foreground">
            Initiatives chosen by {plan.solver.name} · {plan.solver.variables} variables · {plan.solver.constraints} constraints · {plan.solver.runtime_ms} ms
          </p>
        </CardContent>
      </Card>
    </>
  );
}

function Quarter({ plan, q, busy, run }: { plan: StandingPlan; q: StandingPlan["quarters"][number]; busy: boolean; run: (path: string, body?: unknown) => Promise<unknown> }) {
  const inis = plan.initiatives.filter((i) => i.quarter === q.q);
  const locked = q.status === "locked";
  const [approve, setApprove] = React.useState(false);
  const [reopen, setReopen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const end = new Date(q.start + "T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 3, 0);
  return (
    <Card className={cn("flex flex-col", locked && "border-primary/40")}>
      <CardHeader className="pb-2">
        <div>
          <CardTitle className="flex items-center gap-2">
            {q.label}
            {locked ? (
              <Badge tone="primary">
                <Lock className="size-3" aria-hidden /> Locked
              </Badge>
            ) : (
              <Badge>Proposed</Badge>
            )}
          </CardTitle>
          <CardDescription>
            {fmtDate(q.start, { month: "short", year: "numeric" })} to {fmtDate(end.toISOString(), { month: "short", year: "numeric" })}
          </CardDescription>
        </div>
      </CardHeader>
      <CardContent className="flex flex-1 flex-col gap-3">
        {inis.length === 0 ? <p className="rounded-lg border border-dashed p-3 text-[13px] text-muted-foreground">Nothing clears the bar to start in this quarter on today&apos;s numbers.</p> : null}
        {inis.map((i) => (
          <Initiative key={i.id} i={i} run={run} locked={locked} />
        ))}
        <div className="mt-auto flex flex-wrap gap-2 pt-1">
          {!locked && inis.length ? (
            <Button size="sm" onClick={() => setApprove(true)} disabled={busy}>
              <CircleCheck /> Approve {q.label}
            </Button>
          ) : null}
          {locked ? (
            <Button size="sm" variant="ghost" onClick={() => setReopen(true)} disabled={busy}>
              <LockOpen /> Reopen by exception
            </Button>
          ) : null}
        </div>
      </CardContent>

      <Dialog open={approve} onOpenChange={setApprove}>
        <DialogContent title={`Approve ${q.label}?`} description="Approving locks the quarter, records each initiative's prediction in the ledger, and generates the monthly and weekly actions with owners and dates.">
          <div className="flex justify-end gap-2 p-5">
            <Button variant="secondary" onClick={() => setApprove(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                await run(`quarters/${q.q}/approve`).catch(() => {});
                setApprove(false);
              }}
              disabled={busy}
            >
              {busy ? <LoaderCircle className="animate-spin" /> : <CircleCheck />} Approve and lock
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={reopen} onOpenChange={setReopen}>
        <DialogContent title={`Reopen ${q.label}?`} description="A locked quarter changes only by exception, and the reason is written to the changelog.">
          <form
            className="space-y-4 p-5"
            onSubmit={async (e) => {
              e.preventDefault();
              await run(`quarters/${q.q}/reopen`, { reason }).catch(() => {});
              setReopen(false);
              setReason("");
            }}
          >
            <Field label="Reason" htmlFor={`reopen-${q.q}`}>
              <Input id={`reopen-${q.q}`} value={reason} onChange={(e) => setReason(e.target.value)} minLength={8} maxLength={300} required placeholder="e.g. A key client paused its contract" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setReopen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={reason.trim().length < 8 || busy}>
                Reopen
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function Initiative({ i, run, locked }: { i: PlanInitiative; run: (path: string, body?: unknown) => Promise<unknown>; locked: boolean }) {
  const router = useRouter();
  const [variance, setVariance] = React.useState(false);
  const [note, setNote] = React.useState("");
  const st = STATUS[i.status];
  const drift = i.latest_benefit_p50 != null && i.benefit.p50 ? ((i.latest_benefit_p50 - i.benefit.p50) / Math.abs(i.benefit.p50)) * 100 : 0;
  return (
    <div className={cn("space-y-2.5 rounded-xl border p-3 text-[13px]", i.status === "at_risk" && "border-warning/50 bg-warning-soft/30")}>
      <div className="flex items-start justify-between gap-2">
        <p className="font-medium leading-snug">{i.title}</p>
        <Badge tone={st.tone}>{st.label}</Badge>
      </div>
      <p className="text-xs text-muted-foreground">
        {i.owner_role} · starts {fmtDate(i.start_date, { month: "short", day: "numeric" })} · {i.lead_days} day lead · {i.reversibility === "free" ? "reversible" : "costly to reverse"}
      </p>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <EstimateText e={i.benefit} sign inline className="font-semibold" />
        <span className="text-xs text-muted-foreground">
          cost {fmtMoney(i.cost)} · {i.payback_months == null ? "payback beyond the year" : i.payback_months === 0 ? "pays back at once" : `pays back in ${i.payback_months} mo`}
        </span>
      </div>
      {drift !== 0 ? <p className="text-xs text-muted-foreground">Latest re-forecast: {drift > 0 ? "+" : "−"}{Math.abs(drift).toFixed(1)}% vs the plan figure.</p> : null}
      {i.depends_on ? <p className="text-xs text-muted-foreground">Needs the earlier test to finish first.</p> : null}
      <div className="flex flex-wrap items-center gap-2">
        <TierBadge tier={i.tier} />
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          How we&apos;ll tell it worked
          <select
            aria-label={`Attribution method for ${i.title}`}
            value={i.attribution.method}
            onChange={(e) => run(`initiatives/${i.id}`, { attribution_method: e.target.value }).catch(() => {})}
            className="h-7 rounded-md border bg-card px-1.5 text-xs text-foreground"
          >
            {Object.entries(ATTR).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">{i.attribution.note}</p>
      {i.assumption ? (
        <label className="block space-y-1 rounded-lg bg-muted/50 p-2 text-xs">
          <span className="text-muted-foreground">Assumption you can change: {i.assumption.text}</span>
          <span className="flex items-center gap-2">
            <input
              type="range"
              min={i.assumption.min}
              max={i.assumption.max}
              step={i.assumption.step}
              defaultValue={i.assumption.value}
              aria-label={i.assumption.text}
              onMouseUp={(e) => run(`initiatives/${i.id}`, { assumption_value: Number((e.target as HTMLInputElement).value) }).catch(() => {})}
              onKeyUp={(e) => run(`initiatives/${i.id}`, { assumption_value: Number((e.target as HTMLInputElement).value) }).catch(() => {})}
              className="flex-1 accent-[var(--primary)]"
            />
            <span className="num w-10 text-end font-medium text-foreground">
              {i.assumption.value}
              {i.assumption.unit}
            </span>
          </span>
        </label>
      ) : null}
      {locked && i.status !== "done" ? (
        <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setVariance(true)}>
          Report a variance
        </Button>
      ) : null}
      <Dialog open={variance} onOpenChange={setVariance}>
        <DialogContent title="Report a variance" description="Tell the board what you're seeing. It re-convenes on this initiative only; the rest of the plan stays as it is.">
          <form
            className="space-y-4 p-5"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = (await run(`initiatives/${i.id}/variance`, { note })) as { question?: string };
              setVariance(false);
              if (r?.question) {
                try {
                  sessionStorage.setItem("vcxo-prefill", r.question);
                } catch {}
                router.push("/app/decision-room");
              }
            }}
          >
            <Field label="What is off?" htmlFor={`var-${i.id}`}>
              <Input id={`var-${i.id}`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Leads are 20% below target after four weeks" maxLength={300} required />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setVariance(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={note.trim().length < 4}>
                Re-convene the board on this
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
