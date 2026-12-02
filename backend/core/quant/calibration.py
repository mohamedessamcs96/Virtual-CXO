"""
Learning loop: scored decisions recalibrate the model's priors.

Two corrections, both shrunk towards "no change" while there is little evidence:

1. Level (Bayesian shrinkage of log-ratios). For each decision class, the ratio
   realised ÷ predicted P50 of every scored decision is pooled on the log scale with n0 pseudo-
   observations at ratio 1 (the prior). The posterior mean multiplier scales the matching
   response: budget decisions → channel response curves, headcount → rep productivity,
   capacity → the utilization capture share. One lucky result moves a prior by about a quarter
   of the way, not all the way.

2. Width (interval coverage). A P10–P90 range should contain 80% of outcomes. The observed hit
   rate, shrunk towards 80%, sets how many standard deviations the 80% range really spans; prior
   sigmas are scaled so the stated range matches what actually happened.
"""

from __future__ import annotations

import math
from statistics import NormalDist

N0 = 3.0  # prior strength, in pseudo-decisions
CLASS_TARGET = {"budget_allocation": "channel", "headcount": "rep", "capacity": "capacity"}
Z80 = NormalDist().inv_cdf(0.9)  # 1.2816: half-width of an 80% range in standard deviations


def _scored(entries: list[dict]) -> list[dict]:
    out = []
    for e in entries:
        pred = e.get("predicted") or {}
        r = e.get("realized")
        if r is None or e.get("reversed") or not pred.get("p50"):
            continue
        out.append(e)
    return out


def calibrate(entries: list[dict]) -> dict:
    scored = _scored(entries)
    mult = {"channel": 1.0, "rep": 1.0, "capacity": 1.0}
    evidence: dict[str, int] = {}
    for target in mult:
        logs = []
        for e in scored:
            if CLASS_TARGET.get(e.get("decision_class")) != target:
                continue
            ratio = e["realized"] / e["predicted"]["p50"]
            logs.append(math.log(min(3.0, max(0.2, ratio))))  # a sign flip or outlier is capped, not ignored
        if logs:
            mult[target] = math.exp(sum(logs) / (len(logs) + N0))
            evidence[target] = len(logs)

    n = len(scored)
    inside = sum(1 for e in scored if e["predicted"].get("p10", -math.inf) <= e["realized"] <= e["predicted"].get("p90", math.inf))
    coverage = (inside + 0.8 * N0) / (n + N0)  # posterior hit rate, prior centred on the target 80%
    z_seen = NormalDist().inv_cdf(min(0.995, max(0.55, (1 + coverage) / 2)))
    sigma_scale = min(2.0, max(0.75, Z80 / z_seen))
    return {
        "n_scored": n,
        "inside": inside,
        "coverage": coverage,
        "raw_coverage": inside / n if n else None,
        "sigma_scale": sigma_scale,
        "channel_mult": mult["channel"],
        "rep_mult": mult["rep"],
        "capacity_mult": mult["capacity"],
        "evidence": evidence,
        "method": f"Shrinkage of realised/predicted log-ratios (prior strength {N0:g} decisions) and P10–P90 coverage recalibration",
    }


NEUTRAL = calibrate([])
