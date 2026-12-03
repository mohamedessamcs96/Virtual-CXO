"""
Groundedness checker. Deterministic, not an LLM.
1. Extract every numeral from agent prose.
2. Resolve each against the fact registry (KPI snapshot, solver output, Monte Carlo percentiles,
   stored assumptions) within display-rounding tolerance.
   An explicit +/− in the prose must match the fact's sign; bare whole numbers must match exactly.
3. Sentences with any unresolved numeral are removed and logged.
4. Resolved numerals are tagged with provenance for the "where did this come from" UI.
"""

from __future__ import annotations

import re

NUM_RE = re.compile(r"(?<![A-Za-z_\d.])((?:EGP|USD|\$)\s?)?([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s?(K|M|%|×|x\b|percent\b|pts?\b|months?\b|mo\b)?", re.ASCII)
SENTENCE_SPLIT = re.compile(r"(?<=[.!?])\s+(?=[A-Z“\"(])")


def _parse(m: re.Match) -> dict:
    n = _parse_value(m)
    sign = m.group(2)
    if not sign and m.group(1):  # sign written before the currency: "−EGP 320K"
        before = m.string[: m.start()].rstrip()
        sign = before[-1:] if before[-1:] in ("-", "−", "+") else ""
    n["sign"] = -1 if sign in ("-", "−") else (1 if sign == "+" else 0)  # 0 = unsigned in prose
    return n


def _parse_value(m: re.Match) -> dict:
    raw = m.group(0)
    currency = m.group(1)
    int_part = m.group(3)
    frac = m.group(4) or ""
    suffix = (m.group(5) or "").strip() or None
    base = float(int_part.replace(",", "") + frac)
    decimals = len(frac) - 1 if frac else 0
    step = 10.0**-decimals
    if suffix in ("K", "M"):
        mult = 1e3 if suffix == "K" else 1e6
        return {"raw": raw, "index": m.start(), "value": base * mult, "kind": "money", "tol": 0.5 * step * mult}
    if currency:
        return {"raw": raw, "index": m.start(), "value": base, "kind": "money", "tol": max(0.5 * step, base * 0.005)}
    if suffix in ("%", "percent", "pt", "pts"):
        return {"raw": raw, "index": m.start(), "value": base, "kind": "pct", "tol": 0.5 * step + 0.05}
    if suffix in ("×", "x"):
        return {"raw": raw, "index": m.start(), "value": base, "kind": "ratio", "tol": 0.5 * step + 0.005}
    if suffix in ("months", "month", "mo"):
        return {"raw": raw, "index": m.start(), "value": base, "kind": "months", "tol": 0.5 * step + 0.01}
    # A bare number ("2 reps", "12") must match a fact exactly: a ±0.5 window lets almost anything through.
    return {"raw": raw, "index": m.start(), "value": base, "kind": "any", "tol": (0.5 * step if decimals else 1e-6)}


def _resolve(n: dict, facts: list[dict]) -> dict | None:
    best, best_err = None, float("inf")
    for f in facts:
        if n["kind"] != "any" and f["kind"] != n["kind"] and not (n["kind"] == "months" and f["kind"] == "count"):
            continue
        # An explicit sign in the prose must agree with the fact: "−EGP 320K" can't cite a +320K gain.
        # Unsigned prose ("a loss of EGP 320K") may cite either sign; the words carry the direction.
        if n.get("sign") and f["value"] != 0 and (f["value"] > 0) != (n["sign"] > 0):
            continue
        err = abs(abs(f["value"]) - abs(n["value"]))
        tol = max(n["tol"], abs(f["value"]) * (0.003 if n["kind"] == "money" else 0))
        if err <= tol and err < best_err:
            best, best_err = f, err
    return best


def check_groundedness(text: str, facts: list[dict]) -> dict:
    sentences = SENTENCE_SPLIT.split(re.sub(r"\s+", " ", text or "").strip())
    segments: list[dict] = []
    stripped: list[str] = []
    numerals = resolved = 0
    for sentence in sentences:
        if not sentence:
            continue
        found = []
        for m in NUM_RE.finditer(sentence):
            n = _parse(m)
            found.append((n, _resolve(n, facts)))
        numerals += len(found)
        if any(f is None for _, f in found):
            stripped.append(sentence)
            continue
        resolved += len(found)
        cursor = 0
        for n, fact in found:
            if n["index"] > cursor:
                segments.append({"t": "text", "v": sentence[cursor : n["index"]]})
            segments.append({"t": "num", "v": n["raw"].strip(), "prov": fact["prov"]})
            cursor = n["index"] + len(n["raw"].rstrip())
        segments.append({"t": "text", "v": sentence[cursor:] + " "})
    return {"segments": segments, "numerals": numerals, "resolved": resolved, "stripped": stripped}


def grounded_to_string(g: dict) -> str:
    """Plain text of a grounded block (for prompts and exports)."""
    return "".join(s["v"] for s in g["segments"]).strip()
