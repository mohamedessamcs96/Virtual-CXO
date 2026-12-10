"""
Growth and profit levers beyond ads and sales hires, and a goal-seek over all of them.

Ads and hires come from the response model (core.quant.model). This module adds five levers, each a plain
formula over the next 12 months with an uncertain parameter (drawn for the Monte Carlo, a point value for
the search):

  price         change today's price by d (−5%…+10%, the same ±10% a single past price change can vouch
                for). Volume moves by (1+d)^e, e = price elasticity from the sector prior.
  retention     a customer-retention programme (follow-up, loyalty, account care), levels 1–3. Each level
                costs 0.5% of monthly revenue a month; the revenue kept rises with diminishing returns to a
                sector-neutral 4% of revenue at level 3, after a 3-month ramp.
  distribution  new outlets, resellers or distribution partners, one at a time. Each costs 1.5% of monthly
                revenue a month plus a set-up of twice that; each adds about 3% of monthly revenue once
                mature (6-month ramp), the next one 15% less.
  supplier      renegotiate direct costs, aiming for 1–3% off. What is achievable is uncertain (about 2%);
                aiming higher than the room there is gains nothing more.
  overhead      trim non-marketing operating expense 2–6%. Cutting has a side effect: some revenue is lost
                (about a quarter of a percent of revenue per 1% cut).

These starting values are assumptions, not evidence; each answer lists them and they become the first
things to measure. Lever effects are added to the ad/hire plan's results (they act on different parts of
the business) and their monthly cash flows are added to its cash path for the floor check.

goal(company, "sales" | "profit", target) runs a greedy search: at each step take the move with the best
trade-off (for sales: most extra revenue per pound of profit given up, profit-raising moves first; for
profit: most extra profit), until the target is met. A second, "safe" search only takes moves that keep
profit from falling and cash above the floor.
"""

from __future__ import annotations

import numpy as np

from ..lib.fmt import jround
from ..quant.decisions import elasticity_prior
from ..quant.model import build_params, current_plan, incremental_cost, resolve_assumptions, simulate_plan, simulate_point
from ..quant.quantify import SEED, make_draws, quantile_sorted, rng_for

H = 12
PRIORS = {
    "retention": {"lift_max": 0.04, "sd": 0.5, "cost_pct": 0.005, "ramp": 3, "max_level": 3},
    "distribution": {"per_unit": 0.03, "sd": 0.5, "cost_pct": 0.015, "setup_mult": 2.0, "ramp": 6, "decay": 0.85, "max_level": 4},
    "supplier": {"room": 0.02, "sd": 0.5, "effort_pct": 0.001, "levels": (0.01, 0.02, 0.03)},
    "overhead": {"drag": 0.25, "sd": 0.5, "levels": (0.02, 0.04, 0.06)},
    "price": {"min": -0.05, "max": 0.10, "step": 0.01},
}
ZERO = {"price": 0.0, "retention": 0, "distribution": 0, "supplier": 0.0, "overhead": 0.0}


def _ramp_avg(r: float) -> float:
    return sum(min(1.0, t / r) for t in range(1, H + 1)) / H


def _monthly_ramp(r: float) -> np.ndarray:
    return np.array([min(1.0, t / r) for t in range(1, H + 1)])


class Business:
    """What the lever formulas need from the books: yearly revenue and direct cost, non-marketing overhead (kEGP)."""

    def __init__(self, company: dict, p):
        months = [m for m in company.get("months") or [] if m.get("revenue")][-12:]
        spend = sum((company.get("commercial") or {}).get(k) or 0 for k in ("spend_meta", "spend_google", "spend_outbound"))
        self.R = p.annualRevenue
        self.gm = p.grossMargin
        self.C = self.R * (1 - self.gm)
        opex_m = (sum(m.get("opex") or 0 for m in months) / max(1, len(months))) if months else 0
        self.overhead = max(0.0, (opex_m - spend) * 12 / 1000)
        mu, sd, label = elasticity_prior(company)
        self.e_mu, self.e_sd, self.e_label = mu, sd, label


def theta_draws(b: Business, n: int, rng) -> dict:
    lg = lambda sd: np.exp(sd * rng.standard_normal(n) - sd * sd / 2)  # noqa: E731  (mean 1)
    return {"e": np.minimum(-0.1, b.e_mu + b.e_sd * rng.standard_normal(n)),
            "ret": PRIORS["retention"]["lift_max"] * lg(PRIORS["retention"]["sd"]),
            "dist": PRIORS["distribution"]["per_unit"] * lg(PRIORS["distribution"]["sd"]),
            "room": PRIORS["supplier"]["room"] * lg(PRIORS["supplier"]["sd"]),
            "drag": PRIORS["overhead"]["drag"] * lg(PRIORS["overhead"]["sd"])}


def theta_point(b: Business) -> dict:
    return {"e": b.e_mu, "ret": PRIORS["retention"]["lift_max"], "dist": PRIORS["distribution"]["per_unit"],
            "room": PRIORS["supplier"]["room"], "drag": PRIORS["overhead"]["drag"]}


def lever_effects(b: Business, lv: dict, th: dict):
    """Extra revenue and extra profit over 12 months (kEGP) and the monthly cash flows (…, 12) of the five levers."""
    R, C, gm = b.R, b.C, b.gm
    P = PRIORS
    # price
    f = 1 + lv["price"]
    vol = f ** th["e"]
    rev_p = R * (f * vol - 1)
    gp_p = rev_p - C * (vol - 1)
    # retention
    k = lv["retention"]
    lift = th["ret"] * (1 - 0.5**k) / (1 - 0.5 ** P["retention"]["max_level"]) if k else 0 * th["ret"]
    ramp_r = _monthly_ramp(P["retention"]["ramp"])
    rev_r = R * lift * ramp_r.mean()
    cost_r = k * P["retention"]["cost_pct"] * R
    # distribution
    u = lv["distribution"]
    units = sum(P["distribution"]["decay"] ** i for i in range(u))
    ramp_d = _monthly_ramp(P["distribution"]["ramp"])
    rev_d = R * th["dist"] * units * ramp_d.mean()
    cost_d = u * P["distribution"]["cost_pct"] * R + u * P["distribution"]["setup_mult"] * P["distribution"]["cost_pct"] * R / 12
    # supplier
    s = lv["supplier"]
    save_s = C * np.minimum(s, th["room"]) - (P["supplier"]["effort_pct"] * R if s else 0)
    # overhead
    x = lv["overhead"]
    rev_o = -R * th["drag"] * x
    save_o = x * b.overhead
    rev = rev_p + rev_r + rev_d + rev_o
    gp = gp_p + (rev_r * gm - cost_r) + (rev_d * gm - cost_d) + save_s + (save_o + rev_o * gm)
    # monthly cash: steady parts spread evenly, ramped parts follow their ramp, set-up in month 1
    rv = lambda a: np.asarray(a, dtype=float)[..., None]  # noqa: E731
    month = (rv(gp_p + save_s + save_o + rev_o * gm) / H
             + rv(R * lift * gm / H) * ramp_r - rv(cost_r / H)
             + rv(R * th["dist"] * units * gm / H) * ramp_d - rv(u * P["distribution"]["cost_pct"] * R / H))
    month = month.copy()
    month[..., 0] -= u * P["distribution"]["setup_mult"] * P["distribution"]["cost_pct"] * R / 12
    return rev, gp, month


def describe(lv: dict, plan, p, b: Business) -> list[str]:
    out = []
    for ch in p.channels:
        d = (plan.spend[ch.id] - ch.current) * 1000
        if abs(d) >= 1:
            out.append(f"{'Raise' if d > 0 else 'Cut'} {ch.label} by EGP {jround(abs(d)):,} a month")
    if plan.hires:
        out.append(f"Hire {plan.hires} sales rep{'s' if plan.hires > 1 else ''}")
    if lv["price"]:
        out.append(f"{'Raise' if lv['price'] > 0 else 'Lower'} the price {abs(lv['price']) * 100:.0f}%")
    if lv["retention"]:
        out.append(f"Customer-retention programme, level {lv['retention']} (about EGP {jround(lv['retention'] * PRIORS['retention']['cost_pct'] * b.R * 1000 / 12):,} a month)")
    if lv["distribution"]:
        out.append(f"Add {lv['distribution']} distribution point{'s' if lv['distribution'] > 1 else ''} or partner{'s' if lv['distribution'] > 1 else ''}")
    if lv["supplier"]:
        out.append(f"Renegotiate supplier costs, aiming for {lv['supplier'] * 100:.0f}% off")
    if lv["overhead"]:
        out.append(f"Trim non-marketing overhead {lv['overhead'] * 100:.0f}%")
    return out


def _moves(lv: dict, plan, p, kind: str, max_hires: int):
    step = max(p.spendStep, round(p.annualRevenue / 12 * 0.01 / p.spendStep) * p.spendStep)
    for ch in p.channels:
        if plan.spend[ch.id] + step <= ch.ub:
            yield "spend+", ch.id, step
        if kind == "profit" and plan.spend[ch.id] - step >= max(0.0, ch.lb):
            yield "spend-", ch.id, step
    if plan.hires < max_hires:
        yield "hire", None, 1
    P = PRIORS
    if lv["price"] + P["price"]["step"] <= P["price"]["max"] + 1e-9:
        yield "price", None, P["price"]["step"]
    if lv["price"] - P["price"]["step"] >= P["price"]["min"] - 1e-9:
        yield "price", None, -P["price"]["step"]
    if lv["retention"] < P["retention"]["max_level"]:
        yield "retention", None, 1
    if lv["distribution"] < P["distribution"]["max_level"]:
        yield "distribution", None, 1
    if kind == "profit":
        nxt = [s for s in P["supplier"]["levels"] if s > lv["supplier"] + 1e-9]
        if nxt:
            yield "supplier", None, nxt[0] - lv["supplier"]
        nxt = [s for s in P["overhead"]["levels"] if s > lv["overhead"] + 1e-9]
        if nxt:
            yield "overhead", None, nxt[0] - lv["overhead"]


def _apply(lv, plan, move):
    kind, cid, d = move
    lv, plan = dict(lv), plan.copy()
    if kind == "spend+":
        plan.spend[cid] += d
    elif kind == "spend-":
        plan.spend[cid] -= d
    elif kind == "hire":
        plan.hires += 1
    elif kind in ("price", "supplier", "overhead"):
        lv[kind] = round(lv[kind] + d, 4)
    else:
        lv[kind] += 1
    return lv, plan


def goal(company: dict, kind: str = "sales", target: float = 0.20, max_breach: float = 0.10, levers: str = "all", assumptions: list[dict] | None = None) -> dict:
    """
    kind "sales": +target of yearly revenue; kind "profit": +target of yearly operating profit (or of 5% of
    revenue when profit is near zero or negative). levers "all" or "ads_hires" (the old two-lever search).
    assumptions: the session's edited assumptions, if any (defaults to the company's).
    """
    p = build_params(assumptions or resolve_assumptions(company), company)
    b = Business(company, p)
    th0 = theta_point(b)
    base_pt = simulate_point(current_plan(p), p)["gp"]
    op_year = p.baseNet * 12
    goal_k = target * b.R if kind == "sales" else target * max(abs(op_year), 0.05 * b.R)
    cache: dict = {}
    # The headcount limit in Settings caps hires (it is a hard constraint, like the cash floor).
    cap, hc = (company.get("objective") or {}).get("max_headcount"), (company.get("commercial") or {}).get("headcount")
    max_hires = p.rep.maxHires if not cap or hc is None else max(0, min(p.rep.maxHires, int(cap) - int(hc)))

    def point(lv, plan):
        key = (tuple(sorted(plan.spend.items())), plan.hires, tuple(sorted(lv.items())))
        if key not in cache:
            gp_c = simulate_point(plan, p)["gp"] - base_pt
            rev_c = (gp_c + incremental_cost(plan, p)) / b.gm
            rev_l, gp_l, _ = lever_effects(b, lv, th0)
            cache[key] = (float(rev_c + rev_l), float(gp_c + gp_l))
        return cache[key]

    def seek(safe: bool):
        lv, plan = dict(ZERO), current_plan(p)
        rev, gp = 0.0, 0.0
        for _ in range(300):
            if (rev if kind == "sales" else gp) >= goal_k:
                break
            best = None
            for mv in _moves(lv, plan, p, kind, max_hires):
                if levers == "ads_hires" and mv[0] not in ("spend+", "hire"):
                    continue
                l2, p2 = _apply(lv, plan, mv)
                r2, g2 = point(l2, p2)
                dr, dg = r2 - rev, g2 - gp
                if kind == "sales":
                    if dr <= 1e-9 or (safe and g2 < min(0.0, gp) - 1e-9):
                        continue
                    score = 1e9 + dr if dg >= 0 else dr / -dg
                else:
                    if dg <= 1e-9:
                        continue
                    score = dg
                if best is None or score > best[0]:
                    best = (score, l2, p2, r2, g2)
            if best is None:
                break
            _, lv, plan, rev, gp = best
        return lv, plan

    n = 2000
    draws = make_draws(p, n, set(), rng=rng_for(SEED + 9))
    th = theta_draws(b, n, np.random.default_rng(SEED + 10))
    base = simulate_plan(current_plan(p), p, draws)

    def evaluate(lv, plan):
        sim = simulate_plan(plan, p, draws)
        gp_c = sim.gp - base.gp
        rev_l, gp_l, month = lever_effects(b, lv, th)
        rev = (gp_c + incremental_cost(plan, p)) / b.gm + rev_l
        gp = gp_c + gp_l
        path = sim.path + np.cumsum(np.broadcast_to(month, (n, H)), axis=1)
        breach = float(np.mean((path < p.floor).any(axis=1) & ~(base.path < p.floor).any(axis=1)))
        q = lambda a: {k: quantile_sorted(np.sort(np.asarray(a, dtype=float)), v) for k, v in (("p10", 0.1), ("p50", 0.5), ("p90", 0.9))}  # noqa: E731
        return {"growth": q(rev / b.R), "profit": q(gp * 1000), "floor_breach_prob": breach, "moves": describe(lv, plan, p, b),
                "spec": {"levers": lv, "spend": {ch.id: round((plan.spend[ch.id] - ch.current) * 1000) for ch in p.channels}, "hires": plan.hires}}

    lv_t, plan_t = seek(safe=False)
    to_target = evaluate(lv_t, plan_t)
    r_t, g_t = point(lv_t, plan_t)
    to_target["reached"] = (r_t if kind == "sales" else g_t) >= goal_k - 1e-9
    lv_s, plan_s = seek(safe=True)
    safe = evaluate(lv_s, plan_s)
    small = 0.002 * b.R * 1000  # profit changes under 0.2% of revenue count as "no change"

    def unsafe(r):  # "keeps profit and cash" must hold in 9 of 10 scenarios, not just in the middle one
        return r["floor_breach_prob"] > max_breach or r["profit"]["p10"] < -small

    while unsafe(safe):  # back off the least certain lever first, then the most expensive
        if lv_s["distribution"]:
            lv_s["distribution"] -= 1
        elif lv_s["retention"]:
            lv_s["retention"] -= 1
        elif plan_s.hires:
            plan_s.hires -= 1
        elif any(plan_s.spend[c.id] > c.current for c in p.channels):
            ch = max(p.channels, key=lambda c: plan_s.spend[c.id] - c.current)
            plan_s.spend[ch.id] -= min(plan_s.spend[ch.id] - ch.current, max(p.spendStep, round(b.R / 12 * 0.01 / p.spendStep) * p.spendStep))
        elif lv_s["price"] > 0:
            lv_s["price"] = round(lv_s["price"] - PRIORS["price"]["step"], 4)
        else:
            break
        safe = evaluate(lv_s, plan_s)

    metric = "growth" if kind == "sales" else "profit"
    pct = lambda v: f"{v * 100:.0f}%"  # noqa: E731
    ok = to_target["reached"] and not unsafe(to_target)
    if kind == "sales":
        if ok:
            verdict, text = "reachable", f"+{pct(target)} sales is reachable without lowering profit or breaking the cash floor."
        elif to_target["reached"]:
            loss = to_target["profit"]["p50"] < -small
            verdict, text = "at_a_cost", ((f"+{pct(target)} sales is reachable, but it lowers profit by about EGP {jround(-to_target['profit']['p50']):,}" if loss
                                           else f"+{pct(target)} sales is reachable, but profit could fall by up to EGP {jround(-to_target['profit']['p10']):,} if the new levers work less well than assumed")
                                          + (f" and breaks the cash floor in {pct(to_target['floor_breach_prob'])} of scenarios" if to_target["floor_breach_prob"] > max_breach else "")
                                          + f". The most growth that keeps profit and cash is about +{pct(safe['growth']['p50'])}.")
        else:
            verdict, text = "out_of_reach", f"+{pct(target)} sales is out of reach with these levers; the most is about +{pct(to_target['growth']['p50'])}."
    else:
        target_egp = goal_k * 1000
        if to_target["reached"] and to_target["floor_breach_prob"] <= max_breach and to_target["profit"]["p10"] > 0:
            verdict, text = "reachable", f"+EGP {jround(target_egp):,} of profit a year is reachable."
        elif to_target["reached"] and to_target["floor_breach_prob"] <= max_breach:
            verdict, text = "at_a_cost", f"The profit target is reachable in the middle case, but in 1 of 10 scenarios profit falls; the safe plan adds about EGP {jround(safe['profit']['p50']):,}."
        elif to_target["reached"]:
            verdict, text = "at_a_cost", f"The profit target is reachable but breaks the cash floor in {pct(to_target['floor_breach_prob'])} of scenarios; the safe plan adds about EGP {jround(safe['profit']['p50']):,}."
        else:
            verdict, text = "out_of_reach", f"The levers add about EGP {jround(to_target['profit']['p50']):,} of profit, short of the EGP {jround(target_egp):,} target."
    return {"kind": kind, "target": target, "target_egp": goal_k * 1000, "metric": metric, "verdict": verdict, "text": text,
            "to_target": to_target, "safe": safe, "levers": levers,
            "assumptions": [
                f"Price sensitivity starts from {b.e_label} ({b.e_mu:.1f}), not your own; the pricing question uses your own past price change.".replace("-", "−"),
                "Retention programme: up to 4% of revenue kept at the top level (3); each level costs 0.5% of monthly revenue a month.",
                "Each distribution point or partner: about 3% of monthly revenue once mature (6 months), costing 1.5% a month plus set-up.",
                "Supplier renegotiation: about 2% of direct cost achievable.",
                "Overhead cuts: about a quarter of a percent of revenue lost per 1% cut.",
            ]}


def realise(company: dict, spec: dict, p_true, theta_true: dict) -> dict:
    """What a plan (spec from goal()) truly does, given the true response curves and true lever parameters."""
    p = build_params(resolve_assumptions(company), company)
    b = Business(company, p)
    plan = current_plan(p_true)
    for ch in p_true.channels:
        plan.spend[ch.id] += spec["spend"].get(ch.id, 0) / 1000
    plan.hires = spec["hires"]
    base = simulate_point(current_plan(p_true), p_true)
    sim = simulate_point(plan, p_true)
    gp_c = sim["gp"] - base["gp"]
    rev_l, gp_l, month = lever_effects(b, spec["levers"], theta_true)
    rev = (gp_c + incremental_cost(plan, p_true)) / b.gm + float(rev_l)
    path = np.array(sim["path"]) + np.cumsum(np.asarray(month, dtype=float).reshape(-1)[:H])
    breach = bool((path < p.floor).any() and not (np.array(base["path"]) < p.floor).any())
    return {"growth": rev / b.R, "profit": (gp_c + float(gp_l)) * 1000, "breach": breach}


def true_theta(company: dict, truth: dict) -> dict:
    """The lever parameters' true values for a validation company: priors × the company's hidden multipliers."""
    return {"e": truth["elasticity"], "ret": PRIORS["retention"]["lift_max"] * truth.get("retention_mult", 1.0),
            "dist": PRIORS["distribution"]["per_unit"] * truth.get("distribution_mult", 1.0),
            "room": PRIORS["supplier"]["room"] * truth.get("supplier_mult", 1.0), "drag": PRIORS["overhead"]["drag"] * truth.get("overhead_mult", 1.0)}


__all__ = ["goal", "realise", "true_theta", "PRIORS", "lever_effects", "Business"]
