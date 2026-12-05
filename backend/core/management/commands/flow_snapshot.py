"""
Write the worked example shown on the public /flow page.

Runs every step of a board session on the sample company, in process, with the scripted advisor text
(the same text a session uses when no GEMINI_API_KEY is set), and records the values each model
produced: prompts, schema outputs, checks, solver results, Monte Carlo distributions and forecasts.
Nothing is stored in the database.

    python manage.py flow_snapshot            # writes ../src/lib/flow-snapshot.json
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from django.core.management.base import BaseCommand

from core.analytics import derive_snapshot
from core.board.agents import (
    OWNERSHIP,
    ArbitrationSchema,
    ChallengeSchema,
    DebateSchema,
    FrameSchema,
    ProposalSchema,
    scripted_arbitration,
    scripted_challenge,
    scripted_debate,
    scripted_frame,
    scripted_proposal,
    system_prompt,
)
from core.board.briefing import assumption_facts, briefing_digest, metric_facts, structural_facts
from core.board.groundedness import check_groundedness, grounded_to_string
from core.board.llm import model_name, provider
from core.board.orchestrator import CONSTRAINT_LABEL, compute_tier, quant_facts, results_table, to_constraint
from core.lib.company import sample_company
from core.quant.calibration import N0, calibrate
from core.store import SAMPLE
from core.lib.forecast import forecast
from core.quant.milp import Extra, solve_program
from core.quant.model import build_params, current_plan, hill_scalar, resolve_assumptions, simulate_plan, simulate_point
from core.quant.quantify import DRAWS, SEED, make_draws, public_option, quantify

QUESTION = "Should I hire two more sales reps or increase ad spend by 40%?"
DOMAIN = ["cfo", "cmo", "cso", "chro"]


def r(x, n=0):
    return round(float(x), n) if n else int(round(float(x)))


def schema_fields(model) -> list[str]:
    return list(model.model_fields.keys())


class Command(BaseCommand):
    help = "Write the /flow worked example (src/lib/flow-snapshot.json)."

    def add_arguments(self, parser):
        parser.add_argument("--out", default=str(Path(__file__).resolve().parents[4] / "src" / "lib" / "flow-snapshot.json"))

    def handle(self, *args, **opts):
        c = sample_company("flow-demo")
        # The demo company starts with a history of scored decisions; the learning loop turns it into a calibration.
        ledger = SAMPLE["ledger"]
        c["calibration"] = calibrate(ledger)
        snap = derive_snapshot(c)
        assumptions = resolve_assumptions(c)
        digest = briefing_digest(c, snap, assumptions)
        facts = metric_facts(snap) + assumption_facts(assumptions) + structural_facts(12)
        metric = lambda mid: next((m for m in snap["metrics"] if m["id"] == mid), None)  # noqa: E731
        out: dict = {"question": QUESTION, "llm": {"provider": provider(), "model": model_name(), "local_option": "qwen3-4b-instruct-2507"}}

        # ---- the company -------------------------------------------------------
        months = [m for m in c["months"] if m.get("revenue")]
        out["company"] = {
            "name": c["profile"]["name"],
            "industry": c["profile"].get("industry"),
            "currency": c["profile"]["currency"],
            "months": [{"period": m["period"], "revenue": m["revenue"], "direct_cost": m["direct_cost"], "opex": m["opex"], "cash": m["cash"]} for m in months[-12:]],
            "commercial": {k: c["commercial"].get(k) for k in ("spend_meta", "spend_google", "spend_outbound", "reps", "rep_cost", "win_rate_pct")},
            "cash_floor": c["objective"].get("cash_floor"),
        }
        key = ("revenue.month.latest", "gross_margin_pct.latest", "cash_balance.latest", "cash_cover_months", "spend.channel.meta", "spend.channel.google", "spend.channel.outbound", "headcount.sales", "win_rate", "cost_per_lead")
        out["metrics"] = [{"id": m["id"], "label": m["label"], "display": m["display"], "value": m["value"], "kind": m["kind"]} for m in snap["metrics"] if m["id"] in key]
        out["assumptions"] = [{"id": a["id"], "text": a["text"], "value": a["value"], "unit": a["unit"], "source": a["source"], "confidence": a["confidence"]} for a in assumptions]
        out["digest"] = digest
        cal = c["calibration"]
        scored = [e for e in ledger if e.get("realized") is not None and (e.get("predicted") or {}).get("p50")]
        out["calibration"] = {
            "n0": N0,
            "n_scored": cal["n_scored"],
            "inside": cal["inside"],
            "coverage": round(cal["coverage"], 4),
            "sigma_scale": round(cal["sigma_scale"], 4),
            "channel_mult": round(cal["channel_mult"], 4),
            "rep_mult": round(cal["rep_mult"], 4),
            "entries": [{"title": e.get("title"), "class": e.get("decision_class"), "p10": e["predicted"].get("p10"), "p50": e["predicted"]["p50"], "p90": e["predicted"].get("p90"), "realized": e["realized"]} for e in scored][:8],
        }

        # ---- forecast (metric layer) ------------------------------------------
        rev = [m["revenue"] for m in c["months"] if m.get("revenue")]
        f = forecast(rev, 3)
        out["forecast"] = {"method": f.get("label") or f.get("method"), "backtest_mae": r(f["backtest_mae"]) if f.get("backtest_mae") is not None else None, "actual": [r(v) for v in rev[-12:]], "fitted": [r(v) for v in f["fitted"][-12:]], "ahead": [{k: r(v) for k, v in a.items()} for a in f["ahead"]], "periods": [m["period"] for m in c["months"] if m.get("revenue")][-12:]}

        # ---- 1 convene ---------------------------------------------------------
        frame = scripted_frame(QUESTION)
        FrameSchema.model_validate(frame)
        out["convene"] = {
            "system": system_prompt("chair"),
            "user": f'CEO question: """{QUESTION}"""\nHorizon: 12 months.\n\nBriefing:\n{digest}\n\nClassify the decision and frame it. Only budget_allocation and headcount decisions over channel spend and sales hiring can be quantified in this version; anything else needs missing_inputs.',
            "schema": "FrameSchema",
            "fields": schema_fields(FrameSchema),
            "output": frame,
            "abstain_example": scripted_frame("Should we enter the Saudi market next year?"),
        }

        # ---- 3 proposals -------------------------------------------------------
        props, options, constraints = [], [], []
        for a in DOMAIN:
            d = scripted_proposal(a, metric)
            ProposalSchema.model_validate(d)
            owned = OWNERSHIP.get(a, ())
            kept = []
            for i, o in enumerate(d["options"][:2]):
                levers = [lv for lv in o["levers"] if lv["lever_id"] in owned]
                if levers:
                    opt = {"option_id": f"{a}-{i + 1}", "title": o["title"], "summary": o["rationale"], "proposed_by": [a], "levers": levers}
                    options.append(opt)
                    kept.append(opt["option_id"])
            con = to_constraint(d["constraint"]) if d.get("constraint") else None
            if con:
                constraints.append(con)
            g = check_groundedness(d["position"], facts)
            props.append({"agent": a, "system": system_prompt(a), "owned": list(owned), "output": d, "kept_options": kept, "constraint": CONSTRAINT_LABEL[con.kind](con.value) if con else None, "position_grounded": grounded_to_string(g), "numerals": g["numerals"], "resolved": g["resolved"]})
        out["proposals"] = {"schema": "ProposalSchema", "fields": schema_fields(ProposalSchema), "user_tail": "Give your independent position.", "agents": props}
        # Ownership check on a made-up bad proposal: the CFO tries to move a channel budget.
        out["ownership_example"] = {"agent": "cfo", "tried": {"lever_id": "spend.channel.meta", "delta": -50000}, "owned": list(OWNERSHIP["cfo"]), "result": "Removed: the CFO owns no levers, so the option is dropped and logged as an omission."}

        # ---- 4 quantification --------------------------------------------------
        p = build_params(assumptions, c)
        out["params"] = {
            "channels": [{"id": ch.id, "label": ch.label, "current": r(ch.current * 1000), "M": r(ch.M * 1000), "half_sat": r(ch.k * 1000 * (1 - ch.lam)), "k_adstock": r(ch.k * 1000), "alpha": ch.alpha, "lam": ch.lam, "sigma": round(ch.sigmaM, 3), "ub": r(ch.ub * 1000)} for ch in p.channels],
            "rep": {"gp_per_month": r(p.rep.gpPerMonth * 1000), "cost": r(p.rep.cost * 1000), "hire_cost": r(p.rep.hireCost * 1000), "ramp": p.rep.rampMonths, "start_delay": p.rep.startDelay, "decay": p.rep.decay, "max_hires": p.rep.maxHires, "sigma": p.rep.sigma},
            "cash0": r(p.cash0 * 1000),
            "base_net": r(p.baseNet * 1000),
            "floor": r(p.floor * 1000),
            "monthly_discount": round(p.monthlyDiscount, 5),
            "outbound_absorb": r(p.outboundAbsorb * 1000),
            "absorb_per_rep": r(p.absorbPerRep * 1000),
            "absorb_sigma": round(p.absorbSigma, 3),
        }
        # Response curves: steady-state monthly gross profit at each spend level.
        curves = {}
        for ch in p.channels:
            top = max(ch.ub, ch.current * 2.4, 20)
            pts = []
            for i in range(41):
                x = top * i / 40
                a = x / (1 - ch.lam)
                pts.append({"spend": r(x * 1000), "gp": r(ch.M * hill_scalar(a, ch.k, ch.alpha) * 1000)})
            curves[ch.id] = pts
        out["curves"] = curves
        # Adstock: Meta raised by 40% from month 1, carry-over builds up month by month.
        meta = p.channel("meta")
        new = meta.current * 1.4
        a_prev = meta.current / (1 - meta.lam)
        ad = []
        for t in range(1, 7):
            a_t = new + meta.lam * a_prev
            ad.append({"month": t, "spend": r(new * 1000), "carry": r(meta.lam * a_prev * 1000), "adstock": r(a_t * 1000), "gp": r(meta.M * hill_scalar(a_t, meta.k, meta.alpha) * 1000)})
            a_prev = a_t
        out["adstock"] = {"channel": "meta", "lam": meta.lam, "old_spend": r(meta.current * 1000), "start_adstock": r(meta.current / (1 - meta.lam) * 1000), "start_gp": r(meta.M * hill_scalar(meta.current / (1 - meta.lam), meta.k, meta.alpha) * 1000), "rows": ad, "steady": r(new / (1 - meta.lam) * 1000)}

        q = quantify(session_id="flow", assumptions=assumptions, options=options, constraints=constraints, company=c)
        out["program"] = {**q["program_object"], "solver": q["solver"]}
        out["results_table_1"] = results_table(q)
        out["options_1"] = [self._opt(o) for o in q["options"]]

        # A few LP rows, as HiGHS receives them.
        sp = solve_program(p, {"kind": "optimize"}, constraints)
        out["lp"] = {"variables": sp.variables, "constraints": sp.constraints, "status": sp.status, "objective_k": round(sp.objective, 1), "rows": self._lp_rows(p, constraints)}
        # Piecewise linearisation of the Meta curve that the LP uses.
        from core.quant.milp import _segments

        segs = _segments(meta)
        acc, pw = 0.0, [{"adstock": 0, "gp": 0}]
        y = 0.0
        for width, slope in segs:
            acc += width
            y += width * slope
            pw.append({"adstock": r(acc * 1000), "gp": r(y * 1000)})
        out["piecewise"] = {"segments": len(segs), "points": pw, "true": [{"adstock": pt["adstock"], "gp": r(meta.M * hill_scalar(pt["adstock"] / 1000, meta.k, meta.alpha) * 1000)} for pt in pw]}

        # ---- 5 debate ----------------------------------------------------------
        ids = [o["option_id"] for o in q["options"]]
        deb, widen = [], []
        for a in DOMAIN:
            d = scripted_debate(a, ids)
            DebateSchema.model_validate(d)
            obj = d["objection"]
            res = None
            if obj and obj["form"] == "constraint":
                con = to_constraint(obj["constraint"])
                constraints.append(con)
                res = f"Added as a hard constraint ({CONSTRAINT_LABEL[con.kind](con.value)}) and the program was re-solved."
            elif obj and obj["form"] == "parameter":
                widen.append(obj["parameter"])
                res = "Both estimates now enter the Monte Carlo as a wider prior (σ × 1.5)."
            deb.append({"agent": a, "output": d, "resolution": res})
        out["debate"] = {"schema": "DebateSchema", "fields": schema_fields(DebateSchema), "items": deb, "widen": widen}
        q = quantify(session_id="flow", assumptions=assumptions, options=options, constraints=constraints, widen=widen, company=c)
        out["options"] = [self._opt(o) for o in q["options"]]
        out["results_table"] = results_table(q)
        out["frontier"] = [{**fr, "profit": r(fr["profit"]), "growth_pct": round(fr["growth_pct"], 1), "runway_months": round(fr["runway_months"], 2)} for fr in q["frontier"]]
        out["tornado"] = [{"param": t["param"], "low": r(t["low"]), "high": r(t["high"])} for t in q["tornado"]]
        out["chance"] = q["chance_constraint"]
        out["constraints_applied"] = q["constraints_applied"]

        # ---- Monte Carlo: histogram + first draws --------------------------------
        lead = q["options"][0]
        p = build_params(assumptions, c)
        draws = make_draws(p, DRAWS, set(widen))
        base = simulate_plan(current_plan(p), p, draws)
        lead_plan = lead["_plan"]
        res = simulate_plan(lead_plan, p, draws)
        uplift = (res.gp - base.gp) * 1000
        lo, hi = np.percentile(uplift, 0.5), np.percentile(uplift, 99.5)
        edges = np.linspace(lo, hi, 31)
        counts, _ = np.histogram(np.clip(uplift, lo, hi), bins=edges)
        out["histogram"] = {"option": lead["title"], "bins": [{"x0": r(edges[i]), "x1": r(edges[i + 1]), "n": int(counts[i])} for i in range(len(counts))], "p10": r(lead["uplift"]["p10"]), "p50": r(lead["uplift"]["p50"]), "p90": r(lead["uplift"]["p90"]), "p_positive": round(lead["p_positive"], 4), "draws": DRAWS, "seed": SEED}
        first = []
        for i in range(8):
            first.append({
                "draw": i + 1,
                **{f"M_{ch.id}": r(draws.M[ch.id][i] * 1000) for ch in p.channels},
                "rep_gp": r(draws.repGp[i] * 1000),
                "ramp": int(draws.ramp[i]),
                "absorb": r(draws.absorb[i] * 1000),
                "uplift": r(uplift[i]),
                "min_cash": r(res.minCash[i] * 1000),
            })
        out["draws"] = first
        # Cash paths: P10/P50/P90 per month for the lead option.
        paths = res.path * 1000
        out["cash_band"] = [{"month": t + 1, "p10": r(np.percentile(paths[:, t], 10)), "p50": r(np.percentile(paths[:, t], 50)), "p90": r(np.percentile(paths[:, t], 90))} for t in range(p.horizon)]
        # Point-estimate month-by-month for the lead option (what one draw at the prior means looks like).
        pt = simulate_point(lead_plan, p)
        out["point_path"] = [r(v * 1000) for v in pt["path"]]

        # ---- chance constraint sweep ----------------------------------------------
        # The sample company's floor never binds, so show the method on a tight-cash copy (floor raised).
        import copy

        tight_floor = 6_500_000
        ct = copy.deepcopy(c)
        ct["objective"]["cash_floor"] = tight_floor
        pt_ = build_params(resolve_assumptions(ct), ct)
        dt = make_draws(pt_, DRAWS, set())
        sweep = []
        for i in range(0, 25):
            z = round(3.0 * i / 24, 4)
            sr = solve_program(pt_, {"kind": "optimize"}, [Extra("stress", z)] if z > 0 else [])
            if not sr.feasible:
                continue
            b = float(np.mean(simulate_plan(sr.plan, pt_, dt).minCash < pt_.floor))
            sweep.append({"z": z, "breach_pct": round(b * 100, 2), "objective": r(sr.objective * 1000), "hires": sr.plan.hires, "spend": {k: r(v * 1000) for k, v in sr.plan.spend.items()}})
        ok = [s_ for s_ in sweep if s_["breach_pct"] <= 10]
        pick = max(ok, key=lambda s_: s_["objective"]) if ok else min(sweep, key=lambda s_: s_["breach_pct"])
        out["chance_sweep"] = {"floor": tight_floor, "rows": sweep, "picked_z": pick["z"]}

        # ---- 6 challenge, 7 arbitration ----------------------------------------
        ch = scripted_challenge()
        ChallengeSchema.model_validate(ch)
        out["challenge"] = {"schema": "ChallengeSchema", "fields": schema_fields(ChallengeSchema), "output": ch}
        tier, tier_reason = compute_tier(q, ch)
        arb = scripted_arbitration()
        ArbitrationSchema.model_validate(arb)
        out["arbitration"] = {"schema": "ArbitrationSchema", "fields": schema_fields(ArbitrationSchema), "output": arb, "tier": tier, "tier_reason": tier_reason, "recommended": lead["option_id"], "recommended_title": lead["title"]}

        # ---- 8 groundedness ----------------------------------------------------
        allf = facts + quant_facts(q)
        u = lead["uplift"]
        k = lambda v: f"EGP {round(v / 1000):,}K"  # noqa: E731
        sample = f"{lead['title']} adds a median {k(u['p50'])} of operating profit over 12 months. It beats today's plan in {round(lead['p_positive'] * 100)}% of simulations. Cash is {metric('cash_balance.latest')['display']} today. It will also lift revenue by 35% next quarter."
        g = check_groundedness(sample, allf)
        out["groundedness"] = {"text": sample, "segments": g["segments"], "numerals": g["numerals"], "resolved": g["resolved"], "stripped": g["stripped"], "facts": len(allf)}

        Path(opts["out"]).write_text(json.dumps(out, indent=1, ensure_ascii=False, default=float))
        self.stdout.write(f"wrote {opts['out']} · lead {lead['title']} P50 {r(u['p50']):,} · tier {tier}")

    @staticmethod
    def _opt(o: dict) -> dict:
        po = public_option(o)
        return {
            "option_id": po["option_id"],
            "title": po["title"],
            "proposed_by": po["proposed_by"],
            "plan": {"spend": {k2: r(v * 1000) for k2, v in po["plan"]["spend"].items()}, "hires": po["plan"]["hires"]},
            "levers": [{"label": lv["label"], "delta": lv["delta"]} for lv in po["levers"]],
            "feasible": po["feasible"],
            "p10": r(po["uplift"]["p10"]),
            "p50": r(po["uplift"]["p50"]),
            "p90": r(po["uplift"]["p90"]),
            "p_positive": round(po["p_positive"], 4),
            "floor_breach": round(po["floor_breach_prob"], 4),
            "roi": round(po["roi"]["p50"], 2) if po["roi"] else None,
            "cost": r(po["incremental_cost"]),
            "binding": po["solve"]["binding"],
            "untested": po["untested_channels"],
        }

    @staticmethod
    def _lp_rows(p, constraints) -> list[str]:
        """A readable excerpt of the LP: the objective's shape and the first rows of each family."""
        import core.quant.milp as milp

        captured: list[str] = []
        orig = milp.run_lp

        def spy(lp, options=None):
            captured.append(lp)
            return orig(lp, options)

        milp.run_lp = spy
        try:
            solve_program(p, {"kind": "optimize"}, constraints)
        finally:
            milp.run_lp = orig
        lp = captured[-1] if captured else ""
        lines = lp.splitlines()
        keep, seen = [], set()
        for ln in lines:
            s = ln.strip()
            fam = s.split("_")[0].split(":")[0] if ":" in s else s.split(" ")[0]
            if s.lower() in ("maximize", "max", "subject to", "st", "bounds", "general", "generals", "binary", "binaries", "end"):
                keep.append(s)
                continue
            if fam not in seen or s.startswith(("ad_meta_2", "cash_2")):
                seen.add(fam)
                keep.append(s if len(s) < 260 else s[:257] + " …")
            if len(keep) > 40:
                break
        return keep
