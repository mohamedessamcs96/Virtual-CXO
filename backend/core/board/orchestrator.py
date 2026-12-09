"""
Board session state machine. Phases and transitions are code; agents fill schema-validated
slots. Domain proposals run in parallel (threads) and in isolation. Every event is persisted as
it happens, so the stream endpoint can follow a session from any process.
"""

from __future__ import annotations

import logging
import math
import threading
import time
from concurrent.futures import ThreadPoolExecutor

from django.db import close_old_connections, connection

from .. import store
from ..analytics import derive_snapshot
from ..lib.fmt import fmt_money, iso_from_ms, jround, now_iso, now_ms
from ..quant.milp import Extra
from ..quant.model import Plan, build_params, cover_today, current_plan, incremental_cost, point_draw, resolve_assumptions, simulate_point
from ..quant.quantify import public_option, quantify
from ..quant.decisions import missing_for, quantify_location, quantify_pricing
from .agents import (
    OWNERSHIP,
    ArbitrationSchema,
    ChallengeSchema,
    DebateSchema,
    FrameSchema,
    ProposalSchema,
    scripted_arbitration,
    scripted_arbitration_for,
    scripted_challenge,
    scripted_challenge_for,
    scripted_debate,
    scripted_frame,
    scripted_proposal,
    scripted_view,
    system_prompt,
)
from .briefing import assumption_facts, briefing_digest, focus_for, metric_facts, structural_facts
from .groundedness import check_groundedness, grounded_to_string
from .llm import llm_enabled, model_name, scripted_reason
from .runtime import AGENT_PHASE_EFFORT, run_agent

log = logging.getLogger("mashura")

CONSTRAINT_LABEL = {
    "cap_total_spend_increase": lambda v: f"total monthly spend increase ≤ {fmt_money(v * 1000)}",
    "max_new_hires": lambda v: f"new sales hires ≤ {jround(v)}",
    "min_meta_spend": lambda v: f"Meta spend ≥ {fmt_money(v * 1000)}/mo",
    "protect_cash_end": lambda v: f"cash at month 12 ≥ {fmt_money(v * 1000)}",
    "objective_floor": lambda v: f"objective ≥ {v}",
}


def to_constraint(c: dict) -> Extra | None:
    if c["kind"] in ("cap_total_spend_increase", "min_meta_spend"):
        return Extra(c["kind"], max(0, c["value"]) / 1000)
    if c["kind"] == "max_new_hires":
        return Extra("max_new_hires", max(0, jround(c["value"])))
    return None


# ---------------------------------------------------------------------------
# Facts registry and results table
# ---------------------------------------------------------------------------


def quant_facts(q: dict) -> list[dict]:
    import re

    facts = []
    pid = q["program_id"]
    for o in q["options"]:
        def e(v, kind, prov):
            facts.append({"value": v, "kind": kind, "prov": prov})

        u = o["uplift"]
        e(u["p50"], "money", u["prov"])
        e(u["p10"], "money", {**u["prov"], "label": f"{u['prov']['label']} (P10)"})
        e(u["p90"], "money", {**u["prov"], "label": f"{u['prov']['label']} (P90)"})
        e(o["runway_delta"]["p50"], "months", o["runway_delta"]["prov"])
        if o["roi"]:
            e(o["roi"]["p50"], "ratio", o["roi"]["prov"])
        e(jround(o["p_positive"] * 100), "pct", {"kind": "simulation", "ref": f"{pid}.{o['option_id']}.p_positive", "label": f"Chance {o['title']} beats today's plan"})
        e(o["incremental_cost"], "money", {"kind": "derived", "ref": f"{pid}.{o['option_id']}.cost", "label": "Incremental 12-month cost"})
        for ch, x in o["plan"]["spend"].items():
            e(x * 1000, "money", {"kind": "solver", "ref": f"{pid}.{o['option_id']}.spend.{ch}", "label": f"{ch} spend per month in this plan"})
        for lv in o["levers"]:
            # signed, so the checker can tell a cut from an increase ("−EGP 50K/mo")
            m = re.search(r"([+−-])?EGP ([\d.,]+)([KM])?", lv["delta"])
            if m:
                v = float(m.group(2).replace(",", "")) * {"M": 1e6, "K": 1e3}.get(m.group(3) or "", 1)
                e(-v if m.group(1) in ("−", "-") else v, "money", {"kind": "solver", "ref": f"{pid}.{o['option_id']}.{lv['lever_id']}", "label": f"{lv['label']} change"})
        e(o["plan"]["hires"], "count", {"kind": "solver", "ref": f"{pid}.{o['option_id']}.hires", "label": "New sales hires in this plan"})
    for f in q["frontier"]:
        facts.append({"value": f["profit"], "kind": "money", "prov": {"kind": "solver", "ref": f"{pid}.frontier.{f['name']}", "label": f"{f['name']}: 12-month profit"}})
        facts.append({"value": jround(f["growth_pct"]), "kind": "pct", "prov": {"kind": "solver", "ref": f"{pid}.frontier.{f['name']}.growth", "label": f"{f['name']}: revenue growth"}})
        facts.append({"value": f["runway_months"], "kind": "months", "prov": {"kind": "solver", "ref": f"{pid}.frontier.{f['name']}.runway", "label": f"{f['name']}: cash cover at month 12"}})
    facts.append({"value": q["solver"]["draws"], "kind": "count", "prov": {"kind": "derived", "ref": f"{pid}.draws", "label": "Monte Carlo draws"}})
    return facts


def results_table(q: dict) -> str:
    k = lambda n: fmt_money(n, sign=True)  # noqa: E731
    lines = []
    for o in q["options"]:
        levers = ", ".join(f"{lv['label']} {lv['delta']}" for lv in o["levers"])
        roi = f"{o['roi']['p50']:.2f}×" if o["roi"] else "n/a (no net new cost)"
        binding = f" | binding: {', '.join(o['solve']['binding'])}" if o["solve"]["binding"] else ""
        u = o["uplift"]
        lines.append(f"- [{o['option_id']}] {o['title']} | levers: {levers} | 12m operating profit gain (net of the plan's cost): median {k(u['p50'])} (P10 {k(u['p10'])}, P90 {k(u['p90'])}) | chance it beats today's plan: {jround(o['p_positive'] * 100)}% | ROI: {roi} | {'feasible' if o['feasible'] else 'INFEASIBLE'}{binding}")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Package
# ---------------------------------------------------------------------------


# A price move larger than this is never "Recommended" without a test: one past change can't vouch for it.
PRICE_MOVE_LIMIT = 0.10


def compute_tier(q: dict, challenge: dict) -> tuple[str, str]:
    feasible = [o for o in q["options"] if o["feasible"]]
    lead = feasible[0] if feasible else None
    if not lead:
        return "needs_input", "No option satisfies the hard constraints. The infeasible pair is reported on each option."
    if lead["uplift"]["p50"] <= 0:
        return "needs_input", "No option is expected to beat today's plan under the current assumptions. Consider a small test first."
    if any(f["material"] and not f["covered_by_reversal_trigger"] for f in challenge["findings"]):
        return "needs_input", "The Challenger raised a material objection that no reversal trigger covers."
    second = feasible[1] if len(feasible) > 1 else None
    if q.get("decision_class") == "pricing" and lead.get("price") and q["program_object"].get("grid"):
        p0 = q["program_object"].get("price_today")
        move = abs(lead["price"] / p0 - 1) if p0 else 0
        if move > PRICE_MOVE_LIMIT + 1e-9:
            return "directional", (f"The leading price is {move * 100:.0f}% away from today's, more than the {PRICE_MOVE_LIMIT * 100:.0f}% a single past price change can vouch for. "
                                   "Test it first: charge it to new customers or in one area for 4–6 weeks, then enter the result as a past price change.")
    if lead.get("untested_channels"):
        names = lead["untested_channels"]
        listed = names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]
        return "directional", f"The leading option starts spending on {listed}, which you haven't used yet, so its return is an estimate sized to your company, not evidence. Start with a small test and the next session will know more."
    if lead["p_positive"] < 0.8:
        return "directional", f"The leading option beats today's plan in {jround(lead['p_positive'] * 100)}% of simulations (Recommended requires 80%). Options are compared, not ranked."
    if second and (lead["uplift"]["p50"] - second["uplift"]["p50"]) / lead["uplift"]["p50"] < 0.04:
        return "directional", "The top two options are within 4% on expected profit. The choice depends on the trade-off, not the numbers."
    return "recommended", f"Quality gates passed · leading option beats today's plan in {jround(lead['p_positive'] * 100)}% of {q['solver']['draws']:,} simulations · no unresolved material objection."


def _uses_outbound(q: dict, company: dict) -> bool:
    """Whether the leading plan involves outbound selling, so scripted text doesn't talk about it when it doesn't."""
    lead = next((o for o in q["options"] if o["feasible"]), q["options"][0] if q["options"] else None)
    return bool((company["commercial"].get("spend_outbound") or 0) > 0 or (lead and lead["plan"]["spend"].get("outbound", 0) > 0))


def _plan_of(o: dict) -> Plan:
    return Plan(dict(o["plan"]["spend"]), o["plan"]["hires"])


def build_card(lead: dict, assumptions: list[dict], company: dict, recommendation: str, ranked: bool) -> dict:
    """The CEO-facing decision card, computed from the same point-estimate model the solver uses."""
    p = build_params(assumptions, company)
    d = point_draw(p)
    plan_obj = _plan_of(lead)
    base = simulate_point(current_plan(p), p, d)
    plan = simulate_point(plan_obj, p, d)
    months = [m for m in company["months"] if m.get("revenue") is not None and m.get("direct_cost") is not None and m.get("opex") is not None][-12:]
    rev12 = sum(m["revenue"] for m in months)
    op12 = sum(m["revenue"] - m["direct_cost"] - m["opex"] for m in months)
    cost = incremental_cost(plan_obj, p) * 1000
    net = lead["uplift"]["p50"]
    rev_gain = (net + cost) / max(0.05, p.grossMargin)
    rev1, op1 = rev12 + rev_gain, op12 + net
    hc = company["commercial"].get("headcount")
    cash_months = [m for m in company["months"] if m.get("cash") is not None]
    cash0 = cash_months[-1]["cash"] if cash_months else 0
    gain = [c - base["path"][i] for i, c in enumerate(plan["path"])]
    if all(g >= 0 for g in gain):
        payback = 0
    else:
        low = gain.index(min(gain))
        after = next((i for i, g in enumerate(gain) if i >= low and g >= 0), -1)
        payback = after + 1 if after >= 0 else None
    if net <= 0:
        warning = "In the expected case this plan does not pay for itself. It is shown for comparison, not as a recommendation."
    elif lead["p_positive"] < 0.8:
        warning = f"It beats today's plan in {jround(lead['p_positive'] * 100)}% of simulations, below the 80% bar for a firm recommendation."
    else:
        warning = None
    kpis = [
        {"id": "revenue", "label": "Revenue, 12 months", "unit": "money", "before": rev12, "after": rev1},
        {"id": "op_profit", "label": "Operating profit, 12 months", "unit": "money", "before": op12, "after": op1},
        {"id": "op_margin", "label": "Operating margin", "unit": "pct", "before": (op12 / max(1, rev12)) * 100, "after": (op1 / max(1, rev1)) * 100},
        {"id": "cash", "label": "Cash at month 12", "unit": "money", "before": base["cashEnd"] * 1000, "after": plan["cashEnd"] * 1000},
    ]
    if hc is not None:
        kpis.append({"id": "headcount", "label": "Headcount", "unit": "count", "before": hc, "after": hc + plan_obj.hires})
    card = {
        "headline": recommendation.split(". Expected")[0].rstrip(".") if ranked else "The board could not rank one option. Here is the leading one, with its risks.",
        "kpis": kpis,
        "net_value": lead["uplift"],
        "incremental_cost": cost,
        "roi": lead["roi"],
        "payback_months": payback,
        "cover_today": cover_today(p),
        "paths": [{"month": 0, "do_nothing": cash0, "plan": cash0}] + [{"month": i + 1, "do_nothing": base["path"][i] * 1000, "plan": c * 1000} for i, c in enumerate(plan["path"])],
    }
    if warning:
        card["warning"] = warning
    return card


def build_package(rec: dict, q: dict, inputs: dict, assumptions: list[dict], rationale_text: str, llm_stats: dict | None, company: dict, snapshot: dict) -> dict:
    s = rec["session"]
    tier, reason = compute_tier(q, inputs["challenge"])
    feasible = [o for o in q["options"] if o["feasible"]]
    lead = feasible[0] if feasible else q["options"][0]
    facts = metric_facts(snapshot) + assumption_facts(assumptions) + structural_facts(s["horizon_months"]) + quant_facts(q)
    snap = snapshot["snapshot_version"]
    cur = company["profile"].get("currency") or "EGP"
    metric = lambda mid: next((m for m in snapshot["metrics"] if m["id"] == mid), None)  # noqa: E731
    leads = metric("leads.month")
    # The leads the plan needs scale with the extra spend it adds across every channel, not only outbound.
    com = company["commercial"]
    spend_now = sum(com.get(f"spend_{ch}") or 0 for ch in ("meta", "google", "outbound"))
    spend_plan = sum(v * 1000 for v in lead["plan"]["spend"].values())
    extra_share = max(0, spend_plan - spend_now) / max(1, spend_now) if spend_now > 0 else 0
    leads_target = jround(leads["value"] * (1 + 0.6 * min(extra_share, 2))) if leads and extra_share > 0 else None
    if leads_target:
        facts.append({"value": leads_target, "kind": "count", "prov": {"kind": "derived", "ref": "trigger.leads", "label": "Qualified leads the plan needs per month"}})
    rationale = check_groundedness(rationale_text, facts)
    failure = check_groundedness(inputs["arbitration"]["failure_scenario"], facts)

    lever_text = ", ".join(f"{lv['label']} {lv['delta']}" for lv in lead["levers"])
    if tier == "recommended":
        recommendation = f"{lead['title']}: {lever_text}. Expected 12-month operating profit gain of {fmt_money(lead['uplift']['p50'], sign=True)}, with a {jround(lead['p_positive'] * 100)}% chance of beating today's plan."
    else:
        recommendation = f"No single ranked recommendation. {lead['title']} leads on expected profit, but the evidence is not strong enough to rank it."

    base = now_ms()
    due = [iso_from_ms(base + d * 86_400_000)[:10] for d in (6, 9, 13, 41)]
    rev_m, gm, cash_m, cpl = metric("revenue.month.latest"), metric("gross_margin_pct.latest"), metric("cash_balance.latest"), metric("cost_per_lead")
    floor = company["objective"].get("cash_floor")

    if leads and leads_target:
        w1 = {"metric": leads["label"], "current": leads["display"], "trigger": f"< {leads_target} within 60 days → undo the budget change", "prov": {"kind": "metric", "ref": "leads.month", "label": leads["label"], "snapshot": snap}, "metric_id": "leads.month", "value": leads["value"], "threshold": leads_target, "direction": "below", "action": "revert", "kind": "count"}
    else:
        w1 = {"metric": "Revenue / month", "current": rev_m["display"], "trigger": "Below trend two months running → reconvene the board", "prov": {"kind": "metric", "ref": "revenue.month.latest", "label": rev_m["label"], "snapshot": snap}, "metric_id": "revenue.month.latest", "value": rev_m["value"], "threshold": rev_m["value"] * 0.95, "direction": "below", "action": "reconvene", "kind": "money"}
    if cpl:
        w2 = {"metric": cpl["label"], "current": cpl["display"], "trigger": "Up more than 25% over two months → reconvene the board", "prov": {"kind": "metric", "ref": "cost_per_lead", "label": cpl["label"], "snapshot": snap}, "metric_id": "cost_per_lead", "value": cpl["value"], "threshold": cpl["value"] * 1.25, "direction": "above", "action": "reconvene", "kind": "money"}
    else:
        w2 = {"metric": "Gross margin", "current": gm["display"], "trigger": "Down more than 2 points → reconvene the board", "prov": {"kind": "metric", "ref": "gross_margin_pct.latest", "label": gm["label"], "snapshot": snap}, "metric_id": "gross_margin_pct.latest", "value": gm["value"], "threshold": gm["value"] - 2, "direction": "below", "action": "reconvene", "kind": "pct"}
    w3 = {"metric": "Cash balance", "current": cash_m["display"], "trigger": f"Within {fmt_money(floor * 0.2, currency=cur)} of the floor → freeze new hires" if floor else "Falls two months running → freeze new hires", "prov": {"kind": "metric", "ref": "cash_balance.latest", "label": cash_m["label"], "snapshot": snap}, "metric_id": "cash_balance.latest", "value": cash_m["value"], "threshold": floor * 1.2 if floor else cash_m["value"] * 0.85, "direction": "below", "action": "freeze", "kind": "money"}

    fr = q["frontier"]
    tradeoff = (
        f"Balanced earns {fmt_money(fr[1]['profit'], sign=True)} over 12 months. Push Growth trades {fmt_money(max(0, fr[1]['profit'] - fr[2]['profit']))} of that profit for about {max(0, jround(fr[2]['growth_pct'] - fr[1]['growth_pct']))} more points of revenue growth. Protect Cash adds no net spend or hires."
        if len(fr) == 3
        else "Only one plan is feasible under the current constraints."
    )
    pkg = {
        "id": f"pkg-{s['id']}",
        "session_id": s["id"],
        "question": s["question"],
        "decision_class": "budget_allocation",
        "tier": tier,
        "tier_reason": reason,
        "snapshot_version": snap,
        "program_id": q["program_id"],
        "recommendation": recommendation,
        "recommended_option_id": lead["option_id"],
        "options": [
            {k: v for k, v in {
                "option_id": o["option_id"], "title": o["title"], "summary": o["summary"], "proposed_by": o["proposed_by"], "profit_impact": o["uplift"], "roi": o["roi"], "runway_delta": o["runway_delta"], "levers": o["levers"], "rank": i + 1, "feasible": o["feasible"], "infeasible_reason": o["infeasible_reason"], "p_positive": o["p_positive"], "binding": o["solve"]["binding"],
            }.items() if not (k == "infeasible_reason" and v is None)}
            for i, o in enumerate(q["options"])
        ],
        "frontier": fr,
        "tradeoff_statement": tradeoff,
        "assumptions": assumptions,
        "failure_scenario": {
            "text": grounded_to_string(failure) or "The extra spend does not turn into more leads and customers.",
            "trigger": f"{leads['label'].replace(' per month', '')} below {leads_target} a month within 60 days" if leads_target else "Revenue below its trend for two consecutive months",
            "prov": {"kind": "derived", "ref": "trigger.leads", "label": "Qualified leads the plan needs per month", "detail": f"Today's {leads['display']} a month scaled by the plan's extra outbound spend"} if leads_target else {"kind": "metric", "ref": "revenue.month.latest", "label": "Monthly revenue vs trend", "snapshot": snap},
        },
        "challenger": [{"kind": f["kind"], "text": grounded_to_string(check_groundedness(f["text"], facts)) or f["kind"], "resolved": (not f["material"]) or f["covered_by_reversal_trigger"]} for f in inputs["challenge"]["findings"]],
        "steps": [{"text": grounded_to_string(check_groundedness(st["text"], facts)) or "".join(ch for ch in st["text"] if not ch.isdigit()), "owner": st["owner_role"], "due": due[i]} for i, st in enumerate(inputs["arbitration"]["steps"][:4])],
        "watch": [w1, w2, w3],
        "omissions": inputs["omissions"],
        "card": build_card(lead, assumptions, company, recommendation, tier == "recommended"),
        "computed_at": now_iso(),
        "solver": q["solver"],
        "chance_constraint": q.get("chance_constraint"),
        # Offered whenever the board can't give a firm answer: a small Thompson-sampling ad test.
        "test_plan": q.get("test_plan") if tier != "recommended" else None,
        "calibration": {k: v for k, v in (q.get("calibration") or {}).items() if k in ("n_scored", "inside", "sigma_scale", "channel_mult", "rep_mult", "capacity_mult")} or None,
        "rationale": rationale,
        "groundedness": {"numerals": rationale["numerals"] + failure["numerals"], "resolved": rationale["resolved"] + failure["resolved"], "stripped": rationale["stripped"] + failure["stripped"]},
        "llm": llm_stats,
        "tornado": q["tornado"],
        "constraints_added": inputs["constraints_added"],
        "qualitative_notes": inputs["notes"],
        "program_object": q["program_object"],
    }
    if feasible:
        pkg["shadow_prices"] = feasible[0]["solve"]["shadow"]
    return pkg


def _q_public(q: dict) -> dict:
    return {**q, "options": [public_option(o) for o in q["options"]]}


# ---------------------------------------------------------------------------
# Session run
# ---------------------------------------------------------------------------


def run_session(sid: str) -> None:
    """Run one board session to completion. Safe to call from several places: only the claimant runs."""
    close_old_connections()
    try:
        if not store.session_claim(sid):
            return
        rec = store.session_get(sid)
        if not rec:
            return
        # Keep the heartbeat fresh while a slow model call is in flight (a local CPU model can take
        # minutes per call); otherwise a reconnecting stream would think this runner died.
        stop = threading.Event()

        def beat():
            try:
                while not stop.wait(30):
                    store.session_touch(sid)
            finally:
                connection.close()

        threading.Thread(target=beat, daemon=True).start()
        try:
            _run(sid, rec)
        finally:
            stop.set()
    finally:
        connection.close()


def _run(sid: str, rec: dict) -> None:
    rec["session"]["status"] = "running"
    rec["events"] = []
    seq = [0]
    step = ["starting the session"]  # what the board was doing, for an error message that says where it stopped

    def emit(etype: str, phase: str, payload: dict) -> None:
        seq[0] += 1
        if etype == "phase.changed" and payload.get("status"):
            step[0] = str(payload["status"])
        rec["events"].append({"type": etype, "session_id": sid, "phase": phase, "seq": seq[0], "payload": payload})
        store.session_append_event(sid, rec["events"])

    live = llm_enabled()
    model = model_name()
    stats = {"calls": 0, "input_tokens": 0, "output_tokens": 0}
    fallbacks: list[str] = []
    last_err = [""]

    def call(agent, phase, schema, user, scripted):
        r = run_agent(agent=agent, system=system_prompt(agent), user=user, schema=schema, effort=AGENT_PHASE_EFFORT[phase], scripted=scripted, live=live)
        if r.get("usage"):
            stats["calls"] += 1
            stats["input_tokens"] += r["usage"]["input_tokens"]
            stats["output_tokens"] += r["usage"]["output_tokens"]
        if live and not r["ok"]:
            fallbacks.append(agent)
            last_err[0] = r.get("error", "")
        return r

    # Demo mode: scripted text arrives instantly, so pace it to show the board at work.
    def pace(ms):
        if not live:
            time.sleep(ms / 1000)

    def in_parallel(fn, items):
        def run(x):
            try:
                return fn(x)
            finally:
                connection.close()

        with ThreadPoolExecutor(max_workers=max(1, len(items))) as ex:
            return list(ex.map(run, items))

    try:
        s = rec["session"]
        company = store.company_get(rec["tenant"])
        if not company:
            raise RuntimeError("Company state not found. Complete onboarding first.")
        snapshot = derive_snapshot(company)
        assumptions = resolve_assumptions(company, rec.get("overrides") or {})
        digest = briefing_digest(company, snapshot, assumptions)
        facts = metric_facts(snapshot) + assumption_facts(assumptions) + structural_facts(s["horizon_months"])
        metric = lambda mid: next((m for m in snapshot["metrics"] if m["id"] == mid), None)  # noqa: E731
        domain = [p for p in s["participants"] if p not in ("chair", "quant", "challenger")]
        omissions: list[str] = []
        grounded = lambda text: grounded_to_string(check_groundedness(text, facts))  # noqa: E731

        emit("session.opened", "convene", {"question": s["question"], "participants": ["chair", *domain, "quant", "challenger"], "depth": s["depth"], "snapshot_version": snapshot["snapshot_version"], "llm": model if live else "scripted"})

        # Quality gates: a failing gate blocks recommendations. The board abstains and says what to fix.
        failed = [g for g in snapshot["data_health"]["gates"] if g["status"] == "fail"]
        if failed:
            emit("phase.changed", "convene", {"status": "Checking the data quality gates"})
            emit("agent.thinking", "convene", {"agent": "quant", "status": "Checking the data quality gates", "focus": [g["label"] for g in failed]})
            pace(900)
            emit("session.abstained", "convene", {"agent": "quant", "reason": "quality_gates_failed", "text": "The board stopped before reading your question, because " + "; and ".join(f"the {g['label'].lower()} check failed ({g['observed']}, needs {g['threshold']})" for g in failed) + ". Advice built on these numbers could be wrong, so it won't guess.", "needs": [g.get("fix") or f"{g['label']}: {g['observed']}" for g in failed]})
            rec["session"]["status"] = "abstained"
            store.session_save(rec)
            return

        # 1. Convene and frame
        emit("phase.changed", "convene", {"status": "The Chair is framing the question"})
        emit("agent.thinking", "convene", {"agent": "chair", "status": "Classifying the decision", "focus": ["The question", "Your objective", "Hard constraints"]})
        pace(1400)
        fr = call("chair", "convene", FrameSchema, f'CEO question: """{s["question"]}"""\nHorizon: {s["horizon_months"]} months.\n\nBriefing:\n{digest}\n\nClassify the decision and frame it. Quantifiable classes: budget_allocation and headcount (channel spend and sales hiring), pricing (changing a price) and new_location (opening a branch, site or additional location). Anything else needs missing_inputs.', lambda: scripted_frame(s["question"]))["data"]
        # Numbers the CEO entered for this question decide between close classes (a branch question the
        # model files under strategic_choice is still a new location when location figures came with it).
        kind = (s.get("inputs") or {}).get("kind")
        if kind == "location" and fr["decision_class"] in ("strategic_choice", "capacity", "out_of_scope", "new_location"):
            fr["decision_class"] = "new_location"
        if kind == "pricing" and fr["decision_class"] in ("strategic_choice", "pricing", "out_of_scope"):
            fr["decision_class"] = "pricing"
        emit("agent.position", "convene", {"agent": "chair", "stance": "frame", "text": grounded(fr["framing"]), "decision_class": fr["decision_class"]})

        if fr["decision_class"] in ("new_location", "pricing"):
            _run_other(fr["decision_class"], s, rec, company, snapshot, digest, facts, domain, emit, call, pace, in_parallel, grounded, live, model, stats, fallbacks, last_err, omissions)
            return

        if fr["decision_class"] not in ("budget_allocation", "headcount"):
            emit("phase.changed", "quantification", {"status": "The analyst is checking whether this can be quantified"})
            emit("session.abstained", "quantification", {"agent": "quant", "reason": "insufficient_evidence", "text": f"This question reads as a {fr['decision_class'].replace('_', ' ')} decision. The board can calculate ad budgets, sales hiring, prices and opening a new location, but it has no model for this kind of decision yet, so it won't guess. It lists below what it would need.", "needs": fr["missing_inputs"] or ["Data describing the decision's demand, costs and constraints"]})
            rec["session"]["status"] = "abstained"
            store.session_save(rec)
            return

        # 2. State briefing (code)
        emit("phase.changed", "briefing", {"status": "Building the state briefing from the KPI snapshot"})
        key_ids = ("revenue.month.latest", "gross_margin_pct.latest", "cash_balance.latest", "cash_cover_months", "spend.marketing.total", "headcount.sales")
        emit("agent.position", "briefing", {"agent": "system", "stance": "briefing", "text": f"State briefing compiled by code from snapshot {snapshot['snapshot_version']}: {len(snapshot['metrics'])} metrics, {len(assumptions)} open assumptions.", "digest": [f"{m['label']}: {m['display']}" for m in snapshot["metrics"] if m["id"] in key_ids] + [f"Risk: {f['title']}" for f in snapshot["risk_flags"]]})

        # 3. Independent proposals, parallel and isolated
        emit("phase.changed", "proposals", {"status": f"{len(domain)} executives are drafting proposals independently. None can see the others."})
        for a in domain:
            emit("agent.thinking", "proposals", {"agent": a, "status": "Reviewing its part of the briefing", "focus": focus_for(a, snapshot)})

        def propose(a):
            t0 = time.time()
            r = call(a, "proposals", ProposalSchema, f'CEO question: """{s["question"]}"""\n\nBriefing:\n{digest}\n\nGive your independent position.', lambda: scripted_proposal(a, metric))
            if not live:
                time.sleep(max(0, (2600 + domain.index(a) * 900) / 1000 - (time.time() - t0)))
            return {"agent": a, **r}

        proposals = in_parallel(propose, domain)
        options: list[dict] = []
        constraints: list[Extra] = []
        constraints_added: list[str] = []
        for p in proposals:
            d = p["data"]
            if not p["ok"]:
                omissions.append(f"{p['agent'].upper()} dropped from the session: {p.get('error')}")
            owned = OWNERSHIP.get(p["agent"], ())
            # Claims whose text has an ungrounded numeral are stripped.
            claims = [c for c in d["claims"] if not check_groundedness(c["text"], facts)["stripped"]]
            stripped = len(d["claims"]) - len(claims)
            for i, o in enumerate(d["options"][:2]):
                levers = [lv for lv in o["levers"] if lv["lever_id"] in owned]
                if len(levers) < len(o["levers"]):
                    omissions.append(f'{p["agent"].upper()} proposed a lever it doesn\'t own; it was removed from "{o["title"]}".')
                if not levers:
                    continue
                if d["claims"] and stripped > len(d["claims"]) / 3:
                    omissions.append(f'{p["agent"].upper()} option "{o["title"]}" rejected: more than a third of its claims were unsupported.')
                    continue
                options.append({"option_id": f"{p['agent']}-{i + 1}", "title": o["title"], "summary": o["rationale"], "proposed_by": [p["agent"]], "levers": levers})
            c = to_constraint(d["constraint"]) if d.get("constraint") else None
            if c:
                constraints.append(c)
                constraints_added.append(f"{p['agent'].upper()}: {CONSTRAINT_LABEL[c.kind](c.value)}")
            position = check_groundedness(d["position"], facts)
            emit("agent.position", "proposals", {"agent": p["agent"], "stance": d["stance"], "option": d["options"][0]["title"] if d["options"] else None, "text": grounded_to_string(position) or "(Position removed: it contained numbers the data does not support.)", "stripped": len(position["stripped"]), "claims": [{"text": c2["text"], "ref": c2["metric_ref"]} for c2 in claims], "constraint": {"kind": "hard", "expr": CONSTRAINT_LABEL[c.kind](c.value)} if c else None})

        # 4. Quantification (code only)
        emit("phase.changed", "quantification", {"status": "The analyst is compiling every option into one mathematical program"})
        emit("agent.thinking", "quantification", {"agent": "quant", "status": "Compiling the program object", "focus": [o["title"] for o in options]})
        pace(1200)
        q = quantify(session_id=sid, assumptions=assumptions, options=options, constraints=constraints, company=company)
        emit("program.compiled", "quantification", {"program_id": q["program_id"], "class": "budget_allocation", "variables": q["solver"]["variables"], "constraints": q["solver"]["constraints"], "horizon": f"{s['horizon_months']} periods · month"})
        emit("solver.started", "quantification", {"solver": q["solver"]["name"], "program_id": q["program_id"]})

        def to_live(qr, provisional):
            return [{"option_id": o["option_id"], "title": o["title"], "proposed_by": o["proposed_by"], "profit_impact": o["uplift"], "runway_delta": o["runway_delta"], "provisional": provisional, "feasible": o["feasible"]} for o in qr["options"]]

        emit("solver.result", "quantification", {"agent": "quant", "gap_pct": q["solver"]["gap_pct"], "options": to_live(q, True)})
        emit("simulation.result", "quantification", {"draws": q["solver"]["draws"], "seed": q["solver"]["seed"], "runtime_ms": q["solver"]["runtime_ms"], "text": f"Monte Carlo: {q['solver']['draws']:,} paired draws over response curves, ramp and capacity priors."})

        # 5. Structured debate (one round at standard depth, two at deep)
        rounds = 2 if s["depth"] == "deep" else 1
        widen: list[str] = []
        notes: list[str] = []
        for rnd in range(1, rounds + 1):
            emit("phase.changed", "debate", {"status": f"Structured debate: round {rnd} of {rounds}"})
            table = results_table(q)
            for a in domain:
                emit("agent.thinking", "debate", {"agent": a, "status": "Checking the quantified options", "focus": [o["title"] for o in q["options"]]})
            pace(1800)
            ids = [o["option_id"] for o in q["options"]]
            debate = in_parallel(lambda a: {"agent": a, **call(a, "debate", DebateSchema, f'CEO question: """{s["question"]}"""\n\nBriefing:\n{digest}\n\nQuantified options from the Quant Analyst:\n{table}\n\nRaise at most one objection in a machine-readable form, or none. Option ids: {", ".join(ids)}.', lambda: scripted_debate(a, ids))}, domain)
            changed = False
            for d in debate:
                obj = d["data"].get("objection")
                if not obj:
                    continue
                resolution = "Recorded as a qualitative note. It does not change the recommendation."
                if obj["form"] == "constraint" and obj.get("constraint"):
                    c = to_constraint(obj["constraint"])
                    if c:
                        constraints.append(c)
                        constraints_added.append(f"{d['agent'].upper()}: {CONSTRAINT_LABEL[c.kind](c.value)}")
                        resolution = f"Added as a hard constraint ({CONSTRAINT_LABEL[c.kind](c.value)}) and the program was re-solved."
                        changed = True
                elif obj["form"] == "parameter" and obj.get("parameter"):
                    if obj["parameter"] not in widen:
                        widen.append(obj["parameter"])
                    resolution = "Both estimates now enter the Monte Carlo as a wider prior. The sensitivity output shows whether the dispute matters."
                    changed = True
                elif obj["form"] == "missing_option" and obj.get("option"):
                    owned = OWNERSHIP.get(d["agent"], ())
                    levers = [lv for lv in obj["option"]["levers"] if lv["lever_id"] in owned]
                    if levers:
                        options.append({"option_id": f"{d['agent']}-x{rnd}", "title": obj["option"]["title"], "summary": obj["option"]["rationale"], "proposed_by": [d["agent"]], "levers": levers})
                        resolution = "The option was added and quantified alongside the others."
                        changed = True
                else:
                    notes.append(f"{d['agent'].upper()}: {grounded(obj['text'])}")
                emit("agent.objection", "debate", {"agent": d["agent"], "to": obj["to_option_id"], "form": obj["form"], "text": grounded(obj["text"]), "resolution": resolution})
            if changed:
                emit("phase.changed", "debate", {"status": "Objections changed the program. The analyst is re-solving."})
                emit("agent.thinking", "debate", {"agent": "quant", "status": "Re-solving with added constraints and wider priors"})
                pace(1500)
                q = quantify(session_id=sid, assumptions=assumptions, options=options, constraints=constraints, widen=widen, company=company)
                emit("solver.result", "debate", {"agent": "quant", "gap_pct": q["solver"]["gap_pct"], "options": to_live(q, False)})
            elif rnd == rounds:
                emit("solver.result", "debate", {"agent": "quant", "gap_pct": q["solver"]["gap_pct"], "options": to_live(q, False)})

        # 6. Challenge
        emit("phase.changed", "challenge", {"status": "The Challenger is attacking the leading option"})
        emit("agent.thinking", "challenge", {"agent": "challenger", "status": "Looking for the assumption that breaks the plan"})
        pace(1800)
        challenge = call("challenger", "challenge", ChallengeSchema, f'CEO question: """{s["question"]}"""\n\nBriefing:\n{digest}\n\nQuantified options (ranked):\n{results_table(q)}\n\nAttack the leading option. One finding of each kind.', lambda: scripted_challenge(_uses_outbound(q, company)))["data"]
        for f in challenge["findings"]:
            emit("challenger.finding", "challenge", {"agent": "challenger", "kind": f["kind"], "text": grounded(f["text"]), "material": f["material"]})

        # 7. Arbitration: code ranks, the Chair explains
        emit("phase.changed", "arbitration", {"status": "The Chair is arbitrating"})
        emit("agent.thinking", "arbitration", {"agent": "chair", "status": "Explaining the result in business terms"})
        lead = next((o for o in q["options"] if o["feasible"]), q["options"][0])
        pace(1500)
        findings_txt = "\n".join(f"- {f['kind']}: {f['text']}" for f in challenge["findings"])
        arbitration = call("chair", "arbitration", ArbitrationSchema, f'CEO question: """{s["question"]}"""\n\nQuantified options, ranked by the solver (the ranking is final):\n{results_table(q)}\n\nThe recommended option is [{lead["option_id"]}] {lead["title"]}.\nChallenger findings:\n{findings_txt}\n\nExplain the decision to the CEO. Copy any number exactly from the table above.', lambda: scripted_arbitration(_uses_outbound(q, company), lead["plan"]["hires"] > 0))["data"]

        inputs = {"options": options, "constraints": [c.as_dict() for c in constraints], "widen": widen, "challenge": challenge, "arbitration": arbitration, "notes": notes, "constraints_added": constraints_added, "omissions": omissions}
        # Live only if at least one advisor actually answered; otherwise say plainly why the text is scripted.
        any_live = live and stats["calls"] > 0
        llm_stats = {"mode": "live" if any_live else "scripted", **stats}
        if any_live:
            llm_stats["model"] = model
        if not live:
            llm_stats["note"] = f"Agent text is scripted because {scripted_reason()}. Every number still comes from the real solver and simulation."
        elif fallbacks:
            llm_stats["note"] = f"{len(fallbacks)} advisor {'turn' if len(fallbacks) == 1 else 'turns'} used scripted text because the model was unavailable ({last_err[0]}). Every number still comes from the real solver and simulation."
        pkg = build_package(rec, q, inputs, assumptions, arbitration["rationale"], llm_stats, company, snapshot)
        emit("arbitration.result", "arbitration", {"agent": "chair", "recommended_option_id": pkg["recommended_option_id"], "tier": pkg["tier"], "text": grounded_to_string(pkg["rationale"])})

        # 8. Package (groundedness gate)
        emit("phase.changed", "package", {"status": "Running the groundedness check on every numeral"})
        rec["package"] = pkg
        rec["quant_inputs"] = inputs
        rec["session"]["status"] = "complete"
        rec["session"]["package_id"] = pkg["id"]
        emit("package.ready", "package", {"package_id": pkg["id"], "numerals": pkg["groundedness"]["numerals"], "resolved": pkg["groundedness"]["resolved"], "stripped": len(pkg["groundedness"]["stripped"]), "tier": pkg["tier"]})
        store.session_save(rec)
    except Exception as e:  # noqa: BLE001
        log.exception("[board] session %s failed", sid)
        emit("error", "package", {"message": failure_message(e, step[0], sid)})
        rec["session"]["status"] = "error"
        store.session_save(rec)


def failure_message(e: Exception, step: str, sid: str) -> str:
    """Explain a crashed session in plain words: where it stopped, the likely cause, and what to do."""
    raw = f"{type(e).__name__}: {e}".lower()
    where = step[0].lower() + step[1:] if step else "working"
    if any(k in raw for k in ("429", "quota", "resource_exhausted", "rate limit", "rate_limit")):
        cause = "The AI provider's usage limit was reached (the free Gemini tier allows only a few requests a minute). Wait a minute, then ask again."
    elif any(k in raw for k in ("timeout", "timed out", "deadline")):
        cause = "A step took too long and was cut off, usually because the server or the AI provider was slow. Ask again, or choose a lighter depth."
    elif any(k in raw for k in ("connection", "unreachable", "name resolution", "ssl")):
        cause = "The server couldn't reach the AI provider. Check the API key and the server's internet access, then ask again."
    elif any(k in raw for k in ("database", "operationalerror", "locked")):
        cause = "Saving to the database failed. Ask again in a moment."
    else:
        cause = "An unexpected error in the calculations stopped it. Ask again; if it fails the same way, report it with the session reference at the end of this message."
    return f"The board stopped while {where}. {cause} Nothing was approved or changed. (Session {sid} · {type(e).__name__})"


def rerun_with_overrides(sid: str, overrides: dict) -> dict | None:
    """Assumption edit: re-run quantification with stored agent inputs."""
    rec = store.session_get(sid)
    if not rec or not rec.get("quant_inputs") or not rec.get("package"):
        return None
    inputs = rec["quant_inputs"]
    rec["overrides"] = overrides
    company = store.company_get(rec["tenant"])
    if not company:
        return None
    snapshot = derive_snapshot(company)
    assumptions = resolve_assumptions(company, overrides)
    constraints = [Extra(c["kind"], c["value"]) for c in inputs["constraints"]]
    q = quantify(session_id=sid, assumptions=assumptions, options=inputs["options"], constraints=constraints, widen=inputs["widen"], company=company)
    rationale = inputs["arbitration"]["rationale"]
    llm_stats = rec["package"].get("llm")
    if llm_enabled():
        lead = next((o for o in q["options"] if o["feasible"]), q["options"][0])
        r = run_agent(agent="chair", system=system_prompt("chair"), user=f"The CEO changed an assumption and the program was re-solved.\nQuantified options, ranked (final):\n{results_table(q)}\n\nRecommended: [{lead['option_id']}] {lead['title']}.\nExplain the decision to the CEO. Copy any number exactly from the table above.", schema=ArbitrationSchema, effort="low", scripted=scripted_arbitration, live=True)
        rationale = r["data"]["rationale"]
        if llm_stats and r.get("usage"):
            llm_stats = {**llm_stats, "calls": llm_stats["calls"] + 1, "input_tokens": llm_stats["input_tokens"] + r["usage"]["input_tokens"], "output_tokens": llm_stats["output_tokens"] + r["usage"]["output_tokens"]}
    pkg = build_package(rec, q, inputs, assumptions, rationale, llm_stats, company, snapshot)
    pkg["approved"] = rec["package"].get("approved")
    if pkg["approved"] is None:
        pkg.pop("approved")
    rec["package"] = pkg
    store.session_save(rec)
    return pkg


# ---------------------------------------------------------------------------
# Location and pricing decisions
# ---------------------------------------------------------------------------

CLASS_NAME = {"new_location": "new location", "pricing": "pricing"}


def _quantify_other(cls: str, s: dict, company: dict, widen: bool = False) -> dict:
    inputs = s.get("inputs") or {}
    if cls == "new_location":
        return quantify_location(inputs, company, s["id"], widen=widen)
    return quantify_pricing(inputs, company, s["id"], horizon=s["horizon_months"], widen=widen)


def results_table_other(q: dict) -> str:
    k = lambda n: fmt_money(n, sign=True)  # noqa: E731
    lines = []
    for o in q["options"]:
        u = o["uplift"]
        extra = ""
        if o.get("npv"):
            extra += f" | NPV {k(o['npv']['p50'])}"
        if o.get("payback_p50"):
            extra += f" | pays back in month {o['payback_p50']}"
        if o.get("p_go") is not None:
            extra += f" | pilot says go in {jround(o['p_go'] * 100)}% of simulations"
        if o.get("price") is not None:
            extra += f" | units per month (median) {jround(o['volume_p50'])}"
        lines.append(f"- [{o['option_id']}] {o['title']} | net cash gain {q['horizon_label']}: median {k(u['p50'])} (P10 {k(u['p10'])}, P90 {k(u['p90'])}) | chance it beats not doing it: {jround(o['p_positive'] * 100)}% | cash-floor breach risk {jround(o['floor_breach_prob'] * 100)}% | {'feasible' if o['feasible'] else 'INFEASIBLE'}{extra}")
    return "\n".join(lines)


def facts_other(q: dict, inputs: dict) -> list[dict]:
    pid = q["program_id"]
    facts = []
    for o in q["options"]:
        u = o["uplift"]
        for key in ("p50", "p10", "p90"):
            facts.append({"value": u[key], "kind": "money", "prov": {**u["prov"], "label": f"{u['prov']['label']} ({key.upper()})"}})
        facts.append({"value": jround(o["p_positive"] * 100), "kind": "pct", "prov": {"kind": "simulation", "ref": f"{pid}.{o['option_id']}.p_positive", "label": f"Chance {o['title']} beats not doing it"}})
        facts.append({"value": jround(o["floor_breach_prob"] * 100), "kind": "pct", "prov": {"kind": "simulation", "ref": f"{pid}.{o['option_id']}.breach", "label": "Cash-floor breach risk"}})
        facts.append({"value": o["runway_delta"]["p50"], "kind": "months", "prov": o["runway_delta"]["prov"]})
        if o.get("npv"):
            facts.append({"value": o["npv"]["p50"], "kind": "money", "prov": o["npv"]["prov"]})
        if o.get("payback_p50"):
            facts.append({"value": o["payback_p50"], "kind": "count", "prov": {"kind": "simulation", "ref": f"{pid}.{o['option_id']}.payback", "label": "Typical payback month"}})
        if o.get("p_go") is not None:
            facts.append({"value": jround(o["p_go"] * 100), "kind": "pct", "prov": {"kind": "simulation", "ref": f"{pid}.pilot.go", "label": "Chance the pilot says go"}})
        if o.get("price") is not None:
            facts.append({"value": o["price"], "kind": "money", "prov": {"kind": "solver", "ref": f"{pid}.{o['option_id']}.price", "label": "Price in this option"}})
            facts.append({"value": jround(o["volume_p50"]), "kind": "count", "prov": {"kind": "simulation", "ref": f"{pid}.{o['option_id']}.volume", "label": "Units per month at this price (median)"}})
        if o["incremental_cost"] > 1:
            facts.append({"value": o["incremental_cost"], "kind": "money", "prov": {"kind": "derived", "ref": f"{pid}.{o['option_id']}.invest", "label": "Money put in"}})
    for key, v in inputs.items():
        if isinstance(v, (int, float)):
            facts.append({"value": v, "kind": "money" if key in ("setup_cost", "fixed_monthly", "price", "unit_cost", "past_price", "pilot_cost") else "count", "prov": {"kind": "metric", "ref": f"input.{key}", "label": f"Entered by you: {key.replace('_', ' ')}"}})
    facts.append({"value": q["solver"]["draws"], "kind": "count", "prov": {"kind": "derived", "ref": f"{pid}.draws", "label": "Monte Carlo draws"}})
    if q.get("horizon_months"):
        facts.append({"value": q["horizon_months"], "kind": "months", "prov": {"kind": "derived", "ref": f"{pid}.horizon", "label": "Horizon"}})
    return facts


def build_package_other(rec: dict, q: dict, inputs: dict, rationale_text: str, llm_stats: dict, company: dict, snapshot: dict, facts: list[dict]) -> dict:
    s = rec["session"]
    cls = q["decision_class"]
    tier, reason = compute_tier(q, inputs["challenge"])
    reason = reason.replace("today's plan", "not doing it")
    # Without evidence from this business, the model's ranking is a guide, not a recommendation.
    if tier == "recommended" and cls == "pricing" and "prior" in q["program_object"]["elasticity"]["source"] and "past price" not in q["program_object"]["elasticity"]["source"]:
        tier, reason = "directional", "How your customers react to price is an industry estimate until you've changed a price. Try the new price on new customers first; the result firms this up."
    # A location's demand is always the CEO's estimate here; pre-registrations or a pilot are the evidence.
    if tier == "recommended" and cls == "new_location":
        tier, reason = "directional", "The customer numbers are your estimate, not a measurement. Pre-registrations or a pilot would turn this into a firm recommendation."
    feasible = [o for o in q["options"] if o["feasible"]]
    lead = feasible[0] if feasible else q["options"][0]
    snap = snapshot["snapshot_version"]
    cur = company["profile"].get("currency") or "EGP"
    ins = s.get("inputs") or {}
    rationale = check_groundedness(rationale_text, facts)
    failure = check_groundedness(inputs["arbitration"]["failure_scenario"], facts)
    metric = lambda mid: next((m for m in snapshot["metrics"] if m["id"] == mid), None)  # noqa: E731
    cash_m = metric("cash_balance.latest")
    floor = company["objective"].get("cash_floor")

    if tier == "recommended":
        recommendation = f"{lead['title']}. Expected net cash gain {q['horizon_label']} of {fmt_money(lead['uplift']['p50'], sign=True)}, with a {jround(lead['p_positive'] * 100)}% chance of beating not doing it."
        headline = lead["title"]
    elif lead["uplift"]["p50"] <= 0:
        recommendation = "No option is expected to pay off under these numbers."
        headline = "None of the options is expected to pay off with these numbers. Here is the closest one and what would change it."
    else:
        recommendation = f"No firm recommendation. {lead['title']} leads, but the evidence is not strong enough to rank it."
        headline = "The board could not rank one option. Here is the leading one, with its risks."

    co_rev = sum(m["revenue"] for m in [m for m in company["months"] if m.get("revenue") is not None][-3:]) / 3
    if cls == "new_location":
        breakeven = math.ceil(lead["breakeven"])
        kpis = [
            {"id": "customers", "label": "Customers per month at the new place", "unit": "count", "before": 0, "after": min(float(ins.get("customers") or 0), lead["capacity"])},
            {"id": "fixed", "label": "Fixed costs per month", "unit": "money", "before": 0, "after": lead["fixed_monthly"]},
            {"id": "breakeven", "label": "Customers needed to break even", "unit": "count", "before": 0, "after": breakeven},
        ]
        w1 = {"metric": "Customers at the new location / month", "current": "0", "trigger": f"Below {jround(breakeven):,} three months after opening → reconvene the board", "prov": {"kind": "derived", "ref": f"{q['program_id']}.breakeven", "label": "Break-even customers per month"}, "metric_id": "location.customers", "value": 0, "threshold": breakeven, "direction": "below", "action": "reconvene", "kind": "count"}
        trigger = f"Fewer than {jround(breakeven):,} customers a month three months after opening"
    else:
        p0, q0 = float(ins["price"]), float(ins["units"])
        kpis = [
            {"id": "price", "label": "Price", "unit": "money", "before": p0, "after": lead.get("price", p0)},
            {"id": "units", "label": "Units per month (median)", "unit": "count", "before": q0, "after": lead.get("volume_p50", q0)},
        ]
        expect = lead.get("volume_p50", q0)
        w1 = {"metric": "Units sold / month", "current": f"{q0:,.0f}", "trigger": f"Below {jround(expect * 0.85):,} two months running → go back to the old price", "prov": {"kind": "simulation", "ref": f"{q['program_id']}.{lead['option_id']}.volume", "label": "Expected units at the new price"}, "metric_id": "pricing.units", "value": q0, "threshold": jround(expect * 0.85), "direction": "below", "action": "revert", "kind": "count"}
        trigger = f"Units sold below {jround(expect * 0.85):,} a month for two months"
    w3 = {"metric": "Cash balance", "current": cash_m["display"] if cash_m else "n/a", "trigger": f"Within {fmt_money(floor * 0.2, currency=cur)} of the floor → pause the plan" if floor else "Falls two months running → pause the plan", "prov": {"kind": "metric", "ref": "cash_balance.latest", "label": "Cash balance", "snapshot": snap}, "metric_id": "cash_balance.latest", "value": cash_m["value"] if cash_m else 0, "threshold": floor * 1.2 if floor else 0, "direction": "below", "action": "freeze", "kind": "money"}

    base = now_ms()
    due = [iso_from_ms(base + d * 86_400_000)[:10] for d in (6, 9, 13, 41)]
    card = {
        "headline": headline,
        "kpis": kpis,
        "net_value": lead["uplift"],
        "incremental_cost": lead["incremental_cost"],
        "roi": lead["roi"],
        "payback_months": lead.get("payback_p50"),
        "horizon_label": q["horizon_label"],
        "cover_today": (cash_m["value"] if cash_m else 0) / max(1, co_rev),
        "paths": [],
    }
    if lead["uplift"]["p50"] <= 0:
        card["warning"] = "In the expected case this does not pay off. It is shown for comparison, not as a recommendation."
    elif lead["p_positive"] < 0.8:
        card["warning"] = f"It beats not doing it in {jround(lead['p_positive'] * 100)}% of simulations, below the 80% bar for a firm recommendation."
    options = [{k: v for k, v in {
        "option_id": o["option_id"], "title": o["title"], "summary": o["summary"], "proposed_by": o["proposed_by"], "profit_impact": o["uplift"], "roi": o["roi"], "runway_delta": o["runway_delta"], "levers": o["levers"], "rank": i + 1, "feasible": o["feasible"], "infeasible_reason": o["infeasible_reason"], "p_positive": o["p_positive"], "binding": o["solve"]["binding"],
    }.items() if not (k == "infeasible_reason" and v is None)} for i, o in enumerate(q["options"])]
    return {
        "id": f"pkg-{s['id']}",
        "session_id": s["id"],
        "question": s["question"],
        "decision_class": cls,
        "tier": tier,
        "tier_reason": reason,
        "snapshot_version": snap,
        "program_id": q["program_id"],
        "recommendation": recommendation,
        "recommended_option_id": lead["option_id"],
        "options": options,
        "frontier": [],
        "tradeoff_statement": "",
        "horizon_label": q["horizon_label"],
        "analysis": q["analysis"],
        "inputs": ins,
        "assumptions": [],
        "failure_scenario": {"text": grounded_to_string(failure) or "The plan underperforms its expected case.", "trigger": trigger, "prov": w1["prov"]},
        "challenger": [{"kind": f["kind"], "text": grounded_to_string(check_groundedness(f["text"], facts)) or f["kind"], "resolved": (not f["material"]) or f["covered_by_reversal_trigger"]} for f in inputs["challenge"]["findings"]],
        "steps": [{"text": grounded_to_string(check_groundedness(st["text"], facts)) or "".join(ch for ch in st["text"] if not ch.isdigit()), "owner": st["owner_role"], "due": due[i]} for i, st in enumerate(inputs["arbitration"]["steps"][:4])],
        "watch": [w1, w3],
        "omissions": inputs["omissions"],
        "card": card,
        "computed_at": now_iso(),
        "solver": q["solver"],
        "chance_constraint": q.get("chance_constraint"),
        "rationale": rationale,
        "groundedness": {"numerals": rationale["numerals"] + failure["numerals"], "resolved": rationale["resolved"] + failure["resolved"], "stripped": rationale["stripped"] + failure["stripped"]},
        "llm": llm_stats,
        "tornado": q["tornado"],
        "constraints_added": [],
        "qualitative_notes": inputs["notes"],
        "program_object": q["program_object"],
    }


def _run_other(cls, s, rec, company, snapshot, digest, facts, domain, emit, call, pace, in_parallel, grounded, live, model, stats, fallbacks, last_err, omissions) -> None:
    """Board session for a new location or a price change: the agents argue, the models decide the numbers."""
    name = CLASS_NAME[cls]
    ins = s.get("inputs") or {}
    missing = missing_for(cls, ins)
    if missing:
        emit("phase.changed", "quantification", {"status": "The analyst is checking the inputs this decision needs"})
        emit("session.abstained", "quantification", {"agent": "quant", "reason": "insufficient_evidence", "text": f"This is a {name} decision. The model can size it, but it needs a few numbers that aren't in your data yet. Ask again from the Decision Room and fill them in when it asks.", "needs": missing})
        rec["session"]["status"] = "abstained"
        store.session_save(rec)
        return

    emit("phase.changed", "briefing", {"status": "Building the state briefing from the KPI snapshot"})
    entered = ", ".join(f"{k.replace('_', ' ')} {v:g}" for k, v in ins.items() if isinstance(v, (int, float)))
    emit("agent.position", "briefing", {"agent": "system", "stance": "briefing", "text": f"State briefing compiled by code from snapshot {snapshot['snapshot_version']}, plus the figures you entered for this question.", "digest": [f"{m['label']}: {m['display']}" for m in snapshot["metrics"] if m["id"] in ("revenue.month.latest", "gross_margin_pct.latest", "cash_balance.latest", "cash_floor")] + ([f"Entered for this question: {entered}"] if entered else [])})
    brief = f"{digest}\nFigures the CEO entered for this question: {entered or 'none'}."

    emit("phase.changed", "proposals", {"status": f"{len(domain)} executives are giving their view independently. The analyst builds the options."})
    for a in domain:
        emit("agent.thinking", "proposals", {"agent": a, "status": "Reviewing the question from its seat", "focus": [name]})

    def view(a):
        t0 = time.time()
        r = call(a, "proposals", ProposalSchema, f'CEO question: """{s["question"]}"""\nDecision class: {name}. The Quant Analyst builds and sizes the options with a model; you propose no levers. Leave options empty and constraint null. Give your position and the risks you see from your seat, citing only briefing numbers.\n\nBriefing:\n{brief}', lambda: scripted_view(a, cls))
        if not live:
            time.sleep(max(0, (2200 + domain.index(a) * 700) / 1000 - (time.time() - t0)))
        return {"agent": a, **r}

    for v in in_parallel(view, domain):
        d = v["data"]
        if not v["ok"] and live:
            omissions.append(f"{v['agent'].upper()} used scripted text: {v.get('error')}")
        emit("agent.position", "proposals", {"agent": v["agent"], "stance": "inform", "option": None, "text": grounded(d["position"]) or "(Position removed: it contained numbers the data does not support.)", "stripped": 0, "claims": [], "constraint": None})

    emit("phase.changed", "quantification", {"status": "The analyst is running the model"})
    emit("agent.thinking", "quantification", {"agent": "quant", "status": "Simulating every option", "focus": ["Open now", "Smaller format", "Pilot first"] if cls == "new_location" else ["Price grid", "Customer response", "Capacity"]})
    pace(1200)
    q = _quantify_other(cls, s, company)
    emit("program.compiled", "quantification", {"program_id": q["program_id"], "class": cls, "variables": q["solver"]["variables"], "constraints": q["solver"]["constraints"], "horizon": f"{q['horizon_months']} periods · month"})
    emit("solver.started", "quantification", {"solver": q["solver"]["name"], "program_id": q["program_id"]})

    def to_live(qr, provisional):
        return [{"option_id": o["option_id"], "title": o["title"], "proposed_by": o["proposed_by"], "profit_impact": o["uplift"], "runway_delta": o["runway_delta"], "provisional": provisional, "feasible": o["feasible"]} for o in qr["options"]]

    emit("solver.result", "quantification", {"agent": "quant", "gap_pct": 0, "options": to_live(q, True)})
    emit("simulation.result", "quantification", {"draws": q["solver"]["draws"], "seed": q["solver"]["seed"], "runtime_ms": q["solver"]["runtime_ms"], "text": f"Monte Carlo: {q['solver']['draws']:,} draws over demand, costs and timing."})

    facts = facts + facts_other(q, ins)
    grounded2 = lambda text: grounded_to_string(check_groundedness(text, facts))  # noqa: E731

    # One debate round: a disputed estimate widens the demand uncertainty and the model re-runs.
    emit("phase.changed", "debate", {"status": "Structured debate: round 1 of 1"})
    ids = [o["option_id"] for o in q["options"]]
    pace(1500)
    debate = in_parallel(lambda a: {"agent": a, **call(a, "debate", DebateSchema, f'CEO question: """{s["question"]}"""\n\nBriefing:\n{brief}\n\nOptions from the Quant Analyst:\n{results_table_other(q)}\n\nRaise at most one objection, or none. Use form "parameter" if you think the demand estimate is too confident; any other form is recorded as a note. Option ids: {", ".join(ids)}.', lambda: {"objection": None})}, domain)
    notes: list[str] = []
    widen = False
    for d in debate:
        obj = d["data"].get("objection")
        if not obj:
            continue
        if obj["form"] == "parameter":
            widen = True
            resolution = "The demand estimate now enters the simulation with a wider range."
        else:
            notes.append(f"{d['agent'].upper()}: {grounded2(obj['text'])}")
            resolution = "Recorded as a note."
        emit("agent.objection", "debate", {"agent": d["agent"], "to": obj["to_option_id"], "form": obj["form"], "text": grounded2(obj["text"]), "resolution": resolution})
    if widen:
        emit("agent.thinking", "debate", {"agent": "quant", "status": "Re-running with a wider demand range"})
        q = _quantify_other(cls, s, company, widen=True)
        facts = facts + facts_other(q, ins)
    emit("solver.result", "debate", {"agent": "quant", "gap_pct": 0, "options": to_live(q, False)})

    emit("phase.changed", "challenge", {"status": "The Challenger is attacking the leading option"})
    emit("agent.thinking", "challenge", {"agent": "challenger", "status": "Looking for the assumption that breaks the plan"})
    pace(1500)
    challenge = call("challenger", "challenge", ChallengeSchema, f'CEO question: """{s["question"]}"""\n\nBriefing:\n{brief}\n\nOptions (ranked):\n{results_table_other(q)}\n\nAttack the leading option. One finding of each kind.', lambda: scripted_challenge_for(cls))["data"]
    for f in challenge["findings"]:
        emit("challenger.finding", "challenge", {"agent": "challenger", "kind": f["kind"], "text": grounded2(f["text"]), "material": f["material"]})

    emit("phase.changed", "arbitration", {"status": "The Chair is arbitrating"})
    emit("agent.thinking", "arbitration", {"agent": "chair", "status": "Explaining the result in business terms"})
    lead = next((o for o in q["options"] if o["feasible"]), q["options"][0])
    pace(1200)
    findings_txt = "\n".join(f"- {f['kind']}: {f['text']}" for f in challenge["findings"])
    arbitration = call("chair", "arbitration", ArbitrationSchema, f'CEO question: """{s["question"]}"""\n\nOptions, ranked by the model (the ranking is final):\n{results_table_other(q)}\n\nThe leading option is [{lead["option_id"]}] {lead["title"]}.\nChallenger findings:\n{findings_txt}\n\nExplain the decision to the CEO. Copy any number exactly from the table above.', lambda: scripted_arbitration_for(cls))["data"]

    any_live = live and stats["calls"] > 0
    llm_stats = {"mode": "live" if any_live else "scripted", **stats}
    if any_live:
        llm_stats["model"] = model
    if not live:
        llm_stats["note"] = f"Agent text is scripted because {scripted_reason()}. Every number still comes from the real model and simulation."
    elif fallbacks:
        llm_stats["note"] = f"{len(fallbacks)} advisor {'turn' if len(fallbacks) == 1 else 'turns'} used scripted text because the model was unavailable ({last_err[0]}). Every number still comes from the real model and simulation."
    inputs = {"challenge": challenge, "arbitration": arbitration, "notes": notes, "omissions": omissions, "widen": widen}
    pkg = build_package_other(rec, q, inputs, arbitration["rationale"], llm_stats, company, snapshot, facts)
    emit("arbitration.result", "arbitration", {"agent": "chair", "recommended_option_id": pkg["recommended_option_id"], "tier": pkg["tier"], "text": grounded_to_string(pkg["rationale"])})
    emit("phase.changed", "package", {"status": "Running the groundedness check on every numeral"})
    rec["package"] = pkg
    rec["quant_inputs"] = None
    rec["session"]["status"] = "complete"
    rec["session"]["package_id"] = pkg["id"]
    emit("package.ready", "package", {"package_id": pkg["id"], "numerals": pkg["groundedness"]["numerals"], "resolved": pkg["groundedness"]["resolved"], "stripped": len(pkg["groundedness"]["stripped"]), "tier": pkg["tier"]})
    store.session_save(rec)
