"""
Metric layer and monitoring rules, computed from the company's own state.
Forecasts come from a model ladder (linear trend, damped Holt, seasonal Holt-Winters) chosen by
rolling-origin backtest, with residual-based intervals (lib/forecast.py). Every value carries provenance back to the entered data.
"""

from __future__ import annotations

import math

from .lib.company import complete, is_consumer, money_step
from .lib.fmt import add_months, fixed, fmt_money, long_label, now_iso, period_label, period_of, utc_now
from .lib.forecast import forecast
from .lib.metrics import cash_cover_months, cover_target as cover_target_for, runway_months

COLLECTION_DAYS = {"Paid on the spot": 0, "30 days": 30, "60 days": 60, "90 days": 90, "Over 90 days": 120}


def snapshot_version(c: dict) -> str:
    months = [m for m in c["months"] if complete(m)]
    last = months[-1]["period"].replace("-", ".", 1) if months else "none"
    h = 0
    for ch in c.get("updated_at", ""):
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return f"kpi-{last}-{(h % 9000) + 1000}"


def trend(values: list[float], h: int = 3) -> dict:
    """Forecast from the model ladder (linear, damped Holt, Holt-Winters), chosen by backtest."""
    return forecast(values, h)


def _next_periods(last: str, h: int) -> list[str]:
    y, m = (int(x) for x in last.split("-"))
    return [period_of(*add_months(y, m, k + 1)) for k in range(h)]


def _series(months: list[dict], values: list[float], h: int = 3) -> list[dict]:
    t = trend(values, h)
    rows = [{"period": period_label(m["period"]), "actual": values[i]} for i, m in enumerate(months)]
    last = values[-1]
    rows[-1] = {**rows[-1], "forecast": last, "p10": last, "p90": last}
    for k, per in enumerate(_next_periods(months[-1]["period"], h)):
        a = t["ahead"][k]
        rows.append({"period": period_label(per), "actual": None, "forecast": a["p50"], "p10": a["p10"], "p90": a["p90"]})
    return rows


def _num(v) -> str:
    """String(number) as the frontend shows entered values (e.g. 21.5, 4)."""
    return str(int(v)) if float(v).is_integer() else str(v)


def _next(p: str) -> str:
    y, m = (int(x) for x in p.split("-"))
    return period_of(*add_months(y, m, 1))


def derive_snapshot(c: dict) -> dict:
    snap = snapshot_version(c)
    months = [m for m in c["months"] if complete(m)]
    rev = [m["revenue"] for m in months]
    dc = [m["direct_cost"] for m in months]
    opex = [m["opex"] for m in months]
    cash = [m["cash"] for m in months]
    gp = [r - dc[i] for i, r in enumerate(rev)]
    margin = [((r - dc[i]) / r) * 100 if r else 0 for i, r in enumerate(rev)]
    op = [g - opex[i] for i, g in enumerate(gp)]
    n = len(months)
    last = n - 1
    last_label = period_label(months[last]["period"])

    def avg3(arr):
        return sum(arr[-3:]) / min(3, len(arr))

    costs3 = avg3([dc[i] + opex[i] for i in range(n)])
    cover = cash_cover_months(cash[last], costs3)
    cover_series = [cash_cover_months(cv, max(1, dc[i] + opex[i])) for i, cv in enumerate(cash)]

    def prov(ref, label, detail=None, kind="metric"):
        p = {"kind": kind, "ref": ref, "label": label, "snapshot": snap}
        if detail is not None:
            p["detail"] = detail
        return p

    com = c["commercial"]
    cur = c["profile"].get("currency") or "EGP"
    money = lambda v: fmt_money(v, currency=cur)  # noqa: E731

    # ---- KPIs ------------------------------------------------------------------
    rev_trend = trend(rev)
    plan = c["objective"].get("revenue_plan_monthly")
    rev_ref = plan if plan is not None else rev_trend["fitted"][last]
    margin_trend = trend(margin)
    cover_trend = trend(cover_series)
    burn3 = -avg3([rev[i] - dc[i] - opex[i] for i in range(n)])
    runway = runway_months(cash[last], burn3)
    cover_target = cover_target_for(c["objective"].get("cash_floor"), costs3)

    def est(p50, unit, p, w=0.0):
        return {"p50": p50, "p10": p50 - w, "p90": p50 + w, "unit": unit, "prov": p}

    kpis = [
        {
            "id": "cash_runway_months",
            "label": "Cash cover (months of cost)",
            "value": est(cover, "months", prov("cash_cover_months", "Months of total cost your cash covers", f"Cash at {last_label} ÷ average monthly direct cost + opex (last 3 months)", "derived"), max(0.1, cover_trend["sd"] * 1.28)),
            "target": cover_target,
            "delta_pct": ((cover_series[last] - cover_series[last - 1]) / max(0.01, cover_series[last - 1])) * 100 if n > 1 else 0,
            "direction": "higher_is_better",
            "series": _series(months, cover_series),
            "owner_agent": "cfo",
        },
        {
            "id": "revenue_vs_plan",
            "label": f"Revenue · {last_label}",
            "value": est(rev[last], "EGP", prov("revenue.month.latest", f"Revenue, {last_label}", "As entered at onboarding")),
            "target": rev_ref,
            "target_label": "Plan" if plan else "Trend",
            "delta_pct": ((rev[last] - rev_ref) / max(1, rev_ref)) * 100,
            "direction": "higher_is_better",
            "series": _series(months, rev),
            "owner_agent": "cso",
        },
        {
            "id": "gross_margin_pct",
            "label": "Gross margin",
            "value": est(margin[last], "%", prov("gross_margin_pct.latest", f"Gross margin, {last_label}", "(revenue − direct cost) ÷ revenue"), max(0.2, margin_trend["sd"] * 1.28)),
            "delta_pct": margin[last] - margin[last - 1] if n > 1 else 0,
            "direction": "higher_is_better",
            "series": _series(months, margin),
            "owner_agent": "cfo",
        },
    ]
    # Fourth tile: true runway when burning cash, otherwise monthly operating profit.
    if runway:
        prev_rw = cash[last - 1] / -op[last - 1] if n > 1 and op[last - 1] < 0 else None
        kpis.append(
            {
                "id": "runway_months",
                "label": "Cash runway at current burn",
                "value": est(runway, "months", prov("runway_months", "Months until cash runs out at the current burn", f"Cash at {last_label} ÷ average monthly operating loss (last 3 months)", "derived")),
                "delta_pct": ((runway - prev_rw) / max(0.1, prev_rw)) * 100 if prev_rw is not None else 0,
                "direction": "higher_is_better",
                "series": _series(months, [cash[i] / -o if o < 0 else 0 for i, o in enumerate(op)]),
                "owner_agent": "cfo",
            }
        )
    else:
        kpis.append(
            {
                "id": "op_profit_month",
                "label": f"Operating profit · {last_label}",
                "value": est(op[last], "EGP", prov("op_profit.month.latest", f"Operating profit, {last_label}", "Revenue − direct cost − operating expense")),
                "delta_pct": ((op[last] - op[last - 1]) / max(1, abs(op[last - 1]))) * 100 if n > 1 else 0,
                "direction": "higher_is_better",
                "series": _series(months, op),
                "owner_agent": "cfo",
            }
        )

    # ---- monitoring rules → risk flags + system-raised decisions --------------------
    flags = []
    alerts = []
    at = now_iso()
    margin_drop = margin[last - 3] - margin[last] if n >= 4 else 0
    rev_gap = (rev[last] - rev_ref) / max(1, rev_ref)
    floor = c["objective"].get("cash_floor")
    floor_months = (cash[last] - floor) / max(1, -avg3(op)) if floor is not None else math.inf
    total_spend = (com.get("spend_meta") or 0) + (com.get("spend_google") or 0) + (com.get("spend_outbound") or 0)
    top = com.get("top_client_share_pct")
    util = com.get("utilization_pct")

    def stake(p50, ref, label, meaning):
        # meaning: one plain sentence saying what the figure is, so an executive can read it without the model.
        return {"p50": p50, "p10": p50 * 0.5, "p90": p50 * 1.6, "unit": "EGP", "meaning": meaning, "prov": prov(ref, label, f"{meaning} A rough first figure from the monitoring rule; the board works out the real one.", "derived")}

    if cover < cover_target:
        flags.append({"id": "cover", "title": f"Cash cover under {fixed(cover_target, 1)} months", "detail": f"If no money came in, today's cash would pay all your costs for {fixed(cover, 1)} months; your safety target is {fixed(cover_target, 1)}. "
                      + (f"Revenue still pays most costs, so at the recent loss rate cash would actually last about {fixed(runway, 0)} months: this is a thin safety buffer, not a cash-out warning." if runway else "The business is not losing money, so cash is not running down: this is a thin safety buffer, not a cash-out warning."), "severity": "high" if cover < cover_target * 0.6 else "medium", "prov": prov("cash_cover_months", "Cash cover"), "gap": {"now": f"{fixed(cover, 1)} months", "target": f"{fixed(cover_target, 1)} months", "difference": f"{fixed(cover_target - cover, 1)} months short"}, "action": {"label": "Ask the board how to protect cash", "question": "How do we get cash cover back above target without stalling growth?"}})
    if avg3(op) < 0 and floor_months < 9:
        flags.append({"id": "floor", "title": "Cash floor within reach", "detail": f"At the recent burn, cash reaches your floor in about {fixed(max(0, floor_months), 1)} months.", "severity": "high" if floor_months < 4 else "medium", "prov": prov("cash_balance.latest", "Cash balance"), "gap": {"now": money(cash[last]), "target": f"above {money(floor or 0)}", "difference": f"{fixed(max(0, floor_months), 1)} months of headroom"}, "action": {"label": "Test a cash plan in the Scenario Lab", "href": "/app/scenario-lab"}})
    if margin_drop > 1.5:
        flags.append({"id": "margin", "title": "Gross margin slipping", "detail": f"Down {fixed(margin_drop, 1)} points over 3 months.", "severity": "high" if margin_drop > 3 else "medium", "prov": prov("gross_margin_change_3m", "Gross margin change, 3 months"), "gap": {"now": f"{fixed(margin[last], 1)}%", "target": f"{fixed(margin[last - 3], 1)}% three months ago", "difference": f"{fixed(margin_drop, 1)} points down"}, "action": {"label": "Ask the board why margin is falling", "question": "Gross margin fell over the last three months. What is driving it and what should we change?"}})
    if top is not None and top >= 25:
        flags.append({"id": "concentration", "title": "Client concentration nearing limit", "detail": f"Largest client is {_num(top)}% of revenue. The rule fires at 30%.", "severity": "high" if top >= 30 else "medium", "prov": prov("concentration.top1", "Top client share"), "gap": {"now": f"{_num(top)}% of revenue", "target": "under 30%", "difference": f"{fixed(top - 30, 1)} points over" if top >= 30 else f"{fixed(30 - top, 1)} points of room"}, "action": {"label": "See what losing them would cost", "href": "/app/scenario-lab"}})

    if total_spend > 0:
        below = rev_gap < -0.03
        q = {
            "id": "q-budget",
            "title": f"Revenue {fixed(abs(rev_gap * 100), 1)}% below {'plan' if plan else 'trend'}. Where should growth budget go?" if below else "Where should next quarter's growth budget go?",
            "source": "system" if below else "ceo",
            "decision_class": "budget_allocation",
            "tier": "recommended" if com.get("leads_per_month") is not None else "directional",
            "value_at_stake": stake(total_spend * 12 * 0.35, "alert.budget", "Growth budget at stake", "About a third of your yearly growth budget (monthly ad and sales spend × 12): the part a better or worse split between channels and hires usually wins or wastes."),
            "opened_at": at,
        }
        if below:
            q["trigger"] = f"Rule: revenue more than 3% below {'plan' if plan else 'trend'}"
        alerts.append(q)
    if margin_drop > 1.5:
        alerts.append({"id": "q-margin", "title": f"Gross margin down {fixed(margin_drop, 1)} pts in 3 months", "source": "system", "trigger": "Rule: margin down more than 1.5 points over 3 months", "decision_class": "pricing", "tier": "directional", "value_at_stake": stake((margin_drop / 100) * sum(rev[-12:]), "alert.margin", "Gross profit lost if the slide continues", f"Gross profit lost over a year if margin stays {fixed(margin_drop, 1)} points lower on last year's revenue."), "opened_at": at})
    # Rule: the latest actual falls outside the 90% interval forecast from the months before it
    # (out of sample: the month being judged is not used to draw its own expected range).
    if n >= 6:
        prior = trend(rev[:-1], 1)["ahead"][0]
        half90 = (prior["p90"] - prior["p50"]) * (1.645 / 1.2816)
        lo, hi = prior["p50"] - half90, prior["p50"] + half90
        if rev[last] < lo or rev[last] > hi:
            alerts.append({"id": "q-interval", "title": f"{last_label} revenue landed outside its expected range", "source": "system", "trigger": "Last month landed outside the range its own trend predicted", "decision_class": "budget_allocation", "tier": "directional", "value_at_stake": stake(abs(rev[last] - prior["p50"]) * 12, "alert.interval", "Revenue deviation annualised", f"Last month's revenue came in {'below' if rev[last] < prior['p50'] else 'above'} what its own trend predicted; this is that gap repeated for 12 months."), "opened_at": at})
    if util is not None and util < 65:
        alerts.append({"id": "q-util", "title": f"Billable utilization at {_num(util)}%", "source": "system", "trigger": "Rule: utilization under 65%", "decision_class": "capacity", "tier": "directional", "value_at_stake": stake(costs3 * 0.04 * 12, "alert.utilization", "Idle delivery capacity", "Cost of idle delivery time over a year: about 4% of monthly cost, the share paid for hours nobody bills."), "opened_at": at})
    if top is not None and top >= 25:
        alerts.append({"id": "q-concentration", "title": "Largest client approaching 30% of revenue", "source": "system", "trigger": f"Rule: single customer above 30% (now {_num(top)}%)", "decision_class": "portfolio", "tier": "needs_input", "value_at_stake": stake((top / 100) * rev[last] * 6, "alert.concentration", "Revenue at risk in a stress case", "Six months of your largest client's revenue: what you would lose while replacing them if they left."), "opened_at": at})

    # ---- driver tree ---------------------------------------------------------------
    def hist(vals):
        tt = trend(vals)
        return [{"period": period_label(m["period"]), "actual": vals[i], "forecast": tt["fitted"][i], "p10": tt["fitted"][i] - 1.28 * tt["sd"], "p90": tt["fitted"][i] + 1.28 * tt["sd"]} for i, m in enumerate(months)]

    def node(nid, label, owner, unit, vals, levers=None, children=None):
        tt = trend(vals)
        f = tt["fitted"][len(vals) - 1]
        d = {"id": nid, "label": label, "owner_agent": owner, "unit": unit, "value": vals[-1], "forecast": f, "p10": f - 1.28 * tt["sd"], "p90": f + 1.28 * tt["sd"], "variance": (vals[-1] - f) / abs(f) if f else 0, "levers": levers or [], "history": hist(vals)}
        if children is not None:
            d["children"] = children
        return d

    def flat(nid, label, owner, unit, v, levers=None):
        return node(nid, label, owner, unit, [v for _ in months], levers)

    marketing = []
    if com.get("spend_meta") is not None:
        marketing.append(flat("spend_meta", "Meta ads spend / month", "cmo", "EGP", com["spend_meta"], ["spend.channel.meta"]))
    if com.get("spend_google") is not None:
        marketing.append(flat("spend_google", "Google ads spend / month", "cmo", "EGP", com["spend_google"], ["spend.channel.google"]))
    if com.get("spend_outbound") is not None:
        marketing.append(flat("spend_outbound", "Outbound programme / month", "cmo", "EGP", com["spend_outbound"], ["spend.channel.outbound"]))
    sales = []
    if com.get("sales_reps") is not None:
        sales.append(flat("reps", "Sales reps", "cso", "count", com["sales_reps"], ["headcount.sales"]))
    if com.get("win_rate_pct") is not None:
        sales.append(flat("win_rate", "Win rate", "cso", "%", com["win_rate_pct"]))
    if com.get("leads_per_month") is not None:
        sales.append(flat("leads", "Qualified leads / month", "cmo", "count", com["leads_per_month"]))
    revenue_children = []
    if marketing:
        revenue_children.append({**flat("marketing", "Marketing spend / month", "cmo", "EGP", total_spend), "children": marketing})
    if sales:
        revenue_children.append({**flat("sales", "Sales capacity (reps)", "cso", "count", com.get("sales_reps") or 0), "children": sales})
    driver_tree = node(
        "operating_profit",
        "Operating profit · month",
        "chair",
        "EGP",
        op,
        [],
        [
            node("gross_profit", "Gross profit", "cfo", "EGP", gp, [], [node("revenue", "Revenue", "cso", "EGP", rev, [], revenue_children), node("direct_cost", "Direct cost of delivery", "coo", "EGP", dc)]),
            node("opex", "Operating expense", "cfo", "EGP", opex),
        ],
    )

    # ---- levers --------------------------------------------------------------------
    def lever(lid, label, v, unit, owner, typ, lead, revers, step, ub=None, lb=0):
        return {"lever_id": lid, "label": label, "type": typ, "lb": lb, "ub": ub if ub is not None else max(step * 10, round_js((v * 2) / step) * step), "step": step, "current_value": v, "unit": unit, "owner_agent": owner, "lead_time_days": lead, "reversibility": revers}

    reps = com.get("sales_reps") or 0
    spend_step = money_step(c)
    days0 = COLLECTION_DAYS.get((c.get("business") or {}).get("collection_days") or "", 60)
    levers = [
        lever("spend.channel.meta", "Meta ads spend", com.get("spend_meta") or 0, f"{cur}/mo", "cmo", "continuous", 7, "free", spend_step),
        lever("spend.channel.google", "Google ads spend", com.get("spend_google") or 0, f"{cur}/mo", "cmo", "continuous", 7, "free", spend_step),
        lever("spend.channel.outbound", "Outbound programme", com.get("spend_outbound") or 0, f"{cur}/mo", "cmo", "continuous", 21, "free", spend_step),
        lever("headcount.sales", "Sales reps", reps, "reps", "cso", "integer", 45, "costly", 1, ub=reps + 3, lb=max(0, reps - 2)),
        lever("price.list", "List price change", 0, "%", "cfo", "continuous", 30, "costly", 1, ub=15, lb=-10),
        # Levers from the business profile (Scenario Lab): simple, stated rules until their decision classes ship.
        lever("collection.days", "Days clients take to pay", days0, "days", "cfo", "integer", 30, "costly", 5, ub=150, lb=min(15, days0)),
    ]
    if util is not None:
        levers.append(lever("utilization.billable", "Billable utilization", util, "%", "coo", "continuous", 30, "free", 1, ub=95, lb=40))
    levers += [
        lever("opex.change", "Operating expense change", 0, "%", "cfo", "continuous", 30, "costly", 1, ub=30, lb=-30),
        lever("headcount.nonsales", "Non-sales hires", 0, "people", "chro", "integer", 45, "costly", 1, ub=10, lb=-5),
        lever("price.discount", "Average discount given", 0, "%", "cso", "continuous", 14, "free", 1, ub=30, lb=0),
    ]
    if top is not None:
        levers.append(lever("client.top_loss", "Revenue lost from the largest client", 0, "%", "risk", "continuous", 0, "costly", 10, ub=100, lb=0))

    # ---- data health ---------------------------------------------------------------
    optional_keys = ["leads_per_month", "win_rate_pct", "pipeline_coverage", "utilization_pct", "top_client_share_pct", "headcount", "rep_cost"]
    optional_share = sum(1 for k in optional_keys if com.get(k) is not None) / len(optional_keys)
    cash_gaps = [abs(months[i + 1]["cash"] - months[i]["cash"] - op[i + 1]) / max(1, rev[i + 1]) for i in range(n - 1)]
    worst_gap = max(cash_gaps) if cash_gaps else 0
    # Outliers are judged on what is left after the trend: a robust (Theil-Sen) line, so a typo can't bend it,
    # then the median absolute deviation of the residuals. Growth and normal seasonal swings no longer look odd.
    slopes = sorted((rev[j] - rev[i]) / (j - i) for i in range(n) for j in range(i + 1, n))
    tsl = slopes[len(slopes) // 2] if slopes else 0.0
    icpt = sorted(rev[i] - tsl * i for i in range(n))[n // 2]
    resid = [rev[i] - (icpt + tsl * i) for i in range(n)]
    rmed = sorted(resid)[n // 2]
    mad = sorted(abs(r - rmed) for r in resid)[n // 2] or max(1.0, 0.01 * abs(icpt))
    outliers = [period_label(m["period"]) for i, m in enumerate(months) if abs(resid[i] - rmed) / mad > 4]
    latest = months[last]["period"]
    ly, lm = (int(x) for x in latest.split("-"))
    now = utc_now()
    months_old = (now.year - ly) * 12 + (now.month - lm)

    def gate(gid, label, test, threshold, observed, status, fix=None):
        g = {"id": gid, "label": label, "test": test, "threshold": threshold, "observed": observed, "status": status}
        if fix:
            g["fix"] = fix
        return g

    # Each fix says what is wrong with the actual months and figures, and what to do about it.
    first = months[0]["period"]
    last_ended = period_of(*add_months(now.year, now.month, -1))
    worst_i = max(range(len(cash_gaps)), key=lambda i: cash_gaps[i]) + 1 if cash_gaps else None
    history_fix = (
        f"You have {n} month{'s' if n != 1 else ''} of financials ({long_label(first)} to {long_label(latest)}). Add the {12 - n} months before {long_label(first)} so forecasts can see a full year of seasonality and give narrower ranges."
        if n < 12
        else None
    )
    if optional_share >= 0.6:
        completeness_fix = None
    elif is_consumer(c):
        completeness_fix = "Enquiries per month, the share of enquiries that buy, or capacity use are missing. Add them in your sales numbers so ad and staffing answers use your figures instead of industry averages."
    else:
        completeness_fix = "Leads per month, win rate, or billable utilization are missing. Add them in your sales numbers so sales and capacity answers use your figures instead of industry averages."
    freshness_fix = (
        f"Your newest month is {long_label(latest)}, {months_old} months ago. The board only advises on numbers at most 2 months old. Enter {long_label(_next(latest))}{'' if _next(latest) == last_ended else ' to ' + long_label(last_ended)}."
        if months_old > 2
        else None
    )
    consistency_fix = (
        f"In {long_label(months[worst_i]['period'])}, cash changed by {fmt_money(months[worst_i]['cash'] - months[worst_i - 1]['cash'])} but operating profit was {fmt_money(op[worst_i])}, a gap of {fixed(worst_gap * 100, 1)}% of revenue. If a loan, owner money, an equipment purchase or late customer payments explain it, that's fine; otherwise correct that month's cash figure."
        if worst_gap > 0.005 and worst_i is not None
        else None
    )
    gates = [
        gate("history", "History depth", "Months of continuous history", "12 months (6 with a visible warning)", f"{n} months", "pass" if n >= 12 else ("warn" if n >= 6 else "fail"), history_fix),
        gate("completeness", "Completeness", "Required fields present; optional fields improve confidence", "100% required · 60% optional", f"100% required · {round_js(optional_share * 100)}% optional", "pass" if optional_share >= 0.6 else "warn", completeness_fix),
        gate("freshness", "Freshness", "Newest month entered vs today", "within 2 months", f"latest is {period_label(latest)}", "pass" if months_old <= 2 else "fail", freshness_fix),
        gate("consistency", "Internal consistency", "Month-to-month cash change matches operating profit", "within 0.5% of revenue", f"largest gap {fixed(worst_gap * 100, 2)}% of revenue", "pass" if worst_gap <= 0.005 else "warn", consistency_fix),
        gate("outliers", "Outlier review", "Months beyond 4 median absolute deviations from the trend", "confirmed by you, never auto-dropped", ", ".join(outliers) if outliers else "none", "warn" if outliers else "pass", f"Revenue in {', '.join(outliers)} is far from your usual months. Confirm it is real, or mark it as one-off so forecasts don't treat it as normal." if outliers else None),
    ]

    # Zero spend is an answer (many small firms run no ads): the board can still weigh starting.
    spend_answered = any(com.get(k) is not None for k in ("spend_meta", "spend_google", "spend_outbound"))

    def class_tier(ok, strong):
        return "needs_input" if not ok else ("recommended" if strong else "directional")

    remediation = []
    if com.get("leads_per_month") is None:
        remediation.append({"id": "r-leads", "href": "/onboarding?step=4", "title": "Add enquiries per month" if is_consumer(c) else "Add qualified leads per month", "why": "Lets the board relate spend to pipeline instead of relying on industry priors.", "confidence_gain": 0.15, "effort": "5 min", "unlocks": "Budget allocation → Recommended"})
    if n < 12:
        remediation.append({"id": "r-history", "href": "/onboarding?step=3", "title": f"Add {12 - n} more months of financials", "why": "Twelve months lets forecasts use the full trend.", "confidence_gain": 0.12, "effort": "15 min"})
    if com.get("win_rate_pct") is None:
        remediation.append({"id": "r-win", "href": "/onboarding?step=4", "title": "Add the share of enquiries that buy" if is_consumer(c) else "Add your win rate", "why": "Sales hiring decisions use it to size what a new rep can close.", "confidence_gain": 0.1, "effort": "5 min", "unlocks": "Headcount → Recommended"})
    if util is None and not is_consumer(c):
        remediation.append({"id": "r-util", "href": "/onboarding?step=4", "title": "Add billable utilization", "why": "Unlocks capacity and contractor decisions.", "confidence_gain": 0.08, "effort": "5 min"})
    if com.get("spend_meta") is None and com.get("spend_google") is None and com.get("spend_outbound") is None:
        remediation.append({"id": "r-spend", "href": "/onboarding?step=4", "title": "Add your monthly ad spend (or say you run none)", "why": "Marketing questions need today's budget per channel to compare against.", "confidence_gain": 0.12, "effort": "2 min", "unlocks": "Budget allocation"})
    if months_old > 2:
        remediation.append({"id": "r-fresh", "href": "/app", "title": "Enter your latest monthly close", "why": "The board is advising on old numbers until the recent months are in.", "confidence_gain": 0.1, "effort": "2 min"})

    data_health = {
        "overall": "directional" if any(g["status"] == "fail" for g in gates) else "recommended",
        "classes": [
            {"decision_class": "budget_allocation", "label": "Budget allocation", "tier": class_tier(total_spend > 0 or spend_answered, n >= 12 and com.get("leads_per_month") is not None)},
            {"decision_class": "headcount", "label": "Headcount & workforce", "tier": class_tier(com.get("sales_reps") is not None, com.get("rep_cost") is not None and com.get("win_rate_pct") is not None)},
            {"decision_class": "cash", "label": "Cash & working capital", "tier": class_tier(True, False)},
            {"decision_class": "pricing", "label": "Pricing", "tier": "directional"},
            {"decision_class": "capacity", "label": "Capacity & operations", "tier": class_tier(util is not None, False)},
            {"decision_class": "portfolio", "label": "Customer & product portfolio", "tier": class_tier(top is not None, False)},
        ],
        "gates": gates,
        "sources": [{"name": "Onboarding interview & monthly close", "kind": "manual", "last_ingested": c.get("confirmed_at") or c["updated_at"], "freshness": "pass" if months_old <= 2 else "fail", "rows": n * 4 + sum(1 for v in com.values() if v is not None)}],
        "remediation": remediation,
    }

    # ---- metrics for the board's briefing and the groundedness checker -------------------
    def t12(arr):
        return sum(arr[-12:])

    def metric(mid, label, value, kind, display, owner):
        return {"id": mid, "label": label, "value": value, "kind": kind, "display": display, "owner": owner}

    metrics = [
        metric("revenue.month.latest", f"Revenue, {last_label}", rev[last], "money", money(rev[last]), "cso"),
        metric("revenue.t12m", "Revenue, trailing 12 months", t12(rev), "money", money(t12(rev)), "cfo"),
        metric("revenue_vs_plan", "Revenue vs monthly plan", rev_gap * 100, "pct", f"{fixed(rev_gap * 100, 1)}%", "cso") if plan else metric("revenue_vs_trend", "Revenue vs its trend", rev_gap * 100, "pct", f"{fixed(rev_gap * 100, 1)}%", "cso"),
        metric("gross_margin_pct.latest", f"Gross margin, {last_label}", margin[last], "pct", f"{fixed(margin[last], 1)}%", "cfo"),
        metric("gross_margin_change_3m", "Gross margin change over 3 months (points)", -margin_drop, "pct", f"{fixed(-margin_drop, 1)} pts", "cfo"),
        metric("gross_profit.t12m", "Gross profit, trailing 12 months", t12(gp), "money", money(t12(gp)), "cfo"),
        metric("opex.month.latest", f"Operating expense, {last_label}", opex[last], "money", money(opex[last]), "cfo"),
        metric("cash_balance.latest", f"Cash balance, {last_label}", cash[last], "money", money(cash[last]), "cfo"),
        metric("cash_cover_months", "Cash cover: months of total cost covered by cash", cover, "months", f"{fixed(cover, 1)} months", "cfo"),
    ]
    if runway:
        metrics.append(metric("runway_months", "Cash runway at the current burn", runway, "months", f"{fixed(runway, 0)} months", "cfo"))
    metrics.append(metric("net_cash_flow.avg3m", "Average monthly operating profit, last 3 months", avg3(op), "money", money(avg3(op)), "cfo"))
    if floor is not None:
        metrics.append(metric("cash_floor", "Cash floor", floor, "money", money(floor), "cfo"))
    for key, mid, label in (("spend_meta", "spend.channel.meta", "Meta spend per month"), ("spend_google", "spend.channel.google", "Google spend per month"), ("spend_outbound", "spend.channel.outbound", "Outbound programme spend per month")):
        if com.get(key) is not None:
            metrics.append(metric(mid, label, com[key], "money", money(com[key]), "cmo"))
    metrics.append(metric("spend.marketing.total", "Total marketing spend per month", total_spend, "money", money(total_spend), "cmo"))
    leads = com.get("leads_per_month")
    if leads is not None:
        metrics.append(metric("leads.month", "Enquiries per month" if is_consumer(c) else "Qualified leads per month", leads, "count", _num(leads), "cmo"))
    if leads:
        metrics.append(metric("cost_per_lead", "Marketing cost per enquiry" if is_consumer(c) else "Marketing cost per qualified lead", total_spend / leads, "money", fmt_money(total_spend / leads, currency=cur, precise=True), "cmo"))
    if com.get("sales_reps") is not None:
        metrics.append(metric("headcount.sales", "Sales reps", com["sales_reps"], "count", _num(com["sales_reps"]), "cso"))
    if com.get("rep_cost") is not None:
        metrics.append(metric("rep_cost", "Fully loaded cost per rep per month", com["rep_cost"], "money", money(com["rep_cost"]), "chro"))
    if com.get("win_rate_pct") is not None:
        metrics.append(metric("win_rate", "Win rate", com["win_rate_pct"], "pct", f"{_num(com['win_rate_pct'])}%", "cso"))
    if com.get("pipeline_coverage") is not None:
        metrics.append(metric("coverage.pipeline", "Pipeline coverage", com["pipeline_coverage"], "ratio", f"{_num(com['pipeline_coverage'])}×", "cso"))
    if com.get("headcount") is not None:
        metrics.append(metric("headcount.total", "Total headcount", com["headcount"], "count", _num(com["headcount"]), "chro"))
    if util is not None:
        metrics.append(metric("utilization", "Billable utilization", util, "pct", f"{_num(util)}%", "coo"))
    if top is not None:
        metrics.append(metric("concentration.top1", "Largest client share of revenue", top, "pct", f"{_num(top)}%", "risk"))

    return {
        "snapshot_version": snap,
        "snapshot_at": c.get("confirmed_at") or c["updated_at"],
        "tenant": {"name": c["profile"]["name"], "industry": c["profile"]["industry"], "headcount": com.get("headcount"), "currency": cur},
        "kpis": kpis,
        "risk_flags": flags,
        "driver_tree": driver_tree,
        "levers": levers,
        "alerts": alerts,
        "data_health": data_health,
        "metrics": metrics,
        "finance": {"rev": rev, "dc": dc, "opex": opex, "cash": cash, "gp": gp, "op": op, "margin": margin, "cover": cover, "costs3": costs3, "totalSpend": total_spend, "runway": runway},
    }


def round_js(x: float) -> int:
    return int(math.floor(x + 0.5))
