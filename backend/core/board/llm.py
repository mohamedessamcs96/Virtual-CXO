"""
Provider for the board's advisors (Gemini).

The LLM only writes words: proposals, debate, challenge, rationale. Every number comes from the
optimisation and simulation layer (HiGHS MILP, Monte Carlo, groundedness checker), never from here.
Every call returns JSON validated against the agent's pydantic schema.
"""

from __future__ import annotations

import json
import logging
import os
import re
import threading
import time

import requests
from pydantic import BaseModel, ValidationError

log = logging.getLogger("mashura")

GEMINI_DEFAULT = "gemini-3.6-flash"
GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/models"


def backend_disabled() -> bool:
    """NO_BACKEND=<any value> switches the AI off: advisor text is scripted, everything else runs."""
    v = os.environ.get("NO_BACKEND", "").strip().lower()
    return v not in ("", "0", "false")


def llm_enabled() -> bool:
    return not backend_disabled() and bool(os.environ.get("GEMINI_API_KEY"))


def scripted_reason() -> str | None:
    """Why advisor text is scripted, for the UI. None when the AI is live."""
    if backend_disabled():
        return "NO_BACKEND is set"
    if not os.environ.get("GEMINI_API_KEY"):
        return "no GEMINI_API_KEY is set"
    return None


def model_name() -> str:
    return os.environ.get("GEMINI_MODEL") or GEMINI_DEFAULT


class AgentError(Exception):
    def __init__(self, message: str, retryable: bool, retry_after_ms: int = 0):
        super().__init__(message)
        self.retryable = retryable
        self.retry_after_ms = retry_after_ms


def _inline_refs(schema: dict) -> dict:
    """pydantic emits $defs/$ref; inline them and drop titles so Gemini gets one plain schema."""
    defs = schema.get("$defs", {})

    def walk(node):
        if isinstance(node, list):
            return [walk(x) for x in node]
        if isinstance(node, dict):
            if "$ref" in node:
                target = defs[node["$ref"].split("/")[-1]]
                merged = {**target, **{k: v for k, v in node.items() if k != "$ref"}}
                return walk(merged)
            return {k: walk(v) for k, v in node.items() if k not in ("$defs", "title")}
        return node

    return walk(schema)


def gemini_schema(model: type[BaseModel]) -> dict:
    return _inline_refs(model.model_json_schema())


# When Google says the quota is spent for hours (e.g. the free tier's daily cap), stop calling until
# then: each session falls back to scripted text at once instead of burning time on failing calls.
_quota_blocked_until = 0.0
_quota_lock = threading.Lock()


def _retry_delay_ms(body: dict) -> int:
    """Google's wait hint: RetryInfo.retryDelay ("37s") or 'Please retry in 9h22m13.3s.' in the message."""
    err = body.get("error") or {}
    for d in err.get("details") or []:
        if d.get("retryDelay"):
            return int(float(str(d["retryDelay"]).rstrip("s")) * 1000)
    m = re.search(r"retry in ((?:\d+h)?(?:\d+m)?(?:[\d.]+s)?)", err.get("message") or "", re.I)
    if not m:
        return 0
    s = m.group(1)

    def part(u):
        x = re.search(rf"([\d.]+){u}", s)
        return float(x.group(1)) if x else 0.0

    return int((part("h") * 3600 + part("m") * 60 + part("s")) * 1000)


def call_structured(*, system: str, user: str, schema: type[BaseModel], effort: str = "low", max_tokens: int = 8000) -> dict:
    """One Gemini call. Returns {"data": dict, "usage": {...}, "model": str} or raises AgentError."""
    global _quota_blocked_until
    with _quota_lock:
        blocked = _quota_blocked_until
    if time.time() < blocked:
        mins = int((blocked - time.time()) / 60) + 1
        raise AgentError(f"Gemini quota exhausted; retrying in about {mins} min.", False)
    model = model_name()
    try:
        res = requests.post(
            f"{GEMINI_BASE}/{model}:generateContent",
            headers={"Content-Type": "application/json", "x-goog-api-key": os.environ.get("GEMINI_API_KEY", "")},
            timeout=120,
            data=json.dumps(
                {
                    "systemInstruction": {"parts": [{"text": system}]},
                    "contents": [{"role": "user", "parts": [{"text": user}]}],
                    "generationConfig": {
                        "responseMimeType": "application/json",
                        "responseJsonSchema": gemini_schema(schema),
                        "maxOutputTokens": max_tokens,
                        "thinkingConfig": {"thinkingLevel": effort},
                    },
                }
            ),
        )
    except requests.RequestException as e:
        raise AgentError(f"Gemini request failed: {e}", True) from e

    try:
        body = res.json()
    except ValueError:
        body = {}
    if not res.ok:
        msg = (body.get("error") or {}).get("message") or res.reason
        if res.status_code in (401, 403):
            raise AgentError("Invalid Gemini credentials. Check GEMINI_API_KEY.", False)
        if res.status_code == 429:
            wait = _retry_delay_ms(body)
            if wait > 30_000:
                with _quota_lock:
                    _quota_blocked_until = time.time() + wait / 1000
                limit = re.search(r"limit: \d+[^.]*", msg)
                raise AgentError(f"Gemini quota exhausted ({limit.group(0) if limit else 'rate limit'}).", False)
            raise AgentError("Rate limited by the Gemini API.", True, max(wait, 2_000))
        if res.status_code == 503:
            raise AgentError("Gemini is overloaded right now.", True, 3_000)
        if res.status_code in (400, 404):
            raise AgentError(f"Bad request: {msg}", False)
        raise AgentError(f"Gemini API error {res.status_code}: {msg}", True)

    if (body.get("promptFeedback") or {}).get("blockReason"):
        raise AgentError(f"The model declined this request ({body['promptFeedback']['blockReason']}).", False)
    cand = (body.get("candidates") or [{}])[0]
    finish = cand.get("finishReason")
    if finish == "MAX_TOKENS":
        raise AgentError("Response truncated at max tokens.", True)
    if finish in ("SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"):
        raise AgentError(f"The model declined this request ({finish}).", False)

    text = "".join(p.get("text", "") for p in (cand.get("content") or {}).get("parts", []) if not p.get("thought") and p.get("text"))
    try:
        raw = json.loads(text)
    except ValueError as e:
        raise AgentError("Response was not valid JSON.", True) from e
    try:
        data = schema.model_validate(raw).model_dump()
    except ValidationError as e:
        raise AgentError("Response did not match the output schema.", True) from e

    u = body.get("usageMetadata") or {}
    return {
        "data": data,
        "usage": {"input_tokens": u.get("promptTokenCount", 0), "output_tokens": u.get("candidatesTokenCount", 0) + u.get("thoughtsTokenCount", 0), "cache_read_input_tokens": u.get("cachedContentTokenCount", 0)},
        "model": body.get("modelVersion") or model,
    }
