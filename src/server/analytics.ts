/**
 * Metric layer (spec §5.3) and monitoring rules (§12.2), computed from the company's own state.
 * Forecasts are a linear trend with residual-based intervals (model ladder rung 1/2, §10.1),
 * labelled as such. Every value carries provenance back to the entered data.
 */
import type { CompanyState, MonthRow } from "@/lib/company";
import { periodLabel } from "@/lib/company";
import type { DataHealth, DriverNode, Estimate, KpiTile, Lever, Provenance, QueueItem, RiskFlag, Tier } from "@/lib/types";
import { fmtMoney } from "@/lib/utils";
import { cashCoverMonths, coverTarget as coverTargetFor, runwayMonths } from "@/lib/metrics";

export type Metric = { id: string; label: string; value: number; kind: "money" | "pct" | "ratio" | "months" | "count"; display: string; owner: string };

const complete = (m: MonthRow) => m.revenue != null && m.direct_cost != null && m.opex != null && m.cash != null;

export function snapshotVersion(c: CompanyState) {
  const months = c.months.filter(complete);
  const last = months.at(-1)?.period.replace("-", ".") ?? "none";
  let h = 0;
  for (const ch of c.updated_at) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `kpi-${last}-${(h % 9000) + 1000}`;
}

/** Least-squares trend + residual sd; forecast h steps with widening interval. */
export function trend(values: number[], h = 3) {
  const n = values.length;
  const xs = values.map((_, i) => i);
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = values.reduce((a, b) => a + b, 0) / n;
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1;
  const slope = xs.reduce((a, x, i) => a + (x - mx) * (values[i] - my), 0) / sxx;
  const icpt = my - slope * mx;
  const fitted = xs.map((x) => icpt + slope * x);
  const sd = Math.sqrt(values.reduce((a, v, i) => a + (v - fitted[i]) ** 2, 0) / Math.max(1, n - 2));
  const ahead = Array.from({ length: h }, (_, k) => {
    const x = n + k;
    const p50 = icpt + slope * x;
    const w = 1.28 * sd * Math.sqrt(1 + 1 / n + ((x - mx) ** 2) / sxx);
    return { p50, p10: p50 - w, p90: p50 + w };
  });
  return { fitted, ahead, sd, slope };
}

function nextPeriods(last: string, h: number) {
  const [y, m] = last.split("-").map(Number);
  return Array.from({ length: h }, (_, k) => {
    const d = new Date(Date.UTC(y, m + k, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
}

function series(months: MonthRow[], values: number[], h = 3): KpiTile["series"] {
  const t = trend(values, h);
  const rows: KpiTile["series"] = months.map((m, i) => ({ period: periodLabel(m.period), actual: values[i] }));
  const last = values.at(-1)!;
  rows[rows.length - 1] = { ...rows[rows.length - 1], forecast: last, p10: last, p90: last };
  nextPeriods(months.at(-1)!.period, h).forEach((p, k) => rows.push({ period: periodLabel(p), actual: null, forecast: t.ahead[k].p50, p10: t.ahead[k].p10, p90: t.ahead[k].p90 }));
  return rows;
}

export function deriveSnapshot(c: CompanyState) {
  const snap = snapshotVersion(c);
  const months = c.months.filter(complete);
  const rev = months.map((m) => m.revenue!);
  const dc = months.map((m) => m.direct_cost!);
  const opex = months.map((m) => m.opex!);
  const cash = months.map((m) => m.cash!);
  const gp = rev.map((r, i) => r - dc[i]);
  const margin = rev.map((r, i) => (r ? ((r - dc[i]) / r) * 100 : 0));
  const op = gp.map((g, i) => g - opex[i]);
  const n = months.length;
  const last = n - 1;
  const lastLabel = periodLabel(months[last].period);
  const avg3 = (arr: number[]) => arr.slice(-3).reduce((a, b) => a + b, 0) / Math.min(3, arr.length);
  const costs3 = avg3(rev.map((_, i) => dc[i] + opex[i]));
  const cover = cashCoverMonths(cash[last], costs3);
  const coverSeries = cash.map((cv, i) => cashCoverMonths(cv, Math.max(1, dc[i] + opex[i])));
  const prov = (ref: string, label: string, detail?: string, kind: Provenance["kind"] = "metric"): Provenance => ({ kind, ref, label, detail, snapshot: snap });
  const com = c.commercial;
  const cur = c.profile.currency || "EGP";

  // ---- KPIs ------------------------------------------------------------------
  const revTrend = trend(rev);
  const plan = c.objective.revenue_plan_monthly;
  const revRef = plan ?? revTrend.fitted[last];
  const marginTrend = trend(margin);
  const coverTrend = trend(coverSeries);
  // One definition each, read by every screen: cover = cash ÷ monthly total cost; runway = cash ÷ monthly burn (only when burning).
  const burn3 = -avg3(rev.map((_, i) => rev[i] - dc[i] - opex[i]));
  const runway = runwayMonths(cash[last], burn3);
  const coverTarget = coverTargetFor(c.objective.cash_floor, costs3);
  const est = (p50: number, unit: Estimate["unit"], p: Provenance, w = 0): Estimate => ({ p50, p10: p50 - w, p90: p50 + w, unit, prov: p });

  const kpis: KpiTile[] = [
    {
      id: "cash_runway_months",
      label: "Cash cover (months of cost)",
      value: est(cover, "months", prov("cash_cover_months", "Months of total cost your cash covers", `Cash at ${lastLabel} ÷ average monthly direct cost + opex (last 3 months)`, "derived"), Math.max(0.1, coverTrend.sd * 1.28)),
      target: coverTarget,
      delta_pct: n > 1 ? ((coverSeries[last] - coverSeries[last - 1]) / Math.max(0.01, coverSeries[last - 1])) * 100 : 0,
      direction: "higher_is_better",
      series: series(months, coverSeries),
      owner_agent: "cfo",
    },
    {
      id: "revenue_vs_plan",
      label: `Revenue · ${lastLabel}`,
      value: est(rev[last], "EGP", prov("revenue.month.latest", `Revenue, ${lastLabel}`, "As entered at onboarding")),
      target: revRef,
      target_label: plan ? "Plan" : "Trend",
      delta_pct: ((rev[last] - revRef) / Math.max(1, revRef)) * 100,
      direction: "higher_is_better",
      series: series(months, rev),
      owner_agent: "cso",
    },
    {
      id: "gross_margin_pct",
      label: "Gross margin",
      value: est(margin[last], "%", prov("gross_margin_pct.latest", `Gross margin, ${lastLabel}`, "(revenue − direct cost) ÷ revenue"), Math.max(0.2, marginTrend.sd * 1.28)),
      delta_pct: n > 1 ? margin[last] - margin[last - 1] : 0,
      direction: "higher_is_better",
      series: series(months, margin),
      owner_agent: "cfo",
    },
  ];

  // Fourth tile: true runway when burning cash, otherwise monthly operating profit.
  kpis.push(
    runway
      ? {
          id: "runway_months",
          label: "Cash runway at current burn",
          value: est(runway, "months", prov("runway_months", "Months until cash runs out at the current burn", `Cash at ${lastLabel} ÷ average monthly operating loss (last 3 months)`, "derived")),
          delta_pct: n > 1 && op[last - 1] < 0 ? ((runway - cash[last - 1] / -op[last - 1]) / Math.max(0.1, cash[last - 1] / -op[last - 1])) * 100 : 0,
          direction: "higher_is_better",
          series: series(months, op.map((o, i) => (o < 0 ? cash[i] / -o : 0))),
          owner_agent: "cfo",
        }
      : {
          id: "op_profit_month",
          label: `Operating profit · ${lastLabel}`,
          value: est(op[last], "EGP", prov("op_profit.month.latest", `Operating profit, ${lastLabel}`, "Revenue − direct cost − operating expense")),
          delta_pct: n > 1 ? ((op[last] - op[last - 1]) / Math.max(1, Math.abs(op[last - 1]))) * 100 : 0,
          direction: "higher_is_better",
          series: series(months, op),
          owner_agent: "cfo",
        },
  );

  // ---- monitoring rules → risk flags + system-raised decisions --------------------
  const flags: RiskFlag[] = [];
  const alerts: QueueItem[] = [];
  const at = new Date().toISOString();
  const marginDrop = n >= 4 ? margin[last - 3] - margin[last] : 0;
  const revGap = (rev[last] - revRef) / Math.max(1, revRef);
  const floorMonths = c.objective.cash_floor != null ? (cash[last] - c.objective.cash_floor) / Math.max(1, -avg3(op)) : Infinity;
  const totalSpend = (com.spend_meta ?? 0) + (com.spend_google ?? 0) + (com.spend_outbound ?? 0);
  const stake = (p50: number, ref: string, label: string): Estimate => ({ p50, p10: p50 * 0.5, p90: p50 * 1.6, unit: "EGP", prov: prov(ref, label, "Rough exposure over 12 months from the monitoring rule; the board quantifies it properly", "derived") });

  if (cover < coverTarget) flags.push({ id: "cover", title: `Cash cover under ${coverTarget.toFixed(1)} months`, detail: `Cash covers ${cover.toFixed(1)} months of total cost${runway ? `; at the current burn it lasts ${runway.toFixed(0)} months` : "; the business is not burning cash"}.`, severity: cover < coverTarget * 0.6 ? "high" : "medium", prov: prov("cash_cover_months", "Cash cover"), gap: { now: `${cover.toFixed(1)} months`, target: `${coverTarget.toFixed(1)} months`, difference: `${(coverTarget - cover).toFixed(1)} months short` }, action: { label: "Ask the board how to protect cash", question: "How do we get cash cover back above target without stalling growth?" } });
  if (avg3(op) < 0 && floorMonths < 9)
    flags.push({ id: "floor", title: "Cash floor within reach", detail: `At the recent burn, cash reaches your floor in about ${Math.max(0, floorMonths).toFixed(1)} months.`, severity: floorMonths < 4 ? "high" : "medium", prov: prov("cash_balance.latest", "Cash balance"), gap: { now: fmtMoney(cash[last], { currency: cur }), target: `above ${fmtMoney(c.objective.cash_floor ?? 0, { currency: cur })}`, difference: `${Math.max(0, floorMonths).toFixed(1)} months of headroom` }, action: { label: "Test a cash plan in the Scenario Lab", href: "/app/scenario-lab" } });
  if (marginDrop > 1.5) flags.push({ id: "margin", title: "Gross margin slipping", detail: `Down ${marginDrop.toFixed(1)} points over 3 months.`, severity: marginDrop > 3 ? "high" : "medium", prov: prov("gross_margin_change_3m", "Gross margin change, 3 months"), gap: { now: `${margin[last].toFixed(1)}%`, target: `${margin[last - 3].toFixed(1)}% three months ago`, difference: `${marginDrop.toFixed(1)} points down` }, action: { label: "Ask the board why margin is falling", question: "Gross margin fell over the last three months. What is driving it and what should we change?" } });
  if (com.top_client_share_pct != null && com.top_client_share_pct >= 25)
    flags.push({ id: "concentration", title: "Client concentration nearing limit", detail: `Largest client is ${com.top_client_share_pct}% of revenue. The rule fires at 30%.`, severity: com.top_client_share_pct >= 30 ? "high" : "medium", prov: prov("concentration.top1", "Top client share"), gap: { now: `${com.top_client_share_pct}% of revenue`, target: "under 30%", difference: com.top_client_share_pct >= 30 ? `${(com.top_client_share_pct - 30).toFixed(1)} points over` : `${(30 - com.top_client_share_pct).toFixed(1)} points of room` }, action: { label: "See what losing them would cost", href: "/app/scenario-lab" } });

  if (totalSpend > 0)
    alerts.push({
      id: "q-budget",
      title: revGap < -0.03 ? `Revenue ${Math.abs(revGap * 100).toFixed(1)}% below ${plan ? "plan" : "trend"}. Where should growth budget go?` : "Where should next quarter's growth budget go?",
      source: revGap < -0.03 ? "system" : "ceo",
      trigger: revGap < -0.03 ? `Rule: revenue more than 3% below ${plan ? "plan" : "trend"}` : undefined,
      decision_class: "budget_allocation",
      tier: com.leads_per_month != null ? "recommended" : "directional",
      value_at_stake: stake(totalSpend * 12 * 0.35, "alert.budget", "Growth budget at stake"),
      opened_at: at,
    });
  if (marginDrop > 1.5)
    alerts.push({ id: "q-margin", title: `Gross margin down ${marginDrop.toFixed(1)} pts in 3 months`, source: "system", trigger: "Rule: margin down more than 1.5 points over 3 months", decision_class: "pricing", tier: "directional", value_at_stake: stake((marginDrop / 100) * rev.slice(-12).reduce((a, b) => a + b, 0), "alert.margin", "Gross profit lost if the slide continues"), opened_at: at });
  {
    // Rule: the latest actual falls outside the 90% interval implied by its own trend (spec §12.2).
    const t = trend(rev);
    const lo = t.fitted[last] - 1.645 * t.sd;
    const hi = t.fitted[last] + 1.645 * t.sd;
    if (n >= 6 && (rev[last] < lo || rev[last] > hi))
      alerts.push({
        id: "q-interval",
        title: `${lastLabel} revenue landed outside its expected range`,
        source: "system",
        trigger: "Rule: actual outside its 90% predicted interval",
        decision_class: "budget_allocation",
        tier: "directional",
        value_at_stake: stake(Math.abs(rev[last] - t.fitted[last]) * 12, "alert.interval", "Revenue deviation annualised"),
        opened_at: at,
      });
  }
  if (com.utilization_pct != null && com.utilization_pct < 65)
    alerts.push({ id: "q-util", title: `Billable utilization at ${com.utilization_pct}%`, source: "system", trigger: "Rule: utilization under 65%", decision_class: "capacity", tier: "directional", value_at_stake: stake(costs3 * 0.04 * 12, "alert.utilization", "Idle delivery capacity"), opened_at: at });
  if (com.top_client_share_pct != null && com.top_client_share_pct >= 25)
    alerts.push({ id: "q-concentration", title: "Largest client approaching 30% of revenue", source: "system", trigger: `Rule: single customer above 30% (now ${com.top_client_share_pct}%)`, decision_class: "portfolio", tier: "needs_input", value_at_stake: stake((com.top_client_share_pct / 100) * rev[last] * 6, "alert.concentration", "Revenue at risk in a stress case"), opened_at: at });

  // ---- driver tree ---------------------------------------------------------------
  const hist = (vals: number[]) => {
    const t = trend(vals);
    return months.map((m, i) => ({ period: periodLabel(m.period), actual: vals[i], forecast: t.fitted[i], p10: t.fitted[i] - 1.28 * t.sd, p90: t.fitted[i] + 1.28 * t.sd }));
  };
  const nodeFrom = (id: string, label: string, owner: DriverNode["owner_agent"], unit: DriverNode["unit"], vals: number[], levers: string[] = [], children?: DriverNode[]): DriverNode => {
    const t = trend(vals);
    const f = t.fitted[vals.length - 1];
    return { id, label, owner_agent: owner, unit, value: vals.at(-1)!, forecast: f, p10: f - 1.28 * t.sd, p90: f + 1.28 * t.sd, variance: f ? (vals.at(-1)! - f) / Math.abs(f) : 0, levers, children, history: hist(vals) };
  };
  const flat = (id: string, label: string, owner: DriverNode["owner_agent"], unit: DriverNode["unit"], v: number, levers: string[] = []): DriverNode => nodeFrom(id, label, owner, unit, months.map(() => v), levers);
  const marketing: DriverNode[] = [];
  if (com.spend_meta != null) marketing.push(flat("spend_meta", "Meta ads spend / month", "cmo", "EGP", com.spend_meta, ["spend.channel.meta"]));
  if (com.spend_google != null) marketing.push(flat("spend_google", "Google ads spend / month", "cmo", "EGP", com.spend_google, ["spend.channel.google"]));
  if (com.spend_outbound != null) marketing.push(flat("spend_outbound", "Outbound programme / month", "cmo", "EGP", com.spend_outbound, ["spend.channel.outbound"]));
  const sales: DriverNode[] = [];
  if (com.sales_reps != null) sales.push(flat("reps", "Sales reps", "cso", "count", com.sales_reps, ["headcount.sales"]));
  if (com.win_rate_pct != null) sales.push(flat("win_rate", "Win rate", "cso", "%", com.win_rate_pct));
  if (com.leads_per_month != null) sales.push(flat("leads", "Qualified leads / month", "cmo", "count", com.leads_per_month));
  const revenueChildren = [
    ...(marketing.length ? [{ ...flat("marketing", "Marketing spend / month", "cmo", "EGP", totalSpend), children: marketing }] : []),
    ...(sales.length ? [{ ...flat("sales", "Sales capacity (reps)", "cso", "count", com.sales_reps ?? 0), children: sales }] : []),
  ];
  const driver_tree = nodeFrom("operating_profit", "Operating profit · month", "chair", "EGP", op, [], [
    nodeFrom("gross_profit", "Gross profit", "cfo", "EGP", gp, [], [nodeFrom("revenue", "Revenue", "cso", "EGP", rev, [], revenueChildren), nodeFrom("direct_cost", "Direct cost of delivery", "coo", "EGP", dc)]),
    nodeFrom("opex", "Operating expense", "cfo", "EGP", opex),
  ]);

  // ---- levers --------------------------------------------------------------------
  const lever = (lever_id: string, label: string, v: number, unit: string, owner: Lever["owner_agent"], type: Lever["type"], lead: number, rev: Lever["reversibility"], step: number, ub?: number): Lever => ({ lever_id, label, type, lb: 0, ub: ub ?? Math.max(step * 10, Math.round((v * 2) / step) * step), step, current_value: v, unit, owner_agent: owner, lead_time_days: lead, reversibility: rev });
  const levers: Lever[] = [
    lever("spend.channel.meta", "Meta ads spend", com.spend_meta ?? 0, `${cur}/mo`, "cmo", "continuous", 7, "free", 5000),
    lever("spend.channel.google", "Google ads spend", com.spend_google ?? 0, `${cur}/mo`, "cmo", "continuous", 7, "free", 5000),
    lever("spend.channel.outbound", "Outbound programme", com.spend_outbound ?? 0, `${cur}/mo`, "cmo", "continuous", 21, "free", 5000),
    { ...lever("headcount.sales", "Sales reps", com.sales_reps ?? 0, "reps", "cso", "integer", 45, "costly", 1), lb: Math.max(0, (com.sales_reps ?? 0) - 2), ub: (com.sales_reps ?? 0) + 3 },
    { ...lever("price.list", "List price change", 0, "%", "cfo", "continuous", 30, "costly", 1), lb: -10, ub: 15 },
    // Levers from the business profile (Scenario Lab). Simple, stated rules until their decision classes ship.
    { ...lever("collection.days", "Days clients take to pay", COLLECTION_DAYS[c.business?.collection_days ?? ""] ?? 60, "days", "cfo", "integer", 30, "costly", 5), lb: 15, ub: 150 },
    ...(com.utilization_pct != null ? [{ ...lever("utilization.billable", "Billable utilization", com.utilization_pct, "%", "coo", "continuous", 30, "free", 1), lb: 40, ub: 95 }] : []),
    { ...lever("opex.change", "Operating expense change", 0, "%", "cfo", "continuous", 30, "costly", 1), lb: -30, ub: 30 },
    { ...lever("headcount.nonsales", "Non-sales hires", 0, "people", "chro", "integer", 45, "costly", 1), lb: -5, ub: 10 },
    { ...lever("price.discount", "Average discount given", 0, "%", "cso", "continuous", 14, "free", 1), lb: 0, ub: 30 },
    ...(com.top_client_share_pct != null ? [{ ...lever("client.top_loss", "Revenue lost from the largest client", 0, "%", "risk", "continuous", 0, "costly", 10), lb: 0, ub: 100 }] : []),
  ];

  // ---- data health ---------------------------------------------------------------
  const optionalKeys = ["leads_per_month", "win_rate_pct", "pipeline_coverage", "utilization_pct", "top_client_share_pct", "headcount", "rep_cost"] as const;
  const optionalShare = optionalKeys.filter((k) => com[k] != null).length / optionalKeys.length;
  const cashGaps = months.slice(1).map((m, i) => Math.abs(m.cash! - months[i].cash! - op[i + 1]) / Math.max(1, rev[i + 1]));
  const worstGap = cashGaps.length ? Math.max(...cashGaps) : 0;
  const med = [...rev].sort((a, b) => a - b)[Math.floor(n / 2)];
  const mad = [...rev.map((r) => Math.abs(r - med))].sort((a, b) => a - b)[Math.floor(n / 2)] || 1;
  const outliers = months.filter((_, i) => Math.abs(rev[i] - med) / mad > 4).map((m) => periodLabel(m.period));
  const latest = months[last].period;
  const [ly, lm] = latest.split("-").map(Number);
  const now = new Date();
  const monthsOld = (now.getUTCFullYear() - ly) * 12 + (now.getUTCMonth() + 1 - lm);
  const gates: DataHealth["gates"] = [
    { id: "history", label: "History depth", test: "Months of continuous history", threshold: "12 months (6 with a visible warning)", observed: `${n} months`, status: n >= 12 ? "pass" : n >= 6 ? "warn" : "fail", fix: n < 12 ? `Add the remaining ${12 - n} months of financials so forecasts can use seasonality and narrower intervals.` : undefined },
    { id: "completeness", label: "Completeness", test: "Required fields present; optional fields improve confidence", threshold: "100% required · 60% optional", observed: `100% required · ${Math.round(optionalShare * 100)}% optional`, status: optionalShare >= 0.6 ? "pass" : "warn", fix: optionalShare < 0.6 ? "Add leads, win rate and utilization in Settings to firm up sales and capacity decisions." : undefined },
    { id: "freshness", label: "Freshness", test: "Newest month entered vs today", threshold: "within 2 months", observed: `latest is ${periodLabel(latest)}`, status: monthsOld <= 2 ? "pass" : "fail", fix: monthsOld > 2 ? "Enter the most recent monthly close so the board isn't advising on stale numbers." : undefined },
    { id: "consistency", label: "Internal consistency", test: "Month-to-month cash change matches operating profit", threshold: "within 0.5% of revenue", observed: `largest gap ${(worstGap * 100).toFixed(2)}% of revenue`, status: worstGap <= 0.005 ? "pass" : "warn", fix: worstGap > 0.005 ? "Cash moved differently from the P&L in some months. Financing, capex or collections timing usually explain it; note it so forecasts don't misread it." : undefined },
    { id: "outliers", label: "Outlier review", test: "Months beyond 4 median absolute deviations", threshold: "confirmed by you, never auto-dropped", observed: outliers.length ? outliers.join(", ") : "none", status: outliers.length ? "warn" : "pass", fix: outliers.length ? `Confirm the revenue in ${outliers.join(", ")} is real or mark it one-off.` : undefined },
  ];
  const classTier = (ok: boolean, strong: boolean): Tier => (!ok ? "needs_input" : strong ? "recommended" : "directional");
  const data_health: DataHealth = {
    overall: gates.some((g) => g.status === "fail") ? "directional" : "recommended",
    classes: [
      { decision_class: "budget_allocation", label: "Budget allocation", tier: classTier(totalSpend > 0, n >= 12 && com.leads_per_month != null) },
      { decision_class: "headcount", label: "Headcount & workforce", tier: classTier(com.sales_reps != null, com.rep_cost != null && com.win_rate_pct != null) },
      { decision_class: "cash", label: "Cash & working capital", tier: classTier(true, false) },
      { decision_class: "pricing", label: "Pricing", tier: "directional" },
      { decision_class: "capacity", label: "Capacity & operations", tier: classTier(com.utilization_pct != null, false) },
      { decision_class: "portfolio", label: "Customer & product portfolio", tier: classTier(com.top_client_share_pct != null, false) },
    ],
    gates,
    sources: [{ name: "Onboarding interview & monthly close", kind: "manual", last_ingested: c.confirmed_at ?? c.updated_at, freshness: monthsOld <= 2 ? "pass" : "fail", rows: n * 4 + Object.values(com).filter((v) => v != null).length }],
    remediation: [
      ...(com.leads_per_month == null ? [{ id: "r-leads", title: "Add qualified leads per month", why: "Lets the board relate spend to pipeline instead of relying on industry priors.", confidence_gain: 0.15, effort: "5 min" as const, unlocks: "Budget allocation → Recommended" }] : []),
      ...(n < 12 ? [{ id: "r-history", title: `Add ${12 - n} more months of financials`, why: "Twelve months lets forecasts use the full trend.", confidence_gain: 0.12, effort: "15 min" as const }] : []),
      ...(com.win_rate_pct == null ? [{ id: "r-win", title: "Add your win rate", why: "Sales hiring decisions use it to size what a new rep can close.", confidence_gain: 0.1, effort: "5 min" as const, unlocks: "Headcount → Recommended" }] : []),
      ...(com.utilization_pct == null ? [{ id: "r-util", title: "Add billable utilization", why: "Unlocks capacity and contractor decisions.", confidence_gain: 0.08, effort: "5 min" as const }] : []),
      { id: "r-upload", title: "Upload ledger exports for exact reconciliation", why: "Manual totals work; ledger detail lets the board reconcile to the account level.", confidence_gain: 0.06, effort: "1 hour" as const },
    ],
  };

  // ---- metrics for the board's briefing and the groundedness checker -------------------
  const t12 = (arr: number[]) => arr.slice(-12).reduce((a, b) => a + b, 0);
  const metrics: Metric[] = [
    { id: "revenue.month.latest", label: `Revenue, ${lastLabel}`, value: rev[last], kind: "money", display: fmtMoney(rev[last], { currency: cur }), owner: "cso" },
    { id: "revenue.t12m", label: "Revenue, trailing 12 months", value: t12(rev), kind: "money", display: fmtMoney(t12(rev), { currency: cur }), owner: "cfo" },
    ...(plan ? [{ id: "revenue_vs_plan", label: "Revenue vs monthly plan", value: revGap * 100, kind: "pct" as const, display: `${(revGap * 100).toFixed(1)}%`, owner: "cso" }] : [{ id: "revenue_vs_trend", label: "Revenue vs its trend", value: revGap * 100, kind: "pct" as const, display: `${(revGap * 100).toFixed(1)}%`, owner: "cso" }]),
    { id: "gross_margin_pct.latest", label: `Gross margin, ${lastLabel}`, value: margin[last], kind: "pct", display: `${margin[last].toFixed(1)}%`, owner: "cfo" },
    { id: "gross_margin_change_3m", label: "Gross margin change over 3 months (points)", value: -marginDrop, kind: "pct", display: `${(-marginDrop).toFixed(1)} pts`, owner: "cfo" },
    { id: "gross_profit.t12m", label: "Gross profit, trailing 12 months", value: t12(gp), kind: "money", display: fmtMoney(t12(gp), { currency: cur }), owner: "cfo" },
    { id: "opex.month.latest", label: `Operating expense, ${lastLabel}`, value: opex[last], kind: "money", display: fmtMoney(opex[last], { currency: cur }), owner: "cfo" },
    { id: "cash_balance.latest", label: `Cash balance, ${lastLabel}`, value: cash[last], kind: "money", display: fmtMoney(cash[last], { currency: cur }), owner: "cfo" },
    { id: "cash_cover_months", label: "Cash cover: months of total cost covered by cash", value: cover, kind: "months", display: `${cover.toFixed(1)} months`, owner: "cfo" },
    ...(runway ? [{ id: "runway_months", label: "Cash runway at the current burn", value: runway, kind: "months" as const, display: `${runway.toFixed(0)} months`, owner: "cfo" }] : []),
    { id: "net_cash_flow.avg3m", label: "Average monthly operating profit, last 3 months", value: avg3(op), kind: "money", display: fmtMoney(avg3(op), { currency: cur }), owner: "cfo" },
    ...(c.objective.cash_floor != null ? [{ id: "cash_floor", label: "Cash floor", value: c.objective.cash_floor, kind: "money" as const, display: fmtMoney(c.objective.cash_floor, { currency: cur }), owner: "cfo" }] : []),
    ...(com.spend_meta != null ? [{ id: "spend.channel.meta", label: "Meta spend per month", value: com.spend_meta, kind: "money" as const, display: fmtMoney(com.spend_meta, { currency: cur }), owner: "cmo" }] : []),
    ...(com.spend_google != null ? [{ id: "spend.channel.google", label: "Google spend per month", value: com.spend_google, kind: "money" as const, display: fmtMoney(com.spend_google, { currency: cur }), owner: "cmo" }] : []),
    ...(com.spend_outbound != null ? [{ id: "spend.channel.outbound", label: "Outbound programme spend per month", value: com.spend_outbound, kind: "money" as const, display: fmtMoney(com.spend_outbound, { currency: cur }), owner: "cmo" }] : []),
    { id: "spend.marketing.total", label: "Total marketing spend per month", value: totalSpend, kind: "money", display: fmtMoney(totalSpend, { currency: cur }), owner: "cmo" },
    ...(com.leads_per_month != null ? [{ id: "leads.month", label: "Qualified leads per month", value: com.leads_per_month, kind: "count" as const, display: String(com.leads_per_month), owner: "cmo" }] : []),
    ...(com.leads_per_month ? [{ id: "cost_per_lead", label: "Marketing cost per qualified lead", value: totalSpend / com.leads_per_month, kind: "money" as const, display: fmtMoney(totalSpend / com.leads_per_month, { currency: cur, precise: true }), owner: "cmo" }] : []),
    ...(com.sales_reps != null ? [{ id: "headcount.sales", label: "Sales reps", value: com.sales_reps, kind: "count" as const, display: String(com.sales_reps), owner: "cso" }] : []),
    ...(com.rep_cost != null ? [{ id: "rep_cost", label: "Fully loaded cost per rep per month", value: com.rep_cost, kind: "money" as const, display: fmtMoney(com.rep_cost, { currency: cur }), owner: "chro" }] : []),
    ...(com.win_rate_pct != null ? [{ id: "win_rate", label: "Win rate", value: com.win_rate_pct, kind: "pct" as const, display: `${com.win_rate_pct}%`, owner: "cso" }] : []),
    ...(com.pipeline_coverage != null ? [{ id: "coverage.pipeline", label: "Pipeline coverage", value: com.pipeline_coverage, kind: "ratio" as const, display: `${com.pipeline_coverage}×`, owner: "cso" }] : []),
    ...(com.headcount != null ? [{ id: "headcount.total", label: "Total headcount", value: com.headcount, kind: "count" as const, display: String(com.headcount), owner: "chro" }] : []),
    ...(com.utilization_pct != null ? [{ id: "utilization", label: "Billable utilization", value: com.utilization_pct, kind: "pct" as const, display: `${com.utilization_pct}%`, owner: "coo" }] : []),
    ...(com.top_client_share_pct != null ? [{ id: "concentration.top1", label: "Largest client share of revenue", value: com.top_client_share_pct, kind: "pct" as const, display: `${com.top_client_share_pct}%`, owner: "risk" }] : []),
  ];

  return {
    snapshot_version: snap,
    snapshot_at: c.confirmed_at ?? c.updated_at,
    tenant: { name: c.profile.name, industry: c.profile.industry, headcount: com.headcount, currency: cur },
    kpis,
    risk_flags: flags,
    driver_tree,
    levers,
    alerts,
    data_health,
    metrics,
    finance: { months, rev, dc, opex, cash, gp, op, margin, cover, costs3, totalSpend, runway },
  };
}

export type Snapshot = ReturnType<typeof deriveSnapshot>;

const COLLECTION_DAYS: Record<string, number> = { "30 days": 30, "60 days": 60, "90 days": 90, "Over 90 days": 120 };

export const fmtMoneyFor = (c: CompanyState) => (n: number) => fmtMoney(n, { currency: c.profile.currency || "EGP" });
