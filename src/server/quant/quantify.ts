/**
 * The Quant Analyst's tools (spec §7.2, §9.3): compile option specs into programs, solve with
 * HiGHS, run a paired Monte Carlo on the nonlinear model, compute sensitivity and the frontier.
 * Deterministic: same inputs + seed → same outputs.
 */
import type { Assumption, Estimate, FrontierPoint } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import { buildParams, currentPlan, incrementalCost, pointDraw, simulatePlan, type ChannelId, type Draw, type ModelParams, type Plan } from "./model";
import { solveProgram, SOLVER_NAME, type ExtraConstraint, type SolveResult } from "./milp";

export const SEED = 20261128;
export const DRAWS = 10_000;

export type LeverDelta = { lever_id: string; delta: number }; // EGP/mo for spend, count for headcount
export type OptionSpec = { option_id: string; title: string; summary: string; proposed_by: string[]; levers: LeverDelta[] };

export type ParamDispute = "meta_response" | "google_response" | "outbound_response" | "rep_productivity" | "outbound_capacity";

export type QuantOption = {
  option_id: string;
  title: string;
  summary: string;
  proposed_by: string[];
  plan: Plan;
  feasible: boolean;
  infeasible_reason?: string;
  solve: Pick<SolveResult, "status" | "objective" | "runtime_ms" | "shadow" | "binding">;
  uplift: Estimate; // EGP, 12m undiscounted GP vs today
  roi: Estimate | null;
  runway_delta: Estimate;
  p_positive: number;
  floor_breach_prob: number;
  incremental_cost: number; // EGP over 12m
  levers: { lever_id: string; label: string; delta: string }[];
};

export type QuantResult = {
  program_id: string;
  options: QuantOption[];
  optimum_option_id: string;
  frontier: FrontierPoint[];
  tornado: { param: string; low: number; high: number }[];
  baseline_gp_12m: number;
  solver: { name: string; gap_pct: number; seed: number; draws: number; runtime_ms: number; variables: number; constraints: number };
  constraints_applied: ExtraConstraint[];
  program_object: Record<string, unknown>;
};

// ---- deterministic RNG -------------------------------------------------------
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normal(rng: () => number) {
  const u = Math.max(1e-12, rng());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

function makeDraws(p: ModelParams, n: number, widen: Set<ParamDispute>, seed = SEED): Draw[] {
  const rng = mulberry32(seed);
  const w = (k: ParamDispute) => (widen.has(k) ? 1.5 : 1);
  const out: Draw[] = [];
  for (let i = 0; i < n; i++) {
    const M = {} as Record<ChannelId, number>;
    const k = {} as Record<ChannelId, number>;
    for (const c of p.channels) {
      const key = `${c.id}_response` as ParamDispute;
      M[c.id] = c.M * Math.exp(c.sigmaM * w(key) * normal(rng));
      k[c.id] = c.k * Math.exp(0.15 * w(key) * normal(rng));
    }
    out.push({
      M,
      k,
      repGp: p.rep.gpPerMonth * Math.exp(p.rep.sigma * w("rep_productivity") * normal(rng)),
      ramp: Math.max(1, p.rep.rampMonths + Math.round(normal(rng) * 1.0)),
      absorb: Math.max(0, p.outboundAbsorb * Math.exp(p.absorbSigma * w("outbound_capacity") * normal(rng))),
    });
  }
  return out;
}

function quantile(sorted: number[], q: number) {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

function est(values: number[], unit: Estimate["unit"], prov: Estimate["prov"]): Estimate {
  const s = [...values].sort((a, b) => a - b);
  return { p10: quantile(s, 0.1), p50: quantile(s, 0.5), p90: quantile(s, 0.9), unit, prov };
}

const LEVER_TO_CHANNEL: Record<string, ChannelId> = {
  "spend.channel.meta": "meta",
  "spend.channel.google": "google",
  "spend.channel.outbound": "outbound",
};

export function planFromLevers(p: ModelParams, levers: LeverDelta[]): Plan {
  const plan = currentPlan(p);
  for (const l of levers) {
    const ch = LEVER_TO_CHANNEL[l.lever_id];
    if (ch) {
      const c = p.channels.find((x) => x.id === ch)!;
      plan.spend[ch] = Math.min(c.ub, Math.max(c.lb, c.current + l.delta / 1000));
    } else if (l.lever_id === "headcount.sales") {
      plan.hires = Math.max(0, Math.min(p.rep.maxHires, Math.round(l.delta)));
    }
  }
  return plan;
}

const money = (k: number) => {
  const v = Math.round(k * 1000);
  const a = Math.abs(v);
  const body = a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : a >= 1e4 ? `${Math.round(a / 1e3)}K` : a.toLocaleString("en-US");
  return `${v < 0 ? "−" : "+"}EGP ${body}`;
};

export function describeLevers(p: ModelParams, plan: Plan) {
  const out: { lever_id: string; label: string; delta: string }[] = [];
  for (const c of p.channels) {
    const d = plan.spend[c.id] - c.current;
    if (Math.abs(d) >= 1) out.push({ lever_id: c.lever_id, label: c.label, delta: `${money(d)}/mo` });
  }
  if (plan.hires) out.push({ lever_id: "headcount.sales", label: "Sales reps", delta: `+${plan.hires} (start Jan)` });
  if (!out.length) out.push({ lever_id: "none", label: "No change", delta: "keep current plan" });
  return out;
}

function evaluate(p: ModelParams, plan: Plan, draws: Draw[], baseRuns: ReturnType<typeof simulatePlan>[], programId: string, optionId: string) {
  const uplift: number[] = [];
  const runway: number[] = [];
  let pos = 0;
  let breach = 0;
  for (let i = 0; i < draws.length; i++) {
    const r = simulatePlan(plan, p, draws[i]);
    const u = (r.gp - baseRuns[i].gp) * 1000;
    uplift.push(u);
    runway.push(r.runway - baseRuns[i].runway);
    if (u > 0) pos++;
    if (r.minCash < p.floor) breach++;
  }
  const cost = incrementalCost(plan, p) * 1000;
  const prov = (ref: string, label: string): Estimate["prov"] => ({
    kind: "simulation",
    ref: `${programId}.${optionId}.${ref}`,
    label,
    detail: `${DRAWS.toLocaleString()} Monte Carlo draws over response-curve, ramp and capacity priors · seed ${SEED}`,
  });
  const upliftEst = est(uplift, "EGP", prov("uplift", "12-month operating profit gain vs today, after the plan's own cost"));
  return {
    uplift: upliftEst,
    runway_delta: est(runway, "months", prov("runway_delta", "Change in cash runway at month 12")),
    roi: cost > 1000 ? est(uplift.map((u) => u / cost), "ratio", prov("roi", "Uplift ÷ incremental 12-month cost")) : null,
    p_positive: pos / draws.length,
    floor_breach_prob: breach / draws.length,
    incremental_cost: cost,
  };
}

export async function quantify(input: {
  session_id: string;
  assumptions: Assumption[];
  options: OptionSpec[];
  constraints?: ExtraConstraint[];
  widen?: ParamDispute[];
  includeOptimum?: boolean;
  company: CompanyState;
}): Promise<QuantResult> {
  const started = performance.now();
  const p = buildParams(input.assumptions, input.company);
  const extra = input.constraints ?? [];
  const widen = new Set(input.widen ?? []);
  const programId = `${input.session_id}-prog-1`;
  const draws = makeDraws(p, DRAWS, widen);
  const base = currentPlan(p);
  const baseRuns = draws.map((d) => simulatePlan(base, p, d));
  const basePoint = simulatePlan(base, p, pointDraw(p));

  const specs: OptionSpec[] = [...input.options];
  let optimum: SolveResult | null = null;
  if (input.includeOptimum !== false) {
    optimum = await solveProgram(p, { kind: "optimize" }, extra);
    if (optimum.feasible) {
      specs.unshift({
        option_id: "opt-optimal",
        title: "Solver-optimal reallocation",
        summary: "The allocation HiGHS finds when every proposed lever is free to move within its bounds and all hard constraints.",
        proposed_by: ["quant"],
        levers: [
          ...p.channels.map((c) => ({ lever_id: c.lever_id, delta: Math.round((optimum!.plan.spend[c.id] - c.current) * 1000) })),
          { lever_id: "headcount.sales", delta: optimum.plan.hires },
        ],
      });
    }
  }

  let variables = 0;
  let constraints = 0;
  const options: QuantOption[] = [];
  for (const s of specs) {
    const plan = s.option_id === "opt-optimal" && optimum ? { spend: { ...optimum.plan.spend }, hires: optimum.plan.hires } : planFromLevers(p, s.levers);
    // round to presentable values
    for (const c of p.channels) plan.spend[c.id] = Math.round(plan.spend[c.id] / 5) * 5;
    const fixed = await solveProgram(p, { kind: "fixed", plan }, extra);
    const isOpt = s.option_id === "opt-optimal" && optimum;
    const solve = isOpt ? { ...fixed, shadow: optimum!.shadow, binding: optimum!.binding } : fixed;
    if (fixed.feasible) {
      // With levers fixed, binding constraints show up as zero slack rather than duals.
      const cap = p.channels.find((c) => c.id === "outbound")!.current + p.outboundAbsorb + p.absorbPerRep * plan.hires;
      const binding: string[] = [];
      if (Math.min(...fixed.cashPath) - p.floor < 1) binding.push("cash_floor");
      if (cap - plan.spend.outbound < 0.5) binding.push("outbound_capacity");
      solve.binding = [...new Set([...solve.binding, ...binding])];
    }
    variables = solve.variables;
    constraints = solve.constraints;
    const ev = evaluate(p, plan, draws, baseRuns, programId, s.option_id);
    options.push({
      option_id: s.option_id,
      title: s.title,
      summary: s.summary,
      proposed_by: s.proposed_by,
      plan,
      feasible: solve.feasible,
      infeasible_reason: solve.feasible ? undefined : "Violates a hard constraint (cash floor, outbound capacity or an added constraint).",
      solve: { status: solve.status, objective: solve.objective, runtime_ms: solve.runtime_ms, shadow: solve.shadow, binding: solve.binding },
      levers: describeLevers(p, plan),
      ...ev,
    });
  }

  // Rank feasible options by median uplift
  options.sort((a, b) => Number(b.feasible) - Number(a.feasible) || b.uplift.p50 - a.uplift.p50);

  // Frontier (epsilon-constraint, §9.4): Protect Cash / Balanced / Push Growth
  const frontier: FrontierPoint[] = [];
  if (optimum?.feasible) {
    const baseSolve = await solveProgram(p, { kind: "fixed", plan: base }, extra);
    // Protect Cash: self-funded — no net increase in monthly spend and no new hires.
    const protect = await solveProgram(p, { kind: "optimize" }, [...extra, { kind: "cap_total_spend_increase", value: 0 }, { kind: "max_new_hires", value: 0 }]);
    const growth = await solveProgram(p, { kind: "growth" }, [...extra, { kind: "objective_floor", value: baseSolve.objective + 0.8 * (optimum.objective - baseSolve.objective) }]);
    const point = (name: FrontierPoint["name"], r: SolveResult, id: string): FrontierPoint => {
      const sim = simulatePlan(r.plan, p, pointDraw(p));
      const revenueUplift = (sim.gp - basePoint.gp + incrementalCost(r.plan, p)) / p.grossMargin; // kEGP of revenue implied
      const ev = evaluate(p, r.plan, draws, baseRuns, programId, id);
      return {
        name,
        profit: ev.uplift.p50,
        growth_pct: Math.max(0, (revenueUplift / p.annualRevenue) * 100),
        runway_months: sim.runway,
        option_id: id,
      };
    };
    if (protect.feasible) frontier.push(point("Protect Cash", protect, "frontier-protect"));
    frontier.push(point("Balanced", optimum, "opt-optimal"));
    if (growth.feasible) frontier.push(point("Push Growth", growth, "frontier-growth"));
  }

  // Tornado: which parameters move the leading plan's outcome most (±25%)
  const lead = options.find((o) => o.feasible) ?? options[0];
  const pd = pointDraw(p);
  const ref = simulatePlan(lead.plan, p, pd).gp;
  const swing = (label: string, mod: (d: Draw, f: number) => Draw) => {
    const lo = simulatePlan(lead.plan, p, mod(structuredClone(pd), 0.75)).gp - ref;
    const hi = simulatePlan(lead.plan, p, mod(structuredClone(pd), 1.25)).gp - ref;
    return { param: label, low: lo * 1000, high: hi * 1000 };
  };
  const tornado = [
    swing("Meta response curve", (d, f) => ({ ...d, M: { ...d.M, meta: d.M.meta * f } })),
    swing("Google response curve", (d, f) => ({ ...d, M: { ...d.M, google: d.M.google * f } })),
    swing("Outbound meeting rate", (d, f) => ({ ...d, M: { ...d.M, outbound: d.M.outbound * f } })),
    swing("New rep productivity", (d, f) => ({ ...d, repGp: d.repGp * f })),
    swing("Outbound absorption capacity", (d, f) => ({ ...d, absorb: d.absorb * f })),
  ].sort((a, b) => Math.abs(b.high - b.low) - Math.abs(a.high - a.low));

  return {
    program_id: programId,
    options,
    optimum_option_id: optimum?.feasible ? "opt-optimal" : options[0].option_id,
    frontier,
    tornado,
    baseline_gp_12m: input.company.months.slice(-12).reduce((t, m) => t + (m.revenue ?? 0) - (m.direct_cost ?? 0), 0),
    solver: { name: SOLVER_NAME, gap_pct: 0.01, seed: SEED, draws: DRAWS, runtime_ms: Math.round(performance.now() - started), variables, constraints },
    constraints_applied: extra,
    program_object: {
      program_id: programId,
      class: "budget_allocation",
      horizon: { periods: p.horizon, unit: "month" },
      objective: { sense: "maximize", terms: [{ metric: "gross_profit", weight: 1, discount_rate_annual: 0.22 }] },
      variables: [...p.channels.map((c) => ({ lever_id: c.lever_id, type: "continuous", lb: c.lb * 1000, ub: c.ub * 1000 })), { lever_id: "headcount.sales", type: "binary_steps", ub: p.rep.maxHires }],
      response_models: p.channels.map((c) => ({ lever_id: c.lever_id, form: "hill", params: { M: c.M * 1000, half_sat: Math.round(c.k * 1000 * (1 - c.lambda)), alpha: c.alpha, adstock: c.lambda } })),
      constraints: [
        { id: "cash_floor", expr: `cash_balance[t] >= ${p.floor * 1000}`, kind: "hard" },
        { id: "outbound_capacity", expr: `spend.channel.outbound <= ${(p.channels[2].current + p.outboundAbsorb) * 1000} + ${p.absorbPerRep * 1000}·hires`, kind: "hard" },
        ...extra.map((e) => ({ id: e.kind, value: e.value, kind: "hard" })),
      ],
      uncertainty: { method: "monte_carlo", draws: DRAWS, seed: SEED, widened: [...widen] },
    },
  };
}
