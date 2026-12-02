"""
Agent runtime: one call per agent per phase, schema-validated. A response that fails is retried
once; after that the agent is dropped and the omission is recorded.
"""

from __future__ import annotations

import logging
import time

from .llm import AgentError, call_structured

log = logging.getLogger("mashura")

AGENT_PHASE_EFFORT = {
    "convene": "low",
    "briefing": "low",
    "proposals": "low",
    "quantification": "low",
    "debate": "low",
    "challenge": "medium",
    "arbitration": "medium",
    "package": "low",
}


def run_agent(*, agent: str, system: str, user: str, schema, effort: str, scripted, live: bool) -> dict:
    """Returns {"data", "ok", "error"?, "usage"?}. Falls back to scripted text when the model fails."""
    if not live:
        return {"data": scripted(), "ok": True}
    last_error = ""
    for attempt in range(2):
        t0 = time.time()
        try:
            r = call_structured(system=system, user=user, schema=schema, effort=effort)
            log.info("[board] %s ok in %dms (attempt %d, out %d tok)", agent, (time.time() - t0) * 1000, attempt + 1, r["usage"]["output_tokens"])
            return {"data": r["data"], "ok": True, "usage": r["usage"]}
        except AgentError as e:
            last_error = str(e)
            log.warning("[board] %s attempt %d failed after %dms: %s", agent, attempt + 1, (time.time() - t0) * 1000, last_error)
            if not e.retryable:
                break
            if attempt == 0:  # back off before the single retry; honour the provider's hint for short rate limits
                time.sleep(min(e.retry_after_ms, 20_000) / 1000 if e.retry_after_ms else 1)
        except Exception as e:  # noqa: BLE001 - a broken agent must never break the session
            last_error = str(e)
            log.warning("[board] %s attempt %d failed: %s", agent, attempt + 1, last_error)
            if attempt == 0:
                time.sleep(1)
    log.error("[board] %s failed: %s", agent, last_error)
    return {"data": scripted(), "ok": False, "error": last_error}
