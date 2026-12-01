/**
 * Thin provider abstraction for the board's agents (spec §14).
 *
 * The LLM only writes words: proposals, debate, challenge, rationale. Every number comes from the
 * optimisation and simulation layer (HiGHS MILP, Monte Carlo, groundedness checker), never from here.
 *
 * Provider order: Gemini when GEMINI_API_KEY is set, otherwise Anthropic when ANTHROPIC_API_KEY is
 * set, otherwise scripted text. Every call returns JSON validated against the agent's zod schema.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";

type Provider = "gemini" | "anthropic" | null;

/**
 * NO_BACKEND=<any value> switches the AI backend off entirely: no model calls, advisor text is
 * scripted, everything else (solver, simulation, storage) runs as normal. Remove it (or set it to
 * "", "0" or "false") to use the backend again.
 */
export function backendDisabled() {
  const v = (process.env.NO_BACKEND ?? "").trim().toLowerCase();
  return v !== "" && v !== "0" && v !== "false";
}

/** Why advisor text is scripted, for the UI. Null when the backend is live. */
export function scriptedReason(): string | null {
  if (backendDisabled()) return "NO_BACKEND is set";
  if (!provider()) return "no GEMINI_API_KEY is set";
  return null;
}

function provider(): Provider {
  if (backendDisabled()) return null;
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return "anthropic";
  return null;
}

const GEMINI_DEFAULT = "gemini-3.6-flash";
const ANTHROPIC_DEFAULT = "claude-opus-5-5";

/** The model the board runs on, shown in the UI and recorded on every package. */
export const MODEL =
  provider() === "gemini" ? process.env.GEMINI_MODEL || GEMINI_DEFAULT : process.env.ANTHROPIC_MODEL || ANTHROPIC_DEFAULT;

/** Live agents need credentials; without them the board runs scripted agents and says so. */
export function llmEnabled() {
  return provider() !== null;
}

export type LlmUsage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number };

export class AgentError extends Error {
  constructor(message: string, public retryable: boolean, public retryAfterMs = 0) {
    super(message);
  }
}

type CallOpts<S extends z.ZodType> = {
  system: string;
  user: string;
  schema: S;
  effort?: "low" | "medium" | "high";
  maxTokens?: number;
};
type CallResult<S extends z.ZodType> = { data: z.infer<S>; usage: LlmUsage; model: string };

export async function callStructured<S extends z.ZodType>(opts: CallOpts<S>): Promise<CallResult<S>> {
  return provider() === "gemini" ? callGemini(opts) : callAnthropic(opts);
}

/* ------------------------------------------------------------------ Gemini */

const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

/** zod → JSON Schema in the subset Gemini's responseJsonSchema accepts. */
function geminiSchema(schema: z.ZodType): unknown {
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node && typeof node === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node)) {
        if (k === "$schema" || k === "~standard") continue;
        out[k] = strip(v);
      }
      return out;
    }
    return node;
  };
  return strip(z.toJSONSchema(schema, { target: "draft-2020-12", unrepresentable: "any" }));
}

type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
  promptFeedback?: { blockReason?: string };
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number; cachedContentTokenCount?: number };
  modelVersion?: string;
  error?: { code?: number; message?: string; status?: string };
};

/**
 * When Google says the quota is spent for hours (e.g. the free tier's daily request cap), stop
 * calling until then: each session falls back to scripted text at once instead of burning time
 * on calls that cannot succeed. Per-instance, so a cold start may make one more failing call.
 */
let quotaBlockedUntil = 0;

/** Google's wait hint: RetryInfo.retryDelay ("37s") or "Please retry in 9h22m13.3s." in the message. */
function retryDelayMs(body: GeminiResponse & { error?: { details?: { retryDelay?: string }[] } }): number {
  const hint = body.error?.details?.find((d) => d.retryDelay)?.retryDelay;
  if (hint) return Math.round(parseFloat(hint) * 1000);
  const m = body.error?.message?.match(/retry in ((?:\d+h)?(?:\d+m)?(?:[\d.]+s)?)/i)?.[1];
  if (!m) return 0;
  const part = (u: string) => parseFloat(m.match(new RegExp(`([\\d.]+)${u}`))?.[1] ?? "0");
  return Math.round((part("h") * 3600 + part("m") * 60 + part("s")) * 1000);
}

async function callGemini<S extends z.ZodType>(opts: CallOpts<S>): Promise<CallResult<S>> {
  if (Date.now() < quotaBlockedUntil) {
    const mins = Math.ceil((quotaBlockedUntil - Date.now()) / 60_000);
    throw new AgentError(`Gemini quota exhausted; retrying in about ${mins} min.`, false);
  }
  let res: Response;
  try {
    res = await fetch(`${GEMINI_BASE}/${encodeURIComponent(MODEL)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY ?? "" },
      signal: AbortSignal.timeout(120_000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: opts.system }] },
        contents: [{ role: "user", parts: [{ text: opts.user }] }],
        generationConfig: {
          responseMimeType: "application/json",
          responseJsonSchema: geminiSchema(opts.schema),
          maxOutputTokens: opts.maxTokens ?? 8000,
          thinkingConfig: { thinkingLevel: opts.effort ?? "low" },
        },
      }),
    });
  } catch (e) {
    throw new AgentError(`Gemini request failed: ${e instanceof Error ? e.message : String(e)}`, true);
  }

  const body = (await res.json().catch(() => ({}))) as GeminiResponse;
  if (!res.ok) {
    const msg = body.error?.message ?? res.statusText;
    if (res.status === 401 || res.status === 403) throw new AgentError("Invalid Gemini credentials. Check GEMINI_API_KEY.", false);
    if (res.status === 429) {
      const wait = retryDelayMs(body);
      if (wait > 30_000) {
        quotaBlockedUntil = Date.now() + wait;
        throw new AgentError(`Gemini quota exhausted (${msg.match(/limit: \d+[^.]*/)?.[0] ?? "rate limit"}).`, false);
      }
      throw new AgentError("Rate limited by the Gemini API.", true, Math.max(wait, 2_000));
    }
    if (res.status === 503) throw new AgentError("Gemini is overloaded right now.", true, 3_000);
    if (res.status === 400 || res.status === 404) throw new AgentError(`Bad request: ${msg}`, false);
    throw new AgentError(`Gemini API error ${res.status}: ${msg}`, true);
  }

  if (body.promptFeedback?.blockReason) throw new AgentError(`The model declined this request (${body.promptFeedback.blockReason}).`, false);
  const cand = body.candidates?.[0];
  const finish = cand?.finishReason;
  if (finish === "MAX_TOKENS") throw new AgentError("Response truncated at max tokens.", true);
  if (finish && ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(finish)) {
    throw new AgentError(`The model declined this request (${finish}).`, false);
  }

  const text = (cand?.content?.parts ?? []).filter((p) => !p.thought && p.text).map((p) => p.text).join("");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new AgentError("Response was not valid JSON.", true);
  }
  const parsed = opts.schema.safeParse(raw);
  if (!parsed.success) throw new AgentError("Response did not match the output schema.", true);

  const u = body.usageMetadata ?? {};
  return {
    data: parsed.data as z.infer<S>,
    usage: {
      input_tokens: u.promptTokenCount ?? 0,
      output_tokens: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      cache_read_input_tokens: u.cachedContentTokenCount ?? 0,
    },
    model: body.modelVersion ?? MODEL,
  };
}

/* --------------------------------------------------------------- Anthropic */

let anthropic: Anthropic | null = null;
function getAnthropic() {
  if (!anthropic) anthropic = new Anthropic({ maxRetries: 2, timeout: 120_000 });
  return anthropic;
}

async function callAnthropic<S extends z.ZodType>(opts: CallOpts<S>): Promise<CallResult<S>> {
  try {
    const res = await getAnthropic().beta.messages.parse({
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
