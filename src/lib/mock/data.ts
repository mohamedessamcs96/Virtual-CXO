/**
 * Fixed KPI snapshot fixture (spec §17.3: "a fixed KPI snapshot fixture lets the
 * models be developed before real ingestion exists"). Fictional tenant.
 */
import type {
  DataHealth,
  DriverNode,
  KpiTile,
  LedgerEntry,
  Lever,
  QueueItem,
  RiskFlag,
} from "../types";

export const TENANT = {
  name: "Nile Digital Studio",
  industry: "Professional services · software agency",
  size_band: "20–200 employees",
  headcount: 46,
  currency: "EGP" as const,
  fiscal_year_start: "January",
  snapshot_version: "kpi-2026.11-v14",
  snapshot_at: "2026-11-28T06:00:00Z",
  ceo: "Owner / CEO",
};

export const MONTHS = [
  "Dec 25", "Jan 26", "Feb 26", "Mar 26", "Apr 26", "May 26",
  "Jun 26", "Jul 26", "Aug 26", "Sep 26", "Oct 26", "Nov 26",
];
export const FORECAST_MONTHS = ["Dec 26", "Jan 27", "Feb 27"];

const snap = TENANT.snapshot_version;

// ---- monthly series (EGP) ------------------------------------------------
export const REVENUE = [4.12, 4.05, 4.31, 4.48, 4.39, 4.62, 4.71, 4.55, 4.88, 4.97, 5.04, 4.82].map((m) => m * 1e6);
export const DIRECT_COST = [2.6, 2.55, 2.68, 2.74, 2.73, 2.86, 2.9, 2.84, 3.0, 3.06, 3.1, 2.98].map((m) => m * 1e6);
export const CASH = [12.9, 12.4, 12.1, 11.9, 11.5, 11.2, 10.9, 10.6, 10.4, 10.2, 9.95, 9.62].map((m) => m * 1e6);
export const PLAN = [4.2, 4.25, 4.35, 4.45, 4.55, 4.65, 4.75, 4.82, 4.9, 4.98, 5.05, 5.1].map((m) => m * 1e6);

const marginSeries = REVENUE.map((r, i) => ((r - DIRECT_COST[i]) / r) * 100);

function withForecast(actuals: number[], next: number[], spread: number) {
  const rows: KpiTile["series"] = actuals.map((a, i) => ({ period: MONTHS[i], actual: a }));
  // join point so the forecast band starts from the last actual
  rows[rows.length - 1] = { ...rows[rows.length - 1], forecast: actuals[actuals.length - 1], p10: actuals[actuals.length - 1], p90: actuals[actuals.length - 1] };
  next.forEach((f, i) => {
    const w = spread * (i + 1);
    rows.push({ period: FORECAST_MONTHS[i], actual: null, forecast: f, p10: f * (1 - w), p90: f * (1 + w) });
  });
  return rows;
}

export const KPIS: KpiTile[] = [
  {
    id: "cash_runway_months",
    label: "Cash runway",
    value: { p50: 7.4, p10: 6.1, p90: 8.6, unit: "months", prov: { kind: "forecast", ref: "cash_runway_months", label: "Cash runway forecast", detail: "Cash balance ÷ 3-month trailing net outflow, conformal 80% interval", snapshot: snap } },
    target: 9,
    delta_pct: -4.1,
    direction: "higher_is_better",
    series: withForecast([10.1, 9.9, 9.6, 9.5, 9.2, 8.9, 8.6, 8.3, 8.1, 7.9, 7.7, 7.4], [7.2, 7.0, 6.8], 0.05),
    owner_agent: "cfo",
  },
  {
    id: "revenue_vs_plan",
    label: "Revenue vs plan · Nov",
    value: { p50: REVENUE[11], p10: REVENUE[11], p90: REVENUE[11], unit: "EGP", prov: { kind: "metric", ref: "revenue.month.2026-11", label: "Revenue, Nov 2026", detail: "Sum of invoiced revenue · reconciled to GL within 0.2%", snapshot: snap } },
    target: PLAN[11],
    delta_pct: ((REVENUE[11] - PLAN[11]) / PLAN[11]) * 100,
    direction: "higher_is_better",
    series: withForecast(REVENUE, [5.02e6, 5.15e6, 5.08e6], 0.045),
    owner_agent: "cso",
  },
  {
    id: "gross_margin_pct",
    label: "Gross margin",
    value: { p50: marginSeries[11], p10: 37.1, p90: 39.4, unit: "%", prov: { kind: "metric", ref: "gross_margin_pct.month.2026-11", label: "Gross margin %, Nov 2026", detail: "(revenue − direct_cost) / revenue · owner CFO", snapshot: snap } },
    target: 40,
    delta_pct: marginSeries[11] - marginSeries[10],
    direction: "higher_is_better",
    series: withForecast(marginSeries, [38.4, 38.6, 38.5], 0.02),
    owner_agent: "cfo",
  },
];

export const RISK_FLAGS: RiskFlag[] = [
  {
    id: "concentration",
    title: "Client concentration nearing limit",
    detail: "Largest client is 27.4% of trailing-3-month revenue. Monitoring rule fires at 30%.",
    severity: "medium",
    prov: { kind: "metric", ref: "concentration.customer.top1", label: "Top-1 customer share, T3M", snapshot: snap },
  },
];

// ---- driver tree --------------------------------------------------------
function hist(base: number, drift: number, noise: number[], spread = 0.06) {
  return MONTHS.map((period, i) => {
    const forecast = base * (1 + drift * i);
    const actual = forecast * (1 + (noise[i % noise.length] ?? 0));
    return { period, actual, forecast, p10: forecast * (1 - spread), p90: forecast * (1 + spread) };
  });
}
const N1 = [0.01, -0.02, 0.015, 0, -0.01, 0.02, 0.005, -0.015, 0.01, 0.0, 0.012, -0.04];
const N2 = [0.0, 0.03, -0.02, 0.01, 0.04, 0.06, 0.09, 0.12, 0.15, 0.2, 0.27, 0.38];
const N3 = [0.01, -0.01, 0.02, -0.02, 0.0, -0.03, -0.05, -0.06, -0.08, -0.1, -0.11, -0.12];

function node(n: Omit<DriverNode, "history" | "p10" | "p90"> & { spread?: number; noise?: number[] }): DriverNode {
  const spread = n.spread ?? 0.06;
  const base = n.forecast / (1 + 0.01 * 11);
  return {
    ...n,
    p10: n.forecast * (1 - spread),
    p90: n.forecast * (1 + spread),
    history: hist(base, 0.01, n.noise ?? N1, spread),
  };
}

export const DRIVER_TREE: DriverNode = node({
  id: "gross_profit_12m",
  label: "Gross profit · trailing 12m",
  owner_agent: "chair",
  unit: "EGP",
  value: 21.9e6,
  forecast: 22.4e6,
  variance: -0.022,
  levers: [],
  children: [
    node({
      id: "revenue",
      label: "Revenue",
      owner_agent: "cso",
      unit: "EGP",
      value: 4.82e6,
      forecast: 5.02e6,
      variance: -0.04,
      levers: [],
      children: [
        node({
          id: "new_business",
          label: "New-business revenue",
          owner_agent: "cso",
          unit: "EGP",
          value: 1.31e6,
          forecast: 1.48e6,
          variance: -0.115,
          levers: ["headcount.sales"],
          noise: N3,
          children: [
            node({ id: "leads", label: "Qualified leads", owner_agent: "cmo", unit: "count", value: 118, forecast: 131, variance: -0.099, levers: ["spend.channel.meta", "spend.channel.google", "spend.channel.outbound"], noise: N3 }),
            node({ id: "cac_meta", label: "CAC · Meta", owner_agent: "cmo", unit: "EGP", value: 9_850, forecast: 7_140, variance: 0.38, levers: ["spend.channel.meta"], noise: N2 }),
            node({ id: "win_rate", label: "Win rate", owner_agent: "cso", unit: "%", value: 21.5, forecast: 22.0, variance: -0.023, levers: ["policy.discount"] }),
            node({ id: "deal_size", label: "Average deal size", owner_agent: "cso", unit: "EGP", value: 386_000, forecast: 372_000, variance: 0.038, levers: ["price.list"] }),
          ],
        }),
        node({
          id: "retained",
          label: "Retained & expansion revenue",
          owner_agent: "cpo",
          unit: "EGP",
          value: 3.51e6,
          forecast: 3.54e6,
          variance: -0.008,
          levers: ["price.list"],
          children: [
            node({ id: "nrr", label: "Net revenue retention", owner_agent: "cpo", unit: "%", value: 104, forecast: 105, variance: -0.01, levers: [] }),
          ],
        }),
      ],
    }),
    node({
      id: "direct_cost",
      label: "Direct cost of delivery",
      owner_agent: "coo",
      unit: "EGP",
      value: 2.98e6,
      forecast: 3.04e6,
      variance: 0.02,
      levers: [],
      children: [
        node({ id: "delivery_payroll", label: "Delivery payroll", owner_agent: "chro", unit: "EGP", value: 2.34e6, forecast: 2.36e6, variance: 0.008, levers: ["headcount.delivery"] }),
        node({ id: "utilization", label: "Billable utilization", owner_agent: "coo", unit: "%", value: 63.8, forecast: 72.0, variance: -0.114, levers: ["capacity.contractors"], noise: N3 }),
        node({ id: "contractors", label: "Contractor spend", owner_agent: "coo", unit: "EGP", value: 410_000, forecast: 440_000, variance: 0.068, levers: ["capacity.contractors"] }),
      ],
    }),
  ],
});

// ---- levers --------------------------------------------------------------
export const LEVERS: Lever[] = [
  { lever_id: "spend.channel.meta", label: "Meta ads spend", type: "continuous", lb: 20_000, ub: 300_000, step: 5_000, current_value: 150_000, unit: "EGP/mo", owner_agent: "cmo", lead_time_days: 7, reversibility: "free" },
  { lever_id: "spend.channel.google", label: "Google ads spend", type: "continuous", lb: 0, ub: 200_000, step: 5_000, current_value: 85_000, unit: "EGP/mo", owner_agent: "cmo", lead_time_days: 7, reversibility: "free" },
  { lever_id: "spend.channel.outbound", label: "Outbound programme", type: "continuous", lb: 0, ub: 200_000, step: 5_000, current_value: 60_000, unit: "EGP/mo", owner_agent: "cmo", lead_time_days: 21, reversibility: "free" },
  { lever_id: "headcount.sales", label: "Sales reps", type: "integer", lb: 2, ub: 8, step: 1, current_value: 4, unit: "reps", owner_agent: "cso", lead_time_days: 45, reversibility: "costly" },
  { lever_id: "price.list", label: "List price change", type: "continuous", lb: -10, ub: 15, step: 1, current_value: 0, unit: "%", owner_agent: "cfo", lead_time_days: 30, reversibility: "costly" },
  { lever_id: "capacity.contractors", label: "Delivery contractors", type: "integer", lb: 0, ub: 10, step: 1, current_value: 3, unit: "FTE", owner_agent: "coo", lead_time_days: 14, reversibility: "free" },
];

// ---- decision queue --------------------------------------------------------
export const QUEUE: QueueItem[] = [
  {
    id: "q-hire-vs-ads",
    title: "Hire two more sales reps or increase ad spend by 40%?",
    source: "ceo",
    decision_class: "budget_allocation",
    tier: "recommended",
    value_at_stake: { p50: 1.42e6, p10: 1.24e6, p90: 1.58e6, unit: "EGP", prov: { kind: "solver", ref: "bs_8831-prog-1.objective", label: "12-month operating profit gain, best option", snapshot: snap } },
    opened_at: "2026-11-27T09:12:00Z",
  },
  {
    id: "q-meta-cac",
    title: "Meta CAC up 38% over two quarters",
    source: "system",
    trigger: "Rule: CAC on any channel > +25% over two periods",
    decision_class: "budget_allocation",
    tier: "recommended",
    value_at_stake: { p50: 640_000, p10: 410_000, p90: 820_000, unit: "EGP", prov: { kind: "simulation", ref: "alert.cac_meta.value_at_stake", label: "Monte Carlo value at stake, 12m", snapshot: snap } },
    opened_at: "2026-11-26T06:00:00Z",
  },
  {
    id: "q-utilization",
    title: "Billable utilization under 65% for two months",
    source: "system",
    trigger: "Rule: utilization < 65% for 2 consecutive months",
    decision_class: "capacity",
    tier: "directional",
    value_at_stake: { p50: 380_000, p10: 120_000, p90: 690_000, unit: "EGP", prov: { kind: "simulation", ref: "alert.utilization.value_at_stake", label: "Monte Carlo value at stake, 12m", snapshot: snap } },
    opened_at: "2026-11-24T06:00:00Z",
  },
  {
    id: "q-concentration",
    title: "Largest client approaching 30% of revenue",
    source: "system",
    trigger: "Rule: single customer > 30% of revenue (currently 27.4%)",
    decision_class: "portfolio",
    tier: "needs_input",
    value_at_stake: { p50: 1.1e6, p10: 0.3e6, p90: 2.4e6, unit: "EGP", prov: { kind: "simulation", ref: "alert.concentration.value_at_stake", label: "Revenue at risk, stress scenario", snapshot: snap } },
    opened_at: "2026-11-20T06:00:00Z",
  },
];

// ---- decision ledger -------------------------------------------------------
export const LEDGER: LedgerEntry[] = [
  {
    id: "d-1004",
    title: "Move 25% of Google budget to LinkedIn outbound sequences",
    decision_class: "budget_allocation",
    committed_at: "2026-03-04T00:00:00Z",
    approver: "Owner / CEO",
    predicted: { p50: 520_000, p10: 310_000, p90: 740_000, unit: "EGP", prov: { kind: "solver", ref: "bs_6120-prog-1.objective", label: "Predicted 6-month operating profit gain" } },
    realized: 610_000,
    status: "inside",
    months_elapsed: 8,
    variance_note: "Outbound meeting rate came in above the assumed 4.2%; payback 3.6 months vs 4.1 predicted.",
  },
  {
    id: "d-1007",
    title: "Raise list price 6% for new SME contracts",
    decision_class: "pricing",
    committed_at: "2026-04-15T00:00:00Z",
    approver: "Owner / CEO",
    predicted: { p50: 780_000, p10: 420_000, p90: 1_090_000, unit: "EGP", prov: { kind: "solver", ref: "bs_6544-prog-1.objective", label: "Predicted 6-month operating profit gain" } },
    realized: 1_180_000,
    status: "outside_high",
    months_elapsed: 7,
    variance_note: "Win rate held at 22% instead of the assumed dip to 19%. Elasticity prior was too pessimistic; model recalibrated in v12.",
  },
  {
    id: "d-1011",
    title: "Defer CRM migration by one quarter to protect cash floor",
    decision_class: "cash",
    committed_at: "2026-06-02T00:00:00Z",
    approver: "Owner / CEO",
    predicted: { p50: 340_000, p10: 290_000, p90: 380_000, unit: "EGP", prov: { kind: "solver", ref: "bs_7002-prog-1.objective", label: "Predicted liquidity preserved" } },
    realized: 352_000,
    status: "inside",
    months_elapsed: 5,
  },
  {
    id: "d-1015",
    title: "Add 2 delivery contractors for Q3 backlog",
    decision_class: "capacity",
    committed_at: "2026-07-10T00:00:00Z",
    approver: "Head of Delivery",
    predicted: { p50: 260_000, p10: 140_000, p90: 380_000, unit: "EGP", prov: { kind: "solver", ref: "bs_7310-prog-1.objective", label: "Predicted margin contribution" } },
    realized: 95_000,
    status: "outside_low",
    months_elapsed: 4,
    variance_note: "Two projects slipped into Q4, so contractor hours were under-billed. Queueing model now uses the observed slip distribution.",
  },
  {
    id: "d-1019",
    title: "Pause TikTok test campaign",
    decision_class: "budget_allocation",
    committed_at: "2026-10-01T00:00:00Z",
    approver: "Owner / CEO",
    predicted: { p50: 90_000, p10: 40_000, p90: 130_000, unit: "EGP", prov: { kind: "solver", ref: "bs_8012-prog-1.objective", label: "Predicted spend saved net of lost leads" } },
    realized: null,
    status: "tracking",
    months_elapsed: 1,
  },
];

export const SUBSCRIPTION_MONTHLY = 14_500;

// ---- data health -------------------------------------------------------------
export const DATA_HEALTH: DataHealth = {
  overall: "recommended",
  classes: [
    { decision_class: "budget_allocation", label: "Budget allocation", tier: "recommended" },
    { decision_class: "headcount", label: "Headcount & workforce", tier: "recommended" },
    { decision_class: "cash", label: "Cash & working capital", tier: "directional" },
    { decision_class: "pricing", label: "Pricing", tier: "directional" },
    { decision_class: "capacity", label: "Capacity & operations", tier: "directional" },
    { decision_class: "portfolio", label: "Customer & product portfolio", tier: "needs_input" },
  ],
  gates: [
    { id: "reconciliation", label: "Reconciliation", test: "Ingested revenue, direct cost and cash match your own monthly totals", threshold: "within 0.5%", observed: "max gap 0.18% (Aug 26)", status: "pass" },
    { id: "completeness", label: "Completeness", test: "Required fields present for the models being run", threshold: "100% required · 60% optional", observed: "100% required · 71% optional", status: "pass" },
    { id: "history", label: "History depth", test: "Months of continuous history per KPI", threshold: "12 months", observed: "24 months revenue · 7 months receivables", status: "warn", fix: "Receivables ageing has 7 monthly snapshots; cash decisions stay Directional until 12. Upload older ageing reports if you have them." },
    { id: "freshness", label: "Freshness", test: "Newest fact row vs the KPI's max staleness", threshold: "within declared staleness", observed: "Pipeline export is 41 days old (max 35)", status: "fail", fix: "Re-export the pipeline from your CRM and drop it on the upload area. The saved mapping template applies automatically." },
    { id: "consistency", label: "Internal consistency", test: "Revenue by product and by channel both reconcile to total", threshold: "within 1%", observed: "0.4% product · 0.7% channel", status: "pass" },
    { id: "outliers", label: "Outlier review", test: "Rows beyond 4 median absolute deviations", threshold: "confirmed by you, never auto-dropped", observed: "2 rows awaiting confirmation", status: "warn", fix: "Two June invoices are unusually large (EGP 1.9M, EGP 1.4M). Confirm they are real or mark them as one-off." },
    { id: "duplicates", label: "Duplicate detection", test: "Same source, amount, date and counterparty", threshold: "zero unresolved", observed: "0 unresolved", status: "pass" },
  ],
  sources: [
    { name: "General ledger export (Zoho Books .xlsx)", kind: "upload", last_ingested: "2026-11-27T14:20:00Z", freshness: "pass", rows: 18_420 },
    { name: "Sales pipeline (HubSpot .csv)", kind: "upload", last_ingested: "2026-10-18T09:02:00Z", freshness: "fail", rows: 1_284 },
    { name: "Marketing spend by channel (.xlsx)", kind: "upload", last_ingested: "2026-11-25T11:45:00Z", freshness: "pass", rows: 312 },
    { name: "Payroll summary (.xlsx)", kind: "upload", last_ingested: "2026-11-03T08:00:00Z", freshness: "pass", rows: 552 },
    { name: "Monthly close · manual KPIs", kind: "manual", last_ingested: "2026-11-02T17:30:00Z", freshness: "pass", rows: 15 },
    { name: "Receivables ageing (PDF)", kind: "upload", last_ingested: "2026-11-01T10:10:00Z", freshness: "warn", rows: 96 },
  ],
  remediation: [
    { id: "r-pipeline", title: "Re-upload this month's pipeline export", why: "Unblocks the freshness gate. Sales coverage decisions are paused until it passes.", confidence_gain: 0.18, effort: "5 min", unlocks: "Sales coverage → Recommended" },
    { id: "r-ar", title: "Add 5 older receivables ageing reports", why: "Brings receivables history to 12 months so cash decisions can be ranked, not just compared.", confidence_gain: 0.14, effort: "15 min", unlocks: "Cash & working capital → Recommended" },
    { id: "r-price", title: "Upload realised prices per contract for 2025", why: "Price elasticity is currently a benchmark prior. Your own variation narrows the interval on the optimal price.", confidence_gain: 0.11, effort: "1 hour", unlocks: "Pricing → Recommended" },
    { id: "r-outliers", title: "Confirm 2 outlier invoices from June", why: "Unconfirmed outliers widen every revenue forecast interval slightly.", confidence_gain: 0.04, effort: "5 min" },
  ],
};
