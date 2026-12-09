"""
The Recommendations tab: what the board would do now, without being asked. Three sources, one ranking:
 - decisions the board's model quantifies from the company's own numbers (plan candidates)
 - monitoring rules that fired (the Dashboard's system-raised items)
 - abstentions: decision classes the board refuses to answer yet, with what would fix it
Ranked by value at stake inside three horizons. Dismissed items stay hidden for 90 days.
"""

from __future__ import annotations

from .analytics import derive_snapshot
from .lib.company import is_consumer
from .lib.fmt import fmt_date_short, fmt_money, now_iso, now_ms, parse_ms
from .plan.engine import rank_candidates

TIER = {"recommended": "Recommended", "directional": "Best estimate", "needs_input": "Needs input", "abstain": "Abstain"}
DISMISS_DAYS = 90

RULE_WHY = {
    "q-budget": "Revenue came in below plan last month. The growth budget is the fastest lever you control, so the board would start there: where to move spend, and whether to hire.",
    "q-margin": "Gross margin has slid for three months. The board would check pricing and delivery cost before it eats into cash.",
    "q-util": "Billable utilization is below 65%, so you are paying for capacity you don't bill. The board would look at staffing, bench time and pricing.",
    "q-concentration": "One client is close to 30% of revenue. Losing them would hit both profit and cash, so the board would look at how to spread the risk.",
    "q-interval": "Last month's revenue fell outside the range its own trend predicted. Something changed, and the board would find out what before the forecast is trusted again.",
}


def _lower_first(s: str) -> str:
    return s[:1].lower() + s[1:]


def build_recommendations(company: dict, dismissed: list[dict], in_plan: set[str]) -> dict:
    snap = derive_snapshot(company)
    now = now_iso()
    hidden = {d["key"] for d in dismissed if now_ms() - parse_ms(d["at"]) < DISMISS_DAYS * 86_400_000}
    out = []

    ranked = rank_candidates(company)
    groups_in_plan = {c["exclusive"] for c in ranked if c["key"] in in_plan and c.get("exclusive")}
    for c in ranked:
        if c["kind"] == "test":
            continue  # a test is a means, it appears with the move it unlocks
        key = f"cand:{c['key']}"
        if key in hidden:
            continue
        effort = f"{c['lead_days']}-day lead · {'reversible' if c['reversibility'] == 'free' else 'costly to reverse'}"
        horizon = "watch" if not c["eligible"] else ("now" if c["tier"] == "recommended" and c["lead_days"] <= 30 else "quarter")
        item = {
            "key": key,
            "kind": "decision",
            "title": c["title"],
            "why": c["summary"] if c["eligible"] else f"{c['summary']} Not yet: {_lower_first(c['reason'])}",
            "horizon": horizon,
            "value_at_stake": c["benefit"],
            "tier": c["tier"] if c["eligible"] else "directional",
            "effort": effort,
            "rank_reason": f"{fmt_money(c['benefit']['p50'], sign=True)} expected · {TIER[c['tier']]} · {effort}",
            "source": f"Quantified {fmt_date_short(now)} by the board's model from your numbers",
            "raised_at": now,
            "stake_meaning": "Extra operating profit over the next 12 months compared with doing nothing, after the move's own cost. Middle estimate of the simulation.",
            "outcome": {"net_gain": c["benefit"], "cost": c["cost"], "payback_months": c["payback"] if c["cost"] > 0 else None, "objective": "Operating profit, next 12 months"},
            "question": f"Should we {_lower_first(c['title'])}?",
            "can_add_to_plan": c["eligible"] and c["key"] not in in_plan and not (c.get("exclusive") and c["exclusive"] in groups_in_plan),
        }
        if c["eligible"] and c["benefit"]["p50"] > 0:
            item["if_ignored"] = f"Doing nothing leaves about {fmt_money(c['benefit']['p50'])} of operating profit on the table over 12 months."
        out.append(item)

    for a in snap["alerts"]:
        key = f"rule:{a['id']}"
        if key in hidden:
            continue
        horizon = "now" if a["tier"] == "recommended" else ("quarter" if a["tier"] == "directional" else "watch")
        stake = a["value_at_stake"]
        trigger = a.get("trigger")
        out.append(
            {
                "key": key,
                "kind": "rule",
                "title": a["title"],
                "why": RULE_WHY.get(a["id"]) or ("A monitoring rule fired on your latest numbers. The board can quantify the response." if a["source"] == "system" else "A standing question for this quarter."),
                "horizon": horizon,
                "value_at_stake": stake,
                "stake_meaning": stake.get("meaning"),
                "tier": a["tier"],
                "effort": "a board session",
                "rank_reason": f"{fmt_money(stake['p50'])} at stake · {TIER[a['tier']]}",
                "source": f"Raised {fmt_date_short(a['opened_at'])} by the rule: {trigger.removeprefix('Rule: ').lower()}" if trigger else f"Opened {fmt_date_short(a['opened_at'])}",
                "raised_at": a["opened_at"],
                "question": a["title"],
                "if_ignored": f"If nothing changes, about {fmt_money(stake['p50'])} is at stake over the next 12 months ({fmt_money(stake['p10'])} to {fmt_money(stake['p90'])}).",
            }
        )

    # Consumer businesses have no billable utilization or key-client concentration to ask about.
    na = {"capacity", "portfolio"} if is_consumer(company) else set()
    for cls in [c for c in snap["data_health"]["classes"] if c["tier"] == "needs_input" and c["decision_class"] not in na]:
        key = f"abstain:{cls['decision_class']}"
        if key in hidden:
            continue
        fix = snap["data_health"]["remediation"][0] if snap["data_health"]["remediation"] else None
        out.append(
            {
                "key": key,
                "kind": "abstention",
                "title": f"The board won't answer {cls['label'].lower()} questions yet",
                "why": "It would have to guess, so it abstains. One missing input stands between this and a quantified answer.",
                "horizon": "watch",
                "value_at_stake": None,
                "tier": "needs_input",
                "effort": fix["effort"] if fix else "a few minutes",
                "rank_reason": "Insufficient evidence",
                "source": "The Quant Analyst's abstention rule (insufficient evidence)",
                "raised_at": now,
                "fix": {"title": fix["title"] if fix else "Add the missing data", "href": "/app/data-health"},
            }
        )

    order = {"now": 0, "quarter": 1, "watch": 2}
    out.sort(key=lambda x: (order[x["horizon"]], 1 if x["kind"] == "abstention" else 0, -(x["value_at_stake"]["p50"] if x["value_at_stake"] else float("-inf"))))
    return {"items": out, "dismissed": dismissed[:20]}
