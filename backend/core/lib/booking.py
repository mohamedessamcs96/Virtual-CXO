"""
Demo scheduling rules (same as the booking page). Sales works Sunday to Thursday,
10:00–17:00 Cairo time, 30-minute demos, at least 4 hours' notice, 21 days ahead.
"""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

SALES_TZ = ZoneInfo("Africa/Cairo")
DEMO_MINUTES = 30
WORKDAYS = {6, 0, 1, 2, 3}  # Python weekday(): Sun=6, Mon=0 .. Thu=3
FIRST = (10, 0)
LAST = (16, 30)
MIN_NOTICE = timedelta(hours=4)
DAYS_AHEAD = 21

COMPANY_SIZES = ["1–9", "10–19", "20–49", "50–99", "100–200", "Over 200"]
REVENUE_BANDS = ["Under EGP 3M", "EGP 3M–10M", "EGP 10M–50M", "EGP 50M–150M", "EGP 150M–500M", "Over EGP 500M"]
ROLES = ["Owner / CEO", "Managing director", "Finance lead", "Commercial lead", "Operations lead", "Other"]


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def generate_slots(now: datetime | None = None) -> list[str]:
    now = now or datetime.now(timezone.utc)
    out: list[str] = []
    for i in range(DAYS_AHEAD):
        day = (now + timedelta(days=i)).astimezone(SALES_TZ).date()
        if day.weekday() not in WORKDAYS:
            continue
        h, m = FIRST
        while (h, m) <= LAST:
            t = datetime(day.year, day.month, day.day, h, m, tzinfo=SALES_TZ)
            if t - now >= MIN_NOTICE:
                out.append(_iso(t))
            m += DEMO_MINUTES
            h, m = h + m // 60, m % 60
    return out


def is_bookable_slot(iso: str, now: datetime | None = None) -> bool:
    return iso in generate_slots(now)
