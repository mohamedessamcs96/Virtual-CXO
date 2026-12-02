"""Demo bookings: public availability and booking, staff-only list, cancel, calendar file."""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timedelta, timezone

from django.http import HttpResponse
from django.views.decorators.http import require_GET, require_http_methods

from .. import store
from ..auth import is_staff, read_session
from ..lib.booking import COMPANY_SIZES, DEMO_MINUTES, REVENUE_BANDS, ROLES, is_bookable_slot
from ..lib.fmt import now_iso
from .common import body_json, guarded, json_response

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")


def _iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _validate(body: dict) -> tuple[dict | None, dict]:
    fields: dict[str, str] = {}
    out: dict = {}

    def text(key, lo, hi, msg, required=True):
        v = body.get(key)
        if v is None and not required:
            return None
        v = str(v or "").strip()
        if len(v) < lo or len(v) > hi:
            fields[key] = msg
        return v

    slot = body.get("slot_utc")
    try:
        out["slot_utc"] = _iso(datetime.fromisoformat(str(slot).replace("Z", "+00:00")))
    except (TypeError, ValueError):
        fields["slot_utc"] = "Pick a time"
    out["name"] = text("name", 2, 120, "Enter your full name")
    email = str(body.get("email") or "").strip()
    if not EMAIL_RE.match(email) or len(email) > 200:
        fields["email"] = "Enter a valid email address"
    out["email"] = email.lower()
    out["company"] = text("company", 2, 160, "Enter your company name")
    for key, allowed in (("role", ROLES), ("company_size", COMPANY_SIZES)):
        if body.get(key) not in allowed:
            fields[key] = "Choose an option"
        out[key] = body.get(key)
    if body.get("revenue_band") is not None and body.get("revenue_band") not in REVENUE_BANDS:
        fields["revenue_band"] = "Choose an option"
    out["revenue_band"] = body.get("revenue_band")
    decision = text("decision", 0, 1000, "Keep it under 1,000 characters", required=False)
    out["decision"] = decision or None
    out["timezone"] = str(body.get("timezone") or "UTC")[:80]
    if body.get("website"):  # honeypot: real users leave it empty
        fields["website"] = "invalid"
    return (None if fields else out), fields


@require_http_methods(["GET", "POST"])
@guarded
def bookings(request):
    if request.method == "GET":
        all_ = store.bookings_list()
        if request.GET.get("view") == "all":
            s = read_session(request)
            if not s or not is_staff(s["email"]):
                return json_response({"error": "unauthorized"}, 401)
            return json_response({"bookings": sorted(all_, key=lambda b: b["slot_utc"])})
        return json_response({"taken": [b["slot_utc"] for b in all_ if b["status"] == "confirmed"]})

    data, fields = _validate(body_json(request, {}) or {})
    if data is None:
        return json_response({"error": "invalid", "fields": fields}, 400)
    if not is_bookable_slot(data["slot_utc"]):
        return json_response({"error": "slot_unavailable", "message": "That time is no longer available. Pick another slot."}, 409)
    booking = store.booking_add({**data, "id": uuid.uuid4(), "duration_min": DEMO_MINUTES, "created_at": now_iso(), "status": "confirmed"})
    if not booking:
        return json_response({"error": "slot_taken", "message": "Someone just booked that time. Pick another slot."}, 409)
    return json_response(booking, 201)


def _valid_id(bid: str) -> bool:
    try:
        uuid.UUID(bid)
        return True
    except ValueError:
        return False


@require_http_methods(["DELETE"])
@guarded
def booking_cancel(request, bid: str):
    """Cancel a booking. The id is an unguessable UUID shared only with the person who booked."""
    b = store.booking_cancel(bid) if _valid_id(bid) else None
    return json_response(b) if b else json_response({"error": "not_found"}, 404)


def _stamp(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _esc(s: str) -> str:
    return re.sub(r"[\\;,]", lambda m: "\\" + m.group(0), s).replace("\n", "\\n")


@require_GET
@guarded
def booking_ics(request, bid: str):
    b = next((x for x in store.bookings_list() if x["id"] == bid), None) if _valid_id(bid) else None
    if not b:
        return HttpResponse("Not found", status=404)
    start = datetime.fromisoformat(b["slot_utc"].replace("Z", "+00:00"))
    end = start + timedelta(minutes=b["duration_min"])
    decision = f"\nDecision to bring: {b['decision']}" if b.get("decision") else ""
    description = f"30-minute demo for {b['company']}.{decision}\nA video link will be emailed before the call."
    ics = "\r\n".join(
        [
            "BEGIN:VCALENDAR",
            "VERSION:2.0",
            "PRODID:-//Mashura//Demo//EN",
            "METHOD:PUBLISH",
            "BEGIN:VEVENT",
            f"UID:{b['id']}@mashura",
            f"DTSTAMP:{_stamp(datetime.fromisoformat(b['created_at'].replace('Z', '+00:00')))}",
            f"DTSTART:{_stamp(start)}",
            f"DTEND:{_stamp(end)}",
            f"SUMMARY:{_esc('Mashura demo')}",
            f"DESCRIPTION:{_esc(description)}",
            "STATUS:CANCELLED" if b["status"] == "cancelled" else "STATUS:CONFIRMED",
            "END:VEVENT",
            "END:VCALENDAR",
        ]
    )
    res = HttpResponse(ics, content_type="text/calendar; charset=utf-8")
    res["Content-Disposition"] = 'attachment; filename="mashura-demo.ics"'
    return res
