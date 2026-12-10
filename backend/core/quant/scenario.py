"""
Scenario Lab simulation (POST /v1/scenarios). Same response model and Monte Carlo as board
sessions, on fewer draws for interactivity. Price, utilization, opex, discount, client-loss and
collection levers use simple stated rules until their decision classes ship.
"""

from __future__ import annotations

import math
import time

import numpy as np

from ..analytics import derive_snapshot, snapshot_version
from ..lib.fmt import add_months, jround, long_label, period_of, utc_now
from .milp import Extra, solve_program
from .calibration import Z80
from .model import Plan, build_params, cover_today, current_plan, point_draw, prior_sigma, resolve_assumptions, simulate_plan, simulate_point
from .quantify import SEED, make_draws, quantile_sorted, rng_for

N = 2000
MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
LOOKAHEAD = 36  # how far past the 12-month model the runway answer extrapolates


def _future(company: dict, k: int) -> str:
    """The period k months after the newest month on file ('2027-03')."""
    months = [m for m in company.get("months") or [] if m.get("cash") is not None]
    last = months[-1]["period"] if months else None
    if not last:
        n = utc_now()
        last = period_of(*add_months(n.year, n.month, -1))
    y, m = (int(x) for x in last.split("-"))
    return period_of(*add_months(y, m, k))


def _short(period: str) -> str:
    y, m = (int(x) for x in period.split("-"))
    return f"{MONTHS_SHORT[m - 1]} {y % 100:02d}"


def runway_answer(company: dict, p50: list[float], floor: float) -> dict:
    """When the median cash path crosses the floor and zero. Inside the 12 modelled months it is read off
    the path; after that, month 12's pace (the average change over months 10-12) is assumed to continue."""
    h = len(p50)
    pace = (p50[-1] - p50[-4]) / 3 if h >= 4 else (p50[-1] - p50[0]) / max(1, h - 1)

    def cross(level: float) -> dict:
        for t, v in enumerate(p50):
            if v < level:
                per = _future(company, t + 1)
                return {"months": t + 1, "period": per, "label": long_label(per), "extrapolated": False}
        if pace >= 0:
            return {"months": None, "period": None, "label": None, "extrapolated": True}
        k = h + int(np.ceil((p50[-1] - level) / -pace))
        if k > LOOKAHEAD:
            return {"months": None, "period": None, "label": f"after {long_label(_future(company, LOOKAHEAD))}", "extrapolated": True}
        per = _future(company, k)
        return {"months": k, "period": per, "label": long_label(per), "extrapolated": True}

    return {"floor": cross(floor), "zero": cross(0.0), "monthly_change_m12": pace, "lookahead": LOOKAHEAD}
COLLECTION_DAYS = {"Paid on the spot": 0, "30 days": 30, "60 days": 60, "90 days": 90, "Over 90 days": 120}


def _fmt_k(egp: float) -> str:
    return f"EGP {egp / 1e6:.2f}M" if abs(egp) >= 1e6 else f"EGP {jround(egp / 1000)}K"


def simulate_scenario(levers: dict, company: dict) -> dict:
    started = time.perf_counter()
    levers = {k: float(v) for k, v in (levers or {}).items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
    p = build_params(resolve_assumptions(company), company)
    reps0 = company["commercial"].get("sales_reps") or 0
    base0 = {lv["lever_id"]: lv["current_value"] for lv in derive_snapshot(company)["levers"]}
    plan = current_plan(p)
    for c in p.channels:
        if levers.get(c.lever_id) is not None:
            plan.spend[c.id] = levers[c.lever_id] / 1000
    plan.hires = int(max(0, min(p.rep.maxHires, levers.get("headcount.sales", reps0) - reps0)))
    removed_reps = max(0, reps0 - levers.get("headcount.sales", reps0))
    price = levers.get("price.list", 0)
    com = company["commercial"]

    # Rule-based add-ons (kEGP over 12 months), each a stated rule until its decision class ships.
    price_gp = (p.annualRevenue * p.grossMargin) * (0.01 * price - 0.0008 * price * price)
    rep_cut_gp = -removed_reps * 12 * (p.rep.gpPerMonth - p.rep.cost)
    m_rev = p.annualRevenue / 12
    months3 = [m for m in company["months"] if m.get("opex") is not None][-3:]
    opex_m = sum(m.get("opex") or 0 for m in months3) / max(1, len(months3)) / 1000
    util0 = com.get("utilization_pct")
    days0 = COLLECTION_DAYS.get((company.get("business") or {}).get("collection_days") or "", 60)
    util_gp = 12 * m_rev * ((levers["utilization.billable"] - util0) / max(10, util0)) * p.grossMargin * 0.4 if util0 is not None and levers.get("utilization.billable") is not None else 0
    opex_gp = -12 * opex_m * (levers.get("opex.change", 0) / 100)
    per_head = (opex_m * 0.55) / com["headcount"] if com.get("headcount") else (com.get("rep_cost") or 30_000) / 1000
    hire_gp = -12 * per_head * levers.get("headcount.nonsales", 0)
    dsc = levers.get("price.discount", 0) / 100
    disc_gp = 12 * (m_rev * ((1 - dsc) * (1 + dsc) - 1) - m_rev * (1 - p.grossMargin) * dsc)
    loss_gp = -12 * m_rev * (com["top_client_share_pct"] / 100) * (levers.get("client.top_loss", 0) / 100) * p.grossMargin if com.get("top_client_share_pct") is not None else 0
    collection_cash = -((levers.get("collection.days", days0) - days0) / 30) * m_rev
    # Money in: a funding round, owner money or a loan, arriving in a chosen month (1-12), in EGP.
    raise_k = max(0.0, levers.get("cash.raise", 0)) / 1000
    raise_t = int(min(12, max(1, levers.get("cash.raise_month", 1))))
    extra = price_gp + rep_cut_gp + util_gp + opex_gp + hire_gp + disc_gp + loss_gp

    g = rng_for(SEED)
    draws = make_draws(p, N, set(), rng=g)
    extra_draw = extra * (1 + 0.35 * g.standard_normal(N))
    base = current_plan(p)
    a = simulate_plan(plan, p, draws)
    b = simulate_plan(base, p, draws)
    uplifts = (a.gp - b.gp + extra_draw) * 1000
    t_idx = np.arange(1, p.horizon + 1)
    paths = (a.path + collection_cash + (extra_draw[:, None] / 12) * t_idx[None, :] + raise_k * (t_idx[None, :] >= raise_t)) * 1000
    runways = a.runway + (extra_draw + collection_cash + raise_k) / max(1, p.committedOutflow)

    def q(arr, x):
        return quantile_sorted(np.sort(np.asarray(arr, dtype=float)), x)

    # Same objective as the board: operating profit (after the cost of every lever).
    baseline_op = sum((m.get("revenue") or 0) - (m.get("direct_cost") or 0) - (m.get("opex") or 0) for m in company["months"][-12:])
    snap = snapshot_version(company)
    op_profit = {
        "p50": baseline_op + q(uplifts, 0.5),
        "p10": baseline_op + q(uplifts, 0.1),
        "p90": baseline_op + q(uplifts, 0.9),
        "unit": "EGP",
        "prov": {"kind": "simulation", "ref": "scenario.op_profit_12m", "label": "12-month operating profit", "detail": f"{N:,} Monte Carlo draws · same response model and objective as board sessions", "snapshot": snap},
    }
    cash_path = []
    for t in range(p.horizon):
        period = _short(_future(company, t + 1))
        col = paths[:, t]
        lo, hi = q(col, 0.1), q(col, 0.9)
        cash_path.append({"period": period, "p50": q(col, 0.5), "p10": lo, "p90": hi, "band": [lo, hi]})
    # Monthly revenue and operating profit on this plan. Today's run-rate (last months' average) plus what the
    # levers change: the channels' and reps' response, the rule-based add-ons spread evenly, and the levers' cost.
    start = np.full((N, 1), p.cash0)
    step_a = np.diff(a.path, axis=1, prepend=start) - p.baseNet  # the plan's own monthly profit change (kEGP)
    step_b = np.diff(b.path, axis=1, prepend=start) - p.baseNet
    profit_m = (p.baseNet + step_a - step_b + extra_draw[:, None] / 12) * 1000
    gm = max(0.05, p.grossMargin)
    rev_rules = (price_gp + util_gp + disc_gp + loss_gp) / 12 / gm - removed_reps * p.rep.gpPerMonth / gm
    rev_now = sum((m.get("revenue") or 0) for m in company["months"][-3:]) / max(1, len(company["months"][-3:])) / 1000  # same last-3-month basis as baseNet
    revenue_m = (rev_now + (a.resp - b.resp) / gm + rev_rules) * 1000

    def monthly(arr):
        out = []
        for t in range(p.horizon):
            col = arr[:, t]
            lo, hi = q(col, 0.1), q(col, 0.9)
            out.append({"period": _short(_future(company, t + 1)), "p50": q(col, 0.5), "p10": lo, "p90": hi, "band": [lo, hi]})
        return out

    profit_path, revenue_path = monthly(profit_m), monthly(revenue_m)
    today = {"revenue": rev_now * 1000, "profit": p.baseNet * 1000}

    floor = p.floor * 1000
    breach_t = next((t for t, c in enumerate(cash_path) if c["p10"] < floor), None)
    breach = long_label(_future(company, breach_t + 1)) if breach_t is not None else None
    runway = {"p50": q(runways, 0.5), "p10": q(runways, 0.1), "p90": q(runways, 0.9), "unit": "months", "prov": {"kind": "simulation", "ref": "scenario.runway_m12", "label": "Cash cover at month 12 (months of total cost)", "snapshot": snap}}

    # Level sensitivity: how much each parameter drives the plan's total contribution
    pd = point_draw(p)
    ref_gp = simulate_point(plan, p, pd)["gp"]

    def level(param, what):
        z = Z80 * prior_sigma(p, what)  # the parameter's own prior P10–P90 range
        lo = simulate_point(plan, p, pd.scaled(what, math.exp(-z)))["gp"] - ref_gp
        hi = simulate_point(plan, p, pd.scaled(what, math.exp(z)))["gp"] - ref_gp
        return {"param": param, "low": min(lo, hi) * 1000, "high": max(lo, hi) * 1000, "swing": abs(hi - lo)}

    tornado = [
        level("Meta response curve", "meta"),
        level("Google response curve", "google"),
        level("Outbound meeting rate", "outbound"),
        level("New rep productivity", "repGp"),
        level("Outbound absorption capacity", "absorb"),
    ]
    tornado = sorted([t for t in tornado if t["swing"] > 0], key=lambda t: -t["swing"])

    base_gp = simulate_point(base, p, pd)["gp"]

    def comp(cid):
        only = Plan({**base.spend, cid: plan.spend[cid]}, base.hires)
        return (simulate_point(only, p, pd)["gp"] - base_gp) * 1000

    reps_only = (simulate_point(Plan(dict(base.spend), plan.hires), p, pd)["gp"] - base_gp) * 1000 + rep_cut_gp * 1000

    # Warnings on the sliders: which settings push cash under the floor or past what the team can absorb.
    warnings = []
    outbound = p.channel("outbound")
    out_cap = outbound.current + p.outboundAbsorb + p.absorbPerRep * plan.hires
    if plan.spend["outbound"] > out_cap + 0.5:
        warnings.append({"lever_id": "spend.channel.outbound", "text": f"Above what the team can absorb (about {_fmt_k(out_cap * 1000)}/mo with {f'{plan.hires} new reps' if plan.hires else 'today' + chr(39) + 's team'}). The excess buys nothing."})
    if breach:
        def costs_cash(lid):
            return lid.startswith("spend.") or lid in ("headcount.sales", "headcount.nonsales", "opex.change", "collection.days", "price.discount", "client.top_loss")

        for lid, v in levers.items():
            if base0.get(lid) is not None and costs_cash(lid) and v > base0[lid] and lid not in ("cash.raise", "cash.raise_month"):
                warnings.append({"lever_id": lid, "text": f"With this setting cash can fall below your floor by {breach}."})

    return {
        "op_profit": op_profit,
        "delta_vs_today": q(uplifts, 0.5),
        "runway": runway,
        "cover_today": cover_today(p),
        "min_cash": min(c["p50"] for c in cash_path),
        "cash_floor": floor,
        "floor_breach_month": breach,
        "cash_path": cash_path,
        "profit_path": profit_path,
        "revenue_path": revenue_path,
        "monthly_today": today,
        "lasts": runway_answer(company, [c["p50"] for c in cash_path], floor),
        "cash_in": {"amount": raise_k * 1000, "month": raise_t, "label": long_label(_future(company, raise_t))} if raise_k > 0 else None,
        "tornado": tornado,
        "components": {"meta": comp("meta"), "google": comp("google"), "outbound": comp("outbound"), "reps": reps_only, "price": price_gp * 1000, "utilization": util_gp * 1000, "opex": opex_gp * 1000, "hires": hire_gp * 1000, "discount": disc_gp * 1000, "client": loss_gp * 1000},
        "collection_cash": collection_cash * 1000,
        "warnings": warnings,
        "computed_ms": jround((time.perf_counter() - started) * 1000),
    }


def scenario_presets(company: dict) -> list[dict]:
    """Three named starting points for the Lab, from the same solver the board uses."""
    p = build_params(resolve_assumptions(company), company)
    reps0 = company["commercial"].get("sales_reps") or 0

    def to_levers(plan):
        step = p.spendStep * 1000
        out = {c.lever_id: jround((plan.spend[c.id] * 1000) / step) * step for c in p.channels}
        out["headcount.sales"] = reps0 + plan.hires
        return out

    balanced = solve_program(p, {"kind": "optimize"}, [])
    protect = solve_program(p, {"kind": "optimize"}, [Extra("cap_total_spend_increase", 0), Extra("max_new_hires", 0)])
    base = solve_program(p, {"kind": "fixed", "plan": current_plan(p)}, [])
    growth = solve_program(p, {"kind": "growth"}, [Extra("objective_floor", base.objective + 0.8 * (balanced.objective - base.objective))]) if balanced.feasible else balanced
    out = [
        {"id": "protect", "name": "Protect cash", "description": "No net new spend and no new hires; money moves only between channels.", "r": protect},
        {"id": "balanced", "name": "Balanced", "description": "The best operating profit that stays within every limit you set.", "r": balanced},
        {"id": "growth", "name": "Push growth", "description": "More revenue growth for at most a fifth less of the profit gain.", "r": growth},
    ]
    return [{"id": x["id"], "name": x["name"], "description": x["description"], "levers": to_levers(x["r"].plan)} for x in out if x["r"].feasible]
