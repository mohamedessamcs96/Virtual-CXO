"use client";

import { Database, FlaskConical, Sigma, Calculator, ChartLine, UserPen } from "lucide-react";
import type { Estimate, Provenance } from "@/lib/types";
import { cn, fmtValue } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

const KIND: Record<Provenance["kind"], { label: string; icon: typeof Database }> = {
  metric: { label: "Firm State Model metric", icon: Database },
  solver: { label: "Solver output", icon: Sigma },
  simulation: { label: "Monte Carlo percentile", icon: FlaskConical },
  assumption: { label: "Stated assumption", icon: UserPen },
  derived: { label: "Derived value", icon: Calculator },
  forecast: { label: "Forecast", icon: ChartLine },
};

export function ProvenanceCard({ prov }: { prov: Provenance }) {
  const k = KIND[prov.kind];
  const Icon = k.icon;
  return (
    <div className="space-y-2.5 text-[13px]">
      <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="size-3.5" aria-hidden /> {k.label}
      </div>
      <p className="font-medium leading-snug">{prov.label}</p>
      {prov.detail ? <p className="text-muted-foreground">{prov.detail}</p> : null}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-muted px-3 py-2 font-mono text-[11px]">
        <dt className="text-muted-foreground">ref</dt>
        <dd className="truncate">{prov.ref}</dd>
        {prov.snapshot ? (
          <>
            <dt className="text-muted-foreground">snapshot</dt>
            <dd className="truncate">{prov.snapshot}</dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}

/**
 * A numeral that is one click from its source (§12.8, §11.2).
 * Dotted underline signals "traceable"; works by mouse, touch and keyboard.
 */
export function Num({ children, prov, className }: { children: React.ReactNode; prov: Provenance; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "num cursor-help whitespace-nowrap rounded-sm underline decoration-dotted decoration-muted-foreground/50 underline-offset-[3px] hover:decoration-primary hover:text-primary transition-colors",
            className,
          )}
          aria-label={`${typeof children === "string" ? children : "Value"}. Show source`}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent side="top">
        <ProvenanceCard prov={prov} />
      </PopoverContent>
    </Popover>
  );
}

/** Central estimate + its P10–P90 range. A point estimate without a range is a bug. */
export function EstimateText({ e, sign, className, rangeClassName, inline }: { e: Estimate; sign?: boolean; className?: string; rangeClassName?: string; inline?: boolean }) {
  const same = e.p10 === e.p50 && e.p90 === e.p50;
  return (
    <span className={cn(inline ? "inline-flex items-baseline gap-1.5" : "flex flex-col items-start", className)}>
      <Num prov={e.prov}>{fmtValue(e.p50, e.unit, { sign })}</Num>
      {!same ? (
        <span className={cn("num text-xs font-normal text-muted-foreground", rangeClassName)}>
          {fmtValue(e.p10, e.unit, { sign })} to {fmtValue(e.p90, e.unit, { sign })}
          <span className="sr-only"> (10th to 90th percentile)</span>
        </span>
      ) : null}
    </span>
  );
}

/** Horizontal interval bar: P10–P90 band with P50 tick, on a shared scale. */
export function IntervalBar({ e, min, max, className, tone = "primary" }: { e: Estimate; min: number; max: number; className?: string; tone?: "primary" | "muted" | "success" }) {
  const span = max - min || 1;
  const pos = (v: number) => `${((v - min) / span) * 100}%`;
  const zero = min < 0 && max > 0 ? pos(0) : null;
  const bar = tone === "success" ? "bg-success/25" : tone === "muted" ? "bg-muted-foreground/20" : "bg-primary/25";
  const tick = tone === "success" ? "bg-success" : tone === "muted" ? "bg-muted-foreground" : "bg-primary";
  return (
    <div className={cn("relative h-2.5 w-full rounded-full bg-muted", className)} aria-hidden>
      {zero ? <div className="absolute inset-y-[-3px] w-px bg-muted-foreground/40" style={{ left: zero }} /> : null}
      <div className={cn("absolute inset-y-0 rounded-full", bar)} style={{ left: pos(e.p10), width: `calc(${pos(e.p90)} - ${pos(e.p10)})` }} />
      <div className={cn("absolute inset-y-[-2px] w-1 -translate-x-1/2 rounded-full", tick)} style={{ left: pos(e.p50) }} />
    </div>
  );
}
