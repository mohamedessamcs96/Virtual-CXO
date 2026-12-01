/**
 * The standing plan: the board's recommendations assembled into one plan it owns and revises.
 *
 *  - Stage 2: quarterly initiative portfolio. Candidate initiatives are quantified with the same
 *    response model and Monte Carlo as board sessions; HiGHS then picks which to start in which quarter
 *    under a spend cap, a cash floor, a limit on concurrent starts, lead times, precedence and
 *    mutual exclusion. The CEO approves per quarter; monthly and weekly actions are generated from it.
 *  - Stage 3: annual goal plus the rolling-horizon loop with three triggers (cadence, variance,
 *    completion), a locked current quarter, and a changelog so the plan never mutates silently.
 */
import type { AgentId, Estimate, LedgerEntry, PlanChange, PlanInitiative, StandingPlan, TrackedAction, Tier } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import { getHighs, SOLVER_NAME } from "../quant/milp";
import { buildParams, currentPlan, pointDraw, resolveAssumptions, simulatePlan, type ModelParams, type Plan } from "../quant/model";
import { describeLevers, quantify, type LeverDelta, type OptionSpec, type QuantOption } from "../quant/quantify";

type Cand = {
  key: string;
  title: string;
  summary: string;
  owner: AgentId;
  role: string;
  kind: PlanInitiative["kind"];
  levers: LeverDelta[];
  lead_days: number;
  reversibility: "free" | "costly";
  attribution: PlanInitiative["attribution"];
  depends_on?: string;
  exclusive?: string;
  assumption?: PlanInitiative["assumption"];
};

const round5k = (v: number) => Math.round(v / 5000) * 5000;

function candidates(c: CompanyState): Cand[] {
  const com = c.commercial;
  const out: Cand[] = [];
  if (com.sales_reps != null) {
    out.push({ key: "rep-1", title: "Hire one sales rep", summary: "Add selling capacity to work the leads the current team can't reach.", owner: "cso", role: "Sales lead", kind: "hire", levers: [{ lever_id: "headcount.sales", delta: 1 }], lead_days: 45, reversibility: "costly", exclusive: "reps", attribution: { method: "before_after", note: "Compared with the same period's pipeline closed per rep before the hire, adjusted for lead volume." } });
    out.push({ key: "rep-2", title: "Hire two sales reps", summary: "Add two reps at once; ramp takes months, so the gain arrives late.", owner: "cso", role: "Sales lead", kind: "hire", levers: [{ lever_id: "headcount.sales", delta: 2 }], lead_days: 45, reversibility: "costly", exclusive: "reps", attribution: { method: "before_after", note: "Compared with closed deals per rep before the hires, adjusted for lead volume." } });
  }
  if ((com.spend_outbound ?? 0) > 0) out.push({ key: "outbound-up", title: "Raise the outbound programme by 25%", summary: "Fund more outreach where the team can still absorb it.", owner: "cmo", role: "Marketing lead", kind: "spend", levers: [{ lever_id: "spend.channel.outbound", delta: round5k((com.spend_outbound ?? 0) * 0.25) }], lead_days: 21, reversibility: "free", attribution: { method: "before_after", note: "Meetings booked per week against the eight weeks before the change." } });
  if ((com.spend_google ?? 0) > 0) out.push({ key: "google-up", title: "Raise Google ads by 20%", summary: "Search demand is closer to intent, so returns saturate later than social.", owner: "cmo", role: "Marketing lead", kind: "spend", levers: [{ lever_id: "spend.channel.google", delta: round5k((com.spend_google ?? 0) * 0.2) }], lead_days: 7, reversibility: "free", attribution: { method: "before_after", note: "Qualified leads from search against the prior eight weeks." } });
  if ((com.spend_meta ?? 0) > 0) {
    out.push({ key: "meta-cut", title: "Cut Meta spend by 30%", summary: "Move money out of the channel closest to saturation.", owner: "cmo", role: "Marketing lead", kind: "spend", levers: [{ lever_id: "spend.channel.meta", delta: -round5k((com.spend_meta ?? 0) * 0.3) }], lead_days: 7, reversibility: "free", depends_on: "meta-test", attribution: { method: "geo_holdout", note: "The geo-holdout from the earlier test gives the control: regions kept at old spend versus regions cut." } });
    out.push({ key: "meta-test", title: "Run a Meta geo-holdout test", summary: "Pause Meta in a few regions to measure what it really adds before moving real money.", owner: "cmo", role: "Marketing lead", kind: "test", levers: [], lead_days: 14, reversibility: "free", attribution: { method: "geo_holdout", note: "Matched regions with and without Meta; the gap is the channel's true contribution." } });
  }
  if (com.utilization_pct != null && com.utilization_pct < 80)
    out.push({
      key: "utilization",
      title: "Raise billable utilization by 5 points",
      summary: "Re-plan staffing and bench time so more paid hours are billed.",
      owner: "coo",
      role: "Operations lead",
      kind: "soft",
      levers: [],
      lead_days: 30,
      reversibility: "free",
      attribution: { method: "none", note: "No clean control exists; the effect is judged against the trend and this assumption." },
      assumption: { text: "Share of the freed capacity that actually gets billed", value: 40, unit: "%", min: 10, max: 80, step: 5 },
    });
  return out;
}

const trailing = (c: CompanyState) => c.months.filter((m) => m.revenue != null && m.direct_cost != null && m.opex != null).slice(-12);

/** Net 12-month gain, spread of the estimate, and cost for a candidate. Hard candidates come from the board's own model. */
async function evaluate(company: CompanyState, cands: Cand[]) {
  const assumptions = resolveAssumptions(company);
  const p = buildParams(assumptions, company);
  const hard = cands.filter((x) => x.kind === "hire" || x.kind === "spend");
  const opts: OptionSpec[] = hard.map((x) => ({ option_id: x.key, title: x.title, summary: x.summary, proposed_by: [x.owner], levers: x.levers }));
  const q = hard.length ? await quantify({ session_id: "plan", assumptions, options: opts, includeOptimum: false, company }) : null;
  const byKey = new Map<string, QuantOption>((q?.options ?? []).map((o) => [o.option_id, o]));
  const months = trailing(company);
  const rev12 = months.reduce((t, m) => t + m.revenue!, 0);
  const gp12 = months.reduce((t, m) => t + m.revenue! - m.direct_cost!, 0);
  const margin = rev12 ? gp12 / rev12 : 0.35;
  const out = new Map<string, { benefit: Estimate; cost: number; p_pos: number; payback: number | null; levers: PlanInitiative["levers"]; feasible: boolean }>();
  const prov = (ref: string, label: string): Estimate["prov"] => ({ kind: "derived", ref: `plan.${ref}`, label, detail: "Derived from your last twelve months and the editable assumption shown on the initiative" });
  for (const x of cands) {
    if (x.kind === "soft") {
      const util = company.commercial.utilization_pct ?? 70;
      const share = (x.assumption?.value ?? 40) / 100;
      const p50 = rev12 * (5 / Math.max(10, util)) * margin * share;
      out.set(x.key, { benefit: { p50, p10: p50 * 0.3, p90: p50 * 1.7, unit: "EGP", prov: prov(x.key, x.title) }, cost: 0, p_pos: 0.7, payback: 2, levers: [{ lever_id: "utilization", label: "Billable utilization", delta: "+5 pts" }], feasible: true });
    } else if (x.kind === "test") {
      out.set(x.key, { benefit: { p50: 0, p10: 0, p90: 0, unit: "EGP", prov: prov(x.key, x.title) }, cost: 25_000, p_pos: 1, payback: null, levers: [{ lever_id: "test", label: "Geo-holdout", delta: "one month, a few regions" }], feasible: true });
    } else {
      const o = byKey.get(x.key);
      if (!o) continue;
      out.set(x.key, { benefit: o.uplift, cost: o.incremental_cost, p_pos: o.p_positive, payback: paybackMonths(o.plan, p), levers: describeLevers(p, o.plan), feasible: o.feasible });
    }
  }
  // The test's value is information: a share of what the cut it unlocks is worth.
  const cut = out.get("meta-cut");
  const test = out.get("meta-test");
  if (cut && test) test.benefit = { ...test.benefit, p50: Math.max(0, cut.benefit.p50) * 0.15, p10: 0, p90: Math.max(0, cut.benefit.p90) * 0.2 };
  return { out, p };
}

function paybackMonths(plan: Plan, p: ModelParams): number | null {
  const d = pointDraw(p);
  const base = simulatePlan(currentPlan(p), p, d);
  const sim = simulatePlan(plan, p, d);
  const gain = sim.path.map((c, i) => c - base.path[i]);
  if (gain.every((g) => g >= 0)) return 0;
  const low = gain.indexOf(Math.min(...gain));
  const after = gain.findIndex((g, i) => i >= low && g >= 0);
  return after >= 0 ? after + 1 : null;
}

function quarterStart(base: Date, q: number) {
  return new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 3 * (q - 1), 1));
}
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Share of the standalone estimate still earned when the initiative starts in quarter q (lead time eats into the year). */
const scale = (q: number, leadDays: number) => {
  const f = (qq: number) => Math.max(0, 12 - 3 * (qq - 1) - leadDays / 30) / 12;
  return f(1) > 0 ? f(q) / f(1) : 0;
};
const spendShare = (q: number) => Math.max(0, 12 - 3 * (q - 1)) / 12;

type Eval = Awaited<ReturnType<typeof evaluate>>;

async function select(company: CompanyState, cands: Cand[], ev: Eval, opts: { firstQuarter: number; fixed: PlanInitiative[] }) {
  const p = ev.p;
  const floor = p.floor;
  const headroom = Math.max(0, p.cash0 - floor);
  const eligible: Cand[] = [];
  const considered: StandingPlan["considered"] = [];
  const fixedKeys = new Set(opts.fixed.map((f) => f.key));
  const fixedGroups = new Set(cands.filter((c) => fixedKeys.has(c.key) && c.exclusive).map((c) => c.exclusive));
  for (const x of cands) {
    if (fixedKeys.has(x.key)) continue;
    const e = ev.out.get(x.key);
    if (!e) continue;
    if (x.exclusive && fixedGroups.has(x.exclusive)) {
      considered.push({ key: x.key, title: x.title, reason: "Already covered by an approved initiative in the same group." });
      continue;
    }
    if (x.kind !== "test" && e.benefit.p50 <= 0) considered.push({ key: x.key, title: x.title, reason: "Not worth doing: its expected gain is not positive after its own cost." });
    else if (x.kind !== "test" && e.p_pos < 0.6) considered.push({ key: x.key, title: x.title, reason: `Beats today's plan in only ${Math.round(e.p_pos * 100)}% of simulations (needs 60%).` });
    else if (!e.feasible) considered.push({ key: x.key, title: x.title, reason: "Would breach the cash floor or the outbound capacity limit." });
    else eligible.push(x);
  }
  // a test only matters if the move it unlocks is eligible
  const keep = eligible.filter((x) => !(x.key === "meta-test" && !eligible.some((y) => y.key === "meta-cut")));
  if (eligible.length !== keep.length) considered.push({ key: "meta-test", title: "Run a Meta geo-holdout test", reason: "The move it would unlock is not worth doing." });
  const items = keep.filter((x) => !(x.depends_on && !keep.some((y) => y.key === x.depends_on) && !fixedKeys.has(x.depends_on)));

  const qs = [1, 2, 3, 4].filter((q) => q >= opts.firstQuarter);
  const capQ = () => 0.3 * headroom; // kEGP an initiative batch may add per quarter
  const live = opts.fixed.filter((f) => f.status !== "dropped" && f.status !== "reversed");
  const committedCost = (upTo: number) => live.filter((f) => f.quarter <= upTo).reduce((t, f) => t + f.cost, 0); // EGP already committed
  const committedIn = (q: number) => live.filter((f) => f.quarter === q).reduce((t, f) => t + f.cost, 0);
  const cumCap = (q: number) => Math.max(0, p.cash0 * 1000 + p.baseNet * 1000 * 3 * q - floor * 1000) * 0.6;

  const kk = (v: number) => (Math.abs(v) < 1e-9 ? "0" : Number((v / 1000).toFixed(6)).toString());
  const v = (i: number, q: number) => `x${i}q${q}`;
  const obj = items.flatMap((x, i) => qs.map((q) => `${(ev.out.get(x.key)!.benefit.p50 * scale(q, x.lead_days)) >= 0 ? "+" : "-"} ${kk(Math.abs(ev.out.get(x.key)!.benefit.p50 * scale(q, x.lead_days)))} ${v(i, q)}`));
  let nCons = 0;
  const cons: string[] = [];
  const add = (name: string, expr: string, rhs: string) => (cons.push(` ${name}: ${expr} ${rhs}`), nCons++);
  items.forEach((x, i) => add(`once${i}`, qs.map((q) => `+ ${v(i, q)}`).join(" "), "<= 1"));
  const groups = new Map<string, number[]>();
  items.forEach((x, i) => x.exclusive && groups.set(x.exclusive, [...(groups.get(x.exclusive) ?? []), i]));
  groups.forEach((idx, g) => add(`excl_${g}`, idx.flatMap((i) => qs.map((q) => `+ ${v(i, q)}`)).join(" "), "<= 1"));
  qs.forEach((q) => {
    add(`conc${q}`, items.map((_, i) => `+ ${v(i, q)}`).join(" "), `<= ${Math.max(0, 2 - live.filter((f) => f.quarter === q).length)}`);
    const spend = items.map((x, i) => `+ ${kk(ev.out.get(x.key)!.cost * spendShare(q))} ${v(i, q)}`).join(" ");
    add(`cap${q}`, spend, `<= ${kk(Math.max(0, capQ() * 1000 - committedIn(q)))}`);
    const cum = items.flatMap((x, i) => qs.filter((qq) => qq <= q).map((qq) => `+ ${kk(ev.out.get(x.key)!.cost * spendShare(qq))} ${v(i, qq)}`)).join(" ");
    add(`cum${q}`, cum, `<= ${kk(Math.max(0, cumCap(q) - committedCost(q)))}`);
  });
  items.forEach((x, i) => {
    if (!x.depends_on) return;
    const d = items.findIndex((y) => y.key === x.depends_on);
    qs.forEach((q) => {
      const earlier = d >= 0 ? qs.filter((qq) => qq < q).map((qq) => ` - ${v(d, qq)}`).join("") : "";
      add(`prec${i}q${q}`, `${v(i, q)}${earlier}`, "<= 0");
    });
  });

  const picked = new Map<string, number>();
  let status = "Optimal";
  let runtime = 0;
  if (items.length) {
    const lp = `Maximize\n obj: ${obj.join(" ") || "0 x0q1"}\nSubject To\n${cons.join("\n")}\nBinary\n ${items.flatMap((_, i) => qs.map((q) => v(i, q))).join(" ")}\nEnd\n`;
    const t0 = performance.now();
    const r = (await getHighs()).solve(lp, { mip_rel_gap: 1e-4, time_limit: 10, output_flag: false });
    runtime = Math.round(performance.now() - t0);
    status = r.Status;
    items.forEach((x, i) => qs.forEach((q) => (r.Columns[v(i, q)]?.Primal ?? 0) > 0.5 && picked.set(x.key, q)));
  }
  for (const x of items) if (!picked.has(x.key)) considered.push({ key: x.key, title: x.title, reason: "Not selected: another initiative uses the same cash or slot with a better return." });
  return { items, picked, considered, status, runtime, variables: items.length * qs.length, constraints: nCons, qs, capQ };
}

function build(company: CompanyState, cands: Cand[], ev: Eval, sel: Awaited<ReturnType<typeof select>>, base: Date, fixed: PlanInitiative[]): PlanInitiative[] {
  const made = cands
    .filter((x) => sel.picked.has(x.key))
    .map((x): PlanInitiative => {
      const e = ev.out.get(x.key)!;
      const q = sel.picked.get(x.key)!;
      const s = scale(q, x.lead_days);
      const sc = (n: number) => n * s;
      const tier: Tier = x.kind === "soft" || x.kind === "test" ? "directional" : e.p_pos >= 0.8 ? "recommended" : "directional";
      return {
        id: `ini-${x.key}`,
        key: x.key,
        title: x.title,
        summary: x.summary,
        owner_agent: x.owner,
        owner_role: x.role,
        kind: x.kind,
        quarter: q,
        start_date: iso(quarterStart(base, q)),
        levers: e.levers,
        cost: e.cost * spendShare(q),
        benefit: { ...e.benefit, p10: sc(e.benefit.p10), p50: sc(e.benefit.p50), p90: sc(e.benefit.p90) },
        payback_months: e.payback,
        lead_days: x.lead_days,
        reversibility: x.reversibility,
        p_positive: e.p_pos,
        tier,
        depends_on: x.depends_on,
        attribution: x.attribution,
        assumption: x.assumption,
        status: "planned",
      };
    });
  return [...fixed, ...made].sort((a, b) => a.quarter - b.quarter || b.benefit.p50 - a.benefit.p50);
}

function goalOf(company: CompanyState, all: PlanInitiative[]): StandingPlan["goal"] {
  const inis = all.filter((i) => i.status !== "dropped" && i.status !== "reversed");
  const m = trailing(company);
  const baseline = m.reduce((t, x) => t + x.revenue! - x.direct_cost! - x.opex!, 0);
  const sum = (f: (i: PlanInitiative) => number) => inis.reduce((t, i) => t + f(i), 0);
  const weak = inis.some((i) => i.tier !== "recommended");
  return {
    metric: "Operating profit, next 12 months",
    baseline,
    target: baseline + sum((i) => i.benefit.p50),
    target_low: baseline + sum((i) => i.benefit.p10),
    tier: !inis.length ? "needs_input" : weak ? "directional" : "recommended",
    tier_reason: !inis.length ? "No initiative cleared the bar, so there is nothing to commit to." : weak ? "Some initiatives rest on assumptions you can edit or on a test, so the target is a range, not a promise." : "Every initiative beat today's plan in at least 80% of simulations.",
    owner: "Chair",
  };
}

export async function generatePlan(company: CompanyState): Promise<StandingPlan> {
  const base = new Date();
  const start = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1));
  const cands = candidates(company);
  const ev = await evaluate(company, cands);
  const sel = await select(company, cands, ev, { firstQuarter: 1, fixed: [] });
  const inis = build(company, cands, ev, sel, start, []);
  const now = new Date().toISOString();
  return {
    id: `plan-${now.slice(0, 10)}`,
    created_at: now,
    updated_at: now,
    goal: goalOf(company, inis),
    quarters: [1, 2, 3, 4].map((q) => ({ q, label: `Q${q}`, start: iso(quarterStart(start, q)), status: "proposed" as const, spend_cap: Math.round(sel.capQ() * 1000), initiative_ids: inis.filter((i) => i.quarter === q).map((i) => i.id) })),
    initiatives: inis,
    considered: sel.considered,
    solver: { name: SOLVER_NAME, status: sel.status, gap_note: "binary selection solved to a 0.01% gap", variables: sel.variables, constraints: sel.constraints, runtime_ms: sel.runtime },
    changelog: [{ at: now, kind: "created", text: `Plan created: ${inis.length} initiatives across ${new Set(inis.map((i) => i.quarter)).size} quarters, chosen by HiGHS under a spend cap, the cash floor, two starts a quarter, lead times and precedence.` }],
  };
}

/** Cadence trigger: re-forecast monthly without touching commitments. */
export async function reforecast(company: CompanyState, plan: StandingPlan): Promise<StandingPlan> {
  const cands = candidates(company).filter((x) => plan.initiatives.some((i) => i.key === x.key));
  const withEdits = cands.map((x) => ({ ...x, assumption: plan.initiatives.find((i) => i.key === x.key)?.assumption ?? x.assumption }));
  const ev = await evaluate(company, withEdits);
  const before = plan.initiatives.reduce((t, i) => t + i.benefit.p50, 0);
  const initiatives = plan.initiatives.map((i) => {
    const e = ev.out.get(i.key);
    return e ? { ...i, latest_benefit_p50: e.benefit.p50 * scale(i.quarter, i.lead_days) } : i;
  });
  const after = initiatives.reduce((t, i) => t + (i.latest_benefit_p50 ?? i.benefit.p50), 0);
  const pct = before ? ((after - before) / Math.abs(before)) * 100 : 0;
  const locked = plan.quarters.filter((q) => q.status === "locked").map((q) => q.label).join(", ");
  const note: PlanChange = { at: new Date().toISOString(), kind: "cadence", text: `Monthly re-forecast on the latest numbers: expected gain moved ${pct >= 0 ? "+" : "−"}${Math.abs(pct).toFixed(1)}% (EGP ${Math.round(before).toLocaleString("en-US")} to EGP ${Math.round(after).toLocaleString("en-US")}). No commitments changed${locked ? `; ${locked} stays locked` : ""}.` };
  return { ...plan, initiatives, changelog: [note, ...plan.changelog] };
}

/** Quarter-boundary trigger: re-plan only the quarters that are not locked. */
export async function replan(company: CompanyState, plan: StandingPlan): Promise<StandingPlan> {
  const lockedQ = plan.quarters.filter((q) => q.status !== "proposed").map((q) => q.q);
  const firstOpen = Math.max(0, ...lockedQ) + 1;
  if (firstOpen > 4) throw new Error("all_locked");
  const fixed = plan.initiatives.filter((i) => i.quarter < firstOpen || i.status !== "planned");
  const cands = candidates(company);
  const ev = await evaluate(company, cands);
  const sel = await select(company, cands, ev, { firstQuarter: firstOpen, fixed });
  const startBase = new Date(plan.quarters[0].start + "T00:00:00Z");
  const inis = build(company, cands, ev, sel, startBase, fixed);
  const was = new Set(plan.initiatives.filter((i) => i.quarter >= firstOpen && i.status === "planned").map((i) => i.key));
  const now = new Set(inis.filter((i) => i.quarter >= firstOpen && i.status === "planned").map((i) => i.key));
  const at = new Date().toISOString();
  const log: PlanChange[] = [];
  for (const k of now) if (!was.has(k)) log.push({ at, kind: "replan", text: `Added "${inis.find((i) => i.key === k)!.title}" to Q${inis.find((i) => i.key === k)!.quarter}: it now clears the bar on the latest numbers.` });
  for (const k of was) if (!now.has(k)) log.push({ at, kind: "replan", text: `Dropped "${plan.initiatives.find((i) => i.key === k)!.title}": the latest numbers no longer support it.` });
  for (const k of now) if (was.has(k)) {
    const a = plan.initiatives.find((i) => i.key === k)!;
    const b = inis.find((i) => i.key === k)!;
    if (a.quarter !== b.quarter) log.push({ at, kind: "replan", text: `Moved "${b.title}" from Q${a.quarter} to Q${b.quarter}.` });
  }
  if (!log.length) log.push({ at, kind: "replan", text: `Formal re-plan of Q${firstOpen} onward: no changes. The same initiatives still win on the latest numbers.` });
  return {
    ...plan,
    goal: goalOf(company, inis),
    initiatives: inis,
    quarters: plan.quarters.map((q) => ({ ...q, initiative_ids: inis.filter((i) => i.quarter === q.q).map((i) => i.id) })),
    considered: sel.considered,
    solver: { ...plan.solver, status: sel.status, variables: sel.variables, constraints: sel.constraints, runtime_ms: sel.runtime },
    changelog: [...log, ...plan.changelog],
  };
}

const TEMPLATES: Record<PlanInitiative["kind"], { level: TrackedAction["level"]; text: string; day: number }[]> = {
  hire: [
    { level: "weekly", text: "Open the requisition and agree the salary band", day: 7 },
    { level: "weekly", text: "Shortlist and interview candidates", day: 21 },
    { level: "monthly", text: "Offer accepted and start date confirmed", day: 35 },
    { level: "monthly", text: "Onboard and set ramp targets with the new hire", day: 60 },
    { level: "monthly", text: "Review ramp against the plan", day: 85 },
  ],
  spend: [
    { level: "weekly", text: "Set the new budget in the ad or outreach account", day: 7 },
    { level: "weekly", text: "Check leads and cost per lead against the prediction", day: 14 },
    { level: "monthly", text: "Month-end review: result against the predicted range", day: 35 },
    { level: "monthly", text: "Decide to hold, scale or revert", day: 85 },
  ],
  test: [
    { level: "weekly", text: "Choose the holdout regions and the success measure", day: 7 },
    { level: "weekly", text: "Launch the test", day: 14 },
    { level: "monthly", text: "Read the result and update the Meta assumption", day: 45 },
  ],
  soft: [
    { level: "weekly", text: "Agree a utilization target for each team", day: 7 },
    { level: "weekly", text: "Review bench time and next-month staffing", day: 14 },
    { level: "monthly", text: "Month-end utilization check against the assumption", day: 35 },
    { level: "monthly", text: "Decide whether the assumption held", day: 85 },
  ],
};

/** Approving a quarter locks it, and generates the ledger entries and the monthly and weekly actions. */
export function approveQuarter(plan: StandingPlan, q: number): { plan: StandingPlan; actions: TrackedAction[]; ledger: LedgerEntry[] } {
  const quarter = plan.quarters.find((x) => x.q === q);
  if (!quarter) throw new Error("not_found");
  const now = new Date().toISOString();
  const actions: TrackedAction[] = [];
  const ledger: LedgerEntry[] = [];
  const initiatives = plan.initiatives.map((i) => {
    if (i.quarter !== q || i.status !== "planned") return i;
    const start = new Date(i.start_date + "T00:00:00Z").getTime();
    TEMPLATES[i.kind].forEach((t, n) =>
      actions.push({ id: `act-${i.id}-${n + 1}`, session_id: plan.id, decision_id: `plan-${i.id}`, initiative_id: i.id, level: t.level, title: `${quarter.label} · ${i.title}`, text: t.text, owner: i.owner_role, due: iso(new Date(start + t.day * 86_400_000)), status: "todo", created_at: now, updated_at: now }),
    );
    ledger.push({ id: `plan-${i.id}`, title: i.title, decision_class: i.kind === "hire" ? "headcount" : i.kind === "soft" ? "capacity" : "budget_allocation", committed_at: now, approver: "Owner / CEO", predicted: i.benefit, realized: null, status: "tracking", months_elapsed: 0, source: "plan", initiative_id: i.id, attribution: i.attribution.method });
    return { ...i, status: "approved" as const, ledger_id: `plan-${i.id}` };
  });
  const change: PlanChange = { at: now, kind: "approved", text: `${quarter.label} approved and locked: ${initiatives.filter((i) => i.quarter === q).length} initiatives, ${actions.length} monthly and weekly actions generated. It changes only by a recorded exception.` };
  return { plan: { ...plan, initiatives, quarters: plan.quarters.map((x) => (x.q === q ? { ...x, status: "locked" as const } : x)), changelog: [change, ...plan.changelog] }, actions, ledger };
}

/** Candidates ranked for the Recommendations tab, with the same numbers and eligibility rules the plan uses. */
export async function rankCandidates(company: CompanyState) {
  const cands = candidates(company);
  const ev = await evaluate(company, cands);
  return cands
    .map((x) => {
      const e = ev.out.get(x.key);
      if (!e) return null;
      const eligible = x.kind === "test" ? true : e.benefit.p50 > 0 && e.p_pos >= 0.6 && e.feasible;
      const reason = x.kind !== "test" && e.benefit.p50 <= 0 ? "Its expected gain is not positive after its own cost." : x.kind !== "test" && e.p_pos < 0.6 ? `Beats today's plan in only ${Math.round(e.p_pos * 100)}% of simulations.` : !e.feasible ? "Would breach the cash floor or outbound capacity." : "";
      const tier: Tier = x.kind === "soft" || x.kind === "test" ? "directional" : e.p_pos >= 0.8 ? "recommended" : "directional";
      return { key: x.key, title: x.title, summary: x.summary, kind: x.kind, owner: x.owner, lead_days: x.lead_days, reversibility: x.reversibility, depends_on: x.depends_on, exclusive: x.exclusive, benefit: e.benefit, cost: e.cost, payback: e.payback, p_pos: e.p_pos, tier, eligible, reason };
    })
    .filter((r): r is NonNullable<typeof r> => !!r);
}

/** Put one candidate into the earliest open quarter (from Recommendations). Its prerequisite goes in first if needed. */
export async function addInitiative(company: CompanyState, plan: StandingPlan, key: string): Promise<StandingPlan> {
  const cands = candidates(company);
  const x = cands.find((c) => c.key === key);
  if (!x) throw new Error("unknown");
  const active = plan.initiatives.filter((i) => i.status !== "dropped" && i.status !== "reversed");
  if (active.some((i) => i.key === key)) throw new Error("already_in_plan");
  if (x.exclusive && active.some((i) => cands.find((c) => c.key === i.key)?.exclusive === x.exclusive)) throw new Error("conflict");
  const open = plan.quarters.filter((q) => q.status === "proposed").map((q) => q.q);
  if (!open.length) throw new Error("all_locked");
  const ev = await evaluate(company, cands);
  const picked = new Map<string, number>();
  const dep = x.depends_on && !plan.initiatives.some((i) => i.key === x.depends_on && i.status !== "dropped") ? x.depends_on : null;
  if (dep) {
    if (open.length < 2) throw new Error("no_room_for_prerequisite");
    picked.set(dep, open[0]);
    picked.set(key, open[1]);
  } else picked.set(key, open[0]);
  const fakeSel = { picked } as Awaited<ReturnType<typeof select>>;
  const added = build(company, cands, ev, fakeSel, new Date(plan.quarters[0].start + "T00:00:00Z"), []);
  const kept = plan.initiatives.filter((i) => !picked.has(i.key));
  const inis = [...kept, ...added].sort((a, b) => a.quarter - b.quarter || b.benefit.p50 - a.benefit.p50);
  const at = new Date().toISOString();
  return {
    ...plan,
    goal: goalOf(company, inis),
    initiatives: inis,
    quarters: plan.quarters.map((q) => ({ ...q, initiative_ids: inis.filter((i) => i.quarter === q.q).map((i) => i.id) })),
    considered: plan.considered.filter((c) => !picked.has(c.key)),
    changelog: [{ at, kind: "edit", text: `Added "${x.title}" to Q${picked.get(key)} from Recommendations${dep ? `, after its prerequisite in Q${picked.get(dep)}` : ""}.` }, ...plan.changelog],
  };
}

/** The CEO drops an initiative from an open quarter; the open quarters are re-run without it. */
export async function dropInitiative(company: CompanyState, plan: StandingPlan, id: string, reason: string): Promise<StandingPlan> {
  const ini = plan.initiatives.find((i) => i.id === id);
  if (!ini) throw new Error("not_found");
  const quarter = plan.quarters.find((q) => q.q === ini.quarter);
  if (quarter?.status !== "proposed") throw new Error("locked");
  const marked = { ...plan, initiatives: plan.initiatives.map((i) => (i.id === id ? { ...i, status: "dropped" as const } : i)) };
  const rerun = await replan(company, marked).catch(() => marked);
  const at = new Date().toISOString();
  return { ...rerun, changelog: [{ at, kind: "edit", text: `You dropped "${ini.title}"${reason ? `: ${reason}` : ""}. The open quarters were re-run without it.` }, ...rerun.changelog] };
}
