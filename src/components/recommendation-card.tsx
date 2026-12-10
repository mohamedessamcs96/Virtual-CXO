"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Calculator, HeartPulse, Info, Hourglass, LoaderCircle, MessagesSquare, Route, ShieldQuestion, X } from "lucide-react";
import { useCreateSession, useDismissRecommendation, usePlanAction } from "@/lib/api";
import type { Recommendation } from "@/lib/types";
import { cn, fmtMoney } from "@/lib/utils";
import { EstimateText } from "./num";
import { TierBadge } from "./tier-badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";
import { Field, Input } from "./ui/input";

const REASONS = ["Already doing it", "Not now", "Doesn't fit our strategy", "We tried it before", "Other"];

/**
 * layout: "card" (the Recommendations page), "hero" (the dashboard's one answer: sentence, number, button)
 * or "row" (the dashboard's runners-up). Only the hero fills its main button, so a screen has one obvious start.
 */
export function RecommendationCard({ r, compact = false, layout = "card" }: { r: Recommendation; compact?: boolean; layout?: "card" | "hero" | "row" }) {
  const router = useRouter();
  const create = useCreateSession();
  const plan = usePlanAction();
  const dismiss = useDismissRecommendation();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState<string | null>(null);
  const [other, setOther] = React.useState("");
  const [added, setAdded] = React.useState(false);
  const err = [plan.error, dismiss.error].find(Boolean) as Error | undefined;
  const Icon = r.kind === "decision" ? Calculator : r.kind === "rule" ? Bell : ShieldQuestion;

  const convene = () =>
    create.mutate({ question: r.question ?? r.title, horizon_months: 12, depth: "standard", participants: ["cfo", "cmo", "cso", "chro"] }, { onSuccess: (s) => router.push(`/app/decision-room/${s.id}`) });


  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="Dismiss this recommendation?" description="It won't come back for 90 days, and the reason is added to what the board knows you've ruled out.">
          <form
            className="space-y-4 p-5"
            onSubmit={(e) => {
              e.preventDefault();
              const why = reason === "Other" ? other.trim() || "Other" : (reason ?? "");
              dismiss.mutate({ key: r.key, title: r.title, reason: why }, { onSuccess: () => setOpen(false) });
            }}
          >
            <fieldset className="flex flex-wrap gap-2">
              <legend className="mb-2 text-[13px] font-medium">Why?</legend>
              {REASONS.map((x) => (
                <button key={x} type="button" aria-pressed={reason === x} onClick={() => setReason(x)} className={cn("rounded-full border px-3 py-1.5 text-[13px]", reason === x ? "border-primary bg-primary-soft/60 font-medium" : "hover:bg-muted/50")}>
                  {x}
                </button>
              ))}
            </fieldset>
            {reason === "Other" ? (
              <Field label="In a few words" htmlFor={`why-${r.key}`}>
                <Input id={`why-${r.key}`} value={other} onChange={(e) => setOther(e.target.value)} maxLength={160} />
              </Field>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!reason || dismiss.isPending}>
                Dismiss
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
  );
  const headline = r.outcome?.net_gain ?? r.value_at_stake ?? null;
  const mainIsPlan = r.can_add_to_plan && !added;
  const fill = (main: boolean) => (layout === "hero" ? (main ? "primary" : "secondary") : layout === "row" ? "secondary" : main ? "primary" : "secondary") as "primary" | "secondary";
  const errBox = err ? (
    <p role="alert" className="mt-2 rounded-md bg-danger-soft px-2 py-1 text-xs">
      {err.message}
    </p>
  ) : null;
  const actions = (row = false) => (
    <div className={cn("flex flex-wrap items-center gap-2", !row && "mt-auto pt-3")}>
      {r.kind === "abstention" && r.fix ? (
        <Button size="sm" variant={fill(true)} asChild>
          <Link href={r.fix.href}>
            <HeartPulse /> {r.fix.title}
          </Link>
        </Button>
      ) : null}
      {mainIsPlan ? (
        <Button size="sm" variant={fill(true)} onClick={() => plan.mutate({ path: "add", body: { key: r.key.replace(/^cand:/, "") } }, { onSuccess: () => setAdded(true) })} disabled={plan.isPending}>
          {plan.isPending ? <LoaderCircle className="animate-spin" /> : <Route />} Add to plan
        </Button>
      ) : added ? (
        <Button size="sm" variant="ghost" asChild>
          <Link href="/app/plan">Added. Open the plan</Link>
        </Button>
      ) : null}
      {r.kind !== "abstention" && !(row && mainIsPlan) ? (
        <Button size="sm" variant={fill(!mainIsPlan && !added)} onClick={convene} disabled={create.isPending}>
          {create.isPending ? <LoaderCircle className="animate-spin" /> : <MessagesSquare />} Convene the board
        </Button>
      ) : null}
      {r.kind !== "abstention" && !row ? (
        <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1 px-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
          <X className="size-3" /> Dismiss
        </button>
      ) : null}
    </div>
  );
  const details = (
    <details className="mt-2 text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none hover:text-foreground">Details</summary>
      <div className="mt-2 space-y-2">
        {r.if_ignored ? (
          <p className="flex items-start gap-1.5">
            <Hourglass className="mt-px size-3.5 shrink-0 text-warning" aria-hidden /> {r.if_ignored}
          </p>
        ) : null}
        {r.outcome ? (
          <p className="num">
            Likely between {fmtMoney(r.outcome.net_gain.p10, { sign: true })} and {fmtMoney(r.outcome.net_gain.p90, { sign: true })} · Cost {r.outcome.cost > 0 ? fmtMoney(r.outcome.cost) : "no new spend"}
            {r.outcome.cost > 0 && r.outcome.payback_months != null ? ` · pays back in ${r.outcome.payback_months} mo` : ""}
          </p>
        ) : r.value_at_stake ? (
          <p className="num">
            Likely between {fmtMoney(r.value_at_stake.p10)} and {fmtMoney(r.value_at_stake.p90)}
          </p>
        ) : null}
        <p className="flex items-center gap-1.5">
          <Icon className="size-3.5" aria-hidden /> {r.source}
        </p>
        <p>Why it ranks here: {r.rank_reason}</p>
      </div>
    </details>
  );

  if (layout === "hero")
    return (
      <article className="rounded-2xl border border-primary/30 bg-card p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-brass">{r.kind === "decision" ? "Your biggest opportunity this month" : "Needs your attention this month"}</p>
          <TierBadge tier={r.tier} />
        </div>
        <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0 max-w-2xl">
            <h3 className="font-display text-2xl leading-tight">{r.title}</h3>
            <p className="mt-1.5 text-sm text-muted-foreground">{r.why}</p>
          </div>
          {headline ? (
            <div className="shrink-0 md:text-end">
              <p className="num text-3xl font-semibold tracking-tight text-primary">{fmtMoney(headline.p50, { sign: !!r.outcome })}</p>
              <p className="text-xs text-muted-foreground">{r.outcome ? "extra profit over the next 12 months" : "at stake over the next 12 months"}</p>
              {headline.p10 !== headline.p90 ? (
                <p className="num text-[11px] text-muted-foreground">
                  {`likely between ${fmtMoney(headline.p10, { sign: !!r.outcome })} and ${fmtMoney(headline.p90, { sign: !!r.outcome })}`}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
        <StakeMeaning r={r} className="mt-3" />
        {errBox}
        <div className="mt-4">
          {actions()}
        </div>
        {details}
        {dialog}
      </article>
    );

  if (layout === "row")
    return (
      <article className="flex flex-col gap-3 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold leading-snug">{r.title}</h3>
            <TierBadge tier={r.tier} />
          </div>
          {headline ? (
            <p className="num mt-0.5 text-xs text-muted-foreground">
              <span className="font-semibold text-foreground">{fmtMoney(headline.p50, { sign: !!r.outcome })}</span> {r.outcome ? "extra profit over 12 months" : "at stake over 12 months"}
            </p>
          ) : null}
          <StakeMeaning r={r} className="mt-1" />
          {errBox}
        </div>
        <div className="shrink-0">
          {actions(true)}
        </div>
        {dialog}
      </article>
    );

  return (
    <article className={cn("flex flex-col rounded-xl border bg-card p-4", r.kind === "abstention" && "border-dashed")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
          <Icon className="size-3.5" aria-hidden /> {r.source}
        </p>
        <TierBadge tier={r.tier} />
      </div>
      <h3 className="mt-1.5 text-sm font-semibold leading-snug">{r.title}</h3>
      {!compact ? <p className="mt-1 text-[13px] text-muted-foreground">{r.why}</p> : null}
      {!compact && r.if_ignored ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
          <Hourglass className="mt-px size-3.5 shrink-0 text-warning" aria-hidden /> {r.if_ignored}
        </p>
      ) : null}

      {r.outcome ? (
        <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
          <div>
            <dt className="text-muted-foreground">Net gain, 12 months</dt>
            <dd>
              <EstimateText e={r.outcome.net_gain} sign className="text-sm font-semibold" rangeClassName="whitespace-nowrap text-[11px]" />
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Cost</dt>
            <dd className="num text-sm font-semibold">{r.outcome.cost > 0 ? fmtMoney(r.outcome.cost) : "No new spend"}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Pays back</dt>
            <dd className="num text-sm font-semibold">{r.outcome.cost <= 0 ? "—" : r.outcome.payback_months == null ? "Beyond 12 mo" : r.outcome.payback_months === 0 ? "At once" : `${r.outcome.payback_months} mo`}</dd>
          </div>
        </dl>
      ) : r.value_at_stake ? (
        <div className="mt-3 text-xs">
          <span className="text-muted-foreground">Value at stake, 12 months: </span>
          <EstimateText e={r.value_at_stake} inline className="text-sm font-semibold" />
        </div>
      ) : null}
      {!compact ? <StakeMeaning r={r} className="mt-2" /> : null}
      {!compact ? <p className="mt-2 text-[11px] text-muted-foreground">Why it ranks here: {r.rank_reason}{r.outcome ? ` · moves ${r.outcome.objective.toLowerCase()}` : ""}</p> : null}

      {errBox}
      {actions()}
      {dialog}
    </article>
  );
}

/** One plain sentence under a headline figure: what the number is, so nobody has to guess. */
function StakeMeaning({ r, className }: { r: Recommendation; className?: string }) {
  if (!r.stake_meaning || !(r.outcome || r.value_at_stake)) return null;
  return (
    <p className={cn("flex items-start gap-1.5 text-[11px] leading-relaxed text-muted-foreground", className)}>
      <Info className="mt-px size-3 shrink-0" aria-hidden />
      <span>
        <span className="font-medium text-foreground/80">What this number means: </span>
        {r.stake_meaning}
      </span>
    </p>
  );
}
