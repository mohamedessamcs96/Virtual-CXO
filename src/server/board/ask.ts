/** Direct question to one agent outside a board session (POST /v1/agents/{id}/ask, spec §12.8). */
import * as z from "zod/v4";
import { TENANT } from "@/lib/mock/data";
import type { AgentId, GroundedText } from "@/lib/types";
import { resolveAssumptions } from "../quant/model";
import { ROLE, systemPrompt } from "./agents";
import { assumptionFacts, briefingDigest, metricFacts, METRIC_IDS, structuralFacts } from "./briefing";
import { checkGroundedness } from "./groundedness";
import { llmEnabled, MODEL } from "./llm";
import { runAgent } from "./runtime";

const AnswerSchema = z.object({
  answer: z.string().describe("2-4 sentences. Numbers only copied from the briefing."),
  citations: z.array(z.enum(METRIC_IDS)).describe("Metric ids your answer relies on."),
});

const SCRIPTED: Partial<Record<AgentId, z.infer<typeof AnswerSchema>>> = {
  cfo: { answer: "Cash is EGP 9.62M at November close and runway is 7.4 months. Revenue came in 5.5% below plan, so the pressure is on the top line rather than cost.", citations: ["cash_balance.month.2026-11", "cash_runway_months", "revenue_vs_plan.2026-11"] },
  cmo: { answer: "Meta CAC is EGP 9,850, up 38% over two quarters, while outbound payback held at 4.1 months. Meta looks saturated; outbound does not.", citations: ["cac.channel.meta", "cac.channel.meta.change_2q", "payback.channel.outbound"] },
  cso: { answer: "Q1 pipeline coverage is 2.6× against a 3.0× target, and win rate is 21.5% over six months. Coverage is the gap, not conversion.", citations: ["coverage.pipeline.q1", "coverage.pipeline.target", "win_rate.t6m"] },
  chro: { answer: "Headcount is 46 and a sales hire takes about 45 days to fill, so anything decided now produces little before February.", citations: ["headcount.total", "time_to_hire.sales"] },
  coo: { answer: "Billable utilization is 63.8%, below the monitoring threshold, so delivery capacity is not the constraint right now.", citations: ["utilization.month.2026-11"] },
  risk: { answer: "The largest client is 27.4% of trailing-three-month revenue, close to the concentration limit.", citations: ["concentration.customer.top1"] },
};

export async function askAgent(agent: AgentId, question: string): Promise<{ agent: AgentId; answer: string; grounded: GroundedText; citations: string[]; snapshot_version: string; mode: "live" | "scripted"; model?: string }> {
  const assumptions = resolveAssumptions();
  const facts = [...metricFacts(), ...assumptionFacts(assumptions), ...structuralFacts(12)];
  const live = llmEnabled() && !!ROLE[agent];
  const r = await runAgent({
    agent,
    system: systemPrompt(agent === "quant" ? "cfo" : agent),
    user: `Briefing:\n${briefingDigest(assumptions)}\n\nThe CEO asks you directly: """${question}"""\nAnswer from your domain. If the briefing cannot answer it, say what data would.`,
    schema: AnswerSchema,
    effort: "low",
    live,
    scripted: () => SCRIPTED[agent] ?? { answer: "Ask me about a metric in my domain and I'll answer from the current snapshot.", citations: [] },
  });
  const data = r.data as z.infer<typeof AnswerSchema>;
  const grounded = checkGroundedness(data.answer, facts);
  return {
    agent,
    answer: grounded.segments.map((s) => s.v).join("").trim() || "I can't answer that from the data I have without inventing numbers.",
    grounded,
    citations: data.citations,
    snapshot_version: TENANT.snapshot_version,
    mode: live && r.ok ? "live" : "scripted",
    model: live && r.ok ? MODEL : undefined,
  };
}
