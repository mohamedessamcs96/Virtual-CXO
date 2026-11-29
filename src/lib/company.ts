/**
 * The company's own state, entered at onboarding (spec §6.1 paths 1 and 4: structured
 * interview + manual monthly close). Everything the product shows is derived from this.
 * Client-safe: shared by the onboarding wizard and the server.
 */

export type MonthRow = {
  /** YYYY-MM */
  period: string;
  revenue: number | null;
  direct_cost: number | null;
  opex: number | null;
  cash: number | null;
};

export type CompanyState = {
  tenant: string;
  status: "draft" | "confirmed";
  step: number;
  updated_at: string;
  confirmed_at?: string;
  profile: {
    name: string;
    industry: string;
    size_band: string;
    country: string;
    currency: string;
    fiscal_start: string;
  };
  objective: {
    objective: "gross_profit_12m" | "revenue_growth" | "cash_preservation";
    cash_floor: number | null;
    max_headcount: number | null;
    no_borrowing: boolean;
    revenue_plan_monthly: number | null;
  };
  months: MonthRow[];
  commercial: {
    spend_meta: number | null;
    spend_google: number | null;
    spend_outbound: number | null;
    leads_per_month: number | null;
    sales_reps: number | null;
    rep_cost: number | null;
    win_rate_pct: number | null;
    headcount: number | null;
    pipeline_coverage: number | null;
    utilization_pct: number | null;
    top_client_share_pct: number | null;
  };
};

export const INDUSTRIES = ["Professional services / agency", "Software", "Light manufacturing", "Retail", "Distribution"];
export const SIZE_BANDS = ["20–49", "50–99", "100–200"];

/** The last 12 complete months, oldest first, ending the month before `now`. */
export function last12Periods(now = new Date()): string[] {
  const out: string[] = [];
  for (let i = 12; i >= 1; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export function periodLabel(p: string) {
  const [y, m] = p.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
}

export function emptyCompany(tenant: string, now = new Date()): CompanyState {
  return {
    tenant,
    status: "draft",
    step: 0,
    updated_at: now.toISOString(),
    profile: { name: "", industry: "", size_band: "", country: "Egypt", currency: "EGP", fiscal_start: "January" },
    objective: { objective: "gross_profit_12m", cash_floor: null, max_headcount: null, no_borrowing: false, revenue_plan_monthly: null },
    months: last12Periods(now).map((period) => ({ period, revenue: null, direct_cost: null, opex: null, cash: null })),
    commercial: { spend_meta: null, spend_google: null, spend_outbound: null, leads_per_month: null, sales_reps: null, rep_cost: null, win_rate_pct: null, headcount: null, pipeline_coverage: null, utilization_pct: null, top_client_share_pct: null },
  };
}

/** A complete sample company (fictional), used by the product tour and "fill with sample". */
export function sampleCompany(tenant: string, now = new Date()): CompanyState {
  const rev = [4.12, 4.05, 4.31, 4.48, 4.39, 4.62, 4.71, 4.55, 4.88, 4.97, 5.04, 4.82];
  const dc = [2.6, 2.55, 2.68, 2.74, 2.73, 2.86, 2.9, 2.84, 3.0, 3.06, 3.1, 2.98];
  const cash = [12.9, 12.4, 12.1, 11.9, 11.5, 11.2, 10.9, 10.6, 10.4, 10.2, 9.95, 9.62];
  const periods = last12Periods(now);
  return {
    ...emptyCompany(tenant, now),
    status: "confirmed",
    step: 4,
    confirmed_at: now.toISOString(),
    profile: { name: "Nile Digital Studio", industry: "Professional services / agency", size_band: "20–49", country: "Egypt", currency: "EGP", fiscal_start: "January" },
    objective: { objective: "gross_profit_12m", cash_floor: 2_500_000, max_headcount: 55, no_borrowing: true, revenue_plan_monthly: 5_100_000 },
    months: periods.map((period, i) => {
      const prevCash = i === 0 ? 13.2 : cash[i - 1];
      const opex = rev[i] - dc[i] - (cash[i] - prevCash);
      return { period, revenue: rev[i] * 1e6, direct_cost: dc[i] * 1e6, opex: Math.round(opex * 1e4) * 100, cash: cash[i] * 1e6 };
    }),
    commercial: { spend_meta: 150_000, spend_google: 85_000, spend_outbound: 60_000, leads_per_month: 118, sales_reps: 4, rep_cost: 38_000, win_rate_pct: 21.5, headcount: 46, pipeline_coverage: 2.6, utilization_pct: 63.8, top_client_share_pct: 27.4 },
  };
}

/** Required fields for the board to run (spec B.2 minimum data set, budget allocation class). */
export function missingRequired(c: CompanyState): string[] {
  const out: string[] = [];
  if (!c.profile.name.trim()) out.push("Company name");
  if (!c.profile.industry) out.push("Industry");
  if (c.objective.cash_floor == null) out.push("Cash floor");
  const filled = c.months.filter((m) => m.revenue != null && m.direct_cost != null && m.opex != null && m.cash != null).length;
  if (filled < 6) out.push(`At least 6 complete months of financials (have ${filled})`);
  if (c.commercial.spend_meta == null && c.commercial.spend_google == null && c.commercial.spend_outbound == null) out.push("Marketing spend by channel");
  if (c.commercial.sales_reps == null) out.push("Number of sales reps");
  return out;
}
