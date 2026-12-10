"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ChevronRight, CircleCheck, History, Layers, ListChecks, Lock, LockOpen, LoaderCircle, PartyPopper, RefreshCw, Route, Trash2, TriangleExclamationPoint } from "lucide-react";
import { useActions, usePlan, usePlanAction, useUpdateAction } from "@/lib/api";
import type { PlanInitiative, StandingPlan, TrackedAction } from "@/lib/types";
import { cn, fmtDate, fmtMoney } from "@/lib/utils";
import { EstimateText } from "@/components/num";
import { TierBadge } from "@/components/tier-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Progress, Skeleton } from "@/components/ui/misc";

type Run = (path: string, body?: unknown) => Promise<unknown>;

const KIND_DOT: Record<string, string> = { created: "bg-primary", cadence: "bg-info", variance: "bg-warning", completion: "bg-success", approved: "bg-success", replan: "bg-primary", exception: "bg-danger", edit: "bg-muted-foreground" };
const KIND_LABEL: Record<string, string> = { created: "Created", cadence: "Monthly re-forecast", variance: "Variance", completion: "Completion", approved: "Approved", replan: "Re-plan", exception: "Exception", edit: "Edit" };
const ATTR: Record<string, string> = { geo_holdout: "Compared with an area that didn't get it", before_after: "Compared with the months before", none: "Not separately measurable" };
const STATUS: Record<PlanInitiative["status"], { label: string; tone: "neutral" | "primary" | "success" | "warning" | "danger" }> = {
  planned: { label: "Planned", tone: "neutral" },
  approved: { label: "Approved", tone: "primary" },
  at_risk: { label: "At risk", tone: "warning" },
  done: { label: "Scored", tone: "success" },
  dropped: { label: "Dropped", tone: "neutral" },
  reversed: { label: "Reversed", tone: "danger" },
};
const STEP: { id: Exclude<TrackedAction["status"], "cancelled">; label: string }[] = [
  { id: "todo", label: "Not started" },
  { id: "doing", label: "In progress" },
  { id: "done", label: "Done" },
  { id: "blocked", label: "Blocked" },
];
const todayIso = () => new Date().toISOString().slice(0, 10);

/** "3 days overdue", "due today", "due in 5 days": what the owner needs to know about a date. */
function dueText(due: string) {
  const days = Math.round((Date.parse(due + "T00:00:00Z") - Date.parse(todayIso() + "T00:00:00Z")) / 86_400_000);
  if (days < 0) return { text: `${-days} day${days === -1 ? "" : "s"} overdue`, late: true };
  if (days === 0) return { text: "due today", late: false };
  if (days === 1) return { text: "due tomorrow", late: false };
  return { text: `due in ${days} days`, late: false };
}

/** One click to tick a step off (or back on). */
function DoneBox({ s }: { s: TrackedAction }) {
  const update = useUpdateAction();
  const done = s.status === "done";
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={done ? `Mark not done: ${s.text}` : `Mark done: ${s.text}`}
      title={done ? "Mark not done" : "Mark done"}
      onClick={() => update.mutate({ id: s.id, status: done ? "todo" : "done" })}
      className={cn("flex size-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors", done ? "border-success bg-success text-white" : "border-muted-foreground/40 hover:border-success hover:bg-success/10")}
    >
      {done ? <Check className="size-3.5" strokeWidth={3} aria-hidden /> : null}
    </button>
  );
}

/** Progress for a set of steps: one bar and one sentence, details only when something is late. */
function progressOf(steps: TrackedAction[]) {
  const live = steps.filter((s) => s.status !== "cancelled");
  const done = live.filter((s) => s.status === "done").length;
  const overdue = live.filter((s) => s.status !== "done" && s.status !== "blocked" && s.due < todayIso()).length;
  const blocked = live.filter((s) => s.status === "blocked").length;
  const note = overdue ? `${overdue} overdue` : blocked ? `${blocked} blocked` : live.length ? "on track" : "";
  return { done, total: live.length, overdue, blocked, note };
}

export default function PlanPage() {
  const { data, isLoading } = usePlan();
  const act = usePlanAction();
  const plan = data?.plan ?? null;
  const error = act.error instanceof Error ? act.error.message : null;
  return (
    <div className="space-y-6">
      <PageHeader
        title="Plan"
        description="Your goal for the year, the initiatives that get you there, and the steps to do next. Tick steps off as you go; the board keeps the rest up to date."
        actions={
          plan ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => act.mutate({ path: "reforecast" })} disabled={act.isPending} title="Re-estimate every initiative from your latest numbers. Nothing approved changes.">
                {act.isPending ? <LoaderCircle className="animate-spin" /> : <RefreshCw />} Refresh estimates
              </Button>
              <Button variant="secondary" size="sm" onClick={() => act.mutate({ path: "replan" })} disabled={act.isPending} title="Pick the best initiatives again for the quarters you haven't approved yet. Approved quarters stay as they are.">
                <Layers /> Re-plan coming quarters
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

function goalHeadline(g: StandingPlan["goal"]) {
  const gain = g.target - g.baseline;
  if (g.baseline < 0 && g.target < 0) return `Cut the annual operating loss by ${fmtMoney(gain)}`;
  if (g.baseline < 0) return `Reach operating break-even and earn ${fmtMoney(g.target)} over the year`;
  return `Grow operating profit by ${fmtMoney(gain)} this year`;
}

function PlanView({ plan, busy, run }: { plan: StandingPlan; busy: boolean; run: Run }) {
  const acts = useActions();
  const steps = acts.data?.actions ?? [];
  const g = plan.goal;
  const t = todayIso();
  // The quarter in progress, then the next one; the rest sit behind "later in the year".
  const currentIdx = Math.max(0, plan.quarters.findIndex((q, i) => q.start <= t && (plan.quarters[i + 1]?.start ?? "9999") > t));
  const focus = plan.quarters.slice(currentIdx, currentIdx + 2);
  const later = plan.quarters.filter((q) => !focus.includes(q));
  const planSteps = steps.filter((s) => plan.initiatives.some((i) => i.id === s.initiative_id));
  const all = progressOf(planSteps);
  const waiting = plan.quarters.filter((q) => q.status !== "locked" && plan.initiatives.some((i) => i.quarter === q.q && i.status !== "dropped"));
  return (
    <>
      <Card>
        <CardContent className="grid gap-5 pt-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <TierBadge tier={g.tier} />
              <Badge>Owner: {g.owner}</Badge>
            </div>
            <h2 className="font-display text-2xl font-medium leading-snug tracking-tight">{goalHeadline(g)}</h2>
            <p className="text-[13px] text-muted-foreground">Measured as {g.metric.toLowerCase()}. {g.tier_reason}</p>
            {all.total ? (
              <div className="space-y-1 pt-2">
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>
                    Work done: {all.done} of {all.total} steps
                  </span>
                  <span className="num">{Math.round((all.done / all.total) * 100)}%</span>
                </div>
                <Progress value={(all.done / all.total) * 100} label="Plan progress" tone={all.overdue ? "warning" : "primary"} />
              </div>
            ) : null}
          </div>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">Today&apos;s run-rate</dt>
              <dd className="num mt-1 text-lg font-semibold">{fmtMoney(g.baseline)}</dd>
            </div>
            <div className="relative rounded-xl bg-primary-soft/60 p-3">
              <ArrowRight className="absolute -start-3 top-1/2 size-4 -translate-y-1/2 rounded-full bg-card text-primary ring-1 ring-border" aria-hidden />
              <dt className="text-xs text-muted-foreground">With the plan</dt>
              <dd className="num mt-1 text-lg font-semibold">{fmtMoney(g.target)}</dd>
              <dd className="num text-xs text-muted-foreground">at worst {fmtMoney(g.target_low)}</dd>
            </div>
          </dl>
        </CardContent>
      </Card>

      <NextSteps plan={plan} steps={planSteps} waiting={waiting} />

      <div className="space-y-4">
        {focus.map((q, i) => (
          <QuarterSection key={q.q} plan={plan} q={q} steps={steps} busy={busy} run={run} defaultOpen={i === 0} current={i === 0} />
        ))}
      </div>

      {later.length ? (
        <details className="group rounded-xl border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
            Later in the year · {later.map((q) => q.label).join(", ")}
            <span className="font-normal text-muted-foreground">· {later.reduce((n, q) => n + plan.initiatives.filter((x) => x.quarter === q.q && x.status !== "dropped").length, 0)} initiatives so far</span>
          </summary>
          <div className="space-y-4 border-t p-4">
            <p className="text-[13px] text-muted-foreground">Initiatives appear here as your data improves. The plan is re-planned formally at each quarter boundary, and every change is written to the changelog.</p>
            {later.map((q) => (
              <QuarterSection key={q.q} plan={plan} q={q} steps={steps} busy={busy} run={run} defaultOpen={false} current={false} />
            ))}
          </div>
        </details>
      ) : null}

      {plan.considered.length ? (
        <details className="group rounded-xl border bg-card">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-4 text-sm font-semibold [&::-webkit-details-marker]:hidden">
            <ChevronRight className="size-4 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden />
            Considered and left out · {plan.considered.length}
          </summary>
          <ul className="space-y-2 border-t px-5 py-4 text-[13px]">
            {plan.considered.map((c) => (
              <li key={c.key}>
                <span className="font-medium">{c.title}.</span> <span className="text-muted-foreground">{c.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <Changelog plan={plan} />
    </>
  );
}

/** The first thing to see: what to do now. Overdue first, then the soonest due; quarters waiting for approval on top. */
function NextSteps({ plan, steps, waiting }: { plan: StandingPlan; steps: TrackedAction[]; waiting: StandingPlan["quarters"] }) {
  const [more, setMore] = React.useState(false);
  const open = steps.filter((s) => s.status !== "done" && s.status !== "cancelled").sort((a, b) => a.due.localeCompare(b.due));
  const list = more ? open : open.slice(0, 5);
  const title = (id?: string) => plan.initiatives.find((i) => i.id === id)?.title ?? "";
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <ListChecks className="size-4 text-primary" aria-hidden /> Your next steps
          </CardTitle>
          <CardDescription>Tick a step when it&apos;s done. Late ones come first.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {waiting.map((q) => (
          <a key={q.q} href={`#quarter-${q.q}`} className="flex items-center gap-3 rounded-lg border border-primary/30 bg-primary-soft/40 px-3 py-2.5 text-[13px] hover:bg-primary-soft">
            <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="flex-1">
              <span className="font-medium">{q.label} is waiting for your approval.</span> <span className="text-muted-foreground">Approve it and its steps are created for you.</span>
            </span>
            <ChevronRight className="size-4 text-muted-foreground" aria-hidden />
          </a>
        ))}
        {open.length === 0 ? (
          <p className="flex items-center gap-2 py-2 text-[13px] text-muted-foreground">
            <PartyPopper className="size-4 text-success" aria-hidden /> {steps.length ? "All caught up. Nothing is open right now." : "No steps yet. They appear when you approve a quarter."}
          </p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {list.map((s) => {
              const d = dueText(s.due);
              return (
                <li key={s.id} className={cn("flex items-center gap-3 px-3 py-2.5 text-[13px]", s.status === "blocked" && "bg-warning-soft/30")}>
                  <DoneBox s={s} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{s.text}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {title(s.initiative_id)} · {s.owner}
                      {s.status === "blocked" ? " · blocked" : s.status === "doing" ? " · in progress" : ""}
                    </span>
                  </span>
                  <span className={cn("shrink-0 text-xs", d.late ? "font-medium text-danger" : "text-muted-foreground")}>{d.text}</span>
                </li>
              );
            })}
          </ul>
        )}
        {open.length > 5 ? (
          <Button variant="link" size="sm" className="px-0" onClick={() => setMore((x) => !x)}>
            {more ? "Show fewer" : `Show all ${open.length} open steps`}
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Changelog({ plan }: { plan: StandingPlan }) {
  const [all, setAll] = React.useState(false);
  const list = all ? plan.changelog : plan.changelog.slice(0, 5);
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle className="flex items-center gap-2">
            <History className="size-4 text-primary" /> What the board changed, and why
          </CardTitle>
          <CardDescription>The current quarter stays locked. Estimates are re-forecast monthly, the plan is re-planned at quarter boundaries, and nothing changes without an entry here.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ol className="space-y-3">
          {list.map((c, i) => (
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
        {plan.changelog.length > 5 ? (
          <Button variant="link" size="sm" className="mt-2 px-0" onClick={() => setAll((x) => !x)}>
            {all ? "Show fewer" : `Show all ${plan.changelog.length}`}
          </Button>
        ) : null}
        <details className="mt-3 text-[11px] text-muted-foreground">
          <summary className="cursor-pointer select-none hover:text-foreground">Audit: how the initiatives were chosen</summary>
          <p className="mt-1">
            {plan.solver.name} · {plan.solver.variables} variables · {plan.solver.constraints} constraints · {plan.solver.runtime_ms} ms
          </p>
        </details>
      </CardContent>
    </Card>
  );
}

function QuarterSection({ plan, q, steps, busy, run, defaultOpen, current }: { plan: StandingPlan; q: StandingPlan["quarters"][number]; steps: TrackedAction[]; busy: boolean; run: Run; defaultOpen: boolean; current: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [approve, setApprove] = React.useState(false);
  const [reopen, setReopen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const inis = plan.initiatives.filter((i) => i.quarter === q.q);
  const active = inis.filter((i) => i.status !== "dropped");
  const locked = q.status === "locked";
  const qSteps = steps.filter((s) => inis.some((i) => i.id === s.initiative_id));
  const pr = progressOf(qSteps);
  const atRisk = active.filter((i) => i.status === "at_risk").length;
  const end = new Date(q.start + "T00:00:00Z");
  end.setUTCMonth(end.getUTCMonth() + 3, 0);
  return (
    <Card id={`quarter-${q.q}`} className={cn("scroll-mt-24", locked && "border-primary/40")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-start">
          <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              {q.label}
              {current ? <Badge tone="info">Now</Badge> : null}
              {locked ? (
                <Badge tone="primary">
                  <Lock className="size-3" aria-hidden /> Committed
                </Badge>
              ) : (
                <Badge>Proposed</Badge>
              )}
              {atRisk ? <Badge tone="warning">{atRisk} at risk</Badge> : null}
              {pr.overdue ? <Badge tone="danger">{pr.overdue} overdue</Badge> : null}
            </span>
            <span className="block text-xs text-muted-foreground">
              {fmtDate(q.start, { month: "short", year: "numeric" })} to {fmtDate(end.toISOString(), { month: "short", year: "numeric" })} · {active.length} initiative{active.length === 1 ? "" : "s"}
              {active.length ? ` · ${fmtMoney(active.reduce((t, i) => t + i.benefit.p50, 0), { sign: true })} expected` : ""}
            </span>
          </span>
        </button>
        {locked && pr.total ? (
          <span className="w-56 space-y-1">
            <span className="flex justify-between text-xs text-muted-foreground">
              <span>
                {pr.done} of {pr.total} steps done
              </span>
              <span className={cn(pr.overdue && "text-danger")}>{pr.note}</span>
            </span>
            <Progress value={(pr.done / pr.total) * 100} label={`${q.label} progress`} tone={pr.overdue ? "warning" : "primary"} />
          </span>
        ) : null}
        {!locked && active.length ? (
          <Button size="sm" onClick={() => setApprove(true)} disabled={busy}>
            <CircleCheck /> Approve {q.label}
          </Button>
        ) : null}
        {locked ? (
          <Button size="sm" variant="ghost" onClick={() => setReopen(true)} disabled={busy}>
            <LockOpen /> Change this quarter
          </Button>
        ) : null}
      </div>
      {open ? (
        <CardContent className="space-y-2 border-t pt-4">
          {active.length === 0 ? <p className="text-[13px] text-muted-foreground">Nothing clears the bar to start in {q.label} on today&apos;s numbers. That changes as your data improves.</p> : null}
          {inis.map((i) => (
            <InitiativeRow key={i.id} i={i} steps={steps.filter((s) => s.initiative_id === i.id)} run={run} locked={locked} />
          ))}
        </CardContent>
      ) : null}

      <Dialog open={approve} onOpenChange={setApprove}>
        <DialogContent title={`Approve ${q.label}?`} description="Approving commits the quarter: each initiative's prediction goes to the ledger, and its monthly actions and weekly steps are created with owners and dates.">
          <div className="flex justify-end gap-2 p-5">
            <Button variant="secondary" onClick={() => setApprove(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                try {
                  await run(`quarters/${q.q}/approve`);
                  setApprove(false);
                } catch {
                  setApprove(false);
                }
              }}
              disabled={busy}
            >
              {busy ? <LoaderCircle className="animate-spin" /> : <CircleCheck />} Approve and commit
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={reopen} onOpenChange={setReopen}>
        <DialogContent title={`Change ${q.label}?`} description="This quarter is approved. Change it only when something real has shifted; the reason is written to the changelog.">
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
                Change it
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function InitiativeRow({ i, steps, run, locked }: { i: PlanInitiative; steps: TrackedAction[]; run: Run; locked: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [variance, setVariance] = React.useState(false);
  const [drop, setDrop] = React.useState(false);
  const [note, setNote] = React.useState("");
  const st = STATUS[i.status];
  const pr = progressOf(steps);
  const dropped = i.status === "dropped";
  const months = React.useMemo(() => {
    const by = new Map<string, TrackedAction[]>();
    for (const s of steps) by.set(s.due.slice(0, 7), [...(by.get(s.due.slice(0, 7)) ?? []), s]);
    return [...by.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [steps]);
  return (
    <div className={cn("rounded-xl border", i.status === "at_risk" && "border-warning/50 bg-warning-soft/20", dropped && "opacity-60")}>
      <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-3 text-[13px]">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-x-4 text-start">
        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{i.title}</span>
            <Badge tone={st.tone}>{st.label}</Badge>
            {pr.overdue ? <Badge tone="danger">{pr.overdue} overdue</Badge> : pr.blocked ? <Badge tone="warning">{pr.blocked} blocked</Badge> : null}
          </span>
          <span className="block text-xs text-muted-foreground">
            {i.owner_role} · {i.cost > 0 ? `cost ${fmtMoney(i.cost)} · ${i.payback_months == null ? "payback beyond the year" : i.payback_months === 0 ? "pays back at once" : `pays back in ${i.payback_months} mo`}` : "no new spend"}
            {pr.total ? ` · ${pr.done} of ${pr.total} steps done` : ""}
          </span>
        </span>
      </button>
        <EstimateText e={i.benefit} sign inline className="font-semibold" />
      </div>
      {open ? (
        <div className="space-y-3 border-t px-3 py-3 text-[13px]">
          <p className="text-xs text-muted-foreground">
            Starts {fmtDate(i.start_date, { month: "short", day: "numeric" })} · {i.lead_days} day lead · {i.reversibility === "free" ? "reversible" : "costly to reverse"}
            {i.depends_on ? " · needs the earlier test to finish first" : ""}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <TierBadge tier={i.tier} />
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              How we&apos;ll tell it worked
              <select aria-label={`Attribution method for ${i.title}`} value={i.attribution.method} disabled={dropped} onChange={(e) => run(`initiatives/${i.id}`, { attribution_method: e.target.value }).catch(() => {})} className="h-7 rounded-md border bg-card px-1.5 text-xs text-foreground">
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
                <input type="range" min={i.assumption.min} max={i.assumption.max} step={i.assumption.step} defaultValue={i.assumption.value} aria-label={i.assumption.text} onMouseUp={(e) => run(`initiatives/${i.id}`, { assumption_value: Number((e.target as HTMLInputElement).value) }).catch(() => {})} onKeyUp={(e) => run(`initiatives/${i.id}`, { assumption_value: Number((e.target as HTMLInputElement).value) }).catch(() => {})} className="flex-1 accent-[var(--primary)]" />
                <span className="num w-10 text-end font-medium text-foreground">
                  {i.assumption.value}
                  {i.assumption.unit}
                </span>
              </span>
            </label>
          ) : null}

          {i.status === "planned" || dropped ? (
            <p className="rounded-lg border border-dashed p-2 text-xs text-muted-foreground">Monthly actions and weekly steps are generated when you approve the quarter. You won&apos;t plan them by hand.</p>
          ) : (
            <div className="space-y-1.5">
              {months.map(([m, list]) => (
                <MonthRow key={m} month={m} steps={list} />
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-3">
            {locked && !dropped && i.status !== "done" && i.status !== "reversed" ? (
              <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setVariance(true)}>
                Report a variance
              </Button>
            ) : null}
            {!locked && !dropped ? (
              <Button variant="link" size="sm" className="h-auto p-0 text-xs text-muted-foreground" onClick={() => setDrop(true)}>
                <Trash2 className="size-3" /> Drop this initiative
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <Dialog open={variance} onOpenChange={setVariance}>
        <DialogContent title="Report a variance" description="Tell the board what you're seeing. It re-convenes on this initiative only; the rest of the plan stays as it is.">
          <form
            className="space-y-4 p-5"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = (await run(`initiatives/${i.id}/variance`, { note }).catch(() => null)) as { question?: string } | null;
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
      <Dialog open={drop} onOpenChange={setDrop}>
        <DialogContent title={`Drop "${i.title}"?`} description="The open quarters are re-run without it, and the change is written to the changelog.">
          <form
            className="space-y-4 p-5"
            onSubmit={async (e) => {
              e.preventDefault();
              await run(`initiatives/${i.id}/drop`, { reason: note }).catch(() => {});
              setDrop(false);
            }}
          >
            <Field label="Why? (optional)" htmlFor={`drop-${i.id}`}>
              <Input id={`drop-${i.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="e.g. We can't hire until the new office opens" />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setDrop(false)}>
                Cancel
              </Button>
              <Button type="submit">Drop and re-run</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MonthRow({ month, steps }: { month: string; steps: TrackedAction[] }) {
  const [open, setOpen] = React.useState(month === todayIso().slice(0, 7));
  const pr = progressOf(steps);
  const monthly = steps.filter((s) => s.level !== "weekly");
  const weeks = React.useMemo(() => {
    const by = new Map<number, TrackedAction[]>();
    for (const s of steps) {
      const w = Math.min(5, Math.ceil(Number(s.due.slice(8, 10)) / 7));
      by.set(w, [...(by.get(w) ?? []), s]);
    }
    return [...by.entries()].sort(([a], [b]) => a - b);
  }, [steps]);
  const label = fmtDate(month + "-01", { month: "long", year: "numeric" });
  return (
    <div className="rounded-lg bg-muted/40">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center gap-3 px-2.5 py-2 text-start text-xs">
        <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
        <span className="flex-1">
          <span className="font-medium">{label}</span>
          {monthly.length ? <span className="text-muted-foreground"> · {monthly.map((m) => m.text.toLowerCase()).join("; ")}</span> : null}
        </span>
        <span className={cn("shrink-0", pr.overdue ? "text-danger" : "text-muted-foreground")}>
          {pr.done} of {pr.total}
          {pr.note && pr.note !== "on track" ? ` · ${pr.note}` : ""}
        </span>
      </button>
      {open ? (
        <div className="space-y-2 px-2.5 pb-2.5">
          {weeks.map(([w, list]) => (
            <WeekRow key={w} week={w} steps={list} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function WeekRow({ week, steps }: { week: number; steps: TrackedAction[] }) {
  const update = useUpdateAction();
  return (
    <div className="rounded-md border bg-card p-2">
      <p className="mb-1.5 text-[11px] font-medium text-muted-foreground">Week {week}</p>
      {update.error ? (
        <p role="alert" className="mb-1.5 text-xs text-danger">
          {(update.error as Error).message}
        </p>
      ) : null}
      <ul className="space-y-1.5">
        {steps.map((s) => {
          const cancelled = s.status === "cancelled";
          const overdue = !cancelled && s.status !== "done" && s.due < todayIso();
          return (
            <li key={s.id} className={cn("flex flex-wrap items-center gap-2 text-xs", cancelled && "opacity-50")}>
              {cancelled ? null : <DoneBox s={s} />}
              <span className={cn("min-w-0 flex-1", s.status === "done" && "line-through")}>{s.text}</span>
              {cancelled ? (
                <Badge>Cancelled</Badge>
              ) : (
                <select aria-label={`Status of: ${s.text}`} value={s.status} onChange={(e) => update.mutate({ id: s.id, status: e.target.value as Exclude<TrackedAction["status"], "cancelled"> })} className={cn("h-7 rounded-md border bg-card px-1.5", s.status === "blocked" && "border-warning", s.status === "done" && "border-success")}>
                  {STEP.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.label}
                    </option>
                  ))}
                </select>
              )}
              <input aria-label={`Owner of: ${s.text}`} defaultValue={s.owner} disabled={cancelled} onBlur={(e) => e.target.value.trim() && e.target.value !== s.owner && update.mutate({ id: s.id, owner: e.target.value.trim() })} className="h-7 w-28 rounded-md border bg-card px-1.5" />
              <input type="date" aria-label={`Due date of: ${s.text}`} defaultValue={s.due} disabled={cancelled} onChange={(e) => e.target.value && update.mutate({ id: s.id, due: e.target.value })} className={cn("h-7 rounded-md border bg-card px-1.5", overdue && "border-danger text-danger")} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
