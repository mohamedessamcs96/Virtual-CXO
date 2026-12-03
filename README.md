# Mashura (مشورة, "counsel")

A B2B web app that gives an SME CEO a standing board of AI executives, backed by a real optimization engine. It follows the *Virtual CXO Board Technical Solution Document*.

Two processes: a **Django** backend (all `/api/*` endpoints, the engine, storage, auth) and the **Next.js** frontend, which forwards `/api/*` to Django.

```bash
# backend (Python 3.12)
cd backend
python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python manage.py migrate
.venv/bin/python manage.py runserver 8000

# frontend, in another terminal
npm install
cp .env.example .env.local     # add GEMINI_API_KEY for live advisors
npm run dev                    # http://localhost:3000
```

## What's in it

| Area | Routes |
| --- | --- |
| Marketing site | `/` landing, `/pricing`, `/book-demo` (scheduler with .ics and Google Calendar links) |
| Auth | `/sign-in`, and `/app/*` is protected by `src/proxy.ts` |
| Product | `/app` cockpit, `/app/decision-room`, `/app/scenario-lab`, `/app/ledger`, `/app/data-health`, `/app/settings`, `/app/demo-requests` (sales inbox for bookings), `/onboarding` |

## Company state first

New accounts land on `/onboarding` and can't open `/app` until they confirm their state. They enter their profile, objective and cash floor, 12 months of revenue, direct cost, operating expense and cash (paste straight from Excel), and their sales and marketing setup. Everything after that is computed from the company's own numbers in `backend/core/analytics.py`:

- KPIs with trend forecasts and residual-based intervals
- monitoring rules that raise risk flags and decisions
- the driver tree, levers and data-quality gates
- the metric facts the board briefs on

The quant model is calibrated from the same state. Response curves use benchmark priors placed relative to current spend until spend and lead history is uploaded. "Explore with a sample company" on the sign-in page seeds a ready-made company.

The Decision Room shows the board at a round table. Each advisor visibly works through the metrics in its briefing, proposals travel to the solver at the centre, and statements type out. In demo mode (no API key) steps are paced so you can watch.

## The decision engine (`backend/`, Django)

The spec's central rule holds: **agents never produce numbers.**

- **Board agents** (`core/board/agents.py`, `core/board/llm.py`). `LLM_PROVIDER` picks Google Gemini (default) or `local`: any OpenAI-compatible server, by default llama.cpp with Qwen3-4B-Instruct on the same machine (see `deploy/README.md`). Both use structured outputs (JSON schemas generated from pydantic models, spec §7.3). A failed call is retried once, then the agent is dropped and the omission is recorded. Agents can only propose levers they own.
- **Orchestrator** (`core/board/orchestrator.py`). The 8-phase state machine from spec §8, run in a background thread; the browser follows it over server-sent events. Proposals run in parallel and in isolation. Objections must be one of four machine-readable forms, and the tier is computed by code.
- **Quant core** (`core/quant/`)
  - `milp.py`: the multi-period budget-allocation MILP (spec Appendix A.1): Hill response curves linearised into segments, adstock carryover, binary hiring steps with ramp, a cash floor in every month, outbound absorption capacity. Solved with **HiGHS** (`highspy`), with shadow prices from an LP re-solve.
  - `quantify.py`: 10,000-draw paired Monte Carlo in NumPy (seeded, reproducible), P10/P50/P90, chance of beating today's plan, tornado sensitivity, and the Protect Cash / Balanced / Push Growth frontier.
  - `scenario.py`: the same model for the Scenario Lab.
  - Chance constraint (`solve_robust`): the optimum must keep cash above the floor in at least 90% of simulations. HiGHS also checks the floor in a stress case where every change comes in worse than expected; the stress level is tuned by bisection against the Monte Carlo.
  - `calibration.py`: the learning loop. Scored decisions shift response levels (shrinkage of realised/predicted log-ratios) and rescale prior widths so P10–P90 ranges contain about 80% of outcomes.
- **Plan goal** (`plan/engine.py`, `joint_outcome`): the plan's initiatives are simulated together on shared draws, interactions included; the goal's low end is the P10 of the whole plan.
- **Forecasts** (`lib/forecast.py`): linear trend, damped Holt and (24+ months) Holt-Winters, chosen by rolling-origin backtest.
- **Board report** (`report.py`, `GET /api/v1/report`): a PDF built with ReportLab from the same engine (summary, KPIs, forecast and cash charts, risks, recommendations, plan, ledger with track record, methods). Latin script only for now.
- **Groundedness checker** (`core/board/groundedness.py`). Deterministic. Every numeral in agent prose must resolve to a KPI, a solver output, a simulation percentile or an assumption, or the sentence is removed.
- **Storage** (`core/models.py`, `core/store.py`). Django ORM: SQLite locally, Postgres when `DATABASE_URL` is set.
- **Auth** (`core/auth.py`, `core/views/auth.py`). Django users (scrypt hashes, 5 failed attempts lock for 15 minutes) and a signed `mashura_session` cookie (HttpOnly, SameSite=Lax) signed with `AUTH_SECRET`.

Without `GEMINI_API_KEY` the app runs **scripted agents** and says so in the UI. The solver, simulation and checker still run for real.

## Deploying

**AWS, single EC2 server (recommended):** see [deploy/README.md](deploy/README.md). One CloudFormation template creates the server. Docker Compose then runs:
- Caddy, which handles HTTPS automatically;
- the Next.js app;
- the Django API;
- Postgres, with nightly backups to S3.

There is no load balancer, and it costs about USD 20 a month.

**Running the containers locally:** copy `deploy/env.production.example` to `deploy/.env.production` and run `deploy/deploy.sh` on any machine with Docker.

## Still to do before real customers

- **Auth**: email and password accounts in the Django database. `AUTH_SECRET` is required in production; without it nobody can sign in. "Explore with a sample company" needs no account and gives each visitor a private copy of the sample data. Not yet built: password reset by email.
- **Data intake** is the onboarding interview and manual monthly totals. Ledger file upload and connectors are not built yet.
- **Booking emails** are not sent. Bookings are stored and appear in `/app/demo-requests`. Hook up an email provider and a video-link generator.
- Only the **budget allocation** decision class (channel spend and sales hiring) is modelled. Other questions abstain, as the spec intends.
- Model parameters are calibrated priors for the demo tenant, not fitted from data.

## Arabic / RTL

The language button (العربية / English) in the site nav, sign-in, onboarding and app header flips the whole UI to Arabic with a right-to-left layout. The choice is stored in a `lang` cookie and applied server-side (`<html lang dir>`).

The UI source stays English. `src/lib/i18n.tsx` swaps text, placeholders and aria labels at runtime from `src/lib/i18n-ar.ts` (`#` carries numbers through). To add or fix a string, edit that dictionary. Text without an entry stays in English. Agent prose written by a live model is not translated yet; scripted board text is covered by the dictionary.

## The standing plan

`/app/plan` turns the board's recommendations into a plan it owns and revises (`backend/core/plan/engine.py`).

- **Candidates** are quantified with the same response model and Monte Carlo as board sessions (hire one or two reps, raise outbound or Google, cut Meta after a geo-holdout test, raise utilization). Soft initiatives show the causal assumption behind them, and you can edit it.
- **Selection** is a HiGHS binary program: which initiative starts in which quarter, subject to a spend cap, the cash floor (cumulative), two starts per quarter, lead times, mutual exclusion (one or two reps) and precedence (test before the Meta cut).
- **Approval** is per quarter. It locks the quarter, writes each prediction to the ledger and generates monthly and weekly actions with owners and dates.
- **Loop**: monthly re-forecast changes estimates but never commitments; a formal re-plan only touches unlocked quarters; a reported variance re-convenes the board on that one initiative; recording an outcome in the ledger closes the initiative. Every change is an entry in the changelog. A locked quarter reopens only with a recorded reason.

Decisions that shaped this (first vertical, market order, name) are in `docs/decisions.md`.

## One definition per metric

`src/lib/metrics.ts` holds cash cover (cash ÷ monthly total cost) and runway (cash ÷ monthly burn). The cockpit, the board's frontier and the Scenario Lab all read it, and the frontier and Scenario Lab show today's value next to the month-12 figure.

## The tracking loop

Approve → steps → close → score, with nothing typed that the system can derive (`backend/core/tracking.py`).

- **Approve** a decision (Decision Room) or a plan quarter (Plan). The decision gets a ledger entry with machine-readable watch metrics; the quarter commits, writes a changelog entry and generates monthly actions and weekly steps.
- **Lifecycle** of every ledger entry is derived, never stored: Approved → In progress → Live → Ready to score → Scored, or Reversed. Steps (owner, named person, date, status) are edited in the Ledger's "In flight" tab or the Plan's week view.
- **Monthly close** is one inline card on the cockpit: four figures (last month shown as a placeholder, one tap to repeat it), only the watch metrics that can't be derived, at most one judgement question, partial saves, and a one-tap "nothing changed" skip. A complete close becomes a month on file.
- **Triggers**: each watch metric is checked against its threshold after every close. A fired trigger offers "Roll back this decision", which cancels open steps and writes the reversal to the ledger, the plan's changelog and the audit log.
- **Scoring** comes from the books (operating profit after go-live against the three months before, annualised, split across decisions live at the same time). A measured result, such as a holdout, can be entered instead.

## Recommendations

`/app/recommendations` (`backend/core/recommendations.py`) ranks what the board would do now: the plan's quantified candidates, monitoring rules that fired, and abstentions, the decision classes the board refuses to answer yet with the fix. Grouped as act now, this quarter and watch, and sorted by value at stake. Each card can convene the board, be added to the plan, or be dismissed with a reason. Dismissals hide the card for 90 days and are added to the company's "already ruled out" list.
