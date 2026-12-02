"""
Program compiler + HiGHS solve for multi-period budget allocation:
 - concave Hill response linearised into S segments (no binaries needed: slopes decrease)
 - adstock carryover a_t = x + λ a_{t-1}
 - integer hires with a ramp profile (binary steps h_1 ≥ h_2 ≥ h_3)
 - cash floor in every period (hard), outbound absorption capacity (hard)
Integer hires make it a MILP. Shadow prices come from an LP re-solve at the optimal integer.
"""

from __future__ import annotations

import math
import os
import re
import tempfile
import time
from dataclasses import dataclass

import threading
from importlib.metadata import version

import highspy

from .model import ModelParams, Plan, hill_scalar, rep_phi

SOLVER_NAME = f"HiGHS {version('highspy')}"
_local = threading.local()
SEGMENTS = 10


@dataclass
class HighsResult:
    status: str
    objective: float
    columns: dict[str, float]
    rows: list[dict]  # {name, primal, dual}


def _quiet_highs() -> "highspy.Highs":
    """A Highs instance without its startup banner (printed to fd 1 before options can be set)."""
    import sys

    sys.stdout.flush()
    saved = os.dup(1)
    devnull = os.open(os.devnull, os.O_WRONLY)
    try:
        os.dup2(devnull, 1)
        h = highspy.Highs()
    finally:
        os.dup2(saved, 1)
        os.close(devnull)
        os.close(saved)
    h.setOptionValue("output_flag", False)
    return h


def run_lp(lp: str, options: dict | None = None) -> HighsResult:
    """Solve a model written in CPLEX LP format (the same text the TypeScript version produced)."""
    # One solver per thread, reused: HiGHS prints a banner each time an instance is created.
    h = getattr(_local, "highs", None)
    if h is None:
        h = _local.highs = _quiet_highs()
    h.clearModel()
    h.clearSolver()
    opts = {"mip_rel_gap": 1e-4, "time_limit": 1e9, **(options or {})}
    with tempfile.NamedTemporaryFile("w", suffix=".lp", delete=False) as f:
        f.write(lp)
        path = f.name
    try:
        h.readModel(path)
    finally:
        os.unlink(path)
    for k, v in opts.items():
        h.setOptionValue(k, v)
    h.run()
    status = h.modelStatusToString(h.getModelStatus())
    lp_model = h.getLp()
    sol = h.getSolution()
    cols = {}
    if sol.value_valid:
        cols = {name: float(val) for name, val in zip(lp_model.col_names_, sol.col_value)}
    rows = []
    if sol.value_valid:
        duals = list(sol.row_dual) if sol.dual_valid else [0.0] * len(lp_model.row_names_)
        rows = [{"name": n, "primal": float(pv), "dual": float(dv)} for n, pv, dv in zip(lp_model.row_names_, sol.row_value, duals)]
    return HighsResult(status, float(h.getInfo().objective_function_value), cols, rows)


@dataclass
class Extra:
    """An added hard constraint. Money values are kEGP per month."""

    kind: str  # cap_total_spend_increase | max_new_hires | min_meta_spend | protect_cash_end | objective_floor | stress (z, robust cash floor)
    value: float

    def as_dict(self):
        return {"kind": self.kind, "value": self.value}


@dataclass
class SolveResult:
    status: str
    feasible: bool
    objective: float
    plan: Plan
    cashPath: list[float]
    shadow: dict
    binding: list[str]
    runtime_ms: float
    lp: str
    variables: int
    constraints: int


def _fmt(n: float) -> str:
    if abs(n) < 1e-12:
        return "0"
    s = f"{n:.8f}".rstrip("0").rstrip(".")
    return "0" if s in ("-0", "") else s


def _segments(c) -> list[tuple[float, float]]:
    top = (c.ub / (1 - c.lam)) * 1.05
    pts = [top * (i / SEGMENTS) ** 1.6 for i in range(SEGMENTS + 1)]  # denser near zero
    out = []
    for i in range(1, len(pts)):
        A0, A = pts[i - 1], pts[i]
        g = (c.M * (hill_scalar(A, c.k, c.alpha) - hill_scalar(A0, c.k, c.alpha))) / (A - A0)
        out.append((A - A0, g))
    return out


def _pw(a: float, segs) -> float:
    """Piecewise value of the response, same approximation the LP uses."""
    rem, y = a, 0.0
    for width, slope in segs:
        w = min(rem, width)
        if w <= 0:
            break
        y += w * slope
        rem -= w
    return y


def _expr(terms: list[tuple[float, str]]) -> str:
    merged: dict[str, float] = {}
    for c, v in terms:
        merged[v] = merged.get(v, 0.0) + c
    parts = []
    for v, c in merged.items():
        if abs(c) <= 1e-12:
            continue
        parts.append(f"{'- ' if c < 0 else ('' if not parts else '+ ')}{_fmt(abs(c))} {v}")
    return " ".join(parts) or "0 X_meta"


def solve_program(p: ModelParams, mode: dict, extra: list[Extra] | None = None) -> SolveResult:
    """mode: {"kind": "optimize"} | {"kind": "fixed", "plan": Plan} | {"kind": "growth"}"""
    extra = extra or []
    T = p.horizon
    segs = {c.id: _segments(c) for c in p.channels}
    y_base = {c.id: _pw(c.current / (1 - c.lam), segs[c.id]) for c in p.channels}
    X = lambda cid: f"X_{cid}"  # noqa: E731
    A = lambda cid, t: f"a_{cid}_{t}"  # noqa: E731
    W = lambda cid, t, s: f"w_{cid}_{t}_{s}"  # noqa: E731
    disc = lambda t: p.monthlyDiscount**t  # noqa: E731
    # Each additional rep works a thinner lead pool: hire i contributes gp·decay^(i-1).
    HIRES = [f"h_{i + 1}" for i in range(p.rep.maxHires)]

    def h_coef(t, i):
        return p.rep.gpPerMonth * p.rep.decay**i * float(rep_phi(t, p.rep)) - p.rep.cost - (p.rep.hireCost if t == 1 else 0)

    obj_terms: list[tuple[float, str]] = []
    growth_terms: list[tuple[float, str]] = []
    for c in p.channels:
        for t in range(1, T + 1):
            obj_terms.append((-disc(t), X(c.id)))
            for i, (_, slope) in enumerate(segs[c.id]):
                obj_terms.append((disc(t) * slope, W(c.id, t, i)))
                growth_terms.append((slope, W(c.id, t, i)))
    for t in range(1, T + 1):
        for i, h in enumerate(HIRES):
            obj_terms.append((disc(t) * h_coef(t, i), h))
            growth_terms.append((p.rep.gpPerMonth * p.rep.decay**i * float(rep_phi(t, p.rep)), h))

    # m (per channel) and mr scale the responses: 1 for the expected case, below 1 for the stress case
    ones = {c.id: 1.0 for c in p.channels}

    def cash_const(t, m=ones):
        k = 0.0
        for _ in range(1, t + 1):
            for c in p.channels:
                k += -m[c.id] * y_base[c.id] + c.current
            k += p.baseNet
        return k

    def cash_terms(t, m=ones, mr=1.0):
        terms = []
        for tau in range(1, t + 1):
            for c in p.channels:
                for i, (_, slope) in enumerate(segs[c.id]):
                    terms.append((m[c.id] * slope, W(c.id, tau, i)))
            for i, h in enumerate(HIRES):
                terms.append((h_coef(tau, i) - (1 - mr) * p.rep.gpPerMonth * p.rep.decay**i * float(rep_phi(tau, p.rep)), h))
        for c in p.channels:
            terms.append((-t, X(c.id)))
        return terms

    rows: list[str] = []
    for c in p.channels:
        for t in range(1, T + 1):
            if t == 1:
                rows.append(f" ad_{c.id}_{t}: {_expr([(1, A(c.id, t)), (-1, X(c.id))])} = {_fmt(c.lam * (c.current / (1 - c.lam)))}")
            else:
                rows.append(f" ad_{c.id}_{t}: {_expr([(1, A(c.id, t)), (-1, X(c.id)), (-c.lam, A(c.id, t - 1))])} = 0")
            rows.append(f" sg_{c.id}_{t}: {_expr([(1, W(c.id, t, i)) for i in range(len(segs[c.id]))] + [(-1, A(c.id, t))])} = 0")
    for t in range(1, T + 1):
        rows.append(f" cash_{t}: {_expr(cash_terms(t))} >= {_fmt(p.floor - p.cash0 - cash_const(t))}")
    # Robust counterpart: the floor must also hold when every response comes in z prior standard deviations
    # low. A change that adds a risky response pays for its own uncertainty; doing nothing carries none.
    # Robust counterpart: the floor must also hold in a stress case. A change in a channel's response is
    # at risk both ways: added response comes in low (factor m = e^(−zσ)), and response given up by a cut
    # turns out bigger than thought (factor e^(+zσ)). u ≥ added, v ≥ given up (both ≥ 0) carry it, so
    # every change pays for its own uncertainty and doing nothing carries none.
    z = max([e.value for e in extra if e.kind == "stress"], default=0.0)
    U = lambda cid, t: f"u_{cid}_{t}"  # noqa: E731
    V = lambda cid, t: f"v_{cid}_{t}"  # noqa: E731
    if z > 0:
        lo_f = {c.id: 1 - math.exp(-z * c.sigmaM) for c in p.channels}
        hi_f = {c.id: math.exp(z * c.sigmaM) - 1 for c in p.channels}
        mr = math.exp(-z * p.rep.sigma)
        for c in p.channels:
            for t in range(1, T + 1):
                resp = [(slope, W(c.id, t, i)) for i, (_, slope) in enumerate(segs[c.id])]
                rows.append(f" ud_{c.id}_{t}: {_expr([(1, U(c.id, t))] + [(-k, v) for k, v in resp])} >= {_fmt(-y_base[c.id])}")
                rows.append(f" vd_{c.id}_{t}: {_expr([(1, V(c.id, t))] + resp)} >= {_fmt(y_base[c.id])}")
        for t in range(1, T + 1):
            downside = [(-lo_f[c.id], U(c.id, tau)) for tau in range(1, t + 1) for c in p.channels] + [(-hi_f[c.id], V(c.id, tau)) for tau in range(1, t + 1) for c in p.channels]
            rows.append(f" stress_{t}: {_expr(cash_terms(t, ones, mr) + downside)} >= {_fmt(p.floor - p.cash0 - cash_const(t))}")
    ob = p.channel("outbound")
    rows.append(f" absorb: {_expr([(1, 'X_outbound')] + [(-p.absorbPerRep, h) for h in HIRES])} <= {_fmt(ob.current + p.outboundAbsorb)}")
    for i in range(1, len(HIRES)):
        rows.append(f" order_{i + 1}: {_expr([(1, HIRES[i]), (-1, HIRES[i - 1])])} <= 0")

    for e in extra:
        if e.kind == "cap_total_spend_increase":
            rows.append(f" cap_spend: {_expr([(1, X(c.id)) for c in p.channels])} <= {_fmt(sum(c.current for c in p.channels) + e.value)}")
        if e.kind == "min_meta_spend":
            rows.append(f" min_meta: X_meta >= {_fmt(e.value)}")
        if e.kind == "objective_floor":
            rows.append(f" obj_floor: {_expr(obj_terms)} >= {_fmt(e.value)}")
        if e.kind == "protect_cash_end":
            rows.append(f" protect_cash: {_expr(cash_terms(T))} >= {_fmt(e.value - p.cash0 - cash_const(T))}")

    bounds: list[str] = []
    max_hires = min([p.rep.maxHires] + [int(e.value) for e in extra if e.kind == "max_new_hires"])
    for c in p.channels:
        if mode["kind"] == "fixed":
            bounds.append(f" {X(c.id)} = {_fmt(mode['plan'].spend[c.id])}")
        else:
            bounds.append(f" {_fmt(c.lb)} <= {X(c.id)} <= {_fmt(c.ub)}")
        for t in range(1, T + 1):
            bounds.append(f" {A(c.id, t)} >= 0")
            if z > 0:
                bounds.append(f" {U(c.id, t)} >= 0")
                bounds.append(f" {V(c.id, t)} >= 0")
            for i, (width, _) in enumerate(segs[c.id]):
                bounds.append(f" 0 <= {W(c.id, t, i)} <= {_fmt(width)}")

    def hire_bounds(n):
        if n is None:
            return [f" 0 <= {h} <= 1" if i < max_hires else f" {h} = 0" for i, h in enumerate(HIRES)]
        return [f" {h} = {1 if i < n else 0}" for i, h in enumerate(HIRES)]

    bounds += hire_bounds(mode["plan"].hires if mode["kind"] == "fixed" else None)

    obj_expr = _expr(obj_terms)
    objective = _expr(growth_terms) if mode["kind"] == "growth" else obj_expr
    lp = f"Maximize\n obj: {objective}\nSubject To\n" + "\n".join(rows) + "\nBounds\n" + "\n".join(bounds) + f"\nBinary\n {' '.join(HIRES)}\nEnd\n"

    started = time.perf_counter()
    r = run_lp(lp, {"mip_rel_gap": 1e-4, "time_limit": 20.0})
    feasible = r.status == "Optimal" or (r.status == "Time limit reached" and len(r.columns) > 0)
    variables = len(r.columns) or 4 + len(p.channels) * T * (1 + SEGMENTS)
    constraints = len(rows)
    empty_plan = mode["plan"] if mode["kind"] == "fixed" else Plan({"meta": 0, "google": 0, "outbound": 0}, 0)
    if not feasible:
        return SolveResult(r.status, False, math.nan, empty_plan, [], {"cash_floor": 0, "outbound_capacity": 0}, [], (time.perf_counter() - started) * 1000, lp, variables, constraints)

    col = lambda name: r.columns.get(name, 0.0)  # noqa: E731
    plan = Plan({"meta": col("X_meta"), "google": col("X_google"), "outbound": col("X_outbound")}, sum(int(math.floor(col(h) + 0.5)) for h in HIRES))

    # LP re-solve with the integer fixed, always on the profit objective → duals (shadow prices)
    fixed_bounds = [b for b in bounds if not re.search(r" h_\d", b)] + hire_bounds(plan.hires)
    lp_fixed = f"Maximize\n obj: {obj_expr}\nSubject To\n" + "\n".join(rows) + "\nBounds\n" + "\n".join(fixed_bounds) + "\nEnd\n"
    if mode["kind"] == "growth":
        lp_fixed = re.sub(r" (\S+) <= (X_\w+) <= \S+", lambda m: f" {m.group(2)} = {_fmt(plan.spend[m.group(2)[2:]])}", lp_fixed)
    rl = run_lp(lp_fixed)
    rows_out = rl.rows
    cash_rows = [x for x in rows_out if x["name"].startswith("cash_") or x["name"].startswith("stress_")]
    absorb_row = next((x for x in rows_out if x["name"] == "absorb"), None)
    binding = []
    if any(abs(x["dual"]) > 1e-7 for x in cash_rows):
        binding.append("cash_floor")
    if absorb_row and abs(absorb_row["dual"]) > 1e-7:
        binding.append("outbound_capacity")
    if any(x["name"] == "cap_spend" and abs(x["dual"]) > 1e-7 for x in rows_out):
        binding.append("cap_total_spend_increase")

    by_name = {x["name"]: x for x in rows_out}
    cash_path = [(by_name.get(f"cash_{t}", {}).get("primal", 0.0)) + p.cash0 + cash_const(t) for t in range(1, T + 1)]  # expected case

    return SolveResult(
        status=r.status,
        feasible=True,
        objective=rl.objective,
        plan=plan,
        cashPath=cash_path,
        shadow={"cash_floor": abs(sum(x["dual"] for x in cash_rows)), "outbound_capacity": abs(absorb_row["dual"]) if absorb_row else 0},
        binding=binding,
        runtime_ms=(time.perf_counter() - started) * 1000,
        lp=lp,
        variables=variables,
        constraints=constraints,
    )


