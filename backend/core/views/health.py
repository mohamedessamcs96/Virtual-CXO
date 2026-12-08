"""Load-balancer health check: the process is up and the database answers."""

import subprocess
from pathlib import Path

from django.conf import settings
from django.db import connection
from django.http import JsonResponse


def _commit() -> str | None:
    """The commit this process loaded, read once at start-up: after a reload it changes, so deploys can be verified."""
    try:
        r = subprocess.run(["git", "rev-parse", "HEAD"], cwd=Path(settings.BASE_DIR).parent, capture_output=True, text=True, timeout=5)
        return (r.stdout.strip()[:12] or None) if r.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


COMMIT = _commit()


def health(request):
    try:
        with connection.cursor() as cur:
            cur.execute("SELECT 1")
            cur.fetchone()
    except Exception:  # noqa: BLE001 — any database failure means "not ready"
        return JsonResponse({"ok": False, "database": "unreachable"}, status=503)
    return JsonResponse({"ok": True, "commit": COMMIT})
