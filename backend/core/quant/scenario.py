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
from ..lib.fmt import jround
from .milp import Extra, solve_program
from .model import Draws, Plan, build_params, cover_today, current_plan, point_draw, resolve_assumptions, simulate_plan, simulate_point
from .quantify import mulberry32, normal_from

N = 2000
MONTHS = ["Dec", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov"]
COLLECTION_DAYS = {"30 days": 30, "60 days": 60, "90 days": 90, "Over 90 days": 120}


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
    extra = price_gp + rep_cut_gp + util_gp + opex_gp + hire_gp + disc_gp + loss_gp

    normal = normal_from(mulberry32(20261128))
    base = current_plan(p)
    Mv = {c.id: np.empty(N) for c in p.channels}
    Kv = {c.id: np.empty(N) for c in p.channels}
    rep, ramp, absorb, extra_draw = np.empty(N), np.empty(N), np.empty(N), np.empty(N)
    for i in range(N):
        for c in p.channels:
            Mv[c.id][i] = c.M * math.exp(c.sigmaM * normal())
        for c in p.channels:
            Kv[c.id][i] = c.k * math.exp(0.15 * normal())
        rep[i] = p.rep.gpPerMonth * math.exp(p.rep.sigma * normal())
        ramp[i] = max(1, p.rep.rampMonths + jround(normal()))
        absorb[i] = max(0, p.outboundAbsorb * math.exp(p.absorbSigma * normal()))
        extra_draw[i] = extra * (1 + 0.35 * normal())
    draws = Draws(Mv, Kv, rep, ramp, absorb)
    a = simulate_plan(plan, p, draws)
    b = simulate_plan(base, p, draws)
    uplifts = (a.gp - b.gp + extra_draw) * 1000
    t_idx = np.arange(1, p.horizon + 1)
    paths = (a.path + collection_cash + (extra_draw[:, None] / 12) * t_idx[None, :]) * 1000
    runways = a.runway + (extra_draw + collection_cash) / max(1, p.committedOutflow)

    def q(arr, x):
        s = np.sort(np.asarray(arr))
        return float(s[int(math.floor((len(s) - 1) * x))])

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
    for t, period in enumerate(MONTHS):
        col = paths[:, t]
        lo, hi = q(col, 0.1), q(col, 0.9)
        cash_path.append({"period": period, "p50": q(col, 0.5), "p10": lo, "p90": hi, "band": [lo, hi]})
    floor = p.floor * 1000
    breach = next((c["period"] for c in cash_path if c["p10"] < floor), None)
    runway = {"p50": q(runways, 0.5), "p10": q(runways, 0.1), "p90": q(runways, 0.9), "unit": "months", "prov": {"kind": "simulation", "ref": "scenario.runway_m12", "label": "Cash runway at month 12", "snapshot": snap}}

    # Level sensitivity: how much each parameter drives the plan's total contribution
    pd = point_draw(p)
    ref_gp = simulate_point(plan, p, pd)["gp"]

    def level(param, what):
        lo = simulate_point(plan, p, pd.scaled(what, 0.75))["gp"] - ref_gp
        hi = simulate_point(plan, p, pd.scaled(what, 1.25))["gp"] - ref_gp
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
            if base0.get(lid) is not None and costs_cash(lid) and v > base0[lid]:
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
        out = {c.lever_id: jround((plan.spend[c.id] * 1000) / 5000) * 5000 for c in p.channels}
        out["headcount.sales"] = reps0 + plan.hires
        return out

    balanced = solve_program(p, {"kind": "optimize"}, [])
    protect = solve_program(p, {"kind": "optimize"}, [Extra("cap_total_spend_increase", 0), Extra("max_new_hires", 0)])
    base = solve_program(p, {"kind": "fixed", "plan": current_plan(p)}, [])
    growth = solve_program(p, {"kind": "growth"}, [Extra("objective_floor", base.objective + 0.8 * (balanced.objective - base.objective))]) if balanced.feasible else balanced
    out = [
        {"id": "protect", "name": "Protect cash", "description": "No net new spend and no new hires; money moves only between channels.", "r": protect},
        {"id": "balanced", "name": "Balanced", "description": "The solver's best operating profit within every constraint.", "r": balanced},
        {"id": "growth", "name": "Push growth", "description": "More revenue growth for at most a fifth less of the profit gain.", "r": growth},
    ]
    return [{"id": x["id"], "name": x["name"], "description": x["description"], "levers": to_levers(x["r"].plan)} for x in out if x["r"].feasible]
