"""
SSE stream of board-session events. Replays stored events, then follows the session by reading
the database (the runner persists every event as it happens, from whichever process runs it).
If nobody has started the session yet, this request starts it, so it also works on serverless
hosts where background work stops after a response is sent.
"""

from __future__ import annotations

import json
import threading
import time

from django.db import close_old_connections, connection
from django.http import StreamingHttpResponse
from django.views.decorators.http import require_GET

from .. import store
from ..auth import read_session
from ..board.orchestrator import run_session
from .common import json_response

TERMINAL = {"package.ready", "session.abstained", "error"}
DONE = {"complete", "abstained", "error"}


@require_GET
def board_stream(request, sid: str):
    auth = read_session(request)
    if not auth:
        return json_response({"error": "unauthorized"}, 401)
    try:
        rec = store.session_get(sid, auth["email"])
    except Exception:  # noqa: BLE001
        rec = None
    if not rec:
        return json_response({"error": "session_not_found"}, 404)

    def events():
        last_seq = 0
        last_beat = time.time()
        runner = None
        if rec["session"]["status"] == "queued":
            runner = threading.Thread(target=run_session, args=(sid,), daemon=True)
            runner.start()
        if rec["session"]["status"] == "error" and not any(e["type"] == "error" for e in rec["events"]):
            err = {"type": "error", "session_id": sid, "phase": "package", "seq": 1, "payload": {"message": "This session was interrupted. Start it again from the Decision Room."}}
            yield f"id: 1\nevent: error\ndata: {json.dumps(err)}\n\n"
            yield "event: end\ndata: {}\n\n"
            return
        deadline = time.time() + 290
        try:
            current = rec
            while time.time() < deadline:
                for e in current["events"]:
                    if e["seq"] <= last_seq:
                        continue
                    last_seq = e["seq"]
                    yield f"id: {e['seq']}\nevent: {e['type']}\ndata: {json.dumps(e, ensure_ascii=False)}\n\n"
                    if e["type"] in TERMINAL:
                        yield "event: end\ndata: {}\n\n"
                        return
                if current["session"]["status"] in DONE and not (runner and runner.is_alive()):
                    break
                if time.time() - last_beat > 15:
                    last_beat = time.time()
                    yield ": keep-alive\n\n"
                time.sleep(0.6)
                close_old_connections()
                current = store.session_get(sid) or current
            yield "event: end\ndata: {}\n\n"
        finally:
            connection.close()

    res = StreamingHttpResponse(events(), content_type="text/event-stream; charset=utf-8")
    res["Cache-Control"] = "no-cache, no-transform"
    res["X-Accel-Buffering"] = "no"
    return res
