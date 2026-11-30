/**
 * Response model for the budget-allocation decision class (spec §9.1, Appendix A.1).
 * Money is in thousands of EGP (kEGP) inside the quant core for numerical stability.
 *
 * Parameters are calibrated priors for the demo tenant. In production they come from
 * the forecasting service (mmm_v4 etc.) with posteriors; the structure is the same.
 */
import type { Assumption } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import { cashCoverMonths } from "@/lib/metrics";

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

/** Assumptions the board's numbers rest on, seeded from the company's own state. */
export function assumptionsFor(c: CompanyState): Assumption[] {
  const com = c.commercial;
  const outbound = com.spend_outbound ?? 0;
  const meta = com.spend_meta ?? 0;
  const round = (v: number, step: number) => Math.max(step, Math.round(v / step) * step);
  return [
    { id: "a-absorb", text: "Outbound team can absorb extra budget each month without new hires", value: round(Math.max(20_000, outbound * 0.75), 5_000), unit: `${c.profile.currency}/mo`, min: 0, max: round(Math.max(90_000, outbound * 2), 5_000), step: 5_000, source: "agent_judgment", confidence: 0.6, owner_agent: "cso", expires: "2027-02-28", editable: true },
    { id: "a-winrate", text: "Win rate on new deals", value: com.win_rate_pct ?? 20, unit: "%", min: 5, max: 50, step: 1, source: com.win_rate_pct != null ? "ceo_stated" : "benchmark", confidence: com.win_rate_pct != null ? 0.8 : 0.5, owner_agent: "cso", expires: "2027-01-31", editable: true },
    { id: "a-ramp", text: "Months for a new sales rep to reach full productivity", value: 4, unit: "months", min: 2, max: 8, step: 1, source: "benchmark", confidence: 0.7, owner_agent: "chro", expires: "2027-05-31", editable: true },
    { id: "a-repcost", text: "Fully loaded monthly cost per sales rep", value: com.rep_cost ?? 35_000, unit: `${c.profile.currency}/mo`, min: 5_000, max: round(Math.max(120_000, (com.rep_cost ?? 35_000) * 2), 1_000), step: 1_000, source: com.rep_cost != null ? "ceo_stated" : "benchmark", confidence: com.rep_cost != null ? 0.95 : 0.5, owner_agent: "chro", expires: "2027-06-30", editable: true },
    { id: "a-halfsat", text: "Meta spend at which returns halve (half-saturation)", value: round(Math.max(30_000, meta * 0.95), 5_000), unit: `${c.profile.currency}/mo`, min: 10_000, max: round(Math.max(250_000, meta * 3), 5_000), step: 5_000, source: "benchmark", confidence: 0.55, owner_agent: "cmo", expires: "2027-01-31", editable: true },
    { id: "a-floor", text: "Cash floor (hard constraint, change in Settings)", value: c.objective.cash_floor ?? 0, unit: c.profile.currency, min: 0, max: Math.max(10_000_000, (c.objective.cash_floor ?? 0) * 3), step: 100_000, source: "ceo_stated", confidence: 1, owner_agent: "cfo", expires: "2027-12-31", editable: false },
  ];
}

export function resolveAssumptions(c: CompanyState, overrides: Record<string, number> = {}): Assumption[] {
  return assumptionsFor(c).map((a) => (a.id in overrides ? { ...a, value: overrides[a.id] } : a));
}

/**
 * Response-curve priors (spec §10.1 rung 0: benchmark priors, labelled low confidence).
 * Each channel's curve is placed relative to its current spend so the marginal return there
 * matches a typical value for the channel type. Fitted curves replace these once spend and
 * outcome history is ingested.
 */
const MARGINAL_PRIOR: Record<ChannelId, number> = { meta: 0.85, google: 1.05, outbound: 1.6 };

function channel(id: ChannelId, lever_id: string, label: string, currentK: number, lambda: number, halfSatK: number, sigmaM: number): Channel {
  const alpha = 0.9;
  const k = Math.max(15, halfSatK / (1 - lambda));
  const a0 = Math.max(1, currentK / (1 - lambda));
  // marginal dy/dx at steady state = M·h'(a0)/(1-λ); solve for M from the prior
  const h1 = (alpha * Math.pow(a0, alpha - 1) * Math.pow(k, alpha)) / Math.pow(Math.pow(a0, alpha) + Math.pow(k, alpha), 2);
  const M = currentK > 0 ? (MARGINAL_PRIOR[id] * (1 - lambda)) / h1 : MARGINAL_PRIOR[id] * k * 2.2;
  return { id, lever_id, label, M, k, alpha, lambda, current: currentK, lb: 0, ub: Math.max(60, currentK * 2.2), sigmaM };
}

const scaleM = (c: Channel, f: number): Channel => ({ ...c, M: c.M * f });

export function buildParams(assumptions: Assumption[], c: CompanyState): ModelParams {
  const v = Object.fromEntries(assumptions.map((a) => [a.id, a.value]));
  const conf = Object.fromEntries(assumptions.map((a) => [a.id, a.confidence]));
  const com = c.commercial;
  const months = c.months.filter((m) => m.revenue != null && m.direct_cost != null && m.opex != null && m.cash != null);
  const last3 = months.slice(-3);
  const avg = (f: (m: (typeof months)[number]) => number) => last3.reduce((s, m) => s + f(m), 0) / Math.max(1, last3.length);
  const revenue12 = months.slice(-12).reduce((s, m) => s + m.revenue!, 0);
  const gp12 = months.slice(-12).reduce((s, m) => s + m.revenue! - m.direct_cost!, 0);
  const winScale = v["a-winrate"] / 20;
  const meta = (com.spend_meta ?? 0) / 1000;
  return {
    horizon: 12,
    channels: [
      channel("meta", "spend.channel.meta", "Meta ads", meta, 0.3, v["a-halfsat"] / 1000, 0.15 + (1 - conf["a-halfsat"]) * 0.25),
      channel("google", "spend.channel.google", "Google ads", (com.spend_google ?? 0) / 1000, 0.25, Math.max(30, ((com.spend_google ?? 0) / 1000) * 1.05), 0.2),
      scaleM(channel("outbound", "spend.channel.outbound", "Outbound", (com.spend_outbound ?? 0) / 1000, 0.4, Math.max(40, ((com.spend_outbound ?? 0) / 1000) * 1.8), 0.15 + (1 - conf["a-winrate"]) * 0.35), winScale),
    ],
    rep: { gpPerMonth: (v["a-repcost"] / 1000) * 1.85 * winScale, decay: 0.8, cost: v["a-repcost"] / 1000, hireCost: Math.round((v["a-repcost"] / 1000) * 0.8), rampMonths: v["a-ramp"], startDelay: 1, maxHires: 3, sigma: 0.25 },
    outboundAbsorb: v["a-absorb"] / 1000,
    absorbPerRep: Math.max(15, (v["a-repcost"] / 1000) * 0.65),
    absorbSigma: 0.15 + (1 - conf["a-absorb"]) * 0.6,
    cash0: (months.at(-1)?.cash ?? 0) / 1000,
    baseNet: avg((m) => m.revenue! - m.direct_cost! - m.opex!) / 1000,
    committedOutflow: Math.max(1, avg((m) => m.direct_cost! + m.opex!) / 1000),
    floor: v["a-floor"] / 1000,
    monthlyDiscount: Math.pow(1.22, -1 / 12),
    grossMargin: revenue12 ? Math.max(0.05, gp12 / revenue12) : 0.35,
    annualRevenue: Math.max(1, revenue12 / 1000),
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
  return { discounted: disc, gp, cashEnd: cash, minCash, path, runway: cashCoverMonths(cash, outflow) };
}

/** Cash cover today, from the same inputs the cockpit uses (cash now ÷ average monthly total cost). */
export const coverToday = (p: ModelParams) => cashCoverMonths(p.cash0, p.committedOutflow);

export function incrementalCost(plan: Plan, p: ModelParams) {
  const spend = p.channels.reduce((s, c) => s + (plan.spend[c.id] - c.current), 0) * p.horizon;
  return spend + (p.rep.cost * p.horizon + p.rep.hireCost) * plan.hires;
}
