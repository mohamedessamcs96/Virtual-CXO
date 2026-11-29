/**
 * Response model for the budget-allocation decision class (spec §9.1, Appendix A.1).
 * Money is in thousands of EGP (kEGP) inside the quant core for numerical stability.
 *
 * Parameters are calibrated priors for the demo tenant. In production they come from
 * the forecasting service (mmm_v4 etc.) with posteriors; the structure is the same.
 */
import type { Assumption } from "@/lib/types";

export type ChannelId = "meta" | "google" | "outbound";

export type Channel = {
  id: ChannelId;
  lever_id: string;
  label: string;
  /** Max monthly gross-profit contribution at saturation, kEGP */
  M: number;
  /** Half-saturation point in adstock units, kEGP */
  k: number;
  alpha: number;
  /** Carryover (adstock) decay per month */
  lambda: number;
  current: number;
  lb: number;
  ub: number;
  /** Prior uncertainty (lognormal sigma) on M */
  sigmaM: number;
};

export type ModelParams = {
  horizon: number;
  channels: Channel[];
  rep: { gpPerMonth: number; decay: number; cost: number; hireCost: number; rampMonths: number; startDelay: number; maxHires: number; sigma: number };
  outboundAbsorb: number; // extra kEGP/mo outbound can absorb with current team
  absorbPerRep: number;
  absorbSigma: number;
  cash0: number;
  baseNet: number; // monthly net cash flow before any change, kEGP
  committedOutflow: number; // monthly committed outflow used for runway, kEGP
  floor: number;
  monthlyDiscount: number;
  grossMargin: number;
  annualRevenue: number;
};

export const DEFAULT_ASSUMPTIONS: Assumption[] = [
  { id: "a-absorb", text: "Outbound team can absorb extra budget each month without new hires", value: 45_000, unit: "EGP/mo", min: 0, max: 90_000, step: 5_000, source: "agent_judgment", confidence: 0.6, owner_agent: "cso", expires: "2027-02-28", editable: true },
  { id: "a-winrate", text: "Win rate on outbound-sourced deals", value: 18, unit: "%", min: 8, max: 30, step: 1, source: "model_estimate", confidence: 0.75, owner_agent: "cso", expires: "2027-01-31", editable: true },
  { id: "a-ramp", text: "Months for a new sales rep to reach full productivity", value: 4, unit: "months", min: 2, max: 8, step: 1, source: "benchmark", confidence: 0.7, owner_agent: "chro", expires: "2027-05-31", editable: true },
  { id: "a-repcost", text: "Fully loaded monthly cost per sales rep", value: 38_000, unit: "EGP/mo", min: 25_000, max: 60_000, step: 1_000, source: "ceo_stated", confidence: 0.95, owner_agent: "chro", expires: "2027-06-30", editable: true },
  { id: "a-halfsat", text: "Meta spend at which returns halve (half-saturation)", value: 140_000, unit: "EGP/mo", min: 80_000, max: 250_000, step: 5_000, source: "model_estimate", confidence: 0.7, owner_agent: "cmo", expires: "2027-01-31", editable: true },
  { id: "a-floor", text: "Cash floor (hard constraint, change in Settings)", value: 2_500_000, unit: "EGP", min: 0, max: 10_000_000, step: 100_000, source: "ceo_stated", confidence: 1, owner_agent: "cfo", expires: "2027-12-31", editable: false },
];

export function resolveAssumptions(overrides: Record<string, number> = {}): Assumption[] {
  return DEFAULT_ASSUMPTIONS.map((a) => (a.id in overrides ? { ...a, value: overrides[a.id] } : a));
}

export function buildParams(assumptions: Assumption[]): ModelParams {
  const v = Object.fromEntries(assumptions.map((a) => [a.id, a.value]));
  const conf = Object.fromEntries(assumptions.map((a) => [a.id, a.confidence]));
  const winScale = v["a-winrate"] / 18;
  return {
    horizon: 12,
    channels: [
      { id: "meta", lever_id: "spend.channel.meta", label: "Meta ads", M: 500, k: v["a-halfsat"] / 1000 / (1 - 0.3), alpha: 0.9, lambda: 0.3, current: 150, lb: 20, ub: 300, sigmaM: 0.12 + (1 - conf["a-halfsat"]) * 0.25 },
      { id: "google", lever_id: "spend.channel.google", label: "Google ads", M: 420, k: 120, alpha: 0.9, lambda: 0.25, current: 85, lb: 0, ub: 200, sigmaM: 0.18 },
      { id: "outbound", lever_id: "spend.channel.outbound", label: "Outbound", M: 520 * winScale, k: 183, alpha: 0.9, lambda: 0.4, current: 60, lb: 0, ub: 200, sigmaM: 0.12 + (1 - conf["a-winrate"]) * 0.35 },
    ],
    rep: { gpPerMonth: 70 * winScale, decay: 0.8, cost: v["a-repcost"] / 1000, hireCost: 30, rampMonths: v["a-ramp"], startDelay: 1, maxHires: 3, sigma: 0.25 },
    outboundAbsorb: v["a-absorb"] / 1000,
    absorbPerRep: 25,
    absorbSigma: 0.15 + (1 - conf["a-absorb"]) * 0.6,
    cash0: 9620,
    baseNet: -300,
    committedOutflow: 1300,
    floor: v["a-floor"] / 1000,
    monthlyDiscount: Math.pow(1.22, -1 / 12),
    grossMargin: 0.38,
    annualRevenue: 57_000,
  };
}

/** Rep productivity in month t (1-based): nothing during hiring, then a linear ramp. */
export function repPhi(t: number, p: ModelParams["rep"], rampOverride?: number) {
  const ramp = Math.max(1, rampOverride ?? p.rampMonths);
  const m = t - p.startDelay;
  return m <= 0 ? 0 : Math.min(1, m / ramp);
}

export function hill(a: number, k: number, alpha: number) {
  if (a <= 0) return 0;
  const aa = Math.pow(a, alpha);
  return aa / (aa + Math.pow(k, alpha));
}

/** A concrete plan: monthly spend per channel (kEGP) and new hires. */
export type Plan = { spend: Record<ChannelId, number>; hires: number };

export function currentPlan(p: ModelParams): Plan {
  return { spend: Object.fromEntries(p.channels.map((c) => [c.id, c.current])) as Record<ChannelId, number>, hires: 0 };
}

export type Draw = {
  M: Record<ChannelId, number>;
  k: Record<ChannelId, number>;
  repGp: number;
  ramp: number;
  absorb: number;
};

export function pointDraw(p: ModelParams): Draw {
  return {
    M: Object.fromEntries(p.channels.map((c) => [c.id, c.M])) as Record<ChannelId, number>,
    k: Object.fromEntries(p.channels.map((c) => [c.id, c.k])) as Record<ChannelId, number>,
    repGp: p.rep.gpPerMonth,
    ramp: p.rep.rampMonths,
    absorb: p.outboundAbsorb,
  };
}

/**
 * Nonlinear simulation of a plan under one parameter draw.
 * Returns discounted 12m gross profit contribution (kEGP), undiscounted GP, and the cash path.
 */
export function simulatePlan(plan: Plan, p: ModelParams, d: Draw) {
  const adstock: Record<string, number> = {};
  for (const c of p.channels) adstock[c.id] = c.current / (1 - c.lambda);
  // Outbound spend beyond what the team can absorb produces no response (the failure mode).
  const outboundCap = p.channels.find((c) => c.id === "outbound")!.current + d.absorb + p.absorbPerRep * plan.hires;
  let cash = p.cash0;
  let disc = 0;
  let gp = 0;
  let minCash = cash;
  const path: number[] = [];
  const spendDelta = p.channels.reduce((s, c) => s + plan.spend[c.id] - c.current, 0);
  for (let t = 1; t <= p.horizon; t++) {
    let flow = 0;
    for (const c of p.channels) {
      const x = plan.spend[c.id];
      const effective = c.id === "outbound" ? Math.min(x, outboundCap) : x;
      adstock[c.id] = effective + c.lambda * adstock[c.id];
      const yBase = d.M[c.id] * hill(c.current / (1 - c.lambda), d.k[c.id], c.alpha);
      const y = d.M[c.id] * hill(adstock[c.id], d.k[c.id], c.alpha);
      flow += y - yBase - (x - c.current);
    }
    for (let i = 0; i < plan.hires; i++) flow += d.repGp * Math.pow(p.rep.decay, i) * repPhi(t, p.rep, d.ramp) - p.rep.cost;
    if (t === 1) flow -= p.rep.hireCost * plan.hires;
    gp += flow;
    disc += flow * Math.pow(p.monthlyDiscount, t);
    cash += p.baseNet + flow;
    minCash = Math.min(minCash, cash);
    path.push(cash);
  }
  const outflow = p.committedOutflow + spendDelta + p.rep.cost * plan.hires;
  return { discounted: disc, gp, cashEnd: cash, minCash, path, runway: cash / outflow };
}

export function incrementalCost(plan: Plan, p: ModelParams) {
  const spend = p.channels.reduce((s, c) => s + (plan.spend[c.id] - c.current), 0) * p.horizon;
  return spend + (p.rep.cost * p.horizon + p.rep.hireCost) * plan.hires;
}
