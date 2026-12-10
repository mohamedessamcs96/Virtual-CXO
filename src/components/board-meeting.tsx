"use client";

/**
 * The board as a live video meeting: the member speaking takes the main stage with live captions, everyone else sits
 * in the participant strip, the Quant "shares its screen" while the solver runs, and an objection raises a hand.
 * Everything shown comes from the session's event stream; nothing here invents content.
 */
import * as React from "react";
import { AnimatePresence, MotionConfig, animate, motion, useMotionValue, useMotionValueEvent } from "motion/react";
import { Check, Hand, MicOff, MonitorUp, Users } from "lucide-react";
import { AGENTS } from "@/lib/agents";
import type { AgentId } from "@/lib/types";
import { PHASES, type AgentState, type LiveOption, type SessionState } from "@/lib/use-board-session";
import { cn, fmtValue } from "@/lib/utils";
import { TypeText } from "./type-text";

const SPRING = { type: "spring", stiffness: 260, damping: 26 } as const;

/** Each seat gets its own colour, like a person's camera background. */
const LOOK: Partial<Record<AgentId, [string, string]>> = {
  chair: ["#2b7a62", "#123d31"],
  cfo: ["#3f6aa6", "#1d3560"],
  cmo: ["#c2613f", "#7a2f1c"],
  cso: ["#7656b3", "#3f2873"],
  coo: ["#5c8a3e", "#2c4c1e"],
  chro: ["#b04f86", "#64214a"],
  ctio: ["#2f8797", "#164f59"],
  cpo: ["#9b7a33", "#5a4317"],
  risk: ["#a34545", "#5c1f1f"],
  quant: ["#c39a4a", "#6f521d"],
  challenger: ["#4a4a4a", "#1c1c1c"],
};
const look = (id: AgentId) => LOOK[id] ?? ["#556", "#223"];

const KIND_LABEL: Record<string, string> = { position: "Position", objection: "Objection", finding: "Finding", verdict: "Verdict" };

/** Speaking time for a statement: about as long as the captions take to type, within sensible bounds. */
const speakMs = (text?: string) => Math.min(14000, Math.max(3500, (text?.length ?? 0) * 18 + 1500));

type View = AgentState & { speaking: boolean; derivedThinking: boolean; thinking: boolean };

/** The agenda items in which each member does its own work. A "thinking" flag outside them is stale. */
function worksIn(id: AgentId, phase?: string | null) {
  if (!phase) return false;
  if (id === "chair") return ["convene", "briefing", "arbitration", "package"].includes(phase);
  if (id === "quant") return phase === "quantification";
  if (id === "challenger") return phase === "challenge";
  return phase === "proposals" || phase === "debate";
}

// ------------------------------------------------------------------------------------------------ small parts

function useNow(ms = 400) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function CountUp({ value, format }: { value: number; format: (v: number) => string }) {
  const mv = useMotionValue(0);
  const [shown, setShown] = React.useState(format(0));
  useMotionValueEvent(mv, "change", (v) => setShown(format(v)));
  React.useEffect(() => {
    const c = animate(mv, value, { duration: 1.2, ease: [0.16, 1, 0.3, 1] });
    return () => c.stop();
  }, [mv, value]);
  return <>{shown}</>;
}

/** The speaker's voice level: bars that move while speaking and lie flat otherwise. */
function VoiceBars({ active, className }: { active: boolean; className?: string }) {
  return (
    <span className={cn("flex h-3.5 items-end gap-[2px]", className)} aria-hidden>
      {[0, 1, 2, 3].map((i) => (
        <motion.span
          key={i}
          className="w-[3px] rounded-full bg-emerald-400"
          animate={active ? { height: ["20%", "100%", "45%", "85%", "30%"] } : { height: "20%" }}
          transition={active ? { duration: 0.9 + i * 0.13, repeat: Infinity, ease: "easeInOut", delay: i * 0.08 } : { duration: 0.2 }}
        />
      ))}
    </span>
  );
}

function Face({ id, size, speaking, thinking, dim }: { id: AgentId; size: number; speaking: boolean; thinking: boolean; dim: boolean }) {
  const [a, b] = look(id);
  const Icon = AGENTS[id].icon;
  return (
    <div className="relative" style={{ width: size, height: size }}>
      {/* Speaking: rings ripple out from the face, like a voice. */}
      <AnimatePresence>
        {speaking
          ? [0, 1].map((i) => (
              <motion.span
                key={i}
                className="absolute inset-0 rounded-full border-2 border-emerald-400/70"
                initial={{ scale: 1, opacity: 0.7 }}
                animate={{ scale: 1.45, opacity: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 1.4, repeat: Infinity, delay: i * 0.7, ease: "easeOut" }}
                aria-hidden
              />
            ))
          : null}
      </AnimatePresence>
      {thinking ? (
        <motion.span
          className="absolute -inset-1 rounded-full"
          style={{ background: "conic-gradient(from 0deg, transparent, #c39a4a, transparent 60%)" }}
          animate={{ rotate: 360 }}
          transition={{ duration: 1.8, repeat: Infinity, ease: "linear" }}
          aria-hidden
        />
      ) : null}
      <motion.div
        className="relative flex size-full items-center justify-center rounded-full text-white shadow-lg ring-2 ring-white/10"
        style={{ background: `radial-gradient(circle at 30% 25%, ${a}, ${b})` }}
        animate={{ scale: speaking ? [1, 1.04, 1] : 1, opacity: dim ? 0.55 : 1 }}
        transition={speaking ? { duration: 0.8, repeat: Infinity, ease: "easeInOut" } : { duration: 0.4 }}
      >
        <Icon style={{ width: size * 0.42, height: size * 0.42 }} strokeWidth={1.6} />
      </motion.div>
    </div>
  );
}

function ThinkingDots() {
  return (
    <span className="inline-flex gap-0.5" aria-hidden>
      {[0, 1, 2].map((d) => (
        <motion.span key={d} className="size-1 rounded-full bg-current" animate={{ y: [0, -2.5, 0], opacity: [0.4, 1, 0.4] }} transition={{ duration: 0.9, repeat: Infinity, delay: d * 0.15 }} />
      ))}
    </span>
  );
}

/** Cycles through the briefing metrics an advisor is reviewing (real inputs, not invented reasoning). */
function FocusLine({ v }: { v: View }) {
  const items = v.focus ?? [];
  const [i, setI] = React.useState(0);
  React.useEffect(() => {
    if (items.length < 2) return;
    const t = setInterval(() => setI((x) => (x + 1) % items.length), 1500);
    return () => clearInterval(t);
  }, [items.length]);
  const text = items.length ? `Reviewing ${items[i % items.length].replace(/^./, (c) => c.toLowerCase())}` : v.status || "Preparing a position";
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span key={text} className="truncate" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.2 }}>
        {text}
      </motion.span>
    </AnimatePresence>
  );
}

// ------------------------------------------------------------------------------------------------ tiles

function NameTag({ id, v, big }: { id: AgentId; v: View; big?: boolean }) {
  const m = AGENTS[id];
  return (
    <div className={cn("absolute bottom-2 start-2 flex max-w-[calc(100%-1rem)] items-center gap-1.5 rounded-md bg-black/45 px-2 py-1 text-white backdrop-blur", big ? "text-sm" : "text-[11px]")}>
      {v.speaking ? <VoiceBars active /> : v.thinking ? null : <MicOff className="size-3 shrink-0 text-white/50" aria-hidden />}
      <span className="truncate font-semibold">{m.short}</span>
      {big ? <span className="truncate text-white/60">· {m.name}</span> : null}
    </div>
  );
}

function StatusBadge({ v, compact }: { v: View; compact?: boolean }) {
  const thinking = v.thinking;
  return (
    <div className="absolute end-2 top-2 flex items-center gap-1">
      <AnimatePresence mode="popLayout" initial={false}>
        {v.state === "objected" ? (
          <motion.span key="hand" className="flex items-center gap-1 rounded-full bg-amber-400 px-1.5 py-0.5 text-[10px] font-semibold text-black" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={SPRING}>
            <motion.span animate={{ rotate: [0, 18, -8, 18, 0] }} transition={{ duration: 1.2, repeat: Infinity, repeatDelay: 0.6 }} className="flex">
              <Hand className="size-3" aria-hidden />
            </motion.span>
            {compact ? <span className="sr-only">Objection</span> : "Objection"}
          </motion.span>
        ) : thinking ? (
          <motion.span key="think" className="flex items-center gap-1 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-white/80" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={SPRING}>
            <ThinkingDots />
            {compact ? <span className="sr-only">Thinking</span> : "Thinking"}
          </motion.span>
        ) : v.state === "spoke" ? (
          <motion.span key="done" className="flex size-4 items-center justify-center rounded-full bg-emerald-500/90 text-white" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={SPRING}>
            <Check className="size-2.5" aria-hidden />
          </motion.span>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function SmallTile({ id, v, active, presenting }: { id: AgentId; v: View; active: boolean; presenting: boolean }) {
  const thinking = v.thinking;
  return (
    <motion.div
      layout
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={SPRING}
      className={cn("relative flex aspect-[4/3] items-center pb-3 justify-center overflow-hidden rounded-xl bg-[#18241f] ring-1 ring-white/5 transition-shadow duration-300", active && "ring-2 ring-emerald-400 shadow-[0_0_24px_-4px_rgba(52,211,153,0.6)]")}
    >
      <Face id={id} size={40} speaking={v.speaking} thinking={thinking} dim={v.state === "idle" && !thinking} />
      {presenting ? (
        <span className="absolute end-2 top-2 flex items-center gap-1 rounded-full bg-[#c39a4a] px-1.5 py-0.5 text-[10px] font-semibold text-black">
          <MonitorUp className="size-3" aria-hidden /> Presenting
        </span>
      ) : (
        <StatusBadge v={v} compact />
      )}
      <NameTag id={id} v={v} />
    </motion.div>
  );
}

function SpeakerStage({ id, v }: { id: AgentId; v: View }) {
  const thinking = v.thinking;
  const [a] = look(id);
  return (
    <motion.div key={id} className="absolute inset-0 flex flex-col items-center justify-center" initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.98 }} transition={{ duration: 0.35 }}>
      {/* A soft light from the speaker's colour, like a lit room behind them. */}
      <div className="pointer-events-none absolute inset-0 opacity-40" style={{ background: `radial-gradient(60% 55% at 50% 40%, ${a}55, transparent 70%)` }} aria-hidden />
      <Face id={id} size={132} speaking={v.speaking} thinking={thinking} dim={false} />
      <p className="mt-4 text-lg font-semibold text-white">{AGENTS[id].name}</p>
      <p className="text-xs text-white/55">{AGENTS[id].domain}</p>
      {thinking && !v.speaking ? (
        <p className="mt-3 flex max-w-md items-center gap-2 text-sm text-white/70">
          <ThinkingDots />
          <FocusLine v={v} />
        </p>
      ) : null}
      <StatusBadge v={v} />
      <NameTag id={id} v={v} big />
    </motion.div>
  );
}

/** The Quant shares its screen: the model being built, the solver running, then the ranked options. */
function ScreenShare({ q, options, recommended }: { q: SessionState["quant"]; options: LiveOption[]; recommended?: string }) {
  const working = q.state === "compiling" || q.state === "solving";
  const all = options.map((o) => o.profit_impact.p50);
  const max = Math.max(1, ...all.map(Math.abs));
  return (
    <motion.div key="screen" className="absolute inset-0 flex flex-col p-4" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35 }}>
      <div className="mb-3 flex items-center gap-2 text-xs text-white/70">
        <MonitorUp className="size-4 text-[#c39a4a]" aria-hidden />
        <span className="font-semibold text-white">Quant Analyst is presenting</span>
        <span className="truncate text-white/50">· {q.label ?? "Solver"}</span>
      </div>
      <div className="relative flex-1 overflow-hidden rounded-lg bg-[#0b1311] p-4 ring-1 ring-white/10">
        {working ? (
          <div className="flex h-full flex-col justify-between">
            <p className="text-sm text-white/80">{q.state === "compiling" ? "Building the model from the board's options" : "Searching every mix and simulating thousands of futures"}</p>
            {/* A live histogram of simulated outcomes filling up. */}
            <div className="flex h-32 items-end gap-1" aria-hidden>
              {Array.from({ length: 28 }).map((_, i) => {
                const peak = Math.exp(-((i - 14) ** 2) / 40);
                return (
                  <motion.span
                    key={i}
                    className="flex-1 rounded-t-sm bg-gradient-to-t from-[#c39a4a]/30 to-[#c39a4a]"
                    animate={{ height: [`${10 + peak * 30}%`, `${15 + peak * 85}%`, `${10 + peak * 55}%`] }}
                    transition={{ duration: 1.6 + (i % 5) * 0.2, repeat: Infinity, ease: "easeInOut", delay: i * 0.03 }}
                  />
                );
              })}
            </div>
            <div className="h-1 overflow-hidden rounded-full bg-white/10">
              <motion.div className="h-full w-1/3 rounded-full bg-[#c39a4a]" animate={{ x: ["-100%", "300%"] }} transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }} />
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <p className="text-sm font-semibold text-white">Options ranked by 12-month profit</p>
            {options.slice(0, 5).map((o, i) => {
              const best = (recommended ?? q.best?.option_id) === o.option_id;
              const v = o.profit_impact.p50;
              return (
                <div key={o.option_id} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <span className={cn("truncate", best ? "font-semibold text-emerald-300" : "text-white/75")}>{o.title}</span>
                    <span className={cn("num shrink-0 font-semibold", best ? "text-emerald-300" : v < 0 ? "text-red-300" : "text-white/80")}>
                      <CountUp value={v} format={(x) => fmtValue(x, "EGP", { sign: true })} />
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-white/10">
                    <motion.div
                      className={cn("h-full rounded-full", best ? "bg-emerald-400" : v < 0 ? "bg-red-400/70" : "bg-white/40")}
                      initial={{ width: 0 }}
                      animate={{ width: `${(Math.abs(v) / max) * 100}%` }}
                      transition={{ duration: 0.9, delay: i * 0.12, ease: [0.16, 1, 0.3, 1] }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </motion.div>
  );
}

// ------------------------------------------------------------------------------------------------ meeting

export function BoardMeeting({ state, question }: { state: SessionState; question?: string }) {
  const now = useNow();
  const live = state.status === "live" || state.status === "connecting";
  const replay = !live;
  const participants = state.participants.length ? state.participants : (["chair", "cfo", "cmo", "quant", "challenger"] as AgentId[]);

  // What each member is doing now. In the proposals phase every executive who hasn't spoken yet is working on a
  // position, even if a "thinking" event was missed on a reconnect.
  const views = Object.fromEntries(
    participants.map((id) => {
      const a = state.agents[id] ?? { state: "idle" as const };
      const at = a.at;
      const speaking = live && !!a.said && a.state !== "thinking" && at != null && now - at < speakMs(a.said);
      const derivedThinking = live && a.state === "idle" && ((state.phase === "proposals" && !AGENTS[id].structural) || (state.phase === "challenge" && id === "challenger"));
      const thinking = live && !speaking && (derivedThinking || (a.state === "thinking" && worksIn(id, state.phase)));
      return [id, { ...a, speaking, derivedThinking, thinking } as View];
    }),
  ) as Record<AgentId, View>;

  // Who is on the main stage: the Quant while it presents, otherwise whoever is speaking, then whoever is thinking.
  const quantWorking = state.quant.state === "compiling" || state.quant.state === "solving";
  const showResults = state.quant.state === "solved" && state.options.length > 0 && (replay || (state.quant.solvedAt != null && now - state.quant.solvedAt < 7000));
  const speakingNow = participants.filter((id) => views[id].speaking).sort((x, y) => (views[y].pulse ?? 0) - (views[x].pulse ?? 0))[0];
  const latest = participants.filter((id) => views[id].pulse).sort((x, y) => (views[y].pulse ?? 0) - (views[x].pulse ?? 0))[0];
  const thinkingNow = participants.find((id) => id !== "quant" && views[id].thinking);
  const screen = quantWorking || (showResults && !speakingNow);
  const spot: AgentId = speakingNow ?? (replay && state.recommendedOptionId ? "chair" : undefined) ?? thinkingNow ?? latest ?? "chair";
  const caption = !screen && views[spot]?.said && (views[spot].speaking || !views[spot].thinking) ? views[spot] : undefined;

  const phaseIdx = state.phase ? PHASES.findIndex((p) => p.id === state.phase) : -1;
  const elapsed = Math.max(0, Math.floor((now - state.startedAt) / 1000));
  const ended = state.status === "complete" || state.status === "abstained";

  return (
    <MotionConfig reducedMotion="user">
      <section aria-label="Board meeting" className="overflow-hidden rounded-xl bg-[#0f1a16] text-white shadow-xl ring-1 ring-black/20">
        {/* Meeting bar */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/10 px-4 py-2.5 text-xs">
          <span className="flex items-center gap-1.5 font-semibold">
            {ended ? (
              <span className="size-2 rounded-full bg-white/40" aria-hidden />
            ) : (
              <motion.span className="size-2 rounded-full bg-red-500" animate={{ opacity: [1, 0.3, 1] }} transition={{ duration: 1.4, repeat: Infinity }} aria-hidden />
            )}
            {ended ? "Meeting ended" : "Live now"}
          </span>
          <span className="font-semibold">Board meeting</span>
          {question ? <span className="hidden min-w-0 max-w-md flex-1 truncate text-white/55 lg:block">{question}</span> : <span className="flex-1" />}
          {live ? (
            <span className="num tabular-nums text-white/70">
              {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
            </span>
          ) : null}
          {phaseIdx >= 0 ? (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-white/80">
              <span>{`Agenda ${phaseIdx + 1} of ${PHASES.length}`}</span> · <span>{PHASES[phaseIdx].label}</span>
            </span>
          ) : null}
          <span className="flex items-center gap-1 text-white/70">
            <Users className="size-3.5" aria-hidden /> {participants.length}
          </span>
        </div>

        <div className="grid gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_280px]">
          {/* Main stage */}
          <div className="relative min-h-[360px] overflow-hidden rounded-xl bg-[#15211d] ring-1 ring-white/5 sm:min-h-[420px]">
            <AnimatePresence mode="wait">
              {screen ? <ScreenShare key="screen" q={state.quant} options={state.options} recommended={state.recommendedOptionId} /> : <SpeakerStage key={spot} id={spot} v={views[spot]} />}
            </AnimatePresence>
            {/* Live captions */}
            <AnimatePresence>
              {caption ? (
                <motion.div
                  key={caption.pulse}
                  className="absolute inset-x-3 bottom-12 rounded-lg bg-black/65 px-4 py-2.5 text-sm leading-relaxed text-white backdrop-blur sm:inset-x-10"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 6 }}
                  transition={SPRING}
                  aria-live="polite"
                >
                  <span className={cn("me-2 text-[10px] font-semibold uppercase tracking-wider", caption.saidKind === "objection" ? "text-amber-300" : caption.saidKind === "verdict" ? "text-emerald-300" : caption.saidKind === "finding" ? "text-[#e0b866]" : "text-white/55")}>
                    {KIND_LABEL[caption.saidKind ?? "position"]}
                  </span>
                  <span className="line-clamp-3">
                    <TypeText key={caption.said} text={caption.said ?? ""} instant={!caption.speaking} speed={70} />
                  </span>
                </motion.div>
              ) : null}
            </AnimatePresence>
            <AnimatePresence>
              {ended ? (
                <motion.div className="absolute end-3 top-3 rounded-full bg-emerald-500/90 px-3 py-1 text-xs font-semibold text-black" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
                  {state.status === "complete" ? "Decision ready" : "The board stopped"}
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>

          {/* Participants */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:max-h-[420px] lg:grid-cols-2 lg:content-start lg:overflow-y-auto">
            {participants.map((id) => (
              <SmallTile key={id} id={id} v={views[id]} active={!screen && id === spot} presenting={id === "quant" && screen} />
            ))}
          </div>
        </div>
      </section>
    </MotionConfig>
  );
}
