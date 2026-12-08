"""
Board report (PDF, ReportLab). One document a CEO can print or send to a board or a bank:
summary, KPIs, revenue forecast, cash outlook, risks, recommendations, the standing plan, the
decision ledger with the model's track record, data health, and how the numbers were made.

Every number comes from the same engine the app uses; nothing here is computed differently.
"""

from __future__ import annotations

import io
from datetime import datetime, timezone

from reportlab.graphics.shapes import Drawing, Line, PolyLine, Polygon, Rect, String
from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.platypus import KeepTogether, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from . import store
from .analytics import derive_snapshot, trend
from .lib.fmt import fmt_money, long_label, period_label
from .plan.engine import generate_plan
from .quant.milp import SOLVER_NAME
from .quant.quantify import DRAWS, SEED
from .quant.scenario import simulate_scenario
from .recommendations import build_recommendations
from .tracking import derive_ledger

PRIMARY = colors.HexColor("#17463a")
INK = colors.HexColor("#1a1f1c")
MUTED = colors.HexColor("#4f564f")
RULE = colors.HexColor("#d9d6cc")
SOFT = colors.HexColor("#f3f1ea")
BAND = colors.HexColor("#cfe3d8")
DANGER = colors.HexColor("#a8342a")
WARNING = colors.HexColor("#93590b")
SUCCESS = colors.HexColor("#2c7344")

PAGE_W, PAGE_H = A4
MARGIN = 18 * mm
CONTENT_W = PAGE_W - 2 * MARGIN

# The built-in PDF fonts cover Latin-1; map the few typographic characters the engine uses outside it.
_SUBS = {"−": "-", "≥": ">=", "≤": "<=", "→": "->", "α": "a", "β": "b", "γ": "g", "φ": "phi", "…": "...", " ": " ", " ": " "}


TIER_LABEL = {"recommended": "Recommended", "directional": "Best estimate", "needs_input": "Needs input", "abstain": "Abstain"}

def clean(text) -> str:
    s = str(text if text is not None else "")
    for a, b in _SUBS.items():
        s = s.replace(a, b)
    s = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    return s.encode("latin-1", "replace").decode("latin-1")


STYLES = {
    "title": ParagraphStyle("title", fontName="Helvetica-Bold", fontSize=22, leading=27, textColor=INK),
    "subtitle": ParagraphStyle("subtitle", fontName="Helvetica", fontSize=11, leading=15, textColor=MUTED),
    "h1": ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=14, leading=18, textColor=PRIMARY, spaceBefore=10, spaceAfter=6),
    "h2": ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=11, leading=14, textColor=INK, spaceBefore=6, spaceAfter=4),
    "body": ParagraphStyle("body", fontName="Helvetica", fontSize=9.5, leading=13.5, textColor=INK, alignment=TA_LEFT),
    "small": ParagraphStyle("small", fontName="Helvetica", fontSize=8, leading=11, textColor=MUTED),
    "cell": ParagraphStyle("cell", fontName="Helvetica", fontSize=8.5, leading=11, textColor=INK),
    "cellb": ParagraphStyle("cellb", fontName="Helvetica-Bold", fontSize=8.5, leading=11, textColor=INK),
    "bullet": ParagraphStyle("bullet", fontName="Helvetica", fontSize=9.5, leading=13.5, textColor=INK, leftIndent=10, bulletIndent=0),
}


def P(text, style="body"):
    return Paragraph(clean(text), STYLES[style])


def money(v, cur="EGP", sign=False) -> str:
    return fmt_money(v, cur, sign=sign) if v is not None else "n/a"


def value_text(v: float | None, unit: str, cur: str) -> str:
    if v is None:
        return "n/a"
    if unit in ("EGP", "USD", cur):
        return money(v, cur)
    if unit == "%":
        return f"{v:.1f}%"
    if unit == "months":
        return f"{v:.1f} mo"
    if unit == "ratio":
        return f"{v:.2f}x"
    return f"{v:,.0f}"


def table(rows: list[list], widths: list[float], header=True, zebra=True, extra: list | None = None) -> Table:
    data = [[c if not isinstance(c, str) else P(c, "cellb" if header and i == 0 else "cell") for c in r] for i, r in enumerate(rows)]
    t = Table(data, colWidths=widths, repeatRows=1 if header else 0)
    style = [
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("TOPPADDING", (0, 0), (-1, -1), 4),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
        ("LEFTPADDING", (0, 0), (-1, -1), 5),
        ("RIGHTPADDING", (0, 0), (-1, -1), 5),
        ("LINEBELOW", (0, 0), (-1, -1), 0.4, RULE),
    ]
    if header:
        style += [("BACKGROUND", (0, 0), (-1, 0), SOFT), ("LINEBELOW", (0, 0), (-1, 0), 0.8, PRIMARY)]
    if zebra:
        for i in range(2 if header else 1, len(rows), 2):
            style.append(("BACKGROUND", (0, i), (-1, i), colors.HexColor("#faf9f5")))
    t.setStyle(TableStyle(style + (extra or [])))
    return t


# ---------------------------------------------------------------------------------------------
# Charts (drawn directly so bands, floors and forecast splits look the same as in the app)
# ---------------------------------------------------------------------------------------------


def line_chart(labels: list[str], series: list[dict], band: tuple[list, list] | None = None, hline: tuple[float, str] | None = None, split: int | None = None, w: float = CONTENT_W, h: float = 62 * mm, fmt=lambda v: f"{v:,.0f}") -> Drawing:
    d = Drawing(w, h)
    left, right, top, bottom = 46, 8, 10, 22
    pw, ph = w - left - right, h - top - bottom
    vals = [v for s in series for v in s["values"] if v is not None]
    if band:
        vals += [v for v in band[0] + band[1] if v is not None]
    if hline:
        vals.append(hline[0])
    lo, hi = min(vals), max(vals)
    pad = (hi - lo) * 0.08 or abs(hi) * 0.1 or 1
    lo, hi = lo - pad, hi + pad
    n = len(labels)
    x = lambda i: left + (pw * i / max(1, n - 1))  # noqa: E731
    y = lambda v: bottom + ph * (v - lo) / (hi - lo)  # noqa: E731
    for k in range(5):  # grid + axis labels
        v = lo + (hi - lo) * k / 4
        d.add(Line(left, y(v), left + pw, y(v), strokeColor=RULE, strokeWidth=0.4))
        d.add(String(left - 4, y(v) - 3, clean(fmt(v)), fontName="Helvetica", fontSize=6.5, fillColor=MUTED, textAnchor="end"))
    step = max(1, n // 8)
    for i, lab in enumerate(labels):
        if i % step == 0 or i == n - 1:
            d.add(String(x(i), bottom - 12, clean(lab), fontName="Helvetica", fontSize=6.5, fillColor=MUTED, textAnchor="middle"))
    if split is not None:
        d.add(Rect(x(split), bottom, left + pw - x(split), ph, fillColor=colors.HexColor("#f6f5ef"), strokeColor=None))
    if band:
        pts_hi = [(x(i), y(v)) for i, v in enumerate(band[1]) if v is not None]
        idx = [i for i, v in enumerate(band[0]) if v is not None]
        pts_lo = [(x(i), y(band[0][i])) for i in reversed(idx)]
        flat = [c for p in pts_hi + pts_lo for c in p]
        if len(flat) >= 6:
            d.add(Polygon(flat, fillColor=BAND, strokeColor=None))
    if hline:
        d.add(Line(left, y(hline[0]), left + pw, y(hline[0]), strokeColor=DANGER, strokeWidth=0.8, strokeDashArray=[3, 2]))
        d.add(String(left + pw, y(hline[0]) + 3, clean(hline[1]), fontName="Helvetica", fontSize=6.5, fillColor=DANGER, textAnchor="end"))
    for s in series:
        pts = [c for i, v in enumerate(s["values"]) if v is not None for c in (x(i), y(v))]
        if len(pts) >= 4:
            d.add(PolyLine(pts, strokeColor=s.get("color", PRIMARY), strokeWidth=s.get("width", 1.4), strokeDashArray=s.get("dash")))
    lx = left
    for s in series:  # legend
        d.add(Line(lx, h - 4, lx + 12, h - 4, strokeColor=s.get("color", PRIMARY), strokeWidth=1.4, strokeDashArray=s.get("dash")))
        d.add(String(lx + 15, h - 6.5, clean(s["name"]), fontName="Helvetica", fontSize=6.5, fillColor=MUTED))
        lx += 20 + 4.2 * len(s["name"])
    if band and max((b - a for a, b in zip(band[0], band[1]) if a is not None and b is not None), default=0) > (hi - lo) * 0.01:
        d.add(Rect(lx, h - 7, 10, 5, fillColor=BAND, strokeColor=None))
        d.add(String(lx + 13, h - 6.5, "Likely range", fontName="Helvetica", fontSize=6.5, fillColor=MUTED))
    return d


def short_money(v: float) -> str:
    a = abs(v)
    s = f"{a / 1e6:.1f}M" if a >= 1e6 else (f"{a / 1e3:.0f}K" if a >= 1e3 else f"{a:.0f}")
    return ("-" if v < 0 else "") + s


# ---------------------------------------------------------------------------------------------
# Content
# ---------------------------------------------------------------------------------------------


def _gather(tenant: str, company: dict) -> dict:
    snap = derive_snapshot(company)
    plan = store.plan_get(tenant)
    plan_is_draft = plan is None
    if plan is None:
        try:
            plan = generate_plan(company)
        except Exception:  # noqa: BLE001 — a report without a plan is still a report
            plan = None
    in_plan = {i["key"] for i in (plan or {}).get("initiatives", []) if i["status"] not in ("dropped", "reversed")} if not plan_is_draft else set()
    return {
        "snap": snap,
        "plan": plan,
        "plan_is_draft": plan_is_draft,
        "recs": build_recommendations(company, store.dismissals_list(tenant), in_plan)["items"],
        "ledger": derive_ledger(store.ledger_list(tenant), store.actions_list(tenant), store.closes_list(tenant), company),
        "scenario": simulate_scenario({}, company),
        "calibration": company.get("calibration") or {},
    }


def _summary(company: dict, g: dict, cur: str) -> list:
    snap, fin = g["snap"], g["snap"]["finance"]
    months = [m for m in company["months"] if m.get("revenue") is not None]
    rev = [m["revenue"] for m in months]
    out = []
    if len(rev) >= 4:
        prior = trend(rev[:-1], 1)["ahead"][0]
        gap = (rev[-1] - prior["p50"]) / prior["p50"] * 100 if prior["p50"] else 0
        out.append(f"Revenue in {long_label(months[-1]['period'])} was {money(rev[-1], cur)}, {abs(gap):.1f}% {'above' if gap >= 0 else 'below'} what the prior months forecast ({money(prior['p50'], cur)}).")
    op12 = sum((m.get("revenue") or 0) - (m.get("direct_cost") or 0) - (m.get("opex") or 0) for m in months[-12:])
    out.append(f"Operating profit over the last 12 months: {money(op12, cur, sign=True)}.")
    if fin.get("cover") is not None:
        rw = f" At the current burn, cash lasts about {fin['runway']:.0f} months." if fin.get("runway") else " The business is not burning cash."
        out.append(f"Cash covers {fin['cover']:.1f} months of total cost.{rw}")
    sc = g["scenario"]
    if sc.get("floor_breach_month"):
        out.append(f"On today's plan, cash may fall below the floor of {money(sc['cash_floor'], cur)} by {sc['floor_breach_month']} in a bad case (1 future in 10 is worse).")
    else:
        out.append(f"On today's plan, cash stays above the floor of {money(sc['cash_floor'], cur)} for the next 12 months, even in a bad case (1 future in 10 is worse).")
    if g["plan"]:
        goal = g["plan"]["goal"]
        if g["plan"]["initiatives"]:
            lift = goal["target"] - goal["baseline"]
            out.append(f"The {'proposed' if g['plan_is_draft'] else 'standing'} plan has {len([i for i in g['plan']['initiatives'] if i['status'] not in ('dropped', 'reversed')])} initiatives, worth about {money(lift, cur, sign=True)} in operating profit over 12 months (at least {money(goal['target_low'] - goal['baseline'], cur, sign=True)} in 9 futures out of 10).")
    if g["recs"]:
        top = g["recs"][0]
        stake = (top.get("value_at_stake") or {}).get("p50")
        out.append(f"Top recommendation: {top['title']}" + (f" ({money(stake, cur)} at stake)." if stake is not None else "."))
    cal = g["calibration"]
    if cal.get("n_scored"):
        out.append(f"Track record: {cal['inside']} of {cal['n_scored']} scored decisions landed inside their predicted range; the model's ranges are {'widened' if cal['sigma_scale'] > 1.02 else 'narrowed' if cal['sigma_scale'] < 0.98 else 'kept'} accordingly.")
    flags = [f for f in snap["risk_flags"] if f.get("severity") == "high"]
    if flags:
        out.append(f"High-severity risks: {', '.join(f['title'] for f in flags)}.")
    return out


def build_report(tenant: str, company: dict) -> bytes:
    cur = company["profile"].get("currency") or "EGP"
    g = _gather(tenant, company)
    snap = g["snap"]
    months = [m for m in company["months"] if m.get("revenue") is not None]
    last = months[-1]["period"] if months else None
    generated = datetime.now(timezone.utc)
    name = company["profile"]["name"]

    story: list = []
    story += [
        P("Board report", "subtitle"),
        P(name, "title"),
        P(f"{company['profile'].get('industry', '')} · {company['profile'].get('country', '')} · data through {long_label(last) if last else 'n/a'} · generated {generated.strftime('%d %b %Y')}", "subtitle"),
        Spacer(1, 8),
    ]
    obj = {"gross_profit_12m": "Maximise 12-month operating profit", "revenue_growth": "Grow revenue within the cash floor", "cash_preservation": "Preserve cash"}.get(company["objective"].get("objective"), "")
    story.append(P(f"Objective: {obj}. Cash floor: {money(company['objective'].get('cash_floor') or 0, cur)}."))

    story.append(P("Summary", "h1"))
    for line in _summary(company, g, cur):
        story.append(Paragraph(clean(line), STYLES["bullet"], bulletText="•"))

    # KPIs
    story.append(P("Key figures", "h1"))
    rows = [["Measure", "Latest", "Likely range", "Change", "Target"]]
    for k in snap["kpis"]:
        v = k["value"]
        rows.append([
            k["label"],
            value_text(v["p50"], v["unit"], cur),
            f"{value_text(v['p10'], v['unit'], cur)} to {value_text(v['p90'], v['unit'], cur)}",
            f"{k.get('delta_pct', 0):+.1f}%",
            value_text(k["target"], v["unit"], cur) if k.get("target") is not None else "-",
        ])
    story.append(table(rows, [CONTENT_W * f for f in (0.34, 0.16, 0.24, 0.11, 0.15)]))

    # Revenue chart
    if len(months) >= 3:
        rev = [m["revenue"] for m in months]
        f = trend(rev, 3)
        labels = [period_label(m["period"]) for m in months]
        y, mo = (int(x) for x in months[-1]["period"].split("-"))
        for k in range(1, 4):
            mm_ = mo + k
            labels.append(period_label(f"{y + (mm_ - 1) // 12}-{(mm_ - 1) % 12 + 1:02d}"))
        n = len(rev)
        actual = rev + [None] * 3
        fc = [None] * (n - 1) + [rev[-1]] + [a["p50"] for a in f["ahead"]]
        band_lo = [None] * (n - 1) + [rev[-1]] + [a["p10"] for a in f["ahead"]]
        band_hi = [None] * (n - 1) + [rev[-1]] + [a["p90"] for a in f["ahead"]]
        method = {"linear": "linear trend", "holt_damped": "damped trend (Holt)", "holt_winters": "seasonal model (Holt-Winters)"}.get(f["method"], f["method"])
        story.append(KeepTogether([
            P("Revenue and 3-month forecast", "h2"),
            line_chart(labels, [{"name": "Actual", "values": actual}, {"name": "Forecast", "values": fc, "dash": [3, 2], "color": SUCCESS}], band=(band_lo, band_hi), split=n - 1, fmt=short_money),
            P(f"Forecast model: {method}, chosen because it had the lowest error when predicting each of the last few months from the months before it.", "small"),
        ]))

    # Cash outlook
    sc = g["scenario"]
    cp = sc["cash_path"]
    story.append(KeepTogether([
        P("Cash outlook on today's plan (next 12 months)", "h2"),
        line_chart([c["period"] for c in cp], [{"name": "Median cash", "values": [c["p50"] for c in cp]}], band=([c["p10"] for c in cp], [c["p90"] for c in cp]), hline=(sc["cash_floor"], f"Cash floor {short_money(sc['cash_floor'])}"), fmt=short_money),
        P(f"Projected from the last three months' average net cash flow with no changes to spend or hiring. Lowest projected cash: {money(sc['min_cash'], cur)}. The plan section shows ranges for the proposed changes.", "small"),
    ]))

    # Risks
    story.append(P("Risks and alerts", "h1"))
    if snap["risk_flags"] or snap["alerts"]:
        rows = [["Severity", "Issue", "Detail"]]
        sev_rows = []
        for f in snap["risk_flags"]:
            rows.append([f["severity"].capitalize(), f["title"], f["detail"]])
            sev_rows.append(DANGER if f["severity"] == "high" else WARNING)
        for a in snap["alerts"]:
            at_stake = (a.get("value_at_stake") or {}).get("p50")
            # A rule-based alert carries its trigger; a suggested question (no rule fired) has none.
            why = f"{a['trigger']}." if a.get("trigger") else "Suggested question for the board; no warning rule fired."
            rows.append(["Alert" if a.get("trigger") else "Question", a["title"], why + (f" At stake: {money(at_stake, cur)}." if at_stake is not None else "")])
            sev_rows.append(MUTED)
        extra = [("TEXTCOLOR", (0, i + 1), (0, i + 1), c) for i, c in enumerate(sev_rows)]
        t = table(rows, [CONTENT_W * f for f in (0.12, 0.33, 0.55)], extra=extra)
        story.append(t)
    else:
        story.append(P("No risk flags or alerts on the latest numbers."))

    # Recommendations
    story.append(P("What the board recommends", "h1"))
    if g["recs"]:
        rows = [["#", "Recommendation", "When", "Value at stake (likely range)", "Confidence"]]
        for i, r in enumerate(g["recs"][:8]):
            v = r.get("value_at_stake")
            stake = f"{money(v['p50'], cur)} ({money(v['p10'], cur)} to {money(v['p90'], cur)})" if v else "Needs data first"
            rows.append([str(i + 1), f"{r['title']}", {"now": "Act now", "quarter": "This quarter", "watch": "Watch"}.get(r["horizon"], r["horizon"]), stake, TIER_LABEL.get(r["tier"], r["tier"])])
        story.append(table(rows, [CONTENT_W * f for f in (0.05, 0.41, 0.12, 0.26, 0.16)]))
    else:
        story.append(P("No recommendations on the latest numbers."))

    # Plan
    plan = g["plan"]
    story.append(PageBreak())
    story.append(P("The standing plan" if not g["plan_is_draft"] else "Proposed plan (not yet approved)", "h1"))
    if plan and plan["initiatives"]:
        goal = plan["goal"]
        chance = f", chance the plan adds profit {goal['p_positive'] * 100:.0f}%" if goal.get("p_positive") is not None else ""
        story.append(P(f"Goal: {goal['metric']} from {money(goal['baseline'], cur, sign=True)} to {money(goal['target'], cur, sign=True)} (at least {money(goal['target_low'], cur, sign=True)} in 9 futures out of 10{chance}). {goal['tier_reason']}"))
        if goal.get("method"):
            inter = goal.get("interaction") or 0
            story.append(P(f"{goal['method']}." + (f" Interaction between initiatives: {money(inter, cur, sign=True)}." if abs(inter) >= 1000 else ""), "small"))
        rows = [["Qtr", "Initiative", "Owner", "Cost", "Gain, likely (range)", "Chance", "Status"]]
        for i in plan["initiatives"]:
            b = i["benefit"]
            rows.append([f"Q{i['quarter']}", i["title"], i["owner_role"], money(i["cost"], cur), f"{money(b['p50'], cur, sign=True)} ({money(b['p10'], cur, sign=True)} to {money(b['p90'], cur, sign=True)})", f"{i['p_positive'] * 100:.0f}%", i["status"].capitalize()])
        story.append(table(rows, [CONTENT_W * f for f in (0.06, 0.26, 0.13, 0.1, 0.25, 0.1, 0.1)]))
        if plan.get("considered"):
            story.append(P("Considered and not chosen", "h2"))
            rows = [["Initiative", "Why not"]] + [[c["title"], c["reason"]] for c in plan["considered"]]
            story.append(table(rows, [CONTENT_W * 0.35, CONTENT_W * 0.65]))
    else:
        story.append(P("No initiative clears the bar on the latest numbers, so there is no plan to commit to yet."))

    # Ledger
    story.append(P("Decision ledger and track record", "h1"))
    led = g["ledger"]
    if led:
        rows = [["Decision", "Committed", "Predicted (likely range)", "Realised", "Result"]]
        result_colors = []
        for e in led[:15]:
            p = e["predicted"]
            res = {"inside": "Inside range", "outside_high": "Above range", "outside_low": "Below range"}.get(e.get("status"), (e.get("lifecycle") or e.get("status") or "").replace("_", " ").capitalize())
            rows.append([e["title"], e["committed_at"][:10], f"{money(p['p50'], cur, sign=True)} ({money(p['p10'], cur)} to {money(p['p90'], cur)})", money(e["realized"], cur, sign=True) if e.get("realized") is not None else "-", res])
            result_colors.append(SUCCESS if e.get("status") == "inside" else (DANGER if e.get("status") == "outside_low" else (WARNING if e.get("status") == "outside_high" else MUTED)))
        extra = [("TEXTCOLOR", (4, i + 1), (4, i + 1), c) for i, c in enumerate(result_colors)]
        story.append(table(rows, [CONTENT_W * f for f in (0.36, 0.12, 0.26, 0.12, 0.14)], extra=extra))
    else:
        story.append(P("No decisions committed yet."))
    cal = g["calibration"]
    if cal.get("n_scored"):
        story.append(P("How the model learns from these results", "h2"))
        story.append(P(
            f"{cal['inside']} of {cal['n_scored']} scored decisions landed inside their likely range (target 8 in 10). "
            f"Ranges are scaled by {cal['sigma_scale']:.2f}x so they match what actually happened. "
            f"Response levels are adjusted by results so far: marketing channels {cal['channel_mult']:.2f}x, rep productivity {cal['rep_mult']:.2f}x, utilisation capture {cal['capacity_mult']:.2f}x. "
            "Each result moves the model only part of the way (shrinkage), so one lucky or unlucky decision can't swing it."
        ))

    # Data health
    story.append(P("Data health", "h1"))
    dh = snap["data_health"]
    rows = [["Decision class", "Answer quality"]] + [[c["label"], TIER_LABEL.get(c["tier"], c["tier"])] for c in dh.get("classes", [])]
    story.append(table(rows, [CONTENT_W * 0.6, CONTENT_W * 0.4]))

    # Methods
    story.append(P("How these numbers were made", "h1"))
    for line in [
        f"Optimisation: {SOLVER_NAME} solves a multi-period mixed-integer program (concave response curves linearised in segments, ad carryover, hiring steps with ramp, a cash floor every month, outbound capacity).",
        f"Uncertainty: {DRAWS:,}-draw paired Monte Carlo (seed {SEED}, reproducible). Ranges are P10-P90: the likely range, which 8 in 10 simulated futures land inside.",
        "Chance constraint: the recommended plan must keep cash above the floor in at least 90% of simulations. The solver also checks the floor in a stress case where every change it makes turns out worse than expected, and the stress level is tuned against the simulation.",
        "Plan goal: the initiatives are simulated together on shared draws, including how they interact, rather than adding up their separate estimates.",
        "Forecasts: linear trend, damped trend (Holt) and, with 24+ months, a seasonal model (Holt-Winters); the one with the lowest backtest error is used.",
        "Learning loop: scored decisions recalibrate response levels and range widths (Bayesian shrinkage and coverage calibration).",
        "Advisors' text is written by a language model, but every number in it must match a computed value or the sentence is removed.",
    ]:
        story.append(Paragraph(clean(line), STYLES["bullet"], bulletText="•"))

    buf = io.BytesIO()

    def on_page(canvas, doc):
        canvas.saveState()
        canvas.setFillColor(PRIMARY)
        canvas.rect(0, PAGE_H - 9 * mm, PAGE_W, 9 * mm, stroke=0, fill=1)
        canvas.setFillColor(colors.white)
        canvas.setFont("Helvetica-Bold", 9)
        canvas.drawString(MARGIN, PAGE_H - 6 * mm, "Mashura")
        canvas.setFont("Helvetica", 8)
        canvas.drawRightString(PAGE_W - MARGIN, PAGE_H - 6 * mm, clean(f"Board report · {name}"))
        canvas.setFillColor(MUTED)
        canvas.setFont("Helvetica", 7)
        canvas.drawString(MARGIN, 10 * mm, clean(f"Confidential · generated {generated.strftime('%d %b %Y %H:%M')} UTC · KPI snapshot {snap['snapshot_version']}"))
        canvas.drawRightString(PAGE_W - MARGIN, 10 * mm, f"Page {doc.page}")
        canvas.restoreState()

    doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=MARGIN, rightMargin=MARGIN, topMargin=16 * mm, bottomMargin=16 * mm, title=clean(f"Board report - {name}"), author="Mashura")
    doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
    return buf.getvalue()
