"""
Data access over the Django models, with the same semantics as the original store: newest first,
add-or-replace by id, per-tenant isolation (the tenant is the signed-in email, taken from the
verified session, never from the request body).
"""

from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path

from django.db import IntegrityError, transaction
from django.utils import timezone

from .lib.fmt import now_iso
from .quant.calibration import calibrate
from .models import AuditEvent, Booking, BoardSession, Company, Dismissal, LedgerEntry, MonthClose, StandingPlan, TrackedAction

SAMPLE = json.loads((Path(__file__).parent / "fixtures" / "sample.json").read_text(encoding="utf-8"))


# ---- companies -----------------------------------------------------------------
def company_get(tenant: str) -> dict | None:
    """The company's state, with the calibration learned from its scored decisions attached (derived, never stored)."""
    row = Company.objects.filter(tenant=tenant).first()
    if not row:
        return None
    return {**row.state, "calibration": calibrate(ledger_list(tenant))}


def company_save(state: dict) -> dict:
    nxt = {k: v for k, v in state.items() if k != "calibration"}
    nxt["updated_at"] = now_iso()
    Company.objects.update_or_create(tenant=state["tenant"], defaults={"state": nxt})
    return nxt


# ---- board sessions --------------------------------------------------------------
def _session_rec(row: BoardSession) -> dict:
    return {"tenant": row.tenant, "session": row.session, "events": row.events, "package": row.package, "quant_inputs": row.quant_inputs, "overrides": row.overrides}


def sessions_list(tenant: str) -> list[dict]:
    rows = BoardSession.objects.filter(tenant=tenant).only("session", "created_at")[:30]
    return sorted((r.session for r in rows), key=lambda s: s["created_at"], reverse=True)


def session_get(sid: str, tenant: str | None = None) -> dict | None:
    """Pass the tenant to enforce isolation; omit only for internal server use."""
    qs = BoardSession.objects.filter(id=sid)
    if tenant is not None:
        qs = qs.filter(tenant=tenant)
    row = qs.first()
    return _session_rec(row) if row else None


def session_create(tenant: str, session: dict) -> None:
    BoardSession.objects.create(id=session["id"], tenant=tenant, question=session["question"], status=session["status"], created_at=session["created_at"], session=session)


def session_save(rec: dict) -> None:
    s = rec["session"]
    BoardSession.objects.filter(id=s["id"]).update(status=s["status"], session=s, events=rec["events"], package=rec.get("package"), quant_inputs=rec.get("quant_inputs"), overrides=rec.get("overrides") or {}, heartbeat=timezone.now())


def session_append_event(sid: str, events: list[dict]) -> None:
    BoardSession.objects.filter(id=sid).update(events=events, heartbeat=timezone.now())


def session_touch(sid: str) -> None:
    BoardSession.objects.filter(id=sid, status="running").update(heartbeat=timezone.now())


def session_claim(sid: str) -> bool:
    """Exactly one runner per session, across processes and instances. A stale run (no heartbeat for 3 min) can be taken over."""
    with transaction.atomic():
        if BoardSession.objects.filter(id=sid, status="queued").update(status="running", heartbeat=timezone.now()):
            return True
        stale = timezone.now() - timedelta(minutes=3)
        return bool(BoardSession.objects.filter(id=sid, status="running", heartbeat__lt=stale).update(heartbeat=timezone.now()))


# ---- ledger --------------------------------------------------------------------
def ledger_list(tenant: str) -> list[dict]:
    return [r.data for r in LedgerEntry.objects.filter(tenant=tenant)]


def ledger_add(tenant: str, entry: dict) -> dict:
    with transaction.atomic():
        LedgerEntry.objects.filter(tenant=tenant, entry_id=entry["id"]).delete()
        LedgerEntry.objects.create(tenant=tenant, entry_id=entry["id"], data=entry)
    return entry


def ledger_update(tenant: str, entry_id: str, patch: dict) -> dict | None:
    row = LedgerEntry.objects.filter(tenant=tenant, entry_id=entry_id).first()
    if not row:
        return None
    row.data = {**row.data, **patch}
    row.save(update_fields=["data"])
    return row.data


def ledger_seed_sample(tenant: str) -> None:
    """The sample company starts with a history of committed decisions."""
    if LedgerEntry.objects.filter(tenant=tenant).exists():
        return
    for e in reversed(SAMPLE["ledger"]):  # stored newest first, so insert oldest first
        LedgerEntry.objects.create(tenant=tenant, entry_id=e["id"], data=e)


# ---- audit log -------------------------------------------------------------------
def audit_list(tenant: str) -> list[dict]:
    out = []
    for r in AuditEvent.objects.filter(tenant=tenant)[:500]:
        e = {"at": r.at, "actor": r.actor, "action": r.action}
        if r.detail is not None:
            e["detail"] = r.detail
        out.append(e)
    return out


def audit_log(tenant: str, action: str, detail: str | None = None) -> None:
    try:
        AuditEvent.objects.create(tenant=tenant, at=now_iso(), actor=tenant, action=action, detail=detail)
    except Exception:  # noqa: BLE001 - an audit failure must never block the user's action
        pass


# ---- tracked actions ---------------------------------------------------------------
def actions_list(tenant: str) -> list[dict]:
    return [r.data for r in TrackedAction.objects.filter(tenant=tenant)]


def actions_add_many(tenant: str, items: list[dict]) -> None:
    with transaction.atomic():
        TrackedAction.objects.filter(tenant=tenant, action_id__in=[i["id"] for i in items]).delete()
        for i in reversed(items):  # keep the given order at the top of the newest-first list
            TrackedAction.objects.create(tenant=tenant, action_id=i["id"], data=i)


def actions_update(tenant: str, action_id: str, patch: dict) -> dict | None:
    row = TrackedAction.objects.filter(tenant=tenant, action_id=action_id).first()
    if not row:
        return None
    data = {**row.data, **patch, "updated_at": now_iso()}
    if "assignee" in patch and patch["assignee"] is None:
        data.pop("assignee", None)
    row.data = data
    row.save(update_fields=["data"])
    return data


def actions_set_many(tenant: str, ids: list[str], status: str) -> None:
    at = now_iso()
    for row in TrackedAction.objects.filter(tenant=tenant, action_id__in=ids):
        row.data = {**row.data, "status": status, "updated_at": at}
        row.save(update_fields=["data"])


# ---- monthly closes ---------------------------------------------------------------
def closes_list(tenant: str) -> list[dict]:
    return [r.data for r in MonthClose.objects.filter(tenant=tenant)[:36]]


def closes_save(tenant: str, c: dict) -> dict:
    MonthClose.objects.update_or_create(tenant=tenant, period=c["period"], defaults={"data": c})
    return c


# ---- dismissed recommendations ----------------------------------------------------------
def dismissals_list(tenant: str) -> list[dict]:
    return [r.data for r in Dismissal.objects.filter(tenant=tenant)[:100]]


def dismissals_add(tenant: str, d: dict) -> None:
    with transaction.atomic():
        Dismissal.objects.filter(tenant=tenant, key=d["key"]).delete()
        Dismissal.objects.create(tenant=tenant, key=d["key"], data=d)


# ---- standing plan -----------------------------------------------------------------
def plan_get(tenant: str) -> dict | None:
    row = StandingPlan.objects.filter(tenant=tenant).first()
    return row.data if row else None


def plan_save(tenant: str, plan: dict) -> dict:
    nxt = {**plan, "updated_at": now_iso()}
    StandingPlan.objects.update_or_create(tenant=tenant, defaults={"data": nxt})
    return nxt


# ---- demo bookings -----------------------------------------------------------
def bookings_list() -> list[dict]:
    return [b.as_dict() for b in Booking.objects.all()]


def booking_add(b: dict) -> dict | None:
    """None when the slot is already taken (the database's unique constraint decides, race-free)."""
    try:
        with transaction.atomic():
            row = Booking.objects.create(**b)
    except IntegrityError:
        return None
    return row.as_dict()


def booking_cancel(bid: str) -> dict | None:
    row = Booking.objects.filter(id=bid).first()
    if not row:
        return None
    row.status = "cancelled"
    row.save(update_fields=["status"])
    return row.as_dict()
