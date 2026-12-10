import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BandChart } from "@/components/charts/charts";
import { OptionRanges, ResponseCurves } from "@/components/flow/flow-charts";
import { AGENTS } from "@/lib/agents";
import type { AgentId } from "@/lib/types";
import { cn } from "@/lib/utils";
import { k } from "@/lib/flow-format";
import F from "@/lib/flow-snapshot.json";

export const metadata: Metadata = {
  title: "The flow, step by step",
  description: "Three questions from a small course business, answered end to end: what the AI writes, what the math computes, and the checks in between.",
};

/* ------------------------------------------------------------------ helpers */

type Who = "llm" | "math" | "code";
const WHO: Record<Who, { label: string; cls: string; dot: string }> = {
  llm: { label: "AI writes words", cls: "bg-brass/15 text-foreground ring-brass/40", dot: "bg-brass" },
  math: { label: "Math computes numbers", cls: "bg-primary-soft text-primary ring-primary/30", dot: "bg-primary" },
  code: { label: "Code checks", cls: "bg-muted text-muted-foreground ring-border", dot: "bg-muted-foreground" },
};

function Badge({ who }: { who: Who }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", WHO[who].cls)}>
      <span className={cn("size-2 rounded-full", WHO[who].dot)} />
      {WHO[who].label}
    </span>
  );
}

function Step({ who, title, children }: { who: Who; title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3 rounded-md border bg-card p-5">
      <div className="flex flex-wrap items-center gap-2">
        <Badge who={who} />
        <h3 className="font-medium">{title}</h3>
      </div>
      {children}
    </div>
  );
}

function Question({ id, n, q, children }: { id: string; n: number; q: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-b">
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-14 sm:px-6">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Question {n}</p>
        <h2 className="font-display text-3xl tracking-[-0.01em]">&ldquo;{q}&rdquo;</h2>
        {children}
      </div>
    </section>
  );
}

function Formula({ children }: { children: React.ReactNode }) {
  return (
    <div className="num overflow-x-auto rounded-md bg-muted/50 px-3 py-2 text-sm" dir="ltr">
      {children}
    </div>
  );
}

function Table({ head, rows }: { head: string[]; rows: React.ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="num w-full text-sm">
        <thead className="bg-muted/50 text-xs text-muted-foreground">
          <tr>
            {head.map((h, i) => (
              <th key={h} className={cn("px-3 py-2 font-medium", i ? "text-end" : "text-start")}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={cn("px-3 py-2", j ? "text-end" : "text-start")}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const TIER: Record<string, { label: string; cls: string }> = {
  recommended: { label: "Recommended", cls: "border-success/40 bg-success/10" },
  directional: { label: "Best estimate", cls: "border-brass/40 bg-brass/10" },
  needs_input: { label: "Needs more input", cls: "border-danger/40 bg-danger/10" },
};

function Verdict({ tier, reason }: { tier: string; reason: string }) {
  const t = TIER[tier] ?? TIER.directional;
  return (
    <div className={cn("rounded-md border p-4 text-sm", t.cls)}>
      <span className="font-semibold">{t.label}. </span>
      {reason}
    </div>
  );
}

const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const dec = (v: number) => v.toFixed(2).replace("-", "−");
const pct = (v: number) => `${Math.round(v * 100)}%`;
const RANGE_NOTE = "Bar: P10 to P90 of 10,000 simulated futures. Tick: the median. Vertical line: zero, no better than not doing it.";

/* ------------------------------------------------------------------ data */

const C = F.company;
const A = F.ads;
const P = F.pricing;
const L = F.location;
const G = F.grow;
const gp = C.revenue - C.direct;
const meta = A.channels.find((c) => c.id === "meta")!;
const planText = (id: string) =>
  Object.entries(A.plans[id as keyof typeof A.plans] ?? {})
    .filter(([, v]) => v > 0)
    .map(([ch, v]) => `${ch === "meta" ? "Meta" : "Google"} ${n0(v)}`)
    .join(" · ");
const adsOpts = A.options.map((o) => ({ ...o, title: o.option_id === "opt-optimal" ? "Solver's best mix" : o.title }));
// Arc elasticity as the engine computes it: each change against the midpoint of old and new.
const dU = (P.inputs.units - P.inputs.past_units) / ((P.inputs.units + P.inputs.past_units) / 2);
const dP = (P.inputs.price - P.inputs.past_price) / ((P.inputs.price + P.inputs.past_price) / 2);
const arc = dU / dP;
const locSmall = L.options.find((o) => o.option_id === "loc-small")!;
const locOpen = L.options.find((o) => o.option_id === "loc-open")!;
const locPilot = L.options.find((o) => o.option_id === "loc-pilot")!;

// Every statistical and optimisation method the engine uses, with where it appears in the example above.
const METHODS: [string, string, string, string][] = [
  ["Hill response curve with adstock", "Profit from a channel grows with spend but flattens (diminishing returns); part of each month's ad effect carries into the next.", "Question 1", "gross profit = M × a^α ÷ (a^α + k^α), a = spend ÷ (1 − λ); Meta λ = 0.3, α = 0.9"],
  ["Mixed-integer linear programming (HiGHS)", "Finds the best monthly budget and hiring plan. Curves are cut into straight segments so an exact solver can use them; hires are whole numbers.", "Question 1", "12 months, cash floor every month, profit discounted at 22% a year"],
  ["Monte Carlo simulation", "Runs every option through 10,000 possible futures where the inputs are a bit better or worse than expected, to show a range instead of one number.", "Questions 1, 2, 3", "10,000 paired draws, fixed seed (the same question gives the same numbers); lognormal priors"],
  ["Percentiles (P10, P50, P90)", "Summarise the 10,000 futures: a bad case, the typical case and a good case.", "All tables and bands", "P10 = 1 in 10 futures is worse; P50 = median"],
  ["Chance constraint with stress tuning", "No plan may push cash below your floor in more than 1 future in 10. The solver is re-run with a tougher stress level until that holds.", "Questions 1 and 3", "breach ≤ 10% of simulations"],
  ["Bayesian updating (normal–normal)", "Combines what is typical for businesses with what your own history shows, weighting each by how certain it is.", "Question 2", "price sensitivity starts from a sector prior (± 0.5); a past price change counts only as much as the business's own monthly noise allows"],
  ["Arc elasticity", "Measures how strongly buyers reacted to a past price change.", "Question 2", "% change in units ÷ % change in price, each against the midpoint of old and new"],
  ["Sample average approximation", "Tries every candidate price in all 10,000 futures and keeps the one with the highest average profit.", "Question 2", "prices 70% to 160% of today's, in steps of about 1%"],
  ["Discounted cash flow and payback", "Adds up 36 months of cash from a new site, valuing later money less, and finds the month it pays back.", "Question 3", "net present value at 22% a year; break-even customers = fixed costs ÷ margin per customer"],
  ["Real option (pilot)", "Values a 3-month trial that only continues if the trial shows enough customers.", "Question 3", "continue if revealed demand ≥ 1.1 × break-even"],
  ["Thompson sampling", "Splits a small test budget between channels in proportion to each one's chance of being the best, so the test learns fast without wasting money.", "Question 1", "chance of being best = share of the 10,000 futures a channel wins; under 10% gets nothing"],
  ["Forecasting with backtest selection", "Same as last month, linear trend, damped trend (Holt) and, with 24+ months, a seasonal model (Holt–Winters). Each predicts your past months again and again; a more complex one is used only if it is clearly better. The range comes from its past misses.", "Dashboard and report", "a model must beat the simpler one by 5%; range = forecast ± 85th percentile of past % misses"],
  ["Robust outlier check (trend + MAD)", "Draws a robust trend line first, then flags months far from it, so growth doesn't look unusual and one odd month can't distort the test.", "Data Health", "beyond 4 median absolute deviations from a Theil–Sen trend"],
  ["Calibration with Bayesian shrinkage", "After decisions are scored, response levels and range widths are adjusted toward what actually happened, only part of the way so one lucky result can't swing the model.", "Learning loop", "prior strength 3 decisions; P10–P90 ranges should contain 80% of results"],
  ["Goal-seek over seven levers", "Builds a plan for a goal step by step, each time taking the move with the best trade-off across ads, hires, price, retention, partners, supplier costs and overhead, then checks it in 2,000 futures.", "Question 4", "keeps profit only if it does so in 9 of 10 futures; otherwise a safe plan drops the least certain levers"],
  ["Deterministic groundedness check", "Every number the AI writes is matched against computed values; a sentence with an unmatched number is deleted.", "Every AI answer", "match within display rounding; signs must agree"],
];

const BOARD_IDS: AgentId[] = ["chair", "cfo", "cmo", "cso", "chro", "coo", "risk", "challenger"];

/* ------------------------------------------------------------------ page */

export default function FlowPage() {
  return (
    <>
      {/* Header */}
      <section className="border-b">
        <div className="mx-auto max-w-5xl space-y-6 px-4 py-16 sm:px-6">
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">The flow, step by step</p>
          <h1 className="max-w-4xl font-display text-4xl leading-tight tracking-[-0.01em] sm:text-5xl">One small course business, four questions, every number shown.</h1>
          <p className="max-w-3xl text-lg text-muted-foreground">
            {`${C.name} teaches one course. Its owner asks the board four questions: how to get more students from ads, whether to raise the price, whether to open a second lab, and how to grow sales 20% without losing profit. The numbers below come from running the real engine on this example; the app shows the same ones.`}
          </p>
          <nav aria-label="Questions" className="flex flex-wrap gap-2 text-sm">
            {[
              ["ads", "1 · More students from ads"],
              ["price", "2 · The course price"],
              ["lab", "3 · A second lab"],
              ["grow", "4 · Grow sales 20%"],
              ["board", "The board and its prompts"],
              ["methods", "Statistical methods"],
              ["checks", "Safety checks"],
            ].map(([id, label]) => (
              <a key={id} href={`#${id}`} className="rounded-full border bg-card px-3 py-1 hover:underline">
                {label}
              </a>
            ))}
            <Link href="/flow/concepts" className="inline-flex items-center gap-1 rounded-full border border-primary px-3 py-1 font-medium text-primary hover:bg-primary-soft">
              Business words explained
            </Link>
            <Link href="/flow/models" className="inline-flex items-center gap-1 rounded-full bg-primary px-3 py-1 font-medium text-primary-foreground hover:bg-primary/90">
              Learn each model
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </nav>
        </div>
      </section>

      {/* The company and who does what */}
      <section className="border-b bg-card">
        <div className="mx-auto grid max-w-5xl gap-8 px-4 py-14 sm:px-6 lg:grid-cols-2">
          <div className="space-y-4">
            <h2 className="font-display text-2xl">{`The example: ${C.name}`}</h2>
            <Table
              head={["Each month", "EGP"]}
              rows={[
                [`${C.students} students × ${n0(C.price)}`, n0(C.revenue)],
                ["Payment fees and materials", `−${n0(C.direct)}`],
                ["Rent", "−6,000"],
                ["Instructor", "−6,000"],
                ["Meta ads", `−${n0(C.meta)}`],
                [<span key="p" className="font-medium">Profit</span>, <span key="v" className="font-medium">{n0(C.profit)}</span>],
              ]}
            />
            <p className="text-sm text-muted-foreground">
              {`${C.enquiries} people ask each month and 1 in 4 buys. About ${C.ad_share}% of students come from the ads. Cash in the bank: EGP ${n0(C.cash)}; the owner never wants it below EGP ${n0(C.floor)}.`}
            </p>
          </div>
          <div className="space-y-4">
            <h2 className="font-display text-2xl">Who does what</h2>
            <ul className="space-y-3 text-sm">
              <li className="space-y-1">
                <Badge who="llm" />
                <p className="text-muted-foreground">
                  <span className="font-medium text-foreground" dir="ltr">
                    Google {F.llm.model}
                  </span>
                  <br />
                  Understands the question, argues for options and explains the result. It is never allowed to produce a number.
                </p>
              </li>
              <li className="space-y-1">
                <Badge who="math" />
                <p className="text-muted-foreground">{`Response curves, an optimiser (HiGHS), ${n0(F.draws)} simulated futures (Monte Carlo), a price model that learns from your past prices, a cash-flow model for a new site, Thompson sampling for ad tests, and a goal-seek over seven levers.`}</p>
              </li>
              <li className="space-y-1">
                <Badge who="code" />
                <p className="text-muted-foreground">Decides how confident the answer may sound, blocks any plan that risks the cash floor, and deletes any sentence with a number the math didn&apos;t produce.</p>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* 1. Ads */}
      <Question id="ads" n={1} q={A.question}>
        <Step who="llm" title="The marketing advisor proposes">
          <blockquote className="border-s-2 border-brass ps-3 text-sm italic">{A.proposal.position}</blockquote>
          <p className="text-sm text-muted-foreground">Two options, as levers and no numbers of its own:</p>
          <ul className="list-disc ps-5 text-sm text-muted-foreground">
            {A.proposal.options.map((o) => (
              <li key={o.title}>{o.title}</li>
            ))}
          </ul>
        </Step>

        <Step who="math" title="How much profit each pound of ads brings (response curve)">
          <p className="text-sm text-muted-foreground">
            {`Ads have diminishing returns: the first pounds find the keenest students, later pounds find fewer. The curve is fitted so that today's EGP ${n0(meta.current)} on Meta brings ${C.ad_share}% of the gross profit.`}
          </p>
          <Formula>
            Meta today: {C.ad_share}% × (24,000 − 2,400) = {C.ad_share}% × {n0(gp)} = EGP {n0(A.meta_now_gp)} gross profit a month
          </Formula>
          <ResponseCurves channels={A.channels} step={A.step} />
          <p className="text-xs text-muted-foreground">Google has never been tried here, so its curve is a careful guess sized to this business, and it is drawn with much more uncertainty.</p>
        </Step>

        <Step who="math" title="Compare the options over 12 months">
          <p className="text-sm text-muted-foreground">
            {`The optimiser also looks for the best mix itself, with no new hires and the cash floor protected. Each option is then run through ${n0(F.draws)} futures where the curves are a bit better or worse than expected.`}
          </p>
          <OptionRanges options={adsOpts} note={RANGE_NOTE} />
          <Table
            head={["Option", "Monthly ads", "Profit gain in 12 months (median)", "Chance it beats today"]}
            rows={adsOpts.map((o) => [o.title, planText(o.option_id), `${o.p50 >= 0 ? "+" : ""}${k(o.p50)}`, pct(o.p_positive)])}
          />
        </Step>

        <Step who="code" title="How sure can the answer be?">
          <Verdict tier={A.tier} reason={A.reason} />
        </Step>

        <Step who="math" title="So: a small test first (Thompson sampling)">
          <p className="text-sm text-muted-foreground">
            {`In each of the ${n0(A.test_plan.draws)} futures, the model checks which channel earns more from the next test pound. The share of futures a channel wins is its chance of being best, and the test budget is split in that proportion: most money where it probably works, enough elsewhere to learn.`}
          </p>
          <Table
            head={["Channel", "Chance it is best", "Test spend a month", "Chance it pays back"]}
            rows={A.test_plan.channels.map((c) => [c.label, pct(c.p_best), k(c.test_spend), pct(c.p_pays)])}
          />
          <Formula>
            Profit per student = {n0(gp)} ÷ {C.students} students = EGP {n0(A.test_plan.breakeven_cost_per_buyer ?? 0)}
          </Formula>
          <p className="text-sm">{A.test_plan.rule}</p>
        </Step>
      </Question>

      {/* 2. Price */}
      <Question id="price" n={2} q={P.question}>
        <Step who="code" title="The board asks for what it needs">
          <p className="text-sm text-muted-foreground">Before any AI call, the question is recognised as a pricing question and the owner fills in a short form:</p>
          <Table
            head={["Figure", "Value"]}
            rows={[
              ["Current price", `EGP ${n0(P.inputs.price)}`],
              ["Students a month at that price", P.inputs.units],
              ["Cost of each extra student", `EGP ${n0(P.inputs.unit_cost)}`],
              ["Seats a month", P.inputs.capacity],
              ["An older price, and students then", `EGP ${n0(P.inputs.past_price)} → ${P.inputs.past_units} students`],
            ]}
          />
        </Step>

        <Step who="math" title="How strongly students react to price (elasticity)">
          <p className="text-sm text-muted-foreground">When the price went from 500 to 600 (+20%), students went from 46 to 40 (−13%). That one observation is combined with what is typical for businesses like this one, and trusted only as far as normal month-to-month swings allow.</p>
          <Formula>
            From your history: {pct(dU).replace("-", "−")} ÷ +{pct(dP)} = {dec(arc)} ± {P.elasticity.observation?.sd.toFixed(2)} &nbsp;·&nbsp; typical for {P.elasticity.prior?.sector}: {dec(P.elasticity.prior?.mean ?? -1)} ± 0.5 &nbsp;→&nbsp; combined: {dec(P.elasticity.mean)} ± {P.elasticity.sd.toFixed(2)}
          </Formula>
          <p className="text-sm text-muted-foreground">
            {`So a 10% higher price loses about ${Math.round(-P.elasticity.mean * 10)}% of students. The model tries every price from ${n0(P.grid.from)} to ${n0(P.grid.to)} in steps of ${P.grid.step}, in all ${n0(F.draws)} futures, and keeps the one with the highest average profit.`}
          </p>
          <BandChart data={P.chart} xLabel="Price (EGP)" mark={P.inputs.price} height={240} />
          <p className="text-xs text-muted-foreground">12-month profit gain against keeping the price at 600. Line: median. Band: P10 to P90.</p>
          <Table
            head={["Option", "Students a month", "Profit gain in 12 months (median)", "Chance it beats 600"]}
            rows={P.options.map((o) => [o.title, o.volume, `${o.p50 >= 0 ? "+" : ""}${k(o.p50)}`, pct(o.p_positive)])}
          />
        </Step>

        <Step who="code" title="How sure can the answer be?">
          <Verdict tier={P.tier} reason={P.reason} />
          <p className="text-sm text-muted-foreground">{`The best average price is ${n0(P.options[0].price)} (+${Math.round((P.options[0].price / P.inputs.price - 1) * 100)}% on today's), further than one past price change can vouch for. Trying it on the next intake, and counting registrations, would settle it.`}</p>
        </Step>
      </Question>

      {/* 3. Second lab */}
      <Question id="lab" n={3} q={L.question}>
        <Step who="code" title="The board asks for what it needs">
          <Table
            head={["Figure", "Value"]}
            rows={[
              ["Set-up cost", `EGP ${n0(L.inputs.setup_cost)}`],
              ["Fixed costs a month (rent, instructor)", `EGP ${n0(L.inputs.fixed_monthly)}`],
              ["Price per student", `EGP ${n0(L.inputs.price)}`],
              ["Students a month once established (estimate)", L.inputs.customers],
              ["Seats a month", L.inputs.capacity],
              ["Months to fill up", L.inputs.ramp_months],
            ]}
          />
        </Step>

        <Step who="math" title="36 months of cash, in 10,000 futures">
          <p className="text-sm text-muted-foreground">
            Each future draws how many students really come (the estimate can be well off), how fast the lab fills and whether set-up runs over budget. The model compares three ways to do it, including a 3-month pilot that only
            continues if the pilot shows enough students: an option with a way out.
          </p>
          <Table
            head={["Option", "Net cash in 36 months (median)", "Chance it pays back", "Students to break even", "Cash floor at risk"]}
            rows={L.options.map((o) => [o.title, k(o.p50), pct(o.p_payback), o.breakeven, pct(o.breach)])}
          />
          <BandChart data={L.chart} xLabel="Month" height={240} />
          <p className="text-xs text-muted-foreground">{`${L.chart_title}. Line: median. Band: P10 to P90.`}</p>
        </Step>

        <Step who="code" title="The cash floor rule">
          <p className="text-sm">
            {`Opening as planned spends EGP ${n0(L.inputs.setup_cost)} out of EGP ${n0(C.cash)} in the bank, so cash drops under the EGP ${n0(C.floor)} floor in ${pct(locOpen.breach)} of futures. The rule allows at most 10%, so it is ruled out however good its median looks. The pilot is also ruled out (${pct(locPilot.breach)}), even though it says "go" in ${pct(locPilot.p_go ?? 0)} of futures. The smaller format risks the floor in only ${pct(locSmall.breach)}.`}
          </p>
          <Verdict tier={L.tier} reason={L.reason} />
        </Step>
      </Question>

      {/* 4. Grow sales 20% */}
      <Question id="grow" n={4} q={G.question}>
        <Step who="code" title="The goal becomes a search over seven levers">
          <p className="text-sm text-muted-foreground">
            A goal is not one decision but a mix. The board searches seven levers together: ads, sales hires, price, a customer-retention programme, new distribution points or partners, supplier costs and overhead. Hard limits come first:
            the lab already has its 3 staff, the most the owner allows, so hiring is off; and there is no outbound sales team.
          </p>
          <p className="text-sm text-muted-foreground">The levers it has no history for start from stated assumptions, shown with the answer:</p>
          <ul className="list-disc space-y-1 ps-5 text-sm">
            {G.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </Step>

        <Step who="math" title="Step by step, the move with the best trade-off">
          <p className="text-sm text-muted-foreground">
            At each step the search tries every lever one notch further and keeps the move that adds the most sales per pound of profit given up; moves that raise sales and profit together go first. It stops when sales are up 20%.
          </p>
          <ol className="list-decimal space-y-1 ps-5 text-sm">
            {G.to_target.moves.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ol>
        </Step>

        <Step who="math" title="The plan in 2,000 futures">
          <p className="text-sm text-muted-foreground">
            Each future draws how strongly each channel responds, how much the retention programme keeps and how much each partner sells. The plan&apos;s result is a range, not one number.
          </p>
          <Table
            head={["Over the next 12 months", "Low (P10)", "Middle (P50)", "High (P90)"]}
            rows={[
              ["Sales growth", pct(G.to_target.growth.p10), pct(G.to_target.growth.p50), pct(G.to_target.growth.p90)],
              ["Extra profit, after the plan's cost", k(G.to_target.profit.p10), k(G.to_target.profit.p50), k(G.to_target.profit.p90)],
            ]}
          />
          <p className="text-xs text-muted-foreground">{`Cash floor at risk in ${pct(G.to_target.breach)} of futures.`}</p>
        </Step>

        <Step who="code" title="The 9-in-10 rule">
          <p className="text-sm">
            &ldquo;Keeps profit&rdquo; must hold in at least 9 of 10 futures, not just the middle one, and the cash floor must hold too. When it doesn&apos;t, the board also gives a safe plan: the most growth that keeps both, dropping the least
            certain levers first.{G.same_as_safe ? " Here the plan to +20% already passes, so it is also the safe plan." : ""}
          </p>
          <div className={cn("rounded-md border p-4 text-sm", G.verdict === "reachable" ? "border-success/40 bg-success/10" : "border-brass/40 bg-brass/10")}>
            <span className="font-semibold">{G.verdict === "reachable" ? "Reachable." : G.verdict === "at_a_cost" ? "Reachable at a cost." : "Out of reach."} </span>
            {G.text}
          </div>
          <p className="text-xs text-muted-foreground">The retention and partner effects are assumptions until the lab tries them; its first months of results replace them, as they do for the ad channels.</p>
        </Step>
      </Question>

      {/* The board */}
      <section id="board" className="scroll-mt-20 border-b bg-card">
        <div className="mx-auto max-w-5xl space-y-5 px-4 py-14 sm:px-6">
          <h2 className="font-display text-3xl tracking-[-0.01em]">The board and its prompts</h2>
          <p className="max-w-3xl text-muted-foreground">
            Each member is the same language model with a different instruction (its prompt), a list of the levers it may propose, and the shared rules below. Open a member to read its exact prompt. The Quant Analyst is not on this
            list because it is code, not AI: it is the only member that produces numbers.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {BOARD_IDS.map((id) => {
              const m = F.board.members.find((x) => x.id === id)!;
              const meta = AGENTS[id];
              return (
                <details key={id} className="group rounded-md border bg-background p-4">
                  <summary className="cursor-pointer list-none space-y-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium">{meta.name}</span>
                      <span className="text-xs text-muted-foreground group-open:hidden">Show prompt</span>
                    </span>
                    <span className="block text-sm text-muted-foreground">{meta.domain}</span>
                    <span className="block text-xs text-muted-foreground">
                      {m.levers === null ? "Proposes no levers" : m.levers.length ? `May propose: ${m.levers.join(", ")}` : "May propose: no levers (constraints and information only)"}
                    </span>
                  </summary>
                  <pre className="mt-3 whitespace-pre-wrap rounded bg-muted/50 p-3 text-xs leading-relaxed" dir="ltr">
                    {m.role}
                    {m.levers && m.levers.length ? `\nLevers you may propose: ${m.levers.join(", ")}.` : ""}
                    {"\n+ the shared rules below"}
                  </pre>
                </details>
              );
            })}
          </div>
          <details className="rounded-md border bg-background p-4">
            <summary className="cursor-pointer font-medium">Rules every member gets</summary>
            <pre className="mt-3 whitespace-pre-wrap rounded bg-muted/50 p-3 text-xs leading-relaxed" dir="ltr">
              {F.board.protocol}
            </pre>
          </details>
          <details className="rounded-md border bg-background p-4">
            <summary className="cursor-pointer font-medium">What each member is asked, step by step</summary>
            <ul className="mt-3 space-y-3">
              {F.board.tasks.map((t) => (
                <li key={t.phase} className="space-y-1">
                  <p className="text-sm">
                    <span className="font-medium">{t.phase}</span> <span className="text-muted-foreground">· {t.agent}</span>
                  </p>
                  <pre className="whitespace-pre-wrap rounded bg-muted/50 p-3 text-xs leading-relaxed" dir="ltr">
                    {t.text}
                  </pre>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">The briefing is built by code from your numbers. Every answer must fit a fixed JSON shape; an answer that doesn&apos;t is retried once, then that member is left out and the omission is recorded.</p>
          </details>
        </div>
      </section>

      {/* Methods */}
      <section id="methods" className="scroll-mt-20 border-b">
        <div className="mx-auto max-w-5xl space-y-5 px-4 py-14 sm:px-6">
          <h2 className="font-display text-3xl tracking-[-0.01em]">The statistical methods</h2>
          <p className="max-w-3xl text-muted-foreground">Everything the board says with a number comes from one of these methods, run by code. None of them is AI.</p>
          <Link href="/flow/concepts" className="flex items-center justify-between gap-3 rounded-md border border-primary/30 bg-primary-soft/50 p-4 text-sm hover:bg-primary-soft">
            <span>
              <span className="font-medium text-primary">New to the business words? </span>
              Revenue, margin, cash flow, runway, CAC and more, with a worked example each.
            </span>
            <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden />
          </Link>
          <Link href="/flow/models" className="flex items-center justify-between gap-3 rounded-md border border-primary/30 bg-primary-soft/50 p-4 text-sm hover:bg-primary-soft">
            <span>
              <span className="font-medium text-primary">Learning these for the first time? </span>
              Each model explained with an analogy, a worked example and which advisor uses it.
            </span>
            <ArrowRight className="size-4 shrink-0 text-primary" aria-hidden />
          </Link>
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-start font-medium">Method</th>
                  <th className="px-3 py-2 text-start font-medium">What it does here</th>
                  <th className="px-3 py-2 text-start font-medium">Used in</th>
                  <th className="px-3 py-2 text-start font-medium">Key settings</th>
                </tr>
              </thead>
              <tbody className="divide-y align-top">
                {METHODS.map(([name, what, where, how]) => (
                  <tr key={name}>
                    <td className="px-3 py-2.5 font-medium">{name}</td>
                    <td className="px-3 py-2.5 text-muted-foreground">{what}</td>
                    <td className="whitespace-nowrap px-3 py-2.5">{where}</td>
                    <td className="num px-3 py-2.5 text-xs text-muted-foreground" dir="ltr">
                      {how}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Safety */}
      <section id="checks" className="scroll-mt-20 border-b bg-card">
        <div className="mx-auto max-w-5xl space-y-5 px-4 py-14 sm:px-6">
          <h2 className="font-display text-3xl tracking-[-0.01em]">The AI can&apos;t invent a number</h2>
          <p className="max-w-3xl text-muted-foreground">Every number the AI writes is matched against the numbers the math produced. A sentence with any number that doesn&apos;t match is deleted before you see it.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-md border bg-background p-4 text-sm">
              <p className="mb-2 text-xs font-medium text-muted-foreground">The AI wrote</p>
              {F.grounded.input}
            </div>
            <div className="rounded-md border bg-background p-4 text-sm">
              <p className="mb-2 text-xs font-medium text-muted-foreground">You see</p>
              {F.grounded.output}
              <p className="mt-2 text-xs text-danger">{`Deleted: "${F.grounded.stripped[0]}" No calculation produced EGP 9,000.`}</p>
            </div>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section>
        <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-6 px-4 py-14 sm:flex-row sm:items-center sm:px-6">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-display text-2xl">Ask your own question</h2>
            <p className="text-muted-foreground">Enter your numbers once; the board asks for anything else it needs.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="secondary">
              <Link href="/model">The model, in short</Link>
            </Button>
            <Button asChild>
              <Link href="/sign-in">
                Try it <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
