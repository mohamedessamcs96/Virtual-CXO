"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BoardSession,
  DataHealth,
  DecisionPackage,
  DriverNode,
  KpiTile,
  LedgerEntry,
  Lever,
  QueueItem,
  RiskFlag,
  TrackedAction,
  StandingPlan,
  MonthClose,
  Recommendation,
  AgentId,
  Estimate,
} from "./types";
import type { CompanyState, MonthRow } from "./company";

/** Swap to the FastAPI core-api by setting NEXT_PUBLIC_API_BASE, e.g. https://api.example.com */
export const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "/api";

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

// Plain-language explanations for error codes the server sends without a message.
const CODE_TEXT: Record<string, string> = {
  unauthorized: "Your sign-in has expired. Sign in again to continue; nothing you saved is lost.",
  not_found: "This item no longer exists. It may have been deleted, or the link belongs to another account.",
  session_not_found: "This board session doesn't exist in your account. It may have been deleted, or the link belongs to another account.",
  method_not_allowed: "The app sent a request the server doesn't accept. Refresh the page to load the latest version.",
  invalid: "Some figures weren't accepted. Check the highlighted fields and try again.",
  invalid_request: "Some of what was sent isn't valid. Check what you entered and try again.",
  question_required: "Type a question for the board first.",
  already_locked: "This quarter is already locked, so there's nothing to lock.",
  not_locked: "This quarter isn't locked, so there's nothing to reopen.",
  note_required: "Add a short note saying why, then try again.",
  reason_required: "Add a short reason, then try again.",
  nothing_to_change: "Nothing changed: the new values are the same as the current ones.",
  already_reversed: "This decision was already reversed.",
  option_infeasible: "This option breaks one of your limits (most often the cash floor), so it can't be approved. Pick another option, or change your limits in Settings.",
  onboarding_required: "Finish entering your company numbers first; the board needs them for every answer.",
  storage_unavailable: "The server can't reach its database right now. Your data is safe; try again in a minute.",
  unsupported_media_type: "The app sent data in a format the server doesn't accept. Refresh the page and try again.",
};

/** A useful sentence for any failed request: the server's message, else one for its code, else one for its HTTP status. */
export function explainError(status: number, body?: { message?: string; error?: string; issues?: unknown; missing?: unknown } | null): string {
  if (body?.message) return body.message;
  if (body?.error === "incomplete" && Array.isArray(body.missing) && body.missing.length) return `Some required figures are missing: ${body.missing.join(", ")}.`;
  if (Array.isArray(body?.issues) && body.issues.length) {
    const where = (p?: (string | number)[] | string) => (Array.isArray(p) ? p.map((x) => (typeof x === "number" ? `#${x + 1}` : x.replace(/_/g, " "))).join(" › ") : p);
    const list = (body.issues as { path?: (string | number)[] | string; message?: string }[]).slice(0, 3).map((i) => (i.path?.length ? `${where(i.path)}: ${i.message ?? "invalid value"}` : (i.message ?? String(i))));
    return `Some figures weren't accepted: ${list.join("; ")}.`;
  }
  if (body?.error && CODE_TEXT[body.error]) return CODE_TEXT[body.error];
  if (status === 401) return CODE_TEXT.unauthorized;
  if (status === 403) return "Your account doesn't have permission to do this.";
  if (status === 404) return CODE_TEXT.not_found;
  if (status === 409) return "This conflicts with a change made in the meantime. Refresh the page and try again.";
  if (status === 413) return "That's too large to upload. Split the file or remove unused columns, then try again.";
  if (status === 429) return "Too many requests in a short time. Wait a minute and try again.";
  if (status === 502 || status === 503 || status === 504) return "The server is unreachable or still starting up. Wait about 30 seconds and try again.";
  if (status >= 500) return "The server hit an unexpected error. Your data is safe. Try again; if it keeps happening, tell us what you were doing.";
  return `The request failed (error ${status}). Try again.`;
}

/** The message for a thrown error: an ApiError's explanation, a lost connection, or a fallback that still says what happened. */
export function errorText(e: unknown, fallback = "That didn't work, and no reason was given. Try again."): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof TypeError) return NETWORK;
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

const NETWORK = "Couldn't reach the server. Check your internet connection and try again.";

async function request<T>(path: string, init?: RequestInit & { idempotencyKey?: string }): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init?.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/v1${path}`, { ...init, headers: { ...headers, ...(init?.headers as object) } });
  } catch {
    throw new ApiError(0, NETWORK, "network");
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { message?: string; error?: string } | null;
    throw new ApiError(res.status, explainError(res.status, j), j?.error);
  }
  return res.json() as Promise<T>;
}

const post = <T,>(path: string, body: unknown, idempotencyKey?: string) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body), idempotencyKey });

export type RunwayCross = { months: number | null; period: string | null; label: string | null; extrapolated: boolean };

/** The Scenario Lab's result, as the Django backend returns it (backend/core/quant/scenario.py). */
export type SimResult = {
  op_profit: Estimate;
  delta_vs_today: number;
  runway: Estimate;
  cover_today: number;
  min_cash: number;
  cash_floor: number;
  floor_breach_month: string | null;
  cash_path: { period: string; p50: number; p10: number; p90: number; band: [number, number] }[];
  /** Monthly revenue and operating profit on this plan (older backends don't send them). */
  revenue_path?: { period: string; p50: number; p10: number; p90: number; band: [number, number] }[];
  profit_path?: { period: string; p50: number; p10: number; p90: number; band: [number, number] }[];
  /** Today's monthly run-rate (average of the last 3 months), the level both curves start from. */
  monthly_today?: { revenue: number; profit: number };
  /** When the median cash path crosses the floor and zero; past month 12 it extrapolates month 12's pace. */
  lasts?: { floor: RunwayCross; zero: RunwayCross; monthly_change_m12: number; lookahead: number };
  cash_in?: { amount: number; month: number; label: string } | null;
  tornado: { param: string; low: number; high: number; swing: number }[];
  components: Record<"meta" | "google" | "outbound" | "reps" | "price" | "utilization" | "opex" | "hires" | "discount" | "client", number>;
  collection_cash: number;
  warnings: { lever_id: string; text: string }[];
  computed_ms: number;
};

// ---- queries ---------------------------------------------------------------

export const useKpis = () =>
  useQuery({ queryKey: ["kpis"], queryFn: () => request<{ snapshot_version: string; kpis: KpiTile[]; risk_flags: RiskFlag[] }>("/kpis") });

export const useDriverTree = () =>
  useQuery({ queryKey: ["driver-tree"], queryFn: () => request<{ root: DriverNode; snapshot_version: string }>("/driver-tree") });

export const useAlerts = () => useQuery({ queryKey: ["alerts"], queryFn: () => request<{ items: QueueItem[] }>("/alerts") });

export const useLevers = () => useQuery({ queryKey: ["levers"], queryFn: () => request<{ levers: Lever[] }>("/levers") });

export const useDataHealth = () => useQuery({ queryKey: ["data-health"], queryFn: () => request<DataHealth>("/data-health") });

export const useLedger = () =>
  useQuery({ queryKey: ["ledger"], queryFn: () => request<{ entries: LedgerEntry[]; subscription_monthly: number; subscription_months: number; subscription_paid: number; value_series: { period: string; value: number; predicted: number; cost: number }[] }>("/decisions") });

export const useSessions = () =>
  useQuery({ queryKey: ["sessions"], queryFn: () => request<{ sessions: BoardSession[] }>("/board-sessions") });

export const useSession = (id: string) =>
  useQuery({ queryKey: ["session", id], queryFn: () => request<BoardSession>(`/board-sessions/${id}`), meta: { inline: true } });

export const usePackage = (id: string | undefined, enabled = true) =>
  useQuery({
    queryKey: ["package", id],
    queryFn: () => request<DecisionPackage>(`/decision-packages/${id}`),
    enabled: !!id && enabled,
  });

// ---- mutations -------------------------------------------------------------

export function useCreateSession() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { question: string; horizon_months: number; depth: "standard" | "deep"; participants: AgentId[]; inputs?: Record<string, number | string> }) =>
      // Idempotent on question text within a window (§13.4): a double click can't start two sessions.
      post<BoardSession>("/board-sessions", { ...body, objective_override: null }, `${body.question}:${Math.floor(Date.now() / 600_000)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sessions"] }),
  });
}

export function useOverrideAssumption(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { assumption_id?: string; value?: number; reset?: boolean }) =>
      post<DecisionPackage>(`/decision-packages/${packageId}/assumptions`, body),
    onSuccess: (pkg) => qc.setQueryData(["package", packageId], pkg),
  });
}

export function useCommitDecision(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: (body: { option_id: string; planned_start: string }) =>
      post<LedgerEntry>(`/decisions/${packageId}/commit`, body, `commit:${packageId}:${body.option_id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ledger"] });
      qc.invalidateQueries({ queryKey: ["actions"] });
      qc.invalidateQueries({ queryKey: ["package", packageId] });
    },
  });
}

export function useRejectDecision(packageId: string) {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: (body: { reason: string }) => post<DecisionPackage>(`/decision-packages/${packageId}/reject`, body),
    onSuccess: (pkg) => qc.setQueryData(["package", packageId], pkg),
  });
}

export function useRecordOutcome() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (b: { id: string; realized: number; note?: string }) => post<LedgerEntry>(`/decisions/${b.id}/outcomes`, { realized: b.realized, note: b.note }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ledger"] }),
  });
}

/** The company's saved state (settings, roster, profile). */
export const useCompany = () => useQuery({ queryKey: ["company"], queryFn: () => request<CompanyState>("/company") });

export const useConnectors = () => useQuery({ queryKey: ["connectors"], queryFn: () => request<{ connectors: { id: string; name: string; kind: string; state: string }[] }>("/connectors") });

export const usePlan = () => useQuery({ queryKey: ["plan"], queryFn: () => request<{ plan: StandingPlan | null }>("/plan") });

/** Any plan operation (generate, approve, reforecast, replan, variance, edit). The response is the updated plan. */
export function usePlanAction() {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: async (b: { path: string; body?: unknown }) => {
      const r = await post<StandingPlan | { plan: StandingPlan; question: string }>(`/plan/${b.path}`, b.body ?? {});
      return r;
    },
    onSuccess: (r) => {
      const plan = "plan" in r ? r.plan : r;
      qc.setQueryData(["plan"], { plan });
      qc.invalidateQueries({ queryKey: ["actions"] });
      qc.invalidateQueries({ queryKey: ["ledger"] });
    },
  });
}

export const useActions = () => useQuery({ queryKey: ["actions"], queryFn: () => request<{ actions: TrackedAction[] }>("/actions") });

export type ActionPatch = { id: string; status?: Exclude<TrackedAction["status"], "cancelled">; owner?: string; due?: string; assignee_name?: string; assignee_email?: string };

/** Edit a step: status, owner, date or the named person doing it. Optimistic, rolled back on error. */
export function useUpdateAction() {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: ({ id, ...b }: ActionPatch) => post<TrackedAction>(`/actions/${id}`, b),
    onMutate: async (b) => {
      await qc.cancelQueries({ queryKey: ["actions"] });
      const prev = qc.getQueryData<{ actions: TrackedAction[] }>(["actions"]);
      if (prev) qc.setQueryData(["actions"], { actions: prev.actions.map((a) => (a.id === b.id ? { ...a, ...(b.status ? { status: b.status } : {}), ...(b.owner ? { owner: b.owner } : {}), ...(b.due ? { due: b.due } : {}) } : a)) });
      return { prev };
    },
    onError: (_e, _b, ctx) => ctx?.prev && qc.setQueryData(["actions"], ctx.prev),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["actions"] });
      qc.invalidateQueries({ queryKey: ["ledger"] });
    },
  });
}

export function useReverseDecision() {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: (b: { id: string; metric_id?: string; note?: string }) => post<LedgerEntry>(`/decisions/${b.id}/reverse`, b),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ledger"] });
      qc.invalidateQueries({ queryKey: ["actions"] });
      qc.invalidateQueries({ queryKey: ["plan"] });
    },
  });
}

export function useScoreFromBooks() {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: (id: string) => post<LedgerEntry>(`/decisions/${id}/outcomes`, { use_books: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ledger"] });
      qc.invalidateQueries({ queryKey: ["plan"] });
    },
  });
}

export type CloseInfo = {
  /** Months still to close, and whether the board refuses to advise until the books reach `unblocks_at`. */
  catch_up?: { months: string[]; board_blocked: boolean; unblocks_at: string };
  due: { period: string; label: string } | null;
  draft: MonthClose | null;
  prefill: MonthRow | null;
  last_close: MonthClose | null;
  watch: { metric_id: string; label: string; last: number | null }[];
  derived: string[];
  judgement: { id: string; question: string; options: string[] };
  buys: string;
};
export const useClose = () => useQuery({ queryKey: ["close"], queryFn: () => request<CloseInfo>("/close") });

export function useSaveClose() {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: (b: { period: string; figures?: Partial<MonthClose["figures"]>; watch?: Record<string, number | null>; judgement?: MonthClose["judgement"]; skipped?: boolean }) => post<MonthClose>("/close", b),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["close"] });
      if (r.complete || r.skipped) qc.invalidateQueries();
    },
  });
}

export const useRecommendations = () =>
  useQuery({ queryKey: ["recommendations"], queryFn: () => request<{ items: Recommendation[]; dismissed: { key: string; title: string; reason: string; at: string }[] }>("/recommendations") });

export function useDismissRecommendation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { inline: true }, // the screen shows this error itself
    mutationFn: (b: { key: string; title: string; reason: string }) => post<{ ok: true }>(`/recommendations/${encodeURIComponent(b.key)}/dismiss`, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["recommendations"] }),
  });
}

export const usePresets = () =>
  useQuery({ queryKey: ["presets"], queryFn: () => request<{ presets: { id: string; name: string; description: string; levers: Record<string, number> }[] }>("/scenarios/presets"), staleTime: 300_000 });

export const simulateScenario = (levers: Record<string, number>) => post<SimResult>("/scenarios/simulate", { levers });

export const askAgent = (agent: AgentId, question: string) =>
  post<{ agent: AgentId; answer: string; snapshot_version: string; citations: string[]; mode: "live" | "scripted"; model?: string; fallback_reason?: string }>(`/agents/${agent}/ask`, { question });

export const uploadFile = (name: string) =>
  post<{
    job_id: string;
    file: string;
    sheet: string;
    rows: number;
    mapping: { source: string; sample: string; target: string; confidence: number }[];
  }>("/ingest/files", { name });

/** Save the whole company record (the same one onboarding fills in). */
export const saveCompany = (c: CompanyState) => request<CompanyState>("/company", { method: "PUT", body: JSON.stringify(c) });

export const saveOnboarding = (answers: unknown) => post<{ ok: boolean }>("/onboarding/current/answers", answers);
