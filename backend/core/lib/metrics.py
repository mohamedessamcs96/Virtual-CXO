"""
One definition per metric, read by every screen. Cash cover and runway are different things:
 - cash cover = cash ÷ monthly total cost (direct cost + operating expense), a liquidity ratio
 - runway     = cash ÷ monthly burn, defined only when the business loses money each month
"""


def cash_cover_months(cash: float, monthly_cost: float) -> float:
    return cash / max(1e-9, monthly_cost)


def runway_months(cash: float, monthly_burn: float) -> float | None:
    return cash / monthly_burn if monthly_burn > 0 else None


def cover_target(cash_floor: float | None, monthly_cost: float) -> float:
    """Below this many months of cost the Dashboard raises a flag."""
    return cash_floor / max(1, monthly_cost) + 3 if cash_floor else 4
