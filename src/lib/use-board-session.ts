"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { API_BASE } from "./api";
import type { AgentId, Estimate, SessionEvent, SessionEventType, SessionPhase, Tier } from "./types";

export const PHASES: { id: SessionPhase; label: string; actor: string }[] = [
  { id: "convene", label: "Frame", actor: "Chair" },
  { id: "briefing", label: "Briefing", actor: "Code" },
  { id: "proposals", label: "Proposals", actor: "Domain agents" },
  { id: "quantification", label: "Quantify", actor: "Quant" },
  { id: "debate", label: "Debate", actor: "Domain agents" },
  { id: "challenge", label: "Challenge", actor: "Challenger" },
  { id: "arbitration", label: "Arbitrate", actor: "Chair" },
  { id: "package", label: "Package", actor: "Code + Chair" },
];

const EVENT_TYPES: SessionEventType[] = [
  "session.opened",
  "phase.changed",
  "agent.thinking",
  "agent.position",
  "agent.objection",
  "program.compiled",
  "solver.started",
  "solver.result",
  "simulation.result",
  "challenger.finding",
  "arbitration.result",
  "package.ready",
  "session.abstained",
  "error",
];

export type AgentState = {
  state: "idle" | "thinking" | "spoke" | "objected";
  status?: string;
  /** Metric labels from its briefing that the advisor is working through (real inputs, not reasoning). */
  focus?: string[];
  /** Latest thing it said, for the table view. */
  said?: string;
  saidKind?: "position" | "objection" | "finding" | "verdict";
  /** seq of the latest contribution, used to replay the "beam" animation */
  pulse?: number;
  /** When that contribution reached this screen (ms), so the meeting view knows how long it is "speaking". */
  at?: number;
};

export type LiveOption = {
  option_id: string;
  title: string;
  proposed_by: AgentId[];
  profit_impact: Estimate;
  runway_delta: Estimate;
  provisional: boolean;
  feasible?: boolean;
};

export type SessionState = {
  status: "connecting" | "live" | "complete" | "abstained" | "error";
  phase: SessionPhase | null;
  statusLine: string;
  participants: AgentId[];
  agents: Partial<Record<AgentId, AgentState>>;
  transcript: SessionEvent[];
  options: LiveOption[];
  recommendedOptionId?: string;
  tier?: Tier;
  quant: { state: "idle" | "compiling" | "solving" | "solved"; label?: string; best?: LiveOption; solvedAt?: number };
  packageId?: string;
  abstain?: { text: string; needs: string[] };
  startedAt: number;
};

const initial = (): SessionState => ({
  status: "connecting",
  phase: null,
  statusLine: "Connecting to the board…",
  participants: [],
  agents: {},
  transcript: [],
  options: [],
  quant: { state: "idle" },
  startedAt: Date.now(),
});

type Action = { kind: "event"; e: SessionEvent } | { kind: "reset" } | { kind: "error" };

function reducer(s: SessionState, a: Action): SessionState {
  if (a.kind === "reset") return initial();
  if (a.kind === "error") return s.status === "complete" || s.status === "abstained" ? s : { ...s, status: "error", statusLine: "The live connection to the board dropped (the internet or the server paused). The board may still be working: refresh the page to reconnect." };

  const e = a.e;
  const p = e.payload as Record<string, unknown>;
  const agent = p.agent as AgentId | undefined;
  const next: SessionState = { ...s, status: s.status === "connecting" ? "live" : s.status, phase: e.phase };

  switch (e.type) {
    case "session.opened": {
      const participants = p.participants as AgentId[];
      next.participants = participants;
      next.agents = Object.fromEntries(participants.map((id) => [id, { state: "idle" } as AgentState]));
      next.statusLine = "Board convened";
      break;
    }
    case "phase.changed":
      next.statusLine = String(p.status ?? "");
      break;
    case "agent.thinking":
      if (agent === "quant") next.quant = { state: "compiling", label: String(p.status ?? "") };
      if (agent) next.agents = { ...s.agents, [agent]: { ...s.agents[agent], state: "thinking", status: String(p.status ?? ""), focus: (p.focus as string[] | undefined) ?? s.agents[agent]?.focus } };
      break;
    case "agent.position":
    case "challenger.finding":
    case "arbitration.result":
      if (agent && agent in s.agents)
        next.agents = {
          ...s.agents,
          [agent]: { ...s.agents[agent], state: "spoke", said: String(p.text ?? p.kind ?? ""), saidKind: e.type === "challenger.finding" ? "finding" : e.type === "arbitration.result" ? "verdict" : "position", pulse: e.seq, at: Date.now() },
        };
      next.transcript = [...s.transcript, e];
      if (e.type === "arbitration.result") {
        next.recommendedOptionId = p.recommended_option_id as string;
        next.tier = p.tier as Tier;
      }
      break;
    case "agent.objection":
      if (agent) next.agents = { ...s.agents, [agent]: { ...s.agents[agent], state: "objected", said: String(p.text ?? ""), saidKind: "objection", pulse: e.seq, at: Date.now() } };
      next.transcript = [...s.transcript, e];
      break;
    case "program.compiled":
      next.quant = { ...s.quant, state: "compiling", label: `${p.variables} variables · ${p.constraints} constraints` };
      next.transcript = [...s.transcript, e];
      break;
    case "solver.started":
      next.quant = { ...s.quant, state: "solving", label: String(p.solver ?? "Solving") };
      next.transcript = [...s.transcript, e];
      break;
    case "simulation.result":
      next.transcript = [...s.transcript, e];
      break;
    case "solver.result": {
      if (agent) next.agents = { ...s.agents, [agent]: { ...s.agents[agent], state: "spoke" } };
      next.options = p.options as LiveOption[];
      const best = next.options.find((o) => o.feasible !== false) ?? next.options[0];
      next.quant = { state: "solved", label: `Optimal · gap ${p.gap_pct}%`, best, solvedAt: Date.now() };
      next.transcript = [...s.transcript, e];
      break;
    }
    case "package.ready":
      next.status = "complete";
      next.packageId = p.package_id as string;
      next.statusLine = `Groundedness check passed: ${p.resolved} of ${p.numerals} numerals traced to source`;
      next.tier = p.tier as Tier;
      break;
    case "session.abstained":
      next.status = "abstained";
      next.abstain = { text: String(p.text), needs: p.needs as string[] };
      next.statusLine =
        p.reason === "quality_gates_failed"
          ? "The board stopped: your numbers need updating before it can advise"
          : "The board stopped: it needs a few more figures to calculate this";
      if (agent) next.agents = { ...s.agents, [agent]: { state: "spoke" } };
      next.transcript = [...s.transcript, e];
      break;
    case "error":
      next.status = "error";
      next.statusLine = String(p.message ?? "The board stopped unexpectedly before finishing. Nothing was approved or changed. Ask the question again.");
      break;
  }
  return next;
}

/**
 * @param mode "live" streams in real time, "fast" replays a finished session instantly,
 *             null waits (e.g. until we know whether the session already finished).
 */
export function useBoardSession(id: string, mode: "live" | "fast" | null = "live") {
  const [state, dispatch] = useReducer(reducer, undefined, initial);
  const esRef = useRef<EventSource | null>(null);

  const connect = useCallback(
    (speed?: "fast") => {
      esRef.current?.close();
      dispatch({ kind: "reset" });
      const es = new EventSource(`${API_BASE}/v1/board-sessions/${id}/stream${speed ? `?speed=${speed}` : ""}`);
      esRef.current = es;
      EVENT_TYPES.forEach((t) =>
        es.addEventListener(t, (msg) => dispatch({ kind: "event", e: JSON.parse((msg as MessageEvent).data) as SessionEvent })),
      );
      es.addEventListener("end", () => es.close());
      es.onerror = () => {
        es.close();
        dispatch({ kind: "error" });
      };
    },
    [id],
  );

  useEffect(() => {
    if (!mode) return;
    connect(mode === "fast" ? "fast" : undefined);
    return () => esRef.current?.close();
  }, [connect, mode]);

  return { state, skip: () => connect("fast"), retry: () => connect() };
}
