"""
Gap register for validate_cases: turns one validation round into the list of things to improve next.

The point of the test is not a score but the gaps: every round lists where a model missed (which
companies, by how much, against which target), the suspected cause, the proposed fix and the pass
mark. Given the previous round's results it also says what improved, what regressed and which gaps
are new or closed, so work can go round by round.

Causes are hypotheses written from what earlier rounds showed; the numbers next to them are measured.
"""

from __future__ import annotations

from collections import Counter

RANK = {"ok": 0, "safe": 0, "partly": 1, "work": 2, "bad": 3}
RIGHT = ("ok", "safe")
LABEL = {"ok": "right", "safe": "right (protected cash)", "partly": "partly right", "work": "needs work", "bad": "wrong"}


def _k(v: float) -> str:
    v = float(v)
    s = "−" if v < 0 else "+"
    a = abs(v)
    return f"{s}{a / 1e6:.1f}M" if a >= 1e6 else f"{s}{a / 1e3:,.0f}K"


def _pct(v: float) -> str:
    return f"{v * 100:.0f}%"


def _range(x: dict, key: str = "truth") -> str:
    return f"said {_k(x['p50'])} ({_k(x['p10'])} to {_k(x['p90'])}), truth {_k(x[key])}"


# question -> models involved, how the metric is measured, suspected cause, proposed fix, pass mark
SPEC: dict[str, dict] = {
    "budget": {
        "models": "Hill response curves, Monte Carlo, MILP (HiGHS), chance constraint",
        "metric": lambda C: (sum(c["budget"]["options"][0]["inside"] for c in C), 8, "companies where the plan's range holds the true gain"),
        "detail": lambda c: _range(c["budget"]["options"][0]),
        "cause": "Response curves come from priors; a channel far better or worse than assumed falls outside the range until results arrive.",
        "fix": "Widen channel priors when the learning loop shows misses; learn each channel separately.",
    },
    "pricing": {
        "models": "Arc elasticity, Bayesian update, SAA price search, 10% guard rail",
        "metric": lambda C: (sum(c["pricing"].get("followed_capture") is not None and c["pricing"]["followed_capture"] >= 0.5 for c in C), 8,
                             "companies where following the advice earns at least half the best possible gain"),
        "detail": lambda c: (f"elasticity said {c['pricing']['est_e_mean']:.2f}, truth {c['pricing']['true_e']}; chose {c['pricing']['chosen_median']:.2f} vs best {c['pricing']['true_best']:.2f}; "
                             f"captured {_pct(c['pricing'].get('followed_capture') or 0)} of the best gain; material loss in {_pct(c['pricing'].get('followed_material_loss', c['pricing']['loss_share']))} of runs").replace("-", "−"),
        "fails": lambda c: c["pricing"].get("followed_capture") is not None and c["pricing"]["followed_capture"] < 0.5,
        "cause": "Safe but cautious: big moves wait for a test, and sector priors can be wrong for a sub-sector (a trading app is not a payments network).",
        "fix": "Finer sector priors learned from pilot customers' real price changes; let a passed test unlock the full move, not ±10%.",
    },
    "location": {
        "models": "36-month cash simulation, real option (pilot), cannibalisation",
        "metric": lambda C: (sum(c["location"]["right"] for c in C), 10, "companies where the chosen option is truly best"),
        "detail": lambda c: f"chose {c['location']['pick']}",
        "cause": "Demand is the owner's estimate; when it is far off, the pilot option is what protects the decision.",
        "fix": "Ask for pre-registrations or comparable-branch data before the first estimate.",
    },
    "forecast": {
        "models": "Model ladder (simple guess, trend, damped trend, Holt-Winters), conformal interval",
        "metric": lambda C: (sum(c["verdicts"]["forecast"] in RIGHT for c in C), 8, "companies whose forecast beats the simple guess and whose range holds 70–95% of real months"),
        "detail": lambda c: f"range held {_pct(c['forecast']['coverage'])} of months (target 80%); error {_pct(c['forecast']['mape'])} vs simple guess {_pct(c['forecast']['mape_naive'])}",
        "cause": "The range is now honest (conformal), but the middle forecast does not beat \"same as last month\" in noisy or fast-growing businesses with 2–3 years of data.",
        "fix": "Combine models (weighted by back-test error) instead of picking one; add calendar effects (Ramadan moves 11 days a year) as known inputs.",
    },
    "outliers": {
        "models": "MAD outlier check",
        "metric": lambda C: (sum(not c["outliers"]["false_alarm"] and c["outliers"]["caught"] for c in C), 10, "companies with the typo caught and no false alarm"),
        "detail": lambda c: ("caught the typo" if c["outliers"]["caught"] else "missed the typo") + ("; flagged normal months" if c["outliers"]["false_alarm"] else ""),
        "cause": "The check now removes the trend, but strong seasonal peaks (12% or more) still look unusual with only 12 months to compare.",
        "fix": "With 24+ months, compare each month with the same month last year; with less, flag only months that are also far from their season's sector pattern.",
    },
    "hiring": {
        "models": "Rep ramp, Monte Carlo",
        "metric": lambda C: (sum(c["hiring"]["inside"] for c in C), 8, "companies where the true gain is inside the range"),
        "detail": lambda c: _range(c["hiring"]),
        "cause": "Onboarding time and rep productivity are assumptions; slow onboarding shifts the gain later.",
        "fix": "Make onboarding time an editable assumption and learn it from the first hires.",
    },
    "cut": {
        "models": "Hill response curves, adstock, Monte Carlo",
        "metric": lambda C: (sum(c["cut"]["inside"] for c in C), 8, "companies where the true effect of the cut is inside the range"),
        "detail": lambda c: _range(c["cut"]),
        "cause": "How much a saturated channel loses when cut depends on the curve's shape, the least certain part of the prior.",
        "fix": "Run the geo-holdout before cutting (already proposed); feed its result into the curve.",
    },
    "testbudget": {
        "models": "Thompson sampling",
        "metric": lambda C: (sum(c["testbudget"]["engine_top"] == c["testbudget"]["true_best"] for c in C), 9, "companies where most test money goes to the truly best channel"),
        "detail": lambda c: f"most money to {c['testbudget']['engine_top']}, truly best {c['testbudget']['true_best']} (got {_pct(c['testbudget']['best_share'])})",
        "cause": "With wide priors the best channel is genuinely uncertain; the split is right to hedge.",
        "fix": "Nothing structural; the next month's results should move the split.",
    },
    "learning": {
        "models": "Calibration (learning loop)",
        "metric": lambda C: (sum(c["verdicts"]["learning"] in RIGHT for c in C), 9, "companies where the correction closes at least half the gap"),
        "detail": lambda c: f"correction ×{c['budget']['learning'][-1]:.2f} after 6 results, truth ×{c['budget']['true_ratio']:.2f}",
        "cause": "One correction for all channels moves slowly when channels differ in opposite directions.",
        "fix": "Learn each channel separately; speed up when results keep landing outside the range.",
    },
    "grounded": {
        "models": "Groundedness check",
        "metric": lambda C: (sum(c["verdicts"]["grounded"] in RIGHT for c in C), 10, "companies where exactly the invented numbers were removed"),
        "detail": lambda c: f"removed {c['grounded']['stripped']} of {c['grounded']['expected_stripped']}",
        "cause": "—",
        "fix": "—",
    },
    "quickwins": {
        "models": "Monte Carlo over 90 days, candidate ranking",
        "metric": lambda C: (sum(c["verdicts"]["quickwins"] in RIGHT for c in C), 9, "companies where the top 90-day move truly earns at least 60% of the best"),
        "detail": lambda c: (f"top {c['quickwins']['top']['title']}: {_range(c['quickwins']['top'])}" if c["quickwins"]["top"] else "offered nothing"),
        "cause": "Only ad and sales moves are candidates; price, costs, collections and stock are never compared.",
        "fix": "Generate candidates by optimisation across all levers instead of a fixed list.",
    },
    "yearplan": {
        "models": "Portfolio MILP (quarters, cash, precedence), joint Monte Carlo",
        "metric": lambda C: (sum(c["yearplan"]["inside"] for c in C if c["yearplan"]["n"]), max(1, round(0.8 * sum(1 for c in C if c["yearplan"]["n"]))), "plans whose 12-month range holds the true gain"),
        "detail": lambda c: (f"{c['yearplan']['n']} initiatives; {_range(c['yearplan'])}" if c["yearplan"]["n"] else "empty plan") + (f"; left out {c['yearplan']['missed']['title']} ({_k(c['yearplan']['missed']['truth'])})" if c["yearplan"].get("missed") else ""),
        "cause": "The plan uses each initiative's median benefit and a cash rule of thumb (60% of headroom), not the full scenario set.",
        "fix": "Scenario-based (two-stage stochastic) plan selection with the cash chance constraint inside the MILP.",
    },
    "awareness": {
        "models": "Hill response curve (social), Monte Carlo",
        "metric": lambda C: (sum(c["awareness"]["inside"] for c in C), 8, "companies where the true return on extra social spend is inside the range"),
        "detail": lambda c: _range(c["awareness"]),
        "cause": "Awareness is measured only through 12-month sales; there is no reach, branded-search or survey input.",
        "fix": "Add awareness inputs; value the geo-holdout test formally (value of information).",
    },
    "onboarding": {
        "models": "Rep ramp, payback, ROI",
        "metric": lambda C: (sum(c["onboarding"]["payback_close"] for c in C), 9, "companies where the payback month is within 2 months of the truth"),
        "detail": lambda c: f"payback said {c['onboarding']['payback_said']}, truth {c['onboarding']['payback_true']} (onboarding {c['onboarding']['ramp_mult']}× slower); ROI said {_pct(c['onboarding']['roi_p50'])}, truth {_pct(c['onboarding']['roi_true'])}".replace("-", "−"),
        "cause": "Onboarding time is fixed; real onboarding is often 1.3–1.6× longer.",
        "fix": "Editable onboarding time, learned from the first hires; add a model for marketing hires.",
    },
    "sales20": {
        "models": "Goal-seek over ads, hires, price, retention and distribution; Monte Carlo; cash floor",
        "metric": lambda C: (sum(c["verdicts"]["sales20"] in RIGHT for c in C), 8, "companies where the +20% estimate, its profit/cash warning and the safe plan are all right"),
        "detail": lambda c: (f"{c['sales20']['verdict'].replace('_', ' ')}; +20% plan: growth said {_pct(c['sales20']['p50'])} ({_pct(c['sales20']['p10'])} to {_pct(c['sales20']['p90'])}), truth {_pct(c['sales20']['truth'])}, "
                             f"profit said {_k(c['sales20']['profit_said'])}, truth {_k(c['sales20']['profit_true'])}; warning {'right' if c['sales20']['warning_right'] else 'wrong'}; "
                             f"safe plan +{_pct(c['sales20']['safe_growth_said'])} said, +{_pct(c['sales20']['safe_growth_true'])} true, profit {_k(c['sales20']['safe_profit_true'])} true{', breaks the floor' if c['sales20']['safe_breach_true'] else ''}"),
        "fails": lambda c: c["verdicts"]["sales20"] not in RIGHT,
        "cause": "Retention and distribution effects start from sector-neutral assumptions (4% of revenue kept, 3% per outlet); where the real effect is half that, the plan over-promises.",
        "fix": "Measure retention and each new outlet with a holdout (one region or customer group without it) and feed the result back, as the ad channels already do.",
    },
    "profit10": {
        "models": "Goal-seek over all seven levers (adds supplier costs, overhead, channel cuts); Monte Carlo; cash floor",
        "metric": lambda C: (sum(c["verdicts"]["profit10"] in RIGHT for c in C), 8, "companies where the profit range, the reachable call and the safe plan are all right"),
        "detail": lambda c: (f"{c['profit10']['verdict'].replace('_', ' ')} (target {_k(c['profit10']['target_egp'])}); profit said {_range(c['profit10'])}, truth {_k(c['profit10']['truth'])}; "
                             f"plan: {'; '.join(c['profit10']['moves'][:3]) or 'no change'}"),
        "fails": lambda c: c["verdicts"]["profit10"] not in RIGHT,
        "cause": "Supplier savings and the revenue lost to overhead cuts are assumptions until the company has tried one; the price effect depends on the elasticity prior.",
        "fix": "Ask for the last supplier renegotiation and the last price change at setup; record what each cut really cost in revenue.",
    },
    "campaign": {
        "models": "Hill response curve per channel, adstock, Monte Carlo over 3 months",
        "metric": lambda C: (sum(c["verdicts"]["campaign"] in RIGHT for c in C), 8, "companies where the 100K call (invest or not, which channel, return range) is right"),
        "detail": lambda c: f"put it on {c['campaign']['pick']} (truly best {c['campaign']['true_best']}); net {_range(c['campaign'])}; each EGP returns {c['campaign']['return_said']:.2f} said, {c['campaign']['return_true']:.2f} true",
        "fails": lambda c: c["verdicts"]["campaign"] not in RIGHT,
        "cause": "The campaign is a 3-month flight with carry-over, but its response curve is the channel's always-on prior; creative quality and timing are not modelled.",
        "fix": "Learn each campaign's lift from a holdout region and feed it back into the channel curve; add creative and timing inputs.",
    },
}

# What no question measures yet: gaps in coverage, not in accuracy.
LIMITS = [
    ("Real data", "All test companies are synthetic; the test checks logic, not how common each case is in Egypt.", "Replay 2+ years of pilot customers' real monthly closes."),
    ("Joint decisions", "Price, budget, hiring and new sites are optimised separately, each with its own cash check.", "One stochastic MILP per quarter over all levers with one shared cash floor."),
    ("Operations levers", "No model for stock, collections (cash conversion) or capacity and fleet use; retention and distribution use assumed effects, not measured ones.", "Newsvendor/stock and collections models for retail, delivery and B2B supply."),
    ("Value of a test", "A test's value is a fixed share (15%) of the move it unlocks.", "Expected value of sample information from the same Monte Carlo draws."),
    ("Marketing hires", "Only sales hires have a model.", "A marketing-hire model tied to the channels they run."),
    ("Brand value", "Long-term awareness effects are not measured.", "Reach, branded search or a quarterly survey as inputs."),
]


def _metric(q: str, C: list[dict]):
    got, target, what = SPEC[q]["metric"](C)
    got = int(got)
    if q != "yearplan":  # targets are written per 10 companies
        target = round(target * len(C) / 10)
    return {"observed": got, "target": target, "of": len(C) if q != "yearplan" else sum(1 for c in C if c["yearplan"]["n"]), "what": what, "met": got >= target}


def build_gaps(out: dict, previous: dict | None = None) -> dict:
    C = out["companies"]
    prev = {c["id"]: c for c in (previous or {}).get("companies", []) if isinstance(c.get("verdicts"), dict)}
    prev_open = {g["question"] for g in (previous or {}).get("gaps", {}).get("gaps", [])} if previous and isinstance(previous.get("gaps"), dict) else None
    round_n = ((previous or {}).get("gaps", {}) or {}).get("round", 1) + 1 if previous else 1
    gaps, changes = [], []
    for q, label in out["questions"]:
        if q not in SPEC:
            continue
        verdicts = {c["id"]: c["verdicts"].get(q) for c in C if isinstance(c.get("verdicts"), dict)}
        missed = [c for c in C if verdicts.get(c["id"]) not in RIGHT]
        m = _metric(q, C)
        # companies graded right but still under the metric's bar (e.g. pricing that is safe but leaves most of the gain)
        below = [c for c in C if c not in missed and "fails" in SPEC[q] and _safe(SPEC[q]["fails"], c) is True]
        # change vs the previous round, per company
        up = [cid for cid, v in verdicts.items() if cid in prev and q in prev[cid]["verdicts"] and RANK[v] < RANK[prev[cid]["verdicts"][q]]]
        down = [cid for cid, v in verdicts.items() if cid in prev and q in prev[cid]["verdicts"] and RANK[v] > RANK[prev[cid]["verdicts"][q]]]
        is_new = previous is not None and not any(q in p["verdicts"] for p in prev.values())
        if up or down or is_new:
            changes.append({"question": q, "label": label, "improved": up, "regressed": down, "new_question": is_new})
        if not missed and m["met"]:
            continue
        severity = sum(RANK[verdicts[c["id"]]] for c in missed) + (2 if not m["met"] else 0)
        status = "new" if prev_open is None or q not in prev_open else "open"
        if previous and prev_open is None:  # previous round had no register: compare verdicts instead
            was = sum(1 for cid in verdicts if cid in prev and prev[cid]["verdicts"].get(q) not in RIGHT)
            status = "new question" if is_new else ("better" if len(missed) < was else "worse" if len(missed) > was else "unchanged")
        gaps.append({
            "question": q, "label": label, "models": SPEC[q]["models"], "severity": severity, "status": status, "metric": m,
            "companies": [{"id": c["id"], "short": c["short"], "verdict": verdicts[c["id"]], "detail": _safe(SPEC[q]["detail"], c)} for c in missed]
                         + [{"id": c["id"], "short": c["short"], "verdict": verdicts[c["id"]], "below_target": True, "detail": _safe(SPEC[q]["detail"], c)} for c in below],
            "cause": SPEC[q]["cause"], "fix": SPEC[q]["fix"],
            "done_when": f"{m['what']}: at least {m['target']} of {m['of']} (now {m['observed']})",
        })
    gaps.sort(key=lambda g: -g["severity"])
    closed = sorted(prev_open - {g["question"] for g in gaps}) if prev_open is not None else []
    tally = Counter(v for c in C if isinstance(c.get("verdicts"), dict) for v in c["verdicts"].values())
    return {"round": round_n, "answers": sum(tally.values()), "right": tally["ok"] + tally["safe"], "tally": dict(tally),
            "gaps": gaps, "closed": closed, "changes": changes, "limits": [{"area": a, "gap": g, "next": n} for a, g, n in LIMITS]}


def _safe(fn, c):
    try:
        return fn(c)
    except Exception as e:  # a missing field is reported, not fatal
        return f"(detail unavailable: {type(e).__name__}: {e})"


def render_md(g: dict) -> str:
    L = [f"# Validation round {g['round']}: gap register", "",
         f"{g['right']} of {g['answers']} answers right. " + ", ".join(f"{n} {LABEL[k]}" for k, n in sorted(g["tally"].items(), key=lambda x: RANK[x[0]])) + ".", ""]
    if g["changes"]:
        L += ["## Since the previous round", ""]
        for ch in g["changes"]:
            bits = []
            if ch["new_question"]:
                bits.append("new question")
            if ch["improved"]:
                bits.append("better in " + ", ".join(ch["improved"]))
            if ch["regressed"]:
                bits.append("**worse in " + ", ".join(ch["regressed"]) + "**")
            L.append(f"- {ch['label']} {'; '.join(bits)}")
        L.append("")
    if g["closed"]:
        L += ["Closed gaps: " + ", ".join(g["closed"]), ""]
    L += ["## Gaps, most severe first", ""]
    for i, x in enumerate(g["gaps"], 1):
        m = x["metric"]
        L += [f"### {i}. {x['label']} ({x['status']}, severity {x['severity']})", "",
              f"- Models: {x['models']}",
              f"- Measured: {m['what']}: {m['observed']} of {m['of']} (target {m['target']})",
              f"- Likely cause: {x['cause']}",
              f"- Proposed fix: {x['fix']}",
              f"- Done when: {x['done_when']}", ""]
        for c in x["companies"]:
            L.append(f"  - {c['short']}: {'right, but under the target' if c.get('below_target') else LABEL[c['verdict']]}. {c['detail']}")
        L.append("")
    L += ["## Not measured yet (coverage gaps)", ""] + [f"- **{x['area']}**: {x['gap']} Next: {x['next']}" for x in g["limits"]]
    return "\n".join(L) + "\n"
