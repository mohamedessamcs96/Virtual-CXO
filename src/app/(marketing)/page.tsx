import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  BookOpenCheck,
  Calculator,
  Check,
  Database,
  FileSpreadsheet,
  Lock,
  MessagesSquare,
  ScrollText,
  ShieldCheck,
  Sigma,
  Swords,
  Target,
  Users,
} from "lucide-react";
import { AgentAvatar } from "@/components/agent-avatar";
import { TierBadge } from "@/components/tier-badge";
import { Button } from "@/components/ui/button";
import type { AgentId } from "@/lib/types";

export const metadata: Metadata = {
  title: "Virtual CXO Board · An executive board for owner-led companies",
  description: "AI executives that argue your decisions from your own data, an optimization engine that does the math, and a ledger that proves what worked.",
};

export default function LandingPage() {
  return (
    <>
      <Hero />
      <ForWho />
      <HowItWorks />
      <Engine />
      <Trust />
      <Security />
      <PricingTeaser />
      <Faq />
      <FinalCta />
    </>
  );
}

function Section({ id, eyebrow, title, intro, children, muted }: { id?: string; eyebrow: string; title: string; intro?: string; children: React.ReactNode; muted?: boolean }) {
  return (
    <section id={id} className={muted ? "border-y bg-card" : ""}>
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
        <div className="mb-12 max-w-2xl space-y-3">
          <p className="text-sm font-semibold text-primary">{eyebrow}</p>
          <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h2>
          {intro ? <p className="text-lg text-muted-foreground">{intro}</p> : null}
        </div>
        {children}
      </div>
    </section>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_80%_50%_at_50%_-10%,var(--primary-soft),transparent)]" aria-hidden />
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-16 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
        <div className="space-y-7">
          <p className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
            <span className="size-1.5 rounded-full bg-success" aria-hidden /> For CEOs of 20 to 200 person companies
          </p>
          <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl lg:text-[3.4rem]">
            A board that argues every decision. <span className="text-primary">Numbers that come from your books.</span>
          </h1>
          <p className="max-w-xl text-lg text-muted-foreground">
            AI executives frame the problem and challenge each other. An optimization engine does the math. You get one recommendation, the range it could land in, and a ledger that proves what worked.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button size="lg" asChild>
              <Link href="/book-demo">
                Book a 30-minute demo <ArrowRight />
              </Link>
            </Button>
            <Button size="lg" variant="secondary" asChild>
              <Link href="/sign-in">Try the product tour</Link>
            </Button>
          </div>
          <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-muted-foreground">
            {["Works from Excel exports", "Every number traceable", "Your data never trains models"].map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <Check className="size-4 text-success" aria-hidden /> {t}
              </li>
            ))}
          </ul>
        </div>
        <HeroVisual />
      </div>
    </section>
  );
}

function HeroVisual() {
  const board: AgentId[] = ["chair", "cfo", "cmo", "cso", "quant", "challenger"];
  return (
    <div className="relative" aria-label="Example decision package" role="img">
      <div className="absolute -inset-4 -z-10 rounded-[2rem] bg-gradient-to-br from-primary/10 via-transparent to-success/10 blur-2xl" aria-hidden />
      <div className="rounded-2xl border bg-card p-5 shadow-xl shadow-slate-900/5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex -space-x-1.5">
            {board.map((a) => (
              <AgentAvatar key={a} id={a} size="sm" className="ring-2 ring-card" />
            ))}
          </div>
          <TierBadge tier="recommended" />
        </div>
        <p className="text-xs font-medium text-muted-foreground">You asked</p>
        <p className="mb-4 text-sm font-medium">“Should I hire two more sales reps or increase ad spend by 40%?”</p>
        <div className="rounded-xl border border-success/30 bg-success-soft/40 p-4">
          <p className="text-xs font-medium text-success">The board recommends</p>
          <p className="mt-1 text-[15px] font-semibold leading-snug">Move budget out of saturated Meta into outbound and Google, and hire two reps.</p>
          <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
            {[
              ["12-month uplift", "+EGP 519K", "EGP 87K to 1.06M"],
              ["Beats today", "94%", "of 10,000 simulations"],
              ["Cash floor", "Safe", "every month, P10"],
            ].map(([k, v, s]) => (
              <div key={k}>
                <div className="text-muted-foreground">{k}</div>
                <div className="num text-base font-semibold">{v}</div>
                <div className="num text-[11px] text-muted-foreground">{s}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="mt-4 space-y-2">
          {[
            ["cfo", "objection", "Hiring is costly to reverse. Capping new hires at two."],
            ["challenger", "finding", "Outbound absorption is the weakest assumption. Trigger set at 24 meetings a month."],
          ].map(([a, k, t]) => (
            <div key={t} className="flex gap-2.5 rounded-lg bg-muted/60 p-2.5 text-xs">
              <AgentAvatar id={a as AgentId} size="sm" />
              <p>
                <span className="font-semibold capitalize">{k}: </span>
                {t}
              </p>
            </div>
          ))}
        </div>
        <p className="mt-4 flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <ShieldCheck className="size-3.5 text-success" aria-hidden /> Solved with HiGHS · 10,000 Monte Carlo draws · every numeral traced to source
        </p>
      </div>
    </div>
  );
}

function ForWho() {
  return (
    <section className="border-y bg-card">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-3">
        {[
          { icon: Users, t: "You carry every portfolio", d: "No CFO, a part-time accountant, and decisions that land on one desk." },
          { icon: FileSpreadsheet, t: "Your data lives in spreadsheets", d: "Accounting exports and a few sheets are enough to start. Connectors come later." },
          { icon: Target, t: "You want a reason, not a vibe", d: "Every recommendation shows its numbers, its assumptions and what would make it fail." },
        ].map(({ icon: I, t, d }) => (
          <div key={t} className="flex gap-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary">
              <I className="size-5" aria-hidden />
            </span>
            <div>
              <p className="font-semibold">{t}</p>
              <p className="text-sm text-muted-foreground">{d}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    { icon: FileSpreadsheet, t: "Bring your numbers", d: "Upload ledger and sales exports. A mapping assistant reads the columns, you confirm, and the baseline must match your books within 0.5% before anything else unlocks." },
    { icon: MessagesSquare, t: "Ask the board", d: "Ask in plain language, or accept a decision the system raised itself, like a channel whose CAC jumped. The Chair frames it and convenes the right executives." },
    { icon: Sigma, t: "The math decides", d: "Each executive proposes options in isolation. The Quant compiles them into one optimization program, solves it, and simulates the risk. The Challenger attacks the winner." },
    { icon: BookOpenCheck, t: "Decide and track", d: "You get one recommendation with its range, two alternatives and a reversal trigger. Commit it, and the ledger scores the prediction against what actually happens." },
  ];
  return (
    <Section id="how" eyebrow="How it works" title="From a question to a decision you can defend" intro="A board session takes one to three minutes, and you watch it happen.">
      <ol className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.t} className="relative rounded-2xl border bg-card p-6">
            <span className="num absolute right-5 top-5 text-sm font-semibold text-muted-foreground/60">0{i + 1}</span>
            <s.icon className="mb-4 size-6 text-primary" aria-hidden />
            <p className="mb-2 font-semibold">{s.t}</p>
            <p className="text-sm leading-relaxed text-muted-foreground">{s.d}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

function Engine() {
  return (
    <Section id="engine" muted eyebrow="The engine" title="Agents argue. Mathematics decides." intro="Language models are good at framing, challenging and explaining. They are bad at arithmetic. So we never let them do it.">
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border bg-background p-6">
          <div className="mb-4 flex items-center gap-2">
            <MessagesSquare className="size-5 text-primary" aria-hidden />
            <p className="font-semibold">The board: Claude-powered executives</p>
          </div>
          <ul className="space-y-3 text-sm">
            {[
              ["chair", "Frames your question, picks who sits at the table, explains the result."],
              ["cmo", "Each domain executive proposes options using only the levers it owns, in parallel, without seeing the others."],
              ["cfo", "Objections must take a machine-readable form: a constraint, a disputed parameter, a missing option."],
              ["challenger", "A mandatory adversary scored on finding real faults, not on agreeing."],
            ].map(([a, t]) => (
              <li key={t} className="flex gap-3">
                <AgentAvatar id={a as AgentId} size="sm" />
                <span className="text-muted-foreground">{t}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-2xl border bg-background p-6">
          <div className="mb-4 flex items-center gap-2">
            <Calculator className="size-5 text-primary" aria-hidden />
            <p className="font-semibold">The quant core: deterministic and replayable</p>
          </div>
          <ul className="space-y-3 text-sm text-muted-foreground">
            {[
              "Mixed-integer optimization (HiGHS) over spend, hiring and ramp-up, with concave response curves and carryover.",
              "Hard constraints like your cash floor hold in every month. If they can't all hold, you're told which pair conflicts.",
              "10,000-draw Monte Carlo gives the range, the chance of beating today's plan, and shadow prices on what binds.",
              "Same inputs, solver version and seed reproduce the answer exactly, months later.",
            ].map((t) => (
              <li key={t} className="flex gap-2.5">
                <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="mt-6 flex flex-col gap-3 rounded-2xl border border-primary/20 bg-primary-soft/40 p-6 sm:flex-row sm:items-center">
        <ScrollText className="size-6 shrink-0 text-primary" aria-hidden />
        <p className="text-sm">
          <span className="font-semibold">The groundedness gate.</span> Before you see anything, a deterministic checker extracts every number the agents wrote and traces it to your data, a solver output or a stated assumption. Sentences with numbers it can&apos;t trace are removed.
        </p>
      </div>
    </Section>
  );
}

function Trust() {
  const items = [
    { k: "100%", t: "of numbers traceable", d: "Hover any figure to see the metric, solver output or assumption it came from. Untraceable numbers never ship." },
    { k: "P10–P90", t: "on every figure", d: "A point estimate without a range is treated as a bug. You always see how wide the outcome could be." },
    { k: "4 tiers", t: "of honesty", d: "Recommended, Directional, Needs input, or Abstain. When the data can't support an answer, the board says so." },
    { k: "Ledger", t: "of predicted vs real", d: "Committed decisions are scored against what happened, and the gap recalibrates the models." },
  ];
  return (
    <Section id="trust" eyebrow="Trust" title="We won't claim “95% accurate decisions”. Here's what we measure instead." intro="A decision is a choice under uncertainty, so “accuracy” needs a definition. Ours is measurable, shown in the product, and something you can hold us to.">
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((i) => (
          <div key={i.t} className="rounded-2xl border bg-card p-6">
            <p className="num text-2xl font-semibold text-primary">{i.k}</p>
            <p className="mb-2 font-semibold">{i.t}</p>
            <p className="text-sm text-muted-foreground">{i.d}</p>
          </div>
        ))}
      </div>
      <div className="mt-8 grid gap-4 rounded-2xl border bg-card p-6 md:grid-cols-[auto_1fr] md:items-center">
        <div className="flex gap-2">
          <TierBadge tier="recommended" size="md" />
          <TierBadge tier="directional" size="md" />
          <TierBadge tier="abstain" size="md" />
        </div>
        <p className="text-sm text-muted-foreground">One visibly wrong, confident answer costs more trust than ten honest abstentions. Every package carries its tier, computed from data quality, model strength and the Challenger&apos;s findings. No agent can set it.</p>
      </div>
    </Section>
  );
}

function Security() {
  return (
    <Section id="security" muted eyebrow="Security & data" title="Built for the first question every CEO asks">
      <div className="grid gap-6 md:grid-cols-3">
        {[
          { icon: Lock, t: "Never used for training", d: "Your data is not used to train any model and does not leave its processing region. That's in the product and in the contract." },
          { icon: Database, t: "Isolated per company", d: "Row-level tenant isolation, encryption at rest and in transit, and per-company keys for uploaded files." },
          { icon: Swords, t: "No autonomous action", d: "The board recommends and tracks. Nothing is committed, spent or posted without explicit approval from an owner or executive." },
        ].map(({ icon: I, t, d }) => (
          <div key={t} className="rounded-2xl border bg-background p-6">
            <I className="mb-4 size-6 text-primary" aria-hidden />
            <p className="mb-2 font-semibold">{t}</p>
            <p className="text-sm text-muted-foreground">{d}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

function PricingTeaser() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div className="flex flex-col items-start justify-between gap-6 rounded-3xl border bg-card p-8 sm:p-10 md:flex-row md:items-center">
        <div className="space-y-2">
          <p className="text-sm font-semibold text-primary">Pricing</p>
          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">Priced by company size, not seats</h2>
          <p className="max-w-xl text-muted-foreground">One primary user, a whole board. Plans scale with your revenue band, and the ledger shows the value created against what you pay.</p>
        </div>
        <Button size="lg" variant="secondary" asChild>
          <Link href="/pricing">
            See plans <ArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  );
}

const FAQ = [
  ["Is this an AI that makes decisions for me?", "No. It's decision support. The board recommends, shows its work and its uncertainty, and you approve. Nothing is executed in your systems."],
  ["What data do I need to start?", "Twelve months of revenue, direct cost, operating expense and cash, usually an accounting export. With just that you get Directional answers. Marketing spend, leads and deals by channel unlock Recommended answers for budget decisions."],
  ["How do the AI agents avoid making up numbers?", "They can't produce numbers at all. Only the quantitative core computes figures, and a deterministic checker removes any sentence with a number that can't be traced to your data or a solver output."],
  ["Which decisions can it handle today?", "Budget and spend allocation across channels and sales hiring, end to end. Pricing, workforce, cash and capacity decisions follow on the roadmap. Outside those, the board says it can't quantify the question rather than guessing."],
  ["Do you support Arabic?", "Arabic with right-to-left layout is on the roadmap for the next phase. The data layer is already language neutral."],
];

function Faq() {
  return (
    <Section id="faq" eyebrow="FAQ" title="Questions CEOs ask us">
      <div className="divide-y rounded-2xl border bg-card">
        {FAQ.map(([q, a]) => (
          <details key={q} className="group px-6 py-5 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
              {q}
              <span className="text-muted-foreground transition-transform group-open:rotate-45" aria-hidden>
                +
              </span>
            </summary>
            <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{a}</p>
          </details>
        ))}
      </div>
    </Section>
  );
}

function FinalCta() {
  return (
    <section className="px-4 pb-24 sm:px-6">
      <div className="mx-auto max-w-6xl overflow-hidden rounded-3xl bg-primary px-8 py-14 text-primary-foreground sm:px-14">
        <div className="grid items-center gap-8 md:grid-cols-[1.4fr_auto]">
          <div className="space-y-3">
            <h2 className="text-3xl font-semibold tracking-tight">Bring one real decision to the demo</h2>
            <p className="max-w-xl opacity-90">In 30 minutes we&apos;ll run a board session on a question you&apos;re facing, using a sample of your own numbers if you have them.</p>
          </div>
          <Button size="lg" variant="secondary" className="border-transparent" asChild>
            <Link href="/book-demo">
              Pick a time <ArrowRight />
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
