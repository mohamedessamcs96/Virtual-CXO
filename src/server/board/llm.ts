/**
 * Thin provider abstraction over the Anthropic API (spec §14).
 * Every agent call returns schema-validated JSON (structured outputs). Agents never compute numbers.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type * as z from "zod/v4";

export const MODEL = "claude-opus-5-5";

/** Live agents need credentials; without them the board runs scripted agents and says so. */
export function llmEnabled() {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

let client: Anthropic | null = null;
function getClient() {
  if (!client) client = new Anthropic({ maxRetries: 2, timeout: 120_000 });
  return client;
}

export type LlmUsage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number };

export class AgentError extends Error {
  constructor(message: string, public retryable: boolean) {
    super(message);
  }
}

export async function callStructured<S extends z.ZodType>(opts: {
  system: string;
  user: string;
  schema: S;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
}): Promise<{ data: z.infer<S>; usage: LlmUsage; model: string }> {
  try {
    const res = await getClient().beta.messages.parse({
      model: MODEL,
      max_tokens: opts.maxTokens ?? 8000,
      // Server-side fallback: if a safety classifier declines, the API retries on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // Role definitions and protocol are static → cacheable prefix (spec §15.3).
      system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: opts.user }],
      output_config: { effort: opts.effort ?? "low", format: betaZodOutputFormat(opts.schema) },
    });
    if (res.stop_reason === "refusal") throw new AgentError("The model declined this request.", false);
    if (res.stop_reason === "max_tokens") throw new AgentError("Response truncated at max_tokens.", true);
    if (!res.parsed_output) throw new AgentError("Response did not match the output schema.", true);
    return {
      data: res.parsed_output as z.infer<S>,
      usage: {
        input_tokens: res.usage.input_tokens,
        output_tokens: res.usage.output_tokens,
        cache_read_input_tokens: res.usage.cache_read_input_tokens ?? 0,
      },
      model: res.model,
    };
  } catch (e) {
    if (e instanceof AgentError) throw e;
    if (e instanceof Anthropic.AuthenticationError) throw new AgentError("Invalid Anthropic credentials. Check ANTHROPIC_API_KEY.", false);
    if (e instanceof Anthropic.RateLimitError) throw new AgentError("Rate limited by the Anthropic API.", true);
    if (e instanceof Anthropic.BadRequestError) throw new AgentError(`Bad request: ${e.message}`, false);
    if (e instanceof Anthropic.APIError) throw new AgentError(`API error ${e.status}: ${e.message}`, true);
    throw new AgentError(e instanceof Error ? e.message : String(e), true);
  }
}
