"""
Ad test plan: Thompson sampling over the channel response priors.

When the board can't rank an ad decision (thin data, untried channels), the useful answer is a small,
well-designed test. Each Monte Carlo draw is one plausible version of how every channel responds. For
each draw we compute the gross profit an extra test budget would earn in each channel and note which
channel wins. The share of draws a channel wins is its probability of being the best place for the
next pound, P(best). Thompson sampling allocates the test budget in proportion to P(best): money goes
where the evidence says it is most likely to pay, while every plausible winner still gets enough to
be measured. After each monthly close the curves update (calibration.py) and the split is recomputed.

Values are in thousands (kEGP) inside, currency units in the result.
"""

from __future__ import annotations

import numpy as np

from ..lib.fmt import jround
from .model import Draws, ModelParams


def _gp(M, k, alpha, lam, spend):
    """Steady-state monthly gross profit from a channel at a monthly spend (vectorised over draws)."""
    a = np.maximum(spend, 0) / (1 - lam)
    if np.all(a <= 0):
        return np.zeros_like(M)
    aa = a**alpha
    return M * aa / (aa + k**alpha)


def test_plan(p: ModelParams, draws: Draws, company: dict) -> dict | None:
    ads = [c for c in p.channels if c.id in ("meta", "google")] + ([p.channel("outbound")] if p.channel("outbound").current > 0 else [])
    if not ads:
        return None
    step = p.spendStep
    total = sum(c.current for c in p.channels)
    rev_m = p.annualRevenue / 12
    budget = max(step, round(max(0.2 * total, 0.03 * rev_m if total <= 0 else 0) / step) * step)

    # Extra gross profit per test pound in each channel, per draw.
    per_pound = []
    for c in ads:
        gain = _gp(draws.M[c.id], draws.k[c.id], c.alpha, c.lam, c.current + budget) - _gp(draws.M[c.id], draws.k[c.id], c.alpha, c.lam, c.current)
        per_pound.append(gain / budget)
    R = np.vstack(per_pound)  # channels × draws
    best = np.argmax(R, axis=0)
    p_best = np.array([np.mean(best == i) for i in range(len(ads))])

    # Thompson split, rounded to the budget step; channels under 10% get nothing (too small to measure).
    share = np.where(p_best >= 0.1, p_best, 0)
    share = share / share.sum() if share.sum() > 0 else np.ones(len(ads)) / len(ads)
    alloc = [round(budget * s / step) * step for s in share]
    if sum(alloc) == 0:
        alloc[int(np.argmax(share))] = budget

    com = company.get("commercial") or {}
    months = [m for m in company.get("months") or [] if m.get("revenue") is not None and m.get("direct_cost") is not None][-3:]
    gp_m = sum(m["revenue"] - m["direct_cost"] for m in months) / max(1, len(months))
    leads, win = com.get("leads_per_month"), com.get("win_rate_pct")
    buyers = leads * win / 100 if leads and win else None
    # A test buyer pays for itself when it costs less than the gross profit one buyer brings.
    breakeven_cpa = gp_m / buyers if buyers and buyers > 0 else None

    rows = []
    for i, c in enumerate(ads):
        r = R[i]
        rows.append(
            {
                "channel": c.id,
                "label": c.label,
                "tried": c.current > 0,
                "p_best": float(p_best[i]),
                "test_spend": jround(alloc[i] * 1000),
                "return_p50": float(np.median(r)),
                "p_pays": float(np.mean(r > 1)),
            }
        )
    rows.sort(key=lambda x: -x["p_best"])
    return {
        "method": "thompson_sampling",
        "budget_month": jround(budget * 1000),
        "months": 2,
        "draws": int(draws.n),
        "channels": rows,
        "breakeven_cost_per_buyer": jround(breakeven_cpa) if breakeven_cpa else None,
        "rule": (
            f"Keep a channel if each buyer it brings costs under {jround(breakeven_cpa):,} in ad spend; stop it if it brings none after two months."
            if breakeven_cpa
            else "Track buyers per channel (ask every new customer how they found you). Keep the channel whose buyers cost least; stop one that brings none after two months."
        ),
    }
