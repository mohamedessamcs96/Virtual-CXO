import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LogoMark } from "@/components/logo";
import { BRAND } from "@/lib/brand";

export const metadata: Metadata = {
  title: `${BRAND.name} · ${BRAND.tagline}`,
  description: "A standing board of advisors that argues your decisions from your own numbers, a solver that does the math, and a ledger that shows what worked.",
};

export default function LandingPage() {
  return (
    <>
      <Hero />
      <Facts />
      <HowItWorks />
      <Engine />
      <Trust />
      <Security />
      <Faq />
      <Closing />
    </>
  );
}

function Label({ n, children }: { n: string; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-3 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
      <span className="num text-brass">{n}</span>
      <span className="h-px w-8 bg-border" aria-hidden />
      {children}
    </p>
  );
}

function Hero() {
  return (
    <section className="border-b">
      <div className="mx-auto grid max-w-6xl gap-14 px-4 pb-20 pt-16 sm:px-6 lg:grid-cols-[1.1fr_1fr] lg:items-end lg:pb-24 lg:pt-24">
        <div className="space-y-8">
          <p className="text-sm text-muted-foreground">
            <span className="font-display text-base italic text-foreground">{BRAND.arabic}</span>
            <span className="mx-2 text-border">/</span>
            {BRAND.name}, counsel, for the owner-led company
          </p>
          <h1 className="font-display text-[2.75rem] font-normal leading-[1.04] tracking-[-0.02em] sm:text-6xl lg:text-[4.25rem]">
            The board you never had time to build.
          </h1>
          <p className="max-w-xl text-lg leading-relaxed text-muted-foreground">
            Finance, marketing, sales, people, operations and risk argue your decision from your own numbers. The arithmetic settles it. You get one recommendation, the range it could land in, and a record of whether it worked.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" asChild>
              <Link href="/book-demo">
                Book a demo <ArrowRight />
              </Link>
            </Button>
            <Button size="lg" variant="ghost" asChild>
              <Link href="/sign-in">
                Explore the sample company <ArrowUpRight />
              </Link>
            </Button>
          </div>
        </div>
        <BoardMinute />
      </div>
    </section>
  );
}

/** The decision package, presented like a printed board minute. */
function BoardMinute() {
  return (
    <figure className="relative rounded-md border bg-card shadow-[0_1px_0_var(--border),0_20px_40px_-24px_rgba(23,70,58,0.25)]">
      <div className="flex items-center justify-between border-b px-6 py-4">
        <div className="flex items-center gap-2.5">
          <LogoMark className="size-6" />
          <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">Board minute · No. 0412</span>
        </div>
        <span className="rounded-sm border border-success/40 px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-success">Recommended</span>
      </div>
      <div className="space-y-5 px-6 py-6">
        <div>
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Question put to the board</p>
          <p className="mt-1 font-display text-xl leading-snug">“Should I hire two more sales reps, or raise ad spend by 40%?”</p>
        </div>
        <div className="border-s-2 border-brass ps-4">
          <p className="text-[11px] uppercase tracking-[0.14em] text-muted-foreground">Resolved</p>
          <p className="mt-1 text-[15px] leading-relaxed">Move budget out of saturated Meta into outbound and Google, and hire two reps from January.</p>
        </div>
        <dl className="grid grid-cols-3 divide-x border-y">
          {[
            ["12-month uplift", "+EGP 519K", "Likely between 87K and 1.06M"],
            ["Beats today", "94%", "of 10,000 simulations"],
            ["Cash floor", "Held", "every month, worst case"],
          ].map(([k, v, s]) => (
            <div key={k} className="px-3 py-3 first:ps-0">
              <dt className="text-[11px] text-muted-foreground">{k}</dt>
              <dd className="num font-display text-2xl">{v}</dd>
              <dd className="num text-[11px] text-muted-foreground">{s}</dd>
            </div>
          ))}
        </dl>
        <ul className="space-y-2 text-[13px]">
          <li className="flex gap-3">
            <span className="w-20 shrink-0 text-muted-foreground">Finance</span>
            <span>Objected: hiring is costly to reverse. New hires capped at two.</span>
          </li>
          <li className="flex gap-3">
            <span className="w-20 shrink-0 text-muted-foreground">Challenger</span>
            <span>Weakest assumption is outbound capacity. Reversal trigger: fewer than 24 meetings a month by February.</span>
          </li>
        </ul>
      </div>
      <figcaption className="border-t px-6 py-3 text-[11px] text-muted-foreground">Illustrative minute from the sample company. Every figure links to its source in the product.</figcaption>
    </figure>
  );
}

function Facts() {
  return (
    <section className="border-b bg-card">
      <div className="mx-auto grid max-w-6xl divide-y px-4 sm:px-6 md:grid-cols-3 md:divide-x md:divide-y-0">
        {[
          ["Starts from your spreadsheets", "An accounting export and a few sheets are enough. The baseline must match your books before anything unlocks."],
          ["Shows its work", "Every figure traces back to your data, a calculation or an assumption you can see and change."],
          ["Recommends, never acts", "Nothing is committed, spent or posted without your approval. Your data never trains any model."],
        ].map(([t, d]) => (
          <div key={t} className="py-8 md:px-8 md:first:ps-0 md:last:pe-0">
            <p className="font-display text-xl">{t}</p>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{d}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

function HowItWorks() {
  const steps = [
    ["Bring your numbers", "Upload ledger and sales exports. You confirm how the columns map, then review twelve months of revenue, cost and cash until they match your own records."],
    ["Put the question", "Ask in plain language, or take up an item the system raised itself, such as a channel whose acquisition cost jumped."],
    ["The board deliberates", "Each advisor proposes options in isolation. The options become one optimization problem, solved and stress-tested. The Challenger then attacks the winner."],
    ["Decide, then keep score", "Commit the recommendation with its range and reversal trigger. The ledger scores the prediction against what actually happened."],
  ];
  return (
    <section id="how" className="border-b">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <div className="space-y-4">
            <Label n="01">How it works</Label>
            <h2 className="font-display text-4xl leading-tight tracking-[-0.01em]">From a question to a decision you can defend.</h2>
            <p className="text-muted-foreground">A session takes one to three minutes, and you watch the deliberation as it happens.</p>
          </div>
          <ol className="divide-y border-y">
            {steps.map(([t, d], i) => (
              <li key={t} className="grid gap-2 py-6 sm:grid-cols-[3rem_1fr]">
                <span className="num font-display text-2xl text-brass">{i + 1}</span>
                <div>
                  <p className="font-medium">{t}</p>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{d}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}

function Engine() {
  return (
    <section id="engine" className="border-b bg-card">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
        <div className="max-w-2xl space-y-4">
          <Label n="02">The engine</Label>
          <h2 className="font-display text-4xl leading-tight tracking-[-0.01em]">The board argues. The arithmetic decides.</h2>
          <p className="text-muted-foreground">
            The advisors are language models, deliberately fenced in. They frame the question, propose options and raise objections. They are not allowed to calculate. Every figure comes from a deterministic engine that gives the same answer for the same inputs, months later.
          </p>
        </div>
        <div className="mt-14 grid gap-px overflow-hidden rounded-md border bg-border md:grid-cols-2">
          <div className="space-y-5 bg-background p-8">
            <p className="font-display text-2xl">At the table</p>
            <dl className="divide-y text-sm">
              {[
                ["Chair", "Frames your question, seats the right advisors, explains the outcome."],
                ["Advisors", "Finance, marketing, sales, people, operations and risk. Each proposes using only the levers it owns."],
                ["Objections", "Must be concrete: a constraint, a disputed estimate, or a missing option. Rhetoric changes nothing."],
                ["Challenger", "Required at every session, and judged on finding real faults."],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-4 py-3">
                  <dt className="font-medium">{k}</dt>
                  <dd className="text-muted-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="space-y-5 bg-background p-8">
            <p className="font-display text-2xl">In the engine room</p>
            <dl className="divide-y text-sm">
              {[
                ["Optimizer", "Mixed-integer programming over spend, hiring and ramp-up, with diminishing returns and carryover."],
                ["Constraints", "Your cash floor holds in every month. If constraints conflict, you're told which pair."],
                ["Simulation", "Ten thousand scenarios give the range, the odds of beating today's plan, and what binds."],
                ["Checker", "Any sentence with a number that can't be traced to its source is removed before you see it."],
              ].map(([k, v]) => (
                <div key={k} className="grid grid-cols-[6.5rem_1fr] gap-4 py-3">
                  <dt className="font-medium">{k}</dt>
                  <dd className="text-muted-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </div>
    </section>
  );
}

function Trust() {
  return (
    <section id="trust" className="border-b">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 sm:py-24">
        <div className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <div className="space-y-4">
            <Label n="03">Trust</Label>
            <h2 className="font-display text-4xl leading-tight tracking-[-0.01em]">We won&apos;t promise “accurate decisions.”</h2>
            <p className="text-muted-foreground">A decision is a choice under uncertainty. So we commit to things you can check, in the product, on every decision.</p>
          </div>
          <dl className="grid border-t sm:grid-cols-2">
            {[
              ["Every number", "is traceable", "Select any figure to see the data, calculation or assumption behind it."],
              ["Every estimate", "has a range", "You always see the pessimistic and optimistic case, not just the middle."],
              ["Every answer", "states its confidence", "Recommended, Best estimate, Needs input, or Abstain. The board says when it can't answer."],
              ["Every commitment", "is scored", "Predictions are compared with what happened, and the models recalibrate."],
            ].map(([a, b, d]) => (
              <div key={a} className="border-b py-6 sm:odd:border-e sm:odd:pe-8 sm:even:ps-8">
                <dt className="font-display text-2xl leading-tight">
                  {a} <span className="italic text-muted-foreground">{b}</span>
                </dt>
                <dd className="mt-2 text-sm text-muted-foreground">{d}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

function Security() {
  return (
    <section id="security" className="border-b bg-card">
      <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="grid gap-10 md:grid-cols-[1fr_3fr] md:items-start">
          <Label n="04">Your data</Label>
          <div className="grid gap-8 sm:grid-cols-3">
            {[
              ["Never used for training", "Mashura never trains models on your data. Numbers are computed by our own engine; the language model only writes the advisors\u2019 text."],
              ["Kept separate", "Every request is scoped to your company\u2019s own account. Data is encrypted in transit and stored in an encrypted database."],
              ["Never acted on", "The board recommends and tracks. Nothing is committed without your explicit approval."],
            ].map(([t, d]) => (
              <div key={t}>
                <p className="font-medium">{t}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

const FAQ = [
  ["Does it make decisions for me?", "No. It recommends, shows its reasoning and its uncertainty, and you decide. Nothing is executed in your systems."],
  ["What do I need to start?", "Twelve months of revenue, direct cost, operating expense and cash, usually one accounting export. Marketing spend, leads and deals by channel make the answers on budget decisions firmer."],
  ["Is it AI?", "The advisors are language models; the numbers are not. Every figure comes from an optimizer and a simulation that run on your data, and a checker removes anything that can't be traced."],
  ["Which decisions can it handle today?", "Budget allocation across channels and sales hiring, end to end. Pricing, workforce, cash and capacity follow. For anything outside that, the board tells you it can't quantify the question."],
  ["Is Arabic supported?", "Yes. Use the language button to switch the whole product to Arabic with a right-to-left layout."],
];

function Faq() {
  return (
    <section id="faq" className="border-b">
      <div className="mx-auto grid max-w-6xl gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.6fr]">
        <div className="space-y-4">
          <Label n="05">Questions</Label>
          <h2 className="font-display text-4xl leading-tight tracking-[-0.01em]">What owners ask us first.</h2>
          <p className="text-sm text-muted-foreground">
            Pricing is by company size, not seats.{" "}
            <Link href="/pricing" className="text-foreground underline underline-offset-4 hover:text-primary">
              See plans
            </Link>
          </p>
        </div>
        <div className="divide-y border-y">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group py-5 [&_summary::-webkit-details-marker]:hidden">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                {q}
                <span className="font-display text-xl text-muted-foreground transition-transform group-open:rotate-45" aria-hidden>
                  +
                </span>
              </summary>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">{a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section className="bg-primary text-primary-foreground">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-20 sm:px-6 md:grid-cols-[1.5fr_auto] md:items-end">
        <div className="space-y-4">
          <span className="block h-px w-12 bg-brass" aria-hidden />
          <h2 className="font-display text-4xl leading-tight tracking-[-0.01em] sm:text-5xl">Bring one real decision to the demo.</h2>
          <p className="max-w-xl opacity-80">Thirty minutes. We&apos;ll convene the board on a question you&apos;re facing, using a sample of your own numbers if you have them.</p>
        </div>
        <Button size="lg" className="bg-primary-foreground text-primary hover:bg-primary-foreground/90" asChild>
          <Link href="/book-demo">
            Pick a time <ArrowRight />
          </Link>
        </Button>
      </div>
    </section>
  );
}
