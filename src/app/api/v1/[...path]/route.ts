/**
 * core-api (spec §13.1). Board sessions, packages, ledger and scenarios run on the real engine
 * (src/server). The Firm State Model endpoints still serve the KPI snapshot fixture until
 * ingestion is connected.
 */
import type { NextRequest } from "next/server";
import { after } from "next/server";
import * as z from "zod/v4";
import { DATA_HEALTH, DRIVER_TREE, KPIS, LEVERS, QUEUE, RISK_FLAGS, SUBSCRIPTION_MONTHLY, TENANT } from "@/lib/mock/data";
import type { AgentId, BoardSession, LedgerEntry } from "@/lib/types";
import { DOMAIN_AGENTS } from "@/lib/agents";
import { ledger, sessions } from "@/server/store";
import { rerunWithOverrides, runSession } from "@/server/board/orchestrator";
import { simulateScenario } from "@/server/quant/scenario";
import { askAgent } from "@/server/board/ask";
import { llmEnabled, MODEL } from "@/server/board/llm";

type Ctx = { params: Promise<{ path: string[] }> };
const json = (data: unknown, status = 200) => Response.json(data, { status });
const notFound = (what = "not_found") => json({ error: what }, 404);

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const [res, id] = path;
  switch (res) {
    case "status":
      return json({ llm: llmEnabled() ? "live" : "scripted", model: llmEnabled() ? MODEL : null, solver: "HiGHS (WASM)", snapshot_version: TENANT.snapshot_version });
    case "firm-state":
      return json({ tenant: TENANT });
    case "kpis":
      return json({ snapshot_version: TENANT.snapshot_version, kpis: KPIS, risk_flags: RISK_FLAGS });
    case "driver-tree":
      return json({ snapshot_version: TENANT.snapshot_version, root: DRIVER_TREE });
    case "levers":
      return json({ levers: LEVERS });
    case "alerts":
      return json({ items: QUEUE });
    case "data-health":
      return json(DATA_HEALTH);
    case "decisions":
      return json({ entries: await ledger.list(), subscription_monthly: SUBSCRIPTION_MONTHLY });
    case "board-sessions": {
      if (!id) return json({ sessions: await sessions.list() });
      const rec = await sessions.get(id);
      return rec ? json(rec.session) : notFound("session_not_found");
    }
    case "decision-packages": {
      const rec = id ? await sessions.get(id.replace(/^pkg-/, "")) : null;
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

export async function POST(req: NextRequest, ctx: Ctx) {
  const { path } = await ctx.params;
  const [res, id, sub] = path;
  const body = await req.json().catch(() => ({}));

  switch (res) {
    case "board-sessions": {
      const parsed = CreateSession.safeParse(body);
      if (!parsed.success) return json({ error: "invalid_request", issues: parsed.error.issues }, 400);
      const d = parsed.data;
      const participants = d.depth === "standard" ? d.participants.slice(0, 4) : d.participants;
      // Idempotent on question text within a 10-minute window (§13.4)
      const recent = (await sessions.list()).find((s) => s.question === d.question && Date.now() - Date.parse(s.created_at) < 600_000 && s.status !== "error");
      if (recent) return json(recent, 200);
      const session: BoardSession = {
        id: `bs_${crypto.randomUUID().slice(0, 8)}`,
        question: d.question,
        horizon_months: d.horizon_months,
        depth: d.depth,
        participants,
        created_at: new Date().toISOString(),
        status: "queued",
      };
      await sessions.create(session);
      // Sessions run server-side, independent of the browser connection.
      after(() => runSession(session.id));
      return json(session, 201);
    }

    case "decision-packages": {
      if (sub !== "assumptions") return notFound();
      const sessionId = id.replace(/^pkg-/, "");
      const rec = await sessions.get(sessionId);
      if (!rec?.package) return notFound("package_not_ready");
      const overrides = body.reset ? {} : { ...rec.overrides, [String(body.assumption_id)]: Number(body.value) };
      const pkg = await rerunWithOverrides(sessionId, overrides);
      return pkg ? json(pkg) : notFound();
    }

    case "decisions": {
      if (sub !== "commit") return notFound();
      const rec = await sessions.get(id.replace(/^pkg-/, ""));
      if (!rec?.package) return notFound("package_not_ready");
      const pkg = rec.package;
      const opt = pkg.options.find((o) => o.option_id === body.option_id) ?? pkg.options[0];
      if (!opt.feasible) return json({ error: "option_infeasible" }, 409);
      const entry: LedgerEntry = {
        id: `d-${pkg.session_id}-${opt.option_id}`,
        title: opt.title,
        decision_class: pkg.decision_class,
        committed_at: new Date().toISOString(),
        approver: String(body.approver ?? "Owner / CEO"),
        predicted: opt.profit_impact,
        realized: null,
        status: "tracking",
        months_elapsed: 0,
      };
      return json(await ledger.add(entry), 201);
    }

    case "scenarios":
      return json(simulateScenario(body.levers ?? {}));

    case "agents": {
      if (sub !== "ask") return notFound();
      const q = String(body.question ?? "").slice(0, 1000);
      if (!q.trim()) return json({ error: "question_required" }, 400);
      return json(await askAgent(id as AgentId, q));
    }

    case "ingest":
      return json(MAPPING_JOB, 201);

    case "onboarding":
      return json({ ok: true });
  }
  return notFound();
}

const MAPPING_JOB = {
  job_id: "job_5512",
  file: "GL_export_2026.xlsx",
  sheet: "Journal",
  rows: 18_420,
  template_saved: false,
  mapping: [
    { source: "Txn Date", sample: "2026-03-14", target: "gl_entry.date", confidence: 0.99 },
    { source: "Acct Code", sample: "4010", target: "gl_entry.account_code", confidence: 0.97 },
    { source: "Account Name", sample: "Revenue – Retainers", target: "gl_entry.account_name", confidence: 0.96 },
    { source: "Dr", sample: "0.00", target: "gl_entry.debit", confidence: 0.93 },
    { source: "Cr", sample: "48,500.00", target: "gl_entry.credit", confidence: 0.93 },
    { source: "Cost Ctr", sample: "DLV-02", target: "department.cost_centre", confidence: 0.74 },
    { source: "Proj", sample: "ACME-WEB", target: "project.name", confidence: 0.68 },
    { source: "Memo", sample: "Nov retainer", target: "ignore", confidence: 0.81 },
  ],
};
