/**
 * Board session state machine (spec §8). Phases and transitions are code; agents fill
 * schema-validated slots. Domain proposals run in parallel and in isolation.
 */
import type { AgentId, Assumption, DecisionPackage, Provenance, SessionEventType, SessionPhase, Tier } from "@/lib/types";
import { fmtMoney } from "@/lib/utils";
import type { CompanyState } from "@/lib/company";
import { buildParams, coverToday, currentPlan, incrementalCost, pointDraw, resolveAssumptions, simulatePlan } from "../quant/model";
import { deriveSnapshot, type Snapshot } from "../analytics";
import { quantify, type OptionSpec, type ParamDispute, type QuantResult } from "../quant/quantify";
import type { ExtraConstraint } from "../quant/milp";
import { companies, sessions, type SessionRecord } from "../store";
import { AGENT_PHASE_EFFORT, runAgent } from "./runtime";
import { assumptionFacts, briefingDigest, focusFor, metricFacts, structuralFacts } from "./briefing";
import { checkGroundedness, groundedToString, type Fact } from "./groundedness";
import { ArbitrationSchema, ChallengeSchema, DebateSchema, FrameSchema, OWNERSHIP, ProposalSchema, SCRIPTED, systemPrompt, type Arbitration, type Challenge } from "./agents";
import { llmEnabled, MODEL, scriptedReason } from "./llm";
import { sleep } from "@/lib/utils";

type Emit = (type: SessionEventType, phase: SessionPhase, payload: Record<string, unknown>) => void;

export type QuantInputs = {
  options: OptionSpec[];
  constraints: ExtraConstraint[];
  widen: ParamDispute[];
  challenge: Challenge;
  arbitration: Arbitration;
  notes: string[];
  constraints_added: string[];
  omissions: string[];
};

const CONSTRAINT_LABEL: Record<ExtraConstraint["kind"], (v: number) => string> = {
  cap_total_spend_increase: (v) => `total monthly spend increase ≤ ${fmtMoney(v * 1000)}`,
  max_new_hires: (v) => `new sales hires ≤ ${v}`,
  min_meta_spend: (v) => `Meta spend ≥ ${fmtMoney(v * 1000)}/mo`,
  protect_cash_end: (v) => `cash at month 12 ≥ ${fmtMoney(v * 1000)}`,
  objective_floor: (v) => `objective ≥ ${v}`,
};

function toConstraint(c: { kind: string; value: number }): ExtraConstraint | null {
  if (c.kind === "cap_total_spend_increase" || c.kind === "min_meta_spend") return { kind: c.kind, value: Math.max(0, c.value) / 1000 };
  if (c.kind === "max_new_hires") return { kind: "max_new_hires", value: Math.max(0, Math.round(c.value)) };
  return null;
}

// ---------------------------------------------------------------------------
// Facts registry and results table
// ---------------------------------------------------------------------------

function quantFacts(q: QuantResult): Fact[] {
  const facts: Fact[] = [];
  for (const o of q.options) {
    const e = (v: number, kind: Fact["kind"], prov: Provenance) => facts.push({ value: v, kind, prov });
    e(o.uplift.p50, "money", o.uplift.prov);
    e(o.uplift.p10, "money", { ...o.uplift.prov, label: `${o.uplift.prov.label} (P10)` });
    e(o.uplift.p90, "money", { ...o.uplift.prov, label: `${o.uplift.prov.label} (P90)` });
    e(o.runway_delta.p50, "months", o.runway_delta.prov);
    if (o.roi) e(o.roi.p50, "ratio", o.roi.prov);
    e(Math.round(o.p_positive * 100), "pct", { kind: "simulation", ref: `${q.program_id}.${o.option_id}.p_positive`, label: `Chance ${o.title} beats today's plan` });
    e(o.incremental_cost, "money", { kind: "derived", ref: `${q.program_id}.${o.option_id}.cost`, label: "Incremental 12-month cost" });
    for (const [ch, x] of Object.entries(o.plan.spend)) e(x * 1000, "money", { kind: "solver", ref: `${q.program_id}.${o.option_id}.spend.${ch}`, label: `${ch} spend per month in this plan` });
    o.levers.forEach((l) => {
      const m = l.delta.match(/([\d.]+)([KM])/);
      if (m) e(Number(m[1]) * (m[2] === "M" ? 1e6 : 1e3), "money", { kind: "solver", ref: `${q.program_id}.${o.option_id}.${l.lever_id}`, label: `${l.label} change` });
    });
    e(o.plan.hires, "count", { kind: "solver", ref: `${q.program_id}.${o.option_id}.hires`, label: "New sales hires in this plan" });
  }
  for (const f of q.frontier) {
    facts.push({ value: f.profit, kind: "money", prov: { kind: "solver", ref: `${q.program_id}.frontier.${f.name}`, label: `${f.name}: 12-month profit` } });
    facts.push({ value: Math.round(f.growth_pct), kind: "pct", prov: { kind: "solver", ref: `${q.program_id}.frontier.${f.name}.growth`, label: `${f.name}: revenue growth` } });
    facts.push({ value: f.runway_months, kind: "months", prov: { kind: "solver", ref: `${q.program_id}.frontier.${f.name}.runway`, label: `${f.name}: runway at month 12` } });
  }
  facts.push({ value: q.solver.draws, kind: "count", prov: { kind: "derived", ref: `${q.program_id}.draws`, label: "Monte Carlo draws" } });
  return facts;
}

function resultsTable(q: QuantResult) {
  const k = (n: number) => fmtMoney(n, { sign: true });
  return q.options
    .map(
      (o) =>
        `- [${o.option_id}] ${o.title} | levers: ${o.levers.map((l) => `${l.label} ${l.delta}`).join(", ")} | 12m operating profit gain (net of the plan's cost): median ${k(o.uplift.p50)} (P10 ${k(o.uplift.p10)}, P90 ${k(o.uplift.p90)}) | chance it beats today's plan: ${Math.round(o.p_positive * 100)}% | ROI: ${o.roi ? `${o.roi.p50.toFixed(2)}×` : "n/a (no net new cost)"} | ${o.feasible ? "feasible" : "INFEASIBLE"}${o.solve.binding.length ? ` | binding: ${o.solve.binding.join(", ")}` : ""}`,
    )
    .join("\n");
}

// ---------------------------------------------------------------------------
// Package
// ---------------------------------------------------------------------------

function computeTier(q: QuantResult, challenge: Challenge): { tier: Tier; reason: string } {
  const feasible = q.options.filter((o) => o.feasible);
  const lead = feasible[0];
  if (!lead) return { tier: "needs_input", reason: "No option satisfies the hard constraints. The infeasible pair is reported on each option." };
  if (lead.uplift.p50 <= 0) return { tier: "needs_input", reason: "No option is expected to beat today's plan under the current assumptions. Consider a small test first." };
  const unresolved = challenge.findings.some((f) => f.material && !f.covered_by_reversal_trigger);
  if (unresolved) return { tier: "needs_input", reason: "The Challenger raised a material objection that no reversal trigger covers." };
  const second = feasible[1];
  if (lead.p_positive < 0.8)
    return { tier: "directional", reason: `The leading option beats today's plan in ${Math.round(lead.p_positive * 100)}% of simulations (Recommended requires 80%). Options are compared, not ranked.` };
  if (second && (lead.uplift.p50 - second.uplift.p50) / lead.uplift.p50 < 0.04)
    return { tier: "directional", reason: "The top two options are within 4% on expected profit. The choice depends on the trade-off, not the numbers." };
  return {
    tier: "recommended",
    reason: `Quality gates passed · leading option beats today's plan in ${Math.round(lead.p_positive * 100)}% of ${q.solver.draws.toLocaleString()} simulations · no unresolved material objection.`,
  };
}

/** The CEO-facing decision card, computed from the same point-estimate model the solver uses. */
function buildCard(lead: QuantResult["options"][number], assumptions: Assumption[], company: CompanyState, recommendation: string, ranked: boolean): NonNullable<DecisionPackage["card"]> {
  const p = buildParams(assumptions, company);
  const d = pointDraw(p);
  const base = simulatePlan(currentPlan(p), p, d);
  const plan = simulatePlan(lead.plan, p, d);
  const months = company.months.filter((m) => m.revenue != null && m.direct_cost != null && m.opex != null).slice(-12);
  const rev12 = months.reduce((t, m) => t + m.revenue!, 0);
  const op12 = months.reduce((t, m) => t + m.revenue! - m.direct_cost! - m.opex!, 0);
  const cost = incrementalCost(lead.plan, p) * 1000;
  const net = lead.uplift.p50;
  const revGain = (net + cost) / Math.max(0.05, p.grossMargin);
  const rev1 = rev12 + revGain;
  const op1 = op12 + net;
  const hc = company.commercial.headcount;
  const cash0 = (company.months.filter((m) => m.cash != null).at(-1)?.cash ?? 0);
  // Cumulative net gain by month = plan cash minus do-nothing cash
  const gain = plan.path.map((c, i) => c - base.path[i]);
  let payback: number | null = null;
  if (gain.every((g) => g >= 0)) payback = 0;
  else {
    const low = gain.indexOf(Math.min(...gain));
    const after = gain.findIndex((g, i) => i >= low && g >= 0);
    payback = after >= 0 ? after + 1 : null;
  }
  const warning =
    net <= 0
      ? "In the expected case this plan does not pay for itself. It is shown for comparison, not as a recommendation."
      : lead.p_positive < 0.8
        ? `It beats today's plan in ${Math.round(lead.p_positive * 100)}% of simulations, below the 80% bar for a firm recommendation.`
        : undefined;
  return {
    headline: ranked ? recommendation.split(". Expected")[0].replace(/\.$/, "") : "The board could not rank one option. Here is the leading one, with its risks.",
    kpis: [
      { id: "revenue", label: "Revenue, 12 months", unit: "money", before: rev12, after: rev1 },
      { id: "op_profit", label: "Operating profit, 12 months", unit: "money", before: op12, after: op1 },
      { id: "op_margin", label: "Operating margin", unit: "pct", before: (op12 / Math.max(1, rev12)) * 100, after: (op1 / Math.max(1, rev1)) * 100 },
      { id: "cash", label: "Cash at month 12", unit: "money", before: base.cashEnd * 1000, after: plan.cashEnd * 1000 },
      ...(hc != null ? [{ id: "headcount", label: "Headcount", unit: "count" as const, before: hc, after: hc + lead.plan.hires }] : []),
    ],
    net_value: lead.uplift,
    incremental_cost: cost,
    roi: lead.roi,
    payback_months: payback,
    cover_today: coverToday(p),
    paths: [{ month: 0, do_nothing: cash0, plan: cash0 }, ...plan.path.map((c, i) => ({ month: i + 1, do_nothing: base.path[i] * 1000, plan: c * 1000 }))],
    warning,
  };
}

export function buildPackage(rec: SessionRecord, q: QuantResult, inputs: QuantInputs, assumptions: Assumption[], rationaleText: string, llmStats: DecisionPackage["llm"], company: CompanyState, snapshot: Snapshot): DecisionPackage {
  const s = rec.session;
  const { tier, reason } = computeTier(q, inputs.challenge);
  const feasible = q.options.filter((o) => o.feasible);
  const lead = feasible[0] ?? q.options[0];
  const facts = [...metricFacts(snapshot), ...assumptionFacts(assumptions), ...structuralFacts(s.horizon_months), ...quantFacts(q)];
  const snap = snapshot.snapshot_version;
  const cur = company.profile.currency || "EGP";
  const metric = (id: string) => snapshot.metrics.find((m) => m.id === id);
  const leads = metric("leads.month");
  const outboundNow = company.commercial.spend_outbound ?? 0;
  const outboundPlan = lead.plan.spend.outbound * 1000;
  const extraShare = outboundNow > 0 ? Math.max(0, outboundPlan - outboundNow) / Math.max(1, metric("spend.marketing.total")?.value ?? 1) : 0;
  const leadsTarget = leads ? Math.round(leads.value * (1 + 0.6 * extraShare)) : null;
  if (leadsTarget) facts.push({ value: leadsTarget, kind: "count", prov: { kind: "derived", ref: "trigger.leads", label: "Qualified leads the plan needs per month" } });
  const rationale = checkGroundedness(rationaleText, facts);
  const failure = checkGroundedness(inputs.arbitration.failure_scenario, facts);

  const recommendation =
    tier === "recommended"
      ? `${lead.title}: ${lead.levers.map((l) => `${l.label} ${l.delta}`).join(", ")}. Expected 12-month operating profit gain of ${fmtMoney(lead.uplift.p50, { sign: true })}, with a ${Math.round(lead.p_positive * 100)}% chance of beating today's plan.`
      : `No single ranked recommendation. ${lead.title} leads on expected profit, but the evidence is not strong enough to rank it.`;

  const base = Date.now();
  const due = [6, 9, 13, 41].map((d) => new Date(base + d * 86_400_000).toISOString().slice(0, 10));
  return {
    id: `pkg-${s.id}`,
    session_id: s.id,
    question: s.question,
    decision_class: "budget_allocation",
    tier,
    tier_reason: reason,
    snapshot_version: snap,
    program_id: q.program_id,
    recommendation,
    recommended_option_id: lead.option_id,
    options: q.options.map((o, i) => ({
      option_id: o.option_id,
      title: o.title,
      summary: o.summary,
      proposed_by: o.proposed_by as AgentId[],
      profit_impact: o.uplift,
      roi: o.roi,
      runway_delta: o.runway_delta,
      levers: o.levers,
      rank: i + 1,
      feasible: o.feasible,
      infeasible_reason: o.infeasible_reason,
      p_positive: o.p_positive,
      binding: o.solve.binding,
    })),
    frontier: q.frontier,
    tradeoff_statement:
      q.frontier.length === 3
        ? `Balanced earns ${fmtMoney(q.frontier[1].profit, { sign: true })} over 12 months. Push Growth trades ${fmtMoney(Math.max(0, q.frontier[1].profit - q.frontier[2].profit))} of that profit for about ${Math.max(0, Math.round(q.frontier[2].growth_pct - q.frontier[1].growth_pct))} more points of revenue growth. Protect Cash adds no net spend or hires.`
        : "Only one plan is feasible under the current constraints.",
    assumptions,
    failure_scenario: {
      text: groundedToString(failure) || "Outbound cannot convert the extra budget into meetings.",
      trigger: leadsTarget ? `Qualified leads below ${leadsTarget} a month within 60 days` : "Revenue below its trend for two consecutive months",
      prov: leadsTarget
        ? { kind: "derived", ref: "trigger.leads", label: "Qualified leads the plan needs per month", detail: `Today's ${leads!.display} a month scaled by the plan's extra outbound spend` }
        : { kind: "metric", ref: "revenue.month.latest", label: "Monthly revenue vs trend", snapshot: snap },
    },
    challenger: inputs.challenge.findings.map((f) => ({ kind: f.kind, text: groundedToString(checkGroundedness(f.text, facts)) || f.kind, resolved: !f.material || f.covered_by_reversal_trigger })),
    steps: inputs.arbitration.steps.slice(0, 4).map((st, i) => ({ text: groundedToString(checkGroundedness(st.text, facts)) || st.text.replace(/\d/g, ""), owner: st.owner_role, due: due[i] })),
    watch: [
      leads && leadsTarget
        ? { metric: "Qualified leads / month", current: leads.display, trigger: `< ${leadsTarget} within 60 days → revert outbound budget`, prov: { kind: "metric", ref: "leads.month", label: leads.label, snapshot: snap }, metric_id: "leads.month", value: leads.value, threshold: leadsTarget, direction: "below" as const, action: "revert" as const, kind: "count" as const }
        : { metric: "Revenue / month", current: metric("revenue.month.latest")!.display, trigger: "Below trend two months running → reconvene the board", prov: { kind: "metric", ref: "revenue.month.latest", label: metric("revenue.month.latest")!.label, snapshot: snap }, metric_id: "revenue.month.latest", value: metric("revenue.month.latest")!.value, threshold: metric("revenue.month.latest")!.value * 0.95, direction: "below" as const, action: "reconvene" as const, kind: "money" as const },
      metric("cost_per_lead")
        ? { metric: "Cost per qualified lead", current: metric("cost_per_lead")!.display, trigger: "Up more than 25% over two months → reconvene the board", prov: { kind: "metric", ref: "cost_per_lead", label: metric("cost_per_lead")!.label, snapshot: snap }, metric_id: "cost_per_lead", value: metric("cost_per_lead")!.value, threshold: metric("cost_per_lead")!.value * 1.25, direction: "above" as const, action: "reconvene" as const, kind: "money" as const }
        : { metric: "Gross margin", current: metric("gross_margin_pct.latest")!.display, trigger: "Down more than 2 points → reconvene the board", prov: { kind: "metric", ref: "gross_margin_pct.latest", label: metric("gross_margin_pct.latest")!.label, snapshot: snap }, metric_id: "gross_margin_pct.latest", value: metric("gross_margin_pct.latest")!.value, threshold: metric("gross_margin_pct.latest")!.value - 2, direction: "below" as const, action: "reconvene" as const, kind: "pct" as const },
      { metric: "Cash balance", current: metric("cash_balance.latest")!.display, trigger: company.objective.cash_floor ? `Within ${fmtMoney(company.objective.cash_floor * 0.2, { currency: cur })} of the floor → freeze new hires` : "Falls two months running → freeze new hires", prov: { kind: "metric", ref: "cash_balance.latest", label: metric("cash_balance.latest")!.label, snapshot: snap }, metric_id: "cash_balance.latest", value: metric("cash_balance.latest")!.value, threshold: company.objective.cash_floor ? company.objective.cash_floor * 1.2 : metric("cash_balance.latest")!.value * 0.85, direction: "below" as const, action: "freeze" as const, kind: "money" as const },
    ],
    omissions: inputs.omissions,
    card: buildCard(lead, assumptions, company, recommendation, tier === "recommended"),
    computed_at: new Date().toISOString(),
    solver: q.solver,
    rationale,
    groundedness: {
      numerals: rationale.numerals + failure.numerals,
      resolved: rationale.resolved + failure.resolved,
      stripped: [...rationale.stripped, ...failure.stripped],
    },
    llm: llmStats,
    shadow_prices: feasible[0]?.solve.shadow,
    tornado: q.tornado,
    constraints_added: inputs.constraints_added,
    qualitative_notes: inputs.notes,
    program_object: q.program_object,
  };
}

// ---------------------------------------------------------------------------
// Session run
// ---------------------------------------------------------------------------

export async function runSession(id: string) {
  // One runner per session across all instances (stream connect and after() can both trigger).
  if (sessions.isRunning(id)) return;
  if (!(await sessions.claim(id))) return;
  const rec = await sessions.get(id);
  if (!rec || rec.session.status === "complete" || rec.session.status === "abstained") {
    await sessions.release(id);
    return;
  }
  sessions.markRunning(id, true, rec);
  rec.session.status = "running";
  rec.events = [];
  let seq = 0;
  const emit: Emit = (type, phase, payload) => sessions.emit(id, { type, session_id: id, phase, seq: ++seq, payload });
  const live = llmEnabled();
  const stats = { calls: 0, input_tokens: 0, output_tokens: 0 };
  const fallbacks: string[] = [];
  let lastLlmError = "";
  const call = async <T,>(agent: AgentId, phase: SessionPhase, schema: Parameters<typeof runAgent>[0]["schema"], user: string, scripted: () => T): Promise<{ data: T; ok: boolean; error?: string }> => {
    const r = await runAgent({ agent, system: systemPrompt(agent), user, schema, effort: AGENT_PHASE_EFFORT[phase], scripted, live });
    stats.calls += r.usage ? 1 : 0;
    stats.input_tokens += r.usage?.input_tokens ?? 0;
    stats.output_tokens += r.usage?.output_tokens ?? 0;
    if (live && !r.ok) {
      fallbacks.push(agent);
      lastLlmError = r.error ?? "";
    }
    return r as { data: T; ok: boolean; error?: string };
  };

  try {
    const s = rec.session;
    const company = await companies.get(rec.tenant);
    if (!company) throw new Error("Company state not found. Complete onboarding first.");
    const snapshot = deriveSnapshot(company);
    const assumptions = resolveAssumptions(company, rec.overrides);
    const digest = briefingDigest(company, snapshot, assumptions);
    const facts = [...metricFacts(snapshot), ...assumptionFacts(assumptions), ...structuralFacts(s.horizon_months)];
    const ctx = { metric: (mid: string) => snapshot.metrics.find((m) => m.id === mid) };
    // Demo mode: scripted text arrives instantly, so pace it to show the board at work.
    const pace = (ms: number) => (live ? Promise.resolve() : sleep(ms));
    const domain = s.participants.filter((p) => !["chair", "quant", "challenger"].includes(p));
    const omissions: string[] = [];

    emit("session.opened", "convene", { question: s.question, participants: ["chair", ...domain, "quant", "challenger"], depth: s.depth, snapshot_version: snapshot.snapshot_version, llm: live ? MODEL : "scripted" });

    // Quality gates (spec §6.3, §11.3): a failing gate blocks recommendations. The board abstains and says what to fix.
    const failed = snapshot.data_health.gates.filter((g) => g.status === "fail");
    if (failed.length) {
      emit("phase.changed", "convene", { status: "Checking the data quality gates" });
      emit("agent.thinking", "convene", { agent: "quant", status: "Checking the data quality gates", focus: failed.map((g) => g.label) });
      await pace(900);
      emit("session.abstained", "convene", {
        agent: "quant",
        reason: "quality_gates_failed",
        text: `The data fails ${failed.length === 1 ? "a quality gate" : "quality gates"} (${failed.map((g) => g.label.toLowerCase()).join(", ")}), so the board won't give advice on numbers it can't trust.`,
        needs: failed.map((g) => g.fix ?? `${g.label}: ${g.observed}`),
      });
      rec.session.status = "abstained";
      await sessions.save(rec);
      return;
    }

    // 1. Convene and frame
    emit("phase.changed", "convene", { status: "The Chair is framing the question" });
    emit("agent.thinking", "convene", { agent: "chair", status: "Classifying the decision", focus: ["The question", "Your objective", "Hard constraints"] });
    await pace(1400);
    const frame = await call("chair", "convene", FrameSchema, `CEO question: """${s.question}"""\nHorizon: ${s.horizon_months} months.\n\nBriefing:\n${digest}\n\nClassify the decision and frame it. Only budget_allocation and headcount decisions over channel spend and sales hiring can be quantified in this version; anything else needs missing_inputs.`, () => SCRIPTED.frame(s.question));
    const fr = frame.data as ReturnType<typeof SCRIPTED.frame>;
    emit("agent.position", "convene", { agent: "chair", stance: "frame", text: groundedToString(checkGroundedness(fr.framing, facts)), decision_class: fr.decision_class });

    if (!["budget_allocation", "headcount"].includes(fr.decision_class)) {
      emit("phase.changed", "quantification", { status: "The analyst is checking whether this can be quantified" });
      emit("session.abstained", "quantification", {
        agent: "quant",
        reason: "insufficient_evidence",
        text: `This is classified as ${fr.decision_class.replace("_", " ")}. The quantitative core has no identified model or data for it, so the board won't guess.`,
        needs: fr.missing_inputs.length ? fr.missing_inputs : ["Data describing the decision's demand, costs and constraints"],
      });
      rec.session.status = "abstained";
      await sessions.save(rec);
      return;
    }

    // 2. State briefing (code)
    emit("phase.changed", "briefing", { status: "Building the state briefing from the KPI snapshot" });
    emit("agent.position", "briefing", {
      agent: "system",
      stance: "briefing",
      text: `State briefing compiled by code from snapshot ${snapshot.snapshot_version}: ${snapshot.metrics.length} metrics, ${assumptions.length} open assumptions.`,
      digest: [
        ...snapshot.metrics.filter((m) => ["revenue.month.latest", "gross_margin_pct.latest", "cash_balance.latest", "cash_cover_months", "spend.marketing.total", "headcount.sales"].includes(m.id)).map((m) => `${m.label}: ${m.display}`),
        ...snapshot.risk_flags.map((f) => `Risk: ${f.title}`),
      ],
    });

    // 3. Independent proposals, parallel and isolated
    emit("phase.changed", "proposals", { status: `${domain.length} executives are drafting proposals independently. None can see the others.` });
    domain.forEach((a) => emit("agent.thinking", "proposals", { agent: a, status: "Reviewing its part of the briefing", focus: focusFor(a, snapshot) }));
    const proposals = await Promise.all(
      domain.map(async (a) => {
        const [r] = await Promise.all([call(a, "proposals", ProposalSchema, `CEO question: """${s.question}"""\n\nBriefing:\n${digest}\n\nGive your independent position.`, () => SCRIPTED.proposal(a, ctx)), pace(2600 + domain.indexOf(a) * 900)]);
        return { agent: a, ...r };
      }),
    );
    const options: OptionSpec[] = [];
    const constraints: ExtraConstraint[] = [];
    const constraintsAdded: string[] = [];
    for (const p of proposals) {
      const d = p.data as ReturnType<typeof SCRIPTED.proposal>;
      if (!p.ok) omissions.push(`${p.agent.toUpperCase()} dropped from the session: ${p.error}`);
      const owned = OWNERSHIP[p.agent] ?? [];
      // Claims whose text has an ungrounded numeral are stripped (spec §7.3).
      const claims = d.claims.filter((c) => checkGroundedness(c.text, facts).stripped.length === 0);
      const stripped = d.claims.length - claims.length;
      d.options.slice(0, 2).forEach((o, i) => {
        const levers = o.levers.filter((l) => owned.includes(l.lever_id));
        if (levers.length < o.levers.length) omissions.push(`${p.agent.toUpperCase()} proposed a lever it doesn't own; it was removed from "${o.title}".`);
        if (!levers.length) return;
        if (d.claims.length && stripped > d.claims.length / 3) {
          omissions.push(`${p.agent.toUpperCase()} option "${o.title}" rejected: more than a third of its claims were unsupported.`);
          return;
        }
        options.push({ option_id: `${p.agent}-${i + 1}`, title: o.title, summary: o.rationale, proposed_by: [p.agent], levers });
      });
      const c = d.constraint ? toConstraint(d.constraint) : null;
      if (c) {
        constraints.push(c);
        constraintsAdded.push(`${p.agent.toUpperCase()}: ${CONSTRAINT_LABEL[c.kind](c.value)}`);
      }
      const position = checkGroundedness(d.position, facts);
      emit("agent.position", "proposals", {
        agent: p.agent,
        stance: d.stance,
        option: d.options[0]?.title ?? null,
        text: groundedToString(position) || "(Position removed: it contained numbers the data does not support.)",
        stripped: position.stripped.length,
        claims: claims.map((c) => ({ text: c.text, ref: c.metric_ref })),
        constraint: c ? { kind: "hard", expr: CONSTRAINT_LABEL[c.kind](c.value) } : null,
      });
    }

    // 4. Quantification (code only)
    emit("phase.changed", "quantification", { status: "The analyst is compiling every option into one mathematical program" });
    emit("agent.thinking", "quantification", { agent: "quant", status: "Compiling the program object", focus: options.map((o) => o.title) });
    await pace(1200);
    let q = await quantify({ session_id: id, assumptions, options, constraints, company });
    emit("program.compiled", "quantification", { program_id: q.program_id, class: "budget_allocation", variables: q.solver.variables, constraints: q.solver.constraints, horizon: `${s.horizon_months} periods · month` });
    emit("solver.started", "quantification", { solver: q.solver.name, program_id: q.program_id });
    const toLive = (qr: QuantResult, provisional: boolean) =>
      qr.options.map((o) => ({ option_id: o.option_id, title: o.title, proposed_by: o.proposed_by, profit_impact: o.uplift, runway_delta: o.runway_delta, provisional, feasible: o.feasible }));
    emit("solver.result", "quantification", { agent: "quant", gap_pct: q.solver.gap_pct, options: toLive(q, true) });
    emit("simulation.result", "quantification", { draws: q.solver.draws, seed: q.solver.seed, runtime_ms: q.solver.runtime_ms, text: `Monte Carlo: ${q.solver.draws.toLocaleString()} paired draws over response curves, ramp and capacity priors.` });

    // 5. Structured debate (one round at standard depth, two at deep)
    const rounds = s.depth === "deep" ? 2 : 1;
    const widen = new Set<ParamDispute>();
    const notes: string[] = [];
    for (let round = 1; round <= rounds; round++) {
      emit("phase.changed", "debate", { status: `Structured debate: round ${round} of ${rounds}` });
      const table = resultsTable(q);
      domain.forEach((a) => emit("agent.thinking", "debate", { agent: a, status: "Checking the quantified options", focus: q.options.map((o) => o.title) }));
      await pace(1800);
      const debate = await Promise.all(
        domain.map(async (a) => ({ agent: a, ...(await call(a, "debate", DebateSchema, `CEO question: """${s.question}"""\n\nBriefing:\n${digest}\n\nQuantified options from the Quant Analyst:\n${table}\n\nRaise at most one objection in a machine-readable form, or none. Option ids: ${q.options.map((o) => o.option_id).join(", ")}.`, () => SCRIPTED.debate(a, q.options.map((o) => o.option_id)))) })),
      );
      let changed = false;
      for (const d of debate) {
        const obj = (d.data as ReturnType<typeof SCRIPTED.debate>).objection;
        if (!obj) continue;
        let resolution = "Recorded as a qualitative note. It does not change the recommendation.";
        if (obj.form === "constraint" && obj.constraint) {
          const c = toConstraint(obj.constraint);
          if (c) {
            constraints.push(c);
            constraintsAdded.push(`${d.agent.toUpperCase()}: ${CONSTRAINT_LABEL[c.kind](c.value)}`);
            resolution = `Added as a hard constraint (${CONSTRAINT_LABEL[c.kind](c.value)}) and the program was re-solved.`;
            changed = true;
          }
        } else if (obj.form === "parameter" && obj.parameter) {
          widen.add(obj.parameter);
          resolution = "Both estimates now enter the Monte Carlo as a wider prior. The sensitivity output shows whether the dispute matters.";
          changed = true;
        } else if (obj.form === "missing_option" && obj.option) {
          const owned = OWNERSHIP[d.agent] ?? [];
          const levers = obj.option.levers.filter((l) => owned.includes(l.lever_id));
          if (levers.length) {
            options.push({ option_id: `${d.agent}-x${round}`, title: obj.option.title, summary: obj.option.rationale, proposed_by: [d.agent], levers });
            resolution = "The option was added and quantified alongside the others.";
            changed = true;
          }
        } else {
          notes.push(`${d.agent.toUpperCase()}: ${groundedToString(checkGroundedness(obj.text, facts))}`);
        }
        emit("agent.objection", "debate", { agent: d.agent, to: obj.to_option_id, form: obj.form, text: groundedToString(checkGroundedness(obj.text, facts)), resolution });
      }
      if (changed) {
        emit("phase.changed", "debate", { status: "Objections changed the program. The analyst is re-solving." });
        emit("agent.thinking", "debate", { agent: "quant", status: "Re-solving with added constraints and wider priors" });
        await pace(1500);
        q = await quantify({ session_id: id, assumptions, options, constraints, widen: [...widen], company });
        emit("solver.result", "debate", { agent: "quant", gap_pct: q.solver.gap_pct, options: toLive(q, false) });
      } else if (round === rounds) {
        emit("solver.result", "debate", { agent: "quant", gap_pct: q.solver.gap_pct, options: toLive(q, false) });
      }
    }

    // 6. Challenge
    emit("phase.changed", "challenge", { status: "The Challenger is attacking the leading option" });
    emit("agent.thinking", "challenge", { agent: "challenger", status: "Looking for the assumption that breaks the plan" });
    await pace(1800);
    const ch = await call("challenger", "challenge", ChallengeSchema, `CEO question: """${s.question}"""\n\nBriefing:\n${digest}\n\nQuantified options (ranked):\n${resultsTable(q)}\n\nAttack the leading option. One finding of each kind.`, () => SCRIPTED.challenge());
    const challenge = ch.data as Challenge;
    for (const f of challenge.findings) emit("challenger.finding", "challenge", { agent: "challenger", kind: f.kind, text: groundedToString(checkGroundedness(f.text, facts)), material: f.material });

    // 7. Arbitration: code ranks, the Chair explains
    emit("phase.changed", "arbitration", { status: "The Chair is arbitrating" });
    emit("agent.thinking", "arbitration", { agent: "chair", status: "Explaining the result in business terms" });
    const lead = q.options.find((o) => o.feasible) ?? q.options[0];
    await pace(1500);
    const arb = await call("chair", "arbitration", ArbitrationSchema, `CEO question: """${s.question}"""\n\nQuantified options, ranked by the solver (the ranking is final):\n${resultsTable(q)}\n\nThe recommended option is [${lead.option_id}] ${lead.title}.\nChallenger findings:\n${challenge.findings.map((f) => `- ${f.kind}: ${f.text}`).join("\n")}\n\nExplain the decision to the CEO. Copy any number exactly from the table above.`, () => SCRIPTED.arbitration());
    const arbitration = arb.data as Arbitration;

    const inputs: QuantInputs = { options, constraints, widen: [...widen], challenge, arbitration, notes, constraints_added: constraintsAdded, omissions };
    // Live only if at least one advisor actually answered; otherwise say plainly why the text is scripted.
    const anyLive = live && stats.calls > 0;
    const fellBack = live && fallbacks.length > 0;
    const llmStats = {
      mode: anyLive ? ("live" as const) : ("scripted" as const),
      model: anyLive ? MODEL : undefined,
      ...stats,
      note: !live
        ? `Agent text is scripted because ${scriptedReason()}. Every number still comes from the real solver and simulation.`
        : fellBack
          ? `${fallbacks.length} advisor ${fallbacks.length === 1 ? "turn" : "turns"} used scripted text because the model was unavailable (${lastLlmError}). Every number still comes from the real solver and simulation.`
          : undefined,
    };
    const pkg = buildPackage(rec, q, inputs, assumptions, arbitration.rationale, llmStats, company, snapshot);
    emit("arbitration.result", "arbitration", { agent: "chair", recommended_option_id: pkg.recommended_option_id, tier: pkg.tier, text: groundedToString(pkg.rationale!) });

    // 8. Package (groundedness gate)
    emit("phase.changed", "package", { status: "Running the groundedness check on every numeral" });
    rec.package = pkg;
    rec.quant_inputs = inputs as unknown as Record<string, unknown>;
    rec.session.status = "complete";
    rec.session.package_id = pkg.id;
    emit("package.ready", "package", { package_id: pkg.id, numerals: pkg.groundedness!.numerals, resolved: pkg.groundedness!.resolved, stripped: pkg.groundedness!.stripped.length, tier: pkg.tier });
    await sessions.save(rec);
  } catch (e) {
    emit("error", "package", { message: `The session failed: ${e instanceof Error ? e.message : String(e)}` });
    rec.session.status = "error";
    await sessions.save(rec);
  } finally {
    await sessions.save(rec).catch(() => {});
    sessions.markRunning(id, false);
    await sessions.release(id).catch(() => {});
  }
}

/** Assumption edit: re-run quantification with stored agent inputs (spec §12.3). */
export async function rerunWithOverrides(id: string, overrides: Record<string, number>) {
  const rec = await sessions.get(id);
  if (!rec?.quant_inputs || !rec.package) return null;
  const inputs = rec.quant_inputs as unknown as QuantInputs;
  rec.overrides = overrides;
  const company = await companies.get(rec.tenant);
  if (!company) return null;
  const snapshot = deriveSnapshot(company);
  const assumptions = resolveAssumptions(company, overrides);
  const q = await quantify({ session_id: id, assumptions, options: inputs.options, constraints: inputs.constraints, widen: inputs.widen, company });
  let rationale = inputs.arbitration.rationale;
  let llmStats = rec.package.llm;
  if (llmEnabled()) {
    const lead = q.options.find((o) => o.feasible) ?? q.options[0];
    const r = await runAgent({
      agent: "chair",
      system: systemPrompt("chair"),
      user: `The CEO changed an assumption and the program was re-solved.\nQuantified options, ranked (final):\n${resultsTable(q)}\n\nRecommended: [${lead.option_id}] ${lead.title}.\nExplain the decision to the CEO. Copy any number exactly from the table above.`,
      schema: ArbitrationSchema,
      effort: "low",
      scripted: () => SCRIPTED.arbitration(),
      live: true,
    });
    rationale = (r.data as Arbitration).rationale;
    if (llmStats && r.usage) llmStats = { ...llmStats, calls: llmStats.calls + 1, input_tokens: llmStats.input_tokens + r.usage.input_tokens, output_tokens: llmStats.output_tokens + r.usage.output_tokens };
  }
  const pkg = buildPackage(rec, q, inputs, assumptions, rationale, llmStats, company, snapshot);
  rec.package = pkg;
  await sessions.save(rec);
  return pkg;
}
