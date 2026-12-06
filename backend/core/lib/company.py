"""
The company's own state, entered at onboarding (structured interview + manual monthly close).
Everything the product shows is derived from it. Same shape as the frontend's CompanyState.
"""

from datetime import datetime, timezone

from .fmt import add_months, iso_from_ms, jround, period_of


def complete(m: dict) -> bool:
    return all(m.get(k) is not None for k in ("revenue", "direct_cost", "opex", "cash"))


def last12_periods(now: datetime | None = None) -> list[str]:
    now = now or datetime.now(timezone.utc)
    return [period_of(*add_months(now.year, now.month, -i)) for i in range(12, 0, -1)]


def empty_company(tenant: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    return {
        "tenant": tenant,
        "status": "draft",
        "step": 0,
        "updated_at": iso_from_ms(now.timestamp() * 1000),
        "profile": {"name": "", "industry": "", "size_band": "", "country": "Egypt", "currency": "EGP", "fiscal_start": "January"},
        "objective": {"objective": "gross_profit_12m", "cash_floor": None, "max_headcount": None, "no_borrowing": False, "revenue_plan_monthly": None},
        "months": [{"period": p, "revenue": None, "direct_cost": None, "opex": None, "cash": None} for p in last12_periods(now)],
        "commercial": {k: None for k in ("spend_meta", "spend_google", "spend_outbound", "leads_per_month", "sales_reps", "rep_cost", "win_rate_pct", "headcount", "pipeline_coverage", "utilization_pct", "top_client_share_pct")},
    }


def sample_company(tenant: str, now: datetime | None = None) -> dict:
    """A complete sample company (fictional), used by the product tour."""
    now = now or datetime.now(timezone.utc)
    rev = [4.12, 4.05, 4.31, 4.48, 4.39, 4.62, 4.71, 4.55, 4.88, 4.97, 5.04, 4.82]
    dc = [2.6, 2.55, 2.68, 2.74, 2.73, 2.86, 2.9, 2.84, 3.0, 3.06, 3.1, 2.98]
    cash = [12.9, 12.4, 12.1, 11.9, 11.5, 11.2, 10.9, 10.6, 10.4, 10.2, 9.95, 9.62]
    # The sample's books end one month short, so last month's close is waiting on the Dashboard in a demo.
    y, m = add_months(now.year, now.month, -1)
    periods = last12_periods(datetime(y, m, 15, tzinfo=timezone.utc))
    months = []
    for i, p in enumerate(periods):
        prev = 13.2 if i == 0 else cash[i - 1]
        opex = rev[i] - dc[i] - (cash[i] - prev)
        months.append({"period": p, "revenue": rev[i] * 1e6, "direct_cost": dc[i] * 1e6, "opex": jround(opex * 1e4) * 100, "cash": cash[i] * 1e6})
    c = empty_company(tenant, now)
    c.update(
        {
            "status": "confirmed",
            "step": 5,
            "confirmed_at": iso_from_ms(now.timestamp() * 1000),
            "profile": {"name": "Nile Digital Studio", "industry": "Professional services / agency", "size_band": "20–49", "country": "Egypt", "currency": "EGP", "fiscal_start": "January", "revenue_band": "50–150M"},
            "business": {"pricing_model": "Retainer", "collection_days": "60 days", "growth_stage": "Scaling", "seasonality": "Steady all year", "constraints": ["Sales pipeline is thin", "Delivery capacity is stretched"]},
            "objective": {"objective": "gross_profit_12m", "cash_floor": 2_500_000, "max_headcount": 55, "no_borrowing": True, "revenue_plan_monthly": 5_100_000},
            "months": months,
            "commercial": {"spend_meta": 150_000, "spend_google": 85_000, "spend_outbound": 60_000, "leads_per_month": 118, "sales_reps": 4, "rep_cost": 38_000, "win_rate_pct": 21.5, "headcount": 46, "pipeline_coverage": 2.6, "utilization_pct": 63.8, "top_client_share_pct": 27.4},
        }
    )
    return c


def missing_required(c: dict) -> list[str]:
    """Required fields for the board to run (minimum data set, budget allocation class)."""
    out = []
    com = c["commercial"]
    if not c["profile"]["name"].strip():
        out.append("Company name")
    if not c["profile"]["industry"]:
        out.append("Industry")
    if c["objective"].get("cash_floor") is None:
        out.append("Cash floor")
    filled = sum(1 for m in c["months"] if complete(m))
    if filled < 6:
        out.append(f"At least 6 complete months of financials (have {filled})")
    if com.get("spend_meta") is None and com.get("spend_google") is None and com.get("spend_outbound") is None:
        out.append("Marketing spend by channel")
    if com.get("sales_reps") is None:
        out.append("Number of sales reps")
    return out


# Consumer-facing sectors (mirrors INDUSTRY_INFO kind "consumer" in src/lib/company.ts). They have no
# billable utilization or key-client concentration, so those decision classes don't apply to them.
CONSUMER_INDUSTRIES = {"Restaurants & cafés", "Retail", "E-commerce", "Clinics & healthcare", "Education & training", "Tourism & hospitality"}


def is_consumer(c: dict) -> bool:
    return (c.get("profile") or {}).get("industry") in CONSUMER_INDUSTRIES


def monthly_revenue(c: dict) -> float:
    """Average monthly revenue over the last 3 complete months (currency units)."""
    last3 = [m for m in c.get("months") or [] if complete(m)][-3:]
    return sum(m["revenue"] for m in last3) / max(1, len(last3))


def size_scale(c: dict) -> float:
    """1 for a company with 1M+ monthly revenue, smaller below it, so the model's minimum budgets and
    curve sizes fit a micro business instead of a mid-size firm."""
    return min(1.0, max(0.002, monthly_revenue(c) / 1_000_000))


def money_step(c: dict) -> float:
    """Rounding step for budgets, in currency units: 5,000 for a large company, down to 50 for a micro one."""
    spend = sum((c.get("commercial") or {}).get(k) or 0 for k in ("spend_meta", "spend_google", "spend_outbound"))
    size = max(monthly_revenue(c), spend * 5)
    for floor, step in ((1_000_000, 5_000), (200_000, 1_000), (50_000, 250), (10_000, 100)):
        if size >= floor:
            return step
    return 50
