"""Sign up, sign in (email + password, or the product tour), sign out, and who am I."""

from __future__ import annotations

import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.models import User
from django.db import IntegrityError, transaction
from django.utils import timezone
from django.views.decorators.http import require_GET, require_POST

from .. import store
from ..auth import EMAIL_RE, clear_session_cookie, create_session_token, is_staff, password_problem, read_session, set_session_cookie
from ..lib.company import sample_company
from ..models import LoginFailure
from .common import body_json, guarded, json_response

MAX_FAILURES = 5
LOCK_MINUTES = 15
WRONG = "Email or password is incorrect."
SAMPLE_DOMAIN = "@sample.mashura.app"
_DUMMY_HASH = make_password(secrets.token_hex(16))  # keeps timing equal when the email has no account


def _next_for(email: str) -> str:
    c = store.company_get(email)
    return "/app" if c and c.get("status") == "confirmed" else "/onboarding"


@require_POST
@guarded
def sign_up(request):
    """Create an account. The new company starts at onboarding."""
    body = body_json(request, {}) or {}
    name = str(body.get("name") or "").strip()
    email = str(body.get("email") or "").strip().lower()
    password = body.get("password") if isinstance(body.get("password"), str) else ""
    if not name:
        return json_response({"error": "invalid", "message": "Enter your name."}, 400)
    if len(name) > 80:
        return json_response({"error": "invalid", "message": "Use at most 80 characters for your name."}, 400)
    if not EMAIL_RE.match(email) or len(email) > 254:
        return json_response({"error": "invalid", "message": "Enter a valid email, like name@company.com."}, 400)
    if email.endswith(SAMPLE_DOMAIN):
        return json_response({"error": "invalid", "message": "Use your own email address."}, 400)
    problem = password_problem(password, email)
    if problem:
        return json_response({"error": "weak_password", "message": problem}, 400)

    # Sign the session first: if the server can't issue one, no account is left half-created.
    token = create_session_token(email, name)
    try:
        with transaction.atomic():
            User.objects.create(username=email, email=email, first_name=name, password=make_password(password), last_login=timezone.now())
    except IntegrityError:
        return json_response({"error": "exists", "message": "An account with this email already exists. Sign in instead."}, 409)
    res = json_response({"ok": True, "next": _next_for(email)})
    set_session_cookie(res, token)
    return res


@require_POST
@guarded
def sign_in(request):
    """Sign in with email and password, or open the product tour (a private sample company per visitor)."""
    body = body_json(request, {}) or {}
    if body.get("demo") is True:
        return _tour(request)
    email = str(body.get("email") or "").strip().lower()
    password = body.get("password") if isinstance(body.get("password"), str) else ""
    if not EMAIL_RE.match(email) or not (1 <= len(password) <= 200):
        return json_response({"error": "invalid", "message": "Enter your email and password."}, 400)

    fails = LoginFailure.objects.filter(email=email).first()
    now = timezone.now()
    if fails and fails.locked_until and fails.locked_until > now:
        mins = int((fails.locked_until - now).total_seconds() // 60) + 1
        return json_response({"error": "locked", "message": f"Too many attempts. Try again in {mins} minute{'' if mins == 1 else 's'}."}, 429)

    user = User.objects.filter(username=email).first()
    # Always run one hash so a missing account takes as long as a wrong password.
    ok = check_password(password, user.password) if user else (check_password(password, _DUMMY_HASH) and False)
    if not ok:
        count = (fails.count if fails else 0) + 1
        if count >= MAX_FAILURES:
            LoginFailure.objects.update_or_create(email=email, defaults={"count": 0, "locked_until": now + timedelta(minutes=LOCK_MINUTES)})
        else:
            LoginFailure.objects.update_or_create(email=email, defaults={"count": count, "locked_until": None})
        return json_response({"error": "invalid_credentials", "message": WRONG}, 401)

    token = create_session_token(email, user.first_name or email.split("@")[0])
    LoginFailure.objects.filter(email=email).delete()
    User.objects.filter(pk=user.pk).update(last_login=now)
    res = json_response({"ok": True, "next": _next_for(email)})
    set_session_cookie(res, token)
    return res


def _tour(request):
    # Each visitor gets their own copy of the sample company; a returning visitor resumes theirs.
    existing = request.COOKIES.get("vcxo_tour", "")
    tour_id = existing if re.fullmatch(r"[a-z0-9]{10}", existing) else secrets.token_hex(5)
    email = f"tour-{tour_id}{SAMPLE_DOMAIN}"
    token = create_session_token(email, "Guest", days=1)
    if not store.company_get(email):
        store.company_save(sample_company(email))
        store.ledger_seed_sample(email)
    res = json_response({"ok": True, "next": "/app"})
    set_session_cookie(res, token, days=1)
    res.set_cookie("vcxo_tour", tour_id, max_age=30 * 86400, path="/", httponly=True, samesite="Lax", secure=settings.SECURE_COOKIES)
    return res


@require_POST
def sign_out(request):
    res = json_response({"ok": True})
    clear_session_cookie(res)
    return res


@require_GET
@guarded
def me(request):
    """Who is signed in, for the web app's server-side guards (layouts and the route proxy)."""
    s = read_session(request)
    if not s:
        return json_response({"error": "unauthorized"}, 401)
    c = store.company_get(s["email"])
    return json_response({"email": s["email"], "name": s.get("name"), "role": s.get("role", "owner"), "staff": is_staff(s["email"]), "company": {"status": c.get("status"), "name": c["profile"].get("name")} if c else None})
