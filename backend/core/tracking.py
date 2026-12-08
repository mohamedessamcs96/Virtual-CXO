"""
Decision tracking: lifecycle state, step progress, watch metrics against their triggers, and the
monthly close that feeds them. Everything is derived from stored facts (ledger entries, actions,
closes, the company's months). Nothing is asked of the CEO that can be computed.
"""

from __future__ import annotations

import math

from .lib.fmt import add_months, jround, now_ms, parse_ms, period_label, period_of, today, utc_now

MEASURABLE_DAYS = 60  # days after go-live before a decision is judged: two monthly closes minimum
DAY = 86_400_000


def _op(m: dict) -> float:
    return (m.get("revenue") or 0) - (m.get("direct_cost") or 0) - (m.get("opex") or 0)


def latest_watch_value(metric_id: str, all_closes: list[dict], company: dict, since: str | None = None) -> dict:
    """Latest value for a metric: from a confirmed close when there is one, otherwise the value at commit."""
    # A trigger is judged only on results that arrived after the decision was approved.
    closes = [c for c in all_closes if c["saved_at"] >= since] if since else all_closes
    months = [m for m in company["months"] if m.get("revenue") is not None and m.get("cash") is not None]
    last = months[-1] if months else None
    com = company["commercial"]

    def cost_per_lead():
        leads = next((c["watch"]["leads.month"] for c in closes if c["watch"].get("leads.month") is not None), None)
        spend = (com.get("spend_meta") or 0) + (com.get("spend_google") or 0) + (com.get("spend_outbound") or 0)
        return spend / leads if leads else None

    derived = {
        "cash_balance.latest": lambda: last.get("cash") if last else None,
        "revenue.month.latest": lambda: last.get("revenue") if last else None,
        "gross_margin_pct.latest": lambda: ((last["revenue"] - (last.get("direct_cost") or 0)) / last["revenue"]) * 100 if last and last.get("revenue") else None,
        "cost_per_lead": cost_per_lead,
    }
    from_close = next((c["watch"][metric_id] for c in closes if c["watch"].get(metric_id) is not None), None)
    if from_close is not None:
        return {"value": from_close, "source": "close"}
    d = derived[metric_id]() if metric_id in derived else None
    if d is not None and any(c.get("complete") for c in closes):
        return {"value": d, "source": "close"}
    return {"value": None, "source": "commit"}


def derive_entry(e: dict, all_actions: list[dict], closes: list[dict], company: dict, overlapping: int) -> dict:
    mine = [a for a in all_actions if a.get("decision_id") == e["id"] and a["status"] != "cancelled"]
    done = [a for a in mine if a["status"] == "done"]
    open_ = [a for a in mine if a["status"] != "done"]
    t = today()
    next_due = sorted(a["due"] for a in open_)[0] if open_ else None
    go_live = sorted(a["updated_at"] for a in done)[-1] if done and len(done) == len(mine) else None
    if go_live:
        days_live = math.floor((now_ms() - parse_ms(go_live)) / DAY)
    elif e.get("months_elapsed"):
        days_live = e["months_elapsed"] * 30
    else:
        days_live = None
    post_closes = [c for c in closes if c.get("complete") and c["saved_at"] >= go_live] if go_live else []

    if e.get("reversed"):
        lifecycle = "reversed"
    elif e.get("realized") is not None:
        lifecycle = "scored"
    elif not mine:
        lifecycle = "measurable" if (e.get("months_elapsed") or 0) * 30 >= MEASURABLE_DAYS else "live"
    elif not done:
        lifecycle = "approved"
    elif open_:
        lifecycle = "in_progress"
    else:
        lifecycle = "measurable" if (days_live or 0) >= MEASURABLE_DAYS or len(post_closes) >= 2 else "live"

    watch_now = []
    for w in e.get("watch") or []:
        if not w.get("metric_id") or w.get("threshold") is None:
            continue
        latest = latest_watch_value(w["metric_id"], closes, company, e["committed_at"])
        v = latest["value"] if latest["value"] is not None else w.get("value")
        # Only a value from a close after approval can fire the trigger; the value at approval is the baseline.
        fired = latest["value"] is not None and (latest["value"] < w["threshold"] if w.get("direction") == "below" else latest["value"] > w["threshold"])
        distance = ((v - w["threshold"] if w.get("direction") == "below" else w["threshold"] - v) / abs(w["threshold"])) * 100 if v is not None and w["threshold"] else None
        watch_now.append({"metric_id": w["metric_id"], "value": v, "source": latest["source"] if latest["value"] is not None else "commit", "fired": fired, "distance_pct": distance})

    # A suggested score from the books: operating profit since go-live versus the three months before the decision.
    score_suggestion = None
    if lifecycle == "measurable" and post_closes:
        commit_period = e["committed_at"][:7]
        before = [m for m in company["months"] if m["period"] < commit_period and m.get("revenue") is not None][-3:]
        after = [m for m in company["months"] if any(c["period"] == m["period"] for c in post_closes)]
        if before and after:
            pre = sum(_op(m) for m in before) / len(before)
            post = sum(_op(m) for m in after) / len(after)
            share = max(1, overlapping)
            realized = ((post - pre) * 12) / share
            score_suggestion = {
                "realized": realized,
                "basis": f"Operating profit averaged {jround(post - pre):,} a month {'above' if post >= pre else 'below'} the three months before the decision over {len(after)} closed month{'s' if len(after) > 1 else ''} ({', '.join(period_label(m['period']) for m in after)}), annualised{f' and split across {share} decisions live at the same time' if share > 1 else ''}. Method: before and after.",
            }

    progress = {"done": len(done), "total": len(mine), "overdue": sum(1 for a in open_ if a["due"] < t and a["status"] != "blocked"), "blocked": sum(1 for a in open_ if a["status"] == "blocked")}
    if next_due:
        progress["next_due"] = next_due
    if lifecycle in ("live", "measurable") and days_live is not None:
        progress["days_live"] = days_live
    return {**e, "lifecycle": lifecycle, "progress": progress, "watch_now": watch_now, "score_suggestion": score_suggestion}


def derive_ledger(entries: list[dict], all_actions: list[dict], closes: list[dict], company: dict) -> list[dict]:
    first = [derive_entry(e, all_actions, closes, company, 1) for e in entries]
    live = sum(1 for e in first if e["lifecycle"] in ("live", "measurable"))
    return [derive_entry(entries[i], all_actions, closes, company, live) if e["lifecycle"] == "measurable" else e for i, e in enumerate(first)]


# ---- value created vs subscription paid -----------------------------------------------------

# Monthly price by the company's annual revenue band (same tiers as the pricing page).
PRICE_BY_BAND = {"Under 3M": 2_900, "3–10M": 2_900, "Under 10M": 2_900, "10–50M": 7_500, "50–150M": 14_500, "150–500M": 24_500, "Over 500M": 24_500}


def value_vs_cost(entries: list[dict], company: dict) -> dict:
    """
    Cumulative realised value of approved decisions against what the subscription has cost, month
    by month, from the month the company started (confirmation or its first decision, whichever is
    earlier) to now. Each decision's 12-month value accrues a twelfth per month since it was approved.
    """
    price = PRICE_BY_BAND.get((company.get("profile") or {}).get("revenue_band") or "", 14_500)
    starts = [e["committed_at"][:7] for e in entries if e.get("committed_at")]
    if company.get("confirmed_at"):
        starts.append(company["confirmed_at"][:7])
    now = utc_now()
    current = period_of(now.year, now.month)
    first = min(starts) if starts else current
    periods = [first]
    while periods[-1] < current and len(periods) < 60:
        periods.append(_next_period(periods[-1]))
    series = []
    for i, per in enumerate(periods):
        value = predicted = 0.0
        for e in entries:
            start = e["committed_at"][:7]
            if per < start:
                continue
            k = periods.index(start) if start in periods else 0
            # predicted and realized are 12-month (annualised) values: accrue a twelfth per live month
            frac = min(12, i - k + 1) / 12
            predicted += e["predicted"]["p50"] * frac
            if e.get("realized") is not None:
                value += e["realized"] * frac
        series.append({"period": period_label(per), "value": value, "predicted": predicted, "cost": price * (i + 1)})
    return {"subscription_monthly": price, "subscription_months": len(periods), "subscription_paid": price * len(periods), "value_series": series}


# ---- monthly close ------------------------------------------------------------------------


def _next_period(p: str) -> str:
    y, m = (int(x) for x in p.split("-"))
    return period_of(*add_months(y, m, 1))


def due_close(company: dict, closes: list[dict]) -> str | None:
    """The month waiting to be closed: the one after the latest month on file, once that month has ended."""
    months = [m for m in company["months"] if m.get("revenue") is not None]
    if not months:
        return None
    period = _next_period(months[-1]["period"])
    now = utc_now()
    current = period_of(now.year, now.month)
    # "Nothing changed" now files the month with last month's figures, so every month after the latest on file is due.
    if period >= current:
        return None
    return period


NAMES = {"leads.month": "Qualified leads this month", "location.customers": "Customers at the new location this month", "pricing.units": "Units sold this month"}
DERIVABLE = {"cash_balance.latest", "revenue.month.latest", "gross_margin_pct.latest", "cost_per_lead"}


def close_questions(company: dict, entries: list[dict], all_actions: list[dict], closes: list[dict]) -> dict:
    """What the close asks: four figures, only the watch metrics the system can't derive, and at most one judgement question."""
    active = sorted([e for e in entries if not e.get("reversed") and e.get("realized") is None], key=lambda e: (e["committed_at"], e["id"]), reverse=True)  # id breaks ties so the close cites the same decision on every load
    ids: list[str] = []
    for e in active:
        for w in e.get("watch") or []:
            mid = w.get("metric_id")
            if mid and mid not in DERIVABLE and mid not in ids and len(ids) < 3:
                ids.append(mid)
    watch = []
    for mid in ids:
        latest = latest_watch_value(mid, closes, company)
        fallback = company["commercial"].get("leads_per_month") if mid == "leads.month" else None
        watch.append({"metric_id": mid, "label": NAMES.get(mid, mid), "last": latest["value"] if latest["value"] is not None else fallback})
    derived: list[str] = []
    for e in active:
        for w in e.get("watch") or []:
            if w.get("metric_id") in DERIVABLE and w["metric"] not in derived:
                derived.append(w["metric"])
    import re

    hires_pending = any(a["status"] not in ("done", "cancelled") and re.search(r"offer accepted|start date|requisition", a["text"], re.I) for a in all_actions)
    judgement = (
        {"id": "reps_started", "question": "Did the new hires start on time?", "options": ["Yes", "Late", "Didn't happen"]}
        if hires_pending
        else {"id": "unusual", "question": "Did anything unusual hit this month?", "options": ["No", "A big client won or lost", "A one-off cost", "Something else"]}
    )
    scoring = active[0]["title"] if active else None
    return {
        "watch": watch,
        "derived": derived,
        "judgement": judgement,
        "buys": f'This scores "{scoring}" against its prediction and tightens next quarter\'s forecast.' if scoring else "This keeps the Dashboard current and tightens next quarter's forecast.",
    }
