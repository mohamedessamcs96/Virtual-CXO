"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { BookOpenCheck, ChevronRight, CircleCheck, ListChecks, LoaderCircle, MessagesSquare, RotateCcw } from "lucide-react";
import { CLASS_LABEL } from "@/lib/agents";
import { useActions, useLedger, useRecordOutcome, useReverseDecision, useScoreFromBooks, useUpdateAction, type ActionPatch } from "@/lib/api";
import type { LedgerEntry, Lifecycle, TrackedAction } from "@/lib/types";
import { cn, fmtDate, fmtMoney } from "@/lib/utils";
import { ValueVsCostChart } from "@/components/charts/charts";
import { EstimateText, IntervalBar } from "@/components/num";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Progress, Skeleton } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const STATUS: Record<LedgerEntry["status"], { label: string; tone: "neutral" | "success" | "warning" | "danger" | "primary" }> = {
  tracking: { label: "Tracking", tone: "primary" },
  inside: { label: "Inside predicted range", tone: "success" },
  outside_high: { label: "Above range", tone: "warning" },
  outside_low: { label: "Below range", tone: "danger" },
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];

function cumulative(entries: LedgerEntry[], sub: number) {
  return MONTHS.map((m, i) => {
    let value = 0;
    let predicted = 0;
    for (const e of entries) {
      const start = new Date(e.committed_at).getUTCMonth();
      if (new Date(e.committed_at).getUTCFullYear() !== 2026 || i < start) continue;
      const span = Math.max(1, e.months_elapsed);
      const frac = Math.min(1, (i - start + 1) / span);
      predicted += e.predicted.p50 * frac;
      if (e.realized != null) value += e.realized * frac;
    }
    return { period: `${m} 26`, value, predicted, cost: sub * (i + 1) };
  });
}

export default function LedgerPage() {
  return (
    <React.Suspense fallback={<Skeleton className="h-64 rounded-xl" />}>
      <Ledger />
    </React.Suspense>
  );
}

function Ledger() {
  const { data, isLoading } = useLedger();
  const search = useSearchParams();
  const router = useRouter();
  const entries = data?.entries ?? [];
  const scored = entries.filter((e) => e.realized != null);
  const inFlight = entries.filter((e) => e.realized == null);
  const inside = scored.filter((e) => e.status === "inside").length;
  const realized = scored.reduce((a, e) => a + (e.realized ?? 0), 0);
  const cost = (data?.subscription_monthly ?? 0) * 11;
  const series = React.useMemo(() => (data ? cumulative(data.entries, data.subscription_monthly) : []), [data]);
  const tab = search.get("tab") === "scored" ? "scored" : "in-flight";

  return (
    <div className="space-y-6">
      <PageHeader
        title="Decision Ledger"
        description="Every approved decision from the board and the plan: its steps while it is in flight, then what it predicted against what actually happened. The gap recalibrates the models."
        actions={
          <Button asChild>
            <Link href="/app/decision-room">
              <MessagesSquare /> New decision
            </Link>
          </Button>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Ledger summary">
        <Summary label="Decisions in flight" loading={isLoading} value={String(inFlight.filter((e) => e.lifecycle !== "reversed").length)} sub={`${inFlight.filter((e) => e.lifecycle === "measurable").length} ready to score`} />
        <Summary label="Realized value, 2026" loading={isLoading} value={scored.length ? fmtMoney(realized) : "—"} sub={scored.length ? `from ${scored.length} scored decisions` : "Not yet scored"} />
        <Summary label="Value ÷ cost" loading={isLoading} value={cost && scored.length ? `${(realized / cost).toFixed(1)}×` : "—"} sub={scored.length ? `realized only, against ${fmtMoney(cost)} of subscription` : "Not yet scored"} tone="success" />
        <Summary label="Outcomes inside predicted range" loading={isLoading} value={scored.length ? `${inside} of ${scored.length}` : "—"} sub={scored.length ? "Target 70% from month 9" : "Not yet scored"} />
      </section>

      <Tabs value={tab} onValueChange={(v) => router.replace(`/app/ledger?tab=${v}`, { scroll: false })}>
        <TabsList>
          <TabsTrigger value="in-flight">In flight · {inFlight.length}</TabsTrigger>
          <TabsTrigger value="scored">Scored · {scored.length}</TabsTrigger>
        </TabsList>
        <TabsContent value="in-flight" className="mt-4 space-y-3 focus-visible:outline-none">
          {isLoading ? (
            <Skeleton className="h-40 rounded-xl" />
          ) : inFlight.length === 0 ? (
            <EmptyState icon={<ListChecks />} title="Nothing in flight" description="Approve a decision in the Decision Room or a quarter in the Plan. Its steps, owners and dates appear here." />
          ) : (
            inFlight.map((e) => <InFlightRow key={e.id} e={e} />)
          )}
        </TabsContent>
        <TabsContent value="scored" className="mt-4 space-y-6 focus-visible:outline-none">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Value created vs what you paid</CardTitle>
                <CardDescription>Cumulative realized impact of committed decisions against cumulative subscription cost.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>{isLoading ? <Skeleton className="h-60" /> : <ValueVsCostChart data={series} />}</CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Scored decisions</CardTitle>
                <CardDescription>Predicted range (bar), median (tick) and realized outcome (dot), on a shared scale.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="px-0">{scored.length === 0 ? <div className="px-5"><EmptyState icon={<BookOpenCheck />} title="Nothing scored yet" description="A decision is scored once enough months have closed since it went live." /></div> : <LedgerTable entries={scored} />}</CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

const LIFE: Record<Lifecycle, { label: string; tone: "neutral" | "primary" | "success" | "warning" | "danger" | "info" }> = {
  approved: { label: "Approved", tone: "neutral" },
  in_progress: { label: "In progress", tone: "primary" },
  live: { label: "Live", tone: "info" },
  measurable: { label: "Ready to score", tone: "warning" },
  scored: { label: "Scored", tone: "success" },
  reversed: { label: "Reversed", tone: "danger" },
};

const STEP: { id: Exclude<TrackedAction["status"], "cancelled">; label: string }[] = [
  { id: "todo", label: "Not started" },
  { id: "doing", label: "In progress" },
  { id: "done", label: "Done" },
  { id: "blocked", label: "Blocked" },
];

function fmtWatch(v: number | null | undefined, kind?: string) {
  if (v == null) return "—";
  if (kind === "money") return fmtMoney(v, { precise: Math.abs(v) < 10_000 });
  if (kind === "pct") return `${v.toFixed(1)}%`;
  return Math.round(v).toLocaleString("en-US");
}

function InFlightRow({ e }: { e: LedgerEntry }) {
  const [open, setOpen] = React.useState(false);
  const life = LIFE[e.lifecycle ?? "approved"];
  const p = e.progress;
  const fired = e.watch_now?.filter((w) => w.fired) ?? [];
  const near = e.watch_now?.filter((w) => !w.fired && w.distance_pct != null && w.distance_pct < 10) ?? [];
  const status =
    e.lifecycle === "reversed"
      ? `Reversed ${fmtDate(e.reversed!.at, { month: "short", day: "numeric" })}`
      : e.lifecycle === "measurable"
        ? "Enough time has passed to judge it"
        : e.lifecycle === "live"
          ? `Live${p?.days_live != null ? ` for ${p.days_live} days` : ""}, effect accruing`
          : p && p.total
            ? `Steps ${p.done} of ${p.total}${p.next_due ? ` · next due ${fmtDate(p.next_due, { month: "short", day: "numeric" })}` : ""}`
            : "Tracking";
  return (
    <Card className={cn(fired.length && e.lifecycle !== "reversed" && "border-danger/40")}>
      <div className="flex w-full flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-x-4 text-start">
        <ChevronRight className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">{e.title}</span>
            <Badge tone={life.tone}>{life.label}</Badge>
            {p?.overdue ? <Badge tone="danger">{p.overdue} overdue</Badge> : null}
            {p?.blocked ? <Badge tone="warning">{p.blocked} blocked</Badge> : null}
            {fired.length && e.lifecycle !== "reversed" ? <Badge tone="danger">Reversal trigger fired</Badge> : near.length ? <Badge tone="warning">Near a trigger</Badge> : null}
          </span>
          <span className="mt-0.5 block text-xs text-muted-foreground">
            {e.source === "plan" ? "From the plan" : "From a board session"} · approved {fmtDate(e.committed_at, { month: "short", day: "numeric" })} · {status}
          </span>
        </span>
      </button>
        {p && p.total ? (
          <span className="w-28" aria-hidden>
            <Progress value={(p.done / p.total) * 100} label={`${p.done} of ${p.total} steps done`} tone={p.overdue ? "warning" : "primary"} />
          </span>
        ) : null}
        <span className="text-xs">
          <span className="block text-muted-foreground">Predicted</span>
          <EstimateText e={e.predicted} sign inline className="font-semibold" />
        </span>
      </div>
      {open ? <InFlightDetail e={e} /> : null}
    </Card>
  );
}

function InFlightDetail({ e }: { e: LedgerEntry }) {
  const acts = useActions();
  const update = useUpdateAction();
  const reverse = useReverseDecision();
  const score = useScoreFromBooks();
  const [confirm, setConfirm] = React.useState<string | null>(null);
  const [note, setNote] = React.useState("");
  const mine = (acts.data?.actions ?? []).filter((a) => a.decision_id === e.id);
  const err = [update.error, reverse.error, score.error].find(Boolean) as Error | undefined;
  return (
    <CardContent className="space-y-5 border-t pt-4">
      {err ? <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[13px]">{err.message}</p> : null}
      {e.lifecycle === "reversed" && e.reversed ? (
        <p className="rounded-lg bg-muted/60 px-3 py-2 text-[13px]">
          Rolled back on {fmtDate(e.reversed.at, { month: "short", day: "numeric" })}. Trigger: {e.reversed.trigger}
          {e.reversed.note ? `. ${e.reversed.note}` : ""}. Open steps were cancelled.
        </p>
      ) : null}

      {e.lifecycle === "measurable" ? (
        <div className="space-y-2 rounded-xl border border-warning/40 bg-warning-soft/40 p-4 text-[13px]">
          <p className="font-medium">Ready to score</p>
          {e.score_suggestion ? (
            <>
              <p className="text-muted-foreground">
                From your books: {fmtMoney(e.score_suggestion.realized, { sign: true })} over 12 months. {e.score_suggestion.basis}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" onClick={() => score.mutate(e.id)} disabled={score.isPending}>
                  {score.isPending ? <LoaderCircle className="animate-spin" /> : <CircleCheck />} Score it from your books
                </Button>
                <RecordOutcome entry={e} label="Enter a measured result instead" />
              </div>
            </>
          ) : (
            <>
              <p className="text-muted-foreground">Close the coming month on the Dashboard and this is scored from your books. If you ran a holdout test, you can enter its measured result instead.</p>
              <RecordOutcome entry={e} label="Enter a measured result" />
            </>
          )}
        </div>
      ) : null}

      <section>
        <h3 className="mb-2 text-[13px] font-semibold">Steps</h3>
        {mine.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No tracked steps for this decision.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-[13px]">
              <thead>
                <tr className="text-start text-[11px] uppercase tracking-wide text-muted-foreground">
                  <th scope="col" className="pb-1.5 text-start font-medium">Step</th>
                  <th scope="col" className="pb-1.5 text-start font-medium">Status</th>
                  <th scope="col" className="pb-1.5 text-start font-medium">Owner</th>
                  <th scope="col" className="pb-1.5 text-start font-medium">Person</th>
                  <th scope="col" className="pb-1.5 text-start font-medium">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {mine.map((a) => (
                  <ActionRow key={a.id} a={a} onChange={(patch) => update.mutate({ id: a.id, ...patch })} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {e.watch?.length ? (
        <section>
          <h3 className="mb-2 text-[13px] font-semibold">Watch metrics and reversal triggers</h3>
          <ul className="space-y-2">
            {e.watch.map((w) => {
              const now = e.watch_now?.find((x) => x.metric_id === w.metric_id);
              return (
                <li key={w.metric} className={cn("flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-[13px]", now?.fired && e.lifecycle !== "reversed" && "border-danger/50 bg-danger-soft/40")}>
                  <div className="min-w-0">
                    <p className="font-medium">{w.metric}</p>
                    <p className="text-xs text-muted-foreground">{w.trigger}</p>
                  </div>
                  <div className="text-end text-xs">
                    <p className="num text-sm font-semibold">{fmtWatch(now?.value ?? w.value, w.kind)}</p>
                    <p className="text-muted-foreground">
                      {now?.source === "close"
                        ? `from your latest close${now.fired ? " · trigger fired" : now.distance_pct != null ? ` · ${Math.max(0, now.distance_pct).toFixed(0)}% from the trigger` : ""}`
                        : "at approval · checked from your next close"}
                    </p>
                  </div>
                  {now?.fired && e.lifecycle !== "reversed" && w.metric_id ? (
                    <Button size="sm" variant="secondary" className="border-danger/40 text-danger" onClick={() => setConfirm(w.metric_id!)}>
                      <RotateCcw /> Roll back this decision
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-wrap gap-x-8 gap-y-2 text-[13px]">
        <span>
          <span className="text-muted-foreground">Prediction: </span>
          <EstimateText e={e.predicted} sign inline className="font-medium" />
        </span>
        <span>
          <span className="text-muted-foreground">How we will tell it worked: </span>
          {e.attribution === "geo_holdout" ? "geo-holdout" : e.attribution === "none" ? "no clean control, judged against the trend" : "before and after, from your monthly closes"}
        </span>
      </section>

      <Dialog open={!!confirm} onOpenChange={(o) => !o && setConfirm(null)}>
        <DialogContent title="Roll back this decision?" description="Its open steps are cancelled and the reversal is written to the ledger, the plan's changelog and the audit log.">
          <form
            className="space-y-4 p-5"
            onSubmit={(ev) => {
              ev.preventDefault();
              reverse.mutate({ id: e.id, metric_id: confirm ?? undefined, note }, { onSuccess: () => setConfirm(null) });
            }}
          >
            <Field label="What are you rolling back? (optional)" htmlFor={`rev-${e.id}`}>
              <Input id={`rev-${e.id}`} value={note} onChange={(x) => setNote(x.target.value)} placeholder="e.g. Outbound budget back to EGP 60K a month" maxLength={300} />
            </Field>
            {reverse.error ? <p role="alert" className="text-[13px] text-danger">{(reverse.error as Error).message}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setConfirm(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={reverse.isPending}>
                {reverse.isPending ? <LoaderCircle className="animate-spin" /> : <RotateCcw />} Roll back
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </CardContent>
  );
}

function ActionRow({ a, onChange }: { a: TrackedAction; onChange: (p: Omit<ActionPatch, "id">) => void }) {
  const cancelled = a.status === "cancelled";
  const overdue = !cancelled && a.status !== "done" && a.due < new Date().toISOString().slice(0, 10);
  return (
    <tr className={cn(cancelled && "opacity-50")}>
      <td className="py-2 pe-3">
        <p className={cn(a.status === "done" && "line-through")}>{a.text}</p>
        {a.level ? <p className="text-[11px] text-muted-foreground">{a.level === "weekly" ? "Weekly step" : "Monthly action"}</p> : null}
      </td>
      <td className="py-2 pe-3">
        {cancelled ? (
          <Badge>Cancelled</Badge>
        ) : (
          <select aria-label={`Status of: ${a.text}`} value={a.status} onChange={(x) => onChange({ status: x.target.value as ActionPatch["status"] })} className={cn("h-8 rounded-md border bg-card px-2 text-[13px]", a.status === "blocked" && "border-warning", a.status === "done" && "border-success")}>
            {STEP.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        )}
      </td>
      <td className="py-2 pe-3">
        <input aria-label={`Owner of: ${a.text}`} defaultValue={a.owner} disabled={cancelled} onBlur={(x) => x.target.value.trim() && x.target.value !== a.owner && onChange({ owner: x.target.value.trim() })} className="h-8 w-32 rounded-md border bg-card px-2 text-[13px]" />
      </td>
      <td className="py-2 pe-3">
        <input aria-label={`Person doing: ${a.text}`} defaultValue={a.assignee?.name ?? ""} placeholder="Name" disabled={cancelled} onBlur={(x) => x.target.value !== (a.assignee?.name ?? "") && onChange({ assignee_name: x.target.value.trim() })} className="h-8 w-32 rounded-md border bg-card px-2 text-[13px]" />
      </td>
      <td className="py-2">
        <input type="date" aria-label={`Due date of: ${a.text}`} defaultValue={a.due} disabled={cancelled} onChange={(x) => x.target.value && onChange({ due: x.target.value })} className={cn("h-8 rounded-md border bg-card px-2 text-[13px]", overdue && "border-danger text-danger")} />
      </td>
    </tr>
  );
}

function Summary({ label, value, sub, loading, tone }: { label: string; value: string; sub: string; loading: boolean; tone?: "success" }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="text-[13px] font-medium text-muted-foreground">{label}</div>
        {loading ? <Skeleton className="mt-1 h-8 w-24" /> : <div className={cn("num mt-0.5 text-2xl font-semibold tracking-tight", tone === "success" && "text-success")}>{value}</div>}
        <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
      </CardContent>
    </Card>
  );
}

function LedgerTable({ entries }: { entries: LedgerEntry[] }) {
  const all = entries.flatMap((e) => [e.predicted.p10, e.predicted.p90, e.realized ?? 0]);
  const min = 0;
  const max = Math.max(...all) * 1.08;
  const pos = (v: number) => `${((v - min) / (max - min)) * 100}%`;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[820px] text-start text-[13px]">
        <thead>
          <tr className="border-y bg-muted/40 text-xs text-muted-foreground">
            <th scope="col" className="px-5 py-2 font-medium">Decision</th>
            <th scope="col" className="px-3 py-2 font-medium">Committed</th>
            <th scope="col" className="px-3 py-2 font-medium">Predicted</th>
            <th scope="col" className="w-[220px] px-3 py-2 font-medium">Range vs outcome</th>
            <th scope="col" className="px-3 py-2 text-end font-medium">Realized</th>
            <th scope="col" className="px-5 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {entries.map((e) => (
            <React.Fragment key={e.id}>
              <tr className="align-top">
                <td className="px-5 pt-3 pb-1">
                  <div className="font-medium">{e.title}</div>
                  <div className="text-xs text-muted-foreground">
                    {CLASS_LABEL[e.decision_class]} · <span className="font-mono">{e.id}</span>
                  </div>
                </td>
                <td className="px-3 pt-3 text-muted-foreground">
                  {fmtDate(e.committed_at)}
                  <div className="text-xs">{e.approver}</div>
                </td>
                <td className="px-3 pt-3">
                  <EstimateText e={e.predicted} sign />
                </td>
                <td className="px-3 pt-4">
                  <div className="relative">
                    <IntervalBar e={e.predicted} min={min} max={max} tone="muted" />
                    {e.realized != null ? (
                      <span
                        className={cn("absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card", e.status === "inside" ? "bg-success" : e.status === "outside_high" ? "bg-warning" : "bg-danger")}
                        style={{ left: pos(e.realized) }}
                        aria-hidden
                      />
                    ) : null}
                  </div>
                </td>
                <td className="num px-3 pt-3 text-end font-medium">{e.realized != null ? fmtMoney(e.realized, { sign: true }) : <span className="text-muted-foreground">pending</span>}</td>
                <td className="px-5 pt-3">
                  <Badge tone={STATUS[e.status].tone}>{STATUS[e.status].label}</Badge>
                  <div className="mt-1 text-xs text-muted-foreground">{e.months_elapsed} mo tracked</div>

                </td>
              </tr>
              <tr>
                <td colSpan={6} className="px-5 pb-3 pt-1 text-xs text-muted-foreground">
                  {e.variance_note ? (
                    <span>
                      <span className="font-medium text-foreground">Why: </span>
                      {e.variance_note}
                    </span>
                  ) : e.status === "tracking" ? (
                    "Waiting for enough data to score the outcome."
                  ) : null}
                </td>
              </tr>
            </React.Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RecordOutcome({ entry, label }: { entry: LedgerEntry; label?: string }) {
  const rec = useRecordOutcome();
  const [open, setOpen] = React.useState(false);
  const [value, setValue] = React.useState(entry.realized != null ? String(entry.realized) : "");
  const [note, setNote] = React.useState(entry.variance_note ?? "");
  const n = Number(value.replace(/[,\s]/g, ""));
  const valid = value.trim() !== "" && Number.isFinite(n);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="link" size="sm" className="mt-1 h-auto p-0 text-xs">
          {label ?? (entry.realized != null ? "Update the measured result" : "Enter a measured result")}
        </Button>
      </DialogTrigger>
      <DialogContent title="Enter a measured result" description={`Only for a result you measured directly, such as a holdout test. Otherwise let the ledger score it from your books. The predicted range was ${fmtMoney(entry.predicted.p10, { sign: true })} to ${fmtMoney(entry.predicted.p90, { sign: true })}.`}>
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            rec.mutate({ id: entry.id, realized: n, note: note.trim() || undefined }, { onSuccess: () => setOpen(false) });
          }}
        >
          <Field label="Measured impact (EGP)" htmlFor={`real-${entry.id}`} hint="The measured change in operating profit versus a control group or holdout.">
            <Input id={`real-${entry.id}`} inputMode="numeric" value={value} onChange={(e) => setValue(e.target.value)} placeholder="e.g. 480000" required />
          </Field>
          <Field label="Why it landed there (optional)" htmlFor={`note-${entry.id}`}>
            <Input id={`note-${entry.id}`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || rec.isPending}>
              Save outcome
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
