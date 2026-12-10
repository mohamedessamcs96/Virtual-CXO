"use client";

import * as React from "react";
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue, useMotionValueEvent } from "motion/react";
import { Check, LoaderCircle, TriangleExclamationPoint } from "lucide-react";
import { AGENTS } from "@/lib/agents";
import type { AgentId } from "@/lib/types";
import type { AgentState, SessionState } from "@/lib/use-board-session";
import { cn, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { TypeText } from "./type-text";

const SPRING = { type: "spring", stiffness: 260, damping: 22 } as const;
const SOFT = { type: "spring", stiffness: 140, damping: 20 } as const;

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
    <span className="flex items-center justify-center gap-1.5">
      <span className="flex gap-0.5" aria-hidden>
        {[0, 1, 2].map((d) => (
          <motion.span key={d} className="size-1 rounded-full bg-brass" animate={{ y: [0, -2.5, 0], opacity: [0.4, 1, 0.4] }} transition={{ duration: 0.9, repeat: Infinity, delay: d * 0.15, ease: "easeInOut" }} />
        ))}
      </span>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span key={text} className="truncate" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.22 }}>
          {text}
        </motion.span>
      </AnimatePresence>
    </span>
  );
}

/** A number that counts to its new value instead of jumping. */
function CountUp({ value, format }: { value: number; format: (v: number) => string }) {
  const mv = useMotionValue(0);
  const [shown, setShown] = React.useState(format(0));
  useMotionValueEvent(mv, "change", (v) => setShown(format(v)));
  React.useEffect(() => {
    const c = animate(mv, value, { duration: 1.1, ease: [0.16, 1, 0.3, 1] });
    return () => c.stop();
  }, [mv, value]);
  return <>{shown}</>;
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

const KIND_LABEL: Record<string, string> = { objection: "Objection", finding: "Finding", verdict: "Verdict" };

function SeatView({ seat, a, live, order }: { seat: Seat; a: AgentState; live: boolean; order: number }) {
  const meta = AGENTS[seat.id];
  const above = seat.y > 60;
  const align = seat.x < 35 ? "left-0" : seat.x > 65 ? "right-0" : "left-1/2 -translate-x-1/2";
  const thinking = a.state === "thinking";
  const idle = a.state === "idle";
  return (
    <div className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${seat.x}%`, top: `${seat.y}%`, zIndex: a.said && !thinking ? 20 : 10 }}>
      {/* Each member takes their seat, sliding in from the table's centre. */}
      <motion.div
        className="relative flex flex-col items-center"
        initial={{ opacity: 0, scale: 0.6, x: (50 - seat.x) * 1.6, y: (50 - seat.y) * 1.6, filter: "blur(6px)" }}
        animate={{ opacity: 1, scale: 1, x: 0, y: 0, filter: "blur(0px)" }}
        transition={{ ...SOFT, delay: 0.08 + order * 0.07 }}
      >
        <div className="relative">
          {/* Thinking: a soft glow that breathes and a rotating gradient ring. */}
          <AnimatePresence>
            {thinking ? (
              <motion.span key="glow" className="absolute -inset-3 rounded-2xl bg-brass/25 blur-md" aria-hidden initial={{ opacity: 0 }} animate={{ opacity: [0.35, 0.8, 0.35], scale: [0.95, 1.08, 0.95] }} exit={{ opacity: 0 }} transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut" }} />
            ) : null}
          </AnimatePresence>
          <AnimatePresence>
            {thinking ? (
              <motion.span
                key="ring"
                className="absolute -inset-[3px] rounded-[11px]"
                style={{ background: "conic-gradient(from 0deg, transparent 0deg, var(--brass) 90deg, transparent 180deg, var(--primary) 270deg, transparent 360deg)" }}
                aria-hidden
                initial={{ opacity: 0, rotate: 0 }}
                animate={{ opacity: 1, rotate: 360 }}
                exit={{ opacity: 0 }}
                transition={{ rotate: { duration: 2.2, repeat: Infinity, ease: "linear" }, opacity: { duration: 0.3 } }}
              />
            ) : null}
          </AnimatePresence>
          {/* Contributing: a quick pop each time they say something. */}
          <motion.span
            key={a.pulse ?? "still"}
            className="relative block rounded-lg bg-card"
            initial={a.pulse ? { scale: 1.18 } : false}
            animate={{ scale: 1, opacity: idle ? 0.45 : 1, filter: idle ? "grayscale(1)" : "grayscale(0)" }}
            transition={SPRING}
          >
            <AgentAvatar id={seat.id} size="lg" />
          </motion.span>
          <span className="absolute -bottom-1 -right-1 flex size-4 items-center justify-center overflow-hidden rounded-full bg-card ring-1 ring-border" aria-hidden>
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span key={a.state} initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 0, rotate: 90 }} transition={SPRING} className="flex">
                {thinking ? <LoaderCircle className="size-2.5 animate-spin text-brass" /> : a.state === "spoke" ? <Check className="size-2.5 text-success" /> : a.state === "objected" ? <TriangleExclamationPoint className="size-2.5 text-warning" /> : null}
              </motion.span>
            </AnimatePresence>
          </span>
        </div>
        <span className="mt-1.5 text-[12px] font-semibold">{meta.short}</span>
        <span className="relative h-4 w-40 text-center text-[10.5px] text-muted-foreground" aria-live="polite">
          {thinking ? (
            <FocusTicker items={a.focus} status={a.status} />
          ) : (
            <AnimatePresence mode="wait" initial={false}>
              <motion.span key={idle ? "w" : a.saidKind ?? "c"} className="block" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.2 }}>
                {idle ? "Waiting" : a.saidKind === "objection" ? "Raised an objection" : "Contributed"}
              </motion.span>
            </AnimatePresence>
          )}
        </span>
        {/* What they said: a speech bubble that springs out of the seat. */}
        <AnimatePresence>
          {a.said && !thinking ? (
            <motion.div
              key={a.pulse ?? a.said}
              initial={{ opacity: 0, y: above ? 10 : -10, scale: 0.85 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95, transition: { duration: 0.15 } }}
              transition={SPRING}
              style={{ transformOrigin: above ? "bottom center" : "top center" }}
              className={cn(
                "absolute z-10 w-56 rounded-md border bg-card/95 px-3 py-2 text-[11.5px] leading-snug shadow-lg backdrop-blur",
                above ? "bottom-full mb-2" : "top-full mt-1",
                align,
                a.saidKind === "objection" && "border-warning/50",
                a.saidKind === "verdict" && "border-success/50",
                a.saidKind === "finding" && "border-brass/50",
              )}
            >
              <span className="mb-0.5 block text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{KIND_LABEL[a.saidKind ?? ""] ?? "Position"}</span>
              <span className="line-clamp-3">
                <TypeText key={a.said} text={a.said} instant={!live} />
              </span>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}

/** A glowing packet that travels from an advisor to the solver each time they contribute. */
function Packet({ seat, tone }: { seat: Seat; tone: string }) {
  return (
    <motion.span
      className="pointer-events-none absolute z-[5] size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full"
      style={{ background: tone, boxShadow: `0 0 12px 3px ${tone}` }}
      initial={{ left: `${seat.x}%`, top: `${seat.y}%`, opacity: 0, scale: 0.4 }}
      animate={{ left: "50%", top: "50%", opacity: [0, 1, 1, 0], scale: [0.4, 1.2, 1, 0.3] }}
      transition={{ duration: 1.1, ease: [0.4, 0, 0.2, 1], times: [0, 0.15, 0.8, 1] }}
      aria-hidden
    />
  );
}

function Core({ state }: { state: SessionState }) {
  const q = state.quant;
  const working = q.state === "compiling" || q.state === "solving";
  const solved = q.state === "solved";
  return (
    <div className="absolute left-1/2 top-1/2 z-[6] flex -translate-x-1/2 -translate-y-1/2 flex-col items-center">
      <div className="relative flex size-28 items-center justify-center">
        {/* Solved: ripples spread out once from the solver. */}
        <AnimatePresence>
          {solved
            ? [0, 1, 2].map((i) => (
                <motion.span
                  key={`${q.best?.option_id ?? "s"}-${i}`}
                  className="absolute inset-0 rounded-full border-2 border-success"
                  initial={{ scale: 0.8, opacity: 0.6 }}
                  animate={{ scale: 1.9, opacity: 0 }}
                  transition={{ duration: 1.6, delay: i * 0.25, ease: "easeOut" }}
                  aria-hidden
                />
              ))
            : null}
        </AnimatePresence>
        <motion.div
          className="absolute inset-0 rounded-full"
          animate={{ boxShadow: solved ? "0 0 0 10px color-mix(in oklab, var(--success) 14%, transparent)" : working ? "0 0 28px 2px color-mix(in oklab, var(--brass) 35%, transparent)" : "0 0 0 0 transparent" }}
          transition={{ duration: 0.7 }}
          aria-hidden
        />
        <svg viewBox="0 0 100 100" className="absolute inset-0 size-full" aria-hidden>
          <circle cx="50" cy="50" r="44" fill="var(--card)" stroke="var(--border)" strokeWidth="1" />
          <motion.g style={{ originX: "50px", originY: "50px" }} animate={{ rotate: working ? 360 : 0 }} transition={working ? { duration: 2.4, repeat: Infinity, ease: "linear" } : SOFT}>
            <motion.circle cx="50" cy="50" r="36" fill="none" stroke={solved ? "var(--success)" : "var(--primary)"} strokeWidth="5" strokeDasharray="30.2 7.5" animate={{ opacity: q.state === "idle" ? 0.35 : 1 }} transform="rotate(-90 50 50)" />
          </motion.g>
          {/* Solving: an arc that sweeps around like a gauge filling up. */}
          {working ? (
            <motion.circle cx="50" cy="50" r="28" fill="none" stroke="var(--brass)" strokeWidth="2" strokeLinecap="round" transform="rotate(-90 50 50)" initial={{ pathLength: 0 }} animate={{ pathLength: [0, 1, 0] }} transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }} />
          ) : null}
          <motion.circle cx="50" cy="50" fill="var(--brass)" animate={{ r: working ? [11, 14, 11] : solved ? 13 : 12 }} transition={working ? { duration: 1.2, repeat: Infinity, ease: "easeInOut" } : SPRING} />
        </svg>
      </div>
      <div className="mt-2 max-w-48 text-center">
        <p className="text-[12px] font-semibold">Quant · solver</p>
        <AnimatePresence mode="wait" initial={false}>
          <motion.p key={q.state === "idle" ? "Waiting for options" : q.label} className="text-[10.5px] text-muted-foreground" aria-live="polite" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.2 }}>
            {q.state === "idle" ? "Waiting for options" : q.label}
          </motion.p>
        </AnimatePresence>
        <AnimatePresence>
          {solved && q.best ? (
            <motion.p key={q.best.option_id} className="mt-1 text-[11px]" initial={{ opacity: 0, y: 6, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }} transition={SPRING}>
              Best:{" "}
              <span className="num font-semibold text-success">
                <CountUp value={q.best.profit_impact.p50} format={(v) => fmtValue(v, "EGP", { sign: true })} />
              </span>
              <span className="text-muted-foreground"> / 12 mo</span>
            </motion.p>
          ) : null}
        </AnimatePresence>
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
    <MotionConfig reducedMotion="user">
      <div className="relative mx-auto h-[460px] w-full max-w-4xl" role="img" aria-label="The board at work around the table">
        {/* Table: fades up, and its inner ring flows while the board is in session. */}
        <motion.div className="absolute inset-x-[16%] inset-y-[20%] rounded-[50%] border bg-gradient-to-b from-muted/60 to-muted/20" aria-hidden initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={SOFT} />
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
          <motion.ellipse cx="50" cy="50" rx="31" ry="25" fill="none" stroke="var(--border)" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeDasharray="4 4" animate={live ? { strokeDashoffset: [0, -64] } : { strokeDashoffset: 0 }} transition={live ? { duration: 6, repeat: Infinity, ease: "linear" } : undefined} />
          {/* Beams to the solver; a thinking member's beam flows toward the centre. */}
          {seats.map((s) => {
            const a = state.agents[s.id];
            const active = a?.state === "thinking";
            return (
              <g key={s.id}>
                <motion.line
                  x1={s.x}
                  y1={s.y}
                  x2={50}
                  y2={50}
                  stroke={active ? "var(--brass)" : "var(--border)"}
                  vectorEffect="non-scaling-stroke"
                  strokeDasharray={active ? "3 3" : "0"}
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: active ? 0.9 : 0.6, strokeWidth: active ? 1.2 : 0.6, strokeDashoffset: active ? [0, -12] : 0 }}
                  transition={{ pathLength: { duration: 0.9, delay: 0.2 }, opacity: { duration: 0.4 }, strokeDashoffset: active ? { duration: 0.8, repeat: Infinity, ease: "linear" } : { duration: 0 } }}
                />
              </g>
            );
          })}
        </svg>
        <AnimatePresence>
          {seats.map((s) => {
            const a = state.agents[s.id];
            return a?.pulse ? <Packet key={`${s.id}-${a.pulse}`} seat={s} tone={a.saidKind === "objection" ? "var(--warning)" : "var(--brass)"} /> : null;
          })}
        </AnimatePresence>
        <Core state={state} />
        {seats.map((s, i) => (
          <SeatView key={s.id} seat={s} a={state.agents[s.id] ?? { state: "idle" }} live={live} order={i} />
        ))}
      </div>
    </MotionConfig>
  );
}
