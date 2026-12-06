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
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit & { idempotencyKey?: string }): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init?.idempotencyKey) headers["Idempotency-Key"] = init.idempotencyKey;
  const res = await fetch(`${API_BASE}/v1${path}`, { ...init, headers: { ...headers, ...(init?.headers as object) } });
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new ApiError(res.status, j?.message ?? `${res.status} ${res.statusText}`);
  }
  return res.json() as Promise<T>;
}

const post = <T,>(path: string, body: unknown, idempotencyKey?: string) =>
  request<T>(path, { method: "POST", body: JSON.stringify(body), idempotencyKey });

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
  useQuery({ queryKey: ["session", id], queryFn: () => request<BoardSession>(`/board-sessions/${id}`) });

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
    mutationFn: (id: string) => post<LedgerEntry>(`/decisions/${id}/outcomes`, { use_books: true }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ledger"] });
      qc.invalidateQueries({ queryKey: ["plan"] });
    },
  });
}

export type CloseInfo = {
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
    mutationFn: (b: { key: string; title: string; reason: string }) => post<{ ok: true }>(`/recommendations/${encodeURIComponent(b.key)}/dismiss`, b),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["recommendations"] }),
  });
}

export const usePresets = () =>
  useQuery({ queryKey: ["presets"], queryFn: () => request<{ presets: { id: string; name: string; description: string; levers: Record<string, number> }[] }>("/scenarios/presets"), staleTime: 300_000 });

export const simulateScenario = (levers: Record<string, number>) => post<SimResult>("/scenarios/simulate", { levers });

export const askAgent = (agent: AgentId, question: string) =>
  post<{ agent: AgentId; answer: string; snapshot_version: string; citations: string[]; mode: "live" | "scripted"; model?: string }>(`/agents/${agent}/ask`, { question });

export const uploadFile = (name: string) =>
  post<{
    job_id: string;
    file: string;
    sheet: string;
    rows: number;
    mapping: { source: string; sample: string; target: string; confidence: number }[];
  }>("/ingest/files", { name });

export const saveOnboarding = (answers: unknown) => post<{ ok: boolean }>("/onboarding/current/answers", answers);
