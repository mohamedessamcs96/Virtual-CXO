"""
Forecast model ladder for monthly series. Each candidate is fitted, then judged by a rolling-origin
backtest (fit on the first k months, predict month k+1, for the last few origins). The model with
the lowest backtest error wins; ties go to the simpler model.

 1. Linear trend (least squares), with the textbook prediction interval.
 2. Damped Holt (level + trend, trend damped by phi so it doesn't run away), parameters by
    grid search on one-step error.
 3. Holt-Winters additive with a 12-month season, only with at least 24 months of history
    (Ramadan, Q4 and year-end effects need two cycles before they can be told from noise).

Intervals come from the chosen model's one-step residuals, widened with the horizon.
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


def _candidates(n: int):
    out = [_linear]
    if n >= 8:
        out.append(_holt)
    if n >= 2 * SEASON:
        out.append(_holt_winters)
    return out


def _backtest(fit, values: list[float]) -> float:
    n = len(values)
    min_train = 2 * SEASON if fit is _holt_winters else 6
    origins = list(range(max(min_train, n - 4), n))
    errs = [abs(fit(values[:o])["ahead"](1)[0]["p50"] - values[o]) for o in origins]
    return sum(errs) / len(errs) if errs else math.inf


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
    scored = [(fit, _backtest(fit, values)) for fit in cands] if len(cands) > 1 else [(cands[0], None)]
    best_fit, best_err = scored[0]
    for fit, err in scored[1:]:
        if err is not None and best_err is not None and err < best_err * 0.95:  # must beat the simpler model clearly
            best_fit, best_err = fit, err
    m = best_fit(values)
    return {**{k: v for k, v in m.items() if k != "ahead"}, "ahead": m["ahead"](h), "backtest_mae": best_err}
