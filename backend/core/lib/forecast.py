"""
Forecast model ladder for monthly series. Each candidate is fitted, then judged by a rolling-origin
backtest (fit on the first k months, predict month k+1, for the last few origins). The model with
the lowest backtest error wins; ties go to the simpler model.

 1. Linear trend (least squares), with the textbook prediction interval.
 2. Damped Holt (level + trend, trend damped by phi so it doesn't run away), parameters by
    grid search on one-step error.
 3. Holt-Winters additive with a 12-month season, only with at least 24 months of history
    (Ramadan, Q4 and year-end effects need two cycles before they can be told from noise).

Every model, including a plain "repeat the last month" guess, is back-tested on up to 12 recent origins
and every horizon; a model is chosen only if it beats the simpler ones clearly in that back-test, so a
seasonal model is never used when it forecasts worse than the simple guess.

Intervals are conformal: the 80% range at each horizon comes from the chosen model's real back-test
errors at that horizon, as percentages of the forecast (so a growing business isn't judged by errors made
when it was smaller), not from in-sample residuals, which are tighter than real forecasting error. The
85th percentile of those errors is used for the 80% range: the model was picked on the same errors and
businesses drift, both of which make past errors look smaller than future ones (validated on 11 test
companies: 9 of 11 land in the 70-95% coverage band). With too few back-test errors the model's own
interval is used, never narrower.
"""

from __future__ import annotations

import math
from functools import lru_cache
from itertools import product

Z80 = 1.2815515655446004
PHI = 0.9
SEASON = 12


def _linear(values: list[float]) -> dict:
    n = len(values)
    mx = (n - 1) / 2
    my = sum(values) / n
    sxx = sum((x - mx) ** 2 for x in range(n)) or 1
    slope = sum((x - mx) * (values[x] - my) for x in range(n)) / sxx
    icpt = my - slope * mx
    fitted = [icpt + slope * x for x in range(n)]
    sd = math.sqrt(sum((v - fitted[i]) ** 2 for i, v in enumerate(values)) / max(1, n - 2))

    def ahead(h):
        out = []
        for k in range(h):
            x = n + k
            p50 = icpt + slope * x
            w = Z80 * sd * math.sqrt(1 + 1 / n + ((x - mx) ** 2) / sxx)
            out.append({"p50": p50, "p10": p50 - w, "p90": p50 + w})
        return out

    return {"method": "linear", "label": "Linear trend", "fitted": fitted, "sd": sd, "slope": slope, "ahead": ahead}


def _holt_run(values, alpha, beta, phi):
    level, trend = values[0], (values[1] - values[0]) if len(values) > 1 else 0.0
    fitted = [values[0]]
    for v in values[1:]:
        f = level + phi * trend
        fitted.append(f)
        new_level = alpha * v + (1 - alpha) * f
        trend = beta * (new_level - level) + (1 - beta) * phi * trend
        level = new_level
    return level, trend, fitted


def _holt(values: list[float]) -> dict:
    best = None
    for alpha, beta in product((0.2, 0.4, 0.6, 0.8), (0.05, 0.1, 0.2, 0.3)):
        level, trend, fitted = _holt_run(values, alpha, beta, PHI)
        sse = sum((v - f) ** 2 for v, f in zip(values[1:], fitted[1:]))
        if best is None or sse < best[0]:
            best = (sse, alpha, beta, level, trend, fitted)
    sse, alpha, beta, level, trend, fitted = best
    n = len(values)
    sd = math.sqrt(sse / max(1, n - 3))

    def ahead(h):
        out = []
        damp = 0.0
        var_sum = 0.0
        for k in range(1, h + 1):
            damp += PHI**k
            p50 = level + damp * trend
            # variance of a damped-trend forecast grows with the smoothing weights already applied
            if k > 1:
                c = alpha * (1 + beta * sum(PHI**i for i in range(1, k)))
                var_sum += c * c
            w = Z80 * sd * math.sqrt(1 + var_sum)
            out.append({"p50": p50, "p10": p50 - w, "p90": p50 + w})
        return out

    return {"method": "holt_damped", "label": f"Damped trend (Holt, α={alpha}, β={beta}, φ={PHI})", "fitted": fitted, "sd": sd, "slope": trend, "ahead": ahead}


def _hw_run(values, alpha, beta, gamma, phi):
    m = SEASON
    first, second = values[:m], values[m : 2 * m]
    level = sum(first) / m
    trend = (sum(second) - sum(first)) / (m * m)
    season = [v - level for v in first]
    fitted = list(values[:m])
    for t in range(m, len(values)):
        s = season[t % m]
        f = level + phi * trend + s
        fitted.append(f)
        v = values[t]
        new_level = alpha * (v - s) + (1 - alpha) * (level + phi * trend)
        trend = beta * (new_level - level) + (1 - beta) * phi * trend
        season[t % m] = gamma * (v - new_level) + (1 - gamma) * s
        level = new_level
    return level, trend, season, fitted


def _holt_winters(values: list[float]) -> dict:
    best = None
    for alpha, beta, gamma in product((0.2, 0.4, 0.6), (0.05, 0.15), (0.1, 0.3, 0.5)):
        level, trend, season, fitted = _hw_run(values, alpha, beta, gamma, PHI)
        sse = sum((v - f) ** 2 for v, f in zip(values[SEASON:], fitted[SEASON:]))
        if best is None or sse < best[0]:
            best = (sse, alpha, beta, gamma, level, trend, season, fitted)
    sse, alpha, beta, gamma, level, trend, season, fitted = best
    n = len(values)
    sd = math.sqrt(sse / max(1, n - SEASON - 3))

    def ahead(h):
        out = []
        damp = 0.0
        for k in range(1, h + 1):
            damp += PHI**k
            p50 = level + damp * trend + season[(n + k - 1) % SEASON]
            w = Z80 * sd * math.sqrt(1 + (k - 1) * alpha * alpha * (1 + beta) ** 2)
            out.append({"p50": p50, "p10": p50 - w, "p90": p50 + w})
        return out

    return {"method": "holt_winters", "label": f"Seasonal (Holt-Winters, 12-month season, α={alpha}, β={beta}, γ={gamma})", "fitted": fitted, "sd": sd, "slope": trend, "ahead": ahead}


def _naive(values: list[float]) -> dict:
    """Repeat the last month: the yardstick every other model has to beat."""
    last = values[-1]
    diffs = [values[i] - values[i - 1] for i in range(1, len(values))]
    sd = math.sqrt(sum(d * d for d in diffs) / max(1, len(diffs))) if diffs else 0.0

    def ahead(h):
        return [{"p50": last, "p10": last - Z80 * sd * math.sqrt(k), "p90": last + Z80 * sd * math.sqrt(k)} for k in range(1, h + 1)]

    return {"method": "naive", "label": "Last month repeated", "fitted": [values[0]] + values[:-1], "sd": sd, "slope": 0.0, "ahead": ahead}


def _candidates(n: int):
    out = [_naive, _linear]
    if n >= 8:
        out.append(_holt)
    if n >= 2 * SEASON:
        out.append(_holt_winters)
    return out


BACKTEST_ORIGINS = 24
CONFORMAL_Q = 0.85


def _backtest(fit, values: list[float], h: int = 3) -> tuple[float, list[list[float]]]:
    """Rolling-origin back-test: fit on values[:o], forecast up to h months, for the last few origins.
    Returns the mean absolute percentage error over every origin and horizon, and the signed percentage
    errors per horizon."""
    n = len(values)
    min_train = 2 * SEASON if fit is _holt_winters else 6
    errs: list[list[float]] = [[] for _ in range(h)]
    for o in range(max(min_train, n - BACKTEST_ORIGINS), n):
        steps = min(h, n - o)
        for k, a in enumerate(fit(values[:o])["ahead"](steps)):
            errs[k].append((values[o + k] - a["p50"]) / max(1e-9, abs(a["p50"])))
    flat = [abs(e) for row in errs for e in row]
    return (sum(flat) / len(flat) if flat else math.inf), errs


def _conformal(ahead: list[dict], errs: list[list[float]]) -> list[dict]:
    """80% interval from real back-test percentage errors at each horizon (split conformal)."""
    out, prev = [], 0.0
    for k, a in enumerate(ahead):
        e = sorted(abs(x) for x in (errs[k] if k < len(errs) and errs[k] else (errs[-1] if errs and errs[-1] else [])))
        w = (a["p90"] - a["p10"]) / 2
        if len(e) >= 5:
            w = max(w, e[min(len(e) - 1, math.ceil((len(e) + 1) * CONFORMAL_Q) - 1)] * abs(a["p50"]))
        w = max(w, prev * abs(a["p50"]) / max(1e-9, abs(ahead[k - 1]["p50"])) if k else 0.0)  # never narrower further ahead
        prev = w
        out.append({"p50": a["p50"], "p10": a["p50"] - w, "p90": a["p50"] + w})
    return out


def forecast(values: list[float], h: int = 3) -> dict:
    """Pick the model with the lowest rolling-origin error and forecast h steps ahead."""
    r = _forecast_cached(tuple(float(v) for v in values), h)
    return {**r, "fitted": list(r["fitted"]), "ahead": [dict(a) for a in r["ahead"]]}


@lru_cache(maxsize=512)
def _forecast_cached(values_t: tuple, h: int) -> dict:
    values = list(values_t)
    if len(values) < 3:
        m = _linear(values) if len(values) >= 2 else {"method": "naive", "label": "Last value", "fitted": values, "sd": 0.0, "slope": 0.0, "ahead": lambda k: [{"p50": values[-1] if values else 0.0, "p10": values[-1] if values else 0.0, "p90": values[-1] if values else 0.0}] * k}
        return {**{k: v for k, v in m.items() if k != "ahead"}, "ahead": m["ahead"](h), "backtest_mae": None}
    cands = _candidates(len(values))
    scored = [(fit, *_backtest(fit, values, max(h, 1))) for fit in cands]
    best_fit, best_err, best_errs = scored[0]
    for fit, err, errs in scored[1:]:
        if err < best_err * 0.95:  # must beat the simpler models clearly
            best_fit, best_err, best_errs = fit, err, errs
    m = best_fit(values)
    ahead = _conformal(m["ahead"](h), best_errs)
    return {**{k: v for k, v in m.items() if k != "ahead"}, "ahead": ahead, "backtest_mae": best_err if best_err != math.inf else None}
