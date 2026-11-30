"use client";

import * as React from "react";
import Link from "next/link";
import { BookOpenCheck, MessagesSquare } from "lucide-react";
import { CLASS_LABEL } from "@/lib/agents";
import { useLedger, useRecordOutcome } from "@/lib/api";
import type { LedgerEntry } from "@/lib/types";
import { cn, fmtDate, fmtMoney } from "@/lib/utils";
import { ValueVsCostChart } from "@/components/charts/charts";
import { EstimateText, IntervalBar } from "@/components/num";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/misc";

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
  const { data, isLoading } = useLedger();
  const entries = data?.entries ?? [];
  const scored = entries.filter((e) => e.realized != null);
  const inside = scored.filter((e) => e.status === "inside").length;
  const realized = scored.reduce((a, e) => a + (e.realized ?? 0), 0);
  const cost = (data?.subscription_monthly ?? 0) * 11;
  const series = React.useMemo(() => (data ? cumulative(data.entries, data.subscription_monthly) : []), [data]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Decision Ledger"
        description="Every committed decision, what the board predicted, and what actually happened. The gap recalibrates the models."
        actions={
          <Button asChild>
            <Link href="/app/decision-room">
              <MessagesSquare /> New decision
            </Link>
          </Button>
        }
      />

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Ledger summary">
        <Summary label="Realized value, 2026" loading={isLoading} value={scored.length ? fmtMoney(realized) : "—"} sub={scored.length ? `from ${scored.length} scored decisions` : "Not yet scored. Commit a decision to start."} />
        <Summary label="Subscription cost, 2026" loading={isLoading} value={fmtMoney(cost)} sub="11 months" />
        <Summary label="Value ÷ cost" loading={isLoading} value={cost && scored.length ? `${(realized / cost).toFixed(1)}×` : "—"} sub={scored.length ? "realized only, tracking excluded" : "Not yet scored"} tone="success" />
        <Summary
          label="Outcomes inside predicted range"
          loading={isLoading}
          value={scored.length ? `${inside} of ${scored.length}` : "—"}
          sub={scored.length ? "Target 70% from month 9. Too early to score." : "Not yet scored"}
        />
      </section>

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
            <CardTitle>Committed decisions</CardTitle>
            <CardDescription>Predicted range (bar), median (tick) and realized outcome (dot), on a shared scale.</CardDescription>
          </div>
        </CardHeader>
        <CardContent className="px-0">
          {isLoading ? (
            <div className="space-y-2 px-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : entries.length === 0 ? (
            <div className="px-5">
              <EmptyState icon={<BookOpenCheck />} title="No committed decisions yet" description="When you commit a decision package, its prediction is recorded here and scored as results arrive." />
            </div>
          ) : (
            <LedgerTable entries={entries} />
          )}
        </CardContent>
      </Card>
    </div>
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
                  <RecordOutcome entry={e} />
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

function RecordOutcome({ entry }: { entry: LedgerEntry }) {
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
          {entry.realized != null ? "Update outcome" : "Record outcome"}
        </Button>
      </DialogTrigger>
      <DialogContent title="Record what happened" description={`The ledger scores this against the predicted range of ${fmtMoney(entry.predicted.p10, { sign: true })} to ${fmtMoney(entry.predicted.p90, { sign: true })}.`}>
        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            rec.mutate({ id: entry.id, realized: n, note: note.trim() || undefined }, { onSuccess: () => setOpen(false) });
          }}
        >
          <Field label="Realized impact (EGP)" htmlFor={`real-${entry.id}`} hint="The measured change in profit versus what would have happened without the decision.">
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
