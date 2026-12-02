/**
 * core-api (spec §13.1). Every endpoint is scoped to the signed-in company (tenant id from the
 * verified session, never from the request body, §15.1) and computed from that company's state.
 */
import type { NextRequest } from "next/server";
import { after } from "next/server";
import * as z from "zod/v4";
import { SUBSCRIPTION_MONTHLY } from "@/lib/mock/data";
import { emptyCompany, missingRequired, type CompanyState } from "@/lib/company";
import type { AgentId, BoardSession, LedgerEntry, MonthClose, PlanChange as StandingPlanChange, TrackedAction } from "@/lib/types";

import { DOMAIN_AGENTS } from "@/lib/agents";
import { actions, audit, closes, companies, dismissals, ledger, plans, sessions, redisEnvNames, storageMode, StorageUnavailableError } from "@/server/store";
import { hasAuthSecret, readSession, SESSION_COOKIE } from "@/server/auth";
import { deriveSnapshot } from "@/server/analytics";
import { rerunWithOverrides, runSession } from "@/server/board/orchestrator";
import { simulateScenario } from "@/server/quant/scenario";
import { addInitiative, approveQuarter, dropInitiative, generatePlan, reforecast, replan } from "@/server/plan/engine";
import { closeQuestions, deriveLedger, dueClose } from "@/server/tracking";
import { buildRecommendations } from "@/server/recommendations";
import { scenarioPresets } from "@/server/quant/scenario";
import { askAgent } from "@/server/board/ask";
import { llmEnabled, MODEL, scriptedReason } from "@/server/board/llm";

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
  if (res === "status") return json({ llm: llmEnabled() ? "live" : "scripted", model: llmEnabled() ? MODEL : null, scripted_reason: scriptedReason(), auth_secret: hasAuthSecret(), solver: "HiGHS (WASM)", storage: storageMode(), redis_env: redisEnvNames() });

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
    case "decisions": {
      const [entries, acts, cl] = await Promise.all([ledger.list(tenant), actions.list(tenant), closes.list(tenant)]);
      return json({ entries: deriveLedger(entries, acts, cl, company), subscription_monthly: SUBSCRIPTION_MONTHLY });
    }
    case "close": {
      const [entries, acts, cl] = await Promise.all([ledger.list(tenant), actions.list(tenant), closes.list(tenant)]);
      const period = dueClose(company, cl);
      const lastMonth = company.months.filter((m) => m.revenue != null).at(-1) ?? null;
      const q = closeQuestions(company, entries, acts, cl);
      const longLabel = (pr: string) => new Date(pr + "-15T00:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
      return json({ due: period ? { period, label: longLabel(period) } : null, draft: period ? (cl.find((c) => c.period === period) ?? null) : null, prefill: lastMonth, last_close: cl.find((c) => c.complete || c.skipped) ?? null, ...q });
    }
    case "recommendations": {
      const plan = await plans.get(tenant);
      const inPlan = new Set((plan?.initiatives ?? []).filter((i) => i.status !== "dropped" && i.status !== "reversed").map((i) => i.key));
      return json(await buildRecommendations(company, await dismissals.list(tenant), inPlan));
    }
    case "scenarios":
      if (id === "presets") return json({ presets: await scenarioPresets(company) });
      return notFound();
    case "actions":
      return json({ actions: await actions.list(tenant) });
    case "plan":
      return json({ plan: (await plans.get(tenant)) ?? null });
    case "connectors":
      return json({ connectors: CONNECTORS });
    case "audit":
      return json({ events: await audit.list(tenant) });
    case "export": {
      await audit.log(tenant, "export", "Full tenant export");
      const recs = await sessions.list(tenant);
      const packages = (await Promise.all(recs.map((s) => sessions.get(s.id, tenant)))).map((r) => r?.package).filter(Boolean);
      return new Response(JSON.stringify({ exported_at: new Date().toISOString(), company, ledger: await ledger.list(tenant), actions: await actions.list(tenant), decision_packages: packages, audit_log: await audit.list(tenant) }, null, 2), {
        headers: { "Content-Type": "application/json", "Content-Disposition": `attachment; filename="mashura-export-${new Date().toISOString().slice(0, 10)}.json"` },
      });
    }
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

/** Connectors (spec §6.1 path 3, phase 3). Listed so the product is honest about what is and isn't connected. */
const CONNECTORS = [
  { id: "zoho_books", name: "Zoho Books", kind: "Accounting", state: "planned" },
  { id: "quickbooks", name: "QuickBooks", kind: "Accounting", state: "planned" },
  { id: "odoo", name: "Odoo", kind: "Accounting", state: "planned" },
  { id: "xero", name: "Xero", kind: "Accounting", state: "planned" },
  { id: "hubspot", name: "HubSpot", kind: "CRM and pipeline", state: "planned" },
  { id: "meta_ads", name: "Meta Ads", kind: "Ad spend", state: "planned" },
  { id: "google_ads", name: "Google Ads", kind: "Ad spend", state: "planned" },
  { id: "google_sheets", name: "Google Sheets", kind: "Spreadsheets", state: "planned" },
] as const;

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
  settings: z.object({ covenant: z.string().max(200).optional(), roster: z.record(z.string(), z.boolean()).optional(), approval_threshold: z.number().finite().optional(), benchmark_opt_in: z.boolean().optional() }).optional(),
  business: z.object({ pricing_model: z.string().max(40).optional(), collection_days: z.string().max(40).optional(), growth_stage: z.string().max(40).optional(), seasonality: z.string().max(60).optional(), constraints: z.array(z.string().max(80)).max(8).optional(), ruled_out: z.string().max(400).optional(), prefilled: z.array(z.string().max(40)).max(10).optional() }).optional(),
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
    if (confirm) await audit.log(tenant, "company.confirmed");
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
    case "plan": {
      const cur = await plans.get(tenant);
      const log = (kind: StandingPlanChange["kind"], text: string) => ({ at: new Date().toISOString(), kind, text });
      if (id === "add") {
        const key = String(body.key ?? "");
        const base = cur ?? (await generatePlan(company));
        try {
          const next = await plans.save(tenant, base.initiatives.some((i) => i.key === key && i.status === "planned") ? base : await addInitiative(company, base, key));
          await audit.log(tenant, "plan.initiative_added", key);
          return json(next);
        } catch (e) {
          const code = (e as Error).message;
          const msg: Record<string, string> = { already_in_plan: "That initiative is already in the plan.", conflict: "The plan already has an initiative that does the same job (for example, a different number of hires).", all_locked: "Every quarter is locked. Reopen one by exception first.", no_room_for_prerequisite: "It needs a test first and there is only one open quarter left.", unknown: "That recommendation can't be added to the plan." };
          return json({ error: code, message: msg[code] ?? "Couldn't add it to the plan." }, 409);
        }
      }
      if (id === "generate") {
        if (cur?.quarters.some((q) => q.status !== "proposed")) return json({ error: "plan_in_progress", message: "A quarter is already locked. Use re-plan to change the quarters that are still open." }, 409);
        const plan = await plans.save(tenant, await generatePlan(company));
        await audit.log(tenant, "plan.generated", plan.id);
        return json(plan, 201);
      }
      if (!cur) return notFound("plan_not_found");
      if (id === "reforecast") return json(await plans.save(tenant, await reforecast(company, cur)));
      if (id === "replan") {
        try {
          const next = await plans.save(tenant, await replan(company, cur));
          await audit.log(tenant, "plan.replanned");
          return json(next);
        } catch {
          return json({ error: "all_locked", message: "Every quarter is locked. Reopen one by recording an exception first." }, 409);
        }
      }
      if (id === "quarters") {
        const [qs, action] = [Number(path[2]), path[3]];
        const quarter = cur.quarters.find((x) => x.q === qs);
        if (!quarter) return notFound();
        if (action === "approve") {
          if (quarter.status !== "proposed") return json({ error: "already_locked" }, 409);
          const done = approveQuarter(cur, qs);
          await actions.addMany(tenant, done.actions);
          for (const e of done.ledger) await ledger.add(tenant, e);
          await audit.log(tenant, "plan.quarter_approved", `Q${qs}`);
          return json(await plans.save(tenant, done.plan));
        }
        if (action === "reopen") {
          const reason = String(body.reason ?? "").trim().slice(0, 300);
          if (reason.length < 8) return json({ error: "reason_required", message: "A locked quarter reopens only with a recorded reason." }, 400);
          if (quarter.status === "proposed") return json({ error: "not_locked" }, 409);
          await audit.log(tenant, "plan.exception", `Q${qs}: ${reason}`);
          return json(await plans.save(tenant, { ...cur, quarters: cur.quarters.map((x) => (x.q === qs ? { ...x, status: "proposed" as const } : x)), initiatives: cur.initiatives.map((i) => (i.quarter === qs && i.status === "approved" ? { ...i, status: "planned" as const } : i)), changelog: [log("exception", `Q${qs} reopened by exception: ${reason}`), ...cur.changelog] }));
        }
        return notFound();
      }
      if (id === "initiatives") {
        const ini = cur.initiatives.find((i) => i.id === path[2]);
        if (!ini) return notFound();
        if (path[3] === "drop") {
          try {
            const next = await plans.save(tenant, await dropInitiative(company, cur, ini.id, String(body.reason ?? "").slice(0, 200)));
            await audit.log(tenant, "plan.initiative_dropped", ini.id);
            return json(next);
          } catch {
            return json({ error: "locked", message: "This quarter is locked. Reopen it by exception before dropping an initiative." }, 409);
          }
        }
        if (path[3] === "variance") {
          const note = String(body.note ?? "").trim().slice(0, 300);
          if (note.length < 4) return json({ error: "note_required" }, 400);
          const next = { ...cur, initiatives: cur.initiatives.map((i) => (i.id === ini.id ? { ...i, status: "at_risk" as const } : i)), changelog: [log("variance", `Variance on "${ini.title}": ${note}. The board re-convenes on this initiative only; the rest of the plan is untouched.`), ...cur.changelog] };
          await plans.save(tenant, next);
          return json({ plan: next, question: `The "${ini.title}" initiative is off track: ${note}. Should we hold it, adjust it or revert it?` });
        }
        // edit the attribution method or the causal assumption behind a soft initiative
        const method = z.enum(["geo_holdout", "before_after", "none"]).safeParse(body.attribution_method);
        const value = z.number().finite().safeParse(body.assumption_value);
        let changed = "";
        const updated = {
          ...ini,
          attribution: method.success ? ((changed += `attribution set to ${method.data.replace("_", " ")}; `), { ...ini.attribution, method: method.data }) : ini.attribution,
          assumption: ini.assumption && value.success ? ((changed += `assumption "${ini.assumption.text}" set to ${value.data}${ini.assumption.unit}; `), { ...ini.assumption, value: Math.min(ini.assumption.max, Math.max(ini.assumption.min, value.data)) }) : ini.assumption,
        };
        if (!changed) return json({ error: "nothing_to_change" }, 400);
        await audit.log(tenant, "plan.initiative_edited", `${ini.id}: ${changed}`);
        return json(await plans.save(tenant, { ...cur, initiatives: cur.initiatives.map((i) => (i.id === ini.id ? updated : i)), changelog: [log("edit", `"${ini.title}": ${changed.trim()} Run a re-forecast to see the effect on the estimates.`), ...cur.changelog] }));
      }
      return notFound();
    }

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
        await audit.log(tenant, "decision.rejected", `${sessionId}`);
        rec.package.rejected = { reason: String(body.reason ?? "").slice(0, 400), at: new Date().toISOString() };
        await sessions.save(rec);
        return json(rec.package);
      }
      if (sub !== "assumptions") return notFound();
      const overrides = body.reset ? {} : { ...rec.overrides, [String(body.assumption_id)]: Number(body.value) };
      await audit.log(tenant, "assumption.overridden", body.reset ? `${sessionId}: reset` : `${sessionId}: ${body.assumption_id} = ${body.value}`);
      const pkg = await rerunWithOverrides(sessionId, overrides);
      return pkg ? json(pkg) : notFound();
    }

    case "actions": {
      const parsed = z
        .object({
          status: z.enum(["todo", "doing", "done", "blocked"]).optional(),
          owner: z.string().trim().min(1).max(80).optional(),
          due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          assignee_name: z.string().trim().max(80).optional(),
          assignee_email: z.union([z.email(), z.literal("")]).optional(),
        })
        .safeParse(body);
      if (!parsed.success || !Object.keys(parsed.data).length) return json({ error: "invalid_request", message: "Nothing valid to change." }, 400);
      const d = parsed.data;
      const patch: Partial<TrackedAction> = {};
      if (d.status) patch.status = d.status;
      if (d.owner) patch.owner = d.owner;
      if (d.due) patch.due = d.due;
      if (d.assignee_name !== undefined) patch.assignee = d.assignee_name ? { name: d.assignee_name, email: d.assignee_email || undefined } : undefined;
      const a = await actions.update(tenant, id, patch);
      if (a && (d.owner || d.due || d.assignee_name !== undefined)) await audit.log(tenant, "action.edited", `${id}: ${Object.keys(d).join(", ")}`);
      return a ? json(a) : notFound();
    }

    case "close": {
      const n = z.number().finite().nullable().optional();
      const parsed = z
        .object({
          period: z.string().regex(/^\d{4}-\d{2}$/),
          figures: z.object({ revenue: n, direct_cost: n, opex: n, cash: n }).optional(),
          watch: z.record(z.string(), z.number().finite().nullable()).optional(),
          judgement: z.object({ id: z.string().max(40), question: z.string().max(200), answer: z.string().max(80) }).optional(),
          skipped: z.boolean().optional(),
        })
        .safeParse(body);
      if (!parsed.success) return json({ error: "invalid_request" }, 400);
      const d = parsed.data;
      const existing = (await closes.list(tenant)).find((c) => c.period === d.period);
      const figures = { revenue: null, direct_cost: null, opex: null, cash: null, ...existing?.figures, ...Object.fromEntries(Object.entries(d.figures ?? {}).filter(([, v]) => v !== undefined)) } as MonthClose["figures"];
      const complete = !d.skipped && Object.values(figures).every((v) => v != null);
      const rec: MonthClose = { period: d.period, figures, watch: { ...existing?.watch, ...d.watch }, judgement: d.judgement ?? existing?.judgement, skipped: d.skipped, saved_at: new Date().toISOString(), complete };
      await closes.save(tenant, rec);
      if (complete) {
        // A complete close becomes a month on file: the cockpit, forecasts and every score move with it.
        const row = { period: d.period, revenue: figures.revenue, direct_cost: figures.direct_cost, opex: figures.opex, cash: figures.cash };
        const months = [...company.months.filter((m) => m.period !== d.period), row].sort((a, b) => a.period.localeCompare(b.period)).slice(-36);
        const leads = d.watch?.["leads.month"];
        await companies.save({ ...company, months, commercial: leads != null ? { ...company.commercial, leads_per_month: leads } : company.commercial });
      }
      await audit.log(tenant, d.skipped ? "close.skipped" : complete ? "close.completed" : "close.partial", d.period);
      return json(rec);
    }

    case "recommendations": {
      if (sub !== "dismiss") return notFound();
      const key = decodeURIComponent(id);
      const reason = String(body.reason ?? "").trim().slice(0, 200) || "No reason given";
      const title = String(body.title ?? key).slice(0, 160);
      await dismissals.add(tenant, { key, title, reason, at: new Date().toISOString() });
      // The reason joins what the board already knows the CEO has ruled out.
      const note = `${title} (${reason})`;
      const ruled = company.business?.ruled_out ? `${company.business.ruled_out}; ${note}` : note;
      await companies.save({ ...company, business: { ...company.business, ruled_out: ruled.slice(-400) } });
      await audit.log(tenant, "recommendation.dismissed", `${key}: ${reason}`);
      return json({ ok: true });
    }

    case "decisions": {
      if (sub === "reverse") {
        // A fired reversal trigger: roll the decision back, cancel what is left to do, and record why.
        const all = await ledger.list(tenant);
        const entry = all.find((e) => e.id === id);
        if (!entry) return notFound();
        if (entry.reversed) return json({ error: "already_reversed" }, 409);
        const w = (entry.watch ?? []).find((x) => x.metric_id === body.metric_id) ?? entry.watch?.[0];
        const note = String(body.note ?? "").slice(0, 300);
        const at = new Date().toISOString();
        const open = (await actions.list(tenant)).filter((a) => a.decision_id === id && a.status !== "done").map((a) => a.id);
        await actions.setMany(tenant, open, "cancelled");
        const trigger = w ? `${w.metric}: ${w.trigger}` : "Reversed by the CEO";
        await audit.log(tenant, "decision.reversed", `${id}: ${trigger}`);
        if (entry.initiative_id) {
          const cur = await plans.get(tenant);
          if (cur) await plans.save(tenant, { ...cur, initiatives: cur.initiatives.map((i) => (i.id === entry.initiative_id ? { ...i, status: "reversed" as const } : i)), changelog: [{ at, kind: "variance", text: `Reversed "${entry.title}": ${trigger}${note ? `. ${note}` : ""}. ${open.length} open steps were cancelled.` }, ...cur.changelog] });
        }
        return json(await ledger.update(tenant, id, { reversed: { at, trigger, note } }));
      }
      if (sub === "outcomes") {
        const parsed = z.object({ realized: z.number().finite().optional(), use_books: z.boolean().optional(), note: z.string().max(400).optional(), months_elapsed: z.number().int().min(0).max(60).optional() }).safeParse(body);
        if (!parsed.success || (parsed.data.realized == null && !parsed.data.use_books)) return json({ error: "invalid_request" }, 400);
        const all = await ledger.list(tenant);
        const entry = all.find((e) => e.id === id);
        if (!entry) return notFound();
        let r = parsed.data.realized ?? 0;
        let basis = parsed.data.note;
        if (parsed.data.use_books) {
          // Never ask the CEO to attribute value: score from the closed months on file.
          const derived = deriveLedger(all, await actions.list(tenant), await closes.list(tenant), company).find((e) => e.id === id);
          if (!derived?.score_suggestion) return json({ error: "not_measurable", message: "Not enough closed months since this went live to score it from your books yet." }, 409);
          r = derived.score_suggestion.realized;
          basis = derived.score_suggestion.basis;
        }
        const status: LedgerEntry["status"] = r < entry.predicted.p10 ? "outside_low" : r > entry.predicted.p90 ? "outside_high" : "inside";
        await audit.log(tenant, "outcome.recorded", `${id}: realized ${r}`);
        if (id.startsWith("plan-")) {
          // Completion trigger: a measured result closes the initiative and is written to the plan's changelog.
          const cur = await plans.get(tenant);
          if (cur) {
            const ini = cur.initiatives.find((i) => i.ledger_id === id);
            if (ini) await plans.save(tenant, { ...cur, initiatives: cur.initiatives.map((i) => (i.id === ini.id ? { ...i, status: "done" as const } : i)), changelog: [{ at: new Date().toISOString(), kind: "completion", text: `"${ini.title}" scored: ${status === "inside" ? "inside" : status === "outside_high" ? "above" : "below"} its predicted range. The assumption behind it can now be recalibrated.` }, ...cur.changelog] });
          }
        }
        return json(await ledger.update(tenant, id, { realized: r, status, variance_note: basis, scored_by: parsed.data.use_books ? "books" : "measured", months_elapsed: parsed.data.months_elapsed ?? entry.months_elapsed }));
      }
      if (sub !== "commit") return notFound();
      const rec = await sessions.get(id.replace(/^pkg-/, ""), tenant);
      if (!rec?.package) return notFound("package_not_ready");
      const pkg = rec.package;
      const opt = pkg.options.find((o) => o.option_id === body.option_id) ?? pkg.options[0];
      if (!opt.feasible) return json({ error: "option_infeasible" }, 409);
      if (pkg.approved) return json({ error: "already_approved", message: "This decision is already approved and tracked." }, 409);
      const entry: LedgerEntry = { id: `d-${pkg.session_id}-${opt.option_id}`, title: opt.title, decision_class: pkg.decision_class, committed_at: new Date().toISOString(), approver: String(body.approver ?? "Owner / CEO"), predicted: opt.profit_impact, realized: null, status: "tracking", months_elapsed: 0, source: "decision", session_id: pkg.session_id, watch: pkg.watch, attribution: "before_after" };
      // The decision becomes tracked actions with owners and dates.
      const now = new Date().toISOString();
      const items: TrackedAction[] = pkg.steps.map((st, i) => ({ id: `act-${pkg.session_id}-${i + 1}`, session_id: pkg.session_id, decision_id: entry.id, title: opt.title, text: st.text, owner: st.owner, due: st.due, status: "todo", created_at: now, updated_at: now }));
      await actions.addMany(tenant, items);
      await audit.log(tenant, "decision.committed", `${entry.id}: ${opt.title}`);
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
