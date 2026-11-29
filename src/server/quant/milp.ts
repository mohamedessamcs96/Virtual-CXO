/**
 * Program compiler + HiGHS solve for multi-period budget allocation (spec Appendix A.1):
 *  - concave Hill response linearised into S segments (no binaries needed: slopes decrease)
 *  - adstock carryover a_t = x + λ a_{t-1}
 *  - integer hires with a ramp profile
 *  - cash floor in every period (hard), outbound absorption capacity (hard)
 * Integer hires make it a MILP. Shadow prices come from an LP re-solve at the optimal integer.
 */
import { createRequire } from "node:module";
import path from "node:path";
import type { ModelParams, Plan, ChannelId } from "./model";
import { hill, repPhi } from "./model";

type HighsSolver = { solve: (lp: string, opts?: Record<string, unknown>) => HighsResult };
type HighsRow = { Name?: string; Primal: number; Dual?: number };
type HighsCol = { Name: string; Primal: number };
type HighsResult = { Status: string; ObjectiveValue: number; Columns: Record<string, HighsCol>; Rows: HighsRow[] };

let solverPromise: Promise<HighsSolver> | null = null;
export function getHighs(): Promise<HighsSolver> {
  if (!solverPromise) {
    const require = createRequire(import.meta.url);
    const loader = require("highs") as (o: { locateFile: (f: string) => string }) => Promise<HighsSolver>;
    const dir = path.join(process.cwd(), "node_modules", "highs", "build");
    solverPromise = loader({ locateFile: (f) => path.join(dir, f) });
  }
  return solverPromise;
}

export const SOLVER_NAME = "HiGHS 1.16 (WASM)";
const SEGMENTS = 10;

export type ExtraConstraint =
  | { kind: "cap_total_spend_increase"; value: number } // kEGP/mo
  | { kind: "max_new_hires"; value: number }
  | { kind: "min_meta_spend"; value: number } // kEGP/mo
  | { kind: "protect_cash_end"; value: number } // cash at horizon >= value (kEGP)
  | { kind: "objective_floor"; value: number }; // discounted GP >= value

export type SolveMode = { kind: "optimize" } | { kind: "fixed"; plan: Plan } | { kind: "growth" };

export type SolveResult = {
  status: string;
  feasible: boolean;
  objective: number; // discounted 12m GP contribution vs today's spend levels, kEGP (piecewise model)
  plan: Plan;
  cashPath: number[];
  shadow: { cash_floor: number; outbound_capacity: number };
  binding: string[];
  runtime_ms: number;
  lp: string;
  variables: number;
  constraints: number;
};

const fmt = (n: number) => (Math.abs(n) < 1e-12 ? "0" : Number(n.toFixed(8)).toString());

function segments(c: { k: number; alpha: number; M: number; ub: number; lambda: number }) {
  const top = (c.ub / (1 - c.lambda)) * 1.05;
  const pts = Array.from({ length: SEGMENTS + 1 }, (_, i) => top * Math.pow(i / SEGMENTS, 1.6)); // denser near zero
  return pts.slice(1).map((A, i) => {
    const A0 = pts[i];
    const g = (c.M * (hill(A, c.k, c.alpha) - hill(A0, c.k, c.alpha))) / (A - A0);
    return { width: A - A0, slope: g };
  });
}

/** Piecewise value of the response, same approximation the LP uses. */
function pw(a: number, segs: { width: number; slope: number }[]) {
  let rem = a;
  let y = 0;
  for (const s of segs) {
    const w = Math.min(rem, s.width);
    if (w <= 0) break;
    y += w * s.slope;
    rem -= w;
  }
  return y;
}

type Term = [number, string];
function expr(terms: Term[]) {
  const merged = new Map<string, number>();
  for (const [c, v] of terms) merged.set(v, (merged.get(v) ?? 0) + c);
  const parts = [...merged.entries()].filter(([, c]) => Math.abs(c) > 1e-12).map(([v, c], i) => `${c < 0 ? "- " : i === 0 ? "" : "+ "}${fmt(Math.abs(c))} ${v}`);
  return parts.join(" ") || "0 X_meta";
}

export async function solveProgram(p: ModelParams, mode: SolveMode, extra: ExtraConstraint[] = []): Promise<SolveResult> {
  const T = p.horizon;
  const segs: Record<string, { width: number; slope: number }[]> = {};
  const yBase: Record<string, number> = {};
  for (const c of p.channels) {
    segs[c.id] = segments(c);
    yBase[c.id] = pw(c.current / (1 - c.lambda), segs[c.id]);
  }
  const X = (c: ChannelId) => `X_${c}`;
  const A = (c: ChannelId, t: number) => `a_${c}_${t}`;
  const W = (c: ChannelId, t: number, s: number) => `w_${c}_${t}_${s}`;
  const disc = (t: number) => Math.pow(p.monthlyDiscount, t);
  // Each additional rep works a thinner lead pool: hire i contributes gp·decay^(i-1). Binaries h_i, h_i ≤ h_{i-1}.
  const HIRES = Array.from({ length: p.rep.maxHires }, (_, i) => `h_${i + 1}`);
  const hCoef = (t: number, i: number) => p.rep.gpPerMonth * Math.pow(p.rep.decay, i) * repPhi(t, p.rep) - p.rep.cost - (t === 1 ? p.rep.hireCost : 0);

  // Objective: discounted Σ_t [Σ_j y_jt − Σ_j x_j + hCoef_t·H]   (constants dropped)
  const objTerms: Term[] = [];
  const growthTerms: Term[] = [];
  for (const c of p.channels) {
    for (let t = 1; t <= T; t++) {
      objTerms.push([-disc(t), X(c.id)]);
      segs[c.id].forEach((s, i) => {
        objTerms.push([disc(t) * s.slope, W(c.id, t, i)]);
        growthTerms.push([s.slope, W(c.id, t, i)]);
      });
    }
  }
  for (let t = 1; t <= T; t++) {
    HIRES.forEach((h, i) => {
      objTerms.push([disc(t) * hCoef(t, i), h]);
      growthTerms.push([p.rep.gpPerMonth * Math.pow(p.rep.decay, i) * repPhi(t, p.rep), h]);
    });
  }

  // Cash rows share structure; constant part computed separately
  const cashConst = (t: number) => {
    let k = 0;
    for (let tau = 1; tau <= t; tau++) {
      for (const c of p.channels) k += -yBase[c.id] + c.current;
      k += p.baseNet;
    }
    return k;
  };
  const cashTerms = (t: number): Term[] => {
    const terms: Term[] = [];
    for (let tau = 1; tau <= t; tau++) {
      for (const c of p.channels) segs[c.id].forEach((s, i) => terms.push([s.slope, W(c.id, tau, i)]));
      HIRES.forEach((h, i) => terms.push([hCoef(tau, i), h]));
    }
    for (const c of p.channels) terms.push([-t, X(c.id)]);
    return terms;
  };

  const rows: string[] = [];
  for (const c of p.channels) {
    for (let t = 1; t <= T; t++) {
      if (t === 1) rows.push(` ad_${c.id}_${t}: ${expr([[1, A(c.id, t)], [-1, X(c.id)]])} = ${fmt(c.lambda * (c.current / (1 - c.lambda)))}`);
      else rows.push(` ad_${c.id}_${t}: ${expr([[1, A(c.id, t)], [-1, X(c.id)], [-c.lambda, A(c.id, t - 1)]])} = 0`);
      rows.push(` sg_${c.id}_${t}: ${expr([...segs[c.id].map((_, i): Term => [1, W(c.id, t, i)]), [-1, A(c.id, t)]])} = 0`);
    }
  }
  for (let t = 1; t <= T; t++) rows.push(` cash_${t}: ${expr(cashTerms(t))} >= ${fmt(p.floor - p.cash0 - cashConst(t))}`);
  const ob = p.channels.find((c) => c.id === "outbound")!;
  rows.push(` absorb: ${expr([[1, "X_outbound"], ...HIRES.map((h): Term => [-p.absorbPerRep, h])])} <= ${fmt(ob.current + p.outboundAbsorb)}`);
  for (let i = 1; i < HIRES.length; i++) rows.push(` order_${i + 1}: ${expr([[1, HIRES[i]], [-1, HIRES[i - 1]]])} <= 0`);

  for (const e of extra) {
    if (e.kind === "cap_total_spend_increase") rows.push(` cap_spend: ${expr(p.channels.map((c): Term => [1, X(c.id)]))} <= ${fmt(p.channels.reduce((s, c) => s + c.current, 0) + e.value)}`);
    if (e.kind === "min_meta_spend") rows.push(` min_meta: X_meta >= ${fmt(e.value)}`);
    if (e.kind === "objective_floor") rows.push(` obj_floor: ${expr(objTerms)} >= ${fmt(e.value)}`);
    if (e.kind === "protect_cash_end") rows.push(` protect_cash: ${expr(cashTerms(T))} >= ${fmt(e.value - p.cash0 - cashConst(T))}`);
  }

  const bounds: string[] = [];
  const maxHires = Math.min(p.rep.maxHires, ...extra.filter((e) => e.kind === "max_new_hires").map((e) => e.value));
  for (const c of p.channels) {
    if (mode.kind === "fixed") bounds.push(` ${X(c.id)} = ${fmt(mode.plan.spend[c.id])}`);
    else bounds.push(` ${fmt(c.lb)} <= ${X(c.id)} <= ${fmt(c.ub)}`);
    for (let t = 1; t <= T; t++) {
      bounds.push(` ${A(c.id, t)} >= 0`);
      segs[c.id].forEach((s, i) => bounds.push(` 0 <= ${W(c.id, t, i)} <= ${fmt(s.width)}`));
    }
  }
  const hireBounds = (n: number | null) =>
    HIRES.map((h, i) => (n == null ? (i < maxHires ? ` 0 <= ${h} <= 1` : ` ${h} = 0`) : ` ${h} = ${i < n ? 1 : 0}`));
  bounds.push(...hireBounds(mode.kind === "fixed" ? mode.plan.hires : null));

  const objExpr = expr(objTerms);
  const lp = `Maximize\n obj: ${mode.kind === "growth" ? expr(growthTerms) : objExpr}\nSubject To\n${rows.join("\n")}\nBounds\n${bounds.join("\n")}\nBinary\n ${HIRES.join(" ")}\nEnd\n`;

  const highs = await getHighs();
  const started = performance.now();
  const r = highs.solve(lp, { mip_rel_gap: 1e-4, time_limit: 20, output_flag: false });
  const feasible = r.Status === "Optimal" || (r.Status === "Time limit reached" && Object.keys(r.Columns ?? {}).length > 0);
  const variables = Object.keys(r.Columns ?? {}).length || 4 + p.channels.length * T * (1 + SEGMENTS);
  const constraints = rows.length;
  const emptyPlan: Plan = mode.kind === "fixed" ? mode.plan : { spend: { meta: 0, google: 0, outbound: 0 }, hires: 0 };
  if (!feasible) {
    return { status: r.Status, feasible: false, objective: NaN, plan: emptyPlan, cashPath: [], shadow: { cash_floor: 0, outbound_capacity: 0 }, binding: [], runtime_ms: performance.now() - started, lp, variables, constraints };
  }
  const col = (n: string) => r.Columns[n]?.Primal ?? 0;
  const plan: Plan = { spend: { meta: col("X_meta"), google: col("X_google"), outbound: col("X_outbound") }, hires: HIRES.reduce((n, h) => n + Math.round(col(h)), 0) };

  // LP re-solve with the integer fixed, always on the profit objective → duals (shadow prices)
  const lpFixed = `Maximize\n obj: ${objExpr}\nSubject To\n${rows.join("\n")}\nBounds\n${bounds
    .filter((b) => !/ h_\d/.test(b))
    .concat(hireBounds(plan.hires))
    .join("\n")}\nEnd\n`;
  const fixedForDuals =
    mode.kind === "growth"
      ? lpFixed.replace(/ (\S+) <= (X_\w+) <= \S+/g, (_m, _lb, name) => ` ${name} = ${fmt(plan.spend[name.slice(2) as ChannelId])}`)
      : lpFixed;
  const rl = highs.solve(fixedForDuals, { output_flag: false });
  const rowsOut = rl.Rows ?? [];
  const cashRows = rowsOut.filter((x) => x.Name?.startsWith("cash_"));
  const absorbRow = rowsOut.find((x) => x.Name === "absorb");
  const binding: string[] = [];
  if (cashRows.some((x) => Math.abs(x.Dual ?? 0) > 1e-7)) binding.push("cash_floor");
  if (absorbRow && Math.abs(absorbRow.Dual ?? 0) > 1e-7) binding.push("outbound_capacity");
  if (rowsOut.some((x) => x.Name === "cap_spend" && Math.abs(x.Dual ?? 0) > 1e-7)) binding.push("cap_total_spend_increase");

  const cashPath: number[] = [];
  for (let t = 1; t <= T; t++) {
    const row = rowsOut.find((x) => x.Name === `cash_${t}`);
    cashPath.push((row?.Primal ?? 0) + p.cash0 + cashConst(t));
  }

  return {
    status: r.Status,
    feasible: true,
    objective: rl.ObjectiveValue,
    plan,
    cashPath,
    shadow: {
      cash_floor: Math.abs(cashRows.reduce((s, x) => s + (x.Dual ?? 0), 0)),
      outbound_capacity: Math.abs(absorbRow?.Dual ?? 0),
    },
    binding,
    runtime_ms: performance.now() - started,
    lp,
    variables,
    constraints,
  };
}
