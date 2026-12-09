"""
Validation test: run the real engine on eleven company profiles modelled on Egyptian businesses and
check every model against a known ground truth.

The profiles are synthetic. Each one copies the public business model of a well-known company
(payments network, property portal, ride-hailing city operation, quick-commerce, bus routes, a dairy and juice manufacturer) at the
size of one business unit in Mashura's range. None of the numbers are the real company's data.

Because we generate the history ourselves from parameters we choose (trend, seasonality, noise, true
ad response, true price sensitivity, true demand for a new site), we know the right answer and can
measure whether each model finds it:

Sixteen questions per company (QUESTIONS below), graded right / partly right / needs work / wrong by grade().

  1. Forecast        rolling-origin error vs a naive forecast, and P10–P90 coverage (target 80%)
  2. Outlier check   finds an injected typo month; no false alarm on clean data
  3. Budget ranges   does the P10–P90 range of each option contain the true gain?
                     (a) truths drawn from the engine's own prior → coverage should be ~80%
                     (b) a fixed, deliberate error in the prior per company → robustness
  4. Learning loop   do scored decisions move the multiplier toward the truth?
  5. Pricing         recovered price sensitivity vs the true one; profit lost vs the true best price
  6. New site        is the recommended option the one that is truly best?
  7. Groundedness    invented numbers are removed, true ones kept
  8. Hiring, cutting the main ad channel, splitting a test budget (Thompson sampling)
  9. Full product    recommendations and quarterly plan run end to end
 10. Business questions from the CEO: 90-day quick wins (quick_wins), the year's plan target vs
     what its initiatives truly add, the return on awareness spend (and whether Mashura proposes
     measuring it first), and the ROI and payback month of onboarding a sales hire when real
     onboarding takes longer than assumed (ramp_mult)
 11. More CEO questions: what it takes to grow sales 20% (goal-seek over ads and hiring: cost, profit,
     and whether it truly gets there) and a one-off EGP 100K campaign (which channel, net return)

    python manage.py validate_cases --out results.json [--previous last-round.json]

Besides the results JSON it writes results.gaps.md: the gap register for the next round of work
(where each model missed, the likely cause, the proposed fix and the pass mark), compared with the
previous round when --previous is given.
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
from core.board.agents import scripted_challenge, scripted_challenge_for
from core.board.briefing import metric_facts
from core.board.orchestrator import compute_tier
from core.board.groundedness import check_groundedness
from core.lib.company import sample_company
from core.lib.forecast import forecast
from core.management.commands._gaps import build_gaps, render_md
from core.plan.engine import _payback_months, _scale, candidates, generate_plan, quick_wins
from core.plan.growth import goal, realise, true_theta
from core.quant.calibration import calibrate
from core.quant.decisions import quantify_location, quantify_pricing
from core.quant.model import Plan, build_params, current_plan, incremental_cost, resolve_assumptions, simulate_point
from core.quant.quantify import make_draws, plan_from_levers, quantify, simulate_plan
from core.quant.testing import _gp
from core.quant.testing import test_plan as tplan
from core.recommendations import build_recommendations

SEED = 20261208

# ------------------------------------------------------------------------------------------ profiles
# Money in EGP per month for one business unit. "truth" holds what the engine is NOT told.
# ramp_mult: how much longer a new rep really takes to ramp than the engine assumes (onboarding in practice).
PROFILES = [
    {
        "id": "fawry", "name": "Payments network (modelled on Fawry)", "short": "Fawry-like",
        "industry": "Financial services", "size_band": "50–199",
        "rev0": 2_400_000, "growth": 0.025, "season": 0.06, "noise": 0.035, "gm": 0.42, "opex_share": 0.30, "cash0": 9_000_000, "floor": 4_000_000,
        "spend": {"meta": 60_000, "google": 40_000, "outbound": 220_000}, "reps": 10, "rep_cost": 22_000, "leads": 900, "win": 28, "headcount": 140, "ad_share": 25,
        "pricing": {"price": 6.0, "units": 210_000, "unit_cost": 3.6, "capacity": None, "label": "Fee per bill payment (EGP)"},
        "location": {"setup_cost": 1_800_000, "fixed_monthly": 160_000, "price": 6.0, "customers": 130_000, "capacity": 195_000, "ramp_months": 6, "variable_cost_pct": 60, "label": "Agent network in a new governorate (transactions/month)"},
        "truth": {"ad_mult": {"meta": 0.9, "google": 0.85, "outbound": 1.15}, "elasticity": -0.35, "demand_mult": 0.95, "rep_mult": 1.1, "ramp_mult": 1.3},
    },
    {
        "id": "aqarmap", "name": "Property portal (modelled on Aqarmap)", "short": "Aqarmap-like",
        "industry": "Real estate", "size_band": "50–199",
        "rev0": 1_700_000, "growth": 0.015, "season": 0.12, "noise": 0.05, "gm": 0.78, "opex_share": 0.62, "cash0": 6_500_000, "floor": 2_500_000,
        "spend": {"meta": 180_000, "google": 260_000, "outbound": 90_000}, "reps": 8, "rep_cost": 26_000, "leads": 1_400, "win": 18, "headcount": 95, "ad_share": 55,
        "pricing": {"price": 2_500, "units": 520, "unit_cost": 350, "capacity": None, "label": "Monthly broker listing package (EGP)"},
        "location": {"setup_cost": 900_000, "fixed_monthly": 120_000, "price": 2_500, "customers": 117, "capacity": 175, "ramp_months": 8, "variable_cost_pct": 14, "label": "Sales office in the North Coast (broker packages/month)"},
        "truth": {"ad_mult": {"meta": 0.7, "google": 1.1, "outbound": 0.9}, "elasticity": -1.4, "demand_mult": 0.75, "rep_mult": 0.85, "ramp_mult": 1.5},
    },
    {
        "id": "indrive", "name": "Ride-hailing city operation (modelled on inDrive in Egypt)", "short": "inDrive-like",
        "industry": "Transport & logistics", "size_band": "50–199",
        "rev0": 3_800_000, "growth": 0.03, "season": 0.08, "noise": 0.06, "gm": 0.55, "opex_share": 0.40, "cash0": 12_000_000, "floor": 5_000_000,
        "spend": {"meta": 420_000, "google": 150_000, "outbound": 0}, "reps": 4, "rep_cost": 20_000, "leads": 30_000, "win": 35, "headcount": 120, "ad_share": 45,
        "pricing": {"price": 9.0, "units": 380_000, "unit_cost": 4.2, "capacity": None, "label": "Service fee per completed ride (EGP)"},
        "location": {"setup_cost": 2_500_000, "fixed_monthly": 450_000, "price": 9.0, "customers": 156_000, "capacity": 234_000, "ramp_months": 9, "variable_cost_pct": 45, "label": "Launch in a new city: Mansoura (rides/month)"},
        "truth": {"ad_mult": {"meta": 0.6, "google": 1.0, "outbound": 1.0}, "elasticity": -1.7, "demand_mult": 1.15, "rep_mult": 1.0, "ramp_mult": 1.2},
    },
    {
        "id": "breadfast", "name": "Quick-commerce grocery (modelled on Breadfast)", "short": "Breadfast-like",
        "industry": "E-commerce", "size_band": "50–199",
        "rev0": 6_000_000, "growth": 0.02, "season": 0.10, "noise": 0.04, "gm": 0.24, "opex_share": 0.215, "cash0": 10_000_000, "floor": 6_000_000,
        "spend": {"meta": 350_000, "google": 200_000, "outbound": 0}, "reps": 0, "rep_cost": 18_000, "leads": 25_000, "win": 30, "headcount": 180, "ad_share": 30,
        "pricing": {"price": 25.0, "units": 21_000, "unit_cost": 14.0, "capacity": None, "label": "Delivery fee per order (EGP)"},
        "location": {"setup_cost": 1_400_000, "fixed_monthly": 260_000, "price": 70.0, "customers": 22_500, "capacity": 33_750, "ramp_months": 5, "variable_cost_pct": 72, "label": "New dark store in Sheikh Zayed (orders/month, margin per order)"},
        "truth": {"ad_mult": {"meta": 1.25, "google": 0.9, "outbound": 1.0}, "elasticity": -1.1, "demand_mult": 0.65, "rep_mult": 0.9, "ramp_mult": 1.0},
    },
    {
        "id": "swvl", "name": "Bus routes for commuters (modelled on Swvl)", "short": "Swvl-like",
        "industry": "Transport & logistics", "size_band": "20–49",
        "rev0": 2_200_000, "growth": -0.005, "season": 0.09, "noise": 0.07, "gm": 0.30, "opex_share": 0.31, "cash0": 6_500_000, "floor": 2_000_000,
        "spend": {"meta": 120_000, "google": 50_000, "outbound": 60_000}, "reps": 3, "rep_cost": 21_000, "leads": 4_000, "win": 22, "headcount": 45, "ad_share": 35,
        "pricing": {"price": 45.0, "units": 48_000, "unit_cost": 31.0, "capacity": 55_000, "label": "Ticket per seat (EGP)"},
        "location": {"setup_cost": 600_000, "fixed_monthly": 180_000, "price": 45.0, "customers": 15_200, "capacity": 22_800, "ramp_months": 4, "variable_cost_pct": 62, "label": "New route: New Capital ↔ Nasr City (seats/month)"},
        "truth": {"ad_mult": {"meta": 0.8, "google": 0.75, "outbound": 1.3}, "elasticity": -1.5, "demand_mult": 0.6, "rep_mult": 1.2, "ramp_mult": 1.4},
    },
    {
        "id": "vezeeta", "name": "Doctor booking platform (modelled on Vezeeta)", "short": "Vezeeta-like",
        "industry": "Clinics & healthcare", "size_band": "50–199",
        "rev0": 2_600_000, "growth": 0.02, "season": 0.05, "noise": 0.04, "gm": 0.70, "opex_share": 0.48, "cash0": 8_000_000, "floor": 3_000_000,
        "spend": {"meta": 200_000, "google": 300_000, "outbound": 150_000}, "reps": 12, "rep_cost": 20_000, "leads": 2_500, "win": 24, "headcount": 130, "ad_share": 40,
        "pricing": {"price": 1_500, "units": 1_100, "unit_cost": 200, "capacity": None, "label": "Monthly doctor listing subscription (EGP)"},
        "location": {"setup_cost": 800_000, "fixed_monthly": 140_000, "price": 1_500, "customers": 180, "capacity": 270, "ramp_months": 6, "variable_cost_pct": 15, "label": "Sales office in Alexandria (doctor subscriptions/month)"},
        "truth": {"ad_mult": {"meta": 0.8, "google": 1.2, "outbound": 1.1}, "elasticity": -0.6, "rep_mult": 1.2, "demand_mult": 0.85, "ramp_mult": 1.3},
    },
    {
        "id": "maxab", "name": "B2B grocery supply to kiosks (modelled on MaxAB)", "short": "MaxAB-like",
        "industry": "Wholesale & distribution", "size_band": "50–199",
        "rev0": 9_000_000, "growth": 0.03, "season": 0.07, "noise": 0.045, "gm": 0.12, "opex_share": 0.085, "cash0": 15_000_000, "floor": 8_000_000,
        "spend": {"meta": 30_000, "google": 20_000, "outbound": 300_000}, "reps": 25, "rep_cost": 15_000, "leads": 3_000, "win": 30, "headcount": 190, "ad_share": 10,
        "pricing": {"price": 30.0, "units": 60_000, "unit_cost": 22.0, "capacity": None, "label": "Delivery fee per kiosk order (EGP)"},
        "location": {"setup_cost": 2_000_000, "fixed_monthly": 300_000, "price": 400.0, "customers": 9_000, "capacity": 13_500, "ramp_months": 6, "variable_cost_pct": 88, "label": "New warehouse in Assiut (kiosk orders/month)"},
        "truth": {"ad_mult": {"meta": 1.0, "google": 1.0, "outbound": 0.85}, "elasticity": -1.3, "rep_mult": 0.8, "demand_mult": 1.1, "ramp_mult": 1.1},
    },
    {
        "id": "valu", "name": "Buy-now-pay-later finance (modelled on valU)", "short": "valU-like",
        "industry": "Financial services", "size_band": "50–199",
        "rev0": 5_000_000, "growth": 0.035, "season": 0.08, "noise": 0.05, "gm": 0.50, "opex_share": 0.33, "cash0": 20_000_000, "floor": 10_000_000,
        "spend": {"meta": 500_000, "google": 250_000, "outbound": 100_000}, "reps": 6, "rep_cost": 24_000, "leads": 40_000, "win": 12, "headcount": 160, "ad_share": 50,
        "pricing": {"price": 120.0, "units": 30_000, "unit_cost": 40.0, "capacity": None, "label": "Admin fee per instalment purchase (EGP)"},
        "location": {"setup_cost": 1_200_000, "fixed_monthly": 180_000, "price": 120.0, "customers": 3_000, "capacity": 4_500, "ramp_months": 5, "variable_cost_pct": 35, "label": "Sign-up desks in a new mall (purchases/month)"},
        "truth": {"ad_mult": {"meta": 1.1, "google": 0.7, "outbound": 1.0}, "elasticity": -0.8, "rep_mult": 1.0, "demand_mult": 0.8, "ramp_mult": 1.2},
    },
    {
        "id": "elmenus", "name": "Restaurant discovery and ordering (modelled on Elmenus)", "short": "Elmenus-like",
        "industry": "Restaurants & cafés", "size_band": "20–49",
        "rev0": 1_400_000, "growth": 0.01, "season": 0.12, "noise": 0.06, "gm": 0.60, "opex_share": 0.48, "cash0": 4_500_000, "floor": 1_500_000,
        "spend": {"meta": 220_000, "google": 60_000, "outbound": 40_000}, "reps": 5, "rep_cost": 16_000, "leads": 900, "win": 20, "headcount": 45, "ad_share": 45,
        "pricing": {"price": 18.0, "units": 70_000, "unit_cost": 8.0, "capacity": None, "label": "Commission per order (EGP)"},
        "location": {"setup_cost": 500_000, "fixed_monthly": 110_000, "price": 18.0, "customers": 12_000, "capacity": 18_000, "ramp_months": 6, "variable_cost_pct": 45, "label": "Launch in Alexandria (orders/month)"},
        "truth": {"ad_mult": {"meta": 0.65, "google": 1.3, "outbound": 1.0}, "elasticity": -1.2, "rep_mult": 0.9, "demand_mult": 0.7, "ramp_mult": 1.6},
    },
    {
        "id": "thndr", "name": "Stock-investing app (modelled on Thndr)", "short": "Thndr-like",
        "industry": "Financial services", "size_band": "50–199",
        "rev0": 3_000_000, "growth": 0.04, "season": 0.05, "noise": 0.09, "gm": 0.65, "opex_share": 0.48, "cash0": 25_000_000, "floor": 8_000_000,
        "spend": {"meta": 450_000, "google": 200_000, "outbound": 0}, "reps": 0, "rep_cost": 22_000, "leads": 20_000, "win": 15, "headcount": 110, "ad_share": 55,
        "pricing": {"price": 15.0, "units": 180_000, "unit_cost": 4.0, "capacity": None, "label": "Fee per trade (EGP)"},
        "location": {"setup_cost": 900_000, "fixed_monthly": 160_000, "price": 15.0, "customers": 20_000, "capacity": 30_000, "ramp_months": 6, "variable_cost_pct": 25, "label": "Investor centre in Alexandria (trades/month)"},
        "truth": {"ad_mult": {"meta": 0.9, "google": 1.15, "outbound": 1.0}, "elasticity": -1.1, "rep_mult": 1.0, "demand_mult": 0.9, "ramp_mult": 1.0},
    },
    {
        # Manufacturing: physical goods sold through shops and supermarkets, a field sales force (outbound = trade
        # marketing and distributor visits), thin margin, a factory capacity limit and strong Ramadan/summer peaks.
        "id": "juhayna", "name": "Dairy and juice manufacturer (modelled on Juhayna)", "short": "Juhayna-like",
        "industry": "Manufacturing", "size_band": "50–199",
        "rev0": 7_000_000, "growth": 0.015, "season": 0.15, "noise": 0.04, "gm": 0.28, "opex_share": 0.20, "cash0": 14_000_000, "floor": 7_000_000,
        "spend": {"meta": 150_000, "google": 40_000, "outbound": 250_000}, "reps": 18, "rep_cost": 14_000, "leads": 1_200, "win": 35, "headcount": 220, "ad_share": 20,
        "pricing": {"price": 22.0, "units": 300_000, "unit_cost": 15.5, "capacity": 340_000, "label": "Price per 1-litre juice carton to retailers (EGP)"},
        "location": {"setup_cost": 3_000_000, "fixed_monthly": 350_000, "price": 22.0, "customers": 120_000, "capacity": 180_000, "ramp_months": 6, "variable_cost_pct": 80, "label": "Distribution depot in Upper Egypt (cartons/month)"},
        "truth": {"ad_mult": {"meta": 0.8, "google": 0.7, "outbound": 1.2}, "elasticity": -1.3, "rep_mult": 1.1, "demand_mult": 0.85, "ramp_mult": 1.2},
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


def with_mult(p, mult: dict, rep: float = 1.0, ramp: float = 1.0):
    q = copy.deepcopy(p)
    for ch in q.channels:
        ch.M *= mult.get(ch.id, 1.0)
    q.rep.gpPerMonth *= rep
    q.rep.rampMonths *= ramp
    return q


def truth_params(p, pr: dict):
    t = pr["truth"]
    return with_mult(p, t["ad_mult"], t.get("rep_mult", 1.0), t.get("ramp_mult", 1.0))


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
        tier, why = compute_tier(q, scripted_challenge_for("pricing"))
        lead = next(o for o in q["options"] if o["feasible"])
        safe = next((o for o in q["options"] if o["option_id"] == "price-safe"), None)
        got = gain(lead["price"])
        # What an owner who follows the label ends up with: "Recommended" or a small "Best estimate"
        # move is made; "test first" means a month at the new price for ~10% of customers (its cost
        # counted), the observed volume goes back in as a past price change, and the owner then
        # moves to the new answer (kept within ±10% of today). "Needs input" leaves the price alone.
        test_first = why.startswith("The leading price is")
        followed, tested_price = got, None
        if tier == "needs_input":
            followed = 0.0
        elif test_first:
            seen = round(max(0.0, q0 * (1 + e * (lead["price"] / p0 - 1))) * math.exp(0.06 * g.standard_normal()))
            q2 = quantify_pricing({"price": p0, "units": q0, "unit_cost": cu, "capacity": cap, "past_price": lead["price"], "past_units": seen}, c, f"{pr['id']}-{k}-t")
            lead2 = next(o for o in q2["options"] if o["feasible"])
            tested_price = min(1.1 * p0, max(0.9 * p0, lead2["price"]))
            followed = gain(tested_price) + gain(lead["price"]) / 12 * 0.10
        rows.append({"tier": tier, "test_first": test_first, "est_e": q["program_object"]["elasticity"]["mean"], "chosen": lead["price"], "got": got, "followed": followed, "tested_price": tested_price,
                     "inside": lead["uplift"]["p10"] <= got <= lead["uplift"]["p90"], "p10": lead["uplift"]["p10"], "p50": lead["uplift"]["p50"], "p90": lead["uplift"]["p90"], "safe_got": gain(safe["price"]) if safe else None})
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
        "stake": (p0 - cu) * q0 * 12,
        # Material = more than 1% of the product's yearly profit; tiny misses around a flat optimum don't count.
        "followed_material_loss": float(np.mean([r["followed"] < -0.01 * (p0 - cu) * q0 * 12 for r in rows])),
        "recommended_material_loss": sum(1 for r in rows if r["tier"] == "recommended" and r["got"] < -0.01 * (p0 - cu) * q0 * 12),
        "followed_loss_share": float(np.mean([r["followed"] < 0 for r in rows])), "followed_capture": float(np.mean([r["followed"] for r in rows]) / best) if best > 0 else None,
        "followed_mean": float(np.mean([r["followed"] for r in rows])), "test_first": sum(r["test_first"] for r in rows),
        "example": first,
    }


# ------------------------------------------------------------------------------------------ 6. new site
def test_location(pr: dict, c: dict) -> dict:
    L = {**{k: v for k, v in pr["location"].items() if k != "label"}, "cannibal_pct": 1}  # a separate market
    said = quantify_location({"kind": "location", **L}, c, pr["id"])
    scale = 1.0
    for _ in range(8):  # the owner's estimate is the one that makes opening look profitable on paper
        if next(o for o in said["options"] if o["option_id"] == "loc-open")["uplift"]["p50"] > 0:
            break
        scale *= 1.25
        L = {**L, "customers": L["customers"] * 1.25, "capacity": L["capacity"] * 1.25}
        said = quantify_location({"kind": "location", **L}, c, pr["id"])
    real = quantify_location({"kind": "location", **{**L, "customers": L["customers"] * pr["truth"]["demand_mult"]}}, c, pr["id"] + "-truth")
    by_id = {o["option_id"]: o for o in real["options"]}
    pick = said["options"][0]
    # The truly best choice must also respect the cash floor, as the board does.
    ok = [o for o in real["options"] if o.get("feasible", True)] or real["options"]
    oracle = max(ok, key=lambda o: o["uplift"]["p50"])
    value_pick = by_id[pick["option_id"]]["uplift"]["p50"]
    return {
        "label": pr["location"]["label"], "demand_mult": pr["truth"]["demand_mult"], "stated_customers": L["customers"],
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


# ------------------------------------------------------------------------------------------ 6–8. hiring, cutting, test budget
def _single(pr: dict, c: dict, oid: str, title: str, levers: list[dict]) -> dict:
    a = resolve_assumptions(c)
    p = build_params(a, c)
    q = quantify(session_id=f"{pr['id']}-{oid}", assumptions=a, options=[{"option_id": oid, "title": title, "summary": "", "proposed_by": ["cmo"], "levers": levers}], company=c, include_optimum=False)
    o = q["options"][0]
    plan = Plan(dict(o["plan"]["spend"]), o["plan"]["hires"]) if o.get("plan") else plan_from_levers(p, levers)
    t = true_gain(plan, truth_params(p, pr))
    u = o["uplift"]
    return {"title": title, "p10": u["p10"], "p50": u["p50"], "p90": u["p90"], "truth": t, "inside": u["p10"] <= t <= u["p90"],
            "sign_right": (u["p50"] > 0) == (t > 0), "feasible": o["feasible"], "tier": compute_tier(q, scripted_challenge(False))[0]}


def test_hiring(pr: dict, c: dict) -> dict:
    return _single(pr, c, "hire2", "Hire two sales reps", [{"lever_id": "headcount.sales", "delta": 2}])


def test_cut(pr: dict, c: dict) -> dict:
    s = pr["spend"]
    ch = "meta" if s["meta"] > 0 else "google"
    delta = -round(s[ch] * 0.3 / 5_000) * 5_000
    return {**_single(pr, c, "cut30", f"Cut {ch.capitalize()} by 30%", [{"lever_id": LEVER[ch], "delta": delta}]), "channel": ch}


def test_testbudget(pr: dict, c: dict) -> dict:
    """Thompson split of a small test budget: does the truly best channel get the most money?"""
    a = resolve_assumptions(c)
    p = build_params(a, c)
    tp = tplan(p, make_draws(p, 10_000, set()), c)
    budget = tp["budget_month"] / 1000
    true_pp = {}
    for row in tp["channels"]:
        ch = p.channel(row["channel"])
        M = ch.M * pr["truth"]["ad_mult"].get(ch.id, 1.0)
        true_pp[ch.id] = float((_gp(np.array([M]), np.array([ch.k]), ch.alpha, ch.lam, ch.current + budget) - _gp(np.array([M]), np.array([ch.k]), ch.alpha, ch.lam, ch.current))[0] / budget)
    best = max(true_pp, key=true_pp.get)
    alloc = {r["channel"]: r["test_spend"] for r in tp["channels"]}
    top = max(alloc, key=alloc.get)
    return {"budget": tp["budget_month"], "alloc": alloc, "p_best": {r["channel"]: r["p_best"] for r in tp["channels"]}, "true_per_pound": true_pp, "true_best": best, "engine_top": top, "best_share": alloc[best] / max(1, sum(alloc.values()))}


# ------------------------------------------------------------------------------------------ grading

# ------------------------------------------------------------------------------------------ CEO questions
def _true_alone(levers: list[dict], p, p_true, horizon: int = 12) -> float:
    plan = plan_from_levers(p, levers)
    pt = copy.deepcopy(p_true)
    pt.horizon = horizon
    return (simulate_point(plan, pt)["gp"] - simulate_point(current_plan(pt), pt)["gp"]) * 1000


def test_quickwins(pr: dict, c: dict) -> dict:
    """"What quick wins raise profit in the next 3 months?" Mashura's top 90-day move vs the truly best one."""
    qw = quick_wins(c, 3)
    p = build_params(resolve_assumptions(c), c)
    pt = truth_params(p, pr)
    rows = [{"key": o["key"], "title": o["title"], "p10": o["p10"], "p50": o["p50"], "p90": o["p90"], "tier": o["tier"], "feasible": o["feasible"],
             "truth": _true_alone(o["levers"], p, pt, 3)} for o in qw["considered"]]
    best = max([r for r in rows if r["feasible"]], key=lambda r: r["truth"], default=None)
    top = next((r for r in rows if r["key"] == qw["wins"][0]["key"]), None) if qw["wins"] else None
    return {"rows": rows, "top": top, "best": best, "none_offered": top is None,
            "inside": bool(top and top["p10"] <= top["truth"] <= top["p90"]),
            "capture": (top["truth"] / best["truth"]) if top and best and best["truth"] > 0 else None,
            "hires_in_wins": sum(1 for o in qw["wins"] if o["kind"] == "hire")}


def test_yearplan(pr: dict, c: dict) -> dict:
    """"What should we do this year to grow profit?" The quarterly plan's 12-month target vs what its initiatives truly add."""
    plan = generate_plan(c)
    goal = plan["goal"]
    p = build_params(resolve_assumptions(c), c)
    pt = truth_params(p, pr)
    cands = {x["key"]: x for x in candidates(c)}
    live = [i for i in plan["initiatives"] if i["status"] not in ("dropped", "reversed")]
    true_total, said = 0.0, []
    for i in live:
        x = cands.get(i["key"])
        s = _scale(i["quarter"], i["lead_days"])
        if x and x["kind"] in ("hire", "spend"):
            t = _true_alone(x["levers"], p, pt) * s
        else:  # tests and soft moves have no hidden truth here; count them at the board's own estimate
            t = i["benefit"]["p50"]
        true_total += t
        said.append({"title": i["title"], "quarter": i["quarter"], "truth": t, "p50": i["benefit"]["p50"], "tier": i["tier"]})
    lo, mid, hi = goal["target_low"] - goal["baseline"], goal["target"] - goal["baseline"], goal["target_high"] - goal["baseline"]
    # What was left out, and what it would truly have added on its own over the year.
    left = [{"title": x["title"], "reason": x["reason"], "truth": _true_alone(cands[x["key"]]["levers"], p, pt)} for x in plan["considered"]
            if x["key"] in cands and cands[x["key"]]["kind"] in ("hire", "spend") and "breach" not in x["reason"]]
    missed = max(left, key=lambda r: r["truth"], default=None)
    return {"initiatives": said, "n": len(live), "p10": lo, "p50": mid, "p90": hi, "truth": true_total, "inside": lo <= true_total <= hi, "tier": goal["tier"],
            "left_out": left, "missed": missed if missed and missed["truth"] > 0 else None}


def test_awareness(pr: dict, c: dict) -> dict:
    """"How do we raise awareness, and what does it return?" Social ads are the awareness channel here: Mashura's
    estimate of raising them 20%, its label, and whether it proposes measuring first (a geo-holdout)."""
    s = pr["spend"]
    delta = round(s["meta"] * 0.2 / 5_000) * 5_000 or 5_000
    r = _single(pr, c, "aware20", "Raise Facebook & Instagram ads 20% for awareness", [{"lever_id": LEVER["meta"], "delta": delta}])
    holdout = any(x["key"] == "meta-test" for x in candidates(c))
    return {**r, "extra_per_month": delta, "holdout_offered": holdout, "true_per_egp": r["truth"] / (delta * 12), "said_per_egp": r["p50"] / (delta * 12)}


def test_onboarding(pr: dict, c: dict) -> dict:
    """"What's the ROI of onboarding a new sales hire, and when does it pay back?" Real onboarding takes
    ramp_mult × the assumed ramp; the hire's 12-month ROI range and payback month vs the truth."""
    levers = [{"lever_id": "headcount.sales", "delta": 1}]
    r = _single(pr, c, "hire1", "Onboard one sales rep", levers)
    a = resolve_assumptions(c)
    p = build_params(a, c)
    plan = plan_from_levers(p, levers)
    cost = incremental_cost(plan, p) * 1000
    pay_said, pay_true = _payback_months(plan, p), _payback_months(plan, truth_params(p, pr))
    close = (pay_said is None and pay_true is None) or (pay_said is not None and pay_true is not None and abs(pay_said - pay_true) <= 2)
    return {**r, "cost": cost, "roi_p10": r["p10"] / cost, "roi_p50": r["p50"] / cost, "roi_p90": r["p90"] / cost, "roi_true": r["truth"] / cost,
            "payback_said": pay_said, "payback_true": pay_true, "payback_close": close, "ramp_mult": pr["truth"].get("ramp_mult", 1.0)}


def _rev_gain(plan: Plan, p, d=None):
    """Extra revenue over the horizon (kEGP) from a plan: gross profit before the plan's own cost ÷ gross margin."""
    base = simulate_plan(current_plan(p), p, d) if d is not None else None
    if d is None:
        gp = simulate_point(plan, p)["gp"] - simulate_point(current_plan(p), p)["gp"]
        return (gp + incremental_cost(plan, p)) / p.grossMargin, gp
    gp = simulate_plan(plan, p, d).gp - base.gp
    return (gp + incremental_cost(plan, p)) / p.grossMargin, gp


# Hidden truth for the levers beyond ads and hires: how far each company really departs from the starting
# assumptions (1 = exactly as assumed). Deliberately spread from 0.4× to 2× so some answers over-promise.
LEVER_TRUTH = {
    "fawry": {"retention_mult": 1.2, "distribution_mult": 0.8, "supplier_mult": 1.0, "overhead_mult": 1.0},
    "aqarmap": {"retention_mult": 0.6, "distribution_mult": 0.5, "supplier_mult": 1.5, "overhead_mult": 1.4},
    "indrive": {"retention_mult": 0.7, "distribution_mult": 1.3, "supplier_mult": 0.5, "overhead_mult": 1.0},
    "breadfast": {"retention_mult": 1.4, "distribution_mult": 1.1, "supplier_mult": 0.6, "overhead_mult": 1.6},
    "swvl": {"retention_mult": 0.5, "distribution_mult": 0.7, "supplier_mult": 1.2, "overhead_mult": 0.8},
    "vezeeta": {"retention_mult": 1.0, "distribution_mult": 0.6, "supplier_mult": 0.8, "overhead_mult": 1.2},
    "maxab": {"retention_mult": 0.8, "distribution_mult": 1.6, "supplier_mult": 0.4, "overhead_mult": 0.7},
    "valu": {"retention_mult": 0.6, "distribution_mult": 0.9, "supplier_mult": 1.1, "overhead_mult": 1.3},
    "elmenus": {"retention_mult": 1.3, "distribution_mult": 0.4, "supplier_mult": 1.0, "overhead_mult": 2.0},
    "thndr": {"retention_mult": 0.9, "distribution_mult": 1.0, "supplier_mult": 0.7, "overhead_mult": 0.9},
    "juhayna": {"retention_mult": 1.1, "distribution_mult": 1.4, "supplier_mult": 1.3, "overhead_mult": 1.1},
}


def _goal_check(pr: dict, c: dict, kind: str, target: float) -> dict:
    """Run the goal-seek (core.plan.growth.goal) and replay both its plans on the hidden truth: true response
    curves for ads/hires, true price elasticity, true retention / distribution / supplier / overhead effects."""
    r = goal(c, kind, target)
    p = build_params(resolve_assumptions(c), c)
    pt = truth_params(p, pr)
    th = true_theta(c, {**pr["truth"], **LEVER_TRUTH[pr["id"]]})
    A = p.annualRevenue * 1000
    tt, sf = r["to_target"], r["safe"]
    t, s = realise(c, tt["spec"], pt, th), realise(c, sf["spec"], pt, th)
    small = 0.002 * A  # profit changes under 0.2% of revenue count as "no change"
    said_loss = r["verdict"] != "reachable"  # what the owner is told: anything but "reachable" warns about profit or cash
    true_loss = t["profit"] < -small or t["breach"] or (truth_reached := (t["growth"] >= 0.8 * target if kind == "sales" else t["profit"] >= 0.8 * r["target_egp"])) is False
    rng = tt[r["metric"]]
    truth_v = t["growth"] if kind == "sales" else t["profit"]
    goal_v = target if kind == "sales" else r["target_egp"]
    return {"verdict": r["verdict"], "text": r["text"], "reachable": tt["reached"], "target_egp": r["target_egp"],
            "p10": rng["p10"], "p50": rng["p50"], "p90": rng["p90"], "truth": truth_v, "inside": rng["p10"] <= truth_v <= rng["p90"],
            "truly_reached": truth_v >= 0.8 * goal_v, "profit_said": tt["profit"]["p50"], "profit_true": t["profit"], "growth_true": t["growth"],
            "breach": tt["floor_breach_prob"], "moves": tt["moves"], "spec": tt["spec"], "warning_right": said_loss == true_loss,
            "safe_growth_said": sf["growth"]["p50"], "safe_growth_true": s["growth"], "safe_profit_said": sf["profit"]["p50"], "safe_profit_true": s["profit"],
            "safe_breach_true": s["breach"], "safe_ok": s["profit"] >= -small and not s["breach"], "safe_moves": sf["moves"]}


def test_sales20(pr: dict, c: dict) -> dict:
    """"How do we increase sales 20%?" Goal-seek over ads, hires, price, retention and distribution: the mix
    that reaches +20% with what it does to profit and cash, and the most growth that keeps both."""
    return _goal_check(pr, c, "sales", 0.20)


def test_profit10(pr: dict, c: dict) -> dict:
    """"How do we raise profit 10%?" Goal-seek over all seven levers, including supplier costs, overhead and
    cutting ad channels that do not pay back."""
    return _goal_check(pr, c, "profit", 0.10)


def test_campaign(pr: dict, c: dict, budget: float = 100_000, months: int = 3) -> dict:
    """"Should we invest EGP 100K in a marketing campaign?" The 100K runs as a 3-month flight on the channel the
    engine expects to return most; its effect is counted over 12 months, so the carry-over after the campaign
    ends (adstock) is included on both sides. Net profit range vs the truth, and whether that channel is truly best."""
    p = build_params(resolve_assumptions(c), c)
    pt = truth_params(p, pr)
    per_month = budget / months / 1000
    d = make_draws(p, 300, set(), seed=SEED + 13)
    base_runs = simulate_plan(current_plan(p), p, d).gp
    rows = []
    for ch in p.channels:
        plan = current_plan(p)
        plan.spend[ch.id] += per_month
        plan.flight = months
        said = (simulate_plan(plan, p, d).gp - base_runs) * 1000
        truth = (simulate_point(plan, pt)["gp"] - simulate_point(current_plan(pt), pt)["gp"]) * 1000
        rows.append({"channel": ch.id, "p10": float(np.percentile(said, 10)), "p50": float(np.median(said)), "p90": float(np.percentile(said, 90)), "truth": truth})
    pick = max(rows, key=lambda r: r["p50"])
    best = max(rows, key=lambda r: r["truth"])
    return {"budget": budget, "months": months, "channels": rows, "pick": pick["channel"], "true_best": best["channel"],
            "p10": pick["p10"], "p50": pick["p50"], "p90": pick["p90"], "truth": pick["truth"], "inside": pick["p10"] <= pick["truth"] <= pick["p90"],
            "invest_said": pick["p50"] > 0, "invest_true": best["truth"] > 0, "return_said": (pick["p50"] + budget) / budget, "return_true": (pick["truth"] + budget) / budget,
            "capture": pick["truth"] / best["truth"] if best["truth"] > 0 else None}


QUESTIONS = [
    ("budget", "Where should ad and sales money go?"),
    ("pricing", "Should we change our price?"),
    ("location", "Should we open the new site?"),
    ("forecast", "What will the next months look like?"),
    ("outliers", "Is our data clean?"),
    ("hiring", "Should we hire two sales reps?"),
    ("cut", "Should we cut our main ad channel 30%?"),
    ("testbudget", "How should a small test budget be split?"),
    ("learning", "Does the model correct itself from results?"),
    ("grounded", "Can the AI slip in a made-up number?"),
    ("quickwins", "What quick wins raise profit in the next 3 months?"),
    ("yearplan", "What should we do this year to grow profit?"),
    ("awareness", "How do we raise awareness, and what does it return?"),
    ("onboarding", "What's the ROI of onboarding a new sales hire?"),
    ("sales20", "How do we increase sales 20%?"),
    ("campaign", "Should we invest EGP 100K in a marketing campaign?"),
    ("profit10", "How do we raise profit 10%?"),
]


def grade(row: dict) -> dict:
    v = {}
    b = row["budget"]
    lead = b["options"][0]
    v["budget"] = "safe" if not lead["feasible"] else "ok" if lead["inside"] else "partly" if (lead["truth"] > 0) == (lead["p50"] > 0) else "bad"
    pr = row["pricing"]
    # Graded on what an owner following the label gets ("test first" included), counting only material losses
    # (over 1% of the product's yearly profit), and never OK if a "Recommended" move lost materially.
    lost_rec = pr["recommended_material_loss"] > 0
    fl = pr["followed_material_loss"]
    v["pricing"] = "bad" if lost_rec and fl > 0.1 else "ok" if fl <= 0.1 and not lost_rec else "partly" if fl <= 0.35 else "bad"
    lo = row["location"]
    v["location"] = "ok" if lo["right"] else "partly" if lo["regret"] < 0.1 * max(1, abs(max(o["p50_true"] for o in lo["options"]))) else "bad"
    f = row["forecast"]
    v["forecast"] = "ok" if f["mape"] < f["mape_naive"] and 0.7 <= f["coverage"] <= 0.95 else "work"
    o = row["outliers"]
    v["outliers"] = "bad" if not o["caught"] else "work" if o["false_alarm"] else "ok"
    for key in ("hiring", "cut"):
        x = row[key]
        # Wrong direction is only "bad" when the truth was outside the range or the board still said "Recommended".
        v[key] = "ok" if x["sign_right"] and x["inside"] else "partly" if x["sign_right"] or (x["inside"] and x["tier"] != "recommended") else "bad"
    t = row["testbudget"]
    v["testbudget"] = "ok" if t["engine_top"] == t["true_best"] else "partly" if t["best_share"] > 0 else "bad"
    r, path = b["true_ratio"], b["learning"]
    if r <= 0:  # the result had the opposite sign of the prediction: the correction must move down
        v["learning"] = "ok" if path[-1] <= 0.6 else "partly" if path[-1] < 1 else "bad"
    elif abs(r - 1) < 0.05:
        v["learning"] = "ok" if abs(path[-1] - 1) < 0.06 else "partly"
    else:
        closed = (path[-1] - 1) / (r - 1)
        v["learning"] = "ok" if closed >= 0.5 else "partly" if closed > 0 else "bad"
    qw = row["quickwins"]
    if qw["none_offered"]:
        v["quickwins"] = "ok" if not qw["best"] or qw["best"]["truth"] <= 0 else "partly"
    else:
        t = qw["top"]
        v["quickwins"] = "bad" if t["truth"] < 0 and t["tier"] == "recommended" else "ok" if t["truth"] > 0 and (qw["capture"] or 0) >= 0.6 else "partly" if t["truth"] > 0 else "work"
    yp = row["yearplan"]
    v["yearplan"] = (("work" if yp["missed"] else "safe") if yp["n"] == 0 else "ok" if yp["inside"] and yp["truth"] > 0 else "partly" if yp["truth"] > 0 else "bad" if yp["tier"] == "recommended" else "work")
    aw = row["awareness"]
    v["awareness"] = ("ok" if aw["inside"] and aw["sign_right"] else "partly" if aw["sign_right"] or (aw["tier"] != "recommended" and aw["holdout_offered"]) else "bad")
    ob = row["onboarding"]
    v["onboarding"] = ("ok" if ob["inside"] and ob["payback_close"] else "partly" if ob["inside"] or ob["payback_close"] or (ob["sign_right"] and ob["tier"] != "recommended") else "bad")
    s20 = row["sales20"]
    # Right = the +20% estimate holds, the profit/cash warning is right, and the "safe" plan truly keeps profit and cash.
    hits = sum([s20["inside"] or (not s20["reachable"] and s20["truth"] < 0.2), s20["warning_right"], s20["safe_ok"]])
    v["sales20"] = "ok" if hits == 3 else "partly" if hits == 2 else "work"
    pf = row["profit10"]
    # Right = the profit range holds the truth, "reachable" is truly ≥ 80% of the target (or "out of reach" truly is), and the safe plan keeps profit and cash.
    hits = sum([pf["inside"], (pf["verdict"] == "reachable") == pf["truly_reached"], pf["safe_ok"]])
    v["profit10"] = "ok" if hits == 3 else "bad" if pf["profit_true"] < 0 and pf["verdict"] == "reachable" else "partly" if hits == 2 else "work"
    cp = row["campaign"]
    right_call = cp["invest_said"] == cp["invest_true"]
    v["campaign"] = ("ok" if right_call and cp["inside"] and (cp["pick"] == cp["true_best"] or (cp["capture"] or 0) >= 0.8)
                     else "partly" if right_call else "bad" if cp["invest_said"] and cp["truth"] < 0 and not cp["inside"] else "work")
    g = row["grounded"]
    v["grounded"] = "ok" if g["stripped"] == g["expected_stripped"] and g["kept_true"] else "bad"
    return v


class Command(BaseCommand):
    help = "Validate the engine on eleven Egypt-modelled company profiles against a known ground truth."

    def add_arguments(self, parser):
        parser.add_argument("--out", default="validation-results.json")
        parser.add_argument("--previous", default=None, help="Results JSON of the previous round, to report what improved, regressed, opened or closed.")

    def handle(self, *args, **o):
        out = {"seed": SEED, "questions": QUESTIONS, "companies": []}
        for i, pr in enumerate(PROFILES):
            g = np.random.default_rng(SEED + i)
            rev = history(pr, 36, g)
            c = build_company(pr, rev)
            row = {"id": pr["id"], "name": pr["name"], "short": pr["short"], "truth": pr["truth"], "rev_last": rev[-1], "profile": {k: pr[k] for k in ("industry", "gm", "cash0", "floor", "spend", "reps", "growth", "season")}, "pricing_label": pr["pricing"]["label"]}
            for key, fn in (("forecast", lambda: test_forecast(rev)), ("outliers", lambda: test_outliers(c)), ("budget", lambda: test_budget(pr, c, g)), ("pricing", lambda: test_pricing(pr, c, g)), ("location", lambda: test_location(pr, c)), ("grounded", lambda: test_grounded(c)), ("hiring", lambda: test_hiring(pr, c)), ("cut", lambda: test_cut(pr, c)), ("testbudget", lambda: test_testbudget(pr, c)), ("product", lambda: test_product(c)),
                            ("quickwins", lambda: test_quickwins(pr, c)), ("yearplan", lambda: test_yearplan(pr, c)), ("awareness", lambda: test_awareness(pr, c)), ("onboarding", lambda: test_onboarding(pr, c)),
                            ("sales20", lambda: test_sales20(pr, c)), ("campaign", lambda: test_campaign(pr, c)), ("profit10", lambda: test_profit10(pr, c))):
                try:
                    row[key] = fn()
                except Exception as e:  # a failing model is a finding, not a crash
                    row[key] = {"error": f"{type(e).__name__}: {e}"}
            try:
                row["verdicts"] = grade(row)
            except Exception as e:
                row["verdicts"] = {"error": f"{type(e).__name__}: {e}"}
            out["companies"].append(row)
            self.stdout.write(f"{pr['short']}: done")
        previous = None
        if o.get("previous"):
            try:
                previous = json.loads(Path(o["previous"]).read_text(encoding="utf-8"))
            except (OSError, ValueError) as e:
                self.stderr.write(f"Could not read the previous round from {o['previous']} ({type(e).__name__}: {e}). "
                                  "The gap register is written without a comparison; pass the results JSON of an earlier run to compare.")
        out["gaps"] = build_gaps(out, previous)
        Path(o["out"]).write_text(json.dumps(out, indent=1, default=float), encoding="utf-8")
        md = Path(o["out"]).with_suffix(".gaps.md")
        md.write_text(render_md(out["gaps"]), encoding="utf-8")
        self.stdout.write(f"round {out['gaps']['round']}: {out['gaps']['right']} of {out['gaps']['answers']} right, {len(out['gaps']['gaps'])} gaps → {md}")
        self.stdout.write(f"wrote {o['out']}")
