"use client";

import * as React from "react";
import { Check, LoaderCircle, TriangleExclamationPoint } from "lucide-react";
import { AGENTS } from "@/lib/agents";
import type { AgentId } from "@/lib/types";
import type { AgentState, SessionState } from "@/lib/use-board-session";
import { cn, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { TypeText } from "./type-text";

/** Cycles through the briefing metrics an advisor is reviewing. */
function FocusTicker({ items, status }: { items?: string[]; status?: string }) {
  const [i, setI] = React.useState(0);
  React.useEffect(() => {
    if (!items || items.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % items.length), 1300);
    return () => clearInterval(t);
  }, [items]);
  const text = items?.length ? `Reviewing ${items[i % items.length].replace(/^./, (c) => c.toLowerCase())}` : status;
  return (
    <span className="flex items-center gap-1.5">
      <span className="flex gap-0.5" aria-hidden>
        {[0, 1, 2].map((d) => (
          <span key={d} className="size-1 rounded-full bg-brass animate-dot" style={{ animationDelay: `${d * 0.18}s` }} />
        ))}
      </span>
      <span key={text} className="truncate animate-fade-in">
        {text}
      </span>
    </span>
  );
}

type Seat = { id: AgentId; x: number; y: number };

function layout(participants: AgentId[]): Seat[] {
  const domain = participants.filter((p) => !["chair", "quant", "challenger"].includes(p));
  const seats: Seat[] = [{ id: "chair", x: 50, y: 9 }];
  // Domain advisors share the left and right sides of the table, top to bottom.
  const left = domain.filter((_, i) => i % 2 === 0);
  const right = domain.filter((_, i) => i % 2 === 1);
  const place = (list: AgentId[], side: -1 | 1) =>
    list.forEach((id, i) => {
      const t = list.length === 1 ? 0.5 : i / (list.length - 1);
      const angle = (-60 + t * 120) * (Math.PI / 180);
      seats.push({ id, x: 50 + side * 39 * Math.cos(angle), y: 50 + 36 * Math.sin(angle) });
    });
  place(left, -1);
  place(right, 1);
  seats.push({ id: "challenger", x: 50, y: 91 });
  return seats;
}

function SeatView({ seat, a, live }: { seat: Seat; a: AgentState; live: boolean }) {
  const meta = AGENTS[seat.id];
  const above = seat.y > 60;
  const align = seat.x < 35 ? "start-0" : seat.x > 65 ? "end-0" : "start-1/2 -translate-x-1/2";
  return (
    <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${seat.x}%`, top: `${seat.y}%` }}>
      <div className="relative flex flex-col items-center">
        <div className="relative">
          {a.state === "thinking" ? <span className="absolute -inset-1.5 rounded-xl border border-dashed border-brass/70 animate-spin-slow" aria-hidden /> : null}
          <span className={cn("block rounded-lg transition-all duration-500", a.state === "thinking" && "animate-halo", a.state === "idle" && "opacity-45 grayscale")}>
            <AgentAvatar id={seat.id} size="lg" />
          </span>
          <span className="absolute -bottom-1 -right-1 flex size-4 items-center justify-center rounded-full bg-card ring-1 ring-border" aria-hidden>
            {a.state === "thinking" ? <LoaderCircle className="size-2.5 animate-spin text-brass" /> : a.state === "spoke" ? <Check className="size-2.5 text-success" /> : a.state === "objected" ? <TriangleExclamationPoint className="size-2.5 text-warning" /> : null}
          </span>
        </div>
        <span className="mt-1.5 text-[12px] font-semibold">{meta.short}</span>
        <span className="h-4 max-w-40 text-center text-[10.5px] text-muted-foreground" aria-live="polite">
          {a.state === "thinking" ? <FocusTicker items={a.focus} status={a.status} /> : a.state === "idle" ? "Waiting" : a.saidKind === "objection" ? "Raised an objection" : "Contributed"}
        </span>
        {a.said && a.state !== "thinking" ? (
          <div
            key={a.pulse}
            className={cn(
              "absolute z-10 w-56 rounded-md border bg-card px-3 py-2 text-[11.5px] leading-snug shadow-lg animate-bubble",
              above ? "bottom-full mb-2" : "top-full mt-1",
              align,
              a.saidKind === "objection" && "border-warning/50",
              a.saidKind === "verdict" && "border-success/50",
              a.saidKind === "finding" && "border-brass/50",
            )}
          >
            <span className="mb-0.5 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
              {a.saidKind === "objection" ? "Objection" : a.saidKind === "finding" ? "Finding" : a.saidKind === "verdict" ? "Verdict" : "Position"}
            </span>
            <span className="line-clamp-3">
              <TypeText key={a.said} text={a.said} instant={!live} />
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Core({ state }: { state: SessionState }) {
  const q = state.quant;
  const working = q.state === "compiling" || q.state === "solving";
  return (
    <div className="absolute start-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
      <div className={cn("relative flex size-28 items-center justify-center rounded-full transition-shadow duration-700", q.state === "solved" && "shadow-[0_0_0_10px_color-mix(in_oklab,var(--success)_12%,transparent)]")}>
        <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
          <circle cx="50" cy="50" r="44" fill="var(--card)" stroke="var(--border)" strokeWidth="1" />
          <g className={cn("origin-center", working ? "animate-spin-med" : "")} style={{ transformBox: "fill-box" }}>
            <circle cx="50" cy="50" r="36" fill="none" stroke="var(--primary)" strokeWidth="5" strokeDasharray="30.2 7.5" opacity={q.state === "idle" ? 0.35 : 1} transform="rotate(-90 50 50)" />
          </g>
          <circle cx="50" cy="50" r="12" fill="var(--brass)" className={working ? "animate-pulse-soft" : ""} />
        </svg>
      </div>
      <div className="mt-2 max-w-48 text-center">
        <p className="text-[12px] font-semibold">Quant · solver</p>
        <p className="text-[10.5px] text-muted-foreground" aria-live="polite">
          {q.state === "idle" ? "Waiting for options" : working ? q.label : q.label}
        </p>
        {q.state === "solved" && q.best ? (
          <p key={q.best.option_id + q.best.profit_impact.p50} className="mt-1 animate-bubble text-[11px]">
            Best: <span className="num font-semibold text-success">{fmtValue(q.best.profit_impact.p50, "EGP", { sign: true })}</span>
            <span className="text-muted-foreground"> / 12 mo</span>
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The board around a round table: the Mashura mark, brought to life. */
export function BoardTable({ state }: { state: SessionState }) {
  const participants = state.participants.length ? state.participants : (["chair", "cfo", "cmo", "cso", "chro", "quant", "challenger"] as AgentId[]);
  const seats = layout(participants);
  const live = state.status === "live" || state.status === "connecting";
  return (
    <div className="relative mx-auto h-[460px] w-full max-w-4xl" role="img" aria-label="The board at work around the table">
      {/* Table */}
      <div className="absolute inset-x-[16%] inset-y-[20%] rounded-[50%] border bg-gradient-to-b from-muted/60 to-muted/20" aria-hidden />
      <div className="absolute inset-x-[19%] inset-y-[25%] rounded-[50%] border border-dashed border-border/70" aria-hidden />
      {/* Beams: a packet travels to the solver whenever an advisor contributes */}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
        {seats.map((s) => {
          const a = state.agents[s.id];
          const active = a?.state === "thinking";
          return (
            <g key={s.id}>
              <line x1={s.x} y1={s.y} x2={50} y2={50} stroke="var(--border)" strokeWidth={active ? 0.5 : 0.25} vectorEffect="non-scaling-stroke" strokeDasharray={active ? "2 2" : undefined} />
              {a?.pulse ? (
                <line key={a.pulse} x1={s.x} y1={s.y} x2={50} y2={50} pathLength={100} stroke={a.saidKind === "objection" ? "var(--warning)" : "var(--brass)"} strokeWidth={3} strokeLinecap="round" vectorEffect="non-scaling-stroke" className="beam-packet" />
              ) : null}
            </g>
          );
        })}
      </svg>
      <Core state={state} />
      {seats.map((s) => (
        <SeatView key={s.id} seat={s} a={state.agents[s.id] ?? { state: "idle" }} live={live} />
      ))}
    </div>
  );
}
