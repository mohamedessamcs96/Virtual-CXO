"""
Decision classes beyond the budget allocator, each a small operations-research model run on the same
seeded Monte Carlo (PCG64, 10,000 draws) and the same cash-floor chance constraint (≤ 10% breach).

new_location: opening a second branch or location.
    Monthly cash-flow model with demand ramp, capacity cap, fixed costs, set-up overruns and
    cannibalisation of the existing business. Options are compared on net cash over 36 months:
      open now · open a smaller format · run a pilot first and open only if it clears break-even.
    The pilot is a real option, valued by simulation: the pilot reveals demand with some noise, the
    rule opens only where the revealed demand clears break-even, and the value of waiting is the
    losses it avoids minus the pilot's cost and the months of profit it delays.

pricing: changing a price.
    Linear demand calibrated at today's price, q(p) = q0 · (1 + e · (p / p0 − 1)), floored at zero and
    capped by capacity, so e is the price elasticity at today's price and the best price is interior
    (a constant-elasticity curve sends every low-cost product to the bottom of the grid). The
    elasticity e has a prior that depends on the sector (rides and delivery around −1.6, clinics and
    payment fees around −0.6, −1.0 where we know nothing better), sd 0.5. A past price change, when
    the CEO gives one, updates it by a normal–normal Bayesian update whose observation sd comes from
    the data, not a constant: with monthly volume noise s and a price step of |ln(p1/p0)|, the arc
    elasticity is uncertain by about √2·s / |ln(p1/p0)|. A 10% price change against 8% monthly noise
    is weak evidence (sd ≈ 1.2) and moves the estimate only a little; the validation run showed that a
    fixed sd of 0.5 let one quiet month turn a losing price rise into "Recommended". The price is
    chosen by sample average approximation on a grid fine enough (about 1% of today's price) to land
    between whole pounds. A "safer" price is the best one that beats today's in at least 80% of draws.

Money is in currency units throughout.
"""

from __future__ import annotations

import math
import time

import numpy as np

from ..lib.company import complete
from ..lib.fmt import fmt_money, jround
from .quantify import DRAWS, SEED, est

MAX_BREACH = 0.10
ANNUAL_DISCOUNT = 0.22


def _company_cash(c: dict) -> dict:
    months = [m for m in c.get("months") or [] if complete(m)]
    last3 = months[-3:]
    n = max(1, len(last3))
    rev = sum(m["revenue"] for m in last3) / n
    cost = sum(m["direct_cost"] + m["opex"] for m in last3) / n
    gm = 1 - sum(m["direct_cost"] for m in last3) / max(1, sum(m["revenue"] for m in last3))
    cash0 = next((m["cash"] for m in reversed(c.get("months") or []) if m.get("cash") is not None), 0)
    return {"rev": rev, "cost": max(1.0, cost), "net": rev - cost, "gm": max(0.05, gm), "cash0": cash0, "floor": (c.get("objective") or {}).get("cash_floor") or 0}


def _prov(pid: str, oid: str, ref: str, label: str) -> dict:
    return {"kind": "simulation", "ref": f"{pid}.{oid}.{ref}", "label": label, "detail": f"{DRAWS:,} Monte Carlo draws · seed {SEED}"}


def _option(pid, oid, title, summary, uplift, cash_paths, co, invest, levers, horizon_label, extra=None) -> dict:
    """Shape an option like the budget allocator's, so ranking, tiers and the package view all work."""
    # Only breaches this option causes count: months where the business without it stays above the floor.
    t = np.arange(1, cash_paths.shape[1] + 1)
    base = co["cash0"] + co["net"] * t
    ok = base >= co["floor"]
    breach = float(np.mean(((cash_paths < co["floor"]) & ok[None, :]).any(axis=1)))
    m12 = min(12, cash_paths.shape[1]) - 1
    runway = (cash_paths[:, m12] - (co["cash0"] + co["net"] * (m12 + 1))) / co["cost"]
    feasible = breach <= MAX_BREACH
    return {
        "option_id": oid,
        "title": title,
        "summary": summary,
        "proposed_by": ["quant"],
        "uplift": est(uplift, "EGP", _prov(pid, oid, "uplift", f"Net cash gain {horizon_label} vs not doing it")),
        "runway_delta": est(runway, "months", _prov(pid, oid, "runway_delta", "Change in cash cover at month 12 (months of total cost)")),
        "roi": est(uplift / invest, "ratio", _prov(pid, oid, "roi", "Net gain ÷ money put in")) if invest > 1 else None,
        "p_positive": float(np.mean(uplift > 0)),
        "floor_breach_prob": breach,
        "incremental_cost": float(invest),
        "feasible": feasible,
        "infeasible_reason": None if feasible else f"Cash falls below the floor in {round(breach * 100)}% of simulations (limit 10%).",
        "solve": {"status": "optimal", "binding": [] if feasible else ["cash_floor"], "shadow": {}},
        "levers": levers,
        **(extra or {}),
    }


def _bands(paths: np.ndarray, every: int = 1) -> list[dict]:
    q = np.percentile(paths, [10, 50, 90], axis=0)
    return [{"x": t + 1, "p10": float(q[0, t]), "p50": float(q[1, t]), "p90": float(q[2, t])} for t in range(0, paths.shape[1], every)]


# ---------------------------------------------------------------------------
# New location
# ---------------------------------------------------------------------------

LOCATION_INPUTS = {
    "setup_cost": "Set-up cost (fit-out, equipment, deposit)",
    "fixed_monthly": "Monthly fixed costs of the new place (rent, staff, utilities)",
    "price": "Average monthly revenue per customer",
    "customers": "Customers per month once it's established",
}


def quantify_location(inputs: dict, company: dict, session_id: str, widen: bool = False) -> dict:
    started = time.perf_counter()
    pid = f"prog_{session_id}_loc"
    co = _company_cash(company)
    H = 36
    S, F, P, N = (float(inputs[k]) for k in ("setup_cost", "fixed_monthly", "price", "customers"))
    R = float(inputs.get("ramp_months") or 6)
    v = float(inputs.get("variable_cost_pct") if inputs.get("variable_cost_pct") is not None else 10) / 100
    cap = float(inputs.get("capacity") or N * 1.5)
    kappa = float(inputs.get("cannibal_pct") if inputs.get("cannibal_pct") is not None else 5) / 100
    pilot_m = 3
    pilot_cost = float(inputs.get("pilot_cost") or 0.1 * S)
    sd = 0.35 * (1.5 if widen else 1)

    g = np.random.default_rng(SEED)
    n = DRAWS
    D = np.exp(sd * g.standard_normal(n) - sd**2 / 2)  # demand multiplier, mean 1
    Rr = np.maximum(1, R * np.exp(0.25 * g.standard_normal(n)))
    Fd = F * np.exp(0.08 * g.standard_normal(n))
    Sd = S * np.exp(0.05 + 0.12 * g.standard_normal(n))  # overruns: skewed upward
    Kd = kappa * np.exp(0.5 * g.standard_normal(n))
    seen = D * np.exp(0.15 * g.standard_normal(n))  # what a pilot reveals about demand
    t = np.arange(1, H + 1)
    disc = (1 + ANNUAL_DISCOUNT) ** (-t / 12)

    def flows(scale_s=1.0, scale_f=1.0, scale_cap=1.0, start=np.zeros(n), open_mask=np.ones(n, bool), pilot=0.0):
        """Monthly net cash from the branch (draws × months). Month index is from today."""
        months_open = t[None, :] - start[:, None]
        on = (months_open >= 1) & open_mask[:, None]
        cust = np.minimum(cap * scale_cap, N * D)[:, None] * np.minimum(1, np.maximum(months_open, 0) / Rr[:, None])
        net = cust * P * (1 - v) - (Fd * scale_f)[:, None] - (Kd * co["rev"] * co["gm"])[:, None]
        cf = np.where(on, net, 0.0)
        setup_at = np.clip(start.astype(int), 0, H - 1)
        cf[np.arange(n), setup_at] -= np.where(open_mask, Sd * scale_s, 0)
        if pilot:
            cf[:, 0] -= pilot
        return cf

    unit_margin = P * (1 - v)

    specs = []
    scale = {"loc-open": (1.0, 1.0), "loc-small": (0.65, 0.6), "loc-pilot": (1.0, 1.0)}  # (fixed costs, capacity)
    now = flows()
    specs.append(("loc-open", "Open now as planned", f"Set up for {fmt_money(S)} and run at {fmt_money(F)} a month in fixed costs.", now, S))
    small = flows(0.6, 0.65, 0.6)
    specs.append(("loc-small", "Open a smaller format", f"About 60% of the set-up, 65% of the fixed costs ({fmt_money(0.65 * F)} a month) and 60% of the capacity.", small, 0.6 * S))
    # Real option: pilot for three months, then open only where the revealed demand clears break-even.
    go = np.minimum(cap, N * seen) * unit_margin > (F + kappa * co["rev"] * co["gm"]) * 1.1
    pil = flows(start=np.full(n, pilot_m), open_mask=go, pilot=pilot_cost)
    specs.append(("loc-pilot", "Pilot for 3 months, then decide", f"Spend {fmt_money(pilot_cost)} testing demand first (a pop-up, partner space or pre-sales). Open only if the pilot shows enough customers to clear break-even.", pil, pilot_cost + float(np.mean(go)) * S))

    options = []
    paths = {}
    for oid, title, summary, cf, invest in specs:
        uplift = cf.sum(axis=1)
        cash = co["cash0"] + co["net"] * t[None, :] + np.cumsum(cf, axis=1)
        npv = (cf * disc[None, :]).sum(axis=1)
        cum = np.cumsum(cf, axis=1)
        paid = cum[:, -1] >= 0
        # Payback: the month after the last month the cumulative cash is still negative.
        neg = cum < 0
        last_neg = np.where(neg.any(axis=1), H - np.argmax(neg[:, ::-1], axis=1), 0)
        after = np.where(paid, last_neg + 1, H + 1)
        extra = {
            "npv": est(npv, "EGP", _prov(pid, oid, "npv", f"Net present value over {H} months at {int(ANNUAL_DISCOUNT * 100)}% a year")),
            "p_payback": float(np.mean(paid)),
            "payback_p50": int(np.median(after[paid])) if np.mean(paid) >= 0.5 else None,
        }
        if oid == "loc-pilot":
            extra["p_go"] = float(np.mean(go))
        sf, scap = scale[oid]
        extra["fixed_monthly"] = F * sf
        extra["breakeven"] = (F * sf + kappa * co["rev"] * co["gm"]) / max(1e-9, unit_margin)
        extra["capacity"] = cap * scap
        levers = [{"lever_id": "location.setup", "label": "Set-up", "delta": fmt_money(invest if oid != "loc-pilot" else pilot_cost)}]
        options.append(_option(pid, oid, title, summary, uplift, cash, co, invest, levers, f"over {H} months", extra))
        paths[oid] = cum

    options.sort(key=lambda o: (-int(o["feasible"]), -o["uplift"]["p50"]))
    lead = options[0]

    def swing(label, **kw):
        base_args = dict(D=1.0, R=R, F=F, S=S, K=kappa)
        lo, hi = dict(base_args), dict(base_args)
        k, (a, b) = next(iter(kw.items()))
        lo[k], hi[k] = a, b

        def point(a_):
            m = np.arange(1, H + 1)
            cust = min(cap, N * a_["D"]) * np.minimum(1, m / a_["R"])
            cf = cust * P * (1 - v) - a_["F"] - a_["K"] * co["rev"] * co["gm"]
            return float(cf.sum() - a_["S"])

        ref = point(base_args)
        return {"param": label, "low": point(lo) - ref, "high": point(hi) - ref}

    z = 1.2816
    tornado = sorted(
        [
            swing("Customers per month", D=(math.exp(-z * sd), math.exp(z * sd))),
            swing("Months to fill up", R=(R * math.exp(z * 0.25), R * math.exp(-z * 0.25))),
            swing("Monthly fixed costs", F=(F * math.exp(z * 0.08), F * math.exp(-z * 0.08))),
            swing("Set-up cost", S=(S * math.exp(0.05 + z * 0.12), S * math.exp(0.05 - z * 0.12))),
            swing("Customers lost by the current branch", K=(kappa * math.exp(z * 0.5), kappa * math.exp(-z * 0.5))),
        ],
        key=lambda x: -abs(x["high"] - x["low"]),
    )
    analysis = {
        "title": "How the new location pays back",
        "rows": [
            ["Customers needed each month to break even", f"{math.ceil(lead['breakeven']):,}"],
            ["Customers you expect once established", f"{min(N, lead['capacity']):,.0f}" + (f" (capacity {lead['capacity']:,.0f})" if inputs.get("capacity") or lead["option_id"] == "loc-small" else "")],
            ["Chance it has paid back its set-up within 36 months", f"{round(lead['p_payback'] * 100)}%"],
            ["Typical payback month", f"month {lead['payback_p50']}" if lead.get("payback_p50") else "not within 36 months"],
            ["Net present value of the leading option", fmt_money(lead["npv"]["p50"], sign=True)],
            ["Worst 10% of outcomes, net cash over 36 months", fmt_money(lead["uplift"]["p10"], sign=True)],
        ]
        + ([["Chance the pilot says go", f"{round(next(o for o in options if o['option_id'] == 'loc-pilot')['p_go'] * 100)}%"]]),
        "chart": {"kind": "band", "title": f"Cumulative cash from the branch: {lead['title'].lower()}", "x_label": "Month", "y_label": "Cumulative net cash", "points": _bands(paths[lead["option_id"]])},
    }
    return {
        "decision_class": "new_location",
        "horizon_label": f"over {H} months",
        "horizon_months": H,
        "program_id": pid,
        "options": options,
        "frontier": [],
        "tornado": tornado,
        "analysis": analysis,
        "chance_constraint": {"target": 1 - MAX_BREACH, "breach": lead["floor_breach_prob"], "met": lead["floor_breach_prob"] <= MAX_BREACH, "stress_z": 0},
        "solver": {"name": "Monte Carlo cash-flow model + real-option rule", "gap_pct": 0, "seed": SEED, "draws": DRAWS, "runtime_ms": jround((time.perf_counter() - started) * 1000), "variables": 0, "constraints": 0},
        "program_object": {
            "program_id": pid,
            "class": "new_location",
            "horizon": {"periods": H, "unit": "month"},
            "objective": {"sense": "maximize", "terms": [{"metric": "net_cash", "discount_rate_annual": ANNUAL_DISCOUNT}]},
            "model": "customers[t] = min(capacity, N·D) · min(1, t/ramp); cash[t] = customers·price·(1−v) − fixed − cannibalisation; set-up at opening",
            "inputs": {k: inputs.get(k) for k in ("setup_cost", "fixed_monthly", "price", "customers", "ramp_months", "variable_cost_pct", "capacity", "cannibal_pct", "pilot_cost")},
            "uncertainty": {"demand_sd": sd, "ramp_sd": 0.25, "fixed_sd": 0.08, "setup": "lognormal, +5% skew, sd 0.12", "cannibal_sd": 0.5, "pilot_signal_sd": 0.15, "draws": DRAWS, "seed": SEED},
            "constraints": [{"id": "cash_floor_chance", "expr": f"P(cash[t] >= {co['floor']:g} for all t) >= 90%", "kind": "chance"}],
            "pilot_rule": "open if min(capacity, N·demand seen) · price · (1−v) > 1.1 × (fixed + cannibalisation)",
        },
    }


# ---------------------------------------------------------------------------
# Pricing
# ---------------------------------------------------------------------------

PRICING_INPUTS = {
    "price": "Current price",
    "units": "Units sold per month at that price",
}
ELASTICITY_PRIOR = (-1.0, 0.5)
# Sector starting points for price elasticity at today's price (sd 0.5 each). Matched on keywords so
# both the onboarding list ("Logistics & transport") and free-text sectors ("ride-hailing") resolve.
SECTOR_ELASTICITY = (
    (("transport", "logistics", "ride", "delivery", "bus", "mobility"), -1.6, "transport and delivery"),
    (("e-commerce", "ecommerce", "grocery", "online store"), -1.4, "online retail"),
    (("restaurant", "café", "cafe", "tourism", "hospitality", "hotel"), -1.3, "restaurants and hospitality"),
    (("distribution", "wholesale", "trading"), -1.3, "distribution and wholesale"),
    (("retail", "real estate", "property", "classified"), -1.2, "retail and property listings"),
    (("construction", "contracting", "manufacturing"), -1.0, "manufacturing and contracting"),
    (("professional", "agency", "consult"), -0.8, "professional services"),
    (("software", "saas", "education", "training", "school"), -0.7, "software and education"),
    (("clinic", "health", "financ", "payment", "fintech", "insurance"), -0.6, "healthcare and financial services"),
)


def elasticity_prior(company: dict) -> tuple[float, float, str]:
    """Sector starting point for price elasticity: (mean, sd, plain-words label)."""
    ind = ((company.get("profile") or {}).get("industry") or "").lower()
    for keys, mu, label in SECTOR_ELASTICITY:
        if any(k in ind for k in keys):
            return mu, ELASTICITY_PRIOR[1], label
    return ELASTICITY_PRIOR[0], ELASTICITY_PRIOR[1], "businesses in general"


def volume_noise(company: dict) -> float:
    """Typical month-to-month wobble in volume, from revenue: sd of log changes / √2, bounded 4–25%."""
    rev = [m["revenue"] for m in (company.get("months") or []) if complete(m) and m["revenue"] > 0][-13:]
    if len(rev) < 5:
        return 0.08
    d = np.diff(np.log(rev))
    return float(min(0.25, max(0.04, np.std(d, ddof=1) / math.sqrt(2))))


def price_step(p0: float) -> float:
    """Grid step about 1% of today's price, on a nice number, so the best price can fall between whole units."""
    for s in (0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 25, 50, 100, 250, 500):
        if s >= p0 * 0.01:
            return s
    return 1000


def fmt_price(p: float, currency: str = "EGP") -> str:
    """Prices keep their decimals (EGP 8.18), unlike money totals."""
    if abs(p) >= 1000:
        return fmt_money(p, currency)
    return f"{currency} {p:,.2f}".rstrip("0").rstrip(".")


def quantify_pricing(inputs: dict, company: dict, session_id: str, horizon: int = 12, widen: bool = False) -> dict:
    started = time.perf_counter()
    pid = f"prog_{session_id}_price"
    co = _company_cash(company)
    p0, q0 = float(inputs["price"]), float(inputs["units"])
    c_unit = float(inputs["unit_cost"]) if inputs.get("unit_cost") is not None else p0 * (1 - co["gm"])
    cap = float(inputs["capacity"]) if inputs.get("capacity") else None

    mu, sd, sector = elasticity_prior(company)
    prior_mu = mu
    source = f"industry prior for {sector} ({prior_mu:.1f})".replace("-", "−")
    noise = volume_noise(company)
    obs = None
    p1, q1 = inputs.get("past_price"), inputs.get("past_units")
    if p1 and q1 and float(p1) > 0 and abs(math.log(float(p1) / p0)) > 0.02:
        # Arc elasticity between the two observed points, trusted only as far as the step size and
        # the business's own month-to-month noise allow.
        e_obs = max(-4.0, min(-0.1, ((float(q1) - q0) / ((float(q1) + q0) / 2)) / ((float(p1) - p0) / ((float(p1) + p0) / 2))))
        obs_sd = max(0.5, math.sqrt(2) * noise / abs(math.log(float(p1) / p0)))
        prec = 1 / sd**2 + 1 / obs_sd**2
        weight = (1 / obs_sd**2) / prec
        mu = (mu / sd**2 + e_obs / obs_sd**2) / prec
        sd = math.sqrt(1 / prec)
        obs = {"seen": round(e_obs, 3), "sd": round(obs_sd, 3), "weight": round(weight, 3), "noise": round(noise, 3)}
        source = (f"your past price change ({fmt_price(float(p1))} → {fmt_price(p0)}, seen {e_obs:.2f}) weighted {weight * 100:.0f}% against the "
                  f"industry prior for {sector} ({prior_mu:.1f}); monthly volume moves about {noise * 100:.0f}% on its own, so one change is limited evidence").replace("-", "−")
    sd *= 1.5 if widen else 1

    g = np.random.default_rng(SEED)
    n = DRAWS
    e = np.clip(mu + sd * g.standard_normal(n), -4.0, -0.2)
    base_noise = np.exp(noise * g.standard_normal(n))  # month-to-month volume noise, from this business's own history

    step = price_step(p0)
    grid = np.unique(np.round(np.arange(0.7 * p0, 1.6 * p0 + step / 2, step) / step) * step)
    grid = grid[grid > c_unit]

    def volume(p):
        q = np.maximum(0, q0 * (1 + e * (p / p0 - 1))) * base_noise
        return np.minimum(q, cap) if cap else q

    def profit(p):
        return (p - c_unit) * volume(p)

    base = profit(p0)
    table = np.vstack([profit(p) - base for p in grid])  # grid × draws, monthly profit gain
    mean_gain = table.mean(axis=1)
    p_star = float(grid[int(np.argmax(mean_gain))])
    beats = (table > 0).mean(axis=1)
    safe_ok = [(float(pp), m) for pp, m, b in zip(grid, mean_gain, beats) if b >= 0.8 and m > 0]
    p_safe = max(safe_ok, key=lambda x: x[1])[0] if safe_ok else None

    cands = [("price-opt", f"Move to {fmt_price(p_star)}", "The price with the highest expected profit across all simulated customer responses (sample average approximation).", p_star)]
    if p_safe and abs(p_safe - p_star) >= step:
        cands.append(("price-safe", f"Move to {fmt_price(p_safe)} (safer)", "The best price that beats today's in at least 80% of simulations.", p_safe))
    for oid, f in (("price-up10", 1.10), ("price-down10", 0.90)):
        pp = round(p0 * f / step) * step
        if all(abs(pp - x[3]) >= step for x in cands):
            cands.append((oid, f"{'Raise' if f > 1 else 'Cut'} the price 10% to {fmt_price(pp)}", "A simple step for comparison.", pp))

    t = np.arange(1, horizon + 1)
    options = []
    for oid, title, summary, pp in cands:
        gain_m = profit(pp) - base
        uplift = gain_m * horizon
        cash = co["cash0"] + co["net"] * t[None, :] + np.cumsum(np.repeat(gain_m[:, None], horizon, axis=1), axis=1)
        vol = volume(pp)
        levers = [{"lever_id": "price.list", "label": "Price", "delta": f"{fmt_price(p0)} → {fmt_price(pp)}"}]
        extra = {"price": pp, "volume_p50": float(np.median(vol)), "at_capacity": float(np.mean(vol >= cap * 0.999)) if cap else 0.0}
        options.append(_option(pid, oid, title, summary, uplift, cash, co, 0, levers, f"over {horizon} months", extra))
    options.sort(key=lambda o: (-int(o["feasible"]), -o["uplift"]["p50"]))
    lead = options[0]

    q10, q50, q90 = np.percentile(table * horizon, [10, 50, 90], axis=1)
    every = max(1, len(grid) // 40)
    points = [{"x": float(grid[i]), "p10": float(q10[i]), "p50": float(q50[i]), "p90": float(q90[i])} for i in range(0, len(grid), every)]

    def swing(label, lo_e, hi_e):
        def pt(ee):
            vq = max(0.0, q0 * (1 + ee * (lead["price"] / p0 - 1)))
            vq = min(vq, cap) if cap else vq
            return ((lead["price"] - c_unit) * vq - (p0 - c_unit) * q0) * horizon
        ref = pt(mu)
        return {"param": label, "low": pt(lo_e) - ref, "high": pt(hi_e) - ref}

    z = 1.2816
    tornado = [swing("How strongly customers react to price (elasticity)", max(-4, mu - z * sd), min(-0.2, mu + z * sd))]
    analysis = {
        "title": "How customers are expected to react",
        "rows": [
            ["Price elasticity used", f"{mu:.2f} (80% range {max(-4, mu - z * sd):.2f} to {min(-0.2, mu + z * sd):.2f})"],
            ["Where it comes from", source],
            ["Cost per unit", fmt_money(c_unit)],
            ["Units per month at the recommended price (median)", f"{lead['volume_p50']:,.0f}" + (f" of {cap:,.0f} capacity" if cap else "")],
            ["Expected units at today's price", f"{q0:,.0f}"],
        ],
        "chart": {"kind": "band", "title": f"Profit gain over {horizon} months at each price", "x_label": "Price", "y_label": "Profit gain vs today", "points": points, "mark": p0},
    }
    return {
        "decision_class": "pricing",
        "horizon_label": f"over {horizon} months",
        "horizon_months": horizon,
        "program_id": pid,
        "options": options,
        "frontier": [],
        "tornado": tornado,
        "analysis": analysis,
        "chance_constraint": {"target": 1 - MAX_BREACH, "breach": lead["floor_breach_prob"], "met": lead["floor_breach_prob"] <= MAX_BREACH, "stress_z": 0},
        "solver": {"name": "Sample average approximation over a price grid", "gap_pct": 0, "seed": SEED, "draws": DRAWS, "runtime_ms": jround((time.perf_counter() - started) * 1000), "variables": int(len(grid)), "constraints": 1 if cap else 0},
        "program_object": {
            "program_id": pid,
            "class": "pricing",
            "horizon": {"periods": horizon, "unit": "month"},
            "objective": {"sense": "maximize", "terms": [{"metric": "E[(p − c) · q(p)]", "method": "sample average approximation"}]},
            "demand": f"q(p) = max(0, {q0:g} · (1 + e · (p / {p0:g} − 1)))" + (f", capped at {cap:g}" if cap else ""),
            "elasticity": {"mean": round(mu, 3), "sd": round(sd, 3), "source": source, "bounds": [-4, -0.2], "prior": {"mean": prior_mu, "sector": sector}, "observation": obs},
            "price_today": p0,
            "grid": {"from": float(grid[0]), "to": float(grid[-1]), "step": step, "points": int(len(grid))},
            "uncertainty": {"draws": DRAWS, "seed": SEED, "volume_noise_sd": round(noise, 3)},
        },
    }


def missing_for(decision_class: str, inputs: dict | None) -> list[str]:
    need = LOCATION_INPUTS if decision_class == "new_location" else PRICING_INPUTS if decision_class == "pricing" else {}
    inputs = inputs or {}
    return [label for key, label in need.items() if inputs.get(key) in (None, "") or float(inputs.get(key) or 0) <= 0]
