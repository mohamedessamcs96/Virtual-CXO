"""
Validation test: run the real engine on five company profiles modelled on Egyptian businesses and
check every model against a known ground truth.

The profiles are synthetic. Each one copies the public business model of a well-known company
(payments network, property portal, ride-hailing city operation, quick-commerce, bus routes) at the
size of one business unit in Mashura's range. None of the numbers are the real company's data.

Because we generate the history ourselves from parameters we choose (trend, seasonality, noise, true
ad response, true price sensitivity, true demand for a new site), we know the right answer and can
measure whether each model finds it:

  1. Forecast        rolling-origin error vs a naive forecast, and P10–P90 coverage (target 80%)
  2. Outlier check   finds an injected typo month; no false alarm on clean data
  3. Budget ranges   does the P10–P90 range of each option contain the true gain?
                     (a) truths drawn from the engine's own prior → coverage should be ~80%
                     (b) a fixed, deliberate error in the prior per company → robustness
  4. Learning loop   do scored decisions move the multiplier toward the truth?
  5. Pricing         recovered price sensitivity vs the true one; profit lost vs the true best price
  6. New site        is the recommended option the one that is truly best?
  7. Groundedness    invented numbers are removed, true ones kept
  8. Full product    recommendations and quarterly plan run end to end

    python manage.py validate_cases --out results.json
"""

from __future__ import annotations

import copy
import json
import math
import time
from pathlib import Path

import numpy as np
from django.core.management.base import BaseCommand

from core.analytics import derive_snapshot
from core.board.agents import scripted_challenge_for
from core.board.briefing import metric_facts
from core.board.orchestrator import compute_tier
from core.board.groundedness import check_groundedness
from core.lib.company import sample_company
from core.lib.forecast import forecast
from core.plan.engine import generate_plan
from core.quant.calibration import calibrate
from core.quant.decisions import quantify_location, quantify_pricing
from core.quant.model import Plan, build_params, current_plan, resolve_assumptions, simulate_point
from core.quant.quantify import make_draws, plan_from_levers, quantify, simulate_plan
from core.recommendations import build_recommendations

SEED = 20261208

# ------------------------------------------------------------------------------------------ profiles
# Money in EGP per month for one business unit. "truth" holds what the engine is NOT told.
PROFILES = [
    {
        "id": "fawry", "name": "Payments network (modelled on Fawry)", "short": "Fawry-like",
        "industry": "Financial services", "size_band": "50–199",
        "rev0": 2_400_000, "growth": 0.025, "season": 0.06, "noise": 0.035, "gm": 0.42, "opex_share": 0.30, "cash0": 9_000_000, "floor": 4_000_000,
        "spend": {"meta": 60_000, "google": 40_000, "outbound": 220_000}, "reps": 10, "rep_cost": 22_000, "leads": 900, "win": 28, "headcount": 140, "ad_share": 25,
        "pricing": {"price": 6.0, "units": 210_000, "unit_cost": 3.6, "capacity": None, "label": "Fee per bill payment (EGP)"},
        "location": {"setup_cost": 1_800_000, "fixed_monthly": 160_000, "price": 6.0, "customers": 130_000, "capacity": 195_000, "ramp_months": 6, "variable_cost_pct": 60, "label": "Agent network in a new governorate (transactions/month)"},
        "truth": {"ad_mult": {"meta": 0.9, "google": 0.85, "outbound": 1.15}, "elasticity": -0.35, "demand_mult": 0.95},
    },
    {
        "id": "aqarmap", "name": "Property portal (modelled on Aqarmap)", "short": "Aqarmap-like",
        "industry": "Real estate", "size_band": "50–199",
        "rev0": 1_700_000, "growth": 0.015, "season": 0.12, "noise": 0.05, "gm": 0.78, "opex_share": 0.62, "cash0": 6_500_000, "floor": 2_500_000,
        "spend": {"meta": 180_000, "google": 260_000, "outbound": 90_000}, "reps": 8, "rep_cost": 26_000, "leads": 1_400, "win": 18, "headcount": 95, "ad_share": 55,
        "pricing": {"price": 2_500, "units": 520, "unit_cost": 350, "capacity": None, "label": "Monthly broker listing package (EGP)"},
        "location": {"setup_cost": 900_000, "fixed_monthly": 120_000, "price": 2_500, "customers": 117, "capacity": 175, "ramp_months": 8, "variable_cost_pct": 14, "label": "Sales office in the North Coast (broker packages/month)"},
        "truth": {"ad_mult": {"meta": 0.7, "google": 1.1, "outbound": 0.9}, "elasticity": -1.4, "demand_mult": 0.75},
    },
    {
        "id": "indrive", "name": "Ride-hailing city operation (modelled on inDrive in Egypt)", "short": "inDrive-like",
        "industry": "Transport & logistics", "size_band": "50–199",
        "rev0": 3_800_000, "growth": 0.03, "season": 0.08, "noise": 0.06, "gm": 0.55, "opex_share": 0.40, "cash0": 12_000_000, "floor": 5_000_000,
        "spend": {"meta": 420_000, "google": 150_000, "outbound": 0}, "reps": 4, "rep_cost": 20_000, "leads": 30_000, "win": 35, "headcount": 120, "ad_share": 45,
        "pricing": {"price": 9.0, "units": 380_000, "unit_cost": 4.2, "capacity": None, "label": "Service fee per completed ride (EGP)"},
        "location": {"setup_cost": 2_500_000, "fixed_monthly": 450_000, "price": 9.0, "customers": 156_000, "capacity": 234_000, "ramp_months": 9, "variable_cost_pct": 45, "label": "Launch in a new city: Mansoura (rides/month)"},
        "truth": {"ad_mult": {"meta": 0.6, "google": 1.0, "outbound": 1.0}, "elasticity": -1.7, "demand_mult": 1.15},
    },
    {
        "id": "breadfast", "name": "Quick-commerce grocery (modelled on Breadfast)", "short": "Breadfast-like",
        "industry": "E-commerce", "size_band": "50–199",
        "rev0": 6_000_000, "growth": 0.02, "season": 0.10, "noise": 0.04, "gm": 0.24, "opex_share": 0.215, "cash0": 10_000_000, "floor": 6_000_000,
        "spend": {"meta": 350_000, "google": 200_000, "outbound": 0}, "reps": 0, "rep_cost": 18_000, "leads": 25_000, "win": 30, "headcount": 180, "ad_share": 30,
        "pricing": {"price": 25.0, "units": 21_000, "unit_cost": 14.0, "capacity": None, "label": "Delivery fee per order (EGP)"},
        "location": {"setup_cost": 1_400_000, "fixed_monthly": 260_000, "price": 70.0, "customers": 22_500, "capacity": 33_750, "ramp_months": 5, "variable_cost_pct": 72, "label": "New dark store in Sheikh Zayed (orders/month, margin per order)"},
        "truth": {"ad_mult": {"meta": 1.25, "google": 0.9, "outbound": 1.0}, "elasticity": -1.1, "demand_mult": 0.65},
    },
    {
        "id": "swvl", "name": "Bus routes for commuters (modelled on Swvl)", "short": "Swvl-like",
        "industry": "Transport & logistics", "size_band": "20–49",
        "rev0": 2_200_000, "growth": -0.005, "season": 0.09, "noise": 0.07, "gm": 0.30, "opex_share": 0.31, "cash0": 6_500_000, "floor": 2_000_000,
        "spend": {"meta": 120_000, "google": 50_000, "outbound": 60_000}, "reps": 3, "rep_cost": 21_000, "leads": 4_000, "win": 22, "headcount": 45, "ad_share": 35,
        "pricing": {"price": 45.0, "units": 48_000, "unit_cost": 31.0, "capacity": 55_000, "label": "Ticket per seat (EGP)"},
        "location": {"setup_cost": 600_000, "fixed_monthly": 180_000, "price": 45.0, "customers": 15_200, "capacity": 22_800, "ramp_months": 4, "variable_cost_pct": 62, "label": "New route: New Capital ↔ Nasr City (seats/month)"},
        "truth": {"ad_mult": {"meta": 0.8, "google": 0.75, "outbound": 1.3}, "elasticity": -1.5, "demand_mult": 0.6},
    },
]

LEVER = {"meta": "spend.channel.meta", "google": "spend.channel.google", "outbound": "spend.channel.outbound"}


def r0(x):
    return int(round(float(x)))


# ------------------------------------------------------------------------------------------ history
def history(pr: dict, n: int, g: np.random.Generator) -> list[float]:
    """Revenue: compound trend × yearly seasonality (peaks in Ramadan/summer) × lognormal noise."""
    t = np.arange(n)
    season = 1 + pr["season"] * np.sin(2 * np.pi * (t - 2) / 12)
    return list(pr["rev0"] * (1 + pr["growth"]) ** (t - n + 12) * season * np.exp(pr["noise"] * g.standard_normal(n)))


def build_company(pr: dict, rev: list[float]) -> dict:
    c = sample_company(pr["id"])
    months = []
    cash = pr["cash0"]
    for m, rv in zip(c["months"], rev[-12:]):
        dc = rv * (1 - pr["gm"])
        opex = pr["rev0"] * pr["opex_share"] + sum(pr["spend"].values())
        cash += rv - dc - opex
        months.append({**m, "revenue": round(rv), "direct_cost": round(dc), "opex": round(opex), "cash": round(cash)})
    c["months"] = months
    c["profile"].update({"name": pr["name"], "industry": pr["industry"], "size_band": pr["size_band"]})
    c["objective"].update({"cash_floor": pr["floor"], "max_headcount": pr["headcount"] + 10, "revenue_plan_monthly": round(pr["rev0"] * 1.1)})
    s = pr["spend"]
    c["commercial"] = {"spend_meta": s["meta"], "spend_google": s["google"], "spend_outbound": s["outbound"], "leads_per_month": pr["leads"], "sales_reps": pr["reps"], "rep_cost": pr["rep_cost"], "win_rate_pct": pr["win"], "headcount": pr["headcount"], "pipeline_coverage": 2.5, "utilization_pct": None, "top_client_share_pct": 12, "ad_sales_share_pct": pr["ad_share"]}
    c.pop("calibration", None)
    return c


# ------------------------------------------------------------------------------------------ 1. forecast
def test_forecast(rev: list[float]) -> dict:
    ape, ape_naive, inside, n = [], [], 0, 0
    for o in range(24, len(rev) - 3):
        f = forecast(rev[:o], h=3)
        for h in range(3):
            a = rev[o + h]
            ape.append(abs(f["ahead"][h]["p50"] - a) / a)
            ape_naive.append(abs(rev[o - 1] - a) / a)
            inside += f["ahead"][h]["p10"] <= a <= f["ahead"][h]["p90"]
            n += 1
    final = forecast(rev[:-3], h=3)
    return {"mape": float(np.mean(ape)), "mape_naive": float(np.mean(ape_naive)), "coverage": inside / n, "n": n, "method": final.get("label") or final.get("method")}


# ------------------------------------------------------------------------------------------ 2. outliers
def test_outliers(c: dict) -> dict:
    clean = derive_snapshot(c)["data_health"]["gates"]
    gate = lambda gates: next(x for x in gates if x["id"] == "outliers") if any("id" in x for x in gates) else next(x for x in gates if x["label"] == "Outlier review")  # noqa: E731
    bad = copy.deepcopy(c)
    i = 7
    bad["months"][i]["revenue"] = bad["months"][i]["revenue"] * 10  # an extra zero typed at the close
    dirty = derive_snapshot(bad)["data_health"]["gates"]
    return {"false_alarm": gate(clean)["status"] != "pass", "caught": gate(dirty)["status"] != "pass", "observed": gate(dirty)["observed"]}


# ------------------------------------------------------------------------------------------ 3–4. budget
def true_gain(plan: Plan, p_true) -> float:
    return (simulate_point(plan, p_true)["gp"] - simulate_point(current_plan(p_true), p_true)["gp"]) * 1000


def with_mult(p, mult: dict):
    q = copy.deepcopy(p)
    for ch in q.channels:
        ch.M *= mult.get(ch.id, 1.0)
    return q


def test_budget(pr: dict, c: dict, g: np.random.Generator) -> dict:
    a = resolve_assumptions(c)
    p = build_params(a, c)
    s = pr["spend"]
    main = max(s, key=s.get)
    second = max((k for k in s if k != main), key=lambda k: s[k])
    step = 5_000
    up = round(s[main] * 0.3 / step) * step
    shift = round(s[main] * 0.2 / step) * step
    options = [
        {"option_id": "up30", "title": f"Raise {main} 30%", "summary": "", "proposed_by": ["cmo"], "levers": [{"lever_id": LEVER[main], "delta": up}]},
        {"option_id": "shift20", "title": f"Move 20% of {main} to {second}", "summary": "", "proposed_by": ["cmo"], "levers": [{"lever_id": LEVER[main], "delta": -shift}, {"lever_id": LEVER[second], "delta": shift}]},
    ]
    q = quantify(session_id=pr["id"], assumptions=a, options=options, company=c)
    rows = []
    for o in q["options"]:
        plan = Plan(dict(o["plan"]["spend"]), o["plan"]["hires"]) if o.get("plan") else plan_from_levers(p, o["levers"])
        u = o["uplift"]
        # (a) truths drawn from the engine's own prior: 300 alternative realities.
        dr = make_draws(p, 300, set(), seed=SEED + 7)
        runs = simulate_plan(plan, p, dr).gp - simulate_plan(current_plan(p), p, dr).gp
        cov_prior = float(np.mean((runs * 1000 >= u["p10"]) & (runs * 1000 <= u["p90"])))
        # (b) the fixed, deliberate error for this company.
        t = true_gain(plan, with_mult(p, pr["truth"]["ad_mult"]))
        rows.append({"id": o["option_id"], "title": o["title"], "p10": u["p10"], "p50": u["p50"], "p90": u["p90"], "truth": t, "inside": u["p10"] <= t <= u["p90"], "coverage_prior": cov_prior, "feasible": o["feasible"], "breach": o["floor_breach_prob"]})
    lead = rows[0]
    # 4. learning loop: six scored budget decisions, each realising the truth ÷ prediction (with 10% noise).
    ratio = lead["truth"] / lead["p50"] if lead["p50"] > 0 else 1.0
    entries, path = [], []
    for k in range(6):
        realised = lead["p50"] * ratio * math.exp(0.10 * g.standard_normal())
        entries.append({"decision_class": "budget_allocation", "predicted": {"p50": lead["p50"], "p10": lead["p10"], "p90": lead["p90"]}, "realized": realised})
        cal = calibrate(entries)
        path.append(cal.get("channel_mult", (cal.get("mult") or {}).get("channel", 1.0)))
    return {"options": rows, "solver_title": q["options"][0]["title"], "true_ratio": ratio, "learning": path}


# ------------------------------------------------------------------------------------------ 5. pricing
def test_pricing(pr: dict, c: dict, g: np.random.Generator, runs: int = 40) -> dict:
    """One past 10% price change, observed with normal month-to-month volume noise (4%). Repeated over
    `runs` noise draws so the result doesn't hinge on one lucky or unlucky month."""
    P = pr["pricing"]
    e = pr["truth"]["elasticity"]
    p0, q0, cu, cap = P["price"], P["units"], P["unit_cost"], P["capacity"]
    past_price = round(p0 / 1.10, 2)

    def gain(p):
        v = max(0.0, q0 * (1 + e * (p / p0 - 1)))
        v = min(v, cap) if cap else v
        return ((p - cu) * v - (p0 - cu) * q0) * 12

    grid = np.linspace(0.7 * p0, 1.6 * p0, 361)
    best_p = float(grid[np.argmax([gain(x) for x in grid])])
    best = gain(best_p)
    rows = []
    for k in range(runs):
        past_units = round(q0 * (1 + e * (past_price / p0 - 1)) * math.exp(0.04 * g.standard_normal()))
        q = quantify_pricing({"price": p0, "units": q0, "unit_cost": cu, "capacity": cap, "past_price": past_price, "past_units": past_units}, c, f"{pr['id']}-{k}")
        tier = compute_tier(q, scripted_challenge_for("pricing"))[0]
        lead = next(o for o in q["options"] if o["feasible"])
        safe = next((o for o in q["options"] if o["option_id"] == "price-safe"), None)
        got = gain(lead["price"])
        rows.append({"tier": tier, "est_e": q["program_object"]["elasticity"]["mean"], "chosen": lead["price"], "got": got, "inside": lead["uplift"]["p10"] <= got <= lead["uplift"]["p90"], "p10": lead["uplift"]["p10"], "p50": lead["uplift"]["p50"], "p90": lead["uplift"]["p90"], "safe_got": gain(safe["price"]) if safe else None})
    got = np.array([r["got"] for r in rows])
    safe = np.array([r["safe_got"] if r["safe_got"] is not None else r["got"] for r in rows])
    first = rows[0]
    return {
        "label": P["label"], "p0": p0, "true_e": e, "true_best": best_p, "gain_best": best, "runs": runs,
        "est_e_mean": float(np.mean([r["est_e"] for r in rows])), "est_e_p10": float(np.percentile([r["est_e"] for r in rows], 10)), "est_e_p90": float(np.percentile([r["est_e"] for r in rows], 90)),
        "chosen_median": float(np.median([r["chosen"] for r in rows])),
        "capture_mean": float(np.mean(got) / best) if best > 0 else None,
        "loss_share": float(np.mean(got < 0)), "safe_loss_share": float(np.mean(safe < 0)), "safe_capture_mean": float(np.mean(safe) / best) if best > 0 else None,
        "coverage": float(np.mean([r["inside"] for r in rows])),
        "mean_got": float(np.mean(got)), "worst_got": float(np.min(got)),
        "tiers": {t: sum(r["tier"] == t for r in rows) for t in ("recommended", "directional", "needs_input")},
        "loss_when_recommended": float(np.mean([r["got"] < 0 for r in rows if r["tier"] == "recommended"])) if any(r["tier"] == "recommended" for r in rows) else None,
        "example": first,
    }


# ------------------------------------------------------------------------------------------ 6. new site
def test_location(pr: dict, c: dict) -> dict:
    L = {**{k: v for k, v in pr["location"].items() if k != "label"}, "cannibal_pct": 1}  # a separate market
    said = quantify_location({"kind": "location", **L}, c, pr["id"])
    real = quantify_location({"kind": "location", **{**L, "customers": L["customers"] * pr["truth"]["demand_mult"]}}, c, pr["id"] + "-truth")
    by_id = {o["option_id"]: o for o in real["options"]}
    pick = said["options"][0]
    # The truly best choice must also respect the cash floor, as the board does.
    ok = [o for o in real["options"] if o.get("feasible", True)] or real["options"]
    oracle = max(ok, key=lambda o: o["uplift"]["p50"])
    value_pick = by_id[pick["option_id"]]["uplift"]["p50"]
    return {
        "label": pr["location"]["label"], "demand_mult": pr["truth"]["demand_mult"],
        "options": [{"id": o["option_id"], "title": o["title"], "p50_said": o["uplift"]["p50"], "p50_true": by_id[o["option_id"]]["uplift"]["p50"], "feasible_said": o.get("feasible"), "feasible_true": by_id[o["option_id"]].get("feasible")} for o in said["options"]],
        "pick": pick["title"], "pick_id": pick["option_id"], "oracle": oracle["title"], "oracle_id": oracle["option_id"],
        "right": pick["option_id"] == oracle["option_id"], "regret": oracle["uplift"]["p50"] - value_pick,
        "inside": pick["uplift"]["p10"] <= value_pick <= pick["uplift"]["p90"], "p10": pick["uplift"]["p10"], "p90": pick["uplift"]["p90"],
        "tier": compute_tier(said, scripted_challenge_for("new_location"))[0], "pick_feasible": pick["feasible"],
    }


# ------------------------------------------------------------------------------------------ 7–8
def test_grounded(c: dict) -> dict:
    facts = metric_facts(derive_snapshot(c))
    rev = next((f for f in facts if "revenue" in str(f.get("label") or f.get("id") or "").lower()), facts[0])
    v = float(rev["value"])
    true_s = f"Revenue is EGP {r0(v):,} a month."
    text = f"{true_s} A new campaign would add EGP {r0(v * 0.137):,} a month. Churn will fall to 3.7%."
    out = check_groundedness(text, facts)
    stripped = out["stripped"]
    return {"stripped": len(stripped), "expected_stripped": 2, "kept_true": not any(true_s.rstrip(".") in x for x in stripped), "fact_label": rev.get("label") or rev.get("id")}


def test_product(c: dict) -> dict:
    t = time.perf_counter()
    recs = build_recommendations(c, [], set())
    plan = generate_plan(c)
    items = recs.get("items") or recs.get("recommendations") or []
    inis = plan.get("initiatives") or []
    return {
        "recs": len(items), "top": [{"title": x.get("title"), "tier": x.get("tier"), "p50": (x.get("headline") or {}).get("p50")} for x in items[:3]],
        "plan_initiatives": len(inis), "plan_titles": [i.get("title") for i in inis[:5]], "seconds": time.perf_counter() - t,
    }


class Command(BaseCommand):
    help = "Validate the engine on five Egypt-modelled company profiles against a known ground truth."

    def add_arguments(self, parser):
        parser.add_argument("--out", default="validation-results.json")

    def handle(self, *args, **o):
        out = {"seed": SEED, "companies": []}
        for i, pr in enumerate(PROFILES):
            g = np.random.default_rng(SEED + i)
            rev = history(pr, 36, g)
            c = build_company(pr, rev)
            row = {"id": pr["id"], "name": pr["name"], "short": pr["short"], "truth": pr["truth"], "rev_last": rev[-1]}
            for key, fn in (("forecast", lambda: test_forecast(rev)), ("outliers", lambda: test_outliers(c)), ("budget", lambda: test_budget(pr, c, g)), ("pricing", lambda: test_pricing(pr, c, g)), ("location", lambda: test_location(pr, c)), ("grounded", lambda: test_grounded(c)), ("product", lambda: test_product(c))):
                try:
                    row[key] = fn()
                except Exception as e:  # a failing model is a finding, not a crash
                    row[key] = {"error": f"{type(e).__name__}: {e}"}
            out["companies"].append(row)
            self.stdout.write(f"{pr['short']}: done")
        Path(o["out"]).write_text(json.dumps(out, indent=1, default=float), encoding="utf-8")
        self.stdout.write(f"wrote {o['out']}")
