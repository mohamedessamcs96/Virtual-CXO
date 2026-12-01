/**
 * Scenario Lab simulation (spec §12.4, POST /v1/scenarios/simulate, < 5 s).
 * Same response model and Monte Carlo as board sessions, on fewer draws for interactivity.
 * Price and contractor levers use simple elasticity / utilization rules until their
 * decision classes ship (pricing and capacity are phase 3 in the roadmap).
 */
import type { CompanyState } from "@/lib/company";
import { deriveSnapshot, snapshotVersion } from "../analytics";
import { solveProgram } from "./milp";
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

const fmtK = (egp: number) => (Math.abs(egp) >= 1e6 ? `EGP ${(egp / 1e6).toFixed(2)}M` : `EGP ${Math.round(egp / 1000)}K`);

export function simulateScenario(levers: Record<string, number>, company: CompanyState) {
  const started = performance.now();
  const p = buildParams(resolveAssumptions(company), company);
  const reps0 = company.commercial.sales_reps ?? 0;
  const base0: Record<string, number> = Object.fromEntries(deriveSnapshot(company).levers.map((l) => [l.lever_id, l.current_value]));
  const plan: Plan = currentPlan(p);
  for (const c of p.channels) if (levers[c.lever_id] != null) plan.spend[c.id] = levers[c.lever_id] / 1000;
  plan.hires = Math.max(0, Math.min(p.rep.maxHires, (levers["headcount.sales"] ?? reps0) - reps0));
  const removedReps = Math.max(0, reps0 - (levers["headcount.sales"] ?? reps0));
  const price = levers["price.list"] ?? 0;
  const com = company.commercial;

  // Heuristic add-ons (kEGP over 12 months), each a stated rule until its decision class ships.
  // ~1% of annual gross profit per point of price, with volume loss growing quadratically
  const priceGp = (p.annualRevenue * p.grossMargin) * (0.01 * price - 0.0008 * price * price);
  const repCutGp = -removedReps * 12 * (p.rep.gpPerMonth - p.rep.cost);
  const mRev = p.annualRevenue / 12; // kEGP a month
  const months3 = company.months.filter((m) => m.opex != null).slice(-3);
  const opexM = months3.reduce((t, m) => t + (m.opex ?? 0), 0) / Math.max(1, months3.length) / 1000;
  const util0 = com.utilization_pct ?? null;
  const days0 = ({ "30 days": 30, "60 days": 60, "90 days": 90, "Over 90 days": 120 } as Record<string, number>)[company.business?.collection_days ?? ""] ?? 60;
  // utilization: freed capacity billed at the gross margin, 40% of it captured (same assumption as the plan)
  const utilGp = util0 != null && levers["utilization.billable"] != null ? 12 * mRev * ((levers["utilization.billable"] - util0) / Math.max(10, util0)) * p.grossMargin * 0.4 : 0;
  // operating expense: a straight change in monthly cost
  const opexGp = -12 * opexM * ((levers["opex.change"] ?? 0) / 100);
  // non-sales hires: cost only (their benefit is not modelled yet), at the average cost per head
  const perHead = com.headcount ? (opexM * 0.55) / com.headcount : (com.rep_cost ?? 30_000) / 1000;
  const hireGp = -12 * perHead * (levers["headcount.nonsales"] ?? 0);
  // discount: price falls by d, volume rises by the same share (elasticity 1)
  const dsc = (levers["price.discount"] ?? 0) / 100;
  const discGp = 12 * (mRev * ((1 - dsc) * (1 + dsc) - 1) - mRev * (1 - p.grossMargin) * dsc);
  // losing part of the largest client: its revenue and gross profit go
  const lossGp = com.top_client_share_pct != null ? -12 * mRev * (com.top_client_share_pct / 100) * ((levers["client.top_loss"] ?? 0) / 100) * p.grossMargin : 0;
  // collection days: a one-time cash shift (longer terms tie up cash), no profit effect
  const collectionCash = -(((levers["collection.days"] ?? days0) - days0) / 30) * mRev;
  const extra = priceGp + repCutGp + utilGp + opexGp + hireGp + discGp + lossGp;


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
    paths.push(a.path.map((c, t) => (c + collectionCash + (extraDraw / 12) * (t + 1)) * 1000));
    runways.push(a.runway + (extraDraw + collectionCash) / Math.max(1, p.committedOutflow));
  }
  const q = (arr: number[], x: number) => {
    const s = [...arr].sort((m, n) => m - n);
    return s[Math.floor((s.length - 1) * x)];
  };
  // Same objective as the board: operating profit (after the cost of every lever).
  const baselineOp = company.months.slice(-12).reduce((t, m) => t + (m.revenue ?? 0) - (m.direct_cost ?? 0) - (m.opex ?? 0), 0);
  const snap = snapshotVersion(company);
  const op_profit: Estimate = {
    p50: baselineOp + q(uplifts, 0.5),
    p10: baselineOp + q(uplifts, 0.1),
    p90: baselineOp + q(uplifts, 0.9),
    unit: "EGP",
    prov: { kind: "simulation", ref: "scenario.op_profit_12m", label: "12-month operating profit", detail: `${N.toLocaleString()} Monte Carlo draws · same response model and objective as board sessions`, snapshot: snap },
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

  // Warnings on the sliders: say which settings push cash under the floor or past what the team can absorb.
  const warnings: { lever_id: string; text: string }[] = [];
  const outbound = p.channels.find((c) => c.id === "outbound")!;
  const outCap = outbound.current + p.outboundAbsorb + p.absorbPerRep * plan.hires;
  if (plan.spend.outbound > outCap + 0.5) warnings.push({ lever_id: "spend.channel.outbound", text: `Above what the team can absorb (about ${fmtK(outCap * 1000)}/mo with ${plan.hires ? `${plan.hires} new reps` : "today's team"}). The excess buys nothing.` });
  if (breach) {
    // levers where a higher value costs cash
    const costsCash = (id: string) => id.startsWith("spend.") || ["headcount.sales", "headcount.nonsales", "opex.change", "collection.days", "price.discount", "client.top_loss"].includes(id);
    const pushers = Object.entries(levers).filter(([id, v]) => base0[id] != null && costsCash(id) && v > base0[id]);
    for (const [id] of pushers) warnings.push({ lever_id: id, text: `With this setting cash can fall below your floor by ${breach}.` });
  }

  return {
    op_profit,
    delta_vs_today: q(uplifts, 0.5),
    runway,
    cover_today: coverToday(p),
    min_cash: Math.min(...cash_path.map((c) => c.p50)),
    cash_floor: floor,
    floor_breach_month: breach,
    cash_path,
    tornado,
    components: { meta: comp("meta"), google: comp("google"), outbound: comp("outbound"), reps: repsOnly, price: priceGp * 1000, utilization: utilGp * 1000, opex: opexGp * 1000, hires: hireGp * 1000, discount: discGp * 1000, client: lossGp * 1000 },
    collection_cash: collectionCash * 1000,
    warnings,
    computed_ms: Math.round(performance.now() - started),
  };
}

/** Three named starting points for the Lab, from the same solver the board uses. */
export async function scenarioPresets(company: CompanyState) {
  const p = buildParams(resolveAssumptions(company), company);
  const reps0 = company.commercial.sales_reps ?? 0;
  const toLevers = (plan: Plan) => ({ ...Object.fromEntries(p.channels.map((c) => [c.lever_id, Math.round((plan.spend[c.id] * 1000) / 5000) * 5000])), "headcount.sales": reps0 + plan.hires });
  const balanced = await solveProgram(p, { kind: "optimize" }, []);
  const protect = await solveProgram(p, { kind: "optimize" }, [{ kind: "cap_total_spend_increase", value: 0 }, { kind: "max_new_hires", value: 0 }]);
  const base = await solveProgram(p, { kind: "fixed", plan: currentPlan(p) }, []);
  const growth = balanced.feasible ? await solveProgram(p, { kind: "growth" }, [{ kind: "objective_floor", value: base.objective + 0.8 * (balanced.objective - base.objective) }]) : balanced;
  const out = [
    { id: "protect", name: "Protect cash", description: "No net new spend and no new hires; money moves only between channels.", r: protect },
    { id: "balanced", name: "Balanced", description: "The solver's best operating profit within every constraint.", r: balanced },
    { id: "growth", name: "Push growth", description: "More revenue growth for at most a fifth less of the profit gain.", r: growth },
  ];
  return out.filter((x) => x.r.feasible).map((x) => ({ id: x.id, name: x.name, description: x.description, levers: toLevers(x.r.plan) }));
}
