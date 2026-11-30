/**
 * Scenario Lab simulation (spec §12.4, POST /v1/scenarios/simulate, < 5 s).
 * Same response model and Monte Carlo as board sessions, on fewer draws for interactivity.
 * Price and contractor levers use simple elasticity / utilization rules until their
 * decision classes ship (pricing and capacity are phase 3 in the roadmap).
 */
import type { CompanyState } from "@/lib/company";
import { snapshotVersion } from "../analytics";
import type { Estimate } from "@/lib/types";
import { buildParams, coverToday, currentPlan, pointDraw, resolveAssumptions, simulatePlan, type ChannelId, type Draw, type Plan } from "./model";

const N = 2000;
const MONTHS = ["Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"];

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function simulateScenario(levers: Record<string, number>, company: CompanyState) {
  const started = performance.now();
  const p = buildParams(resolveAssumptions(company), company);
  const reps0 = company.commercial.sales_reps ?? 0;
  const plan: Plan = currentPlan(p);
  for (const c of p.channels) if (levers[c.lever_id] != null) plan.spend[c.id] = levers[c.lever_id] / 1000;
  plan.hires = Math.max(0, Math.min(p.rep.maxHires, (levers["headcount.sales"] ?? reps0) - reps0));
  const removedReps = Math.max(0, reps0 - (levers["headcount.sales"] ?? reps0));
  const price = levers["price.list"] ?? 0;
  const contractors = 0;

  // Heuristic add-ons (kEGP over 12 months)
  // ~1% of annual gross profit per point of price, with volume loss growing quadratically
  const priceGp = (p.annualRevenue * p.grossMargin) * (0.01 * price - 0.0008 * price * price);
  const repCutGp = -removedReps * 12 * (p.rep.gpPerMonth - p.rep.cost);
  const extra = priceGp + repCutGp + contractors;
  

  const r = rng(20261128);
  const normal = () => Math.sqrt(-2 * Math.log(Math.max(1e-12, r()))) * Math.cos(2 * Math.PI * r());
  const base = currentPlan(p);
  const uplifts: number[] = [];
  const runways: number[] = [];
  const paths: number[][] = [];
  for (let i = 0; i < N; i++) {
    const d: Draw = {
      M: Object.fromEntries(p.channels.map((c) => [c.id, c.M * Math.exp(c.sigmaM * normal())])) as Record<ChannelId, number>,
      k: Object.fromEntries(p.channels.map((c) => [c.id, c.k * Math.exp(0.15 * normal())])) as Record<ChannelId, number>,
      repGp: p.rep.gpPerMonth * Math.exp(p.rep.sigma * normal()),
      ramp: Math.max(1, p.rep.rampMonths + Math.round(normal())),
      absorb: Math.max(0, p.outboundAbsorb * Math.exp(p.absorbSigma * normal())),
    };
    const a = simulatePlan(plan, p, d);
    const b = simulatePlan(base, p, d);
    const extraDraw = extra * (1 + 0.35 * normal());
    uplifts.push((a.gp - b.gp + extraDraw) * 1000);
    paths.push(a.path.map((c, t) => (c + (extraDraw / 12) * (t + 1)) * 1000));
    runways.push(a.runway);
  }
  const q = (arr: number[], x: number) => {
    const s = [...arr].sort((m, n) => m - n);
    return s[Math.floor((s.length - 1) * x)];
  };
  const baselineGp = company.months.slice(-12).reduce((t, m) => t + (m.revenue ?? 0) - (m.direct_cost ?? 0), 0);
  const snap = snapshotVersion(company);
  const gross_profit: Estimate = {
    p50: baselineGp + q(uplifts, 0.5),
    p10: baselineGp + q(uplifts, 0.1),
    p90: baselineGp + q(uplifts, 0.9),
    unit: "EGP",
    prov: { kind: "simulation", ref: "scenario.gross_profit_12m", label: "12-month gross profit", detail: `${N.toLocaleString()} Monte Carlo draws · same response model as board sessions`, snapshot: snap },
  };
  const cash_path = MONTHS.map((period, t) => {
    const col = paths.map((pth) => pth[t]);
    const lo = q(col, 0.1);
    const hi = q(col, 0.9);
    return { period, p50: q(col, 0.5), p10: lo, p90: hi, band: [lo, hi] as [number, number] };
  });
  const floor = p.floor * 1000;
  const breach = cash_path.find((c) => c.p10 < floor)?.period ?? null;
  const runway: Estimate = { p50: q(runways, 0.5), p10: q(runways, 0.1), p90: q(runways, 0.9), unit: "months", prov: { kind: "simulation", ref: "scenario.runway_m12", label: "Cash runway at month 12", snapshot: snap } };

  // Tornado on the point estimate
  const pd = pointDraw(p);
  const ref = simulatePlan(plan, p, pd).gp - simulatePlan(base, p, pd).gp;
  const swing = (param: string, mod: (d: Draw, f: number) => Draw) => {
    const lo = simulatePlan(plan, p, mod(structuredClone(pd), 0.75)).gp - simulatePlan(base, p, mod(structuredClone(pd), 0.75)).gp - ref;
    const hi = simulatePlan(plan, p, mod(structuredClone(pd), 1.25)).gp - simulatePlan(base, p, mod(structuredClone(pd), 1.25)).gp - ref;
    return { param, low: Math.min(lo, hi) * 1000, high: Math.max(lo, hi) * 1000, swing: Math.abs(hi - lo) };
  };
  // Level sensitivity (how much each parameter drives the plan's total contribution)
  const level = (param: string, mod: (d: Draw, f: number) => Draw) => {
    const lo = simulatePlan(plan, p, mod(structuredClone(pd), 0.75)).gp - simulatePlan(plan, p, pd).gp;
    const hi = simulatePlan(plan, p, mod(structuredClone(pd), 1.25)).gp - simulatePlan(plan, p, pd).gp;
    return { param, low: Math.min(lo, hi) * 1000, high: Math.max(lo, hi) * 1000, swing: Math.abs(hi - lo) };
  };
  void swing;
  const tornado = [
    level("Meta response curve", (d, f) => ({ ...d, M: { ...d.M, meta: d.M.meta * f } })),
    level("Google response curve", (d, f) => ({ ...d, M: { ...d.M, google: d.M.google * f } })),
    level("Outbound meeting rate", (d, f) => ({ ...d, M: { ...d.M, outbound: d.M.outbound * f } })),
    level("New rep productivity", (d, f) => ({ ...d, repGp: d.repGp * f })),
    level("Outbound absorption capacity", (d, f) => ({ ...d, absorb: d.absorb * f })),
  ]
    .filter((t) => t.swing > 0)
    .sort((a, b) => b.swing - a.swing);

  const comp = (id: ChannelId) => {
    const only: Plan = { ...base, spend: { ...base.spend, [id]: plan.spend[id] } };
    return (simulatePlan(only, p, pd).gp - simulatePlan(base, p, pd).gp) * 1000;
  };
  const repsOnly = (simulatePlan({ ...base, hires: plan.hires }, p, pd).gp - simulatePlan(base, p, pd).gp) * 1000 + repCutGp * 1000;

  return {
    gross_profit,
    delta_vs_today: q(uplifts, 0.5),
    runway,
    cover_today: coverToday(p),
    min_cash: Math.min(...cash_path.map((c) => c.p50)),
    cash_floor: floor,
    floor_breach_month: breach,
    cash_path,
    tornado,
    components: { meta: comp("meta"), google: comp("google"), outbound: comp("outbound"), reps: repsOnly, price: priceGp * 1000 },
    computed_ms: Math.round(performance.now() - started),
  };
}
