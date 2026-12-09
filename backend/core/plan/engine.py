"""
The standing plan: the board's recommendations assembled into one plan it owns and revises.

 - Quarterly initiative portfolio: candidates are quantified with the same response model and
   Monte Carlo as board sessions; HiGHS then picks which to start in which quarter under a spend
   cap, a cash floor, a limit on concurrent starts, lead times, precedence and mutual exclusion.
 - Annual goal plus a rolling-horizon loop with three triggers (cadence, variance, completion),
   a locked current quarter, and a changelog so the plan never mutates silently.
"""

from __future__ import annotations

import copy
import time
from datetime import datetime, timedelta, timezone

from ..lib.fmt import add_months, jround, now_iso
from ..quant.milp import SOLVER_NAME, run_lp
import numpy as np

from ..quant.calibration import Z80, stamp
from ..quant.model import ModelParams, Plan, build_params, current_plan, point_draw, resolve_assumptions, simulate_plan, simulate_point
from ..quant.quantify import DRAWS, SEED, describe_levers, make_draws, plan_from_levers, quantify, quantile_sorted, rng_for


class PlanError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _round5k(v: float) -> int:
    return jround(v / 5000) * 5000


def candidates(c: dict) -> list[dict]:
    com = c["commercial"]
    out = []
    # A first salesperson, or a first ad, rests on benchmarks, not the company's own history: such
    # initiatives are marked untested and can be Directional at most.
    first_rep = com.get("sales_reps") == 0
    if com.get("sales_reps") is not None:
        out.append({"key": "rep-1", "title": "Hire a first salesperson" if first_rep else "Hire one sales rep", "summary": "Someone whose job is winning bigger orders and repeat customers. Their return is a benchmark until they are in post." if first_rep else "Add selling capacity to work the leads the current team can't reach.", "untested": first_rep, "owner": "cso", "role": "Sales lead", "kind": "hire", "levers": [{"lever_id": "headcount.sales", "delta": 1}], "lead_days": 45, "reversibility": "costly", "exclusive": "reps", "attribution": {"method": "before_after", "note": "Compared with the same period's pipeline closed per rep before the hire, adjusted for lead volume."}})
        out.append({"key": "rep-2", "title": "Hire two sales reps", "untested": first_rep, "summary": "Add two reps at once; ramp takes months, so the gain arrives late.", "owner": "cso", "role": "Sales lead", "kind": "hire", "levers": [{"lever_id": "headcount.sales", "delta": 2}], "lead_days": 45, "reversibility": "costly", "exclusive": "reps", "attribution": {"method": "before_after", "note": "Compared with closed deals per rep before the hires, adjusted for lead volume."}})
    if (com.get("spend_outbound") or 0) > 0:
        out.append({"key": "outbound-up", "title": "Raise the outbound programme by 25%", "summary": "Fund more outreach where the team can still absorb it.", "owner": "cmo", "role": "Marketing lead", "kind": "spend", "levers": [{"lever_id": "spend.channel.outbound", "delta": _round5k(com["spend_outbound"] * 0.25)}], "lead_days": 21, "reversibility": "free", "attribution": {"method": "before_after", "note": "Meetings booked per week against the eight weeks before the change."}})
    if (com.get("spend_google") or 0) > 0:
        out.append({"key": "google-up", "title": "Raise Google ads by 20%", "summary": "Search demand is closer to intent, so returns saturate later than social.", "owner": "cmo", "role": "Marketing lead", "kind": "spend", "levers": [{"lever_id": "spend.channel.google", "delta": _round5k(com["spend_google"] * 0.2)}], "lead_days": 7, "reversibility": "free", "attribution": {"method": "before_after", "note": "Qualified leads from search against the prior eight weeks."}})
    if (com.get("spend_meta") or 0) > 0:
        out.append({"key": "meta-cut", "title": "Cut Meta spend by 30%", "summary": "Move money out of the channel closest to saturation.", "owner": "cmo", "role": "Marketing lead", "kind": "spend", "levers": [{"lever_id": "spend.channel.meta", "delta": -_round5k(com["spend_meta"] * 0.3)}], "lead_days": 7, "reversibility": "free", "depends_on": "meta-test", "attribution": {"method": "geo_holdout", "note": "The geo-holdout from the earlier test gives the control: regions kept at old spend versus regions cut."}})
        out.append({"key": "meta-test", "title": "Run a Meta geo-holdout test", "summary": "Pause Meta in a few regions to measure what it really adds before moving real money.", "owner": "cmo", "role": "Marketing lead", "kind": "test", "levers": [], "lead_days": 14, "reversibility": "free", "attribution": {"method": "geo_holdout", "note": "Matched regions with and without Meta; the gap is the channel's true contribution."}})
    if com.get("spend_meta") == 0:
        trail = _trailing(c)[-3:]
        rev_m = sum(m["revenue"] for m in trail) / max(1, len(trail))
        out.append({"key": "meta-start", "title": "Start a small Facebook & Instagram ads test", "summary": "A modest monthly budget for three months to learn what ads really bring in, before spending more.", "owner": "cmo", "role": "Marketing lead", "kind": "spend", "untested": True, "levers": [{"lever_id": "spend.channel.meta", "delta": max(5000, _round5k(rev_m * 0.01))}], "lead_days": 7, "reversibility": "free", "attribution": {"method": "before_after", "note": "Orders and enquiries in the test months against the months before, adjusted for season."}})
    if com.get("utilization_pct") is not None and com["utilization_pct"] < 80:
        out.append({"key": "utilization", "title": "Raise billable utilization by 5 points", "summary": "Re-plan staffing and bench time so more paid hours are billed.", "owner": "coo", "role": "Operations lead", "kind": "soft", "levers": [], "lead_days": 30, "reversibility": "free", "attribution": {"method": "none", "note": "No clean control exists; the effect is judged against the trend and this assumption."}, "assumption": {"text": "Share of the freed capacity that actually gets billed", "value": 40, "unit": "%", "min": 10, "max": 80, "step": 5}})
    return out


def _trailing(c: dict) -> list[dict]:
    return [m for m in c["months"] if m.get("revenue") is not None and m.get("direct_cost") is not None and m.get("opex") is not None][-12:]


def _payback_months(plan: Plan, p: ModelParams) -> int | None:
    d = point_draw(p)
    base = simulate_point(current_plan(p), p, d)
    sim = simulate_point(plan, p, d)
    gain = [c - base["path"][i] for i, c in enumerate(sim["path"])]
    if all(g >= 0 for g in gain):
        return 0
    low = gain.index(min(gain))
    after = next((i for i, g in enumerate(gain) if i >= low and g >= 0), -1)
    return after + 1 if after >= 0 else None


def evaluate(company: dict, cands: list[dict]) -> dict:
    """Net 12-month gain, spread of the estimate, and cost for each candidate."""
    assumptions = resolve_assumptions(company)
    p = build_params(assumptions, company)
    hard = [x for x in cands if x["kind"] in ("hire", "spend")]
    opts = [{"option_id": x["key"], "title": x["title"], "summary": x["summary"], "proposed_by": [x["owner"]], "levers": x["levers"]} for x in hard]
    q = quantify(session_id="plan", assumptions=assumptions, options=opts, include_optimum=False, company=company) if hard else None
    by_key = {o["option_id"]: o for o in (q["options"] if q else [])}
    months = _trailing(company)
    rev12 = sum(m["revenue"] for m in months)
    gp12 = sum(m["revenue"] - m["direct_cost"] for m in months)
    margin = gp12 / rev12 if rev12 else 0.35
    out: dict[str, dict] = {}

    def prov(ref, label):
        return {"kind": "derived", "ref": f"plan.{ref}", "label": label, "detail": "Derived from your last twelve months and the editable assumption shown on the initiative"}

    for x in cands:
        if x["kind"] == "soft":
            util = company["commercial"].get("utilization_pct") or 70
            # capacity decisions scored so far recalibrate how much freed capacity really gets billed
            share = ((x.get("assumption") or {}).get("value", 40)) / 100 * (company.get("calibration") or {}).get("capacity_mult", 1.0)
            p50 = rev12 * (5 / max(10, util)) * margin * share
            out[x["key"]] = {"benefit": {"p50": p50, "p10": p50 * 0.3, "p90": p50 * 1.7, "unit": "EGP", "prov": prov(x["key"], x["title"])}, "cost": 0, "p_pos": 0.7, "payback": 2, "levers": [{"lever_id": "utilization", "label": "Billable utilization", "delta": "+5 pts"}], "feasible": True}
        elif x["kind"] == "test":
            out[x["key"]] = {"benefit": {"p50": 0, "p10": 0, "p90": 0, "unit": "EGP", "prov": prov(x["key"], x["title"])}, "cost": 25_000, "p_pos": 1, "payback": None, "levers": [{"lever_id": "test", "label": "Geo-holdout", "delta": "one month, a few regions"}], "feasible": True}
        else:
            o = by_key.get(x["key"])
            if not o:
                continue
            out[x["key"]] = {"benefit": o["uplift"], "cost": o["incremental_cost"], "p_pos": o["p_positive"], "payback": _payback_months(o["_plan"], p), "levers": describe_levers(p, o["_plan"]), "feasible": o["feasible"], "_plan": o["_plan"]}
    # The test's value is information: a share of what the cut it unlocks is worth.
    cut, test = out.get("meta-cut"), out.get("meta-test")
    if cut and test:
        test["benefit"] = {**test["benefit"], "p50": max(0, cut["benefit"]["p50"]) * 0.15, "p10": 0, "p90": max(0, cut["benefit"]["p90"]) * 0.2}
    return {"out": out, "p": p}


def _quarter_start(base: datetime, q: int) -> datetime:
    y, m = add_months(base.year, base.month, 3 * (q - 1))
    return datetime(y, m, 1, tzinfo=timezone.utc)


def _iso(d: datetime) -> str:
    return d.strftime("%Y-%m-%d")


def _scale(q: int, lead_days: int) -> float:
    """Share of the standalone estimate still earned when the initiative starts in quarter q."""
    f = lambda qq: max(0, 12 - 3 * (qq - 1) - lead_days / 30) / 12  # noqa: E731
    return f(q) / f(1) if f(1) > 0 else 0


def _spend_share(q: int) -> float:
    return max(0, 12 - 3 * (q - 1)) / 12


def _select(company: dict, cands: list[dict], ev: dict, first_quarter: int, fixed: list[dict]) -> dict:
    p = ev["p"]
    floor = p.floor
    headroom = max(0, p.cash0 - floor)
    eligible: list[dict] = []
    considered: list[dict] = []
    fixed_keys = {f["key"] for f in fixed}
    fixed_groups = {c["exclusive"] for c in cands if c["key"] in fixed_keys and c.get("exclusive")}
    for x in cands:
        if x["key"] in fixed_keys:
            continue
        e = ev["out"].get(x["key"])
        if not e:
            continue
        if x.get("exclusive") and x["exclusive"] in fixed_groups:
            considered.append({"key": x["key"], "title": x["title"], "reason": "Already covered by an approved initiative in the same group."})
            continue
        if x["kind"] != "test" and e["benefit"]["p50"] <= 0:
            considered.append({"key": x["key"], "title": x["title"], "reason": "Not worth doing: its expected gain is not positive after its own cost."})
        elif x["kind"] != "test" and e["p_pos"] < 0.6:
            considered.append({"key": x["key"], "title": x["title"], "reason": f"Beats today's plan in only {jround(e['p_pos'] * 100)}% of simulations (needs 60%)."})
        elif not e["feasible"]:
            considered.append({"key": x["key"], "title": x["title"], "reason": "Would breach the cash floor or the outbound capacity limit."})
        else:
            eligible.append(x)
    # a test only matters if the move it unlocks is eligible
    keep = [x for x in eligible if not (x["key"] == "meta-test" and not any(y["key"] == "meta-cut" for y in eligible))]
    if len(eligible) != len(keep):
        considered.append({"key": "meta-test", "title": "Run a Meta geo-holdout test", "reason": "The move it would unlock is not worth doing."})
    qs = [q for q in (1, 2, 3, 4) if q >= first_quarter]
    cum_cap = lambda q: max(0, p.cash0 * 1000 + p.baseNet * 1000 * 3 * q - floor * 1000) * 0.6  # noqa: E731
    # When the business alone heads below its floor this year there is no cash for a test, so a
    # reversible move that saves money (a cut) no longer waits for one: it can be undone if sales drop.
    tight = cum_cap(qs[-1]) <= 0 if qs else False
    if tight:
        keep = [({k: v for k, v in x.items() if k != "depends_on"} if x.get("depends_on") and x.get("reversibility") == "free" and ev["out"][x["key"]]["cost"] < 0 else x) for x in keep]
    items = [x for x in keep if not (x.get("depends_on") and not any(y["key"] == x["depends_on"] for y in keep) and x["depends_on"] not in fixed_keys)]

    cap_q = 0.3 * headroom  # kEGP an initiative batch may add per quarter
    live = [f for f in fixed if f["status"] not in ("dropped", "reversed")]
    committed_cost = lambda up_to: sum(f["cost"] for f in live if f["quarter"] <= up_to)  # noqa: E731
    committed_in = lambda q: sum(f["cost"] for f in live if f["quarter"] == q)  # noqa: E731

    def kk(v: float) -> str:
        if abs(v) < 1e-9:
            return "0"
        s = f"{v / 1000:.6f}".rstrip("0").rstrip(".")
        return s or "0"

    var = lambda i, q: f"x{i}q{q}"  # noqa: E731
    obj = []
    for i, x in enumerate(items):
        for q in qs:
            val = ev["out"][x["key"]]["benefit"]["p50"] * _scale(q, x["lead_days"])
            obj.append(f"{'+' if val >= 0 else '-'} {kk(abs(val))} {var(i, q)}")
    cons: list[str] = []

    def add(name, expr, rhs):
        cons.append(f" {name}: {expr} {rhs}")

    for i, _ in enumerate(items):
        add(f"once{i}", " ".join(f"+ {var(i, q)}" for q in qs), "<= 1")
    groups: dict[str, list[int]] = {}
    for i, x in enumerate(items):
        if x.get("exclusive"):
            groups.setdefault(x["exclusive"], []).append(i)
    for g, idx in groups.items():
        add(f"excl_{g}", " ".join(f"+ {var(i, q)}" for i in idx for q in qs), "<= 1")
    for q in qs:
        add(f"conc{q}", " ".join(f"+ {var(i, q)}" for i in range(len(items))), f"<= {max(0, 2 - sum(1 for f in live if f['quarter'] == q))}")
        add(f"cap{q}", " ".join(f"+ {kk(ev['out'][x['key']]['cost'] * _spend_share(q))} {var(i, q)}" for i, x in enumerate(items)), f"<= {kk(max(0, cap_q * 1000 - committed_in(q)))}")
        add(f"cum{q}", " ".join(f"+ {kk(ev['out'][x['key']]['cost'] * _spend_share(qq))} {var(i, qq)}" for i, x in enumerate(items) for qq in qs if qq <= q), f"<= {kk(max(0, cum_cap(q) - committed_cost(q)))}")
    for i, x in enumerate(items):
        if not x.get("depends_on"):
            continue
        d = next((j for j, y in enumerate(items) if y["key"] == x["depends_on"]), -1)
        for q in qs:
            earlier = "".join(f" - {var(d, qq)}" for qq in qs if qq < q) if d >= 0 else ""
            add(f"prec{i}q{q}", f"{var(i, q)}{earlier}", "<= 0")

    picked: dict[str, int] = {}
    status, runtime = "Optimal", 0
    if items:
        binaries = " ".join(var(i, q) for i in range(len(items)) for q in qs)
        lp = f"Maximize\n obj: {' '.join(obj) or '0 x0q1'}\nSubject To\n" + "\n".join(cons) + f"\nBinary\n {binaries}\nEnd\n"
        t0 = time.perf_counter()
        r = run_lp(lp, {"mip_rel_gap": 1e-4, "time_limit": 10.0})
        runtime = jround((time.perf_counter() - t0) * 1000)
        status = r.status
        for i, x in enumerate(items):
            for q in qs:
                if r.columns.get(var(i, q), 0) > 0.5:
                    picked[x["key"]] = q
    for x in items:
        if x["key"] not in picked:
            cost = ev["out"][x["key"]]["cost"]
            no_room = cost > 0 and all(cost * _spend_share(q) > max(0, cum_cap(q) - committed_cost(q)) for q in qs)
            reason = ("Not selected: cash is heading toward your floor this year, so there is no room for its cost. Cash-saving moves come first."
                      if no_room else "Not selected: another initiative uses the same cash or slot with a better return.")
            considered.append({"key": x["key"], "title": x["title"], "reason": reason})
    return {"items": items, "picked": picked, "considered": considered, "status": status, "runtime": runtime, "variables": len(items) * len(qs), "constraints": len(cons), "qs": qs, "cap_q": cap_q}


def _build(company: dict, cands: list[dict], ev: dict, picked: dict[str, int], base: datetime, fixed: list[dict]) -> list[dict]:
    made = []
    for x in cands:
        if x["key"] not in picked:
            continue
        e = ev["out"][x["key"]]
        q = picked[x["key"]]
        s = _scale(q, x["lead_days"])
        tier = "directional" if x["kind"] in ("soft", "test") or x.get("untested") else ("recommended" if e["p_pos"] >= 0.8 else "directional")
        ini = {
            "id": f"ini-{x['key']}",
            "key": x["key"],
            "title": x["title"],
            "summary": x["summary"],
            "owner_agent": x["owner"],
            "owner_role": x["role"],
            "kind": x["kind"],
            "quarter": q,
            "start_date": _iso(_quarter_start(base, q)),
            "levers": e["levers"],
            "cost": e["cost"] * _spend_share(q),
            "benefit": {**e["benefit"], "p10": e["benefit"]["p10"] * s, "p50": e["benefit"]["p50"] * s, "p90": e["benefit"]["p90"] * s},
            "payback_months": e["payback"],
            "lead_days": x["lead_days"],
            "reversibility": x["reversibility"],
            "p_positive": e["p_pos"],
            "tier": tier,
            "attribution": x["attribution"],
            "status": "planned",
        }
        if x.get("depends_on"):
            ini["depends_on"] = x["depends_on"]
        if x.get("assumption"):
            ini["assumption"] = x["assumption"]
        made.append(ini)
    return sorted(fixed + made, key=lambda a: (a["quarter"], -a["benefit"]["p50"]))


def joint_outcome(company: dict, inis: list[dict], ev: dict) -> dict:
    """
    The plan as one portfolio, simulated jointly instead of adding standalone estimates:
     - every hire/spend initiative is run on the same 10,000 draws, so their uncertainties are
       correlated the way they really are (one bad response year hurts them all);
     - the interaction term (all moves together minus the sum of each alone) captures overlaps,
       e.g. new reps raising how much outbound budget the team can absorb;
     - soft initiatives and tests add their own independent spread.
    The P10 of the sum is reported, which is not the sum of P10s.
    """
    p = ev["p"]
    live = [i for i in inis if i["status"] not in ("dropped", "reversed")]
    g = rng_for(SEED + 1)
    draws = make_draws(p, DRAWS, set(), rng=g)
    base = simulate_plan(current_plan(p), p, draws).gp
    total = np.zeros(DRAWS)
    standalone_sum = np.zeros(DRAWS)
    combined = current_plan(p)
    scales = []
    hard = 0
    for i in live:
        e = ev["out"].get(i["key"])
        s = _scale(i["quarter"], i["lead_days"])
        # Approved initiatives keep the economics they were approved on (their stored benefit); only
        # still-planned ones are re-simulated from today's candidate with the same key.
        if i["status"] == "planned" and e and e.get("_plan") is not None and i["kind"] in ("hire", "spend"):
            alone = (simulate_plan(e["_plan"], p, draws).gp - base) * 1000
            standalone_sum += alone
            total += alone * s
            scales.append(s)
            hard += 1
            for c in p.channels:
                combined.spend[c.id] += e["_plan"].spend[c.id] - c.current
            combined.hires += e["_plan"].hires
        else:
            b = i["benefit"]
            sd = max(0.0, (b["p90"] - b["p10"]) / (2 * Z80))
            total += b["p50"] + sd * g.standard_normal(DRAWS)
    interaction = np.zeros(DRAWS)
    if hard > 1:
        for c in p.channels:
            combined.spend[c.id] = min(c.ub, max(c.lb, combined.spend[c.id]))
        combined.hires = min(p.rep.maxHires, combined.hires)
        interaction = (simulate_plan(combined, p, draws).gp - base) * 1000 - standalone_sum
        # Moves only interact while all of them are live: from the latest start, i.e. the smallest share of the year.
        total += interaction * min(scales)
    s_total = np.sort(total)
    return {
        "p10": quantile_sorted(s_total, 0.1),
        "p50": quantile_sorted(s_total, 0.5),
        "p90": quantile_sorted(s_total, 0.9),
        "p_positive": float(np.mean(total > 0)),
        "interaction_p50": float(np.median(interaction)),
        "naive_p10": sum(i["benefit"]["p10"] for i in live),
    }


def _goal_of(company: dict, all_inis: list[dict], ev: dict) -> dict:
    inis = [i for i in all_inis if i["status"] not in ("dropped", "reversed")]
    baseline = sum(x["revenue"] - x["direct_cost"] - x["opex"] for x in _trailing(company))
    weak = any(i["tier"] != "recommended" for i in inis)
    joint = joint_outcome(company, inis, ev) if inis else None
    return {
        "metric": "Operating profit, next 12 months",
        "baseline": baseline,
        "target": baseline + (joint["p50"] if joint else 0),
        "target_low": baseline + (joint["p10"] if joint else 0),
        "target_high": baseline + (joint["p90"] if joint else 0),
        "p_positive": joint["p_positive"] if joint else None,
        "interaction": joint["interaction_p50"] if joint else 0,
        "method": "Joint Monte Carlo of the whole plan on shared draws, including interactions between initiatives",
        "tier": "needs_input" if not inis else ("directional" if weak else "recommended"),
        "tier_reason": "No initiative cleared the bar, so there is nothing to commit to." if not inis else ("Some initiatives rest on assumptions you can edit or on a test, so the target is a range, not a promise." if weak else "Every initiative beat today's plan in at least 80% of simulations."),
        "owner": "Chair",
    }


def _parse_day(s: str) -> datetime:
    return datetime.strptime(s, "%Y-%m-%d").replace(tzinfo=timezone.utc)


def generate_plan(company: dict) -> dict:
    now = datetime.now(timezone.utc)
    y, m = add_months(now.year, now.month, 1)
    start = datetime(y, m, 1, tzinfo=timezone.utc)
    cands = candidates(company)
    ev = evaluate(company, cands)
    sel = _select(company, cands, ev, 1, [])
    inis = _build(company, cands, ev, sel["picked"], start, [])
    at = now_iso()
    return {
        "id": f"plan-{at[:10]}",
        "created_at": at,
        "updated_at": at,
        "goal": _goal_of(company, inis, ev),
        "quarters": [{"q": q, "label": f"Q{q}", "start": _iso(_quarter_start(start, q)), "status": "proposed", "spend_cap": jround(sel["cap_q"] * 1000), "initiative_ids": [i["id"] for i in inis if i["quarter"] == q]} for q in (1, 2, 3, 4)],
        "initiatives": inis,
        "considered": sel["considered"],
        "solver": {"name": SOLVER_NAME, "status": sel["status"], "gap_note": "binary selection solved to a 0.01% gap", "variables": sel["variables"], "constraints": sel["constraints"], "runtime_ms": sel["runtime"]},
        "changelog": [{"at": at, "kind": "created", "text": f"Plan created: {len(inis)} initiatives across {len({i['quarter'] for i in inis})} quarters, chosen under a spend cap, the cash floor, two starts a quarter, lead times and precedence."}],
    }


def reforecast(company: dict, plan: dict) -> dict:
    """Cadence trigger: re-forecast monthly without touching commitments."""
    keys = {i["key"] for i in plan["initiatives"]}
    cands = [x for x in candidates(company) if x["key"] in keys]
    with_edits = []
    for x in cands:
        edited = next((i.get("assumption") for i in plan["initiatives"] if i["key"] == x["key"]), None)
        with_edits.append({**x, "assumption": edited or x.get("assumption")})
    ev = evaluate(company, with_edits)
    before = sum(i["benefit"]["p50"] for i in plan["initiatives"])
    initiatives = []
    for i in plan["initiatives"]:
        e = ev["out"].get(i["key"])
        initiatives.append({**i, "latest_benefit_p50": e["benefit"]["p50"] * _scale(i["quarter"], i["lead_days"])} if e else i)
    after = sum(i.get("latest_benefit_p50", i["benefit"]["p50"]) for i in initiatives)
    pct = ((after - before) / abs(before)) * 100 if before else 0
    locked = ", ".join(q["label"] for q in plan["quarters"] if q["status"] == "locked")
    note = {"at": now_iso(), "kind": "cadence", "text": f"Monthly re-forecast on the latest numbers: expected gain moved {'+' if pct >= 0 else '−'}{abs(pct):.1f}% (EGP {jround(before):,} to EGP {jround(after):,}). No commitments changed{f'; {locked} stays locked' if locked else ''}."}
    return {**plan, "initiatives": initiatives, "changelog": [note] + plan["changelog"]}


def replan(company: dict, plan: dict) -> dict:
    """Quarter-boundary trigger: re-plan only the quarters that are not locked."""
    locked_q = [q["q"] for q in plan["quarters"] if q["status"] != "proposed"]
    first_open = max([0] + locked_q) + 1
    if first_open > 4:
        raise PlanError("all_locked")
    fixed = [i for i in plan["initiatives"] if i["quarter"] < first_open or i["status"] != "planned"]
    cands = candidates(company)
    ev = evaluate(company, cands)
    sel = _select(company, cands, ev, first_open, fixed)
    inis = _build(company, cands, ev, sel["picked"], _parse_day(plan["quarters"][0]["start"]), fixed)
    was = {i["key"] for i in plan["initiatives"] if i["quarter"] >= first_open and i["status"] == "planned"}
    now_keys = {i["key"] for i in inis if i["quarter"] >= first_open and i["status"] == "planned"}
    at = now_iso()
    log = []
    by_new = {i["key"]: i for i in inis}
    by_old = {i["key"]: i for i in plan["initiatives"]}
    for k in [i["key"] for i in inis if i["key"] in now_keys]:
        if k not in was:
            log.append({"at": at, "kind": "replan", "text": f'Added "{by_new[k]["title"]}" to Q{by_new[k]["quarter"]}: it now clears the bar on the latest numbers.'})
    for k in [i["key"] for i in plan["initiatives"] if i["key"] in was]:
        if k not in now_keys:
            log.append({"at": at, "kind": "replan", "text": f'Dropped "{by_old[k]["title"]}": the latest numbers no longer support it.'})
    for k in [i["key"] for i in inis if i["key"] in now_keys]:
        if k in was and by_old[k]["quarter"] != by_new[k]["quarter"]:
            log.append({"at": at, "kind": "replan", "text": f'Moved "{by_new[k]["title"]}" from Q{by_old[k]["quarter"]} to Q{by_new[k]["quarter"]}.'})
    if not log:
        log.append({"at": at, "kind": "replan", "text": f"Formal re-plan of Q{first_open} onward: no changes. The same initiatives still win on the latest numbers."})
    return {
        **plan,
        "goal": _goal_of(company, inis, ev),
        "initiatives": inis,
        "quarters": [{**q, "initiative_ids": [i["id"] for i in inis if i["quarter"] == q["q"]]} for q in plan["quarters"]],
        "considered": sel["considered"],
        "solver": {**plan["solver"], "status": sel["status"], "variables": sel["variables"], "constraints": sel["constraints"], "runtime_ms": sel["runtime"]},
        "changelog": log + plan["changelog"],
    }


TEMPLATES = {
    "hire": [("weekly", "Open the requisition and agree the salary band", 7), ("weekly", "Shortlist and interview candidates", 21), ("monthly", "Offer accepted and start date confirmed", 35), ("monthly", "Onboard and set ramp targets with the new hire", 60), ("monthly", "Review ramp against the plan", 85)],
    "spend": [("weekly", "Set the new budget in the ad or outreach account", 7), ("weekly", "Check leads and cost per lead against the prediction", 14), ("monthly", "Month-end review: result against the predicted range", 35), ("monthly", "Decide to hold, scale or revert", 85)],
    "test": [("weekly", "Choose the holdout regions and the success measure", 7), ("weekly", "Launch the test", 14), ("monthly", "Read the result and update the Meta assumption", 45)],
    "soft": [("weekly", "Agree a utilization target for each team", 7), ("weekly", "Review bench time and next-month staffing", 14), ("monthly", "Month-end utilization check against the assumption", 35), ("monthly", "Decide whether the assumption held", 85)],
}


def approve_quarter(plan: dict, q: int, approver: str = "Owner", calibration: dict | None = None) -> dict:
    """Approving a quarter locks it, and generates the ledger entries and the monthly and weekly actions."""
    quarter = next((x for x in plan["quarters"] if x["q"] == q), None)
    if not quarter:
        raise PlanError("not_found")
    at = now_iso()
    actions, ledger, initiatives = [], [], []
    for i in plan["initiatives"]:
        if i["quarter"] != q or i["status"] != "planned":
            initiatives.append(i)
            continue
        start = _parse_day(i["start_date"])
        for n, (level, text, day) in enumerate(TEMPLATES[i["kind"]]):
            actions.append({"id": f"act-{i['id']}-{n + 1}", "session_id": plan["id"], "decision_id": f"plan-{i['id']}", "initiative_id": i["id"], "level": level, "title": f"{quarter['label']} · {i['title']}", "text": text, "owner": i["owner_role"], "due": _iso(start + timedelta(days=day)), "status": "todo", "created_at": at, "updated_at": at})
        decision_class = "headcount" if i["kind"] == "hire" else ("capacity" if i["kind"] == "soft" else "budget_allocation")
        ledger.append({"id": f"plan-{i['id']}", "title": i["title"], "decision_class": decision_class, "committed_at": at, "approver": approver, "predicted": i["benefit"], **stamp(calibration, decision_class), "realized": None, "status": "tracking", "months_elapsed": 0, "source": "plan", "initiative_id": i["id"], "attribution": i["attribution"]["method"]})
        initiatives.append({**i, "status": "approved", "ledger_id": f"plan-{i['id']}"})
    change = {"at": at, "kind": "approved", "text": f"{quarter['label']} approved and locked: {sum(1 for i in initiatives if i['quarter'] == q)} initiatives, {len(actions)} monthly and weekly actions generated. It changes only by a recorded exception."}
    new_plan = {**plan, "initiatives": initiatives, "quarters": [{**x, "status": "locked"} if x["q"] == q else x for x in plan["quarters"]], "changelog": [change] + plan["changelog"]}
    return {"plan": new_plan, "actions": actions, "ledger": ledger}


def rank_candidates(company: dict) -> list[dict]:
    """Candidates ranked for the Recommendations tab, with the same numbers and eligibility rules the plan uses."""
    cands = candidates(company)
    ev = evaluate(company, cands)
    out = []
    for x in cands:
        e = ev["out"].get(x["key"])
        if not e:
            continue
        eligible = True if x["kind"] == "test" else (e["benefit"]["p50"] > 0 and e["p_pos"] >= 0.6 and e["feasible"])
        if x["kind"] != "test" and e["benefit"]["p50"] <= 0:
            reason = "Its expected gain is not positive after its own cost."
        elif x["kind"] != "test" and e["p_pos"] < 0.6:
            reason = f"Beats today's plan in only {jround(e['p_pos'] * 100)}% of simulations."
        elif not e["feasible"]:
            reason = "Would breach the cash floor or outbound capacity."
        else:
            reason = ""
        tier = "directional" if x["kind"] in ("soft", "test") or x.get("untested") else ("recommended" if e["p_pos"] >= 0.8 else "directional")
        out.append({"key": x["key"], "title": x["title"], "summary": x["summary"], "kind": x["kind"], "owner": x["owner"], "lead_days": x["lead_days"], "reversibility": x["reversibility"], "depends_on": x.get("depends_on"), "exclusive": x.get("exclusive"), "benefit": e["benefit"], "cost": e["cost"], "payback": e["payback"], "p_pos": e["p_pos"], "tier": tier, "eligible": eligible, "reason": reason})
    return out


def add_initiative(company: dict, plan: dict, key: str) -> dict:
    """Put one candidate into the earliest open quarter (from Recommendations). Its prerequisite goes in first if needed."""
    cands = candidates(company)
    x = next((c for c in cands if c["key"] == key), None)
    if not x:
        raise PlanError("unknown")
    active = [i for i in plan["initiatives"] if i["status"] not in ("dropped", "reversed")]
    if any(i["key"] == key for i in active):
        raise PlanError("already_in_plan")
    group_of = {c["key"]: c.get("exclusive") for c in cands}
    if x.get("exclusive") and any(group_of.get(i["key"]) == x["exclusive"] for i in active):
        raise PlanError("conflict")
    open_q = [q["q"] for q in plan["quarters"] if q["status"] == "proposed"]
    if not open_q:
        raise PlanError("all_locked")
    ev = evaluate(company, cands)
    picked: dict[str, int] = {}
    dep = x.get("depends_on") if x.get("depends_on") and not any(i["key"] == x["depends_on"] and i["status"] != "dropped" for i in plan["initiatives"]) else None
    if dep:
        if len(open_q) < 2:
            raise PlanError("no_room_for_prerequisite")
        picked[dep] = open_q[0]
        picked[key] = open_q[1]
    else:
        picked[key] = open_q[0]
    added = _build(company, cands, ev, picked, _parse_day(plan["quarters"][0]["start"]), [])
    kept = [i for i in plan["initiatives"] if i["key"] not in picked]
    inis = sorted(kept + added, key=lambda a: (a["quarter"], -a["benefit"]["p50"]))
    at = now_iso()
    return {
        **plan,
        "goal": _goal_of(company, inis, ev),
        "initiatives": inis,
        "quarters": [{**q, "initiative_ids": [i["id"] for i in inis if i["quarter"] == q["q"]]} for q in plan["quarters"]],
        "considered": [c for c in plan["considered"] if c["key"] not in picked],
        "changelog": [{"at": at, "kind": "edit", "text": f'Added "{x["title"]}" to Q{picked[key]} from Recommendations{f", after its prerequisite in Q{picked[dep]}" if dep else ""}.'}] + plan["changelog"],
    }


def drop_initiative(company: dict, plan: dict, ini_id: str, reason: str) -> dict:
    """The CEO drops an initiative from an open quarter; the open quarters are re-run without it."""
    ini = next((i for i in plan["initiatives"] if i["id"] == ini_id), None)
    if not ini:
        raise PlanError("not_found")
    quarter = next((q for q in plan["quarters"] if q["q"] == ini["quarter"]), None)
    if not quarter or quarter["status"] != "proposed":
        raise PlanError("locked")
    marked = {**plan, "initiatives": [{**i, "status": "dropped"} if i["id"] == ini_id else i for i in plan["initiatives"]]}
    try:
        rerun = replan(company, marked)
    except PlanError:
        rerun = marked
    at = now_iso()
    return {**rerun, "changelog": [{"at": at, "kind": "edit", "text": f'You dropped "{ini["title"]}"{f": {reason}" if reason else ""}. The open quarters were re-run without it.'}] + rerun["changelog"]}


def quick_wins(company: dict, months: int = 3) -> dict:
    """
    Which candidate moves raise gross profit within the next `months`, on the same response model and
    10,000 draws as the 12-month plan but over the short horizon. Ad changes act within weeks through
    adstock; a new hire costs money from month one and only pays once ramped, so short horizons
    naturally favour budget moves. Moves that push cash below the floor in more than 10% of draws
    (where the business alone stays above it) are reported but not counted as wins.
    """
    assumptions = resolve_assumptions(company)
    p = copy.deepcopy(build_params(assumptions, company))
    p.horizon = months
    draws = make_draws(p, DRAWS, set(), rng=rng_for(SEED + 3))
    base = simulate_plan(current_plan(p), p, draws)
    out = []
    for x in candidates(company):
        if x["kind"] not in ("hire", "spend"):
            continue
        plan = plan_from_levers(p, x["levers"])
        sim = simulate_plan(plan, p, draws)
        gain = (sim.gp - base.gp) * 1000
        s = np.sort(gain)
        breach = float(np.mean((sim.minCash < p.floor) & (base.minCash >= p.floor)))
        p_pos = float(np.mean(gain > 0))
        feasible = breach <= 0.10
        tier = "recommended" if feasible and p_pos >= 0.8 and not x.get("untested") else "directional" if feasible else "needs_input"
        out.append({"key": x["key"], "title": x["title"], "owner": x["owner"], "kind": x["kind"], "levers": x["levers"], "untested": bool(x.get("untested")),
                    "p10": quantile_sorted(s, 0.1), "p50": quantile_sorted(s, 0.5), "p90": quantile_sorted(s, 0.9), "p_positive": p_pos,
                    "feasible": feasible, "floor_breach_prob": breach, "tier": tier})
    out.sort(key=lambda o: (-int(o["feasible"]), -o["p50"]))
    wins = [o for o in out if o["feasible"] and o["p50"] > 0]
    return {"months": months, "wins": wins, "considered": out,
            "note": None if wins else f"No candidate move is expected to raise profit within {months} months; the board would rather not force one."}


def growth_target(company: dict, target: float = 0.20, max_breach: float = 0.10) -> dict:
    """
    "How do we grow sales by `target`?" A goal-seek over the levers the model has (ad channels and sales
    hires): repeatedly add the step with the most extra revenue per pound of cost. Two plans come out:

      to_target  the cheapest mix that reaches the target, whatever it does to profit;
      safe       the most growth reachable while each step still adds profit and cash stays above the
                 floor in at least 1 - max_breach of the draws.

    So the answer says both what +X% costs and how much growth the business can buy without losing
    profit or cash. Revenue is the extra gross profit before the plan's own cost, divided by gross margin.
    """
    from ..quant.model import incremental_cost

    assumptions = resolve_assumptions(company)
    p = build_params(assumptions, company)
    A = p.annualRevenue
    goal = target * A
    step = max(p.spendStep, round(A / 12 * 0.01 / p.spendStep) * p.spendStep)
    base_pt = simulate_point(current_plan(p), p)["gp"]

    def point(plan):
        gp = simulate_point(plan, p)["gp"] - base_pt
        return (gp + incremental_cost(plan, p)) / p.grossMargin, gp

    def seek(stop, keep_profit):
        plan, rev, gp, steps = current_plan(p), 0.0, 0.0, 0
        while not stop(rev) and steps < 400:
            best = None
            moves = [("spend", ch.id) for ch in p.channels if plan.spend[ch.id] + step <= ch.ub] + ([("hire", None)] if plan.hires < p.rep.maxHires else [])
            for kind, cid in moves:
                q = plan.copy()
                if kind == "spend":
                    q.spend[cid] += step
                else:
                    q.hires += 1
                r, g = point(q)
                dr, dc = r - rev, incremental_cost(q, p) - incremental_cost(plan, p)
                if dr <= 0 or dc <= 0 or (keep_profit and g < gp):
                    continue
                if best is None or dr / dc > best[0]:
                    best = (dr / dc, q, r, g)
            if best is None:
                break
            _, plan, rev, gp = best
            steps += 1
        return plan, rev

    draws = make_draws(p, 2000, set(), rng=rng_for(SEED + 5))
    base = simulate_plan(current_plan(p), p, draws)

    def evaluate(plan):
        sim = simulate_plan(plan, p, draws)
        gp = sim.gp - base.gp
        rev = np.sort((gp + incremental_cost(plan, p)) / p.grossMargin / A)
        prof = np.sort(gp * 1000)
        breach = float(np.mean((sim.minCash < p.floor) & (base.minCash >= p.floor)))
        mix = {**{ch.id: round((plan.spend[ch.id] - ch.current) * 1000) for ch in p.channels if plan.spend[ch.id] != ch.current}, "hires": plan.hires}
        return {"growth": {"p10": quantile_sorted(rev, 0.1), "p50": quantile_sorted(rev, 0.5), "p90": quantile_sorted(rev, 0.9)},
                "profit": {"p10": quantile_sorted(prof, 0.1), "p50": quantile_sorted(prof, 0.5), "p90": quantile_sorted(prof, 0.9)},
                "cost": incremental_cost(plan, p) * 1000, "floor_breach_prob": breach, "mix": mix}

    to_plan, to_rev = seek(lambda r: r >= goal, keep_profit=False)
    reached = to_rev >= goal - 1e-9
    to_target = {**evaluate(to_plan), "reached": reached}
    safe_plan, _ = seek(lambda r: r >= goal, keep_profit=True)
    safe = evaluate(safe_plan)
    while safe["floor_breach_prob"] > max_breach and (safe_plan.hires or any(safe_plan.spend[c.id] > c.current for c in p.channels)):
        # back off the last-added kind of step until cash holds
        ch = max(p.channels, key=lambda c: safe_plan.spend[c.id] - c.current)
        if safe_plan.spend[ch.id] - ch.current >= step:
            safe_plan.spend[ch.id] -= step
        else:
            safe_plan.hires = max(0, safe_plan.hires - 1)
        safe = evaluate(safe_plan)

    ok = reached and to_target["profit"]["p50"] >= 0 and to_target["floor_breach_prob"] <= max_breach
    pct = lambda v: f"{v * 100:.0f}%"  # noqa: E731
    if ok:
        verdict, text = "reachable", f"+{pct(target)} is reachable for about {jround(to_target['cost'])} EGP of extra cost a year, without lowering profit or breaking the cash floor."
    elif reached:
        why = []
        if to_target["profit"]["p50"] < 0:
            why.append(f"lowers profit by about {jround(-to_target['profit']['p50'])} EGP")
        if to_target["floor_breach_prob"] > max_breach:
            why.append(f"breaks the cash floor in {pct(to_target['floor_breach_prob'])} of scenarios")
        verdict, text = "at_a_cost", (f"+{pct(target)} is reachable with ads and hiring, but it {' and '.join(why)}. "
                                      f"The most growth you can buy while keeping profit and cash is about +{pct(safe['growth']['p50'])}.")
    else:
        verdict, text = "out_of_reach", f"Ads and hiring alone can't reach +{pct(target)}; the most they add is about +{pct(to_target['growth']['p50'])}. Price, retention or new distribution would be needed."
    return {"target": target, "verdict": verdict, "text": text, "to_target": to_target, "safe": safe,
            "levers_considered": ["ad channels", "sales hires"], "not_modelled": ["price", "retention", "distribution"]}
