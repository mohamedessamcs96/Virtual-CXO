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
    revenue_band?: string;
  };
  /** Saved from the Settings screen. */
  settings?: { covenant?: string; roster?: Record<string, boolean>; approval_threshold?: number; benchmark_opt_in?: boolean; /** guided mode: shorter menu + start-here checklist; unset = on for small firms */ guided?: boolean };
  /** Choice-first answers that tell the board how the business works. */
  business?: {
    pricing_model?: string;
    collection_days?: string;
    growth_stage?: string;
    seasonality?: string;
    constraints?: string[];
    ruled_out?: string;
    /** keys filled from an industry template and not yet confirmed or changed by the CEO */
    prefilled?: string[];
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
    /** Rough share of sales that come from paid ads; anchors the ad response curve. */
    ad_sales_share_pct?: number | null;
  };
};

/**
 * Who the business sells to. Shapes which questions onboarding asks: a café has no sales pipeline
 * or billable utilization, an agency has no walk-in customers.
 */
export type IndustryKind = "consumer" | "b2b" | "services";

/** Egyptian SME sectors. The names are stored as-is, so existing names never change. */
export const INDUSTRY_INFO: Record<string, { hint: string; kind: IndustryKind; template: NonNullable<CompanyState["business"]> }> = {
  "Restaurants & cafés": { hint: "Dine-in, delivery, cloud kitchens", kind: "consumer", template: { pricing_model: "Per sale", collection_days: "Paid on the spot", growth_stage: "Steady", seasonality: "Ramadan & Eid peaks", constraints: ["Rent and utilities keep rising", "Depends on delivery apps or marketplaces", "Margins are slipping"] } },
  Retail: { hint: "Shops, showrooms, pharmacies", kind: "consumer", template: { pricing_model: "Per sale", collection_days: "Paid on the spot", growth_stage: "Steady", seasonality: "Ramadan & Eid peaks", constraints: ["Imported goods cost more after currency moves", "Margins are slipping", "Cash is tight"] } },
  "E-commerce": { hint: "Online store, social commerce", kind: "consumer", template: { pricing_model: "Per sale", collection_days: "30 days", growth_stage: "Scaling", seasonality: "Ramadan & Eid peaks", constraints: ["Depends on delivery apps or marketplaces", "Cash is tight", "Margins are slipping"] } },
  "Clinics & healthcare": { hint: "Clinics, labs, dental, physiotherapy", kind: "consumer", template: { pricing_model: "Per sale", collection_days: "Paid on the spot", growth_stage: "Steady", seasonality: "Steady all year", constraints: ["Hard to hire good people", "Imported goods cost more after currency moves"] } },
  "Education & training": { hint: "Schools, nurseries, courses, academies", kind: "consumer", template: { pricing_model: "Subscription", collection_days: "Paid on the spot", growth_stage: "Steady", seasonality: "School-year peak", constraints: ["Hard to hire good people", "Rent and utilities keep rising"] } },
  "Tourism & hospitality": { hint: "Hotels, travel agencies, tours", kind: "consumer", template: { pricing_model: "Per sale", collection_days: "30 days", growth_stage: "Steady", seasonality: "Summer peak", constraints: ["Cash is tight", "Margins are slipping"] } },
  "Contracting & construction": { hint: "Contractors, finishing, MEP", kind: "b2b", template: { pricing_model: "Fixed price", collection_days: "Over 90 days", growth_stage: "Steady", seasonality: "Steady all year", constraints: ["Slow client payments", "Imported goods cost more after currency moves", "Too dependent on a few clients"] } },
  "Light manufacturing": { hint: "Food, garments, furniture, plastics", kind: "b2b", template: { pricing_model: "Fixed price", collection_days: "90 days", growth_stage: "Steady", seasonality: "Peak in the second half", constraints: ["Imported goods cost more after currency moves", "Slow client payments", "Margins are slipping"] } },
  Distribution: { hint: "Wholesale, trading, import", kind: "b2b", template: { pricing_model: "Fixed price", collection_days: "60 days", growth_stage: "Steady", seasonality: "Ramadan & Eid peaks", constraints: ["Slow client payments", "Imported goods cost more after currency moves", "Margins are slipping"] } },
  "Logistics & transport": { hint: "Delivery, freight, fleets", kind: "b2b", template: { pricing_model: "Fixed price", collection_days: "60 days", growth_stage: "Steady", seasonality: "Steady all year", constraints: ["Slow client payments", "Too dependent on a few clients", "Margins are slipping"] } },
  "Professional services / agency": { hint: "Marketing, consulting, design, accounting", kind: "services", template: { pricing_model: "Retainer", collection_days: "60 days", growth_stage: "Scaling", seasonality: "Steady all year", constraints: ["Delivery capacity is stretched", "Sales pipeline is thin"] } },
  Software: { hint: "SaaS, software houses, IT services", kind: "services", template: { pricing_model: "Subscription", collection_days: "30 days", growth_stage: "Scaling", seasonality: "Steady all year", constraints: ["Cash is tight", "Hard to hire good people"] } },
};
export const INDUSTRIES = Object.keys(INDUSTRY_INFO);
/** Typical answers per industry (benchmarks, not facts). Applied only on request, and marked until the CEO confirms them. */
export const INDUSTRY_TEMPLATES: Record<string, NonNullable<CompanyState["business"]>> = Object.fromEntries(Object.entries(INDUSTRY_INFO).map(([k, v]) => [k, v.template]));
export const industryKind = (industry?: string): IndustryKind => INDUSTRY_INFO[industry ?? ""]?.kind ?? "services";

export const SIZE_BANDS = ["1–9", "10–19", "20–49", "50–99", "100–200", "Over 200"];
export const REVENUE_BANDS = ["Under 3M", "3–10M", "10–50M", "50–150M", "150–500M", "Over 500M"];
/** Small firms start in guided mode: a shorter menu and a start-here checklist. */
const SMALL_SIZES = ["1–9", "10–19", "Under 20"];
const SMALL_REVENUE = ["Under 3M", "3–10M", "Under 10M"];
export function guidedDefault(c: Pick<CompanyState, "profile">): boolean {
  return SMALL_SIZES.includes(c.profile.size_band) || SMALL_REVENUE.includes(c.profile.revenue_band ?? "");
}
export function isGuided(c: Pick<CompanyState, "profile" | "settings"> | null | undefined): boolean {
  if (!c) return false;
  return c.settings?.guided ?? guidedDefault(c);
}

export const PRICING_MODELS = [
  { id: "Per sale", hint: "Customers pay per purchase, meal or visit" },
  { id: "Retainer", hint: "Monthly recurring fee" },
  { id: "Time and materials", hint: "Billed by hours or days" },
  { id: "Fixed price", hint: "Project, order or milestone price" },
  { id: "Subscription", hint: "Monthly or yearly plans and fees" },
  { id: "Mixed", hint: "A blend of these" },
];
export const COLLECTION_CYCLES = ["Paid on the spot", "30 days", "60 days", "90 days", "Over 90 days"];
export const GROWTH_STAGES = [
  { id: "Starting out", hint: "Finding repeatable sales" },
  { id: "Scaling", hint: "Growing fast, adding people" },
  { id: "Steady", hint: "Stable, optimising margin" },
  { id: "Turnaround", hint: "Fixing a problem" },
];
export const SEASONALITY = ["Steady all year", "Ramadan & Eid peaks", "Summer peak", "School-year peak", "Peak in the second half", "Peak in the first half", "Highly seasonal"];
export const CONSTRAINT_CHOICES = [
  "Cash is tight",
  "Hard to hire good people",
  "Slow client payments",
  "Too dependent on a few clients",
  "Sales pipeline is thin",
  "Delivery capacity is stretched",
  "Margins are slipping",
  "Imported goods cost more after currency moves",
  "Rent and utilities keep rising",
  "Depends on delivery apps or marketplaces",
];

/** Questions an owner of this kind of business would ask, that the board's solver can answer (budget, hiring, cash). */
export function exampleQuestions(industry?: string): string[] {
  const kind = industryKind(industry);
  if (kind === "consumer")
    return [
      "How much can I spend on Facebook and Instagram ads without running short of cash?",
      "How should I split my ads budget before Ramadan?",
      "Should I hire a salesperson for corporate orders or put the money into ads?",
      "Should I move part of my Facebook budget to Google?",
    ];
  if (kind === "b2b")
    return [
      "Can I afford to hire one more salesperson this year?",
      "Should I hire two more sales reps or increase ad spend by 40%?",
      "Where should next quarter's marketing budget go?",
      "How much can I spend on growth while keeping my cash floor safe?",
    ];
  return [
    "Should I hire two more sales reps or increase ad spend by 40%?",
    "Where should next quarter's marketing budget go?",
    "Can I afford to hire one more salesperson this year?",
    "How much can I spend on growth while keeping my cash floor safe?",
  ];
}

/** What the intake has unlocked so far. Drives the live confidence meter. */
export function intakeConfidence(c: CompanyState): { pct: number; unlocks: { label: string; on: boolean; need: string }[] } {
  const com = c.commercial;
  const filled = c.months.filter((m) => m.revenue != null && m.direct_cost != null && m.opex != null && m.cash != null).length;
  const b = c.business ?? {};
  const unlocks = [
    { label: "Budget allocation", on: filled >= 6 && (com.spend_meta != null || com.spend_google != null || com.spend_outbound != null) && com.sales_reps != null, need: "6+ months and channel spend" },
    { label: "Hiring", on: com.rep_cost != null && com.win_rate_pct != null, need: "cost per rep and win rate" },
    { label: "Cash & collections", on: c.objective.cash_floor != null && !!b.collection_days, need: "cash floor and collection cycle" },
    { label: "Pricing", on: !!b.pricing_model && c.months.some((m) => m.revenue != null), need: "how you charge" },
    { label: "Capacity", on: com.utilization_pct != null, need: "billable utilization" },
    { label: "Client risk", on: com.top_client_share_pct != null, need: "largest client share" },
  ];
  const pts = [
    c.profile.name.trim() ? 8 : 0,
    c.profile.industry ? 6 : 0,
    c.profile.size_band ? 3 : 0,
    c.profile.revenue_band ? 3 : 0,
    Math.min(24, Math.round((filled / 12) * 24)),
    c.objective.cash_floor != null ? 8 : 0,
    com.spend_meta != null || com.spend_google != null || com.spend_outbound != null ? 8 : 0,
    com.sales_reps != null ? 4 : 0,
    com.leads_per_month != null ? 6 : 0,
    com.win_rate_pct != null ? 5 : 0,
    com.rep_cost != null ? 3 : 0,
    com.utilization_pct != null ? 3 : 0,
    com.top_client_share_pct != null ? 3 : 0,
    b.pricing_model ? 4 : 0,
    b.collection_days ? 4 : 0,
    b.growth_stage ? 3 : 0,
    b.constraints?.length ? 3 : 0,
  ];
  return { pct: Math.min(100, pts.reduce((a, v) => a + v, 0)), unlocks };
}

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
  // The sample's books end one month short, so last month's close is waiting on the cockpit in a demo.
  const periods = last12Periods(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)));
  return {
    ...emptyCompany(tenant, now),
    status: "confirmed",
    step: 5,
    confirmed_at: now.toISOString(),
    profile: { name: "Nile Digital Studio", industry: "Professional services / agency", size_band: "20–49", country: "Egypt", currency: "EGP", fiscal_start: "January", revenue_band: "50–150M" },
    business: { pricing_model: "Retainer", collection_days: "60 days", growth_stage: "Scaling", seasonality: "Steady all year", constraints: ["Sales pipeline is thin", "Delivery capacity is stretched"] },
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
