"""
core-api /api/v1/*. Every endpoint is scoped to the signed-in company (tenant from the verified
session, never from the request body) and computed from that company's state.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import date, datetime, timedelta, timezone
import secrets
import threading
from typing import Literal, Optional
from urllib.parse import unquote

from django.conf import settings
from django.http import HttpResponse
from pydantic import BaseModel, Field, ValidationError, field_validator

from .. import store
from ..analytics import derive_snapshot
from ..auth import read_session
from ..board.ask import ask_agent
from ..board.llm import llm_enabled, model_name, provider, scripted_reason
from ..board.orchestrator import rerun_with_overrides, run_session
from ..lib.company import empty_company, missing_required
from ..lib.fmt import add_months, long_label, now_iso, now_ms, parse_ms, period_of, utc_now
from ..plan.engine import PlanError, add_initiative, approve_quarter, drop_initiative, generate_plan, reforecast, replan
from ..quant.calibration import stamp
from ..quant.milp import SOLVER_NAME
from ..quant.quantify import DRAWS, SEED
from ..quant.scenario import scenario_presets, simulate_scenario
from ..recommendations import build_recommendations
from ..report import build_report
from ..tracking import close_questions, derive_ledger, due_close, value_vs_cost
from .common import body_json, guarded, issues, json_response

DOMAIN_AGENTS = ("cfo", "cmo", "cso", "coo", "chro", "ctio", "cpo", "risk")

CONNECTORS = [
    {"id": "zoho_books", "name": "Zoho Books", "kind": "Accounting", "state": "planned"},
    {"id": "quickbooks", "name": "QuickBooks", "kind": "Accounting", "state": "planned"},
    {"id": "odoo", "name": "Odoo", "kind": "Accounting", "state": "planned"},
    {"id": "xero", "name": "Xero", "kind": "Accounting", "state": "planned"},
    {"id": "hubspot", "name": "HubSpot", "kind": "CRM and pipeline", "state": "planned"},
    {"id": "meta_ads", "name": "Meta Ads", "kind": "Ad spend", "state": "planned"},
    {"id": "google_ads", "name": "Google Ads", "kind": "Ad spend", "state": "planned"},
    {"id": "google_sheets", "name": "Google Sheets", "kind": "Spreadsheets", "state": "planned"},
]

# ---- request schemas ---------------------------------------------------------------

Num = Optional[float]


class CreateSession(BaseModel):
    question: str = Field(min_length=8, max_length=500)
    horizon_months: int = Field(default=12, ge=3, le=24)
    depth: Literal["standard", "deep"] = "standard"
    participants: list[Literal["cfo", "cmo", "cso", "coo", "chro", "ctio", "cpo", "risk"]] = Field(min_length=1, max_length=8)
    # Figures entered for this question only (a branch's set-up cost, a product's price...). kind: location | pricing
    inputs: Optional[dict[str, float | str | None]] = None

    @field_validator("question", mode="before")
    @classmethod
    def strip(cls, v):
        return v.strip() if isinstance(v, str) else v


class Profile(BaseModel):
    name: str = Field(max_length=160)
    industry: str = Field(max_length=80)
    size_band: str = Field(max_length=40)
    country: str = Field(max_length=60)
    currency: str = Field(max_length=8)
    fiscal_start: str = Field(max_length=20)
    revenue_band: Optional[str] = Field(default=None, max_length=40)


class Settings(BaseModel):
    covenant: Optional[str] = Field(default=None, max_length=200)
    roster: Optional[dict[str, bool]] = None
    approval_threshold: Num = None
    benchmark_opt_in: Optional[bool] = None
    guided: Optional[bool] = None


class Business(BaseModel):
    pricing_model: Optional[str] = Field(default=None, max_length=40)
    collection_days: Optional[str] = Field(default=None, max_length=40)
    growth_stage: Optional[str] = Field(default=None, max_length=40)
    seasonality: Optional[str] = Field(default=None, max_length=60)
    constraints: Optional[list[str]] = Field(default=None, max_length=8)
    ruled_out: Optional[str] = Field(default=None, max_length=400)
    prefilled: Optional[list[str]] = Field(default=None, max_length=10)


class Objective(BaseModel):
    objective: Literal["gross_profit_12m", "revenue_growth", "cash_preservation"]
    cash_floor: Num
    max_headcount: Num
    no_borrowing: bool
    revenue_plan_monthly: Num


class Month(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    revenue: Num
    direct_cost: Num
    opex: Num
    cash: Num


class Commercial(BaseModel):
    spend_meta: Num
    spend_google: Num
    spend_outbound: Num
    leads_per_month: Num
    sales_reps: Num
    rep_cost: Num
    win_rate_pct: Num
    headcount: Num
    pipeline_coverage: Num
    utilization_pct: Num
    top_client_share_pct: Num
    ad_sales_share_pct: Num = None


class CompanyInput(BaseModel):
    step: Optional[int] = Field(default=None, ge=0, le=10)
    profile: Profile
    settings: Optional[Settings] = None
    business: Optional[Business] = None
    objective: Objective
    months: list[Month] = Field(min_length=1, max_length=36)
    commercial: Commercial
    confirm: Optional[bool] = None


class ActionPatch(BaseModel):
    status: Optional[Literal["todo", "doing", "done", "blocked"]] = None
    owner: Optional[str] = Field(default=None, min_length=1, max_length=80)
    due: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    assignee_name: Optional[str] = Field(default=None, max_length=80)
    assignee_email: Optional[str] = None


class CloseInput(BaseModel):
    period: str = Field(pattern=r"^\d{4}-\d{2}$")
    figures: Optional[dict[Literal["revenue", "direct_cost", "opex", "cash"], Optional[float]]] = None
    watch: Optional[dict[str, Optional[float]]] = None
    judgement: Optional[dict] = None
    skipped: Optional[bool] = None


class OutcomeInput(BaseModel):
    realized: Num = None
    use_books: Optional[bool] = None
    note: Optional[str] = Field(default=None, max_length=400)
    months_elapsed: Optional[int] = Field(default=None, ge=0, le=60)


# ---- helpers -----------------------------------------------------------------------


def _json(data, status=200):
    return json_response(data, status)


def _not_found(what="not_found"):
    return _json({"error": what}, 404)


def _unauthorized():
    return _json({"error": "unauthorized"}, 401)


def _needs_onboarding():
    return _json({"error": "onboarding_required", "message": "Complete onboarding to see your company's analytics."}, 409)


def _tenant(request) -> str | None:
    s = read_session(request)
    return s["email"] if s else None


def _actor(request) -> str:
    """Who is acting, from the verified session (never from the request body)."""
    s = read_session(request) or {}
    return str(s.get("name") or s.get("email") or "Owner")


def _confirmed_company(tenant: str) -> dict | None:
    c = store.company_get(tenant)
    return c if c and c.get("status") == "confirmed" else None


def _status():
    live = llm_enabled()
    return {
        "backend": "django",
        "llm": "live" if live else "scripted",
        "model": model_name() if live else None,
        "provider": provider(),
        "scripted_reason": scripted_reason(),
        "auth_secret": settings.HAS_AUTH_SECRET,
        "solver": SOLVER_NAME,
        "draws": DRAWS,
        "seed": SEED,
        "storage": settings.DATABASE_MODE,
    }


def _start_in_background(sid: str) -> None:
    """On a long-running server the session starts now; otherwise the stream request runs it (BOARD_RUN_IN_STREAM)."""
    if not settings.BOARD_RUN_IN_STREAM:
        threading.Thread(target=run_session, args=(sid,), daemon=True).start()


# ---- dispatch ------------------------------------------------------------------------


@guarded
def dispatch(request, path: str):
    parts = [unquote(p) for p in path.strip("/").split("/") if p]
    if request.method == "GET":
        return _get(request, parts)
    if request.method == "PUT":
        return _put(request, parts)
    if request.method == "POST":
        return _post(request, parts)
    return _json({"error": "method_not_allowed"}, 405)


def _get(request, parts):
    res = parts[0] if parts else ""
    rid = parts[1] if len(parts) > 1 else None
    if res == "status":
        return _json(_status())

    tenant = _tenant(request)
    if not tenant:
        return _unauthorized()
    if res == "company":
        return _json(store.company_get(tenant) or empty_company(tenant))

    company = _confirmed_company(tenant)
    if not company:
        return _needs_onboarding()

    if res == "board-sessions":
        if not rid:
            return _json({"sessions": store.sessions_list(tenant)})
        rec = store.session_get(rid, tenant)
        return _json(rec["session"]) if rec else _not_found("session_not_found")
    if res == "decision-packages":
        rec = store.session_get(re.sub(r"^pkg-", "", rid), tenant) if rid else None
        return _json(rec["package"]) if rec and rec.get("package") else _not_found("package_not_ready")
    if res == "actions":
        return _json({"actions": store.actions_list(tenant)})
    if res == "plan":
        return _json({"plan": store.plan_get(tenant)})
    if res == "connectors":
        return _json({"connectors": CONNECTORS})
    if res == "audit":
        return _json({"events": store.audit_list(tenant)})
    if res == "scenarios":
        return _json({"presets": scenario_presets(company)}) if rid == "presets" else _not_found()
    if res == "export":
        store.audit_log(tenant, "export", "Full tenant export")
        packages = [r["package"] for r in (store.session_get(s["id"], tenant) for s in store.sessions_list(tenant)) if r and r.get("package")]
        payload = {"exported_at": now_iso(), "company": company, "ledger": store.ledger_list(tenant), "actions": store.actions_list(tenant), "decision_packages": packages, "audit_log": store.audit_list(tenant)}
        resp = HttpResponse(json.dumps(payload, indent=2, ensure_ascii=False), content_type="application/json")
        resp["Content-Disposition"] = f'attachment; filename="mashura-export-{now_iso()[:10]}.json"'
        return resp

    if res == "report":
        store.audit_log(tenant, "report", "Board report (PDF)")
        try:
            pdf = build_report(tenant, company)
        except Exception as e:  # noqa: BLE001
            logging.getLogger("mashura.report").exception("[report] %s failed", tenant)
            return _json({"error": "report_failed", "message": f"The board report couldn't be built from your current numbers ({type(e).__name__} while laying out a section). Your data is safe and the dashboard still works. The problem has been logged; try again after your next update, or tell us so we can fix it."}, 500)
        resp = HttpResponse(pdf, content_type="application/pdf")
        slug = re.sub(r"[^A-Za-z0-9]+", "-", company["profile"].get("name") or "company").strip("-").lower() or "company"
        resp["Content-Disposition"] = f'attachment; filename="mashura-board-report-{slug}-{now_iso()[:10]}.pdf"'
        resp["Cache-Control"] = "no-store"
        return resp

    snap = derive_snapshot(company)
    if res == "firm-state":
        return _json({"tenant": snap["tenant"], "snapshot_version": snap["snapshot_version"], "snapshot_at": snap["snapshot_at"]})
    if res == "kpis":
        return _json({"snapshot_version": snap["snapshot_version"], "kpis": snap["kpis"], "risk_flags": snap["risk_flags"]})
    if res == "driver-tree":
        return _json({"snapshot_version": snap["snapshot_version"], "root": snap["driver_tree"]})
    if res == "levers":
        return _json({"levers": snap["levers"]})
    if res == "alerts":
        return _json({"items": snap["alerts"]})
    if res == "data-health":
        return _json(snap["data_health"])
    if res == "decisions":
        entries, acts, cl = store.ledger_list(tenant), store.actions_list(tenant), store.closes_list(tenant)
        derived = derive_ledger(entries, acts, cl, company)
        return _json({"entries": derived, **value_vs_cost(derived, company)})
    if res == "close":
        entries, acts, cl = store.ledger_list(tenant), store.actions_list(tenant), store.closes_list(tenant)
        period = due_close(company, cl)
        filled = [m for m in company["months"] if m.get("revenue") is not None]
        last_close = next((c for c in cl if c.get("complete") or c.get("skipped")), None)
        draft = next((c for c in cl if c["period"] == period), None) if period else None
        # How far behind the books are, and which month lifts the board's freshness block (newest month at most 2 months old).
        now = utc_now()
        last_ended = period_of(*add_months(now.year, now.month, -1))
        behind, p = [], period
        while p and p <= last_ended and len(behind) < 24:
            behind.append(p)
            y, m = (int(x) for x in p.split("-"))
            p = period_of(*add_months(y, m, 1))
        unblock = period_of(*add_months(now.year, now.month, -2))
        catch_up = {"months": [long_label(x) for x in behind], "board_blocked": bool(filled) and filled[-1]["period"] < unblock, "unblocks_at": long_label(unblock)}
        return _json({"catch_up": catch_up, "due": {"period": period, "label": long_label(period)} if period else None, "draft": draft, "prefill": filled[-1] if filled else None, "last_close": last_close, **close_questions(company, entries, acts, cl)})
    if res == "recommendations":
        plan = store.plan_get(tenant)
        in_plan = {i["key"] for i in (plan or {}).get("initiatives", []) if i["status"] not in ("dropped", "reversed")}
        return _json(build_recommendations(company, store.dismissals_list(tenant), in_plan))
    return _not_found()


def _save_company(request, tenant):
    try:
        data = CompanyInput.model_validate(body_json(request))
    except ValidationError as e:
        return _json({"error": "invalid", "issues": issues(e)}, 400)
    d = data.model_dump(exclude_none=False)
    confirm = d.pop("confirm", None)
    for key in ("settings", "business"):
        if d.get(key) is None:
            d.pop(key, None)
        else:
            d[key] = {k: v for k, v in d[key].items() if v is not None}
    existing = store.company_get(tenant) or empty_company(tenant)
    nxt = {**existing, **{k: v for k, v in d.items() if k != "step"}, "step": d["step"] if d.get("step") is not None else existing.get("step", 0), "tenant": tenant}
    if confirm:
        missing = missing_required(nxt)
        if missing:
            return _json({"error": "incomplete", "missing": missing}, 422)
        nxt["status"] = "confirmed"
        nxt["confirmed_at"] = now_iso()
        store.audit_log(tenant, "company.confirmed")
    return _json(store.company_save(nxt))


def _put(request, parts):
    tenant = _tenant(request)
    if not tenant:
        return _unauthorized()
    if parts and parts[0] == "company":
        return _save_company(request, tenant)
    return _not_found()


PLAN_ADD_MESSAGES = {
    "already_in_plan": "That initiative is already in the plan.",
    "conflict": "The plan already has an initiative that does the same job (for example, a different number of hires).",
    "all_locked": "Every quarter is locked. Reopen one by exception first.",
    "no_room_for_prerequisite": "It needs a test first and there is only one open quarter left.",
    "unknown": "That recommendation can't be added to the plan.",
}


def _post_plan(tenant, company, parts, body, actor):
    pid = parts[1] if len(parts) > 1 else None
    cur = store.plan_get(tenant)

    def log(kind, text):
        return {"at": now_iso(), "kind": kind, "text": text}

    if pid == "add":
        key = str(body.get("key") or "")
        base = cur or generate_plan(company)
        try:
            already = any(i["key"] == key and i["status"] == "planned" for i in base["initiatives"])
            nxt = store.plan_save(tenant, base if already else add_initiative(company, base, key))
        except PlanError as e:
            return _json({"error": e.code, "message": PLAN_ADD_MESSAGES.get(e.code, "Couldn't add it to the plan.")}, 409)
        store.audit_log(tenant, "plan.initiative_added", key)
        return _json(nxt)
    if pid == "generate":
        if cur and any(q["status"] != "proposed" for q in cur["quarters"]):
            return _json({"error": "plan_in_progress", "message": "A quarter is already locked. Use re-plan to change the quarters that are still open."}, 409)
        plan = store.plan_save(tenant, generate_plan(company))
        store.audit_log(tenant, "plan.generated", plan["id"])
        return _json(plan, 201)
    if not cur:
        return _not_found("plan_not_found")
    if pid == "reforecast":
        return _json(store.plan_save(tenant, reforecast(company, cur)))
    if pid == "replan":
        try:
            nxt = store.plan_save(tenant, replan(company, cur))
        except PlanError:
            return _json({"error": "all_locked", "message": "Every quarter is locked. Reopen one by recording an exception first."}, 409)
        store.audit_log(tenant, "plan.replanned")
        return _json(nxt)
    if pid == "quarters":
        try:
            qs = int(parts[2])
        except (IndexError, ValueError):
            return _not_found()
        action = parts[3] if len(parts) > 3 else None
        quarter = next((x for x in cur["quarters"] if x["q"] == qs), None)
        if not quarter:
            return _not_found()
        if action == "approve":
            if quarter["status"] != "proposed":
                return _json({"error": "already_locked"}, 409)
            done = approve_quarter(cur, qs, approver=actor, calibration=(store.company_get(tenant) or {}).get("calibration"))
            store.actions_add_many(tenant, done["actions"])
            for e in done["ledger"]:
                store.ledger_add(tenant, e)
            store.audit_log(tenant, "plan.quarter_approved", f"Q{qs}")
            return _json(store.plan_save(tenant, done["plan"]))
        if action == "reopen":
            reason = str(body.get("reason") or "").strip()[:300]
            if len(reason) < 8:
                return _json({"error": "reason_required", "message": "A locked quarter reopens only with a recorded reason."}, 400)
            if quarter["status"] == "proposed":
                return _json({"error": "not_locked"}, 409)
            store.audit_log(tenant, "plan.exception", f"Q{qs}: {reason}")
            return _json(store.plan_save(tenant, {**cur, "quarters": [{**x, "status": "proposed"} if x["q"] == qs else x for x in cur["quarters"]], "initiatives": [{**i, "status": "planned"} if i["quarter"] == qs and i["status"] == "approved" else i for i in cur["initiatives"]], "changelog": [log("exception", f"Q{qs} reopened by exception: {reason}")] + cur["changelog"]}))
        return _not_found()
    if pid == "initiatives":
        ini = next((i for i in cur["initiatives"] if len(parts) > 2 and i["id"] == parts[2]), None)
        if not ini:
            return _not_found()
        sub = parts[3] if len(parts) > 3 else None
        if sub == "drop":
            try:
                nxt = store.plan_save(tenant, drop_initiative(company, cur, ini["id"], str(body.get("reason") or "")[:200]))
            except PlanError:
                return _json({"error": "locked", "message": "This quarter is locked. Reopen it by exception before dropping an initiative."}, 409)
            store.audit_log(tenant, "plan.initiative_dropped", ini["id"])
            return _json(nxt)
        if sub == "variance":
            note = str(body.get("note") or "").strip()[:300]
            if len(note) < 4:
                return _json({"error": "note_required"}, 400)
            nxt = {**cur, "initiatives": [{**i, "status": "at_risk"} if i["id"] == ini["id"] else i for i in cur["initiatives"]], "changelog": [log("variance", f'Variance on "{ini["title"]}": {note}. The board re-convenes on this initiative only; the rest of the plan is untouched.')] + cur["changelog"]}
            store.plan_save(tenant, nxt)
            return _json({"plan": nxt, "question": f'The "{ini["title"]}" initiative is off track: {note}. Should we hold it, adjust it or revert it?'})
        # edit the attribution method or the causal assumption behind a soft initiative
        method = body.get("attribution_method")
        value = body.get("assumption_value")
        changed = ""
        updated = dict(ini)
        if method in ("geo_holdout", "before_after", "none"):
            changed += f"attribution set to {method.replace('_', ' ', 1)}; "
            updated["attribution"] = {**ini["attribution"], "method": method}
        if ini.get("assumption") and isinstance(value, (int, float)) and not isinstance(value, bool):
            a = ini["assumption"]
            changed += f'assumption "{a["text"]}" set to {value:g}{a["unit"]}; '
            updated["assumption"] = {**a, "value": min(a["max"], max(a["min"], value))}
        if not changed:
            return _json({"error": "nothing_to_change"}, 400)
        store.audit_log(tenant, "plan.initiative_edited", f"{ini['id']}: {changed}")
        return _json(store.plan_save(tenant, {**cur, "initiatives": [updated if i["id"] == ini["id"] else i for i in cur["initiatives"]], "changelog": [log("edit", f'"{ini["title"]}": {changed.strip()} Run a re-forecast to see the effect on the estimates.')] + cur["changelog"]}))
    return _not_found()


def _clean_inputs(raw: dict) -> dict:
    out: dict = {}
    for k, v in list(raw.items())[:20]:
        if k == "kind" and v in ("location", "pricing"):
            out[k] = v
        elif isinstance(v, (int, float)) and v >= 0 and k.replace("_", "").isalpha() and len(k) <= 40:
            out[k] = float(v)
    return out


def _post(request, parts):
    res = parts[0] if parts else ""
    rid = parts[1] if len(parts) > 1 else ""
    sub = parts[2] if len(parts) > 2 else None
    tenant = _tenant(request)
    if not tenant:
        return _unauthorized()
    if res == "company":
        return _save_company(request, tenant)
    company = _confirmed_company(tenant)
    if not company:
        return _needs_onboarding()
    body = body_json(request, {}) or {}
    if not isinstance(body, dict):
        body = {}

    if res == "plan":
        return _post_plan(tenant, company, parts, body, _actor(request))

    if res == "board-sessions":
        try:
            d = CreateSession.model_validate(body)
        except ValidationError as e:
            return _json({"error": "invalid_request", "issues": issues(e, 20)}, 400)
        # Executives switched off in Settings › Board roster never join a session.
        roster = (company.get("settings") or {}).get("roster") or {}
        allowed = [x for x in d.participants if roster.get(x, True)]
        if not allowed:
            return _json({"error": "roster_empty", "message": "Every executive you picked is switched off in Settings › Board roster."}, 400)
        participants = allowed[:4] if d.depth == "standard" else allowed
        # Idempotent on question text within a 10-minute window
        inputs = _clean_inputs(d.inputs) if d.inputs else None
        recent = next((s for s in store.sessions_list(tenant) if s["question"] == d.question and s.get("inputs") == inputs and now_ms() - parse_ms(s["created_at"]) < 600_000 and s["status"] != "error"), None)
        if recent:
            return _json(recent)
        session = {"id": f"bs_{secrets.token_hex(4)}", "question": d.question, "horizon_months": d.horizon_months, "depth": d.depth, "participants": list(participants), "created_at": now_iso(), "status": "queued", **({"inputs": inputs} if inputs else {})}
        store.session_create(tenant, session)
        _start_in_background(session["id"])
        return _json(session, 201)

    if res == "decision-packages":
        session_id = re.sub(r"^pkg-", "", rid)
        rec = store.session_get(session_id, tenant)
        if not rec or not rec.get("package"):
            return _not_found("package_not_ready")
        if sub == "reject":
            store.audit_log(tenant, "decision.rejected", session_id)
            rec["package"]["rejected"] = {"reason": str(body.get("reason") or "")[:400], "at": now_iso()}
            store.session_save(rec)
            return _json(rec["package"])
        if sub != "assumptions":
            return _not_found()
        try:
            value = float(body.get("value"))
        except (TypeError, ValueError):
            value = None
        if not body.get("reset") and value is None:
            return _json({"error": "invalid_request", "message": "Send a number."}, 400)
        overrides = {} if body.get("reset") else {**(rec.get("overrides") or {}), str(body.get("assumption_id")): value}
        store.audit_log(tenant, "assumption.overridden", f"{session_id}: reset" if body.get("reset") else f"{session_id}: {body.get('assumption_id')} = {body.get('value')}")
        pkg = rerun_with_overrides(session_id, overrides)
        return _json(pkg) if pkg else _not_found()

    if res == "actions":
        try:
            d = ActionPatch.model_validate(body)
        except ValidationError:
            return _json({"error": "invalid_request", "message": "Nothing valid to change."}, 400)
        given = d.model_dump(exclude_none=True)
        if d.assignee_email not in (None, "") and not re.match(r"^[^\s@]+@[^\s@]+\.[^\s@]+$", d.assignee_email):
            return _json({"error": "invalid_request", "message": "Nothing valid to change."}, 400)
        if not given:
            return _json({"error": "invalid_request", "message": "Nothing valid to change."}, 400)
        patch = {}
        if d.status:
            patch["status"] = d.status
        if d.owner:
            patch["owner"] = d.owner.strip()
        if d.due:
            patch["due"] = d.due
        if d.assignee_name is not None:
            name = d.assignee_name.strip()
            patch["assignee"] = ({"name": name, **({"email": d.assignee_email} if d.assignee_email else {})}) if name else None
        a = store.actions_update(tenant, rid, patch)
        if a and (d.owner or d.due or d.assignee_name is not None):
            store.audit_log(tenant, "action.edited", f"{rid}: {', '.join(given.keys())}")
        return _json(a) if a else _not_found()

    if res == "close":
        try:
            d = CloseInput.model_validate(body)
        except ValidationError:
            return _json({"error": "invalid_request"}, 400)
        existing = next((c for c in store.closes_list(tenant) if c["period"] == d.period), None)
        figures = {"revenue": None, "direct_cost": None, "opex": None, "cash": None, **((existing or {}).get("figures") or {}), **{k: v for k, v in (d.figures or {}).items()}}
        if d.skipped:
            # "Nothing changed" means the same figures as the month before: it becomes a month on file, so the
            # Dashboard and the freshness check move forward instead of staying stuck on the old month.
            prev = [m for m in company["months"] if m["period"] < d.period and m.get("revenue") is not None]
            if prev:
                figures = {k: prev[-1].get(k) for k in ("revenue", "direct_cost", "opex", "cash")}
        complete = all(v is not None for v in figures.values())
        rec = {"period": d.period, "figures": figures, "watch": {**((existing or {}).get("watch") or {}), **(d.watch or {})}, "saved_at": now_iso(), "complete": complete}
        judgement = d.judgement or (existing or {}).get("judgement")
        if judgement:
            rec["judgement"] = {"id": str(judgement.get("id", ""))[:40], "question": str(judgement.get("question", ""))[:200], "answer": str(judgement.get("answer", ""))[:80]}
        if d.skipped is not None:
            rec["skipped"] = d.skipped
        store.closes_save(tenant, rec)
        if complete:
            # A complete close becomes a month on file: the Dashboard, forecasts and every score move with it.
            row = {"period": d.period, **figures}
            months = sorted([m for m in company["months"] if m["period"] != d.period] + [row], key=lambda m: m["period"])[-36:]
            leads = (d.watch or {}).get("leads.month")
            commercial = {**company["commercial"], "leads_per_month": leads} if leads is not None else company["commercial"]
            store.company_save({**company, "months": months, "commercial": commercial})
        store.audit_log(tenant, "close.skipped" if d.skipped else ("close.completed" if complete else "close.partial"), d.period)
        return _json(rec)

    if res == "recommendations":
        if sub != "dismiss":
            return _not_found()
        key = rid
        reason = str(body.get("reason") or "").strip()[:200] or "No reason given"
        title = str(body.get("title") or key)[:160]
        store.dismissals_add(tenant, {"key": key, "title": title, "reason": reason, "at": now_iso()})
        # The reason joins what the board already knows the CEO has ruled out.
        note = f"{title} ({reason})"
        biz = company.get("business") or {}
        ruled = f"{biz['ruled_out']}; {note}" if biz.get("ruled_out") else note
        store.company_save({**company, "business": {**biz, "ruled_out": ruled[-400:]}})
        store.audit_log(tenant, "recommendation.dismissed", f"{key}: {reason}")
        return _json({"ok": True})

    if res == "decisions":
        return _post_decision(tenant, company, rid, sub, body, _actor(request))

    if res == "scenarios":
        return _json(simulate_scenario(body.get("levers") or {}, company))

    if res == "agents":
        if sub != "ask":
            return _not_found()
        q = str(body.get("question") or "")[:1000]
        if not q.strip():
            return _json({"error": "question_required"}, 400)
        return _json(ask_agent(rid, q, company))

    return _not_found()


def _post_decision(tenant, company, rid, sub, body, actor):
    if sub == "reverse":
        # A fired reversal trigger: roll the decision back, cancel what is left to do, and record why.
        entry = next((e for e in store.ledger_list(tenant) if e["id"] == rid), None)
        if not entry:
            return _not_found()
        if entry.get("reversed"):
            return _json({"error": "already_reversed"}, 409)
        watch = entry.get("watch") or []
        w = next((x for x in watch if x.get("metric_id") == body.get("metric_id")), watch[0] if watch else None)
        note = str(body.get("note") or "")[:300]
        at = now_iso()
        open_ids = [a["id"] for a in store.actions_list(tenant) if a.get("decision_id") == rid and a["status"] != "done"]
        store.actions_set_many(tenant, open_ids, "cancelled")
        trigger = f"{w['metric']}: {w['trigger']}" if w else "Reversed by the CEO"
        store.audit_log(tenant, "decision.reversed", f"{rid}: {trigger}")
        if entry.get("initiative_id"):
            cur = store.plan_get(tenant)
            if cur:
                text = f'Reversed "{entry["title"]}": {trigger}{f". {note}" if note else ""}. {len(open_ids)} open steps were cancelled.'
                store.plan_save(tenant, {**cur, "initiatives": [{**i, "status": "reversed"} if i["id"] == entry["initiative_id"] else i for i in cur["initiatives"]], "changelog": [{"at": at, "kind": "variance", "text": text}] + cur["changelog"]})
        return _json(store.ledger_update(tenant, rid, {"reversed": {"at": at, "trigger": trigger, "note": note}}))

    if sub == "outcomes":
        try:
            d = OutcomeInput.model_validate(body)
        except ValidationError:
            return _json({"error": "invalid_request"}, 400)
        if d.realized is None and not d.use_books:
            return _json({"error": "invalid_request"}, 400)
        all_entries = store.ledger_list(tenant)
        entry = next((e for e in all_entries if e["id"] == rid), None)
        if not entry:
            return _not_found()
        r = d.realized or 0
        basis = d.note
        if d.use_books:
            # Never ask the CEO to attribute value: score from the closed months on file.
            derived = next((e for e in derive_ledger(all_entries, store.actions_list(tenant), store.closes_list(tenant), company) if e["id"] == rid), None)
            if not derived or not derived.get("score_suggestion"):
                return _json({"error": "not_measurable", "message": "Not enough closed months since this went live to score it from your books yet."}, 409)
            r = derived["score_suggestion"]["realized"]
            basis = derived["score_suggestion"]["basis"]
        pred = entry["predicted"]
        status = "outside_low" if r < pred["p10"] else ("outside_high" if r > pred["p90"] else "inside")
        store.audit_log(tenant, "outcome.recorded", f"{rid}: realized {r}")
        if rid.startswith("plan-"):
            # Completion trigger: a measured result closes the initiative and is written to the plan's changelog.
            cur = store.plan_get(tenant)
            ini = next((i for i in (cur or {}).get("initiatives", []) if i.get("ledger_id") == rid), None)
            if cur and ini:
                where = {"inside": "inside", "outside_high": "above"}.get(status, "below")
                store.plan_save(tenant, {**cur, "initiatives": [{**i, "status": "done"} if i["id"] == ini["id"] else i for i in cur["initiatives"]], "changelog": [{"at": now_iso(), "kind": "completion", "text": f'"{ini["title"]}" scored: {where} its predicted range. The assumption behind it can now be recalibrated.'}] + cur["changelog"]})
        patch = {"realized": r, "status": status, "scored_by": "books" if d.use_books else "measured", "months_elapsed": d.months_elapsed if d.months_elapsed is not None else entry.get("months_elapsed")}
        if basis is not None:
            patch["variance_note"] = basis
        return _json(store.ledger_update(tenant, rid, patch))

    if sub != "commit":
        return _not_found()
    rec = store.session_get(re.sub(r"^pkg-", "", rid), tenant)
    if not rec or not rec.get("package"):
        return _not_found("package_not_ready")
    pkg = rec["package"]
    opt = next((o for o in pkg["options"] if o["option_id"] == body.get("option_id")), pkg["options"][0])
    if not opt["feasible"]:
        when = (rec["session"].get("created_at") or "")[:10]
        reason = opt.get("infeasible_reason") or "It breaks one of your limits."
        if reason.startswith("Violates a hard constraint"):  # sessions from before reasons were specific
            reason = "It breaks one of your limits (the cash floor, outbound capacity or a hiring limit)."
        return _json({"error": "option_infeasible", "message": f"\"{opt['title']}\" can't be approved. {reason} The board checked it against the limits saved when it ran{' on ' + when if when else ''}; if you've changed them since, ask the board again so it uses the new ones."}, 409)
    if pkg.get("approved"):
        return _json({"error": "already_approved", "message": "This decision is already approved and tracked."}, 409)
    at = now_iso()
    # Planned start: steps keep their spacing but begin on the chosen day (today to 120 days out).
    shift = 0
    try:
        start = date.fromisoformat(str(body.get("planned_start") or ""))
        shift = min(120, max(0, (start - datetime.now(timezone.utc).date()).days))
    except ValueError:
        start = None

    def shifted(due: str) -> str:
        try:
            return (date.fromisoformat(due) + timedelta(days=shift)).isoformat()
        except ValueError:
            return due

    entry = {"id": f"d-{pkg['session_id']}-{opt['option_id']}", "title": opt["title"], "decision_class": pkg["decision_class"], "committed_at": at, "approver": actor, **({"planned_start": start.isoformat()} if start else {}), "predicted": opt["profit_impact"], **stamp(pkg.get("calibration"), pkg["decision_class"]), "realized": None, "status": "tracking", "months_elapsed": 0, "source": "decision", "session_id": pkg["session_id"], "watch": pkg["watch"], "attribution": "before_after"}
    # The decision becomes tracked actions with owners and dates.
    items = [{"id": f"act-{pkg['session_id']}-{i + 1}", "session_id": pkg["session_id"], "decision_id": entry["id"], "title": opt["title"], "text": st["text"], "owner": st["owner"], "due": shifted(st["due"]), "status": "todo", "created_at": at, "updated_at": at} for i, st in enumerate(pkg["steps"])]
    store.actions_add_many(tenant, items)
    store.audit_log(tenant, "decision.committed", f"{entry['id']}: {opt['title']}")
    rec["package"] = {**pkg, "approved": {"option_id": opt["option_id"], "at": at}}
    store.session_save(rec)
    return _json(store.ledger_add(tenant, entry), 201)

