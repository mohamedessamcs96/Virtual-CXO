/**
 * core-api (spec §13.1). Every endpoint is scoped to the signed-in company (tenant id from the
 * verified session, never from the request body, §15.1) and computed from that company's state.
 */
import type { NextRequest } from "next/server";
import { after } from "next/server";
import * as z from "zod/v4";
import { SUBSCRIPTION_MONTHLY } from "@/lib/mock/data";
import { emptyCompany, missingRequired, type CompanyState } from "@/lib/company";
import type { AgentId, BoardSession, LedgerEntry, TrackedAction } from "@/lib/types";
import { DOMAIN_AGENTS } from "@/lib/agents";
import { actions, companies, ledger, sessions, redisEnvNames, storageMode, StorageUnavailableError } from "@/server/store";
import { readSession, SESSION_COOKIE } from "@/server/auth";
import { deriveSnapshot } from "@/server/analytics";
import { rerunWithOverrides, runSession } from "@/server/board/orchestrator";
import { simulateScenario } from "@/server/quant/scenario";
import { askAgent } from "@/server/board/ask";
import { llmEnabled, MODEL } from "@/server/board/llm";

/** Board sessions keep running after the response (after()); give them room on serverless hosts. */
export const maxDuration = 300;

type Ctx = { params: Promise<{ path: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });
const notFound = (what = "not_found") => json({ error: what }, 404);
const unauthorized = () => json({ error: "unauthorized" }, 401);
const needsOnboarding = () => json({ error: "onboarding_required", message: "Complete onboarding to see your company's analytics." }, 409);

async function tenantOf(req: NextRequest) {
  const s = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
  return s?.email ?? null;
}

async function confirmedCompany(tenant: string) {
  const c = await companies.get(tenant);
  return c?.status === "confirmed" ? c : null;
}

async function getImpl(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const [res, id] = path;
  if (res === "status") return json({ llm: llmEnabled() ? "live" : "scripted", model: llmEnabled() ? MODEL : null, solver: "HiGHS (WASM)", storage: storageMode(), redis_env: redisEnvNames() });

  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();

  if (res === "company") return json((await companies.get(tenant)) ?? emptyCompany(tenant));

  const company = await confirmedCompany(tenant);
  if (!company) return needsOnboarding();
  const snap = deriveSnapshot(company);

  switch (res) {
    case "firm-state":
      return json({ tenant: snap.tenant, snapshot_version: snap.snapshot_version, snapshot_at: snap.snapshot_at });
    case "kpis":
      return json({ snapshot_version: snap.snapshot_version, kpis: snap.kpis, risk_flags: snap.risk_flags });
    case "driver-tree":
      return json({ snapshot_version: snap.snapshot_version, root: snap.driver_tree });
    case "levers":
      return json({ levers: snap.levers });
    case "alerts":
      return json({ items: snap.alerts });
    case "data-health":
      return json(snap.data_health);
    case "decisions":
      return json({ entries: await ledger.list(tenant), subscription_monthly: SUBSCRIPTION_MONTHLY });
    case "actions":
      return json({ actions: await actions.list(tenant) });
    case "board-sessions": {
      if (!id) return json({ sessions: await sessions.list(tenant) });
      const rec = await sessions.get(id, tenant);
      return rec ? json(rec.session) : notFound("session_not_found");
    }
    case "decision-packages": {
      const rec = id ? await sessions.get(id.replace(/^pkg-/, ""), tenant) : null;
      return rec?.package ? json(rec.package) : notFound("package_not_ready");
    }
  }
  return notFound();
}

const CreateSession = z.object({
  question: z.string().trim().min(8).max(500),
  horizon_months: z.number().int().min(3).max(24).default(12),
  depth: z.enum(["standard", "deep"]).default("standard"),
  participants: z.array(z.enum(DOMAIN_AGENTS as [AgentId, ...AgentId[]])).min(1).max(8),
});

const num = z.number().finite().nullable();
const CompanyInput = z.object({
  step: z.number().int().min(0).max(10).optional(),
  profile: z.object({ name: z.string().max(160), industry: z.string().max(80), size_band: z.string().max(40), country: z.string().max(60), currency: z.string().max(8), fiscal_start: z.string().max(20), revenue_band: z.string().max(40).optional() }),
  business: z.object({ pricing_model: z.string().max(40).optional(), collection_days: z.string().max(40).optional(), growth_stage: z.string().max(40).optional(), seasonality: z.string().max(60).optional(), constraints: z.array(z.string().max(80)).max(8).optional(), ruled_out: z.string().max(400).optional() }).optional(),
  objective: z.object({ objective: z.enum(["gross_profit_12m", "revenue_growth", "cash_preservation"]), cash_floor: num, max_headcount: num, no_borrowing: z.boolean(), revenue_plan_monthly: num }),
  months: z.array(z.object({ period: z.string().regex(/^\d{4}-\d{2}$/), revenue: num, direct_cost: num, opex: num, cash: num })).min(1).max(36),
  commercial: z.object({ spend_meta: num, spend_google: num, spend_outbound: num, leads_per_month: num, sales_reps: num, rep_cost: num, win_rate_pct: num, headcount: num, pipeline_coverage: num, utilization_pct: num, top_client_share_pct: num }),
  confirm: z.boolean().optional(),
});

async function saveCompany(req: NextRequest, tenant: string) {
  const parsed = CompanyInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "invalid", issues: parsed.error.issues.slice(0, 5) }, 400);
  const { confirm, ...data } = parsed.data;
  try {
    const existing = (await companies.get(tenant)) ?? emptyCompany(tenant);
    const next: CompanyState = { ...existing, ...data, step: data.step ?? existing.step, tenant };
    if (confirm) {
      const missing = missingRequired(next);
      if (missing.length) return json({ error: "incomplete", missing }, 422);
      next.status = "confirmed";
      next.confirmed_at = new Date().toISOString();
    }
    return json(await companies.save(next));
  } catch (error) {
    console.error("[onboarding] company save failed", error);
    if (error instanceof StorageUnavailableError) {
      return json({ error: "storage_unavailable", message: error.message }, 503);
    }
    return json({ error: "company_save_failed", message: "Company data could not be saved. Check the database connection and retry." }, 503);
  }
}

async function putImpl(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();
  if (path[0] === "company") return saveCompany(req, tenant);
  return notFound();
}

async function postImpl(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const [res, id, sub] = path;
  const tenant = await tenantOf(req);
  if (!tenant) return unauthorized();
  if (res === "company") return saveCompany(req, tenant);

  const company = await confirmedCompany(tenant);
  if (!company) return needsOnboarding();
  const body = await req.json().catch(() => ({}));

  switch (res) {
    case "board-sessions": {
      const parsed = CreateSession.safeParse(body);
      if (!parsed.success) return json({ error: "invalid_request", issues: parsed.error.issues }, 400);
      const d = parsed.data;
      const participants = d.depth === "standard" ? d.participants.slice(0, 4) : d.participants;
      // Idempotent on question text within a 10-minute window (§13.4)
      const recent = (await sessions.list(tenant)).find((s) => s.question === d.question && Date.now() - Date.parse(s.created_at) < 600_000 && s.status !== "error");
      if (recent) return json(recent, 200);
      const session: BoardSession = { id: `bs_${crypto.randomUUID().slice(0, 8)}`, question: d.question, horizon_months: d.horizon_months, depth: d.depth, participants, created_at: new Date().toISOString(), status: "queued" };
      await sessions.create(tenant, session);
      after(() => runSession(session.id));
      return json(session, 201);
    }

    case "decision-packages": {
      const sessionId = id.replace(/^pkg-/, "");
      const rec = await sessions.get(sessionId, tenant);
      if (!rec?.package) return notFound("package_not_ready");
      if (sub === "reject") {
        rec.package.rejected = { reason: String(body.reason ?? "").slice(0, 400), at: new Date().toISOString() };
        await sessions.save(rec);
        return json(rec.package);
      }
      if (sub !== "assumptions") return notFound();
      const overrides = body.reset ? {} : { ...rec.overrides, [String(body.assumption_id)]: Number(body.value) };
      const pkg = await rerunWithOverrides(sessionId, overrides);
      return pkg ? json(pkg) : notFound();
    }

    case "actions": {
      const status = z.enum(["todo", "doing", "done", "blocked"]).safeParse(body.status);
      if (!status.success) return json({ error: "invalid_request" }, 400);
      const a = await actions.setStatus(tenant, id, status.data);
      return a ? json(a) : notFound();
    }

    case "decisions": {
      if (sub !== "commit") return notFound();
      const rec = await sessions.get(id.replace(/^pkg-/, ""), tenant);
      if (!rec?.package) return notFound("package_not_ready");
      const pkg = rec.package;
      const opt = pkg.options.find((o) => o.option_id === body.option_id) ?? pkg.options[0];
      if (!opt.feasible) return json({ error: "option_infeasible" }, 409);
      const entry: LedgerEntry = { id: `d-${pkg.session_id}-${opt.option_id}`, title: opt.title, decision_class: pkg.decision_class, committed_at: new Date().toISOString(), approver: String(body.approver ?? "Owner / CEO"), predicted: opt.profit_impact, realized: null, status: "tracking", months_elapsed: 0 };
      // The decision becomes tracked actions with owners and dates.
      const now = new Date().toISOString();
      const items: TrackedAction[] = pkg.steps.map((st, i) => ({ id: `act-${pkg.session_id}-${i + 1}`, session_id: pkg.session_id, decision_id: entry.id, title: opt.title, text: st.text, owner: st.owner, due: st.due, status: "todo", created_at: now, updated_at: now }));
      await actions.addMany(tenant, items);
      rec.package = { ...pkg, approved: { option_id: opt.option_id, at: now } };
      await sessions.save(rec);
      return json(await ledger.add(tenant, entry), 201);
    }

    case "scenarios":
      return json(simulateScenario(body.levers ?? {}, company));

    case "agents": {
      if (sub !== "ask") return notFound();
      const q = String(body.question ?? "").slice(0, 1000);
      if (!q.trim()) return json({ error: "question_required" }, 400);
      return json(await askAgent(id as AgentId, q, company));
    }
  }
  return notFound();
}

/** Storage problems (e.g. no database on a serverless host) become a clear 503, not a bare 500. */
function guarded(fn: (req: NextRequest, ctx: Ctx) => Promise<Response>) {
  return async (req: NextRequest, ctx: Ctx) => {
    try {
      return await fn(req, ctx);
    } catch (error) {
      console.error("[api] request failed", error);
      if (error instanceof StorageUnavailableError) return json({ error: "storage_unavailable", message: error.message }, 503);
      return json({ error: "server_error", message: "Something went wrong on our side. Try again." }, 500);
    }
  };
}

export const GET = guarded(getImpl);
export const PUT = guarded(putImpl);
export const POST = guarded(postImpl);
