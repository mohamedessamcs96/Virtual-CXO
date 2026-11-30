/** Direct question to one agent outside a board session (POST /v1/agents/{id}/ask, spec §12.8). */
import * as z from "zod/v4";
import type { CompanyState } from "@/lib/company";
import { deriveSnapshot } from "../analytics";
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

function scripted(agent: AgentId, metric: (id: string) => { display: string } | undefined): z.infer<typeof AnswerSchema> {
  const d = (id: string) => metric(id)?.display;
  switch (agent) {
    case "cfo":
      return { answer: `Cash is ${d("cash_balance.latest")} and covers ${d("cash_cover_months")} of costs. Gross margin is ${d("gross_margin_pct.latest")}.`, citations: ["cash_balance.latest", "cash_cover_months", "gross_margin_pct.latest"] };
    case "cmo":
      return { answer: `Marketing spend is ${d("spend.marketing.total")} a month${d("cost_per_lead") ? `, at ${d("cost_per_lead")} per qualified lead` : ""}.`, citations: ["spend.marketing.total", ...(d("cost_per_lead") ? (["cost_per_lead"] as const) : [])] };
    case "cso":
      return d("headcount.sales") ? { answer: `The team has ${d("headcount.sales")} reps${d("win_rate") ? ` with a ${d("win_rate")} win rate` : ""}. Revenue last month was ${d("revenue.month.latest")}.`, citations: ["headcount.sales", "revenue.month.latest"] } : { answer: `Revenue last month was ${d("revenue.month.latest")}.`, citations: ["revenue.month.latest"] };
    case "chro":
      return d("headcount.total") ? { answer: `Headcount is ${d("headcount.total")}. New sales hires take months to ramp.`, citations: ["headcount.total"] } : { answer: "Add your headcount in Settings and I can answer workforce questions from it.", citations: [] };
    case "coo":
      return d("utilization") ? { answer: `Billable utilization is ${d("utilization")}.`, citations: ["utilization"] } : { answer: `Gross margin is ${d("gross_margin_pct.latest")}, which reflects delivery cost.`, citations: ["gross_margin_pct.latest"] };
    case "risk":
      return d("concentration.top1") ? { answer: `The largest client is ${d("concentration.top1")} of revenue.`, citations: ["concentration.top1"] } : { answer: `Cash covers ${d("cash_cover_months")} of costs.`, citations: ["cash_cover_months"] };
    default:
      return { answer: "Ask me about a metric in my domain and I'll answer from your snapshot.", citations: [] };
  }
}

/** Domains with no data yet: the agent declines rather than speculating (spec §7.1). */
const NO_DATA: Partial<Record<AgentId, string>> = {
  cpo: "I don't have any product-line data yet, so I won't guess. Add product lines, prices and margins and I can answer from them.",
  ctio: "I don't have any systems-cost data yet, so I won't guess. Add your tooling and infrastructure costs and I can answer from them.",
};

export async function askAgent(agent: AgentId, question: string, company: CompanyState): Promise<{ agent: AgentId; answer: string; grounded: GroundedText; citations: string[]; snapshot_version: string; mode: "live" | "scripted"; model?: string }> {
  const snapshot = deriveSnapshot(company);
  if (NO_DATA[agent]) return { agent, answer: NO_DATA[agent]!, grounded: { segments: [{ t: "text", v: NO_DATA[agent]! }], numerals: 0, resolved: 0, stripped: [] }, citations: [], snapshot_version: snapshot.snapshot_version, mode: "scripted" };
  const assumptions = resolveAssumptions(company);
  const facts = [...metricFacts(snapshot), ...assumptionFacts(assumptions), ...structuralFacts(12)];
  const metric = (id: string) => snapshot.metrics.find((m) => m.id === id);
  const live = llmEnabled() && !!ROLE[agent];
  const r = await runAgent({
    agent,
    system: systemPrompt(agent === "quant" ? "cfo" : agent),
    user: `Briefing:\n${briefingDigest(company, snapshot, assumptions)}\n\nThe CEO asks you directly: """${question}"""\nAnswer from your domain. If the briefing cannot answer it, say what data would.`,
    schema: AnswerSchema,
    effort: "low",
    live,
    scripted: () => scripted(agent, metric),
  });
  const data = r.data as z.infer<typeof AnswerSchema>;
  const grounded = checkGroundedness(data.answer, facts);
  return {
    agent,
    answer: grounded.segments.map((s) => s.v).join("").trim() || "I can't answer that from the data I have without inventing numbers.",
    grounded,
    citations: data.citations,
    snapshot_version: snapshot.snapshot_version,
    mode: live && r.ok ? "live" : "scripted",
    model: live && r.ok ? MODEL : undefined,
  };
}
