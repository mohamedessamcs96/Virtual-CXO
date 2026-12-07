"""
Seed a test account for KhidmaMart, an early-stage home-services marketplace in Egypt
("your services at home, with one click"): customers book vetted providers (cleaning, AC,
plumbing, electrical, carpentry, pest control) and KhidmaMart keeps a commission per booking.

The figures are illustrative, not the company's books: a soft launch in Cairo a year ago, revenue
(commission) growing from EGP 8K to about 52K a month, still burning seed money, aiming for 100K.

    python manage.py seed_khidma --email you@example.com --password '…'   # creates or resets it
    python manage.py seed_khidma                                          # default email, random password

Running it again resets the company to this data (and keeps the login).
"""

from __future__ import annotations

import secrets
from datetime import datetime, timezone

from django.contrib.auth.hashers import make_password
from django.contrib.auth.models import User
from django.core.management.base import BaseCommand, CommandError

from core import store
from core.analytics import derive_snapshot
from core.auth import EMAIL_RE, password_problem
from core.lib.company import empty_company, last12_periods
from core.lib.fmt import iso_from_ms
from core.models import BoardSession, LedgerEntry, MonthClose, TrackedAction

DEFAULT_EMAIL = "ceo@khidmamart.test"

# Twelve months, oldest first, in EGP. Revenue = KhidmaMart's commission (~18% of what customers pay)
# plus a small booking fee. Direct cost = payment fees, refunds and the re-do guarantee.
# Opex = team, office, apps and tools, and the ads below. Summer (AC season) lifts bookings.
REVENUE = [8_200, 10_900, 14_300, 15_800, 19_600, 24_100, 28_900, 33_400, 36_200, 39_800, 45_100, 51_700]
DIRECT = [2_300, 2_900, 3_700, 4_000, 4_800, 5_800, 6_800, 7_700, 8_200, 8_900, 9_900, 11_200]
OPEX = [68_000, 70_500, 72_000, 74_000, 76_500, 79_000, 82_000, 84_500, 86_000, 88_000, 91_000, 93_500]
START_CASH = 2_500_000  # seed round from founders and angels, before the first month


class Command(BaseCommand):
    help = "Create (or reset) a KhidmaMart test account with a year of early-stage data."

    def add_arguments(self, parser):
        parser.add_argument("--email", default=DEFAULT_EMAIL)
        parser.add_argument("--password", default=None, help="Defaults to a random password, printed once.")
        parser.add_argument("--name", default="KhidmaMart CEO")

    def handle(self, *args, **o):
        email = o["email"].strip().lower()
        if not EMAIL_RE.match(email):
            raise CommandError(f"'{email}' isn't a valid email address. Use something like ceo@khidmamart.test.")
        password = o["password"] or secrets.token_urlsafe(9)
        problem = password_problem(password, email)
        if problem:
            raise CommandError(f"The password was rejected: {problem}")

        user, created = User.objects.get_or_create(username=email, defaults={"email": email, "first_name": o["name"]})
        if created or o["password"]:
            user.password = make_password(password)
            user.save()

        # A clean slate: drop earlier board sessions, decisions, actions and closes for this account.
        for model in (BoardSession, LedgerEntry, TrackedAction, MonthClose):
            model.objects.filter(tenant=email).delete()
        c = build(email)
        store.company_save(c)

        snap = derive_snapshot(c)
        gates = ", ".join(f"{g['id']} {g['status']}" for g in snap["data_health"]["gates"])
        self.stdout.write(self.style.SUCCESS(f"KhidmaMart is ready: {c['months'][0]['period']} to {c['months'][-1]['period']}, cash {c['months'][-1]['cash']:,.0f} EGP."))
        self.stdout.write(f"Data gates: {gates}")
        self.stdout.write(f"Sign in with: {email}")
        if created or o["password"]:
            self.stdout.write(f"Password:     {password}")
        else:
            self.stdout.write("Password:     unchanged (pass --password to set a new one)")


def build(tenant: str, now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    cash = START_CASH
    months = []
    for p, rev, dc, opex in zip(last12_periods(now), REVENUE, DIRECT, OPEX):
        cash += rev - dc - opex
        months.append({"period": p, "revenue": float(rev), "direct_cost": float(dc), "opex": float(opex), "cash": float(cash)})
    c = empty_company(tenant, now)
    c.update(
        {
            "status": "confirmed",
            "step": 5,
            "confirmed_at": iso_from_ms(now.timestamp() * 1000),
            "profile": {"name": "KhidmaMart", "industry": "E-commerce", "size_band": "1–9", "country": "Egypt", "currency": "EGP", "fiscal_start": "January", "revenue_band": "Under 3M"},
            "business": {
                "pricing_model": "Per sale",
                "collection_days": "Paid on the spot",
                "growth_stage": "Starting out",
                "seasonality": "Summer peak",
                "constraints": ["Cash is tight", "Sales pipeline is thin", "Hard to hire good people"],
            },
            "objective": {"objective": "gross_profit_12m", "cash_floor": 500_000, "max_headcount": 10, "no_borrowing": True, "revenue_plan_monthly": 100_000},
            "months": months,
            "commercial": {
                "spend_meta": 14_000,
                "spend_google": 6_000,
                "spend_outbound": 0,
                "leads_per_month": 1_100,  # app sign-ups and WhatsApp enquiries
                "sales_reps": 0,
                "rep_cost": None,
                "win_rate_pct": 22,  # enquiries that become a paid booking (~240 bookings a month)
                "headcount": 6,
                "pipeline_coverage": None,
                "utilization_pct": 45,  # share of providers' open slots that get booked
                "top_client_share_pct": 12,  # one compound-management contract
                "ad_sales_share_pct": 75,
            },
        }
    )
    return c
