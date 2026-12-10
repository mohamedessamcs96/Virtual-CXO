"use client";

import * as React from "react";
import { AnimatePresence, LayoutGroup, motion } from "motion/react";
import { Check, CircleDashed, Cpu, FileText, LoaderCircle, Sigma, Swords, TriangleExclamationPoint } from "lucide-react";
import { AGENTS } from "@/lib/agents";
import type { AgentId, SessionEvent } from "@/lib/types";
import { PHASES, type LiveOption, type SessionState } from "@/lib/use-board-session";
import { cn, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { TypeText } from "./type-text";
import { EstimateText, IntervalBar } from "./num";
import { Badge } from "./ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Skeleton } from "./ui/misc";

export function PhaseStepper({ state }: { state: SessionState }) {
  const idx = state.phase ? PHASES.findIndex((p) => p.id === state.phase) : -1;
  const done = state.status === "complete";
  return (
    <ol className="grid grid-cols-4 gap-1.5 sm:grid-cols-8" aria-label="Board session phases">
      {PHASES.map((p, i) => {
        const status = done || i < idx ? "done" : i === idx ? (state.status === "abstained" ? "stopped" : "active") : "todo";
        return (
          <li key={p.id} aria-current={status === "active" ? "step" : undefined} className="min-w-0">
            <div className={cn("h-1 rounded-full transition-colors duration-500", status === "done" ? "bg-primary" : status === "active" ? "bg-primary/50 animate-pulse-soft" : status === "stopped" ? "bg-danger" : "bg-muted")} />
            <div className={cn("mt-1.5 truncate text-[11px] font-medium", status === "todo" ? "text-muted-foreground/70" : "text-foreground")}>
              {i + 1}. {p.label}
            </div>
            <div className="hidden truncate text-[10px] text-muted-foreground sm:block">{p.actor}</div>
          </li>
        );
      })}
    </ol>
  );
}

export function AgentColumn({ state }: { state: SessionState }) {
  const ids = state.participants.length ? state.participants : (["chair", "cfo", "cmo", "cso", "chro", "quant", "challenger"] as AgentId[]);
  return (
    <Card className="self-start">
      <CardHeader className="pb-2">
        <CardTitle>The board</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5 px-3">
        {ids.map((id) => {
          const a = state.agents[id] ?? { state: "idle" as const };
          const meta = AGENTS[id];
          return (
            <div
              key={id}
              className={cn(
                "flex items-center gap-3 rounded-lg px-2 py-2 transition-colors duration-300",
                a.state === "thinking" && "bg-primary-soft/60",
                a.state === "objected" && "bg-warning-soft/60",
              )}
            >
              <AgentAvatar id={id} pulse={a.state === "thinking"} className={cn("transition-opacity", a.state === "idle" && "opacity-50")} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-medium">{meta.short}</span>
                  {meta.structural ? <span className="text-[10px] text-muted-foreground">· {id === "quant" ? "numbers" : id === "challenger" ? "adversary" : "chair"}</span> : null}
                </div>
                <div className="truncate text-[11px] text-muted-foreground" aria-live="polite">
                  {a.state === "thinking" ? a.status : a.state === "spoke" ? "Contributed" : a.state === "objected" ? "Raised an objection" : "Waiting"}
                </div>
              </div>
              {a.state === "thinking" ? <LoaderCircle className="size-3.5 animate-spin text-primary" aria-label="working" /> : a.state === "spoke" ? <Check className="size-3.5 text-success" aria-label="done" /> : a.state === "objected" ? <TriangleExclamationPoint className="size-3.5 text-warning" aria-label="objected" /> : <CircleDashed className="size-3.5 text-muted-foreground/50" aria-hidden />}
            </div>
          );
        })}
        <p className="px-2 pt-2 text-[11px] leading-relaxed text-muted-foreground">
          Proposals are drafted in parallel and in isolation, so no agent anchors on another. Only the Quant can produce a number.
        </p>
      </CardContent>
    </Card>
  );
}

export function Transcript({ state }: { state: SessionState }) {
  const endRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [state.transcript.length]);

  const byPhase = PHASES.map((p) => ({ phase: p, items: state.transcript.filter((e) => e.phase === p.id) })).filter((g) => g.items.length);
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-2">
        <div>
          <CardTitle>Positions and objections</CardTitle>
          <CardDescription>Streamed as the board works. Objections must take a machine-readable form to change the outcome.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {byPhase.length === 0 ? (
          <div className="space-y-3">
            <Skeleton className="h-16" />
            <Skeleton className="h-16 w-4/5" />
          </div>
        ) : null}
        {byPhase.map(({ phase, items }) => (
          <section key={phase.id} aria-label={phase.label}>
            <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              {phase.label}
              <span className="h-px flex-1 bg-border" />
            </div>
            <ul className="space-y-2.5">
              {items.map((e) => (
                <TranscriptItem key={e.seq} e={e} animate={state.status === "live"} />
              ))}
            </ul>
          </section>
        ))}
        <div ref={endRef} />
      </CardContent>
    </Card>
  );
}

function TranscriptItem({ e, animate }: { e: SessionEvent; animate: boolean }) {
  const p = e.payload as Record<string, unknown>;
  const agent = p.agent as AgentId | "system" | undefined;
  const text = p.text as string | undefined;

  if (e.type === "program.compiled" || e.type === "simulation.result" || e.type === "solver.started" || e.type === "solver.result") {
    const label =
      e.type === "program.compiled"
        ? `Program ${p.program_id} compiled: ${p.variables} variables, ${p.constraints} constraints, ${p.horizon}`
        : e.type === "solver.started"
          ? `${p.solver} started`
          : e.type === "solver.result"
            ? `Solved to optimality gap ${p.gap_pct}%: ${(p.options as unknown[]).length} options quantified`
            : String(text);
    return (
      <li className="flex items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 font-mono text-[11px] text-muted-foreground animate-fade-in">
        {e.type === "program.compiled" ? <Cpu className="size-3.5 shrink-0" /> : <Sigma className="size-3.5 shrink-0" />}
        {label}
      </li>
    );
  }

  if (agent === "system") {
    return (
      <li className="rounded-xl border border-dashed p-3 animate-fade-in">
        <div className="mb-1.5 flex items-center gap-2 text-xs font-medium text-muted-foreground">
          <FileText className="size-3.5" /> State briefing (generated by code)
        </div>
        <p className="text-[13px]">{text}</p>
        {Array.isArray(p.digest) ? (
          <ul className="mt-2 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
            {(p.digest as string[]).map((d) => (
              <li key={d} className="flex gap-1.5">
                <span aria-hidden>·</span>
                {d}
              </li>
            ))}
          </ul>
        ) : null}
      </li>
    );
  }

  if (!agent) return null;
  const meta = AGENTS[agent];
  const isObjection = e.type === "agent.objection";
  const isFinding = e.type === "challenger.finding";
  const isArb = e.type === "arbitration.result";
  const isAbstain = e.type === "session.abstained";

  return (
    <motion.li
      initial={animate ? { opacity: 0, y: 12, scale: 0.98 } : false}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ type: "spring", stiffness: 260, damping: 24 }}
      className={cn(
        "flex gap-3 rounded-xl border p-3",
        isObjection && "border-warning/40 bg-warning-soft/30",
        isFinding && "border-warning/30",
        isArb && "border-success/40 bg-success-soft/30",
        isAbstain && "border-danger/40 bg-danger-soft/30",
      )}
    >
      <AgentAvatar id={agent} size="sm" className="mt-0.5" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-semibold">{meta.short}</span>
          {isObjection ? <Badge tone="warning">Objection · {String(p.form)} → {String(p.to)}</Badge> : null}
          {isFinding ? <Badge tone={p.material ? "warning" : "neutral"}>{String(p.kind)}</Badge> : null}
          {isArb ? <Badge tone="success">Arbitration</Badge> : null}
          {p.stance && !isObjection ? <Badge>{String(p.stance)}</Badge> : null}
          {p.option ? <span className="text-xs text-muted-foreground">proposes “{String(p.option)}”</span> : null}
        </div>
        <p className="text-[13px] leading-relaxed">{text ? <TypeText key={text} text={text} speed={90} instant={!animate} /> : null}</p>
        {Array.isArray(p.claims) && p.claims.length ? (
          <ul className="flex flex-wrap gap-1.5">
            {(p.claims as { text: string; ref: string }[]).map((c) => (
              <li key={c.ref} className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground" title={`Evidence: ${c.ref}`}>
                <Check className="size-3 text-success" aria-label="evidence resolved" /> {c.text}
              </li>
            ))}
          </ul>
        ) : null}
        {p.constraint ? (
          <p className="font-mono text-[11px] text-muted-foreground">
            + {(p.constraint as { kind: string }).kind} constraint: {(p.constraint as { expr: string }).expr}
          </p>
        ) : null}
        {p.resolution ? (
          <p className="rounded-md bg-card px-2 py-1.5 text-xs text-muted-foreground ring-1 ring-border">
            <span className="font-medium text-foreground">Resolved: </span>
            {String(p.resolution)}
          </p>
        ) : null}
      </div>
    </motion.li>
  );
}

export function LiveOptions({ state }: { state: SessionState }) {
  const opts = state.options;
  const all = opts.flatMap((o) => [o.profit_impact.p10, o.profit_impact.p90]);
  const min = Math.min(0, ...all);
  const max = Math.max(1, ...all) * 1.05;
  return (
    <Card className="self-start">
      <CardHeader className="pb-2">
        <div>
          <CardTitle>Quantified options</CardTitle>
          <CardDescription>Filled in by the Quant. 12-month profit uplift, with its likely range.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {opts.length === 0 ? (
          <div className="space-y-3" aria-live="polite">
            {[0, 1, 2].map((i) => (
              <div key={i} className="space-y-2 rounded-xl border border-dashed p-3">
                <Skeleton className="h-3.5 w-3/4" />
                <Skeleton className="h-2.5" />
              </div>
            ))}
            <p className="text-center text-xs text-muted-foreground">Waiting for the analyst to quantify…</p>
          </div>
        ) : (
          <LayoutGroup>
            <AnimatePresence initial={false}>
              {opts.map((o) => (
                <LiveOptionRow key={o.option_id} o={o} min={min} max={max} leading={state.recommendedOptionId === o.option_id} />
              ))}
            </AnimatePresence>
          </LayoutGroup>
        )}
      </CardContent>
    </Card>
  );
}

function LiveOptionRow({ o, min, max, leading }: { o: LiveOption; min: number; max: number; leading: boolean }) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0, scale: leading ? [1, 1.02, 1] : 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ layout: { type: "spring", stiffness: 300, damping: 30 }, default: { duration: 0.35 } }}
      className={cn("space-y-2 rounded-xl border p-3 transition-colors duration-500", leading && "border-success/40 bg-success-soft/30")}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-medium leading-snug">{o.title}</p>
        {o.feasible === false ? <Badge tone="danger">infeasible</Badge> : o.provisional ? <Badge>provisional</Badge> : leading ? <Badge tone="success">leading</Badge> : null}
      </div>
      <IntervalBar e={o.profit_impact} min={min} max={max} tone={leading ? "success" : "primary"} />
      <div className="flex items-baseline justify-between text-xs">
        <EstimateText e={o.profit_impact} sign inline className="font-semibold" />
        <span className="num text-muted-foreground">cash cover {fmtValue(o.runway_delta.p50, "months", { sign: true })}</span>
      </div>
    </motion.div>
  );
}

export function StatusLine({ state }: { state: SessionState }) {
  const live = state.status === "live" || state.status === "connecting";
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
      <p className="flex items-center gap-2.5 text-sm" role="status" aria-live="polite">
        {live ? <LoaderCircle className="size-4 shrink-0 animate-spin text-primary" /> : state.status === "complete" ? <Check className="size-4 shrink-0 text-success" /> : <Swords className="size-4 shrink-0 text-danger" />}
        {state.statusLine}
      </p>
      {live ? <span className="text-xs text-muted-foreground">Live boards can take a few minutes. You can leave this page; the session keeps running.</span> : null}
    </div>
  );
}
