"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Calculator, HeartPulse, Hourglass, LoaderCircle, MessagesSquare, Route, ShieldQuestion, X } from "lucide-react";
import { useCreateSession, useDismissRecommendation, usePlanAction } from "@/lib/api";
import type { Recommendation } from "@/lib/types";
import { cn, fmtMoney } from "@/lib/utils";
import { EstimateText } from "./num";
import { TierBadge } from "./tier-badge";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";
import { Field, Input } from "./ui/input";

const REASONS = ["Already doing it", "Not now", "Doesn't fit our strategy", "We tried it before", "Other"];

export function RecommendationCard({ r, compact = false }: { r: Recommendation; compact?: boolean }) {
  const router = useRouter();
  const create = useCreateSession();
  const plan = usePlanAction();
  const dismiss = useDismissRecommendation();
  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState<string | null>(null);
  const [other, setOther] = React.useState("");
  const [added, setAdded] = React.useState(false);
  const err = [create.error, plan.error, dismiss.error].find(Boolean) as Error | undefined;
  const Icon = r.kind === "decision" ? Calculator : r.kind === "rule" ? Bell : ShieldQuestion;

  const convene = () =>
    create.mutate({ question: r.question ?? r.title, horizon_months: 12, depth: "standard", participants: ["cfo", "cmo", "cso", "chro"] }, { onSuccess: (s) => router.push(`/app/decision-room/${s.id}`) });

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
      {!compact ? <p className="mt-2 text-[11px] text-muted-foreground">Why it ranks here: {r.rank_reason}{r.outcome ? ` · moves ${r.outcome.objective.toLowerCase()}` : ""}</p> : null}

      {err ? (
        <p role="alert" className="mt-2 rounded-md bg-danger-soft px-2 py-1 text-xs">
          {err.message}
        </p>
      ) : null}
      <div className="mt-auto flex flex-wrap gap-2 pt-3">
        {r.kind === "abstention" && r.fix ? (
          <Button size="sm" asChild>
            <Link href={r.fix.href}>
              <HeartPulse /> {r.fix.title}
            </Link>
          </Button>
        ) : (
          <Button size="sm" variant={r.kind === "decision" ? "secondary" : "primary"} onClick={convene} disabled={create.isPending}>
            {create.isPending ? <LoaderCircle className="animate-spin" /> : <MessagesSquare />} Convene the board
          </Button>
        )}
        {r.can_add_to_plan && !added ? (
          <Button size="sm" onClick={() => plan.mutate({ path: "add", body: { key: r.key.replace(/^cand:/, "") } }, { onSuccess: () => setAdded(true) })} disabled={plan.isPending}>
            {plan.isPending ? <LoaderCircle className="animate-spin" /> : <Route />} Add to plan
          </Button>
        ) : added ? (
          <Button size="sm" variant="ghost" asChild>
            <Link href="/app/plan">Added. Open the plan</Link>
          </Button>
        ) : null}
        {r.kind !== "abstention" ? (
          <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
            <X /> Dismiss
          </Button>
        ) : null}
      </div>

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
    </article>
  );
}
