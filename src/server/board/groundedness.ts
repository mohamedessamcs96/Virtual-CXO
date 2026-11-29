/**
 * Groundedness checker (spec §11.2). Deterministic, not an LLM.
 * 1. Extract every numeral from agent prose.
 * 2. Resolve each against the fact registry (KPI snapshot, solver output, Monte Carlo percentiles,
 *    stored assumptions) within display-rounding tolerance.
 * 3. Sentences with any unresolved numeral are removed and logged.
 * 4. Resolved numerals are tagged with provenance for the "where did this come from" UI.
 */
import type { GroundedText, Provenance } from "@/lib/types";

export type FactKind = "money" | "pct" | "ratio" | "months" | "count";
export type Fact = { value: number; kind: FactKind; prov: Provenance };

const NUM_RE =
  /(?<![A-Za-z_\d.])((?:EGP|USD|\$)\s?)?([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(K|M|%|×|x\b|percent\b|pts?\b|months?\b|mo\b)?/g;

type Numeral = { raw: string; index: number; value: number; kind: FactKind | "any"; tol: number };

function parse(m: RegExpExecArray): Numeral | null {
  const [raw, currency, , intPart, frac = "", suffixRaw] = m;
  const suffix = suffixRaw?.trim();
  const base = Number(intPart.replace(/,/g, "") + frac);
  const decimals = frac ? frac.length - 1 : 0;
  const step = Math.pow(10, -decimals);
  // Years and quarters are dates, handled by the registry as plain counts.
  if (suffix === "K" || suffix === "M") {
    const mult = suffix === "K" ? 1e3 : 1e6;
    return { raw, index: m.index, value: base * mult, kind: "money", tol: 0.5 * step * mult };
  }
  if (currency) return { raw, index: m.index, value: base, kind: "money", tol: Math.max(0.5 * step, base * 0.005) };
  if (suffix === "%" || suffix === "percent" || suffix === "pt" || suffix === "pts") return { raw, index: m.index, value: base, kind: "pct", tol: 0.5 * step + 0.05 };
  if (suffix === "×" || suffix === "x") return { raw, index: m.index, value: base, kind: "ratio", tol: 0.5 * step + 0.005 };
  if (suffix === "months" || suffix === "month" || suffix === "mo") return { raw, index: m.index, value: base, kind: "months", tol: 0.5 * step + 0.01 };
  return { raw, index: m.index, value: base, kind: "any", tol: 0.5 * step + 1e-9 };
}

function resolve(n: Numeral, facts: Fact[]): Fact | null {
  let best: Fact | null = null;
  let bestErr = Infinity;
  for (const f of facts) {
    if (n.kind !== "any" && f.kind !== n.kind && !(n.kind === "months" && f.kind === "count")) continue;
    const err = Math.abs(Math.abs(f.value) - Math.abs(n.value));
    const tol = Math.max(n.tol, Math.abs(f.value) * (n.kind === "money" ? 0.003 : 0));
    if (err <= tol && err < bestErr) {
      best = f;
      bestErr = err;
    }
  }
  return best;
}

export function checkGroundedness(text: string, facts: Fact[]): GroundedText {
  const sentences = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+(?=[A-Z“"(])/);
  const segments: GroundedText["segments"] = [];
  const stripped: string[] = [];
  let numerals = 0;
  let resolved = 0;

  for (const sentence of sentences) {
    const found: { n: Numeral; fact: Fact | null }[] = [];
    NUM_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = NUM_RE.exec(sentence))) {
      const n = parse(m);
      if (n) found.push({ n, fact: resolve(n, facts) });
    }
    numerals += found.length;
    if (found.some((f) => !f.fact)) {
      stripped.push(sentence);
      continue;
    }
    resolved += found.length;
    let cursor = 0;
    for (const { n, fact } of found) {
      if (n.index > cursor) segments.push({ t: "text", v: sentence.slice(cursor, n.index) });
      segments.push({ t: "num", v: n.raw.trim(), prov: fact!.prov });
      cursor = n.index + n.raw.trimEnd().length;
    }
    segments.push({ t: "text", v: sentence.slice(cursor) + " " });
  }
  return { segments, numerals, resolved, stripped };
}

/** Plain text of a grounded block (for prompts and exports). */
export function groundedToString(g: GroundedText) {
  return g.segments.map((s) => s.v).join("").trim();
}
