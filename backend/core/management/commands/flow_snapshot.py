"""
Write the worked example shown on the public /flow page.

A small, made-up course business ("Miller Space Lab") with round numbers asks the board four
questions: more students from ads, the course price, a second lab, and how to grow sales 20%. Every number on the page comes
from running the real engine on this company, in process, with the scripted advisor text (the text a
session uses when no GEMINI_API_KEY is set). Nothing is stored in the database.

    python manage.py flow_snapshot            # writes ../src/lib/flow-snapshot.json
"""

from __future__ import annotations

import json
from pathlib import Path

from django.core.management.base import BaseCommand

from core.analytics import derive_snapshot
from core.board.agents import OWNERSHIP, PROTOCOL, ROLE, scripted_challenge, scripted_challenge_for, scripted_frame
from core.board.briefing import metric_facts
from core.board.groundedness import check_groundedness, grounded_to_string
from core.board.llm import model_name, provider
from core.board.orchestrator import compute_tier
from core.lib.company import sample_company
from core.plan.growth import goal
from core.quant.decisions import quantify_location, quantify_pricing
from core.quant.model import build_params, hill_scalar, resolve_assumptions
from core.quant.milp import Extra
from core.quant.quantify import DRAWS, SEED, quantify

NAME = "Miller Space Lab"
PRICE, STUDENTS, ENQUIRIES = 600, 40, 160
REVENUE = PRICE * STUDENTS  # 24,000
DIRECT = 2_400  # payment fees and materials, 10%
OPEX = 15_000  # rent 6,000 · instructor 6,000 · Meta ads 3,000
META = 3_000
FLOOR = 30_000

PRICING = {"kind": "pricing", "price": PRICE, "units": STUDENTS, "unit_cost": 60, "capacity": 50, "past_price": 500, "past_units": 46}
LOCATION = {"kind": "location", "setup_cost": 120_000, "fixed_monthly": 9_000, "price": PRICE, "customers": 30, "capacity": 45, "ramp_months": 6}


def r(x):
    return int(round(float(x)))


def company() -> dict:
    c = sample_company("flow")
    cash = 40_000
    months = []
    for m in c["months"][-12:]:
        cash += REVENUE - DIRECT - OPEX
        months.append({**m, "revenue": float(REVENUE), "direct_cost": float(DIRECT), "opex": float(OPEX), "cash": float(cash)})
    c["months"] = months
    c["profile"].update({"name": NAME, "industry": "Education & training", "size_band": "1–9", "revenue_band": "Under 3M"})
    c["objective"].update({"cash_floor": FLOOR, "max_headcount": 3, "revenue_plan_monthly": 28_000})
    c["commercial"] = {"spend_meta": META, "spend_google": 0, "spend_outbound": 0, "leads_per_month": ENQUIRIES, "sales_reps": 0, "rep_cost": None, "win_rate_pct": 25, "headcount": 3, "pipeline_coverage": None, "utilization_pct": None, "top_client_share_pct": None, "ad_sales_share_pct": 70}
    c.pop("calibration", None)
    return c


def opt(o: dict) -> dict:
    u = o["uplift"]
    return {"option_id": o["option_id"], "title": o["title"], "p10": r(u["p10"]), "p50": r(u["p50"]), "p90": r(u["p90"]), "p_positive": round(o["p_positive"], 3), "breach": round(o["floor_breach_prob"], 3), "feasible": o["feasible"]}


class Command(BaseCommand):
    help = "Write the /flow worked example (src/lib/flow-snapshot.json)."

    def handle(self, *args, **opts):
        c = company()
        snap = derive_snapshot(c)
        out: dict = {
            "llm": {"provider": provider(), "model": model_name() or "gemini-3.6-flash"},
            "draws": DRAWS,
            "seed": SEED,
            "company": {
                "name": NAME,
                "price": PRICE, "students": STUDENTS, "enquiries": ENQUIRIES, "revenue": REVENUE, "direct": DIRECT, "opex": OPEX,
                "meta": META, "profit": REVENUE - DIRECT - OPEX, "cash": r(c["months"][-1]["cash"]), "floor": FLOOR, "ad_share": 70,
            },
            "gates": [{"label": g["label"], "status": g["status"], "observed": g["observed"]} for g in snap["data_health"]["gates"]],
        }

        # ---- 1. More students from ads --------------------------------------------------
        q1 = "How do I get more students from ads?"
        frame = scripted_frame(q1)
        # No outbound team at this lab: the editable 'outbound can absorb' assumption is 0.
        a = [{**x, "value": 0} if x["id"] == "a-absorb" else x for x in resolve_assumptions(c)]
        p = build_params(a, c)
        chans = []
        for ch in p.channels:
            if ch.id == "outbound":
                continue
            chans.append({"id": ch.id, "label": ch.label, "current": r(ch.current * 1000), "M": r(ch.M * 1000), "half_sat": r(ch.k * (1 - ch.lam) * 1000), "k_adstock": r(ch.k * 1000), "alpha": ch.alpha, "lam": ch.lam, "sigma": round(ch.sigmaM, 2), "ub": r(max(ch.ub * 1000, 6000))})
        options = [
            {"option_id": "cmo-1", "title": "Raise Meta to 4,500 a month", "summary": "", "proposed_by": ["cmo"], "levers": [{"lever_id": "spend.channel.meta", "delta": 1500}]},
            {"option_id": "cmo-2", "title": "Start Google at 1,500 a month", "summary": "", "proposed_by": ["cmo"], "levers": [{"lever_id": "spend.channel.google", "delta": 1500}]},
        ]
        q = quantify(session_id="flow", assumptions=a, options=options, company=c, constraints=[Extra("max_new_hires", 0)])
        tier, reason = compute_tier(q, scripted_challenge(False))
        meta = p.channel("meta")
        out["ads"] = {
            "question": q1,
            "frame": {"decision_class": frame["decision_class"], "framing": frame["framing"]},
            "proposal": {"stance": "propose", "position": "Meta brings most of our students today. I propose raising it by half, and testing Google as a second channel.", "options": [{"title": o["title"], "levers": o["levers"]} for o in options]},
            "channels": chans,
            "step": r(p.spendStep * 1000),
            "meta_now_gp": r(meta.M * hill_scalar(meta.current / (1 - meta.lam), meta.k, meta.alpha) * 1000),
            "options": [opt(o) for o in q["options"]],
            "plans": {o["option_id"]: {k: r(v * 1000) for k, v in o["plan"]["spend"].items() if k != "outbound"} for o in q["options"]},
            "tier": tier,
            "reason": reason,
            "chance": {k: q["chance_constraint"][k] for k in ("stress_z", "met")} if q.get("chance_constraint") else None,
            "solver": {"variables": q["solver"]["variables"], "constraints": q["solver"]["constraints"], "runtime_ms": q["solver"]["runtime_ms"]},
            "test_plan": q["test_plan"],
        }

        # ---- 2. The course price ---------------------------------------------------------
        qp = quantify_pricing(PRICING, c, "flow")
        tier_p, reason_p = compute_tier(qp, scripted_challenge_for("pricing"))
        lead = next(o for o in qp["options"] if o["feasible"])
        out["pricing"] = {
            "question": "Should I raise the course price from 600?",
            "inputs": {k: v for k, v in PRICING.items() if k != "kind"},
            "elasticity": qp["program_object"]["elasticity"],
            "options": [{**opt(o), "price": r(o["price"]), "volume": round(o["volume_p50"], 1)} for o in qp["options"]],
            "chart": qp["analysis"]["chart"]["points"],
            "lead": lead["title"],
            "tier": tier_p,
            "reason": reason_p.replace("today's plan", "not doing it"),
            "grid": qp["program_object"]["grid"],
        }

        # ---- 3. A second lab ----------------------------------------------------------------
        ql = quantify_location(LOCATION, c, "flow")
        tier_l, reason_l = compute_tier(ql, scripted_challenge_for("new_location"))
        if tier_l == "recommended":
            tier_l, reason_l = "directional", "The student numbers are your estimate, not a measurement. Pre-registrations or a pilot would turn this into a firm recommendation."
        out["location"] = {
            "question": "Should I open a second lab?",
            "inputs": {k: v for k, v in LOCATION.items() if k != "kind"},
            "options": [{**opt(o), "payback": o.get("payback_p50"), "p_payback": round(o["p_payback"], 3), "breakeven": r(o["breakeven"]), "p_go": round(o["p_go"], 3) if o.get("p_go") is not None else None} for o in ql["options"]],
            "rows": ql["analysis"]["rows"],
            "chart": ql["analysis"]["chart"]["points"],
            "chart_title": ql["analysis"]["chart"]["title"],
            "tier": tier_l,
            "reason": reason_l.replace("today's plan", "not doing it"),
        }

        # ---- 4. Grow sales 20% (goal-seek over all seven levers) --------------------------------
        gs = goal(c, "sales", 0.20, assumptions=a)  # same edited assumptions as question 1: no outbound team
        pick = lambda r: {"moves": r["moves"], "growth": {k: round(v, 3) for k, v in r["growth"].items()}, "profit": {k: int(round(v)) for k, v in r["profit"].items()}, "breach": round(r["floor_breach_prob"], 3), "levers": r["spec"]["levers"]}  # noqa: E731
        out["grow"] = {
            "question": "How do I grow sales 20% without losing profit?",
            "verdict": gs["verdict"],
            "text": gs["text"],
            "target_egp": int(round(gs["target_egp"])),
            "to_target": pick(gs["to_target"]),
            "safe": pick(gs["safe"]),
            "same_as_safe": gs["to_target"]["moves"] == gs["safe"]["moves"],
            "assumptions": gs["assumptions"],
            "max_hires": 0,
        }

        # ---- Groundedness: one true number, one invented ------------------------------------
        facts = metric_facts(snap)
        text = f"Revenue is EGP {REVENUE:,} a month. Doubling the ads would add EGP 9,000 a month."
        g = check_groundedness(text, facts)
        out["grounded"] = {"input": text, "output": grounded_to_string(g), "stripped": g["stripped"]}

        # ---- The board: each member's own prompt (role + levers), the rules they all share, and the task text per phase.
        lever_names = {"spend.channel.meta": "Meta ads", "spend.channel.google": "Google ads", "spend.channel.outbound": "outbound programme", "headcount.sales": "sales hires"}
        out["board"] = {
            "members": [
                {"id": a, "role": ROLE[a], "levers": [lever_names[x] for x in OWNERSHIP[a]] if a in OWNERSHIP else None}
                for a in ("chair", "cfo", "cmo", "cso", "chro", "coo", "risk", "challenger")
            ],
            "protocol": PROTOCOL.strip(),
            "tasks": [
                {"phase": "Frame", "agent": "chair", "text": 'CEO question: """…"""  Horizon: 12 months.  Briefing: …  Classify the decision and frame it. Quantifiable classes: budget_allocation and headcount (channel spend and sales hiring), pricing (changing a price) and new_location (opening a branch, site or additional location). Anything else needs missing_inputs.'},
                {"phase": "Propose", "agent": "each executive", "text": 'CEO question: """…"""  Briefing: …  Give your independent position.'},
                {"phase": "Debate", "agent": "each executive", "text": 'CEO question: """…"""  Briefing: …  Quantified options from the Quant Analyst: [table]  Raise at most one objection in a machine-readable form, or none.'},
                {"phase": "Challenge", "agent": "challenger", "text": 'CEO question: """…"""  Briefing: …  Quantified options (ranked): [table]  Attack the leading option. One finding of each kind.'},
                {"phase": "Explain", "agent": "chair", "text": 'CEO question: """…"""  Quantified options, ranked by the solver (the ranking is final): [table]  The recommended option is […]. Challenger findings: …  Explain the decision to the CEO. Copy any number exactly from the table above.'},
            ],
        }

        path = Path(__file__).resolve().parents[4] / "src" / "lib" / "flow-snapshot.json"
        path.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        self.stdout.write(f"wrote {path} · ads {tier} · price {tier_p} ({lead['title']}) · lab {tier_l} ({ql['options'][0]['title']}) · grow {gs['verdict']}")
