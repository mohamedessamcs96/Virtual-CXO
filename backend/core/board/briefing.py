"""
State briefing: a compact digest built by code from the company's snapshot. Also the source of
metric facts for the groundedness checker.
"""

from __future__ import annotations

from ..lib.fmt import utc_now

METRIC_IDS = (
    "revenue.month.latest",
    "revenue.t12m",
    "revenue_vs_plan",
    "revenue_vs_trend",
    "gross_margin_pct.latest",
    "gross_margin_change_3m",
    "gross_profit.t12m",
    "opex.month.latest",
    "cash_balance.latest",
    "cash_cover_months",
    "net_cash_flow.avg3m",
    "cash_floor",
    "spend.channel.meta",
    "spend.channel.google",
    "spend.channel.outbound",
    "spend.marketing.total",
    "leads.month",
    "cost_per_lead",
    "headcount.sales",
    "rep_cost",
    "win_rate",
    "coverage.pipeline",
    "headcount.total",
    "utilization",
    "concentration.top1",
)


def metric_facts(snap: dict) -> list[dict]:
    return [{"value": m["value"], "kind": m["kind"], "prov": {"kind": "metric", "ref": m["id"], "label": m["label"], "snapshot": snap["snapshot_version"]}} for m in snap["metrics"]]


def assumption_facts(assumptions: list[dict]) -> list[dict]:
    out = []
    for a in assumptions:
        u = a["unit"]
        kind = "pct" if u == "%" else "months" if u == "months" else "money" if ("/mo" in u or len(u) == 3) else "count"
        out.append({"value": a["value"], "kind": kind, "prov": {"kind": "assumption", "ref": a["id"], "label": a["text"], "detail": f"{a['source'].replace('_', ' ', 1)} · confidence {a['confidence']}"}})
    return out


def structural_facts(horizon: int) -> list[dict]:
    """Structural numerals that appear in plain language (horizon, windows, dates)."""

    def s(value, label):
        return {"value": value, "kind": "count", "prov": {"kind": "derived", "ref": "session.structure", "label": label}}

    year = utc_now().year
    return [s(horizon, "Decision horizon in months"), s(year, "Calendar year"), s(year + 1, "Calendar year"), s(1, "Count"), s(2, "Count"), s(3, "Count"), s(4, "Count")] + [s(m, "Reporting window in months") for m in (3, 6, 9, 12, 24)]


def briefing_digest(c: dict, snap: dict, assumptions: list[dict]) -> str:
    objective = {"gross_profit_12m": "maximize 12-month operating profit (after the cost of the plan itself)", "revenue_growth": "grow revenue within the cash floor", "cash_preservation": "preserve cash"}[c["objective"]["objective"]]
    o = c["objective"]
    max_hc = f", maximum headcount {o['max_headcount']}" if o.get("max_headcount") else ""
    no_borrow = ", owner rule no borrowing" if o.get("no_borrowing") else ""
    lines = [
        f"Company: {c['profile']['name']}, {c['profile']['industry']}, {c['profile']['size_band']} people, {c['profile']['country']}. Currency {c['profile']['currency']}. KPI snapshot {snap['snapshot_version']}.",
        f"Objective: {objective}. Hard constraints: cash floor{max_hc}{no_borrow}.",
    ]
    b = c.get("business")
    if b:
        parts = [
            b.get("pricing_model") and f"charges by {b['pricing_model'].lower()}",
            b.get("collection_days") and ("customers pay on the spot" if b["collection_days"] == "Paid on the spot" else f"clients pay in {b['collection_days']}"),
            b.get("growth_stage") and f"stage: {b['growth_stage'].lower()}",
            b.get("seasonality") and f"seasonality: {b['seasonality']}",
            b.get("constraints") and f"pain points: {', '.join(b['constraints']).lower()}",
            b.get("ruled_out") and f"already ruled out: {b['ruled_out']}",
        ]
        lines.append(f"How the business works (CEO's answers, no numbers): {'; '.join(p for p in parts if p)}.")
    lines.append("Metrics (id in brackets):")
    lines += [f"- {m['label']} [{m['id']}]: {m['display']}" for m in snap["metrics"]]
    lines.append(f"Open risk flags: {'; '.join(f['title'] for f in snap['risk_flags'])}." if snap["risk_flags"] else "No open risk flags.")
    lines.append("Open assumptions:")
    lines += [f"- {a['text']} [{a['id']}]: {a['value']} {a['unit']} ({a['source']}, confidence {a['confidence']})" for a in assumptions]
    return "\n".join(lines)


def focus_for(agent: str, snap: dict) -> list[str]:
    """Metric labels an advisor owns: what it visibly reviews while it works."""
    return [m["label"] for m in snap["metrics"] if m["owner"] == agent]
