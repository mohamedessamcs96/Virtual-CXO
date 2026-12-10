"""
Response model for the budget-allocation decision class.
Money is in thousands of EGP (kEGP) inside the quant core for numerical stability.

Parameters are calibrated priors placed relative to the company's own spend. Simulation is
vectorised: one call evaluates a plan under every Monte Carlo draw at once (numpy arrays).
"""

from __future__ import annotations

import copy
from dataclasses import dataclass, field

import numpy as np

from ..lib.company import complete, money_step, size_scale
from ..lib.fmt import jround
from ..lib.metrics import cash_cover_months
from .calibration import NEUTRAL

CHANNELS = ("meta", "google", "outbound")


@dataclass
class Channel:
    id: str
    lever_id: str
    label: str
    M: float  # max monthly gross-profit contribution at saturation, kEGP
    k: float  # half-saturation point in adstock units, kEGP
    alpha: float
    lam: float  # carryover (adstock) decay per month
    current: float
    lb: float
    ub: float
    sigmaM: float  # prior uncertainty (lognormal sigma) on M


@dataclass
class Rep:
    gpPerMonth: float
    decay: float
    cost: float
    hireCost: float
    rampMonths: float
    startDelay: int
    maxHires: int
    sigma: float


@dataclass
class ModelParams:
    horizon: int
    channels: list[Channel]
    rep: Rep
    outboundAbsorb: float
    absorbPerRep: float
    absorbSigma: float
    cash0: float
    baseNet: float
    committedOutflow: float
    floor: float
    monthlyDiscount: float
    grossMargin: float
    annualRevenue: float
    spendStep: float = 5  # budget rounding step, in thousands

    def channel(self, cid: str) -> Channel:
        return next(c for c in self.channels if c.id == cid)


@dataclass
class Plan:
    spend: dict[str, float]
    hires: int = 0
    # A campaign: the spend change lasts only this many months, then spend returns to today's level while
    # adstock carries the effect on. None = the change is permanent (the default for budget decisions).
    flight: int | None = None

    def copy(self) -> "Plan":
        return Plan(dict(self.spend), self.hires, self.flight)


@dataclass
class Draws:
    """Parameter draws as arrays of length n (n = 1 for the point estimate)."""

    M: dict[str, np.ndarray]
    k: dict[str, np.ndarray]
    repGp: np.ndarray
    ramp: np.ndarray
    absorb: np.ndarray
    n: int = field(init=False)

    def __post_init__(self):
        self.n = len(self.repGp)

    def scaled(self, what: str, f: float) -> "Draws":
        d = copy.deepcopy(self)
        if what in CHANNELS:
            d.M[what] = d.M[what] * f
        elif what == "repGp":
            d.repGp = d.repGp * f
        elif what == "absorb":
            d.absorb = d.absorb * f
        return d


def prior_sigma(p: "ModelParams", what: str) -> float:
    """Lognormal sigma of a parameter's prior, for sensitivity ranges that reflect real uncertainty."""
    if what in CHANNELS:
        return p.channel(what).sigmaM
    if what == "repGp":
        return p.rep.sigma
    if what == "absorb":
        return p.absorbSigma
    return 0.2


def _round_to(v: float, step: float) -> float:
    return max(step, jround(v / step) * step)


def assumptions_for(c: dict) -> list[dict]:
    """Assumptions the board's numbers rest on, seeded from the company's own state."""
    com = c["commercial"]
    cur = c["profile"]["currency"]
    outbound = com.get("spend_outbound") or 0
    meta = com.get("spend_meta") or 0
    rep_cost = com.get("rep_cost")
    win = com.get("win_rate_pct")
    floor = c["objective"].get("cash_floor") or 0
    rev_m = _monthly_revenue(c)
    # Minimums and rounding scale with the company: a 1,000/month ad budget must not round to zero.
    sc, st = size_scale(c), money_step(c)
    # Channels the company has never used get defaults sized to the company, not to a mid-size firm.
    absorb0 = _round_to(max(20_000 * sc, outbound * 0.75), st) if outbound else _round_to(max(5_000 * sc, rev_m * 0.01), st)
    halfsat0 = _round_to(max(30_000 * sc, meta * 0.95), st) if meta else _round_to(max(5_000 * sc, rev_m * UNTRIED_HALF_SAT), st)
    share = com.get("ad_sales_share_pct")
    extra = [{"id": "a-adshare", "text": "Share of sales that come from paid ads (anchors the ad response curves)", "value": max(0, min(100, share)), "unit": "%", "min": 0, "max": 100, "step": 5, "source": "ceo_stated", "confidence": 0.7, "owner_agent": "cmo", "expires": "2027-03-31", "editable": True}] if share is not None and (meta or com.get("spend_google")) else []
    return extra + [
        {"id": "a-absorb", "text": "Outbound team can absorb extra budget each month without new hires", "value": absorb0, "unit": f"{cur}/mo", "min": 0, "max": _round_to(max(90_000 * sc, outbound * 2), st), "step": st, "source": "agent_judgment", "confidence": 0.6, "owner_agent": "cso", "expires": "2027-02-28", "editable": True},
        {"id": "a-winrate", "text": "Win rate on new deals", "value": win if win is not None else 20, "unit": "%", "min": 5, "max": 50, "step": 1, "source": "ceo_stated" if win is not None else "benchmark", "confidence": 0.8 if win is not None else 0.5, "owner_agent": "cso", "expires": "2027-01-31", "editable": True},
        {"id": "a-ramp", "text": "Months for a new sales rep to reach full productivity", "value": 4, "unit": "months", "min": 2, "max": 8, "step": 1, "source": "benchmark", "confidence": 0.7, "owner_agent": "chro", "expires": "2027-05-31", "editable": True},
        {"id": "a-repcost", "text": "Fully loaded monthly cost per sales rep", "value": rep_cost if rep_cost is not None else 35_000, "unit": f"{cur}/mo", "min": 5_000, "max": _round_to(max(120_000, (rep_cost if rep_cost is not None else 35_000) * 2), 1_000), "step": 1_000, "source": "ceo_stated" if rep_cost is not None else "benchmark", "confidence": 0.95 if rep_cost is not None else 0.5, "owner_agent": "chro", "expires": "2027-06-30", "editable": True},
        {"id": "a-halfsat", "text": "Meta spend at which returns halve (half-saturation)", "value": halfsat0, "unit": f"{cur}/mo", "min": _round_to(10_000 * sc, st), "max": _round_to(max(250_000 * sc, meta * 3), st), "step": st, "source": "benchmark", "confidence": 0.55, "owner_agent": "cmo", "expires": "2027-01-31", "editable": True},
        {"id": "a-floor", "text": "Cash floor (hard constraint, change in Settings)", "value": floor, "unit": cur, "min": 0, "max": max(10_000_000, floor * 3), "step": 100_000, "source": "ceo_stated", "confidence": 1, "owner_agent": "cfo", "expires": "2027-12-31", "editable": False},
    ]


def _monthly_revenue(c: dict) -> float:
    """Average monthly revenue over the last 3 complete months (currency units)."""
    last3 = [m for m in c["months"] if complete(m)][-3:]
    return sum(m["revenue"] for m in last3) / max(1, len(last3))


def resolve_assumptions(c: dict, overrides: dict | None = None) -> list[dict]:
    overrides = overrides or {}
    return [{**a, "value": overrides[a["id"]]} if a["id"] in overrides else a for a in assumptions_for(c)]


# Benchmark priors (low confidence): each channel's curve is placed relative to its current spend so
# the marginal return there matches a typical value for the channel type.
MARGINAL_PRIOR = {"meta": 0.85, "google": 1.05, "outbound": 1.6}

# A channel the company has never used has no spend to anchor its curve. Size it to the company:
# half-saturation at 2.5% of monthly revenue and a ceiling of 12% of monthly gross profit (channels in
# use on the sample company sit at 2-3% and 20-30%), with a wide prior until a small test shows more.
UNTRIED_HALF_SAT = 0.025
UNTRIED_CEILING = 0.12
UNTRIED_SIGMA = 0.6


def _channel(cid: str, lever_id: str, label: str, current_k: float, lam: float, half_sat_k: float, sigma_m: float, untried_M: float | None = None, sc: float = 1.0) -> Channel:
    """Values in thousands. sc (size_scale) shrinks the minimums for small companies; 1 leaves them unchanged."""
    alpha = 0.9
    if current_k <= 0 and untried_M is not None:
        k = max(5 * sc, half_sat_k / (1 - lam))
        return Channel(cid, lever_id, label, max(sc, untried_M), k, alpha, lam, 0, 0, max(10 * sc, half_sat_k * 2), max(sigma_m, UNTRIED_SIGMA))
    k = max(15 * sc, half_sat_k / (1 - lam))
    a0 = max(sc, current_k / (1 - lam))
    # marginal dy/dx at steady state = M·h'(a0)/(1-λ); solve for M from the prior
    h1 = (alpha * a0 ** (alpha - 1) * k**alpha) / (a0**alpha + k**alpha) ** 2
    M = (MARGINAL_PRIOR[cid] * (1 - lam)) / h1 if current_k > 0 else MARGINAL_PRIOR[cid] * k * 2.2
    return Channel(cid, lever_id, label, M, k, alpha, lam, current_k, 0, max(60 * sc, current_k * 2.2), sigma_m)


def build_params(assumptions: list[dict], c: dict) -> ModelParams:
    v = {a["id"]: a["value"] for a in assumptions}
    conf = {a["id"]: a["confidence"] for a in assumptions}
    com = c["commercial"]
    months = [m for m in c["months"] if complete(m)]
    last3 = months[-3:]

    def avg(f):
        return sum(f(m) for m in last3) / max(1, len(last3))

    revenue12 = sum(m["revenue"] for m in months[-12:])
    gp12 = sum(m["revenue"] - m["direct_cost"] for m in months[-12:])
    win_scale = v["a-winrate"] / 20
    meta = (com.get("spend_meta") or 0) / 1000
    google = (com.get("spend_google") or 0) / 1000
    outbound = (com.get("spend_outbound") or 0) / 1000
    rev_m = avg(lambda m: m["revenue"]) / 1000
    sc = size_scale(c)
    # An untried channel's half-saturation: 2.5% of revenue, or half of today's total ad budget when a
    # small company already spends a large share of its revenue on ads.
    new_half = max(5 * sc, rev_m * UNTRIED_HALF_SAT, 0.5 * (meta + google + outbound))
    new_M = UNTRIED_CEILING * max(0, avg(lambda m: m["revenue"] - m["direct_cost"])) / 1000
    ob = _channel("outbound", "spend.channel.outbound", "Outbound", outbound, 0.4, max(40 * sc, outbound * 1.8) if outbound > 0 else new_half, 0.15 + (1 - conf["a-winrate"]) * 0.35, new_M, sc)
    ob.M *= win_scale
    rep_k = v["a-repcost"] / 1000
    # Learning loop: scored decisions shift response levels and rescale prior widths (see calibration.py).
    cal = c.get("calibration") or NEUTRAL
    channels = [
        _channel("meta", "spend.channel.meta", "Meta ads", meta, 0.3, v["a-halfsat"] / 1000, 0.15 + (1 - conf["a-halfsat"]) * 0.25, new_M, sc),
        _channel("google", "spend.channel.google", "Google ads", google, 0.25, max(30 * sc, google * 1.05) if google > 0 else new_half, 0.2, new_M, sc),
        ob,
    ]
    # Anchor: when the CEO says roughly what share of sales comes from ads, scale the ad channels in use so
    # today's spend produces that share of gross profit, instead of a benchmark return per pound.
    if v.get("a-adshare") is not None:
        used = [ch for ch in channels if ch.id in ("meta", "google") and ch.current > 0]
        target = v["a-adshare"] / 100 * max(0, avg(lambda m: m["revenue"] - m["direct_cost"])) / 1000
        modelled = sum(ch.M * hill_scalar(ch.current / (1 - ch.lam), ch.k, ch.alpha) for ch in used)
        if used and target > 0 and modelled > 0:
            for ch in used:
                ch.M *= target / modelled
                ch.sigmaM *= 0.7
    for ch in channels:
        ch.M *= cal["channel_mult"]
        ch.sigmaM *= cal["sigma_scale"]
    return ModelParams(
        horizon=12,
        channels=channels,
        rep=Rep(gpPerMonth=rep_k * 1.85 * win_scale * cal["rep_mult"], decay=0.8, cost=rep_k, hireCost=jround(rep_k * 0.8), rampMonths=v["a-ramp"], startDelay=1, maxHires=3, sigma=0.25 * cal["sigma_scale"]),
        outboundAbsorb=v["a-absorb"] / 1000,
        absorbPerRep=max(15 * sc, rep_k * 0.65),
        absorbSigma=(0.15 + (1 - conf["a-absorb"]) * 0.6) * cal["sigma_scale"],
        cash0=(months[-1]["cash"] if months else 0) / 1000,
        baseNet=avg(lambda m: m["revenue"] - m["direct_cost"] - m["opex"]) / 1000,
        committedOutflow=max(1, avg(lambda m: m["direct_cost"] + m["opex"]) / 1000),
        floor=v["a-floor"] / 1000,
        monthlyDiscount=1.22 ** (-1 / 12),
        grossMargin=max(0.05, gp12 / revenue12) if revenue12 else 0.35,
        annualRevenue=max(1, revenue12 / 1000),
        spendStep=money_step(c) / 1000,
    )


def rep_phi(t: int, rep: Rep, ramp=None):
    """Rep productivity in month t (1-based): nothing during hiring, then a linear ramp. Vectorised over ramp."""
    r = np.maximum(1, rep.rampMonths if ramp is None else ramp)
    m = t - rep.startDelay
    if m <= 0:
        return np.zeros_like(np.asarray(r, dtype=float)) if np.ndim(r) else 0.0
    return np.minimum(1, m / r)


def hill(a, k, alpha):
    a = np.asarray(a, dtype=float)
    pos = np.maximum(a, 0)
    aa = pos**alpha
    out = aa / (aa + np.asarray(k, dtype=float) ** alpha)
    return np.where(a <= 0, 0.0, out)


def hill_scalar(a: float, k: float, alpha: float) -> float:
    if a <= 0:
        return 0.0
    aa = a**alpha
    return aa / (aa + k**alpha)


def current_plan(p: ModelParams) -> Plan:
    return Plan({c.id: c.current for c in p.channels}, 0)


def point_draw(p: ModelParams) -> Draws:
    return Draws(
        M={c.id: np.array([c.M]) for c in p.channels},
        k={c.id: np.array([c.k]) for c in p.channels},
        repGp=np.array([p.rep.gpPerMonth]),
        ramp=np.array([float(p.rep.rampMonths)]),
        absorb=np.array([p.outboundAbsorb]),
    )


@dataclass
class SimResult:
    discounted: np.ndarray
    gp: np.ndarray
    cashEnd: np.ndarray
    minCash: np.ndarray
    path: np.ndarray  # shape (n, horizon)
    runway: np.ndarray
    # Monthly gross profit the plan's channels and reps bring in, before their cost (kEGP, shape (n, horizon)).
    resp: np.ndarray | None = None

    def first(self):
        """Scalar view for a point-estimate (n = 1) run."""
        return {
            "discounted": float(self.discounted[0]),
            "gp": float(self.gp[0]),
            "cashEnd": float(self.cashEnd[0]),
            "minCash": float(self.minCash[0]),
            "path": [float(x) for x in self.path[0]],
            "runway": float(self.runway[0]),
        }


def simulate_plan(plan: Plan, p: ModelParams, d: Draws) -> SimResult:
    """
    Nonlinear simulation of a plan under every parameter draw.
    Returns discounted 12m gross-profit contribution (kEGP), undiscounted GP and the cash path.
    """
    n = d.n
    adstock = {c.id: np.full(n, c.current / (1 - c.lam)) for c in p.channels}
    # Outbound spend beyond what the team can absorb produces no response (the failure mode).
    outbound_cap = p.channel("outbound").current + d.absorb + p.absorbPerRep * plan.hires
    y_base = {c.id: d.M[c.id] * hill(c.current / (1 - c.lam), d.k[c.id], c.alpha) for c in p.channels}
    cash = np.full(n, p.cash0)
    disc = np.zeros(n)
    gp = np.zeros(n)
    min_cash = cash.copy()
    path = np.zeros((n, p.horizon))
    resp = np.zeros((n, p.horizon))
    spend_delta = sum(plan.spend[c.id] - c.current for c in p.channels)
    for t in range(1, p.horizon + 1):
        flow = np.zeros(n)
        got = np.zeros(n)
        live = plan.flight is None or t <= plan.flight
        for c in p.channels:
            x = plan.spend[c.id] if live else c.current
            eff = np.minimum(x, outbound_cap) if c.id == "outbound" else x
            adstock[c.id] = eff + c.lam * adstock[c.id]
            y = d.M[c.id] * hill(adstock[c.id], d.k[c.id], c.alpha)
            flow = flow + y - y_base[c.id] - (x - c.current)
            got = got + y - y_base[c.id]
        if plan.hires:
            phi = rep_phi(t, p.rep, d.ramp)
            for i in range(plan.hires):
                flow = flow + d.repGp * p.rep.decay**i * phi - p.rep.cost
                got = got + d.repGp * p.rep.decay**i * phi
        if t == 1:
            flow = flow - p.rep.hireCost * plan.hires
        gp += flow
        disc += flow * p.monthlyDiscount**t
        cash = cash + p.baseNet + flow
        min_cash = np.minimum(min_cash, cash)
        path[:, t - 1] = cash
        resp[:, t - 1] = got
    outflow = p.committedOutflow + spend_delta + p.rep.cost * plan.hires
    return SimResult(disc, gp, cash, min_cash, path, cash / max(1e-9, outflow), resp)


def simulate_point(plan: Plan, p: ModelParams, d: Draws | None = None) -> dict:
    return simulate_plan(plan, p, d or point_draw(p)).first()


def cover_today(p: ModelParams) -> float:
    """Cash cover today, from the same inputs the Dashboard uses."""
    return cash_cover_months(p.cash0, p.committedOutflow)


def incremental_cost(plan: Plan, p: ModelParams) -> float:
    spend = sum(plan.spend[c.id] - c.current for c in p.channels) * (p.horizon if plan.flight is None else min(plan.flight, p.horizon))
    return spend + (p.rep.cost * p.horizon + p.rep.hireCost) * plan.hires
