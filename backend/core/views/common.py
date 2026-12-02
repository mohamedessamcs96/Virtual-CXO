from __future__ import annotations

import json
import logging

from django.conf import settings
from django.db import DatabaseError
from django.http import JsonResponse
from pydantic import ValidationError

from ..auth import MissingSecretError

log = logging.getLogger("mashura")


def json_response(data, status: int = 200, **kwargs) -> JsonResponse:
    return JsonResponse(data, status=status, safe=False, json_dumps_params={"ensure_ascii": False}, **kwargs)


def body_json(request, default=None):
    try:
        return json.loads(request.body or b"null") if request.body else default
    except ValueError:
        return default


def issues(e: ValidationError, limit: int = 5) -> list[dict]:
    return [{"path": list(err["loc"]), "message": err["msg"]} for err in e.errors()[:limit]]


def storage_message() -> str:
    if settings.DATABASE_MODE == "missing":
        return "This deployment has no database. Set DATABASE_URL (a Postgres connection string) in the hosting settings, run the migrations, then redeploy."
    return "We couldn't reach the database. Try again in a moment."


def guarded(fn):
    """Storage and configuration problems become a clear JSON 503, not a bare 500."""

    def wrapper(request, *args, **kwargs):
        try:
            return fn(request, *args, **kwargs)
        except MissingSecretError as e:
            return json_response({"error": "misconfigured", "message": str(e)}, 503)
        except DatabaseError:
            log.exception("[api] database error")
            return json_response({"error": "storage_unavailable", "message": storage_message()}, 503)
        except Exception:  # noqa: BLE001
            log.exception("[api] request failed")
            return json_response({"error": "server_error", "message": "Something went wrong on our side. Try again."}, 500)

    wrapper.__name__ = fn.__name__
    return wrapper
