"""
Push-to-deploy for PythonAnywhere, where free accounts have no SSH.

GitHub Actions calls POST /api/deploy after CI passes. The request is signed with DEPLOY_SECRET
(HMAC-SHA256 over "<unix time>.<commit>", valid for 5 minutes), so only the workflow can trigger it.
The endpoint runs a fixed list of steps, never anything from the request:

  1. git pull --ff-only          (refuses if someone edited files on the server)
  2. pip install -r requirements (only when requirements.txt changed)
  3. manage.py migrate
  4. touch the WSGI file         (PythonAnywhere's reload)

With DEPLOY_SECRET unset the endpoint answers 404, so it doesn't exist on other hosts.
"""

from __future__ import annotations

import fcntl
import hashlib
import hmac
import os
import subprocess
import sys
import time
from pathlib import Path

from django.conf import settings
from django.views.decorators.http import require_POST

from .common import json_response

REPO = Path(settings.BASE_DIR).parent  # the git checkout: backend/ lives inside it
MAX_SKEW = 300


def _python() -> str:
    # Under uWSGI, sys.executable is the uwsgi binary; the web app's virtualenv is sys.prefix.
    for name in ("python", "python3"):
        p = Path(sys.prefix) / "bin" / name
        if p.exists():
            return str(p)
    return sys.executable


def _run(cmd: list[str], cwd: Path, timeout: int) -> dict:
    try:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout)
        out = (r.stdout + r.stderr).strip()
        return {"cmd": " ".join(cmd[-4:]), "ok": r.returncode == 0, "code": r.returncode, "output": out[-1500:]}
    except subprocess.TimeoutExpired:
        return {"cmd": " ".join(cmd[-4:]), "ok": False, "code": None, "output": f"Timed out after {timeout} s."}


def _wsgi_file(request) -> Path | None:
    explicit = os.environ.get("PA_WSGI_FILE", "").strip()
    if explicit:
        return Path(explicit)
    host = request.get_host().split(":")[0].lower()
    guess = Path("/var/www") / (host.replace(".", "_") + "_wsgi.py")
    return guess if guess.exists() else None


def _verify(request, secret: str) -> str | None:
    ts = request.headers.get("X-Deploy-Timestamp", "")
    sha = request.headers.get("X-Deploy-Commit", "")
    sig = request.headers.get("X-Deploy-Signature", "").removeprefix("sha256=")
    if not ts.isdigit() or not sig:
        return "Missing X-Deploy-Timestamp or X-Deploy-Signature header."
    if abs(time.time() - int(ts)) > MAX_SKEW:
        return f"Signature timestamp is {int(time.time()) - int(ts)} s off; it must be within {MAX_SKEW} s. Check the runner's clock or re-run the job."
    want = hmac.new(secret.encode(), f"{ts}.{sha}".encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, sig):
        return "Signature doesn't match. The DEPLOY_SECRET in GitHub and in backend/.env on PythonAnywhere must be identical."
    return None


@require_POST
def deploy(request):
    secret = os.environ.get("DEPLOY_SECRET", "").strip()
    if not secret:
        return json_response({"error": "not_found"}, 404)
    problem = _verify(request, secret)
    if problem:
        return json_response({"error": "unauthorized", "message": problem}, 401)

    lock = open(REPO / ".deploy.lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return json_response({"error": "busy", "message": "Another deploy is running. This one was skipped; the next push deploys again."}, 409)

    try:
        steps: list[dict] = []
        head = lambda: _run(["git", "rev-parse", "HEAD"], REPO, 30)["output"][:40]  # noqa: E731
        before = head()
        pull = _run(["git", "pull", "--ff-only"], REPO, 180)
        steps.append(pull)
        if not pull["ok"]:
            return json_response({"error": "pull_failed", "message": "git pull failed, so nothing was changed on the server. Usually files were edited on PythonAnywhere: run `git status` in ~/Virtual-CXO, then `git stash` or `git checkout -- <file>`.", "steps": steps}, 500)
        after = head()
        changed = _run(["git", "diff", "--name-only", before, after], REPO, 30)["output"].splitlines() if before != after else []

        backend = Path(settings.BASE_DIR)
        rel = backend.relative_to(REPO).as_posix()
        if f"{rel}/requirements.txt" in changed:
            steps.append(_run([_python(), "-m", "pip", "install", "-q", "-r", "requirements.txt"], backend, 420))
            if not steps[-1]["ok"]:
                return json_response({"error": "pip_failed", "message": "The new code is pulled but its packages didn't install, so the web app was NOT reloaded and keeps serving the old code. See the pip output below.", "steps": steps, "before": before, "after": after}, 500)

        steps.append(_run([_python(), "manage.py", "migrate", "--noinput"], backend, 300))
        if not steps[-1]["ok"]:
            return json_response({"error": "migrate_failed", "message": "Migrations failed, so the web app was NOT reloaded and keeps serving the old code. See the output below.", "steps": steps, "before": before, "after": after}, 500)

        wsgi = _wsgi_file(request)
        if wsgi is None:
            return json_response({"error": "no_wsgi_file", "message": "Code is updated, but the WSGI file wasn't found to reload the app. Set PA_WSGI_FILE in backend/.env (Web tab → WSGI configuration file shows the path), or press Reload once.", "steps": steps, "before": before, "after": after}, 500)
        wsgi.touch()
        steps.append({"cmd": f"touch {wsgi}", "ok": True, "code": 0, "output": "Reload requested."})
        return json_response({"ok": True, "before": before, "after": after, "changed": len(changed), "steps": steps})
    finally:
        fcntl.flock(lock, fcntl.LOCK_UN)
        lock.close()
