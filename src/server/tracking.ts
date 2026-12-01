/**
 * Decision tracking: lifecycle state, step progress, watch metrics against their triggers, and
 * the monthly close that feeds them. Everything here is derived from stored facts (ledger entries,
 * actions, closes, the company's months). Nothing is asked of the CEO that can be computed.
 */
import type { LedgerEntry, Lifecycle, MonthClose, TrackedAction, WatchMetric } from "@/lib/types";
import type { CompanyState } from "@/lib/company";
import { periodLabel } from "@/lib/company";

/** Days after go-live before a decision is judged. Two monthly closes is the minimum signal. */
export const MEASURABLE_DAYS = 60;
const DAY = 86_400_000;
const today = () => new Date().toISOString().slice(0, 10);

const opOf = (m: { revenue: number | null; direct_cost: number | null; opex: number | null }) => (m.revenue ?? 0) - (m.direct_cost ?? 0) - (m.opex ?? 0);

/** Latest value for a metric: from a confirmed close when there is one, otherwise the value at commit. */
export function latestWatchValue(metricId: string, allCloses: MonthClose[], company: CompanyState, since?: string): { value: number | null; source: "close" | "commit" } {
  // A trigger is judged only on results that arrived after the decision was approved.
  const closes = since ? allCloses.filter((c) => c.saved_at >= since) : allCloses;
  const months = company.months.filter((m) => m.revenue != null && m.cash != null);
  const last = months.at(-1);
  const derived: Record<string, () => number | null> = {
    "cash_balance.latest": () => last?.cash ?? null,
    "revenue.month.latest": () => last?.revenue ?? null,
    "gross_margin_pct.latest": () => (last?.revenue ? ((last.revenue - (last.direct_cost ?? 0)) / last.revenue) * 100 : null),
    cost_per_lead: () => {
      const leads = closes.find((c) => c.watch["leads.month"] != null)?.watch["leads.month"];
      const spend = (company.commercial.spend_meta ?? 0) + (company.commercial.spend_google ?? 0) + (company.commercial.spend_outbound ?? 0);
      return leads ? spend / leads : null;
    },
  };
  const fromClose = closes.find((c) => c.watch[metricId] != null)?.watch[metricId];
  if (fromClose != null) return { value: fromClose, source: "close" };
  const d = derived[metricId]?.();
  if (d != null && closes.some((c) => c.complete)) return { value: d, source: "close" };
  return { value: null, source: "commit" };
}

export function deriveEntry(e: LedgerEntry, all: TrackedAction[], closes: MonthClose[], company: CompanyState, overlapping: number): LedgerEntry {
  const mine = all.filter((a) => a.decision_id === e.id && a.status !== "cancelled");
  const done = mine.filter((a) => a.status === "done");
  const open = mine.filter((a) => a.status !== "done");
  const t = today();
  const nextDue = open.map((a) => a.due).sort()[0];
  const goLive = done.length && done.length === mine.length ? done.map((a) => a.updated_at).sort().at(-1)! : null;
  const daysLive = goLive ? Math.floor((Date.now() - Date.parse(goLive)) / DAY) : e.months_elapsed ? e.months_elapsed * 30 : undefined;
  const postCloses = goLive ? closes.filter((c) => c.complete && c.saved_at >= goLive) : [];

  let lifecycle: Lifecycle;
  if (e.reversed) lifecycle = "reversed";
  else if (e.realized != null) lifecycle = "scored";
  else if (!mine.length) lifecycle = (e.months_elapsed ?? 0) * 30 >= MEASURABLE_DAYS ? "measurable" : "live";
  else if (!done.length) lifecycle = "approved";
  else if (open.length) lifecycle = "in_progress";
  else lifecycle = (daysLive ?? 0) >= MEASURABLE_DAYS || postCloses.length >= 2 ? "measurable" : "live";

  const watch_now = (e.watch ?? [])
    .filter((w): w is WatchMetric & { metric_id: string; threshold: number } => !!w.metric_id && w.threshold != null)
    .map((w) => {
      const latest = latestWatchValue(w.metric_id, closes, company, e.committed_at);
      const v = latest.value ?? w.value ?? null;
      // Only a value from a close after approval can fire the trigger; the value at approval is the baseline.
      const fired = latest.value != null && (w.direction === "below" ? latest.value < w.threshold : latest.value > w.threshold);
      const distance = v != null && w.threshold ? ((w.direction === "below" ? v - w.threshold : w.threshold - v) / Math.abs(w.threshold)) * 100 : null;
      return { metric_id: w.metric_id, value: v, source: latest.value != null ? latest.source : ("commit" as const), fired, distance_pct: distance };
    });

  // A suggested score from the books: operating profit since go-live versus the three months before the decision.
  let score_suggestion: LedgerEntry["score_suggestion"] = null;
  if (lifecycle === "measurable" && postCloses.length >= 1) {
    const commitPeriod = e.committed_at.slice(0, 7);
    const before = company.months.filter((m) => m.period < commitPeriod && m.revenue != null).slice(-3);
    const after = company.months.filter((m) => postCloses.some((c) => c.period === m.period));
    if (before.length && after.length) {
      const pre = before.reduce((s, m) => s + opOf(m), 0) / before.length;
      const post = after.reduce((s, m) => s + opOf(m), 0) / after.length;
      const share = Math.max(1, overlapping);
      const realized = ((post - pre) * 12) / share;
      score_suggestion = {
        realized,
        basis: `Operating profit averaged ${Math.round(post - pre).toLocaleString("en-US")} a month ${post >= pre ? "above" : "below"} the three months before the decision over ${after.length} closed month${after.length > 1 ? "s" : ""} (${after.map((m) => periodLabel(m.period)).join(", ")}), annualised${share > 1 ? ` and split across ${share} decisions live at the same time` : ""}. Method: before and after.`,
      };
    }
  }

  return {
    ...e,
    lifecycle,
    progress: { done: done.length, total: mine.length, next_due: nextDue, overdue: open.filter((a) => a.due < t && a.status !== "blocked").length, blocked: open.filter((a) => a.status === "blocked").length, days_live: lifecycle === "live" || lifecycle === "measurable" ? daysLive : undefined },
    watch_now,
    score_suggestion,
  };
}

export function deriveLedger(entries: LedgerEntry[], all: TrackedAction[], closesList: MonthClose[], company: CompanyState) {
  const first = entries.map((e) => deriveEntry(e, all, closesList, company, 1));
  const live = first.filter((e) => e.lifecycle === "live" || e.lifecycle === "measurable").length;
  return first.map((e) => (e.lifecycle === "measurable" ? deriveEntry(e, all, closesList, company, live) : e));
}

// ---- monthly close ------------------------------------------------------------------------

const nextPeriod = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  const d = new Date(Date.UTC(y, m, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

/** The month waiting to be closed: the one after the latest month on file, once that month has ended. */
export function dueClose(company: CompanyState, closesList: MonthClose[]) {
  const months = company.months.filter((m) => m.revenue != null);
  const last = months.at(-1)?.period;
  if (!last) return null;
  let period = nextPeriod(last);
  const now = new Date();
  const current = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
  // skip months the CEO already marked "nothing changed"
  while (closesList.some((c) => c.period === period && c.skipped) && period < current) period = nextPeriod(period);
  if (period >= current) return null;
  return period;
}

const NAMES: Record<string, string> = { "leads.month": "Qualified leads this month" };

/** What the close asks: four figures, only the watch metrics the system can't derive, and at most one judgement question. */
export function closeQuestions(company: CompanyState, entries: LedgerEntry[], all: TrackedAction[], closesList: MonthClose[]) {
  const active = entries.filter((e) => !e.reversed && e.realized == null).sort((a, b) => b.committed_at.localeCompare(a.committed_at));
  const derivable = new Set(["cash_balance.latest", "revenue.month.latest", "gross_margin_pct.latest", "cost_per_lead"]);
  const ids: string[] = [];
  for (const e of active) for (const w of e.watch ?? []) if (w.metric_id && !derivable.has(w.metric_id) && !ids.includes(w.metric_id) && ids.length < 3) ids.push(w.metric_id);
  const watch = ids.map((id) => {
    const latest = latestWatchValue(id, closesList, company);
    const fallback = id === "leads.month" ? company.commercial.leads_per_month : null;
    return { metric_id: id, label: NAMES[id] ?? id, last: latest.value ?? fallback ?? null };
  });
  const derived = active.flatMap((e) => (e.watch ?? []).filter((w) => w.metric_id && derivable.has(w.metric_id)).map((w) => w.metric)).filter((v, i, a) => a.indexOf(v) === i);
  const hiresPending = all.some((a) => a.status !== "done" && a.status !== "cancelled" && /offer accepted|start date|requisition/i.test(a.text));
  const judgement = hiresPending
    ? { id: "reps_started", question: "Did the new hires start on time?", options: ["Yes", "Late", "Didn't happen"] }
    : { id: "unusual", question: "Did anything unusual hit this month?", options: ["No", "A big client won or lost", "A one-off cost", "Something else"] };
  const scoring = active[0]?.title;
  return { watch, derived, judgement, buys: scoring ? `This scores "${scoring}" against its prediction and tightens next quarter's forecast.` : "This keeps the Dashboard current and tightens next quarter's forecast." };
}
