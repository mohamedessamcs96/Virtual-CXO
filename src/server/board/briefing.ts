/**
 * State briefing (spec §8.1 phase 2): a compact digest built by code from the KPI snapshot.
 * Also the source of metric facts for the groundedness checker and of the claim reference enum.
 */
import { TENANT } from "@/lib/mock/data";
import type { Assumption } from "@/lib/types";
import type { Fact, FactKind } from "./groundedness";

const snap = TENANT.snapshot_version;

type Metric = { id: string; label: string; value: number; kind: FactKind; display: string; owner: string };

export const METRICS: Metric[] = [
  { id: "revenue.month.2026-11", label: "Revenue, Nov 2026", value: 4_820_000, kind: "money", display: "EGP 4.82M", owner: "cso" },
  { id: "plan.revenue.2026-11", label: "Revenue plan, Nov 2026", value: 5_100_000, kind: "money", display: "EGP 5.10M", owner: "cfo" },
  { id: "revenue_vs_plan.2026-11", label: "Revenue vs plan, Nov 2026", value: -5.5, kind: "pct", display: "−5.5%", owner: "cso" },
  { id: "gross_margin_pct.month.2026-11", label: "Gross margin, Nov 2026", value: 38.2, kind: "pct", display: "38.2%", owner: "cfo" },
  { id: "gross_profit.t12m", label: "Gross profit, trailing 12 months", value: 21_900_000, kind: "money", display: "EGP 21.9M", owner: "cfo" },
  { id: "cash_balance.month.2026-11", label: "Cash balance, Nov close", value: 9_620_000, kind: "money", display: "EGP 9.62M", owner: "cfo" },
  { id: "cash_runway_months", label: "Cash runway", value: 7.4, kind: "months", display: "7.4 months", owner: "cfo" },
  { id: "cac.channel.meta", label: "Meta CAC, Nov 2026", value: 9_850, kind: "money", display: "EGP 9,850", owner: "cmo" },
  { id: "cac.channel.meta.change_2q", label: "Meta CAC change over two quarters", value: 38, kind: "pct", display: "+38%", owner: "cmo" },
  { id: "cac.blended", label: "Blended CAC, Nov 2026", value: 8_420, kind: "money", display: "EGP 8,420", owner: "cmo" },
  { id: "payback.channel.outbound", label: "Outbound CAC payback", value: 4.1, kind: "months", display: "4.1 months", owner: "cmo" },
  { id: "spend.channel.meta", label: "Meta spend per month", value: 150_000, kind: "money", display: "EGP 150K", owner: "cmo" },
  { id: "spend.channel.google", label: "Google spend per month", value: 85_000, kind: "money", display: "EGP 85K", owner: "cmo" },
  { id: "spend.channel.outbound", label: "Outbound programme spend per month", value: 60_000, kind: "money", display: "EGP 60K", owner: "cmo" },
  { id: "coverage.pipeline.q1", label: "Q1 pipeline coverage", value: 2.6, kind: "ratio", display: "2.6×", owner: "cso" },
  { id: "coverage.pipeline.target", label: "Pipeline coverage target", value: 3.0, kind: "ratio", display: "3.0×", owner: "cso" },
  { id: "win_rate.t6m", label: "Win rate, trailing 6 months", value: 21.5, kind: "pct", display: "21.5%", owner: "cso" },
  { id: "meetings.channel.outbound", label: "Outbound meetings booked, Nov 2026", value: 14, kind: "count", display: "14", owner: "cso" },
  { id: "headcount.sales", label: "Sales reps", value: 4, kind: "count", display: "4", owner: "cso" },
  { id: "headcount.total", label: "Total headcount", value: 46, kind: "count", display: "46", owner: "chro" },
  { id: "utilization.month.2026-11", label: "Billable utilization, Nov 2026", value: 63.8, kind: "pct", display: "63.8%", owner: "coo" },
  { id: "concentration.customer.top1", label: "Top-1 client share of revenue, T3M", value: 27.4, kind: "pct", display: "27.4%", owner: "risk" },
  { id: "time_to_hire.sales", label: "Time to hire, sales role", value: 45, kind: "count", display: "45 days", owner: "chro" },
];

export const METRIC_IDS = METRICS.map((m) => m.id) as [string, ...string[]];

export function metricFacts(): Fact[] {
  return METRICS.map((m) => ({ value: m.value, kind: m.kind, prov: { kind: "metric", ref: m.id, label: m.label, snapshot: snap } }));
}

export function assumptionFacts(assumptions: Assumption[]): Fact[] {
  return assumptions.map((a) => ({
    value: a.value,
    kind: a.unit === "%" ? "pct" : a.unit === "months" ? "months" : a.unit.startsWith("EGP") ? "money" : "count",
    prov: { kind: "assumption", ref: a.id, label: a.text, detail: `${a.source.replace("_", " ")} · confidence ${a.confidence}` },
  }));
}

/** Structural numerals that appear in plain language (horizon, phase counts, dates). */
export function structuralFacts(horizon: number): Fact[] {
  const s = (value: number, label: string): Fact => ({ value, kind: "count", prov: { kind: "derived", ref: "session.structure", label } });
  const windows = [3, 6, 9, 12, 24].map((m) => s(m, "Reporting window in months (KPI registry)"));
  return [s(horizon, "Decision horizon in months"), s(2026, "Calendar year"), s(2027, "Calendar year"), s(1, "Quarter / count"), s(2, "Count"), s(3, "Count"), s(4, "Count"), ...windows];
}

export function briefingDigest(assumptions: Assumption[]) {
  const lines = METRICS.map((m) => `- ${m.label} [${m.id}]: ${m.display}`);
  const asm = assumptions.map((a) => `- ${a.text} [${a.id}]: ${a.value} ${a.unit} (${a.source}, confidence ${a.confidence})`);
  return [
    `Company: ${TENANT.name}, ${TENANT.industry}, ${TENANT.headcount} people. Currency EGP. KPI snapshot ${snap}.`,
    "Objective: maximize 12-month gross profit. Hard constraints: cash floor, maximum headcount 55, owner rule no borrowing.",
    "Metrics (id in brackets):",
    ...lines,
    "Open assumptions:",
    ...asm,
  ].join("\n");
}
