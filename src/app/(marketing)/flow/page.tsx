import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import F from "@/lib/flow-snapshot.json";
import { CashBand, ChanceSweep, ForecastChart, Histogram, OptionRanges, PiecewiseChart, ResponseCurves, Tornado } from "@/components/flow/flow-charts";
import { k } from "@/lib/flow-format";

export const metadata: Metadata = {
  title: "The flow, step by step",
  description: "One board decision traced end to end: what the language model writes, what the solver and simulation compute, with the real values from a run on the sample company.",
};

/* ------------------------------------------------------------------ helpers */

type Who = "llm" | "math" | "code";
const WHO: Record<Who, { label: string; cls: string; dot: string }> = {
  llm: { label: "AI writes words", cls: "bg-brass/15 text-foreground ring-brass/40", dot: "bg-brass" },
  math: { label: "Math computes numbers", cls: "bg-primary-soft text-primary ring-primary/30", dot: "bg-primary" },
  code: { label: "Code checks and assembles", cls: "bg-muted text-muted-foreground ring-border", dot: "bg-muted-foreground" },
};

function Badge({ who }: { who: Who }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", WHO[who].cls)}>
      <span className={cn("size-2 rounded-full", WHO[who].dot)} />
      {WHO[who].label}
    </span>
  );
}

function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{children}</p>;
}

function Section({ id, n, who, title, model, children, lead }: { id: string; n: string; who: Who[]; title: string; model: string; lead: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-b">
      <div className="mx-auto max-w-6xl space-y-8 px-4 py-14 sm:px-6">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="num rounded-md bg-foreground px-2 py-0.5 text-xs font-semibold text-background">{n}</span>
            {who.map((w) => (
              <Badge key={w} who={w} />
            ))}
          </div>
          <h2 className="font-display text-3xl tracking-[-0.01em]">{title}</h2>
          <p className="max-w-3xl text-muted-foreground">{lead}</p>
          <p className="text-sm">
            <span className="font-medium">Model used: </span>
            <span className="text-muted-foreground">{model}</span>
          </p>
        </div>
        {children}
      </div>
    </section>
  );
}

function Shot({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  return (
    <figure className="space-y-2">
      <div className="overflow-hidden rounded-md border bg-card shadow-sm">
        <Image src={src} alt={alt} width={1440} height={900} className="h-auto w-full" sizes="(min-width: 1152px) 1100px, 100vw" />
      </div>
      <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}

function Code({ children, title }: { children: string; title?: string }) {
  return (
    <div className="overflow-hidden rounded-md border bg-card">
      {title ? <div className="border-b bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground">{title}</div> : null}
      <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words p-3 text-xs leading-relaxed" dir="ltr">
        {children}
      </pre>
    </div>
  );
}

function Card({ title, children, className }: { title?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-md border bg-card p-5", className)}>
      {title ? <p className="mb-3 font-medium">{title}</p> : null}
      {children}
    </div>
  );
}

function Formula({ children }: { children: React.ReactNode }) {
  return (
    <div className="num overflow-x-auto rounded-md bg-muted/50 px-3 py-2 text-sm" dir="ltr">
      {children}
    </div>
  );
}

const json = (v: unknown) => JSON.stringify(v, null, 2);
const n0 = (v: number) => Math.round(v).toLocaleString("en-US");
const pct = (v: number) => `${(v * 100).toFixed(1)}%`;

/* ------------------------------------------------------------------ data */

const meta = F.params.channels.find((c) => c.id === "meta")!;
const lead = F.options[0];
const cfo = F.proposals.agents.find((a) => a.agent === "cfo")!;
const cmo = F.proposals.agents.find((a) => a.agent === "cmo")!;
const months = F.company.months;
const last3 = months.slice(-3);
const avg = (f: (m: (typeof months)[number]) => number) => last3.reduce((s, m) => s + f(m), 0) / last3.length;

// Hand-checkable Hill example on Meta, three spend levels.
const hillAt = (x: number) => {
  const a = x / (1 - meta.lam);
  const h = a ** meta.alpha / (a ** meta.alpha + meta.k_adstock ** meta.alpha);
  return { x, a, h, y: meta.M * h };
};
const HILL_ROWS = [75_000, meta.current, 300_000].map(hillAt);

// Monte Carlo: recover the standard-normal shock behind draw 1 so the formula can be checked.
const d1 = F.draws[0];
const eps1 = Math.log(d1.M_meta / meta.M) / meta.sigma;

// Learning loop worked through on the one scored budget decision.
const budget = F.calibration.entries.find((e) => e.class === "budget_allocation")!;
const ratio = budget.realized / budget.p50;

const TOC: [string, string, Who][] = [
  ["who", "Who does what", "code"],
  ["company", "The example company", "code"],
  ["convene", "1 · Chair frames the question", "llm"],
  ["briefing", "2 · Briefing built from your numbers", "code"],
  ["proposals", "3 · Advisors propose", "llm"],
  ["curves", "4a · Response curves", "math"],
  ["milp", "4b · The optimiser (HiGHS)", "math"],
  ["montecarlo", "4c · Monte Carlo simulation", "math"],
  ["chance", "4d · Cash-floor safety", "math"],
  ["debate", "5 · Debate and re-solve", "llm"],
  ["challenge", "6 · Challenger attacks", "llm"],
  ["arbitrate", "7 · Ranking and the Chair's explanation", "llm"],
  ["grounded", "8 · Groundedness check", "code"],
  ["package", "The decision package", "math"],
  ["forecast", "Forecasts on the dashboard", "math"],
  ["learning", "Learning from results", "math"],
];

/* ------------------------------------------------------------------ page */

export default function FlowPage() {
  return (
    <>
      {/* Header */}
      <section className="border-b">
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-16 sm:px-6 sm:py-20">
          <Eyebrow>The flow, step by step</Eyebrow>
          <h1 className="max-w-4xl font-display text-4xl leading-tight tracking-[-0.01em] sm:text-5xl">One decision, traced from question to answer, with every real value.</h1>
          <p className="max-w-3xl text-lg text-muted-foreground">
            The CEO of the sample company asks: <span className="font-medium text-foreground">&ldquo;{F.question}&rdquo;</span> Below is everything that happens next: what the AI writes, what the math computes, the models used, the inputs, the outputs and screenshots of the
            app at each step. The numbers are not illustrations. They were produced by running the engine on the sample company, and match what the app shows.
          </p>
          <div className="flex flex-wrap gap-2">
            <Badge who="llm" />
            <Badge who="math" />
            <Badge who="code" />
          </div>
          <nav aria-label="Steps" className="grid gap-x-6 gap-y-1.5 rounded-md border bg-card p-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
            {TOC.map(([id, label, who]) => (
              <a key={id} href={`#${id}`} className="inline-flex items-center gap-2 py-0.5 hover:underline">
                <span className={cn("size-2 shrink-0 rounded-full", WHO[who].dot)} />
                {label}
              </a>
            ))}
          </nav>
        </div>
      </section>

      {/* Who does what */}
      <section id="who" className="scroll-mt-20 border-b bg-card">
        <div className="mx-auto max-w-6xl space-y-6 px-4 py-14 sm:px-6">
          <Eyebrow>Who does what</Eyebrow>
          <h2 className="font-display text-3xl tracking-[-0.01em]">Two engines, with a hard wall between them</h2>
          <p className="max-w-3xl text-muted-foreground">
            The AI (a large language model) is good at reading a situation and arguing a position. It is bad at arithmetic and can invent numbers. So in Mashura it is never allowed to produce a number. It proposes ideas in a fixed JSON
            shape; the math turns those ideas into numbers; code checks that every number the AI later writes was computed, and deletes any sentence that wasn&apos;t.
          </p>
          <div className="overflow-x-auto rounded-md border bg-background">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-[0.08em] text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold">Component</th>
                  <th className="px-4 py-3 text-start font-semibold">Exact model or method</th>
                  <th className="px-4 py-3 text-start font-semibold">Used for</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {[
                  ["llm", "Language model", `Google ${F.llm.model} (Gemini API, structured JSON output). Alternative on our own server: ${F.llm.local_option} via llama.cpp. Without a key: pre-written text built from your numbers.`, "Framing, proposals, objections, challenge, explanation. 5 kinds of call, each validated against a schema."],
                  ["math", "Response model", "Hill saturation curve + geometric adstock (carry-over), per channel; linear ramp for new sales reps", "How much gross profit a given spend or hire produces"],
                  ["math", "Optimiser", "HiGHS 1.16 mixed-integer linear program, curves linearised in 10 segments", "Best spend per channel and whole number of hires, within every hard constraint"],
                  ["math", "Simulation", `NumPy Monte Carlo, ${F.histogram.draws.toLocaleString("en-US")} paired draws, PCG64 generator, seed ${F.histogram.seed}, lognormal priors`, "Ranges (P10–P50–P90), chance of beating today, cash-floor breach risk"],
                  ["math", "Chance constraint", "Robust counterpart: re-solve under a stress level z on a grid 0 to 3, keep the best plan with ≤ 10% breach", "Keeps cash above the floor in 90% of futures, not just on average"],
                  ["math", "Forecasts", "Model ladder: linear trend, damped trend (Holt), seasonal (Holt-Winters), picked by rolling-origin backtest", "Dashboard KPIs and alerts"],
                  ["math", "Learning", "Bayesian shrinkage of realised ÷ predicted (prior 3 decisions) + P10–P90 coverage recalibration", "Adjusts response levels and range widths after decisions are scored"],
                  ["code", "Groundedness checker", "Regex numeral extraction + tolerance match against a fact registry", "Deletes any sentence with a number that can't be traced"],
                ].map(([who, comp, m, use]) => (
                  <tr key={comp}>
                    <td className="px-4 py-3 align-top">
                      <span className="inline-flex items-center gap-2 font-medium">
                        <span className={cn("size-2 shrink-0 rounded-full", WHO[who as Who].dot)} />
                        {comp}
                      </span>
                    </td>
                    <td className="px-4 py-3 align-top text-muted-foreground">{m}</td>
                    <td className="px-4 py-3 align-top text-muted-foreground">{use}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Company */}
      <Section id="company" n="0" who={["code"]} title="The example company and its numbers" model="None: these are the inputs, entered at onboarding and confirmed at each monthly close." lead={`${F.company.name}, a ${F.company.industry?.toLowerCase()} business in Egypt. Every later number is derived from this table and the commercial inputs beside it.`}>
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="overflow-x-auto rounded-md border bg-card">
            <table className="num w-full text-xs">
              <thead className="bg-muted/50 text-muted-foreground">
                <tr>
                  {["Month", "Revenue", "Direct cost", "Opex", "Cash"].map((h) => (
                    <th key={h} className="px-3 py-2 text-end font-medium first:text-start">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {months.map((m) => (
                  <tr key={m.period}>
                    <td className="px-3 py-1.5">{m.period}</td>
                    <td className="px-3 py-1.5 text-end">{n0(m.revenue)}</td>
                    <td className="px-3 py-1.5 text-end">{n0(m.direct_cost)}</td>
                    <td className="px-3 py-1.5 text-end">{n0(m.opex)}</td>
                    <td className="px-3 py-1.5 text-end">{n0(m.cash)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-4">
            <Card title="Commercial inputs (EGP per month)">
              <dl className="num grid grid-cols-2 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">Meta ads</dt>
                <dd className="text-end">{n0(F.company.commercial.spend_meta)}</dd>
                <dt className="text-muted-foreground">Google ads</dt>
                <dd className="text-end">{n0(F.company.commercial.spend_google)}</dd>
                <dt className="text-muted-foreground">Outbound programme</dt>
                <dd className="text-end">{n0(F.company.commercial.spend_outbound)}</dd>
                <dt className="text-muted-foreground">Cost per sales rep</dt>
                <dd className="text-end">{n0(F.company.commercial.rep_cost)}</dd>
                <dt className="text-muted-foreground">Win rate</dt>
                <dd className="text-end">{F.company.commercial.win_rate_pct}%</dd>
                <dt className="text-muted-foreground">Cash floor (never go below)</dt>
                <dd className="text-end">{n0(F.company.cash_floor)}</dd>
              </dl>
            </Card>
            <Card title="Derived by code (last 3 months)">
              <dl className="num grid grid-cols-2 gap-y-1.5 text-sm">
                <dt className="text-muted-foreground">Avg revenue</dt>
                <dd className="text-end">{n0(avg((m) => m.revenue))}</dd>
                <dt className="text-muted-foreground">Avg net cash flow</dt>
                <dd className="text-end">{n0(F.params.base_net)}</dd>
                <dt className="text-muted-foreground">Cash cover</dt>
                <dd className="text-end">{F.metrics.find((m) => m.id === "cash_cover_months")?.display}</dd>
                <dt className="text-muted-foreground">Gross margin</dt>
                <dd className="text-end">{F.metrics.find((m) => m.id === "gross_margin_pct.latest")?.display}</dd>
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                Cash cover = cash ÷ average monthly (direct cost + opex) = {n0(F.params.cash0)} ÷ {n0(avg((m) => m.direct_cost + m.opex))}.
              </p>
            </Card>
          </div>
        </div>
        <Shot src="/flow/dashboard.png" alt="Mashura dashboard for the sample company" caption="The dashboard shows these numbers as KPIs with backtested forecasts (see Forecasts below)." />
      </Section>

      {/* 1 Convene */}
      <Section id="convene" n="1" who={["llm"]} title="The Chair frames the question" model={`${F.llm.model} · schema ${F.convene.schema} · 1 call`} lead="The first AI call. The Chair reads the question and a briefing, and must answer in a fixed JSON shape: what kind of decision this is, and what is missing. Only budget and hiring decisions can be quantified; anything else makes the board abstain instead of guessing.">
        <div className="grid gap-4 lg:grid-cols-2">
          <Code title="System prompt (the Chair's role and the board's rules)">{F.convene.system}</Code>
          <Code title="User prompt (question + briefing, abridged)">{F.convene.user.slice(0, 1400) + "\n…"}</Code>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Code title={`Output, validated against ${F.convene.schema} {${F.convene.fields.join(", ")}}`}>{json(F.convene.output)}</Code>
          <div className="space-y-3">
            <Card title="What code does with it">
              <ul className="list-disc space-y-1.5 ps-5 text-sm text-muted-foreground">
                <li>
                  <span className="font-medium text-foreground">decision_class = &ldquo;{F.convene.output.decision_class}&rdquo;</span>: quantifiable, so the session continues.
                </li>
                <li>The framing sentence goes through the groundedness check before it is shown.</li>
                <li>If the JSON doesn&apos;t match the schema, the call is retried; if it still fails, the pre-written fallback is used and the package says so.</li>
              </ul>
            </Card>
            <Card title="Counter-example: a question the board won't guess at">
              <p className="mb-2 text-sm text-muted-foreground">&ldquo;Should we enter the Saudi market next year?&rdquo; →</p>
              <Code>{json({ decision_class: F.convene.abstain_example.decision_class, missing_inputs: F.convene.abstain_example.missing_inputs })}</Code>
              <p className="mt-2 text-xs text-muted-foreground">The session stops here with &ldquo;the board won&apos;t guess&rdquo; and lists what to provide.</p>
            </Card>
          </div>
        </div>
        <Shot src="/flow/room-frame.png" alt="Decision Room while the Chair frames the question" caption="Live: the Chair is framing; the other seats wait." />
      </Section>

      {/* 2 Briefing */}
      <Section id="briefing" n="2" who={["code"]} title="The briefing is built by code, not by the AI" model="Python, deterministic: the KPI snapshot rendered as text with metric ids" lead="Every advisor gets the same compact digest of the company. Each metric carries an id, so an advisor can cite a number by reference instead of retyping it. The same metrics become the fact registry the groundedness checker uses later.">
        <Code title="The briefing every advisor receives">{F.digest}</Code>
      </Section>

      {/* 3 Proposals */}
      <Section id="proposals" n="3" who={["llm", "code"]} title="Advisors propose, in parallel and blind to each other" model={`${F.llm.model} · schema ${F.proposals.schema} · ${F.proposals.agents.length} calls in parallel`} lead="CFO, CMO, CSO and CHRO each get their own role prompt and the same briefing. None sees the others. Each returns a stance, a short position, up to two options expressed as lever changes, claims tied to metric ids, and optionally a hard constraint.">
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-xs uppercase tracking-[0.08em] text-muted-foreground">
              <tr>
                <th className="px-4 py-2.5 text-start font-semibold">Agent</th>
                <th className="px-4 py-2.5 text-start font-semibold">Levers it may move</th>
                <th className="px-4 py-2.5 text-start font-semibold">Stance</th>
                <th className="px-4 py-2.5 text-start font-semibold">Options kept</th>
                <th className="px-4 py-2.5 text-start font-semibold">Constraint added</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {F.proposals.agents.map((a) => (
                <tr key={a.agent}>
                  <td className="px-4 py-2.5 font-medium uppercase">{a.agent}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground" dir="ltr">
                    {a.owned.length ? a.owned.join(", ") : "none"}
                  </td>
                  <td className="px-4 py-2.5">{a.output.stance}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">{a.output.options.map((o) => o.title).join(" · ") || "—"}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground" dir="ltr">
                    {a.constraint ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Code title={`CMO output (${F.proposals.schema})`}>{json(cmo.output)}</Code>
          <div className="space-y-4">
            <Code title="CFO output">{json(cfo.output)}</Code>
            <Card title="Three checks code runs on every proposal">
              <ol className="list-decimal space-y-2 ps-5 text-sm text-muted-foreground">
                <li>
                  <span className="font-medium text-foreground">Ownership.</span> A lever an agent doesn&apos;t own is removed. Example: the CFO proposes <span className="font-mono text-xs">meta −50,000</span>. {F.ownership_example.result}
                </li>
                <li>
                  <span className="font-medium text-foreground">Claims.</span> Each claim is checked against the facts. The CFO&apos;s position has {cfo.numerals} numbers; {cfo.resolved} resolve, so it is kept. If more than a third of an agent&apos;s claims fail, its options are rejected.
                </li>
                <li>
                  <span className="font-medium text-foreground">Constraints.</span> A proposed constraint becomes a hard row in the optimiser (e.g. <span className="font-mono text-xs">{cfo.constraint}</span>).
                </li>
              </ol>
            </Card>
          </div>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Shot src="/flow/room-proposals.png" alt="Decision Room during proposals" caption="Live: four advisors draft independently. Position bubbles appear as each one finishes." />
          <Shot src="/flow/board-work-2.png" alt="Transcript of the proposals with sourced numbers" caption="Transcript after the session: every number in a position has a ✓ chip showing which metric it came from." />
        </div>
      </Section>

      {/* 4a Curves */}
      <Section id="curves" n="4a" who={["math"]} title="Response curves: what a pound of spend returns" model="Hill saturation + adstock carry-over, calibrated so the marginal return at today's spend matches a benchmark (Meta 0.85, Google 1.05, outbound 1.6)" lead="From here on, no AI. Each channel gets a curve with diminishing returns: the first pounds work hard, later ones less. Spend also carries over: a share λ of last month's effect continues into this month.">
        <Formula>
          adstock: a<sub>t</sub> = x<sub>t</sub> + λ·a<sub>t−1</sub> &nbsp;&nbsp;&nbsp; gross profit: y = M · a<sup>α</sup> / (k<sup>α</sup> + a<sup>α</sup>)
        </Formula>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="num w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                {["Channel", "Spend today", "M (ceiling, GP/mo)", "k (half-saturation, adstock)", "α", "λ (carry-over)", "σ (uncertainty on M)"].map((h) => (
                  <th key={h} className="px-3 py-2 text-end font-medium first:text-start">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {F.params.channels.map((c) => (
                <tr key={c.id}>
                  <td className="px-3 py-2">{c.label}</td>
                  <td className="px-3 py-2 text-end">{n0(c.current)}</td>
                  <td className="px-3 py-2 text-end">{n0(c.M)}</td>
                  <td className="px-3 py-2 text-end">{n0(c.k_adstock)}</td>
                  <td className="px-3 py-2 text-end">{c.alpha}</td>
                  <td className="px-3 py-2 text-end">{c.lam}</td>
                  <td className="px-3 py-2 text-end">{c.sigma}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Card title="Try it: move the spend and watch the return shrink">
          <ResponseCurves channels={F.params.channels} />
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Worked by hand: Meta at three spend levels">
            <p className="mb-3 text-sm text-muted-foreground">
              At steady spend x, adstock settles at a = x ÷ (1 − λ) = x ÷ {1 - meta.lam}. Then h = a<sup>0.9</sup> ÷ (a<sup>0.9</sup> + {n0(meta.k_adstock)}<sup>0.9</sup>) and y = {n0(meta.M)} × h.
            </p>
            <table className="num w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 text-start font-medium">Spend x</th>
                  <th className="py-1 text-end font-medium">Adstock a</th>
                  <th className="py-1 text-end font-medium">h</th>
                  <th className="py-1 text-end font-medium">GP / month</th>
                  <th className="py-1 text-end font-medium">GP per EGP</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {HILL_ROWS.map((r) => (
                  <tr key={r.x}>
                    <td className="py-1.5">{n0(r.x)}</td>
                    <td className="py-1.5 text-end">{n0(r.a)}</td>
                    <td className="py-1.5 text-end">{r.h.toFixed(3)}</td>
                    <td className="py-1.5 text-end">{n0(r.y)}</td>
                    <td className="py-1.5 text-end">{(r.y / r.x).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted-foreground">Doubling Meta from 150K to 300K does not double its gross profit. This is why &ldquo;increase ad spend by 40%&rdquo; loses money in this company.</p>
          </Card>
          <Card title="Worked by hand: carry-over when Meta rises 40% (150K → 210K)">
            <table className="num w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 text-start font-medium">Month</th>
                  <th className="py-1 text-end font-medium">Spend</th>
                  <th className="py-1 text-end font-medium">+ λ × last adstock</th>
                  <th className="py-1 text-end font-medium">= adstock</th>
                  <th className="py-1 text-end font-medium">GP / month</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                <tr className="text-muted-foreground">
                  <td className="py-1.5">0 (today)</td>
                  <td className="py-1.5 text-end">{n0(F.adstock.old_spend)}</td>
                  <td className="py-1.5 text-end">—</td>
                  <td className="py-1.5 text-end">{n0(F.adstock.start_adstock)}</td>
                  <td className="py-1.5 text-end">{n0(F.adstock.start_gp)}</td>
                </tr>
                {F.adstock.rows.map((r) => (
                  <tr key={r.month}>
                    <td className="py-1.5">{r.month}</td>
                    <td className="py-1.5 text-end">{n0(r.spend)}</td>
                    <td className="py-1.5 text-end">{n0(r.carry)}</td>
                    <td className="py-1.5 text-end">{n0(r.adstock)}</td>
                    <td className="py-1.5 text-end">{n0(r.gp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted-foreground">
              Extra 60K a month of spend buys about {k(F.adstock.rows.at(-1)!.gp - F.adstock.start_gp)} a month of gross profit once carry-over settles (steady adstock {n0(F.adstock.steady)}): a loss of about{" "}
              {k(60_000 - (F.adstock.rows.at(-1)!.gp - F.adstock.start_gp))} a month.
            </p>
          </Card>
        </div>
        <Card title="New sales reps">
          <p className="text-sm text-muted-foreground">
            A new rep costs {k(F.params.rep.cost)} a month plus a one-off {k(F.params.rep.hire_cost)} to hire, starts after {F.params.rep.start_delay} month, ramps linearly over {F.params.rep.ramp} months to {k(F.params.rep.gp_per_month)} gross profit a month, and each
            extra rep works a thinner lead pool (×{F.params.rep.decay} per additional hire). Each rep also lets outbound absorb {k(F.params.absorb_per_rep)} more budget a month.
          </p>
        </Card>
      </Section>

      {/* 4b MILP */}
      <Section id="milp" n="4b" who={["math"]} title="The optimiser finds the best plan" model={`HiGHS ${"1.16"} mixed-integer linear program · ${F.lp.variables} variables · ${F.lp.constraints} constraints · status ${F.lp.status}`} lead="The question becomes a mathematical program: choose monthly spend for each channel and how many reps to hire (a whole number, 0 to 3), to maximise 12 months of discounted operating profit, while cash stays above the floor every month and every advisor's constraint holds.">
        <Formula>
          maximise Σ<sub>t=1..12</sub> d<sup>t</sup> · (Σ<sub>ch</sub> [y<sub>ch,t</sub> − x<sub>ch</sub>] + Σ<sub>i</sub> h<sub>i</sub>·(gp·0.8<sup>i</sup>·ramp<sub>t</sub> − cost)) &nbsp; with d = 1.22<sup>−1/12</sup> = {F.params.monthly_discount}
        </Formula>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Constraints in this session">
<ul className="space-y-1.5 text-sm">
              {[
                ["System", `cash at the end of every month ≥ ${k(F.params.floor)} (the cash floor)`],
                ["System", `outbound spend ≤ ${k(F.params.channels.find((c) => c.id === "outbound")!.current + F.params.outbound_absorb)} + ${k(F.params.absorb_per_rep)} per new rep (what the team can absorb)`],
                ["System", "each channel between 0 and its upper bound; hires a whole number 0 to 3"],
                ...F.constraints_applied.map((c) => [
                  c.kind === "max_new_hires" ? "CFO, debate" : c.kind === "min_meta_spend" ? "CMO" : "CFO",
                  c.kind === "cap_total_spend_increase" ? `total monthly spend increase ≤ ${k(c.value * 1000)}` : c.kind === "min_meta_spend" ? `Meta spend ≥ ${k(c.value * 1000)} a month` : `new sales hires ≤ ${c.value}`,
                ]),
                ["Chance", `P(cash ≥ floor in every month) ≥ 90% across the simulated futures (step 4d)`],
              ].map(([who, text]) => (
                <li key={text} className="grid grid-cols-[6.5rem_1fr] gap-2">
                  <span className="text-xs font-medium uppercase tracking-[0.06em] text-muted-foreground">{who}</span>
                  <span>{text}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-muted-foreground">Rows marked with an advisor came from the AI in steps 3 and 5, as JSON, and became hard rows here.</p>
          </Card>
          <Card title="Why 10 straight segments">
            <p className="mb-2 text-sm text-muted-foreground">A curve isn&apos;t linear, so the Meta curve is cut into 10 pieces with falling slopes. Because the slopes fall, the solver fills them in order without needing extra integer variables.</p>
            <PiecewiseChart points={F.piecewise.points} truth={F.piecewise.true} />
          </Card>
        </div>
        <Code title="The LP file HiGHS actually receives (excerpt; money in EGP thousands)">{F.lp.rows.join("\n")}</Code>
        <Card title="What HiGHS returns: the solver-optimal plan">
          <div className="num grid gap-4 text-sm sm:grid-cols-4">
            {Object.entries(lead.plan.spend).map(([c, v]) => (
              <div key={c}>
                <p className="text-xs capitalize text-muted-foreground">{c} / month</p>
                <p className="font-medium">
                  {n0(v)} <span className="text-xs text-muted-foreground">(today {n0(F.params.channels.find((x) => x.id === c)!.current)})</span>
                </p>
              </div>
            ))}
            <div>
              <p className="text-xs text-muted-foreground">New sales reps</p>
              <p className="font-medium">{lead.plan.hires}</p>
            </div>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">Move money out of the saturated channel (Meta −35K) into outbound (+55K), and hire 2 reps whose capacity lets outbound absorb the extra budget.</p>
        </Card>
        <Shot src="/flow/room-quant.png" alt="Decision Room while the solver runs" caption="Live: the analyst compiles every option into one program and solves it." />
      </Section>

      {/* 4c Monte Carlo */}
      <Section id="montecarlo" n="4c" who={["math"]} title="Monte Carlo: 10,000 possible futures" model={`NumPy, PCG64 generator, seed ${F.histogram.seed}, ${F.histogram.draws.toLocaleString("en-US")} draws, vectorised; the same draws for every option ("paired")`} lead="The curve parameters are estimates, not facts. So the engine draws 10,000 plausible versions of them and runs every option through all 12 months in each one. The spread of results is the range you see in the app.">
        <Formula>
          M<sub>draw</sub> = M · e<sup>σ·ε</sup>, &nbsp; k<sub>draw</sub> = k · e<sup>0.15·ε′</sup>, &nbsp; rep GP = gp · e<sup>σ<sub>rep</sub>·ε″</sup>, &nbsp; ramp = 4 + round(ε‴), &nbsp; ε ~ Normal(0, 1)
        </Formula>
        <Card title="The first 8 of 10,000 draws (leading option, EGP)">
          <div className="overflow-x-auto">
            <table className="num w-full text-xs">
              <thead className="text-muted-foreground">
                <tr>
                  {["Draw", "M Meta", "M Google", "M Outbound", "Rep GP/mo", "Ramp (mo)", "Outbound absorb", "12-mo gain vs today", "Lowest cash"].map((h) => (
                    <th key={h} className="px-2 py-1.5 text-end font-medium first:text-start">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {F.draws.map((d) => (
                  <tr key={d.draw}>
                    <td className="px-2 py-1.5">{d.draw}</td>
                    <td className="px-2 py-1.5 text-end">{n0(d.M_meta)}</td>
                    <td className="px-2 py-1.5 text-end">{n0(d.M_google)}</td>
                    <td className="px-2 py-1.5 text-end">{n0(d.M_outbound)}</td>
                    <td className="px-2 py-1.5 text-end">{n0(d.rep_gp)}</td>
                    <td className="px-2 py-1.5 text-end">{d.ramp}</td>
                    <td className="px-2 py-1.5 text-end">{n0(d.absorb)}</td>
                    <td className={cn("px-2 py-1.5 text-end font-medium", d.uplift < 0 && "text-destructive")}>{n0(d.uplift)}</td>
                    <td className="px-2 py-1.5 text-end">{n0(d.min_cash)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Check draw 1: Meta&apos;s ceiling is {n0(meta.M)} × e<sup>{meta.sigma} × {eps1.toFixed(3)}</sup> = {n0(d1.M_meta)}. In this future Meta responds better than expected; in others worse.
          </p>
        </Card>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={`All 10,000 gains for "${F.histogram.option}"`}>
            <Histogram bins={F.histogram.bins} p10={F.histogram.p10} p50={F.histogram.p50} p90={F.histogram.p90} />
            <dl className="num mt-3 grid grid-cols-4 gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">P10</dt>
                <dd>{k(F.histogram.p10)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">P50 (median)</dt>
                <dd className="font-medium">{k(F.histogram.p50)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">P90</dt>
                <dd>{k(F.histogram.p90)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Beats today</dt>
                <dd>{pct(F.histogram.p_positive)}</dd>
              </div>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">P10 means 1 in 10 futures is worse than this. &ldquo;Beats today&rdquo; is simply the share of the 10,000 draws with a gain above zero.</p>
          </Card>
          <Card title="Cash balance month by month (leading option)">
            <CashBand rows={F.cash_band} floor={F.params.floor} start={F.params.cash0} />
            <p className="mt-2 text-xs text-muted-foreground">Cash falls because the company already loses about {k(-F.params.base_net)} a month. The plan slows the fall; in 0% of draws does cash touch the {k(F.params.floor)} floor.</p>
          </Card>
        </div>
        <Card title="Every option, on the same 10,000 futures">
          <OptionRanges options={F.options} />
          <div className="mt-6 overflow-x-auto">
            <table className="num w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  {["Option", "Proposed by", "P10", "P50", "P90", "Beats today", "ROI", "12-mo cost"].map((h) => (
                    <th key={h} className="px-2 py-1.5 text-end font-medium first:text-start">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {F.options.map((o) => (
                  <tr key={o.option_id}>
                    <td className="px-2 py-1.5 text-start">{o.title}</td>
                    <td className="px-2 py-1.5 text-end uppercase">{o.proposed_by.join(", ")}</td>
                    <td className="px-2 py-1.5 text-end">{k(o.p10)}</td>
                    <td className="px-2 py-1.5 text-end font-medium">{k(o.p50)}</td>
                    <td className="px-2 py-1.5 text-end">{k(o.p90)}</td>
                    <td className="px-2 py-1.5 text-end">{pct(o.p_positive)}</td>
                    <td className="px-2 py-1.5 text-end">{o.roi != null ? `${o.roi}×` : "—"}</td>
                    <td className="px-2 py-1.5 text-end">{k(o.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Answer to the CEO&apos;s question: hiring 2 reps alone (+{k(F.options.find((o) => o.option_id === "cso-1")!.p50)}) beats raising ads 40% ({k(F.options.find((o) => o.option_id === "cmo-2")!.p50)}), and the solver&apos;s mix of both ideas beats either.</p>
        </Card>
      </Section>

      {/* 4d Chance */}
      <Section id="chance" n="4d" who={["math"]} title="Cash-floor safety: 90% of futures, not just the average" model="Chance constraint via robust counterpart: re-solve HiGHS at stress z = 0, 0.125 … 3, measure breach in the Monte Carlo, keep the best plan with breach ≤ 10%" lead={`For the sample company the floor never binds (0% breach), so here is the same method on a copy with a tighter floor of ${k(F.chance_sweep.floor)}. At z = 0 the solver plans on average responses and breaches the floor in about 15% of futures: too risky. Raising z makes it plan as if every change comes in z standard deviations worse.`}>
        <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
          <Card title="Breach rate of the solver's plan at each stress level">
            <ChanceSweep rows={F.chance_sweep.rows} picked={F.chance_sweep.picked_z} />
          </Card>
          <Card title="What the grid scan picks">
            <table className="num w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 text-start font-medium">z</th>
                  <th className="py-1 text-end font-medium">Breach</th>
                  <th className="py-1 text-end font-medium">Hires</th>
                  <th className="py-1 text-end font-medium">Objective</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {F.chance_sweep.rows
                  .filter((r) => [0, 0.75, 1, 1.125, 1.25, 1.5, 2].includes(r.z))
                  .map((r) => (
                    <tr key={r.z} className={cn(r.z === F.chance_sweep.picked_z && "bg-primary-soft font-medium")}>
                      <td className="py-1.5">{r.z}</td>
                      <td className="py-1.5 text-end">{r.breach_pct}%</td>
                      <td className="py-1.5 text-end">{r.hires}</td>
                      <td className="py-1.5 text-end">{k(r.objective)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted-foreground">
              z = {F.chance_sweep.picked_z} is the most profitable plan under 10%: it hires 1 rep instead of 2. Note the jump at z = 1.25 (breach goes up when hires drop to 0): the curve is not smooth because hires are whole numbers, which is why a full grid is
              scanned rather than a bisection.
            </p>
          </Card>
        </div>
      </Section>

      {/* 5 Debate */}
      <Section id="debate" n="5" who={["llm", "math"]} title="Debate: objections must be machine-readable" model={`${F.llm.model} · schema ${F.debate.schema} · one call per advisor, then HiGHS + Monte Carlo re-run`} lead="Each advisor sees the results table and may raise at most one objection, and only in a form the math can act on: a new hard constraint, a disputed estimate (the prior is widened), or a missing option (it gets quantified). Plain complaints are recorded as notes and change nothing.">
        <Code title="The results table the advisors see (round 1)">{F.results_table_1}</Code>
        <div className="grid gap-4 lg:grid-cols-2">
          {F.debate.items
            .filter((d) => d.output.objection)
            .map((d) => (
              <Card key={d.agent} title={`${d.agent.toUpperCase()} objects`}>
                <Code>{json(d.output.objection)}</Code>
                <p className="mt-3 text-sm">
                  <span className="font-medium">Resolution: </span>
                  <span className="text-muted-foreground">{d.resolution}</span>
                </p>
              </Card>
            ))}
        </div>
        <Card title="Effect of the re-solve">
          <table className="num w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 text-start font-medium">Option</th>
                <th className="py-1 text-end font-medium">P50 before</th>
                <th className="py-1 text-end font-medium">P50 after</th>
                <th className="py-1 text-end font-medium">P10 before</th>
                <th className="py-1 text-end font-medium">P10 after</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {F.options.map((o) => {
                const b = F.options_1.find((x) => x.option_id === o.option_id);
                return (
                  <tr key={o.option_id}>
                    <td className="py-1.5">{o.title}</td>
                    <td className="py-1.5 text-end">{b ? k(b.p50) : "—"}</td>
                    <td className="py-1.5 text-end font-medium">{k(o.p50)}</td>
                    <td className="py-1.5 text-end">{b ? k(b.p10) : "—"}</td>
                    <td className="py-1.5 text-end">{k(o.p10)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-muted-foreground">
            The CSO&apos;s dispute widens the outbound-capacity prior (σ × 1.5). The option that leans hardest on outbound absorption, the Meta-to-outbound shift, drops from {k(F.options_1.find((o) => o.option_id === "cmo-1")!.p50)} to{" "}
            {k(F.options.find((o) => o.option_id === "cmo-1")!.p50)}. The CFO&apos;s cap of 2 hires is already met by the 2-rep plans, so they don&apos;t move.
          </p>
        </Card>
        <Shot src="/flow/room-debate.png" alt="Decision Room during the debate" caption="Live: CFO and CSO objections appear; the analyst re-solves with the new constraint and wider prior." />
      </Section>

      {/* 6 Challenge */}
      <Section id="challenge" n="6" who={["llm"]} title="The Challenger attacks the leading option" model={`${F.llm.model} · schema ${F.challenge.schema} · 1 call, required in every session`} lead="A separate agent whose job is to find faults. It must return exactly one finding of each kind and flag whether each is material and whether a monitoring trigger would catch it in time.">
        <div className="grid gap-3 sm:grid-cols-2">
          {F.challenge.output.findings.map((f) => (
            <Card key={f.kind}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="font-medium">{f.kind}</span>
                {f.material ? <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] text-warning">material</span> : null}
                {f.covered_by_reversal_trigger ? <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] text-primary">covered by a trigger</span> : null}
              </div>
              <p className="text-sm text-muted-foreground">{f.text}</p>
            </Card>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">A material finding that no trigger covers would downgrade the result to &ldquo;Needs input&rdquo;. Here both material findings are covered, so the result can still be Recommended.</p>
        <Shot src="/flow/room-challenge.png" alt="Decision Room during the challenge" caption="Live: the Challenger looks for the assumption that breaks the plan." />
      </Section>

      {/* 7 Arbitrate */}
      <Section id="arbitrate" n="7" who={["code", "llm"]} title="Code ranks; the Chair only explains" model={`Ranking and tier: Python rules · explanation: ${F.llm.model}, schema ${F.arbitration.schema}`} lead="The ranking is by median gain among feasible options and cannot be changed by the AI. Code then decides the confidence tier from fixed rules. Only after that does the Chair write the explanation, told to copy numbers exactly from the table.">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="Tier rules, applied in order">
            <ol className="list-decimal space-y-1.5 ps-5 text-sm text-muted-foreground">
              <li>No feasible option, or the leader&apos;s median ≤ 0 → Needs input</li>
              <li>Material challenger finding not covered by a trigger → Needs input</li>
              <li>Leader spends on a channel never used before → Directional</li>
              <li>Leader beats today in under 80% of draws → Directional</li>
              <li>Top two within 4% of each other → Directional</li>
              <li>Otherwise → Recommended</li>
            </ol>
            <p className="mt-3 rounded-md bg-primary-soft px-3 py-2 text-sm">
              <span className="font-medium">Result: {F.arbitration.tier}.</span> {F.arbitration.tier_reason}
            </p>
          </Card>
          <Code title={`Chair output (${F.arbitration.schema})`}>{json(F.arbitration.output)}</Code>
        </div>
        <Shot src="/flow/room-arbitrate.png" alt="Decision Room while the Chair arbitrates" caption="Live: the Chair explains the solver's choice." />
      </Section>

      {/* 8 Grounded */}
      <Section id="grounded" n="8" who={["code"]} title="Groundedness: every number must have a source" model={`Deterministic checker: extracts each numeral, matches it within rounding tolerance against ${F.groundedness.facts} facts (snapshot metrics, assumptions, solver and simulation outputs)`} lead="Last gate before the CEO sees anything. Below, a paragraph the AI could have written. Three sentences cite real numbers and survive with a source attached. The fourth invents a figure and is deleted.">
        <Card title="Input paragraph">
          <p className="text-sm text-muted-foreground">{F.groundedness.text}</p>
        </Card>
        <Card title={`After the check: ${F.groundedness.resolved} of ${F.groundedness.numerals} numbers traced, ${F.groundedness.stripped.length} sentence removed`}>
          <p className="text-sm leading-8">
            {F.groundedness.segments.map((s, i) =>
              s.t === "num" && "prov" in s && s.prov ? (
                <span key={i} className="rounded bg-primary-soft px-1 py-0.5 font-medium text-primary" title={`${s.prov.kind}: ${s.prov.label}`}>
                  {s.v}
                  <span className="ms-1 align-super text-[10px] font-normal text-muted-foreground">{s.prov.kind}</span>
                </span>
              ) : (
                <span key={i}>{s.v}</span>
              ),
            )}
            {F.groundedness.stripped.map((s) => (
              <span key={s} className="rounded bg-destructive/10 px-1 text-destructive line-through">
                {s}
              </span>
            ))}
          </p>
          <ul className="mt-4 space-y-1 text-xs text-muted-foreground">
            {F.groundedness.segments
              .filter((s) => s.t === "num" && "prov" in s && s.prov)
              .map((s, i) => {
                const p = (s as { prov: { kind: string; label: string; ref: string } }).prov;
                return (
                  <li key={i}>
                    <span className="num font-medium text-foreground">{s.v}</span> → {p.kind} · {p.label} <span className="font-mono">({p.ref})</span>
                  </li>
                );
              })}
            <li>
              <span className="num font-medium text-destructive">35%</span> → no fact within tolerance → sentence deleted
            </li>
          </ul>
        </Card>
        <Shot src="/flow/audit.png" alt="Audit tab of the decision package" caption="The Audit tab: snapshot, program, solver, seed, size, constraints added by the board, and the learned calibration. Same inputs + seed reproduce the result exactly." />
      </Section>

      {/* Package */}
      <section id="package" className="scroll-mt-20 border-b bg-card">
        <div className="mx-auto max-w-6xl space-y-8 px-4 py-14 sm:px-6">
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Badge who="math" />
              <Badge who="code" />
            </div>
            <h2 className="font-display text-3xl tracking-[-0.01em]">The decision package</h2>
            <p className="max-w-3xl text-muted-foreground">What the CEO receives. Headline numbers come straight from steps 4a to 4d; the text from steps 5 to 7 after the check in step 8.</p>
          </div>
          <Shot src="/flow/package-top.png" alt="Decision package: recommendation and headline numbers" caption={`Recommended: ${lead.title}. Gain ${k(lead.p50)} median (P10 ${k(lead.p10)} to P90 ${k(lead.p90)}), ROI ${lead.roi}×, beats today in ${pct(lead.p_positive)} of simulations.`} />
          <div className="grid gap-4 lg:grid-cols-2">
            <Card title="What the answer depends on (tornado)">
              <Tornado rows={F.tornado} />
              <p className="mt-2 text-xs text-muted-foreground">Each input moved across its own P10–P90 range, one at a time. New-rep productivity matters most, so the plan&apos;s watch metrics track it.</p>
            </Card>
            <Card title="Trade-off frontier">
              <table className="num w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 text-start font-medium">Stance</th>
                    <th className="py-1 text-end font-medium">12-mo profit gain (P50)</th>
                    <th className="py-1 text-end font-medium">Revenue growth</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {F.frontier.map((f) => (
                    <tr key={f.name}>
                      <td className="py-1.5">{f.name}</td>
                      <td className="py-1.5 text-end">{k(f.profit)}</td>
                      <td className="py-1.5 text-end">{f.growth_pct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="mt-3 text-xs text-muted-foreground">Protect Cash: no net new spend or hires. Push Growth: maximise revenue while keeping at least 80% of the best profit gain. Each is a separate HiGHS solve.</p>
            </Card>
          </div>
          <Shot src="/flow/package-mid.png" alt="Failure scenario, watch metrics and next steps" caption="How it could fail, the metrics to watch with their reversal triggers, and the steps that become tracked actions once approved." />
        </div>
      </section>

      {/* Forecast */}
      <Section id="forecast" n="+" who={["math"]} title="Forecasts on the dashboard" model={`Model ladder picked by rolling-origin backtest · chosen for revenue here: ${F.forecast.method}${F.forecast.backtest_mae ? ` (mean absolute error ${k(F.forecast.backtest_mae)})` : ""}`} lead="Every KPI gets a forecast. Several models are fitted; each predicts each of the last few months from the months before it; the one with the lowest error wins, but a more complex model must beat the simpler one by 5% to be chosen. The range comes from the model's own past errors.">
        <Card title="Revenue: actuals, fit and next 3 months">
          <ForecastChart periods={F.forecast.periods} actual={F.forecast.actual} fitted={F.forecast.fitted} ahead={F.forecast.ahead} />
        </Card>
        <Shot src="/flow/scenario-lab.png" alt="Scenario Lab" caption="Scenario Lab uses the same response model on 2,000 draws so you can move levers and see profit and cash respond instantly." />
      </Section>

      {/* Learning */}
      <Section id="learning" n="+" who={["math"]} title="Learning from results" model={`Bayesian shrinkage (prior strength ${F.calibration.n0} decisions) and P10–P90 coverage recalibration`} lead="Approved decisions are scored against later monthly closes. The model then corrects itself, cautiously: one good result moves it only part of the way.">
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="num w-full text-sm">
            <thead className="bg-muted/50 text-xs text-muted-foreground">
              <tr>
                {["Scored decision", "Class", "Predicted P10", "P50", "P90", "Realised", "Inside range?"].map((h) => (
                  <th key={h} className="px-3 py-2 text-end font-medium first:text-start">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {F.calibration.entries.map((e) => (
                <tr key={e.title}>
                  <td className="px-3 py-2 text-start">{e.title}</td>
                  <td className="px-3 py-2 text-end">{e.class.replace("_", " ")}</td>
                  <td className="px-3 py-2 text-end">{k(e.p10)}</td>
                  <td className="px-3 py-2 text-end">{k(e.p50)}</td>
                  <td className="px-3 py-2 text-end">{k(e.p90)}</td>
                  <td className="px-3 py-2 text-end font-medium">{k(e.realized)}</td>
                  <td className="px-3 py-2 text-end">{e.realized >= e.p10 && e.realized <= e.p90 ? "yes" : "no"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title="1 · Level: channel responses">
            <p className="mb-2 text-sm text-muted-foreground">One budget decision was scored. Realised ÷ predicted = {n0(budget.realized)} ÷ {n0(budget.p50)} = {ratio.toFixed(3)}.</p>
            <Formula>
              m = exp( ln {ratio.toFixed(3)} ÷ (1 + {F.calibration.n0}) ) = exp({(Math.log(ratio) / (1 + F.calibration.n0)).toFixed(4)}) = {F.calibration.channel_mult}
            </Formula>
            <p className="mt-2 text-xs text-muted-foreground">Every channel ceiling M is multiplied by {F.calibration.channel_mult}: about a quarter of the observed 17% beat, not all of it.</p>
          </Card>
          <Card title="2 · Width: are the ranges honest?">
            <p className="mb-2 text-sm text-muted-foreground">
              {F.calibration.inside} of {F.calibration.n_scored} results landed inside their P10–P90 range; the target is 80%.
            </p>
            <Formula>
              coverage = ({F.calibration.inside} + 0.8×3) ÷ ({F.calibration.n_scored} + 3) = {F.calibration.coverage} &nbsp;→&nbsp; σ × {F.calibration.sigma_scale}
            </Formula>
            <p className="mt-2 text-xs text-muted-foreground">Too few results fell inside, so every prior is widened by {Math.round((F.calibration.sigma_scale - 1) * 100)}%. That is the &ldquo;ranges ×1.43&rdquo; on the Audit tab.</p>
          </Card>
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <Shot src="/flow/ledger.png" alt="Decision Ledger" caption="Decision Ledger: predicted vs realised for every approved decision." />
          <Shot src="/flow/plan.png" alt="Standing plan" caption="Plan: a second HiGHS model (binary start decisions per quarter) builds the annual plan from the same response model." />
        </div>
      </Section>

      {/* CTA */}
      <section>
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 py-14 sm:flex-row sm:items-center sm:px-6">
          <div className="max-w-2xl space-y-2">
            <h2 className="font-display text-2xl">See it run on the sample company</h2>
            <p className="text-muted-foreground">Ask the same question in the Decision Room and you get the same numbers: same inputs, same seed.</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button asChild variant="secondary">
              <Link href="/model">The model, in short</Link>
            </Button>
            <Button asChild>
              <Link href="/sign-in">
                Try the sample company <ArrowRight className="size-4" />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}
