/**
 * Agent runtime: one call per agent per phase, schema-validated. A response that fails is
 * retried once; after that the agent is dropped and the omission is recorded (spec §7.3).
 */
import type * as z from "zod/v4";
import type { AgentId, SessionPhase } from "@/lib/types";
import { AgentError, callStructured, type LlmUsage } from "./llm";

export const AGENT_PHASE_EFFORT: Record<SessionPhase, "low" | "medium" | "high"> = {
  convene: "low",
  briefing: "low",
  proposals: "low",
  quantification: "low",
  debate: "low",
  challenge: "medium",
  arbitration: "medium",
  package: "low",
};

export async function runAgent<T>(opts: {
  agent: AgentId;
  system: string;
  user: string;
  schema: z.ZodType;
  effort: "low" | "medium" | "high";
  scripted: () => T;
  live: boolean;
}): Promise<{ data: T; ok: boolean; error?: string; usage?: LlmUsage }> {
  if (!opts.live) return { data: opts.scripted(), ok: true };
  let lastError = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const t0 = Date.now();
    try {
      const r = await callStructured({ system: opts.system, user: opts.user, schema: opts.schema, effort: opts.effort });
      console.info(`[board] ${opts.agent} ok in ${Date.now() - t0}ms (attempt ${attempt + 1}, out ${r.usage.output_tokens} tok)`);
      return { data: r.data as T, ok: true, usage: r.usage };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      console.warn(`[board] ${opts.agent} attempt ${attempt + 1} failed after ${Date.now() - t0}ms: ${lastError}`);
      if (e instanceof AgentError && !e.retryable) break;
      // Back off before the single retry; honour the provider's hint for short rate limits.
      if (attempt === 0) await new Promise((r) => setTimeout(r, e instanceof AgentError && e.retryAfterMs ? Math.min(e.retryAfterMs, 20_000) : 1_000));
    }
  }
  // Dropped: the session continues with scripted defaults and records the omission.
  console.error(`[board] ${opts.agent} failed: ${lastError}`);
  return { data: opts.scripted(), ok: false, error: lastError };
}
