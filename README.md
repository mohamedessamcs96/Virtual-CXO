# Mashura (مشورة, "counsel")

A B2B web app that gives an SME CEO a standing board of AI executives, backed by a real optimization engine. It follows the *Virtual CXO Board Technical Solution Document*.

```bash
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

New accounts land on `/onboarding` and can't open `/app` until they confirm their state. They enter their profile, objective and cash floor, 12 months of revenue, direct cost, operating expense and cash (paste straight from Excel), and their sales and marketing setup. Everything after that is computed from the company's own numbers in `src/server/analytics.ts`:

- KPIs with trend forecasts and residual-based intervals
- monitoring rules that raise risk flags and decisions
- the driver tree, levers and data-quality gates
- the metric facts the board briefs on

The quant model is calibrated from the same state. Response curves use benchmark priors placed relative to current spend until spend and lead history is uploaded. "Explore with a sample company" on the sign-in page seeds a ready-made company.

The Decision Room shows the board at a round table. Each advisor visibly works through the metrics in its briefing, proposals travel to the solver at the centre, and statements type out. In demo mode (no API key) steps are paced so you can watch.

## The decision engine (`src/server`)

The spec's central rule holds: **agents never produce numbers.**

- **Board agents** (`board/agents.ts`, `board/llm.ts`). Claude (`claude-opus-5-5`) is called through `@anthropic-ai/sdk`, with structured outputs (zod schemas from spec §7.3), prompt caching on role prompts, and server-side refusal fallback. A failed call is retried once, then the agent is dropped and the omission is recorded. Agents can only propose levers they own.
- **Orchestrator** (`board/orchestrator.ts`). The 8-phase state machine from spec §8. Proposals run in parallel and in isolation. Objections must be one of four machine-readable forms: a constraint is added and the program re-solved, a parameter dispute widens the Monte Carlo prior, a missing option is added and quantified, and anything else becomes a note. The Challenger runs, and the tier is computed by code.
- **Quant core** (`quant/`)
  - `milp.ts`: compiles a multi-period budget-allocation MILP (spec Appendix A.1). It has concave Hill response curves linearized into segments, adstock carryover, binary hiring steps with ramp and diminishing returns, a cash floor in every month, and outbound absorption capacity. It solves with **HiGHS (WASM)** and gets shadow prices from an LP re-solve.
  - `quantify.ts`: 10,000-draw paired Monte Carlo on the nonlinear model (seeded, reproducible), P10/P50/P90, chance of beating today's plan, tornado sensitivity, and an epsilon-constraint frontier (Protect Cash / Balanced / Push Growth).
  - `scenario.ts`: the same model for the Scenario Lab.
- **Groundedness checker** (`board/groundedness.ts`). Deterministic. Every numeral in agent prose must resolve to a KPI, a solver output, a simulation percentile or an assumption. Otherwise the sentence is removed. Resolved numerals carry provenance into the UI.
- **Storage** (`store.ts`). JSON files under `.data/` for sessions (events, program object, package, overrides), the ledger and bookings. Swap for Postgres in production.

Without `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY` as a fallback) the app runs **scripted agents** and says so in the UI. The solver, simulation and checker still run for real.

## Deploying to Vercel

Vercel's filesystem is read-only and requests run on different instances, so the app needs a database there:

1. In the Vercel project, open **Storage**, choose **Upstash for Redis** from the Marketplace, create a database and connect it to the project. That adds `KV_REST_API_URL` and `KV_REST_API_TOKEN`; `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` work too.
2. Add `AUTH_SECRET` (a long random string) and, for live advisors, `GEMINI_API_KEY` and `GEMINI_MODEL`.
3. Redeploy.

Without a database the app shows a setup message instead of failing silently. Locally it stores data in `.data/`.

## Still to do before real customers

- **Auth**: email and password accounts stored in Redis (scrypt hashes, 5 failed attempts lock the account for 15 minutes) and an HMAC-signed session cookie. `AUTH_SECRET` is required in production; without it nobody can sign in. "Explore with a sample company" needs no account and gives each visitor a private copy of the sample data. Not yet built: password reset by email.
- **Data intake** is the onboarding interview and manual monthly totals. Ledger file upload and connectors are not built yet.
- **Booking emails** are not sent. Bookings are stored and appear in `/app/demo-requests`. Hook up an email provider and a video-link generator.
- Only the **budget allocation** decision class (channel spend and sales hiring) is modelled. Other questions abstain, as the spec intends.
- Model parameters are calibrated priors for the demo tenant, not fitted from data.

## Arabic / RTL

The language button (العربية / English) in the site nav, sign-in, onboarding and app header flips the whole UI to Arabic with a right-to-left layout. The choice is stored in a `lang` cookie and applied server-side (`<html lang dir>`).

The UI source stays English. `src/lib/i18n.tsx` swaps text, placeholders and aria labels at runtime from `src/lib/i18n-ar.ts` (`#` carries numbers through). To add or fix a string, edit that dictionary. Text without an entry stays in English. Agent prose written by a live model is not translated yet; scripted board text is covered by the dictionary.

## The standing plan

`/app/plan` turns the board's recommendations into a plan it owns and revises (`src/server/plan/engine.ts`).

- **Candidates** are quantified with the same response model and Monte Carlo as board sessions (hire one or two reps, raise outbound or Google, cut Meta after a geo-holdout test, raise utilization). Soft initiatives show the causal assumption behind them, and you can edit it.
- **Selection** is a HiGHS binary program: which initiative starts in which quarter, subject to a spend cap, the cash floor (cumulative), two starts per quarter, lead times, mutual exclusion (one or two reps) and precedence (test before the Meta cut).
- **Approval** is per quarter. It locks the quarter, writes each prediction to the ledger and generates monthly and weekly actions with owners and dates.
- **Loop**: monthly re-forecast changes estimates but never commitments; a formal re-plan only touches unlocked quarters; a reported variance re-convenes the board on that one initiative; recording an outcome in the ledger closes the initiative. Every change is an entry in the changelog. A locked quarter reopens only with a recorded reason.

Decisions that shaped this (first vertical, market order, name) are in `docs/decisions.md`.

## One definition per metric

`src/lib/metrics.ts` holds cash cover (cash ÷ monthly total cost) and runway (cash ÷ monthly burn). The cockpit, the board's frontier and the Scenario Lab all read it, and the frontier and Scenario Lab show today's value next to the month-12 figure.

## The tracking loop

Approve → steps → close → score, with nothing typed that the system can derive (`src/server/tracking.ts`).

- **Approve** a decision (Decision Room) or a plan quarter (Plan). The decision gets a ledger entry with machine-readable watch metrics; the quarter commits, writes a changelog entry and generates monthly actions and weekly steps.
- **Lifecycle** of every ledger entry is derived, never stored: Approved → In progress → Live → Ready to score → Scored, or Reversed. Steps (owner, named person, date, status) are edited in the Ledger's "In flight" tab or the Plan's week view.
- **Monthly close** is one inline card on the cockpit: four figures (last month shown as a placeholder, one tap to repeat it), only the watch metrics that can't be derived, at most one judgement question, partial saves, and a one-tap "nothing changed" skip. A complete close becomes a month on file.
- **Triggers**: each watch metric is checked against its threshold after every close. A fired trigger offers "Roll back this decision", which cancels open steps and writes the reversal to the ledger, the plan's changelog and the audit log.
- **Scoring** comes from the books (operating profit after go-live against the three months before, annualised, split across decisions live at the same time). A measured result, such as a holdout, can be entered instead.

## Recommendations

`/app/recommendations` (`src/server/recommendations.ts`) ranks what the board would do now: the plan's quantified candidates, monitoring rules that fired, and abstentions, the decision classes the board refuses to answer yet with the fix. Grouped as act now, this quarter and watch, and sorted by value at stake. Each card can convene the board, be added to the plan, or be dismissed with a reason. Dismissals hide the card for 90 days and are added to the company's "already ruled out" list.
