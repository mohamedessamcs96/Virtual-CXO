"""Formatting and time helpers that match the frontend's output exactly (en-US, UTC, ISO strings)."""

import math
import time
from datetime import datetime, timezone

MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]


def jround(x: float) -> int:
    """JavaScript Math.round: halves round up (toward +infinity), unlike Python's round()."""
    return int(math.floor(x + 0.5))


def now_ms() -> float:
    return time.time() * 1000


def iso_from_ms(ms: float) -> str:
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def now_iso() -> str:
    """Same shape as JavaScript's Date.toISOString(): 2026-12-02T10:00:00.000Z."""
    return iso_from_ms(now_ms())


def parse_ms(iso: str) -> float:
    """Date.parse for ISO strings and YYYY-MM-DD dates (UTC)."""
    s = iso.strip()
    if len(s) == 10:
        s += "T00:00:00Z"
    return datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp() * 1000


def today() -> str:
    return now_iso()[:10]


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def add_months(y: int, m: int, k: int) -> tuple[int, int]:
    """(year, month 1-12) shifted by k months."""
    idx = y * 12 + (m - 1) + k
    return idx // 12, idx % 12 + 1


def period_of(y: int, m: int) -> str:
    return f"{y}-{m:02d}"


def period_label(p: str) -> str:
    """'2026-11' → 'Nov 26'."""
    y, m = (int(x) for x in p.split("-"))
    return f"{MONTHS_SHORT[m - 1]} {y % 100:02d}"


def long_label(p: str) -> str:
    y, m = (int(x) for x in p.split("-"))
    return f"{MONTHS_LONG[m - 1]} {y}"


def fmt_int(n: float) -> str:
    return f"{jround(n):,}"


def fmt_money(n: float, currency: str = "EGP", sign: bool = False, precise: bool = False) -> str:
    """EGP 1.42M · EGP 845K · EGP 12,400"""
    a = abs(n)
    if not precise and a >= 1_000_000:
        body = f"{a / 1_000_000:.{1 if a >= 10_000_000 else 2}f}M"
    elif not precise and a >= 10_000:
        body = f"{jround(a / 1_000)}K"
    else:
        body = f"{jround(a):,}"
    s = "−" if n < 0 else ("+" if sign and n > 0 else "")
    return f"{s}{currency} {body}"


def fmt_date_short(iso: str) -> str:
    """'Dec 2' (month short, day numeric, UTC)."""
    d = datetime.fromisoformat(iso.replace("Z", "+00:00")).astimezone(timezone.utc)
    return f"{MONTHS_SHORT[d.month - 1]} {d.day}"


def fixed(x: float, digits: int) -> str:
    """Number.toFixed."""
    return f"{x:.{digits}f}"


def num_str(x: float) -> str:
    """String(number) for whole and short decimal values: 21.5 → '21.5', 4.0 → '4'."""
    if isinstance(x, bool):
        return str(x).lower()
    if float(x).is_integer():
        return str(int(x))
    return repr(float(x))
