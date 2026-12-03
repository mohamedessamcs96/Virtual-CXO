"""
Provider for the board's advisors. LLM_PROVIDER picks it:

  gemini (default)  Google Gemini over its REST API (GEMINI_API_KEY, GEMINI_MODEL).
  local             A model on our own server behind an OpenAI-compatible endpoint, by default
                    llama.cpp's llama-server running Qwen3-4B-Instruct (LOCAL_LLM_URL, LOCAL_LLM_MODEL).
                    Nothing leaves the server.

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
LOCAL_DEFAULT_URL = "http://llm:8080/v1"
LOCAL_DEFAULT_MODEL = "qwen3-4b-instruct-2507"


def backend_disabled() -> bool:
    """NO_BACKEND=<any value> switches the AI off: advisor text is scripted, everything else runs."""
    v = os.environ.get("NO_BACKEND", "").strip().lower()
    return v not in ("", "0", "false")


def provider() -> str:
    """'gemini' or 'local', from LLM_PROVIDER."""
    return "local" if os.environ.get("LLM_PROVIDER", "").strip().lower() == "local" else "gemini"


def _local_url() -> str:
    return (os.environ.get("LOCAL_LLM_URL") or LOCAL_DEFAULT_URL).rstrip("/")


def llm_enabled() -> bool:
    return not backend_disabled() and scripted_reason() is None


def scripted_reason() -> str | None:
    """Why advisor text is scripted, for the UI. None when the AI is live."""
    if backend_disabled():
        return "NO_BACKEND is set"
    if provider() == "gemini" and not os.environ.get("GEMINI_API_KEY"):
        return "no GEMINI_API_KEY is set"
    return None


def model_name() -> str:
    if provider() == "local":
        return os.environ.get("LOCAL_LLM_MODEL") or LOCAL_DEFAULT_MODEL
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
    """One model call. Returns {"data": dict, "usage": {...}, "model": str} or raises AgentError."""
    if provider() == "local":
        return _call_local(system=system, user=user, schema=schema, max_tokens=max_tokens)
    return _call_gemini(system=system, user=user, schema=schema, effort=effort, max_tokens=max_tokens)


def _validated(text: str, schema: type[BaseModel]) -> dict:
    try:
        raw = json.loads(text)
    except ValueError as e:
        raise AgentError("Response was not valid JSON.", True) from e
    try:
        return schema.model_validate(raw).model_dump()
    except ValidationError as e:
        raise AgentError("Response did not match the output schema.", True) from e


def _call_local(*, system: str, user: str, schema: type[BaseModel], max_tokens: int) -> dict:
    """OpenAI-compatible chat completion (llama-server, vLLM, ...). The JSON schema is enforced by the
    server's grammar sampler, so even a small model returns well-formed output."""
    url = _local_url()
    model = model_name()
    key = os.environ.get("LOCAL_LLM_API_KEY", "")
    timeout = float(os.environ.get("LOCAL_LLM_TIMEOUT", "600"))  # CPU inference is slow
    try:
        res = requests.post(
            f"{url}/chat/completions",
            headers={"Content-Type": "application/json", **({"Authorization": f"Bearer {key}"} if key else {})},
            timeout=timeout,
            data=json.dumps(
                {
                    "model": model,
                    "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
                    "max_tokens": min(max_tokens, int(os.environ.get("LOCAL_LLM_MAX_TOKENS", "3000"))),
                    "temperature": 0.4,
                    "response_format": {"type": "json_schema", "json_schema": {"name": schema.__name__, "strict": True, "schema": gemini_schema(schema)}},
                }
            ),
        )
    except requests.Timeout as e:
        raise AgentError(f"The local model took longer than {int(timeout)}s.", False) from e
    except requests.RequestException as e:
        raise AgentError(f"The local model at {url} is not reachable (is the llm container running?).", True, 5_000) from e

    try:
        body = res.json()
    except ValueError:
        body = {}
    if not res.ok:
        err = body.get("error")
        msg = (err.get("message") if isinstance(err, dict) else err) or res.reason
        if res.status_code == 503:  # llama-server answers 503 while it is still loading the model
            raise AgentError("The local model is still loading.", True, 10_000)
        if res.status_code in (401, 403):
            raise AgentError("The local model rejected the key. Check LOCAL_LLM_API_KEY.", False)
        if res.status_code in (400, 404):
            raise AgentError(f"Bad request to the local model: {msg}", False)
        raise AgentError(f"Local model error {res.status_code}: {msg}", True)

    choice = (body.get("choices") or [{}])[0]
    if choice.get("finish_reason") == "length":
        raise AgentError("Response truncated at max tokens.", True)
    content = (choice.get("message") or {}).get("content")
    if isinstance(content, list):  # some servers return content parts
        content = "".join(part.get("text", "") for part in content if isinstance(part, dict))
    if not isinstance(content, str):
        raise AgentError("The local model returned no text.", True)
    data = _validated(content, schema)
    u = body.get("usage") or {}
    return {
        "data": data,
        "usage": {"input_tokens": u.get("prompt_tokens", 0), "output_tokens": u.get("completion_tokens", 0), "cache_read_input_tokens": 0},
        "model": model,
    }


def _call_gemini(*, system: str, user: str, schema: type[BaseModel], effort: str, max_tokens: int) -> dict:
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
    data = _validated(text, schema)

    u = body.get("usageMetadata") or {}
    return {
        "data": data,
        "usage": {"input_tokens": u.get("promptTokenCount", 0), "output_tokens": u.get("candidatesTokenCount", 0) + u.get("thoughtsTokenCount", 0), "cache_read_input_tokens": u.get("cachedContentTokenCount", 0)},
        "model": body.get("modelVersion") or model,
    }
