/**
 * Frontend view of the three frozen contracts (spec §17.3):
 * KPI snapshot, decision package, and board-session events.
 * Field names follow the API (snake_case) so the mock and the
 * FastAPI backend are interchangeable.
 */

export type AgentId =
  | "chair"
  | "cfo"
  | "cmo"
  | "cso"
  | "coo"
  | "chro"
  | "ctio"
  | "cpo"
  | "risk"
  | "quant"
  | "challenger";

export type Tier = "recommended" | "directional" | "needs_input" | "abstain";

export type Money = { amount: number; currency: "EGP" | "USD" };

/** Where a numeral came from. Powers "show me where this came from" (§11.2). */
export type Provenance = {
  kind: "metric" | "solver" | "simulation" | "assumption" | "derived" | "forecast";
  ref: string;
  label: string;
  detail?: string;
  snapshot?: string;
};

/** A quantity with its uncertainty. A point estimate with no range is a bug (§12.8). */
export type Estimate = {
  p50: number;
  p10: number;
  p90: number;
  unit: "EGP" | "%" | "months" | "count" | "ratio";
  prov: Provenance;
};

export type KpiTile = {
  id: string;
  label: string;
  value: Estimate;
  target?: number;
  /** What the target is, e.g. "Plan" or "Trend" */
  target_label?: string;
  delta_pct?: number;
  direction: "higher_is_better" | "lower_is_better";
  series: { period: string; actual: number | null; p10?: number; p90?: number; forecast?: number }[];
  owner_agent: AgentId;
};

export type RiskFlag = {
  id: string;
  title: string;
  detail: string;
  severity: "low" | "medium" | "high";
  prov: Provenance;
  /** where the metric is now against where it should be, in plain figures */
  gap?: { now: string; target: string; difference: string };
  /** the next step the board suggests for this risk */
  action?: { label: string; question?: string; href?: string };
};

export type DriverNode = {
  id: string;
  label: string;
  owner_agent: AgentId;
  unit: "EGP" | "%" | "count" | "ratio";
  value: number;
  forecast: number;
  p10: number;
  p90: number;
  /** actual vs forecast, as a fraction */
  variance: number;
  levers: string[];
  children?: DriverNode[];
  history: { period: string; actual: number; forecast: number; p10: number; p90: number }[];
};

export type Lever = {
  lever_id: string;
  label: string;
  type: "continuous" | "integer" | "binary";
  lb: number;
  ub: number;
  step: number;
  current_value: number;
  unit: string;
  owner_agent: AgentId;
  lead_time_days: number;
  reversibility: "free" | "costly" | "irreversible";
};

export type DecisionClass =
  | "budget_allocation"
  | "headcount"
  | "pricing"
  | "new_location"
  | "capacity"
  | "cash"
  | "portfolio"
  | "roadmap"
  | "risk";

export type QueueItem = {
  id: string;
  title: string;
  source: "system" | "ceo";
  trigger?: string;
  decision_class: DecisionClass;
  tier: Tier;
  value_at_stake: Estimate;
  opened_at: string;
  session_id?: string;
};

export type Assumption = {
  id: string;
  text: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  source: "ceo_stated" | "benchmark" | "model_estimate" | "agent_judgment";
  confidence: number;
  owner_agent: AgentId;
  expires: string;
  editable: boolean;
};

export type PackageOption = {
  option_id: string;
  title: string;
  summary: string;
  proposed_by: AgentId[];
  profit_impact: Estimate;
  /** null when the option has no incremental cost (a pure reallocation) */
  roi: Estimate | null;
  runway_delta: Estimate;
  levers: { lever_id: string; label: string; delta: string }[];
  rank: number;
  feasible: boolean;
  infeasible_reason?: string;
  p_positive: number;
  binding: string[];
};

/** Agent prose after the groundedness checker: every numeral carries provenance. */
export type GroundedText = {
  segments: ({ t: "text"; v: string } | { t: "num"; v: string; prov: Provenance })[];
  numerals: number;
  resolved: number;
  stripped: string[];
};

export type FrontierPoint = {
  name: "Protect Cash" | "Balanced" | "Push Growth";
  profit: number;
  growth_pct: number;
  runway_months: number;
  option_id: string;
};

/** What the CEO sees first: the answer, what changes, what it is worth net of cost, and what would reverse it. */
export type DecisionCardData = {
  headline: string;
  kpis: { id: string; label: string; unit: "money" | "pct" | "count"; before: number; after: number }[];
  /** 12-month gain after the cost of the plan itself (spend and hires are already deducted) */
  net_value: Estimate;
  incremental_cost: number;
  /** net gain per 1 of incremental spend */
  roi: Estimate | null;
  /** months until cumulative net gain turns positive; 0 = from the first month, null = not within the horizon */
  payback_months: number | null;
  /** cash cover now, same definition and inputs as the cockpit */
  cover_today?: number;
  /** "over 36 months" for a new location; absent means 12 months */
  horizon_label?: string;
  paths: { month: number; do_nothing: number; plan: number }[];
  warning?: string;
};

export type TrackedAction = {
  level?: "monthly" | "weekly";
  initiative_id?: string;
  id: string;
  session_id: string;
  decision_id: string;
  title: string;
  text: string;
  owner: string;
  due: string;
  status: "todo" | "doing" | "done" | "blocked" | "cancelled";
  /** a named person, not just a role; confirmation happens in the product for now */
  assignee?: { name: string; email?: string };
  created_at: string;
  updated_at: string;
};

export type PlanInitiative = {
  id: string;
  key: string;
  title: string;
  summary: string;
  owner_agent: AgentId;
  owner_role: string;
  kind: "hire" | "spend" | "test" | "soft";
  /** quarter 1..4 in which it starts */
  quarter: number;
  start_date: string;
  levers: { lever_id: string; label: string; delta: string }[];
  cost: number;
  /** net 12-month gain, scaled to the months left after the start and its lead time */
  benefit: Estimate;
  payback_months: number | null;
  lead_days: number;
  reversibility: "free" | "costly";
  p_positive: number;
  tier: Tier;
  /** initiative key that must have finished in an earlier quarter */
  depends_on?: string;
  /** how the result will be separated from the market (spec: attribution risk) */
  attribution: { method: "geo_holdout" | "before_after" | "none"; note: string };
  /** soft initiatives rest on a causal assumption the CEO can edit */
  assumption?: { text: string; value: number; unit: string; min: number; max: number; step: number };
  status: "planned" | "approved" | "at_risk" | "done" | "dropped" | "reversed";
  latest_benefit_p50?: number;
  ledger_id?: string;
};

export type PlanChange = { at: string; kind: "created" | "cadence" | "variance" | "completion" | "approved" | "replan" | "exception" | "edit"; text: string };

export type StandingPlan = {
  id: string;
  created_at: string;
  updated_at: string;
  goal: { metric: string; baseline: number; target: number; target_low: number; tier: Tier; tier_reason: string; owner: "Chair" };
  quarters: { q: number; label: string; start: string; status: "proposed" | "locked" | "done"; spend_cap: number; initiative_ids: string[] }[];
  initiatives: PlanInitiative[];
  considered: { key: string; title: string; reason: string }[];
  solver: { name: string; status: string; gap_note: string; variables: number; constraints: number; runtime_ms: number };
  changelog: PlanChange[];
};

export type DecisionPackage = {
  id: string;
  session_id: string;
  question: string;
  decision_class: DecisionClass;
  tier: Tier;
  tier_reason: string;
  snapshot_version: string;
  program_id: string;
  recommendation: string;
  recommended_option_id: string;
  options: PackageOption[];
  frontier: FrontierPoint[];
  tradeoff_statement: string;
  assumptions: Assumption[];
  failure_scenario: { text: string; trigger: string; prov: Provenance };
  challenger: { kind: string; text: string; resolved: boolean }[];
  steps: { text: string; owner: string; due: string }[];
  watch: WatchMetric[];
  omissions: string[];
  card?: DecisionCardData;
  rejected?: { reason: string; at: string };
  approved?: { option_id: string; at: string };
  computed_at: string;
  solver: { name: string; gap_pct: number; seed: number; draws: number; runtime_ms: number; variables?: number; constraints?: number };
  /** Chance constraint on the optimum: cash above the floor in at least `target` of simulations. */
  chance_constraint?: { target: number; stress_z: number; breach: number | null; breach_unprotected: number | null; met: boolean } | null;
  /** What scored decisions have taught the model so far. */
  calibration?: { n_scored: number; inside: number; sigma_scale: number; channel_mult: number; rep_mult: number; capacity_mult: number } | null;
  rationale?: GroundedText;
  groundedness?: { numerals: number; resolved: number; stripped: string[] };
  llm?: { mode: "live" | "scripted"; model?: string; calls: number; input_tokens: number; output_tokens: number; note?: string };
  shadow_prices?: { cash_floor: number; outbound_capacity: number };
  tornado?: { param: string; low: number; high: number }[];
  constraints_added?: string[];
  qualitative_notes?: string[];
  program_object?: Record<string, unknown>;
  horizon_label?: string;
  /** Model-specific results for location and pricing decisions. */
  analysis?: { title: string; rows: [string, string][]; chart?: { kind: "band"; title: string; x_label: string; y_label: string; points: { x: number; p10: number; p50: number; p90: number }[]; mark?: number } };
  /** Thompson-sampling ad test, offered when the board can't give a firm answer. */
  test_plan?: TestPlan | null;
};

export type TestPlan = {
  method: "thompson_sampling";
  budget_month: number;
  months: number;
  draws: number;
  channels: { channel: string; label: string; tried: boolean; p_best: number; test_spend: number; return_p50: number; p_pays: number }[];
  breakeven_cost_per_buyer: number | null;
  rule: string;
};

export type SessionPhase =
  | "convene"
  | "briefing"
  | "proposals"
  | "quantification"
  | "debate"
  | "challenge"
  | "arbitration"
  | "package";

export type SessionEventType =
  | "session.opened"
  | "phase.changed"
  | "agent.thinking"
  | "agent.position"
  | "agent.objection"
  | "program.compiled"
  | "solver.started"
  | "solver.result"
  | "simulation.result"
  | "challenger.finding"
  | "arbitration.result"
  | "package.ready"
  | "session.abstained"
  | "error";

export type SessionEvent = {
  type: SessionEventType;
  session_id: string;
  phase: SessionPhase;
  seq: number;
  payload: Record<string, unknown>;
};

export type BoardSession = {
  id: string;
  question: string;
  horizon_months: number;
  depth: "standard" | "deep";
  participants: AgentId[];
  created_at: string;
  status: "queued" | "running" | "complete" | "abstained" | "error";
  package_id?: string;
};

/** A metric the decision promised to move, with a machine-readable reversal trigger. */
export type WatchMetric = {
  metric: string;
  current: string;
  trigger: string;
  prov: Provenance;
  metric_id?: string;
  /** value at commit, in the metric's own unit */
  value?: number;
  threshold?: number;
  direction?: "below" | "above";
  /** what the trigger says to do */
  action?: "revert" | "reconvene" | "freeze";
  kind?: "money" | "count" | "pct";
};

export type Lifecycle = "approved" | "in_progress" | "live" | "measurable" | "scored" | "reversed";

export type LedgerEntry = {
  id: string;
  title: string;
  decision_class: DecisionClass;
  committed_at: string;
  approver: string;
  predicted: Estimate;
  realized: number | null;
  status: "tracking" | "inside" | "outside_high" | "outside_low";
  variance_note?: string;
  months_elapsed: number;
  source?: "decision" | "plan";
  session_id?: string;
  initiative_id?: string;
  watch?: WatchMetric[];
  /** how realized impact is separated from the market */
  attribution?: "geo_holdout" | "before_after" | "none";
  reversed?: { at: string; trigger: string; note: string };
  /** derived when listed, never stored */
  lifecycle?: Lifecycle;
  progress?: { done: number; total: number; next_due?: string; overdue: number; blocked: number; days_live?: number };
  watch_now?: { metric_id: string; value: number | null; source: "close" | "commit"; fired: boolean; distance_pct: number | null }[];
  score_suggestion?: { realized: number; basis: string } | null;
  scored_by?: "books" | "measured";
};

/** One month's close, entered from the cockpit prompt. Partial saves are allowed. */
export type MonthClose = {
  period: string;
  figures: { revenue: number | null; direct_cost: number | null; opex: number | null; cash: number | null };
  watch: Record<string, number | null>;
  judgement?: { id: string; question: string; answer: string };
  skipped?: boolean;
  saved_at: string;
  complete: boolean;
};

export type Recommendation = {
  key: string;
  kind: "decision" | "rule" | "abstention";
  title: string;
  why: string;
  horizon: "now" | "quarter" | "watch";
  value_at_stake: Estimate | null;
  /** one plain sentence saying what the headline figure is */
  stake_meaning?: string | null;
  tier: Tier;
  effort: string;
  rank_reason: string;
  source: string;
  raised_at: string;
  outcome?: { net_gain: Estimate; cost: number; payback_months: number | null; objective: string };
  question?: string;
  fix?: { title: string; href: string };
  can_add_to_plan?: boolean;
  /** what doing nothing costs, in one line */
  if_ignored?: string;
};

export type GateStatus = "pass" | "warn" | "fail";

export type DataHealth = {
  overall: Tier;
  classes: { decision_class: DecisionClass; label: string; tier: Tier }[];
  gates: {
    id: string;
    label: string;
    test: string;
    threshold: string;
    observed: string;
    status: GateStatus;
    fix?: string;
  }[];
  sources: { name: string; kind: "upload" | "manual" | "connector"; last_ingested: string; freshness: GateStatus; rows: number }[];
  remediation: { id: string; href?: string; title: string; why: string; confidence_gain: number; effort: string; unlocks?: string }[];
};
