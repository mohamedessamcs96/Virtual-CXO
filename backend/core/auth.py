"""
Signed-cookie sessions. Accounts are Django users (username = email) with scrypt password hashes;
this module issues and verifies the cookie (django.core.signing, HMAC with AUTH_SECRET).
Stateless, so it works on any number of server instances.
"""

from __future__ import annotations

import re

from django.conf import settings
from django.core import signing

from .lib.fmt import now_ms

COOKIE = settings.SESSION_COOKIE_NAME_APP
SALT = "mashura.session.v1"


class MissingSecretError(Exception):
    def __init__(self):
        super().__init__("The server is missing AUTH_SECRET, so it can't sign people in. Add it in the hosting settings.")


def _require_secret():
    """No built-in fallback in production: without AUTH_SECRET nobody can sign in."""
    if not settings.HAS_AUTH_SECRET and not settings.DEBUG:
        raise MissingSecretError()


def create_session_token(email: str, name: str, role: str = "owner", days: int = 7) -> str:
    _require_secret()
    return signing.dumps({"email": email, "name": name, "role": role, "exp": now_ms() + days * 86_400_000}, salt=SALT, compress=True)


def read_session(request) -> dict | None:
    token = request.COOKIES.get(COOKIE)
    if not token:
        return None
    if not settings.HAS_AUTH_SECRET and not settings.DEBUG:
        return None
    try:
        s = signing.loads(token, salt=SALT)
    except signing.BadSignature:
        return None
    return s if isinstance(s, dict) and s.get("exp", 0) > now_ms() else None


def set_session_cookie(response, token: str, days: int = 7) -> None:
    response.set_cookie(COOKIE, token, max_age=days * 86400, path="/", httponly=True, samesite="Lax", secure=settings.SECURE_COOKIES)


def clear_session_cookie(response) -> None:
    response.set_cookie(COOKIE, "", max_age=0, path="/", httponly=True, samesite="Lax", secure=settings.SECURE_COOKIES)


def is_staff(email: str | None) -> bool:
    """Staff (the Mashura team) see internal screens such as demo requests. Customers never do."""
    if not email:
        return False
    e = email.lower()
    return e in settings.STAFF_EMAILS or any(e.endswith(f"@{d}") for d in settings.STAFF_DOMAINS)


EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")
PASSWORD_MIN = 8


def password_problem(pw: str, email: str) -> str | None:
    if len(pw) < PASSWORD_MIN:
        return f"Use at least {PASSWORD_MIN} characters."
    if len(pw) > 200:
        return "Use at most 200 characters."
    low = pw.lower()
    if low == email.lower() or low == email.split("@")[0].lower():
        return "Don't use your email as your password."
    if re.fullmatch(r"(.)\1+", pw) or low in ("password", "12345678", "123456789", "qwertyui", "password1"):
        return "That password is too easy to guess."
    return None
