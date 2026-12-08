"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Check, ChevronDown, X } from "lucide-react";
import { useClose, useLedger, useSessions } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Card, CardContent } from "./ui/card";

const KEY = "mashura-start-here-hidden";

/** Plain meanings of the few terms the app can't avoid. */
const WORDS: [string, string][] = [
  ["Likely range", "Where the result should land 8 times in 10. The bold number in the middle is the most likely outcome."],
  ["Cash floor", "The lowest bank balance you are willing to reach in any month. No recommendation is allowed to go below it."],
  ["Recommended / Best estimate", "Recommended means the data is strong enough to act on. Best estimate means the direction is right but the numbers are rough. Add more data to firm it up."],
  ["Decision ledger", "Every decision you approve, what the board expected, and what really happened, so you can see whether the advice worked."],
];

/**
 * Guided mode's start-here checklist on the dashboard: the four things a new owner does, in order,
 * each ticked from real activity. Hides itself once everything is done, or when dismissed.
 */
export function StartHere() {
  const sessions = useSessions();
  const ledger = useLedger();
  const close = useClose();
  const [hidden, setHidden] = React.useState(true);
  // Collapsed to a one-line progress bar by default so it never pushes the board's answer down the page.
  const [expanded, setExpanded] = React.useState(false);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of a browser preference
    setHidden(localStorage.getItem(KEY) === "1");
  }, []);
  if (hidden || !sessions.data || !ledger.data || !close.data) return null;

  const asked = sessions.data.sessions.length > 0;
  const approved = ledger.data.entries.length > 0;
  const closed = !!close.data.last_close;
  const steps = [
    { done: true, title: "Set up your company", text: "Your numbers are in. You can change them any time.", href: "/onboarding", cta: "Review" },
    { done: asked, title: "Ask the board a question", text: "Ask about ads, hiring or cash. Your board of advisors argues it out and the solver picks the best plan.", href: "/app/decision-room", cta: "Ask now" },
    { done: approved, title: "Approve a recommendation", text: "Pick the option you'll act on. It becomes a dated to-do list and is tracked against what really happens.", href: "/app/recommendations", cta: "See recommendations" },
    { done: closed, title: "Close each month", text: close.data.due ? "Enter last month's four totals in the card below. It takes two minutes." : "When a month ends, a short card appears here asking for four totals.", href: null, cta: null },
  ];
  if (steps.every((s) => s.done)) return null;
  const doneCount = steps.filter((s) => s.done).length;

  const next = steps.find((s) => !s.done)!;
  const hide = () => {
    localStorage.setItem(KEY, "1");
    setHidden(true);
  };

  return (
    <Card className="border-primary/20">
      <CardContent className="space-y-4 py-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-brass">Getting started</p>
          <div className="flex items-center gap-1.5" aria-hidden>
            {steps.map((s) => (
              <span key={s.title} className={cn("h-1.5 w-6 rounded-full", s.done ? "bg-success" : "bg-muted")} />
            ))}
          </div>
          <p className="num text-xs text-muted-foreground">{`${doneCount} of 4 done`}</p>
          <p className="text-sm">
            <span className="text-muted-foreground">Next: </span>
            <span className="font-medium">{next.title}</span>
          </p>
          <div className="ms-auto flex items-center gap-1">
            {next.href ? (
              <Button size="sm" variant="secondary" asChild>
                <Link href={next.href}>
                  {next.cta} <ArrowRight className="rtl:rotate-180" />
                </Link>
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" onClick={() => setExpanded((x) => !x)} aria-expanded={expanded}>
              {expanded ? "Hide steps" : "Show steps"} <ChevronDown className={cn("transition-transform", expanded && "rotate-180")} />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label="Hide the start-here guide" onClick={hide}>
              <X />
            </Button>
          </div>
        </div>
        {expanded ? (
          <>
        <ol className="grid gap-3 md:grid-cols-4">
          {steps.map((s, i) => {
            const current = !s.done && steps.slice(0, i).every((x) => x.done);
            return (
              <li key={s.title} className={cn("flex flex-col gap-2 rounded-md border p-4", current && "border-primary bg-primary-soft/40", s.done && "bg-muted/40")}>
                <span className={cn("flex size-6 items-center justify-center rounded-full text-xs font-semibold", s.done ? "bg-success text-white" : current ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>
                  {s.done ? <Check className="size-3.5" aria-label="done" /> : i + 1}
                </span>
                <p className={cn("text-sm font-medium", s.done && "text-muted-foreground line-through")}>{s.title}</p>
                <p className="flex-1 text-xs text-muted-foreground">{s.text}</p>
                {s.href && !s.done ? (
                  <Button size="sm" variant="secondary" asChild className="self-start">
                    <Link href={s.href}>
                      {s.cta} <ArrowRight />
                    </Link>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ol>
        <details className="group rounded-md border bg-card px-4 py-3 text-sm">
          <summary className="cursor-pointer font-medium">What the words mean</summary>
          <dl className="mt-3 grid gap-3 sm:grid-cols-2">
            {WORDS.map(([w, d]) => (
              <div key={w}>
                <dt className="text-[13px] font-medium">{w}</dt>
                <dd className="text-xs text-muted-foreground">{d}</dd>
              </div>
            ))}
          </dl>
        </details>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
