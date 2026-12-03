import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDown, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getStatus } from "@/lib/backend";
import { DRAWS, SEED } from "@/lib/engine";

export const metadata: Metadata = {
  title: "The model",
  description: "How Mashura works: language models write the argument, optimisation and simulation produce every number.",
};

// Reads the live provider switch from the backend, so render per request.
export const dynamic = "force-dynamic";

type Kind = "llm" | "math" | "data";

const KIND: Record<Kind, { label: string; dot: string; box: string }> = {
  llm: { label: "Language model", dot: "bg-brass", box: "border-brass/50 bg-brass/10" },
  math: { label: "Optimisation and simulation", dot: "bg-primary", box: "border-primary/40 bg-primary-soft" },
  data: { label: "Your data and records", dot: "bg-muted-foreground", box: "border-border bg-background" },
};

/** A board session, in order. Each step says who does it. */
const FLOW: { kind: Kind; step: string; title: string; text: string }[] = [
  { kind: "data", step: "Input", title: "Your numbers", text: "Monthly revenue, costs, cash, channel spend, team and pipeline, from onboarding and each monthly close." },
  { kind: "math", step: "Metric layer", title: "Snapshot and forecast", text: "KPIs, driver tree, forecasts chosen by backtest (linear, damped trend or seasonal), and the monitoring rules that raise alerts." },
  { kind: "llm", step: "Convene", title: "Chair frames the question", text: "Classifies the decision, seats the right advisors and names any inputs that are missing." },
  { kind: "llm", step: "Proposals", title: "Advisors propose in parallel", text: "Finance, marketing, sales, people. Each proposes options using only the levers it owns." },
  { kind: "math", step: "Quantification", title: "Solver and simulation", text: `Options are compiled into a mixed-integer program and solved with HiGHS, then stress-tested with ${DRAWS.toLocaleString()} paired Monte Carlo draws.` },
  { kind: "llm", step: "Debate", title: "Machine-readable objections", text: "An objection must be a constraint, a disputed estimate or a missing option. Each one is applied and the numbers are re-run." },
  { kind: "llm", step: "Challenge", title: "Challenger attacks the leader", text: "Required in every session. Finds the weakest assumption, the downside case and what would change the answer." },
  { kind: "math", step: "Ranking", title: "The solver's ranking is final", text: "Options are ordered by expected operating profit within every constraint. The language models cannot reorder them." },
  { kind: "llm", step: "Arbitration", title: "Chair explains the decision", text: "Writes the rationale for the CEO, copying numbers only from the solver's table." },
  { kind: "math", step: "Check", title: "Groundedness checker", text: "Every numeral in the prose is matched to a computed fact. A sentence with an unmatched number is deleted." },
  { kind: "data", step: "Output", title: "Decision package and ledger", text: "Recommendation, ranges, watch metrics and steps. Approved decisions are tracked and scored against your books." },
];

const AGENTS: [string, string, string][] = [
  ["Chair", "Frames the question, seats advisors, writes the final explanation", "Convene, arbitration"],
  ["CFO", "Cash, margins, cost levers", "Proposals, debate"],
  ["CMO", "Channel spend: Meta, Google, outbound", "Proposals, debate"],
  ["CSO", "Sales hiring and pipeline", "Proposals, debate"],
  ["CHRO", "Hiring cost, ramp and reversibility", "Proposals, debate"],
  ["Challenger", "Attacks the leading option", "Challenge"],
  ["Quant", "Not a language model: the solver and simulation below", "Quantification"],
];

const ALGORITHMS: { name: string; where: string; what: string; math?: string }[] = [
  {
    name: "Response model",
    where: "Every forecast of an option's effect",
    what: "Each channel has diminishing returns (Hill saturation) and carry-over from past spend (adstock). New hires produce on a ramp, capped by how many leads the team can absorb.",
    math: "a_t = x_t + λ·a_{t−1}     y = M · a^α / (k^α + a^α)",
  },
  {
    name: "Mixed-integer program (HiGHS)",
    where: "Board sessions: the optimal option",
    what: "Chooses monthly spend per channel and a whole number of hires to maximise operating profit. The saturation curve is linearised into 10 segments with decreasing slopes, so no extra binaries are needed.",
    math: "max Σ profit_t   s.t.  cash_t ≥ floor ∀t,  outbound ≤ capacity,  hires ∈ ℤ⁺",
  },
  {
    name: "Shadow prices",
    where: "Which constraint is costing you",
    what: "After the integer solve, the hires are fixed and the problem is re-solved as a linear program. Its duals price one more unit of cash floor or outbound capacity.",
  },
  {
    name: "Chance-constrained cash floor",
    where: "Board sessions: the optimal option",
    what: "The solver plans on expected responses, so its plan can sit right on the cash floor. It also has to keep cash above the floor in a stress case where every change it makes comes in worse than expected (added response lower, response given up by a cut larger, new reps less productive), so risky moves pay for their own uncertainty. The stress level is the smallest one whose plan keeps cash above the floor in at least 90% of simulated futures.",
    math: "cash_t − Σ_j risk_j(z)·|change_j| ≥ floor ∀t,   z = min{ z : P_sim(cash_t ≥ floor ∀t) ≥ 0.9 }",
  },
  {
    name: "Paired Monte Carlo",
    where: "Ranges, probability of beating today's plan",
    what: `${DRAWS.toLocaleString()} vectorised draws over response-curve, ramp and capacity priors (seed ${SEED}). Every option sees the same draws, so comparisons are fair. Same inputs and seed always give the same result.`,
    math: "P(option beats baseline) = share of draws where profit_option > profit_baseline",
  },
  {
    name: "Sensitivity and frontier",
    where: "What the answer depends on",
    what: "A tornado that moves each parameter across its own P10–P90 range, so a well-known parameter shows a short bar and an uncertain one a long bar, and a trade-off frontier between revenue growth and profit.",
  },
  {
    name: "Portfolio optimiser",
    where: "The standing plan",
    what: "A second HiGHS model picks which initiatives start in which quarter under a spend cap, a cash floor, a limit on concurrent starts, lead times, prerequisites and mutually exclusive choices.",
    math: "start_{i,q} ∈ {0,1}   Σ_q start_{i,q} ≤ 1   start_j ≤ Σ_{q'<q} start_{i,q'} (prerequisite)",
  },
  {
    name: "Joint plan simulation",
    where: "The plan's goal and its range",
    what: "The chosen initiatives are simulated together on shared draws, including how they interact (new reps raise how much outbound budget the team can absorb). The goal's low end is the P10 of the whole plan, not the sum of each initiative's P10.",
    math: "goal_P10 = P10(Σ_i gain_i + interaction)   ≠   Σ_i P10(gain_i)",
  },
  {
    name: "Scenario Lab",
    where: "Interactive what-ifs",
    what: "The same response model and Monte Carlo on 2,000 draws, fast enough to move sliders. Presets (protect cash, balanced, push growth) come from the solver.",
  },
  {
    name: "Forecasts and monitoring",
    where: "Dashboard alerts",
    what: "A model ladder: linear trend, damped trend (Holt) and, with 24+ months of history, a seasonal model (Holt-Winters). The one with the lowest error predicting each recent month from the months before it is used. Rules fire when a month lands outside the range forecast from the prior months, revenue falls behind plan, one client grows too large, or utilisation drops.",
  },
  {
    name: "Groundedness checker",
    where: "Every sentence the advisors write",
    what: "Extracts each number, resolves it against the fact registry (snapshot, solver output, simulation percentiles, assumptions) within rounding tolerance, and tags its source for the \"show source\" links. A written + or − must match the fact's sign, and bare whole numbers must match exactly.",
  },
  {
    name: "Scoring and attribution",
    where: "Decision ledger",
    what: "Before-and-after from your monthly closes, annualised, and split across decisions that overlap in time.",
  },
  {
    name: "Learning from results",
    where: "Every number after a decision is scored",
    what: "Scored decisions recalibrate the model. Realised ÷ predicted, pooled on the log scale and shrunk towards no change, adjusts channel response, rep productivity and utilisation capture. The share of results inside their P10–P90 range (target 80%) widens or narrows every range.",
    math: "m = exp( Σ log(realised/predicted) / (n + 3) )     σ' = σ · z₀.₈ / z_observed",
  },
  {
    name: "Board report (PDF)",
    where: "Dashboard: Board report (PDF)",
    what: "A printable report built with ReportLab from the same engine: summary, KPIs, revenue forecast, cash outlook, risks, recommendations, the plan, the decision ledger with the model's track record, and the methods used.",
  },
];

/* ---------------------------------------------------------------- App map */

type Tech = "llm" | "opt" | "sim" | "stats" | "rules";

const TECH: Record<Tech, { label: string; chip: string; dot: string }> = {
  llm: { label: "Language model", chip: "bg-brass/15 text-foreground ring-brass/40", dot: "bg-brass" },
  opt: { label: "Optimisation", chip: "bg-primary-soft text-primary ring-primary/30", dot: "bg-primary" },
  sim: { label: "Simulation", chip: "bg-info-soft text-info ring-info/30", dot: "bg-info" },
  stats: { label: "Statistics", chip: "bg-warning-soft text-warning ring-warning/30", dot: "bg-warning" },
  rules: { label: "Rules and checks", chip: "bg-muted text-muted-foreground ring-border", dot: "bg-muted-foreground" },
};
const TECH_ORDER: Tech[] = ["llm", "opt", "sim", "stats", "rules"];

/** Every screen in the order a CEO meets it, and what powers each one. */
const SCREENS: { n: string; name: string; route: string; does: string; tech: Tech[]; how: [Tech, string][] }[] = [
  {
    n: "01",
    name: "Account",
    route: "/sign-in",
    does: "Create an account or sign in.",
    tech: ["rules"],
    how: [["rules", "Passwords hashed with scrypt and a per-user salt; 5 wrong attempts lock the account for 15 minutes; signed session cookie."]],
  },
  {
    n: "02",
    name: "Onboarding",
    route: "/onboarding",
    does: "Your company's numbers, team, channels and goals, in a few steps.",
    tech: ["rules"],
    how: [["rules", "Industry templates pre-fill sensible fields. An intake-confidence score shows which analyses your answers unlock and what is still missing."]],
  },
  {
    n: "03",
    name: "Dashboard",
    route: "/app",
    does: "Your KPIs, what moved them, the risks, and what to decide next.",
    tech: ["stats", "rules"],
    how: [
      ["stats", "Each KPI has a forecast chosen by backtest (linear, damped trend or seasonal) with a residual-based interval, so you see whether a month landed inside its expected range."],
      ["rules", "Monitoring rules raise alerts: a month outside its interval, revenue behind plan, one client too large, utilisation too low. The driver tree splits the change into its parts arithmetically."],
    ],
  },
  {
    n: "04",
    name: "Monthly close",
    route: "/app (card at the top)",
    does: "Confirm the month's actual numbers.",
    tech: ["stats", "rules"],
    how: [
      ["rules", "Asks only the questions that are due, then updates the snapshot, the forecasts and the alerts."],
      ["stats", "Each close feeds the before-and-after scoring of decisions already in flight."],
    ],
  },
  {
    n: "05",
    name: "Recommendations",
    route: "/app/recommendations",
    does: "What the board would do now, without being asked, ranked by value at stake.",
    tech: ["opt", "sim", "rules"],
    how: [
      ["sim", "Every candidate initiative is run through the response model and Monte Carlo to estimate its operating-profit gain and range."],
      ["opt", "Candidates are checked against the plan's constraints (budget, mutually exclusive choices, prerequisites) before they can be added."],
      ["rules", "Alerts and \"not yet\" items explain why something isn't worth acting on yet."],
    ],
  },
  {
    n: "06",
    name: "Decision Room",
    route: "/app/decision-room",
    does: "Ask the board a question and get a decision package.",
    tech: ["llm", "opt", "sim", "rules"],
    how: [
      ["llm", "The Chair frames the question; advisors propose, object and explain; the Challenger attacks the leader. Words only."],
      ["opt", "Options become a mixed-integer program solved with HiGHS; the solver's ranking is final."],
      ["sim", `${DRAWS.toLocaleString()} paired Monte Carlo draws give each option its range and its chance of beating today's plan.`],
      ["rules", "The groundedness checker deletes any sentence whose number can't be traced to your data or the solver."],
    ],
  },
  {
    n: "07",
    name: "Plan",
    route: "/app/plan",
    does: "One annual goal and the initiatives that reach it, a quarter at a time.",
    tech: ["opt", "sim", "rules"],
    how: [
      ["opt", "A portfolio optimiser (HiGHS, binary start decisions) picks which initiatives start in which quarter under a spend cap, a cash floor, lead times, prerequisites and exclusive choices."],
      ["sim", "Each initiative's gain comes from the same response model and Monte Carlo; the goal simulates the whole plan together, interactions included."],
      ["rules", "Rolling horizon: monthly re-forecast, re-plan at quarter boundaries, the current quarter locked, every change written to a changelog."],
    ],
  },
  {
    n: "08",
    name: "Decision Ledger",
    route: "/app/ledger",
    does: "Every approved decision: its steps while in flight, then predicted against actual.",
    tech: ["stats", "rules"],
    how: [
      ["rules", "Lifecycle is derived, never typed in: approved, in progress, live, measurable, scored, reversed. Watch metrics fire only on closes saved after approval."],
      ["stats", "Before-and-after from your monthly closes, annualised and split across decisions that overlap. Scored results shift the model's response levels and widen or narrow its ranges."],
    ],
  },
  {
    n: "09",
    name: "Scenario Lab",
    route: "/app/scenario-lab",
    does: "Move levers and see the effect on profit and cash instantly.",
    tech: ["sim", "opt", "rules"],
    how: [
      ["sim", "The same response model on 2,000 Monte Carlo draws, fast enough for sliders, with a sensitivity breakdown per lever."],
      ["opt", "Presets (protect cash, balanced, push growth) are solved by HiGHS, not hand-picked."],
      ["rules", "Warnings when a lever goes past what your data supports."],
    ],
  },
  {
    n: "10",
    name: "Data Health",
    route: "/app/data-health",
    does: "How complete and consistent your numbers are.",
    tech: ["rules"],
    how: [["rules", "Quality gates on coverage and consistency. When a gate fails, the board abstains instead of guessing."]],
  },
  {
    n: "11",
    name: "Ask an advisor",
    route: "Any screen",
    does: "A follow-up question to one advisor.",
    tech: ["llm"],
    how: [["llm", "One advisor answers in its role, with your current numbers as context. It explains; it doesn't calculate new figures."]],
  },
];

function Chip({ t }: { t: Tech }) {
  return <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", TECH[t].chip)}>{TECH[t].label}</span>;
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{children}</p>;
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {(Object.keys(KIND) as Kind[]).map((k) => (
        <span key={k} className="inline-flex items-center gap-2">
          <span className={cn("size-2.5 rounded-full", KIND[k].dot)} />
          {KIND[k].label}
        </span>
      ))}
    </div>
  );
}

export default async function ModelPage() {
  const status = await getStatus();
  const live = status?.llm === "live";
  const reason = status ? status.scripted_reason : "the backend is not reachable";

  return (
    <>
      {/* Header */}
      <section className="border-b">
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-16 sm:px-6 sm:py-20">
          <Eyebrow>The model</Eyebrow>
          <h1 className="max-w-3xl font-display text-4xl leading-tight tracking-[-0.01em] sm:text-5xl">Language models write the argument. Optimisation produces every number.</h1>
          <p className="max-w-2xl text-lg text-muted-foreground">
            Mashura has two layers. The advisors are language models that frame, propose, object and explain. The numbers come from a solver and a simulation that give the same answer for the same inputs, every time.
          </p>
          <div className="inline-flex flex-wrap items-center gap-2 rounded-md border bg-card px-3 py-2 text-sm">
            <span className={cn("size-2 rounded-full", live ? "bg-primary" : "bg-muted-foreground")} />
            {live ? (
              <span>
                Right now: advisors run live on <span className="font-medium">{status?.model}</span>.
              </span>
            ) : (
              <span>{`Right now: advisor text is pre-written because ${reason}. The solver and simulation run for real.`}</span>
            )}
          </div>
        </div>
      </section>

      {/* App map: every screen and what powers it */}
      <section className="border-b">
        <div className="mx-auto max-w-6xl space-y-10 px-4 py-16 sm:px-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl space-y-3">
              <Eyebrow>Across the app</Eyebrow>
              <h2 className="font-display text-3xl tracking-[-0.01em]">Which technique powers each screen</h2>
              <p className="text-muted-foreground">The language model is used in two places only. Everything numeric is optimisation, simulation, statistics or plain rules.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {TECH_ORDER.map((t) => (
                <Chip key={t} t={t} />
              ))}
            </div>
          </div>

          {/* At a glance */}
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-[0.08em] text-muted-foreground">
                <tr>
                  <th className="px-3 py-3 text-start font-semibold sm:px-4">Screen</th>
                  {TECH_ORDER.map((t) => (
                    <th key={t} className="px-1.5 py-3 text-center font-semibold sm:px-3" title={TECH[t].label}>
                      <span className="inline-flex items-center gap-1.5">
                        <span className={cn("size-2.5 rounded-full sm:size-2", TECH[t].dot)} aria-label={TECH[t].label} />
                        <span className="hidden md:inline">{TECH[t].label}</span>
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {SCREENS.map((sc) => (
                  <tr key={sc.n}>
                    <td className="px-3 py-2.5 sm:px-4">
                      <a href={`#screen-${sc.n}`} className="font-medium hover:underline">
                        {sc.name}
                      </a>
                    </td>
                    {TECH_ORDER.map((t) => (
                      <td key={t} className="px-1.5 py-2.5 text-center sm:px-3">
                        {sc.tech.includes(t) ? <span className={cn("inline-block size-3 rounded-full", TECH[t].dot)} aria-label={TECH[t].label} /> : <span className="text-muted-foreground/40" aria-hidden>·</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Screen by screen, in the order a CEO meets them */}
          <ol className="relative space-y-4 border-s ps-6 sm:ps-8">
            {SCREENS.map((sc) => (
              <li key={sc.n} id={`screen-${sc.n}`} className="relative scroll-mt-24">
                <span className="absolute -start-[calc(1.5rem+5px)] top-5 size-2.5 rounded-full bg-foreground sm:-start-[calc(2rem+5px)]" aria-hidden />
                <div className="rounded-md border bg-card p-5">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                        <span dir="ltr">{sc.n}</span> · <span dir="ltr">{sc.route}</span>
                      </p>
                      <p className="mt-1 font-display text-xl">{sc.name}</p>
                      <p className="mt-1 text-sm text-muted-foreground">{sc.does}</p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {sc.tech.map((t) => (
                        <Chip key={t} t={t} />
                      ))}
                    </div>
                  </div>
                  <ul className="mt-4 space-y-2.5 border-t pt-4">
                    {sc.how.map(([t, text], i) => (
                      <li key={i} className="grid gap-1 text-sm sm:grid-cols-[9.5rem_1fr] sm:gap-4">
                        <span className="inline-flex items-center gap-2 font-medium">
                          <span className={cn("size-2 shrink-0 rounded-full", TECH[t].dot)} />
                          {TECH[t].label}
                        </span>
                        <span className="text-muted-foreground">{text}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Flow */}
      <section className="border-b bg-card">
        <div className="mx-auto max-w-6xl space-y-8 px-4 py-16 sm:px-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="space-y-3">
              <Eyebrow>Inside the Decision Room</Eyebrow>
              <h2 className="font-display text-3xl tracking-[-0.01em]">One board session, step by step</h2>
            </div>
            <Legend />
          </div>
          <ol className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {FLOW.map((f, i) => (
              <li key={f.step} className={cn("relative flex flex-col gap-2 rounded-md border p-4", KIND[f.kind].box)}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    <span dir="ltr">{String(i + 1).padStart(2, "0")}</span> · <span>{f.step}</span>
                  </span>
                  <span className={cn("size-2.5 shrink-0 rounded-full", KIND[f.kind].dot)} aria-label={KIND[f.kind].label} />
                </div>
                <p className="font-medium">{f.title}</p>
                <p className="text-sm text-muted-foreground">{f.text}</p>
                {i < FLOW.length - 1 ? (
                  <ArrowDown className="absolute -bottom-3 start-1/2 z-10 size-4 -translate-x-1/2 rounded-full bg-card text-muted-foreground md:hidden rtl:translate-x-1/2" aria-hidden />
                ) : null}
              </li>
            ))}
          </ol>
          <p className="max-w-3xl text-sm text-muted-foreground">
            After approval, the loop continues: each monthly close updates the snapshot, scores decisions that have been live long enough, checks their watch metrics, and feeds the gap between predicted and realised back into the priors.
          </p>
        </div>
      </section>

      {/* LLM layer */}
      <section className="border-b">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-6 lg:grid-cols-[1fr_1.4fr]">
          <div className="space-y-4">
            <Eyebrow>Layer 1 · Language model</Eyebrow>
            <h2 className="font-display text-3xl tracking-[-0.01em]">The advisors</h2>
            <p className="text-muted-foreground">Each advisor is the same runtime with a different role prompt, set of levers and output schema. They are fenced in on purpose.</p>
            <ul className="space-y-3 text-sm">
              {[
                ["Provider", "Set by LLM_PROVIDER: Google Gemini (gemini-3.6-flash), or Qwen3-4B-Instruct running on Mashura's own server through llama.cpp, so prompts never leave it. Both are called from the Django backend with the same schemas and checks."],
                ["Structured output", "Every call must return JSON that matches the advisor's schema. Anything else is rejected."],
                ["One call per phase", "Advisors in the same phase run in parallel. Thinking effort is low for proposals and debate, medium for challenge and arbitration."],
                ["Failure handling", "A failed call is retried once with back-off. If it fails again the advisor is dropped, the session continues, and the omission is recorded on the package."],
                ["Off switch", "NO_BACKEND=1 turns the model off completely. Advisors use pre-written text and everything numeric still runs."],
              ].map(([k, v]) => (
                <li key={k} className="grid grid-cols-[8.5rem_1fr] gap-3 border-t pt-3">
                  <span className="font-medium">{k}</span>
                  <span className="text-muted-foreground">{v}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-start text-xs uppercase tracking-[0.1em] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold">Seat</th>
                  <th className="px-4 py-3 text-start font-semibold">Owns</th>
                  <th className="px-4 py-3 text-start font-semibold">Speaks in</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {AGENTS.map(([seat, owns, phase]) => (
                  <tr key={seat}>
                    <td className="px-4 py-3 font-medium">
                      <span className="inline-flex items-center gap-2">
                        <span className={cn("size-2 rounded-full", seat === "Quant" ? "bg-primary" : "bg-brass")} />
                        {seat}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{owns}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{phase}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">What the advisors may not do: compute an outcome, change the ranking, or state a number the checker cannot trace.</p>
          </div>
        </div>
      </section>

      {/* Optimisation layer */}
      <section className="border-b bg-card">
        <div className="mx-auto max-w-6xl space-y-8 px-4 py-16 sm:px-6">
          <div className="max-w-2xl space-y-3">
            <Eyebrow>Layer 2 · Optimisation and simulation</Eyebrow>
            <h2 className="font-display text-3xl tracking-[-0.01em]">The engine room</h2>
            <p className="text-muted-foreground">Deterministic code, run on the server. Money is held in thousands of EGP inside the solver for numerical stability.</p>
          </div>
          <div className="grid gap-px overflow-hidden rounded-md border bg-border md:grid-cols-2">
            {ALGORITHMS.map((a) => (
              <div key={a.name} className="space-y-2 bg-background p-6">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="font-display text-xl">{a.name}</p>
                  <p className="text-xs text-muted-foreground">{a.where}</p>
                </div>
                <p className="text-sm text-muted-foreground">{a.what}</p>
                {a.math ? (
                  <pre dir="ltr" className="whitespace-pre-wrap break-words rounded bg-muted/60 px-3 py-2 font-mono text-xs leading-relaxed">
                    {a.math}
                  </pre>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Guarantees */}
      <section>
        <div className="mx-auto max-w-6xl space-y-8 px-4 py-16 sm:px-6">
          <div className="max-w-2xl space-y-3">
            <Eyebrow>What this buys you</Eyebrow>
            <h2 className="font-display text-3xl tracking-[-0.01em]">Answers you can audit</h2>
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            {[
              ["Reproducible", `Same inputs and seed give the same numbers. Every package records the solver, seed, draws and runtime.`],
              ["Traceable", "Every figure in the explanation links to where it came from: your data, the solver or the simulation."],
              ["Scored", "Approved decisions are measured against your monthly closes. The model is judged on what actually happened."],
            ].map(([k, v]) => (
              <div key={k} className="space-y-2 border-t pt-4">
                <p className="font-medium">{k}</p>
                <p className="text-sm text-muted-foreground">{v}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild>
              <Link href="/sign-in">
                Try the sample company <ArrowRight className="rtl:rotate-180" />
              </Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href="/book-demo">Book a demo</Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
