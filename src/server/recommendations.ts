/**
 * The Recommendations tab: what the board would do now, without being asked.
 * Three sources, one ranking:
 *  - decisions the board's model quantifies from the company's own numbers (plan candidates)
 *  - monitoring rules that fired (the cockpit's system-raised items)
 *  - abstentions: decision classes the board refuses to answer yet, with what would fix it
 * Ranked by value at stake inside three horizons (act now, this quarter, watch). Dismissed items
 * stay hidden for 90 days and their reason feeds the company's "already ruled out" list.
 */
import type { Estimate, Recommendation, Tier } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import { fmtMoney, fmtDate } from "@/lib/utils";
import { deriveSnapshot } from "./analytics";
import { rankCandidates } from "./plan/engine";
import type { Dismissal } from "./store";

const TIER: Record<Tier, string> = { recommended: "Recommended", directional: "Directional", needs_input: "Needs input", abstain: "Abstain" };
const DISMISS_DAYS = 90;

/** What each rule saw, and what the board would do about it, in plain words. */
const RULE_WHY: Record<string, string> = {
  "q-budget": "Revenue came in below plan last month. The growth budget is the fastest lever you control, so the board would start there: where to move spend, and whether to hire.",
  "q-margin": "Gross margin has slid for three months. The board would check pricing and delivery cost before it eats into cash.",
  "q-util": "Billable utilization is below 65%, so you are paying for capacity you don't bill. The board would look at staffing, bench time and pricing.",
  "q-concentration": "One client is close to 30% of revenue. Losing them would hit both profit and cash, so the board would look at how to spread the risk.",
  "q-interval": "Last month's revenue fell outside the range its own trend predicted. Something changed, and the board would find out what before the forecast is trusted again.",
};

export async function buildRecommendations(company: CompanyState, dismissed: Dismissal[], inPlan: Set<string>) {
  const snap = deriveSnapshot(company);
  const now = new Date().toISOString();
  const hidden = new Set(dismissed.filter((d) => Date.now() - Date.parse(d.at) < DISMISS_DAYS * 86_400_000).map((d) => d.key));
  const out: Recommendation[] = [];

  const ranked = await rankCandidates(company);
  const groupsInPlan = new Set(ranked.filter((c) => inPlan.has(c.key) && c.exclusive).map((c) => c.exclusive));
  for (const c of ranked) {
    if (c.kind === "test") continue; // a test is a means, it appears with the move it unlocks
    const key = `cand:${c.key}`;
    if (hidden.has(key)) continue;
    const effort = `${c.lead_days}-day lead · ${c.reversibility === "free" ? "reversible" : "costly to reverse"}`;
    const horizon: Recommendation["horizon"] = !c.eligible ? "watch" : c.tier === "recommended" && c.lead_days <= 30 ? "now" : "quarter";
    out.push({
      key,
      kind: "decision",
      title: c.title,
      why: c.eligible ? c.summary : `${c.summary} Not yet: ${c.reason.charAt(0).toLowerCase()}${c.reason.slice(1)}`,
      horizon,
      value_at_stake: c.benefit,
      tier: c.eligible ? c.tier : "directional",
      effort,
      rank_reason: `${fmtMoney(c.benefit.p50, { sign: true })} expected · ${TIER[c.tier]} · ${effort}`,
      source: `Quantified ${fmtDate(now, { month: "short", day: "numeric" })} by the board's model from your numbers`,
      raised_at: now,
      outcome: { net_gain: c.benefit, cost: c.cost, payback_months: c.cost > 0 ? c.payback : null, objective: "Operating profit, next 12 months" },
      question: `Should we ${c.title.charAt(0).toLowerCase()}${c.title.slice(1)}?`,
      can_add_to_plan: c.eligible && !inPlan.has(c.key) && !(c.exclusive && groupsInPlan.has(c.exclusive)),
      if_ignored: c.eligible && c.benefit.p50 > 0 ? `Doing nothing leaves about ${fmtMoney(c.benefit.p50)} of operating profit on the table over 12 months.` : undefined,
    });
  }

  for (const a of snap.alerts) {
    const key = `rule:${a.id}`;
    if (hidden.has(key)) continue;
    const horizon: Recommendation["horizon"] = a.tier === "recommended" ? "now" : a.tier === "directional" ? "quarter" : "watch";
    out.push({
      key,
      kind: "rule",
      title: a.title,
      why: RULE_WHY[a.id] ?? (a.source === "system" ? "A monitoring rule fired on your latest numbers. The board can quantify the response." : "A standing question for this quarter."),
      horizon,
      value_at_stake: a.value_at_stake,
      tier: a.tier,
      effort: "a board session",
      rank_reason: `${fmtMoney(a.value_at_stake.p50)} at stake · ${TIER[a.tier]}`,
      source: a.trigger ? `Raised ${fmtDate(a.opened_at, { month: "short", day: "numeric" })} by the rule: ${a.trigger.replace(/^Rule: /, "").toLowerCase()}` : `Opened ${fmtDate(a.opened_at, { month: "short", day: "numeric" })}`,
      raised_at: a.opened_at,
      question: a.title,
      if_ignored: `If nothing changes, about ${fmtMoney(a.value_at_stake.p50)} is at stake over the next 12 months (${fmtMoney(a.value_at_stake.p10)} to ${fmtMoney(a.value_at_stake.p90)}).`,
    });
  }

  for (const cls of snap.data_health.classes.filter((c) => c.tier === "needs_input")) {
    const key = `abstain:${cls.decision_class}`;
    if (hidden.has(key)) continue;
    const fix = snap.data_health.remediation[0];
    out.push({
      key,
      kind: "abstention",
      title: `The board won't answer ${cls.label.toLowerCase()} questions yet`,
      why: "It would have to guess, so it abstains. One missing input stands between this and a quantified answer.",
      horizon: "watch",
      value_at_stake: null,
      tier: "needs_input",
      effort: fix ? fix.effort : "a few minutes",
      rank_reason: "Insufficient evidence",
      source: "The Quant Analyst's abstention rule (insufficient evidence)",
      raised_at: now,
      fix: { title: fix ? fix.title : "Add the missing data", href: "/app/data-health" },
    });
  }

  const order = { now: 0, quarter: 1, watch: 2 };
  const v = (e: Estimate | null) => e?.p50 ?? -Infinity;
  out.sort((a, b) => order[a.horizon] - order[b.horizon] || (a.kind === "abstention" ? 1 : 0) - (b.kind === "abstention" ? 1 : 0) || v(b.value_at_stake) - v(a.value_at_stake));
  return { items: out, dismissed: dismissed.slice(0, 20) };
}
