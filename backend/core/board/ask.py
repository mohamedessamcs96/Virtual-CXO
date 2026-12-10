"""Direct question to one advisor outside a board session (POST /v1/agents/{id}/ask)."""

from __future__ import annotations

from pydantic import BaseModel, Field

from ..analytics import derive_snapshot
from ..quant.model import resolve_assumptions
from .agents import ROLE, MetricId, system_prompt
from .briefing import assumption_facts, briefing_digest, metric_facts, structural_facts
from .groundedness import check_groundedness
from .llm import llm_enabled, model_name, scripted_reason
from .runtime import run_agent


class AnswerSchema(BaseModel):
    answer: str = Field(description="2-4 sentences. Numbers only copied from the briefing.")
    citations: list[MetricId] = Field(description="Metric ids your answer relies on.")


def _scripted(agent: str, metric) -> dict:
    d = lambda mid: (metric(mid) or {}).get("display")  # noqa: E731
    if agent == "cfo":
        return {"answer": f"Cash is {d('cash_balance.latest')} and covers {d('cash_cover_months')} of costs. Gross margin is {d('gross_margin_pct.latest')}.", "citations": ["cash_balance.latest", "cash_cover_months", "gross_margin_pct.latest"]}
    if agent == "cmo":
        cpl = f", at {d('cost_per_lead')} per qualified lead" if d("cost_per_lead") else ""
        return {"answer": f"Marketing spend is {d('spend.marketing.total')} a month{cpl}.", "citations": ["spend.marketing.total"] + (["cost_per_lead"] if d("cost_per_lead") else [])}
    if agent == "cso":
        if d("headcount.sales"):
            win = f" with a {d('win_rate')} win rate" if d("win_rate") else ""
            return {"answer": f"The team has {d('headcount.sales')} reps{win}. Revenue last month was {d('revenue.month.latest')}.", "citations": ["headcount.sales", "revenue.month.latest"]}
        return {"answer": f"Revenue last month was {d('revenue.month.latest')}.", "citations": ["revenue.month.latest"]}
    if agent == "chro":
        if d("headcount.total"):
            return {"answer": f"Headcount is {d('headcount.total')}. New sales hires take months to ramp.", "citations": ["headcount.total"]}
        return {"answer": "Add your headcount in Settings and I can answer workforce questions from it.", "citations": []}
    if agent == "coo":
        if d("utilization"):
            return {"answer": f"Billable utilization is {d('utilization')}.", "citations": ["utilization"]}
        return {"answer": f"Gross margin is {d('gross_margin_pct.latest')}, which reflects delivery cost.", "citations": ["gross_margin_pct.latest"]}
    if agent == "risk":
        if d("concentration.top1"):
            return {"answer": f"The largest client is {d('concentration.top1')} of revenue.", "citations": ["concentration.top1"]}
        return {"answer": f"Cash covers {d('cash_cover_months')} of costs.", "citations": ["cash_cover_months"]}
    return {"answer": "Ask me about a metric in my domain and I'll answer from your snapshot.", "citations": []}


# Domains with no data yet: the advisor declines rather than speculating.
NO_DATA = {
    "cpo": "I don't have any product-line data yet, so I won't guess. Add product lines, prices and margins and I can answer from them.",
    "ctio": "I don't have any systems-cost data yet, so I won't guess. Add your tooling and infrastructure costs and I can answer from them.",
}


def ask_agent(agent: str, question: str, company: dict) -> dict:
    snapshot = derive_snapshot(company)
    if agent in NO_DATA:
        text = NO_DATA[agent]
        return {"agent": agent, "answer": text, "grounded": {"segments": [{"t": "text", "v": text}], "numerals": 0, "resolved": 0, "stripped": []}, "citations": [], "snapshot_version": snapshot["snapshot_version"], "mode": "scripted"}
    assumptions = resolve_assumptions(company)
    facts = metric_facts(snapshot) + assumption_facts(assumptions) + structural_facts(12)
    metric = lambda mid: next((m for m in snapshot["metrics"] if m["id"] == mid), None)  # noqa: E731
    live = llm_enabled() and agent in ROLE
    r = run_agent(
        agent=agent,
        system=system_prompt("cfo" if agent == "quant" else agent),
        user=f'Briefing:\n{briefing_digest(company, snapshot, assumptions)}\n\nThe CEO asks you directly: """{question}"""\nAnswer from your domain. If the briefing cannot answer it, say what data would.',
        schema=AnswerSchema,
        effort="low",
        live=live,
        scripted=lambda: _scripted(agent, metric),
    )
    data = r["data"]
    grounded = check_groundedness(data["answer"], facts)
    out = {
        "agent": agent,
        "answer": "".join(s["v"] for s in grounded["segments"]).strip() or "I can't answer that from the data I have without inventing numbers.",
        "grounded": grounded,
        "citations": data["citations"],
        "snapshot_version": snapshot["snapshot_version"],
        "mode": "live" if live and r["ok"] else "scripted",
    }
    if live and r["ok"]:
        out["model"] = model_name()
    elif live:
        # The AI is configured but the call failed: say so, with the real reason, instead of looking like "no key".
        out["fallback_reason"] = f"{model_name()} didn't answer ({(r.get('error') or 'unknown error')[:240]}), so this is the scripted answer from your numbers."
    elif not llm_enabled():
        out["fallback_reason"] = f"Live advisors are off ({scripted_reason()}), so this is the scripted answer from your numbers."
    return out
