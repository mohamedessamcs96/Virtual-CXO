"""
Storage for companies, board sessions, the ledger, plans and demo bookings.

Document-shaped records (company state, plan, decision package) are JSON columns: the
frontend contract is JSON and these documents change shape with the product. Everything the
server filters, orders or locks on (tenant, status, period, slot) is a real column.
Accounts use Django's own User model (username = email).
"""

import uuid

from django.db import models
from django.db.models import Q


class LoginFailure(models.Model):
    email = models.CharField(max_length=254, primary_key=True)
    count = models.IntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)


class Company(models.Model):
    tenant = models.CharField(max_length=254, primary_key=True)
    state = models.JSONField()
    updated_at = models.DateTimeField(auto_now=True)


class BoardSession(models.Model):
    STATUS = [(s, s) for s in ("queued", "running", "complete", "abstained", "error")]
    id = models.CharField(max_length=40, primary_key=True)
    tenant = models.CharField(max_length=254, db_index=True)
    question = models.TextField()
    status = models.CharField(max_length=12, choices=STATUS, default="queued")
    created_at = models.CharField(max_length=32)  # ISO string, the API's own format
    session = models.JSONField()
    events = models.JSONField(default=list)
    package = models.JSONField(null=True, blank=True)
    quant_inputs = models.JSONField(null=True, blank=True)
    overrides = models.JSONField(default=dict)
    heartbeat = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-created_at"]


class LedgerEntry(models.Model):
    tenant = models.CharField(max_length=254, db_index=True)
    entry_id = models.CharField(max_length=120)
    data = models.JSONField()

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["tenant", "entry_id"], name="ledger_unique_entry")]


class TrackedAction(models.Model):
    tenant = models.CharField(max_length=254, db_index=True)
    action_id = models.CharField(max_length=160)
    data = models.JSONField()

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["tenant", "action_id"], name="action_unique_id")]


class MonthClose(models.Model):
    tenant = models.CharField(max_length=254, db_index=True)
    period = models.CharField(max_length=7)
    data = models.JSONField()

    class Meta:
        ordering = ["-period"]
        constraints = [models.UniqueConstraint(fields=["tenant", "period"], name="close_unique_period")]


class Dismissal(models.Model):
    tenant = models.CharField(max_length=254, db_index=True)
    key = models.CharField(max_length=200)
    data = models.JSONField()

    class Meta:
        ordering = ["-id"]
        constraints = [models.UniqueConstraint(fields=["tenant", "key"], name="dismissal_unique_key")]


class AuditEvent(models.Model):
    """Append-only record of decisions, overrides, edits and exports."""

    tenant = models.CharField(max_length=254, db_index=True)
    at = models.CharField(max_length=32)
    actor = models.CharField(max_length=254)
    action = models.CharField(max_length=80)
    detail = models.TextField(null=True, blank=True)

    class Meta:
        ordering = ["-id"]


class StandingPlan(models.Model):
    tenant = models.CharField(max_length=254, primary_key=True)
    data = models.JSONField()


class Booking(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4)
    slot_utc = models.CharField(max_length=32)
    duration_min = models.IntegerField()
    name = models.CharField(max_length=120)
    email = models.CharField(max_length=200)
    company = models.CharField(max_length=160)
    role = models.CharField(max_length=60)
    company_size = models.CharField(max_length=40)
    revenue_band = models.CharField(max_length=60, null=True, blank=True)
    decision = models.TextField(null=True, blank=True)
    timezone = models.CharField(max_length=80)
    created_at = models.CharField(max_length=32)
    status = models.CharField(max_length=12, default="confirmed")

    class Meta:
        # Two people can never hold the same confirmed slot, whichever server instance takes the request.
        constraints = [models.UniqueConstraint(fields=["slot_utc"], condition=Q(status="confirmed"), name="booking_one_per_slot")]

    def as_dict(self):
        d = {
            "id": str(self.id),
            "slot_utc": self.slot_utc,
            "duration_min": self.duration_min,
            "name": self.name,
            "email": self.email,
            "company": self.company,
            "role": self.role,
            "company_size": self.company_size,
            "timezone": self.timezone,
            "created_at": self.created_at,
            "status": self.status,
        }
        if self.revenue_band:
            d["revenue_band"] = self.revenue_band
        if self.decision:
            d["decision"] = self.decision
        return d
