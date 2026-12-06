"use client";

import * as React from "react";
import { CalendarCheck, Check, LoaderCircle } from "lucide-react";
import { useClose, useSaveClose } from "@/lib/api";
import type { MonthClose } from "@/lib/types";
import { cn, fmtMoney } from "@/lib/utils";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";
import { Progress } from "./ui/misc";

type Fig = keyof MonthClose["figures"];
const FIGS: { key: Fig; label: string }[] = [
  { key: "revenue", label: "Revenue" },
  { key: "direct_cost", label: "Direct cost" },
  { key: "opex", label: "Operating expense" },
  { key: "cash", label: "Cash at month end" },
];

const parse = (s: string): number | null => {
  const t = s.replace(/[,\s]/g, "").replace(/[^\d.\-]/g, "");
  if (!t || t === "-" || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

/**
 * The monthly close: the one place the CEO gives instead of receives, so it asks for as little as
 * possible. Four figures, only the watch metrics that can't be derived, at most one judgement
 * question, partial saves, and a one-tap "nothing changed" skip. Inline on the cockpit, never modal.
 */
export function MonthlyCloseCard() {
  const { data } = useClose();
  const save = useSaveClose();
  const [vals, setVals] = React.useState<Record<string, string>>({});
  const [answer, setAnswer] = React.useState<string | null>(null);
  const due = data?.due;
  // Start from what was saved before (partial credit is kept between visits).
  React.useEffect(() => {
    if (!data?.draft) return;
    const d = data.draft;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time hydration from the saved draft
    setVals((v) => ({
      ...Object.fromEntries(Object.entries(d.figures).filter(([, x]) => x != null).map(([k, x]) => [k, String(x)])),
      ...Object.fromEntries(Object.entries(d.watch).filter(([, x]) => x != null).map(([k, x]) => [`w:${k}`, String(x)])),
      ...v,
    }));
    if (d.judgement) setAnswer(d.judgement.answer);
  }, [data?.draft]);

  if (!data || !due) return null;
  const prev = data.prefill;
  const total = FIGS.length + data.watch.length + 1;
  const done = FIGS.filter((f) => parse(vals[f.key] ?? "") != null).length + data.watch.filter((w) => parse(vals[`w:${w.metric_id}`] ?? "") != null).length + (answer ? 1 : 0);
  const missing = [...FIGS.filter((f) => parse(vals[f.key] ?? "") == null).map((f) => f.label), ...data.watch.filter((w) => parse(vals[`w:${w.metric_id}`] ?? "") == null).map((w) => w.label)];
  const set = (k: string, v: string) => setVals((x) => ({ ...x, [k]: v }));
  const submit = () =>
    save.mutate({
      period: due.period,
      figures: Object.fromEntries(FIGS.map((f) => [f.key, parse(vals[f.key] ?? "")])),
      watch: Object.fromEntries(data.watch.map((w) => [w.metric_id, parse(vals[`w:${w.metric_id}`] ?? "")])),
      judgement: answer ? { id: data.judgement.id, question: data.judgement.question, answer } : undefined,
    });

  return (
    <Card className="border-primary/30">
      <CardContent className="space-y-4 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <CalendarCheck className="size-4 text-primary" aria-hidden />
              {due.label} close: {FIGS.length + data.watch.length} numbers to confirm · 2 minutes
            </h2>
            <p className="max-w-2xl text-[13px] text-muted-foreground">{data.buys}</p>
            {data.catch_up && data.catch_up.months.length > 1 ? (
              <p role="status" className={`max-w-2xl text-[13px] ${data.catch_up.board_blocked ? "font-medium text-danger" : "text-muted-foreground"}`}>
                {`You're ${data.catch_up.months.length} months behind: ${data.catch_up.months.join(", ")}. `}
                {data.catch_up.board_blocked
                  ? `The board won't advise until ${data.catch_up.unblocks_at} is in. Close each month in turn; if a month looked like the one before, use "Nothing changed" to copy it.`
                  : "Close each month in turn; the next one appears after you save."}
              </p>
            ) : null}
          </div>
          <div className="w-48 space-y-1">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Confirmed</span>
              <span className="num">
                {done} of {total}
              </span>
            </div>
            <Progress value={(done / total) * 100} tone="success" label="Close progress" />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {FIGS.map((f) => {
            const last = prev?.[f.key] ?? null;
            return (
              <label key={f.key} className="space-y-1 text-[13px]">
                <span className="font-medium">{f.label}</span>
                <input inputMode="numeric" value={vals[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} placeholder={last != null ? `last month ${fmtMoney(last)}` : "EGP"} className="h-9 w-full rounded-lg border bg-card px-3 text-sm" />
                {last != null && !vals[f.key] ? (
                  <button type="button" onClick={() => set(f.key, String(last))} className="text-xs text-primary hover:underline">
                    Same as last month
                  </button>
                ) : null}
              </label>
            );
          })}
        </div>

        {data.watch.length ? (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {data.watch.map((w) => (
              <label key={w.metric_id} className="space-y-1 text-[13px]">
                <span className="font-medium">{w.label}</span>
                <input inputMode="numeric" value={vals[`w:${w.metric_id}`] ?? ""} onChange={(e) => set(`w:${w.metric_id}`, e.target.value)} placeholder={w.last != null ? `last ${Math.round(w.last).toLocaleString("en-US")}` : ""} className="h-9 w-full rounded-lg border bg-card px-3 text-sm" />
                {w.last != null && !vals[`w:${w.metric_id}`] ? (
                  <button type="button" onClick={() => set(`w:${w.metric_id}`, String(w.last))} className="text-xs text-primary hover:underline">
                    Same as last month
                  </button>
                ) : null}
              </label>
            ))}
          </div>
        ) : null}
        {data.derived.length ? <p className="text-xs text-muted-foreground">Computed for you, nothing to enter: {data.derived.join(", ").toLowerCase()}.</p> : null}

        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium">{data.judgement.question}</legend>
          <div className="flex flex-wrap gap-2">
            {data.judgement.options.map((o) => (
              <button key={o} type="button" aria-pressed={answer === o} onClick={() => setAnswer(o)} className={cn("rounded-full border px-3 py-1.5 text-[13px] transition-colors", answer === o ? "border-primary bg-primary-soft/60 font-medium" : "hover:bg-muted/50")}>
                {answer === o ? <Check className="me-1 inline size-3.5 text-primary" aria-hidden /> : null}
                {o}
              </button>
            ))}
          </div>
        </fieldset>

        {save.error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-[13px]">
            {(save.error as Error).message}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {save.data && !save.data.complete && missing.length ? `Saved. Still missing: ${missing.join(", ").toLowerCase()}.` : missing.length && done ? "Save what you have; the rest can wait." : ""}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => save.mutate({ period: due.period, skipped: true })} disabled={save.isPending}>
              Nothing changed: copy last month
            </Button>
            <Button onClick={submit} disabled={save.isPending || done === 0}>
              {save.isPending ? <LoaderCircle className="animate-spin" /> : <Check />} {missing.length ? "Save" : "Save the close"}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
