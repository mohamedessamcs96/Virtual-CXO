"""
The Quant Analyst's tools: compile option specs into programs, solve with HiGHS, run a paired
Monte Carlo on the nonlinear model, compute sensitivity and the efficient frontier.
Deterministic: same inputs + seed → same outputs (mulberry32, identical to the original engine).
"""

from __future__ import annotations

import math
import time

import numpy as np

from ..lib.fmt import jround
from .milp import SOLVER_NAME, Extra, solve_program
from .model import CHANNELS, Draws, ModelParams, Plan, build_params, current_plan, incremental_cost, point_draw, simulate_plan, simulate_point

SEED = 20261128
DRAWS = 10_000
_MASK = 0xFFFFFFFF


def mulberry32(seed: int):
    a = seed & _MASK

    def rng() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & _MASK
        t = ((a ^ (a >> 15)) * (a | 1)) & _MASK
        t ^= (t + (((t ^ (t >> 7)) * (t | 61)) & _MASK)) & _MASK
        return ((t ^ (t >> 14)) & _MASK) / 4294967296

    return rng


def normal_from(rng):
    def normal() -> float:
        u = max(1e-12, rng())
        return math.sqrt(-2 * math.log(u)) * math.cos(2 * math.pi * rng())

    return normal


def make_draws(p: ModelParams, n: int, widen: set[str], seed: int = SEED) -> Draws:
    normal = normal_from(mulberry32(seed))
    w = lambda key: 1.5 if key in widen else 1.0  # noqa: E731
    M = {c.id: np.empty(n) for c in p.channels}
    K = {c.id: np.empty(n) for c in p.channels}
    rep, ramp, absorb = np.empty(n), np.empty(n), np.empty(n)
    for i in range(n):
        for c in p.channels:
            key = f"{c.id}_response"
            M[c.id][i] = c.M * math.exp(c.sigmaM * w(key) * normal())
            K[c.id][i] = c.k * math.exp(0.15 * w(key) * normal())
        rep[i] = p.rep.gpPerMonth * math.exp(p.rep.sigma * w("rep_productivity") * normal())
        ramp[i] = max(1, p.rep.rampMonths + jround(normal() * 1.0))
        absorb[i] = max(0, p.outboundAbsorb * math.exp(p.absorbSigma * w("outbound_capacity") * normal()))
    return Draws(M, K, rep, ramp, absorb)


def quantile_sorted(s: np.ndarray, q: float) -> float:
    i = (len(s) - 1) * q
    lo, hi = math.floor(i), math.ceil(i)
    return float(s[lo] + (s[hi] - s[lo]) * (i - lo))


def est(values, unit: str, prov: dict) -> dict:
    s = np.sort(np.asarray(values, dtype=float))
    return {"p10": quantile_sorted(s, 0.1), "p50": quantile_sorted(s, 0.5), "p90": quantile_sorted(s, 0.9), "unit": unit, "prov": prov}


LEVER_TO_CHANNEL = {"spend.channel.meta": "meta", "spend.channel.google": "google", "spend.channel.outbound": "outbound"}


def plan_from_levers(p: ModelParams, levers: list[dict]) -> Plan:
    plan = current_plan(p)
    for lv in levers:
        ch = LEVER_TO_CHANNEL.get(lv["lever_id"])
        if ch:
            c = p.channel(ch)
            plan.spend[ch] = min(c.ub, max(c.lb, c.current + lv["delta"] / 1000))
        elif lv["lever_id"] == "headcount.sales":
            plan.hires = max(0, min(p.rep.maxHires, jround(lv["delta"])))
    return plan


def _money(k: float) -> str:
    v = jround(k * 1000)
    a = abs(v)
    body = f"{a / 1e6:.2f}M" if a >= 1e6 else (f"{jround(a / 1e3)}K" if a >= 1e4 else f"{a:,}")
    return f"{'−' if v < 0 else '+'}EGP {body}"


def describe_levers(p: ModelParams, plan: Plan) -> list[dict]:
    out = []
    for c in p.channels:
        d = plan.spend[c.id] - c.current
        if abs(d) >= 1:
            out.append({"lever_id": c.lever_id, "label": c.label, "delta": f"{_money(d)}/mo"})
    if plan.hires:
        out.append({"lever_id": "headcount.sales", "label": "Sales reps", "delta": f"+{plan.hires} (start Jan)"})
    if not out:
        out.append({"lever_id": "none", "label": "No change", "delta": "keep current plan"})
    return out


def _evaluate(p: ModelParams, plan: Plan, draws: Draws, base_runs, program_id: str, option_id: str) -> dict:
    r = simulate_plan(plan, p, draws)
    uplift = (r.gp - base_runs.gp) * 1000
    runway = r.runway - base_runs.runway
    cost = incremental_cost(plan, p) * 1000

    def prov(ref, label):
        return {"kind": "simulation", "ref": f"{program_id}.{option_id}.{ref}", "label": label, "detail": f"{DRAWS:,} Monte Carlo draws over response-curve, ramp and capacity priors · seed {SEED}"}

    return {
        "uplift": est(uplift, "EGP", prov("uplift", "12-month operating profit gain vs today, after the plan's own cost")),
        "runway_delta": est(runway, "months", prov("runway_delta", "Change in cash runway at month 12")),
        "roi": est(uplift / cost, "ratio", prov("roi", "Uplift ÷ incremental 12-month cost")) if cost > 1000 else None,
        "p_positive": float(np.mean(uplift > 0)),
        "floor_breach_prob": float(np.mean(r.minCash < p.floor)),
        "incremental_cost": cost,
    }


def plan_dict(plan: Plan) -> dict:
    return {"spend": dict(plan.spend), "hires": plan.hires}


def quantify(*, session_id: str, assumptions: list[dict], options: list[dict], company: dict, constraints: list[Extra] | None = None, widen: list[str] | None = None, include_optimum: bool = True) -> dict:
    started = time.perf_counter()
    p = build_params(assumptions, company)
    extra = constraints or []
    widen_set = set(widen or [])
    program_id = f"{session_id}-prog-1"
    draws = make_draws(p, DRAWS, widen_set)
    base = current_plan(p)
    base_runs = simulate_plan(base, p, draws)
    base_point = simulate_point(base, p)

    specs = list(options)
    optimum = None
    if include_optimum:
        optimum = solve_program(p, {"kind": "optimize"}, extra)
        if optimum.feasible:
            specs.insert(
                0,
                {
                    "option_id": "opt-optimal",
                    "title": "Solver-optimal reallocation",
                    "summary": "The allocation HiGHS finds when every proposed lever is free to move within its bounds and all hard constraints.",
                    "proposed_by": ["quant"],
                    "levers": [{"lever_id": c.lever_id, "delta": jround((optimum.plan.spend[c.id] - c.current) * 1000)} for c in p.channels] + [{"lever_id": "headcount.sales", "delta": optimum.plan.hires}],
                },
            )

    variables = constraints_n = 0
    out_options = []
    for s in specs:
        is_opt = s["option_id"] == "opt-optimal" and optimum is not None
        plan = optimum.plan.copy() if is_opt else plan_from_levers(p, s["levers"])
        for c in p.channels:  # round to presentable values
            plan.spend[c.id] = jround(plan.spend[c.id] / 5) * 5
        fixed = solve_program(p, {"kind": "fixed", "plan": plan}, extra)
        shadow = optimum.shadow if is_opt else fixed.shadow
        binding = list(optimum.binding if is_opt else fixed.binding)
        if fixed.feasible:
            # With levers fixed, binding constraints show up as zero slack rather than duals.
            cap = p.channel("outbound").current + p.outboundAbsorb + p.absorbPerRep * plan.hires
            extra_binding = []
            if min(fixed.cashPath) - p.floor < 1:
                extra_binding.append("cash_floor")
            if cap - plan.spend["outbound"] < 0.5:
                extra_binding.append("outbound_capacity")
            binding = list(dict.fromkeys(binding + extra_binding))
        variables, constraints_n = fixed.variables, fixed.constraints
        ev = _evaluate(p, plan, draws, base_runs, program_id, s["option_id"])
        out_options.append(
            {
                "option_id": s["option_id"],
                "title": s["title"],
                "summary": s["summary"],
                "proposed_by": s["proposed_by"],
                "plan": plan_dict(plan),
                "_plan": plan,
                "feasible": fixed.feasible,
                "infeasible_reason": None if fixed.feasible else "Violates a hard constraint (cash floor, outbound capacity or an added constraint).",
                "solve": {"status": fixed.status, "objective": fixed.objective, "runtime_ms": fixed.runtime_ms, "shadow": shadow, "binding": binding},
                "levers": describe_levers(p, plan),
                **ev,
            }
        )

    # Rank feasible options by median uplift
    out_options.sort(key=lambda o: (-int(o["feasible"]), -o["uplift"]["p50"]))

    # Frontier (epsilon-constraint): Protect Cash / Balanced / Push Growth
    frontier = []
    if optimum is not None and optimum.feasible:
        base_solve = solve_program(p, {"kind": "fixed", "plan": base}, extra)
        # Protect Cash: self-funded — no net increase in monthly spend and no new hires.
        protect = solve_program(p, {"kind": "optimize"}, extra + [Extra("cap_total_spend_increase", 0), Extra("max_new_hires", 0)])
        growth = solve_program(p, {"kind": "growth"}, extra + [Extra("objective_floor", base_solve.objective + 0.8 * (optimum.objective - base_solve.objective))])

        def point(name, r, oid):
            sim = simulate_point(r.plan, p)
            revenue_uplift = (sim["gp"] - base_point["gp"] + incremental_cost(r.plan, p)) / p.grossMargin
            ev = _evaluate(p, r.plan, draws, base_runs, program_id, oid)
            return {"name": name, "profit": ev["uplift"]["p50"], "growth_pct": max(0, (revenue_uplift / p.annualRevenue) * 100), "runway_months": sim["runway"], "option_id": oid}

        if protect.feasible:
            frontier.append(point("Protect Cash", protect, "frontier-protect"))
        frontier.append(point("Balanced", optimum, "opt-optimal"))
        if growth.feasible:
            frontier.append(point("Push Growth", growth, "frontier-growth"))

    # Tornado: which parameters move the leading plan's outcome most (±25%)
    lead = next((o for o in out_options if o["feasible"]), out_options[0])
    pd = point_draw(p)
    ref = simulate_point(lead["_plan"], p, pd)["gp"]

    def swing(label, what):
        lo = simulate_point(lead["_plan"], p, pd.scaled(what, 0.75))["gp"] - ref
        hi = simulate_point(lead["_plan"], p, pd.scaled(what, 1.25))["gp"] - ref
        return {"param": label, "low": lo * 1000, "high": hi * 1000}

    tornado = sorted(
        [
            swing("Meta response curve", "meta"),
            swing("Google response curve", "google"),
            swing("Outbound meeting rate", "outbound"),
            swing("New rep productivity", "repGp"),
            swing("Outbound absorption capacity", "absorb"),
        ],
        key=lambda x: -abs(x["high"] - x["low"]),
    )

    ob = p.channel("outbound")
    return {
        "program_id": program_id,
        "options": out_options,
        "optimum_option_id": "opt-optimal" if optimum is not None and optimum.feasible else out_options[0]["option_id"],
        "frontier": frontier,
        "tornado": tornado,
        "baseline_gp_12m": sum((m.get("revenue") or 0) - (m.get("direct_cost") or 0) for m in company["months"][-12:]),
        "solver": {"name": SOLVER_NAME, "gap_pct": 0.01, "seed": SEED, "draws": DRAWS, "runtime_ms": jround((time.perf_counter() - started) * 1000), "variables": variables, "constraints": constraints_n},
        "constraints_applied": [e.as_dict() for e in extra],
        "program_object": {
            "program_id": program_id,
            "class": "budget_allocation",
            "horizon": {"periods": p.horizon, "unit": "month"},
            "objective": {"sense": "maximize", "terms": [{"metric": "gross_profit", "weight": 1, "discount_rate_annual": 0.22}]},
            "variables": [{"lever_id": c.lever_id, "type": "continuous", "lb": c.lb * 1000, "ub": c.ub * 1000} for c in p.channels] + [{"lever_id": "headcount.sales", "type": "binary_steps", "ub": p.rep.maxHires}],
            "response_models": [{"lever_id": c.lever_id, "form": "hill", "params": {"M": c.M * 1000, "half_sat": jround(c.k * 1000 * (1 - c.lam)), "alpha": c.alpha, "adstock": c.lam}} for c in p.channels],
            "constraints": [
                {"id": "cash_floor", "expr": f"cash_balance[t] >= {p.floor * 1000:g}", "kind": "hard"},
                {"id": "outbound_capacity", "expr": f"spend.channel.outbound <= {(ob.current + p.outboundAbsorb) * 1000:g} + {p.absorbPerRep * 1000:g}·hires", "kind": "hard"},
            ]
            + [{"id": e.kind, "value": e.value, "kind": "hard"} for e in extra],
            "uncertainty": {"method": "monte_carlo", "draws": DRAWS, "seed": SEED, "widened": sorted(widen_set)},
        },
    }


def public_option(o: dict) -> dict:
    """An option without internal fields, safe to store and send."""
    return {k: v for k, v in o.items() if not k.startswith("_")}


__all__ = ["SEED", "DRAWS", "CHANNELS", "quantify", "describe_levers", "plan_from_levers", "public_option", "est", "make_draws", "mulberry32"]
