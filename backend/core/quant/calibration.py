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

Stored predictions were made with the calibration in force at the time (calibration_mult and
calibration_sigma on the ledger entry), so both corrections are learned against the model's own,
uncorrected numbers. Otherwise an on-target outcome would pull a learned correction back to neutral.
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


def mult_for(cal: dict | None, decision_class: str | None) -> float:
    """The level multiplier a calibration applies to predictions of this decision class."""
    target = CLASS_TARGET.get(decision_class or "")
    return float((cal or {}).get(f"{target}_mult", 1.0)) if target else 1.0


def stamp(cal: dict | None, decision_class: str | None) -> dict:
    """Fields to store on a ledger entry so later learning can undo the correction it was made with."""
    return {"calibration_mult": mult_for(cal, decision_class), "calibration_sigma": float((cal or {}).get("sigma_scale", 1.0))}


def _inside_raw(e: dict) -> bool:
    """Was the outcome inside the P10–P90 range as the uncorrected model would have drawn it?"""
    pred, s = e["predicted"], e.get("calibration_sigma") or 1.0
    lo = pred["p50"] - (pred["p50"] - pred.get("p10", -math.inf)) / s
    hi = pred["p50"] + (pred.get("p90", math.inf) - pred["p50"]) / s
    return lo <= e["realized"] <= hi


def calibrate(entries: list[dict]) -> dict:
    scored = _scored(entries)
    mult = {"channel": 1.0, "rep": 1.0, "capacity": 1.0}
    evidence: dict[str, int] = {}
    for target in mult:
        logs = []
        for e in scored:
            if CLASS_TARGET.get(e.get("decision_class")) != target:
                continue
            ratio = e["realized"] / e["predicted"]["p50"] * (e.get("calibration_mult") or 1.0)  # vs the uncorrected prediction
            logs.append(math.log(min(3.0, max(0.2, ratio))))  # a sign flip or outlier is capped, not ignored
        if logs:
            mult[target] = math.exp(sum(logs) / (len(logs) + N0))
            evidence[target] = len(logs)

    n = len(scored)
    inside = sum(1 for e in scored if _inside_raw(e))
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
