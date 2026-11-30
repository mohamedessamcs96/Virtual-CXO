/**
 * State briefing (spec §8.1 phase 2): a compact digest built by code from the company's
 * snapshot. Also the source of metric facts for the groundedness checker.
 */
import type { Assumption } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import type { Snapshot } from "../analytics";
import type { Fact } from "./groundedness";

/** The fixed metric vocabulary agents may cite. Values come from each company's snapshot. */
export const METRIC_IDS = [
  "revenue.month.latest",
  "revenue.t12m",
  "revenue_vs_plan",
  "revenue_vs_trend",
  "gross_margin_pct.latest",
  "gross_margin_change_3m",
  "gross_profit.t12m",
  "opex.month.latest",
  "cash_balance.latest",
  "cash_cover_months",
  "net_cash_flow.avg3m",
  "cash_floor",
  "spend.channel.meta",
  "spend.channel.google",
  "spend.channel.outbound",
  "spend.marketing.total",
  "leads.month",
  "cost_per_lead",
  "headcount.sales",
  "rep_cost",
  "win_rate",
  "coverage.pipeline",
  "headcount.total",
  "utilization",
  "concentration.top1",
] as const;

export function metricFacts(snap: Snapshot): Fact[] {
  return snap.metrics.map((m) => ({ value: m.value, kind: m.kind, prov: { kind: "metric", ref: m.id, label: m.label, snapshot: snap.snapshot_version } }));
}

export function assumptionFacts(assumptions: Assumption[]): Fact[] {
  return assumptions.map((a) => ({
    value: a.value,
    kind: a.unit === "%" ? "pct" : a.unit === "months" ? "months" : a.unit.includes("/mo") || a.unit.length === 3 ? "money" : "count",
    prov: { kind: "assumption", ref: a.id, label: a.text, detail: `${a.source.replace("_", " ")} · confidence ${a.confidence}` },
  }));
}

/** Structural numerals that appear in plain language (horizon, windows, dates). */
export function structuralFacts(horizon: number): Fact[] {
  const s = (value: number, label: string): Fact => ({ value, kind: "count", prov: { kind: "derived", ref: "session.structure", label } });
  const year = new Date().getUTCFullYear();
  return [s(horizon, "Decision horizon in months"), s(year, "Calendar year"), s(year + 1, "Calendar year"), s(1, "Count"), s(2, "Count"), s(3, "Count"), s(4, "Count"), ...[3, 6, 9, 12, 24].map((m) => s(m, "Reporting window in months"))];
}

export function briefingDigest(c: CompanyState, snap: Snapshot, assumptions: Assumption[]) {
  const objective = { gross_profit_12m: "maximize 12-month operating profit (after the cost of the plan itself)", revenue_growth: "grow revenue within the cash floor", cash_preservation: "preserve cash" }[c.objective.objective];
  return [
    `Company: ${c.profile.name}, ${c.profile.industry}, ${c.profile.size_band} people, ${c.profile.country}. Currency ${c.profile.currency}. KPI snapshot ${snap.snapshot_version}.`,
    `Objective: ${objective}. Hard constraints: cash floor${c.objective.max_headcount ? `, maximum headcount ${c.objective.max_headcount}` : ""}${c.objective.no_borrowing ? ", owner rule no borrowing" : ""}.`,
    ...(c.business
      ? [
          `How the business works (CEO's answers, no numbers): ${[
            c.business.pricing_model && `charges by ${c.business.pricing_model.toLowerCase()}`,
            c.business.collection_days && `clients pay in ${c.business.collection_days}`,
            c.business.growth_stage && `stage: ${c.business.growth_stage.toLowerCase()}`,
            c.business.seasonality && c.business.seasonality.toLowerCase(),
            c.business.constraints?.length && `pain points: ${c.business.constraints.join(", ").toLowerCase()}`,
            c.business.ruled_out && `already ruled out: ${c.business.ruled_out}`,
          ].filter(Boolean).join("; ")}.`,
        ]
      : []),
    "Metrics (id in brackets):",
    ...snap.metrics.map((m) => `- ${m.label} [${m.id}]: ${m.display}`),
    snap.risk_flags.length ? `Open risk flags: ${snap.risk_flags.map((f) => f.title).join("; ")}.` : "No open risk flags.",
    "Open assumptions:",
    ...assumptions.map((a) => `- ${a.text} [${a.id}]: ${a.value} ${a.unit} (${a.source}, confidence ${a.confidence})`),
  ].join("\n");
}

/** Metric labels an advisor owns: what it visibly reviews while it works. */
export function focusFor(agent: string, snap: Snapshot) {
  return snap.metrics.filter((m) => m.owner === agent).map((m) => m.label);
}
