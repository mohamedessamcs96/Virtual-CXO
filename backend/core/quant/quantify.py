"""
The Quant Analyst's tools: compile option specs into programs, solve with HiGHS, run a paired
Monte Carlo on the nonlinear model, compute sensitivity and the efficient frontier.
Deterministic: same inputs + seed → same outputs (NumPy PCG64).\nThe optimum is chance-constrained: cash must stay above the floor in at least 90% of simulations
(robust counterpart with a stress level tuned by simulation, see solve_robust).
"""

from __future__ import annotations

import math
import time

import numpy as np

from ..lib.fmt import fmt_money, jround
from .milp import SOLVER_NAME, Extra, solve_program
from .testing import test_plan
from .calibration import Z80
from .model import CHANNELS, Draws, ModelParams, Plan, build_params, current_plan, incremental_cost, point_draw, prior_sigma, simulate_plan, simulate_point

SEED = 20261128
DRAWS = 10_000
_MASK = 0xFFFFFFFF


def rng_for(seed: int = SEED) -> np.random.Generator:
    """Seeded PCG64 generator: same inputs + seed → same draws, vectorised."""
    return np.random.default_rng(seed)


def make_draws(p: ModelParams, n: int, widen: set[str], seed: int = SEED, rng: np.random.Generator | None = None) -> Draws:
    g = rng if rng is not None else rng_for(seed)
    w = lambda key: 1.5 if key in widen else 1.0  # noqa: E731
    M, K = {}, {}
    for c in p.channels:
        key = f"{c.id}_response"
        M[c.id] = c.M * np.exp(c.sigmaM * w(key) * g.standard_normal(n))
        K[c.id] = c.k * np.exp(0.15 * w(key) * g.standard_normal(n))
    rep = p.rep.gpPerMonth * np.exp(p.rep.sigma * w("rep_productivity") * g.standard_normal(n))
    ramp = np.maximum(1, p.rep.rampMonths + np.floor(g.standard_normal(n) + 0.5))
    absorb = np.maximum(0, p.outboundAbsorb * np.exp(p.absorbSigma * w("outbound_capacity") * g.standard_normal(n)))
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
        "runway_delta": est(runway, "months", prov("runway_delta", "Change in cash cover at month 12 (months of total cost)")),
        "roi": est(uplift / cost, "ratio", prov("roi", "Uplift ÷ incremental 12-month cost")) if cost > 1000 else None,
        "p_positive": float(np.mean(uplift > 0)),
        # Only breaches this plan causes count: months where the business left as it is stays above the floor.
        "floor_breach_prob": float(np.mean(((r.path < p.floor) & (base_runs.path >= p.floor)).any(axis=1))),
        "incremental_cost": cost,
    }


MAX_BREACH = 0.10  # the optimum may breach the cash floor in at most 10% of simulations


def no_worse_than_today(p: ModelParams, plan: Plan) -> bool:
    """
    A fixed option that keeps cash at least where doing nothing would leave it, in every month the
    business alone is under the floor, and above the floor everywhere else. When the business is
    already heading below its floor, the hard floor rows make every option infeasible, including a
    cut that saves cash; this lets cash-saving moves through while still blocking anything that
    adds cost. Outbound spend must still fit what the team can absorb.
    """
    base = simulate_point(current_plan(p), p)["path"]
    path = simulate_point(plan, p)["path"]
    cap = p.channel("outbound").current + p.outboundAbsorb + p.absorbPerRep * plan.hires
    return plan.spend.get("outbound", 0) <= cap + 1e-6 and all(v >= min(b, p.floor) - 1e-6 for v, b in zip(path, base))
Z_MAX, Z_STEPS = 3.0, 24  # safety-margin grid for the chance constraint: z = 0.125, 0.25, ..., 3


def solve_robust(p: ModelParams, extra: list[Extra], draws: Draws, kind: str = "optimize"):
    """
    Chance-constrained solve: the plan must keep cash above the floor in at least 90% of simulated
    futures, not just in the expected case.

    Method: robust counterpart tuned by simulation. HiGHS gets a second set of cash-floor rows
    evaluated in a stress case where every response is z prior standard deviations low, so each
    risky change pays for its own uncertainty (doing nothing carries none). z is scanned over a grid
    from 0 to 3; among the plans that meet the 90% target in the Monte Carlo, the one with the
    highest objective wins. A grid, not bisection: hires are whole numbers, so the breach rate is not
    monotone in z and bisection can stop at a needlessly cautious plan. If no z meets the target,
    the plan with the lowest breach rate is returned and the result says the target was missed.
    """

    def breach_of(r):
        return float(np.mean(simulate_plan(r.plan, p, draws).minCash < p.floor))

    def solve_at(z):
        return solve_program(p, {"kind": kind}, extra + ([Extra("stress", z)] if z > 0 else []))

    info = {"target": 1 - MAX_BREACH, "stress_z": 0.0, "breach": None, "breach_unprotected": None, "rounds": 1, "met": False}
    r = solve_at(0.0)
    if not r.feasible:
        return r, info
    b0 = breach_of(r)
    info.update(breach=b0, breach_unprotected=b0)
    if b0 <= MAX_BREACH:
        info["met"] = True
        return r, info
    lowest = (b0, r, 0.0)
    best = None
    for i in range(1, Z_STEPS + 1):
        z = round(Z_MAX * i / Z_STEPS, 4)
        info["rounds"] += 1
        cand = solve_at(z)
        if not cand.feasible:
            continue
        b = breach_of(cand)
        if b < lowest[0]:
            lowest = (b, cand, z)
        if b <= MAX_BREACH and (best is None or cand.objective > best[1].objective + 1e-9):
            best = (b, cand, z)
    b, r, z = best or lowest
    info.update(stress_z=z, breach=b, met=b <= MAX_BREACH)
    return r, info


def plan_dict(plan: Plan) -> dict:
    return {"spend": dict(plan.spend), "hires": plan.hires}


def _breaks_extra(p: ModelParams, plan: Plan, extra: list[Extra]) -> bool:
    """Decision-specific limits (hire cap, spend-increase cap) still apply to cash-saving options."""
    for e in extra:
        if e.kind == "max_new_hires" and plan.hires > e.value:
            return True
        if e.kind == "cap_total_spend_increase" and sum(plan.spend[c.id] - c.current for c in p.channels) > e.value + 1e-6:
            return True
        if e.kind == "min_meta_spend" and plan.spend.get("meta", 0) < e.value - 1e-6:
            return True
        if e.kind == "protect_cash_end" and simulate_point(plan, p)["path"][-1] < e.value - 1e-6:
            return True
    return False


def why_infeasible(p: ModelParams, plan: Plan, extra: list[Extra]) -> str:
    """The concrete limit an option breaks, with the numbers, in words a CEO can act on."""
    floor = p.floor * 1000
    base = simulate_point(current_plan(p), p)["path"]
    path = simulate_point(plan, p)["path"]
    cash_now = p.cash0 * 1000
    low_base = min(base) * 1000 if base else cash_now
    if cash_now < floor - 1:
        return (
            f"Your cash today ({fmt_money(cash_now)}) is already below your cash floor of {fmt_money(floor)}, so every option that adds cost is blocked. "
            "Check today's cash figure in your company numbers, or lower the floor in Settings, then ask the board again."
        )
    if low_base < floor - 1:
        m = next((i + 1 for i, v in enumerate(base) if v * 1000 < floor - 1), 1)
        return (
            f"Even with no change, your cash ({fmt_money(cash_now)} today) is projected to drop below your cash floor of {fmt_money(floor)} in month {m} "
            f"and reach {fmt_money(low_base)} at its lowest. Every option that adds cost is blocked. Check that today's cash figure is right in "
            "your company numbers, or lower the floor in Settings, then ask the board again."
        )
    if path and min(path) * 1000 < floor - 1:
        m = next(i + 1 for i, v in enumerate(path) if v * 1000 < floor - 1)
        return (
            f"This option would take cash below your cash floor of {fmt_money(floor)} in month {m}, reaching {fmt_money(min(path) * 1000)} at its lowest "
            f"(cash today {fmt_money(cash_now)}). Choose a smaller version, or lower the floor in Settings and ask the board again."
        )
    cap = p.channel("outbound").current + p.outboundAbsorb + p.absorbPerRep * plan.hires
    if plan.spend.get("outbound", 0) > cap + 1e-6:
        return f"Outbound spend of {fmt_money(plan.spend['outbound'] * 1000)} a month is more than your team can absorb (about {fmt_money(cap * 1000)} a month with this plan's hires)."
    for e in extra:
        if e.kind == "max_new_hires" and plan.hires > e.value:
            return f"This option hires {plan.hires}, but the board was limited to {int(e.value)} new hire{'s' if e.value != 1 else ''} for this decision."
        if e.kind == "cap_total_spend_increase":
            inc = sum(plan.spend[c.id] - c.current for c in p.channels)
            if inc > e.value + 1e-6:
                return f"This option adds {fmt_money(inc * 1000)} a month of spend; the limit set for this decision is {fmt_money(e.value * 1000)}."
    return "This option breaks one of the plan's hard limits in the worst simulated months (cash floor or capacity). Ask the board again; if it repeats, lower the floor or the size of the change."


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
    chance = None
    if include_optimum:
        optimum, chance = solve_robust(p, extra, draws)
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
            plan.spend[c.id] = jround(plan.spend[c.id] / p.spendStep) * p.spendStep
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
        # Cash-saving moves stay allowed when the business alone is heading below its floor (see no_worse_than_today),
        # provided they don't cause a breach of their own in more than 10% of simulations.
        feasible = fixed.feasible or (not is_opt and not _breaks_extra(p, plan, extra) and no_worse_than_today(p, plan) and ev["floor_breach_prob"] <= MAX_BREACH)
        out_options.append(
            {
                "option_id": s["option_id"],
                "title": s["title"],
                "summary": s["summary"],
                "proposed_by": s["proposed_by"],
                "plan": plan_dict(plan),
                "_plan": plan,
                "feasible": feasible,
                "infeasible_reason": None if feasible else why_infeasible(p, plan, extra),
                "solve": {"status": fixed.status, "objective": fixed.objective, "runtime_ms": fixed.runtime_ms, "shadow": shadow, "binding": binding},
                "levers": describe_levers(p, plan),
                # Channels this option starts from zero: their curves are priors, not evidence.
                "untested_channels": [c.label for c in p.channels if c.current <= 0 and plan.spend[c.id] > 0],
                **ev,
            }
        )

    # Rank feasible options by median uplift
    out_options.sort(key=lambda o: (-int(o["feasible"]), -o["uplift"]["p50"]))

    # The chance check ran on the unrounded optimum; report it for the plan actually returned.
    if chance:
        shown = next((o for o in out_options if o["option_id"] == "opt-optimal"), None)
        if shown is not None:
            chance = {**chance, "breach": shown["floor_breach_prob"], "met": shown["floor_breach_prob"] <= MAX_BREACH}

    # Frontier (epsilon-constraint): Protect Cash / Balanced / Push Growth
    frontier = []
    if optimum is not None and optimum.feasible:
        base_solve = solve_program(p, {"kind": "fixed", "plan": base}, extra)
        robust = extra + ([Extra("stress", chance["stress_z"])] if chance and chance["stress_z"] else [])
        # Protect Cash: self-funded — no net increase in monthly spend and no new hires.
        protect = solve_program(p, {"kind": "optimize"}, robust + [Extra("cap_total_spend_increase", 0), Extra("max_new_hires", 0)])
        growth = solve_program(p, {"kind": "growth"}, robust + [Extra("objective_floor", base_solve.objective + 0.8 * (optimum.objective - base_solve.objective))])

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

    # Tornado: each parameter moved across its own prior P10–P90 range (wider prior → wider bar)
    lead = next((o for o in out_options if o["feasible"]), out_options[0] if out_options else None)
    pd = point_draw(p)
    ref = simulate_point(lead["_plan"], p, pd)["gp"] if lead else 0.0

    def swing(label, what):
        z = Z80 * prior_sigma(p, what)
        lo = simulate_point(lead["_plan"], p, pd.scaled(what, math.exp(-z)))["gp"] - ref
        hi = simulate_point(lead["_plan"], p, pd.scaled(what, math.exp(z)))["gp"] - ref
        return {"param": label, "low": lo * 1000, "high": hi * 1000}

    tornado = [] if lead is None else sorted(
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
        "optimum_option_id": "opt-optimal" if optimum is not None and optimum.feasible else (out_options[0]["option_id"] if out_options else None),
        "frontier": frontier,
        "tornado": tornado,
        "baseline_gp_12m": sum((m.get("revenue") or 0) - (m.get("direct_cost") or 0) for m in company["months"][-12:]),
        "chance_constraint": chance,
        "test_plan": test_plan(p, draws, company),
        "calibration": company.get("calibration"),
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
            + [{"id": e.kind, "value": e.value, "kind": "hard"} for e in extra]
            + ([{"id": "cash_floor_chance", "expr": f"P(cash_balance[t] >= {p.floor * 1000:g} for all t) >= {1 - MAX_BREACH:.0%}", "kind": "chance", "stress_z": chance["stress_z"], "met": chance["met"]}] if chance else []),
            "uncertainty": {"method": "monte_carlo", "draws": DRAWS, "seed": SEED, "widened": sorted(widen_set)},
        },
    }


def public_option(o: dict) -> dict:
    """An option without internal fields, safe to store and send."""
    return {k: v for k, v in o.items() if not k.startswith("_")}


__all__ = ["SEED", "DRAWS", "CHANNELS", "quantify", "describe_levers", "plan_from_levers", "public_option", "est", "make_draws", "rng_for", "solve_robust"]
