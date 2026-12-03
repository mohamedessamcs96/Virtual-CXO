import type { Metadata } from "next";
import Link from "next/link";
import { Check, Minus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Plans priced by company revenue band. One primary user, a whole executive board.",
};

/** Essentials price: a placeholder to confirm with the CEO (also PRICE_BY_BAND in backend/core/tracking.py). */
const PLANS = [
  {
    name: "Essentials",
    band: "Annual revenue under EGP 10M",
    price: "2,900",
    blurb: "For small businesses: shops, clinics, cafés, workshops and young companies.",
    cta: "Book a demo",
    features: ["Core board: Chair, CFO, CMO, Quant, Challenger", "Marketing budget, hiring and cash decisions", "Guided mode in plain language", "Ready-made answers for your industry", "Excel & CSV intake", "Decision ledger"],
  },
  {
    name: "Starter",
    band: "Annual revenue EGP 10M to 50M",
    price: "7,500",
    blurb: "For owner-managed companies getting their first board.",
    cta: "Book a demo",
    features: ["Core board: Chair, CFO, CMO, CSO, Quant, Challenger", "Budget & spend allocation decisions", "Standard-depth sessions", "Excel & CSV intake with mapping assistant", "Decision ledger", "Email support"],
  },
  {
    name: "Growth",
    band: "Annual revenue EGP 50M to 150M",
    price: "14,500",
    blurb: "The full board for companies scaling past one founder's bandwidth.",
    cta: "Book a demo",
    featured: true,
    features: ["Everything in Starter", "Full roster incl. COO, CHRO, Risk", "Deep sessions with two debate rounds", "Scenario Lab and trade-off frontier", "System-raised decisions from monitoring rules", "Onboarding with a decision analyst"],
  },
  {
    name: "Scale",
    band: "Annual revenue EGP 150M to 500M",
    price: "24,500",
    blurb: "For multi-team companies with a part-time CFO and investors to answer to.",
    cta: "Talk to us",
    features: ["Everything in Growth", "Accounting & ads connectors (as released)", "Multiple approvers and roles", "Quarterly model calibration review", "Data residency options", "Priority support"],
  },
];

const COMPARE: [string, boolean | string, boolean | string, boolean | string, boolean | string][] = [
  ["Board sessions per month", "8", "20", "60", "Unlimited fair use"],
  ["Every number traced to source", true, true, true, true],
  ["Monte Carlo ranges & reversal triggers", true, true, true, true],
  ["Guided mode & industry templates", true, true, true, true],
  ["Edit assumptions and re-solve live", true, true, true, true],
  ["Trade-off frontier", false, false, true, true],
  ["Ask any single agent", true, true, true, true],
  ["Benchmark priors (opt-in pool)", false, false, true, true],
  ["Connectors", false, false, false, true],
];

export default function PricingPage() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
      <div className="mx-auto mb-14 max-w-2xl space-y-3 text-center">
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-brass">Pricing</p>
        <h1 className="font-display text-5xl font-normal tracking-[-0.02em]">Priced by company size, not seats</h1>
        <p className="text-lg text-muted-foreground">A board serves one primary user, so per-seat pricing makes no sense. Pick the band that matches your revenue. Prices are per month, billed annually.</p>
      </div>

      <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-4">
        {PLANS.map((p) => (
          <div key={p.name} className={cn("relative flex flex-col rounded-md border bg-card p-7", p.featured && "border-primary")}>
            {p.featured ? <span className="absolute -top-px start-7 end-7 h-0.5 bg-brass" aria-hidden /> : null}
            <p className="font-display text-2xl">{p.name}{p.featured ? <span className="ms-2 align-middle text-[11px] font-sans font-medium uppercase tracking-[0.14em] text-brass">Most chosen</span> : null}</p>
            <p className="text-sm text-muted-foreground">{p.band}</p>
            <p className="mt-5 flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="text-sm text-muted-foreground">EGP</span>
              <span className="num font-display text-4xl 2xl:text-5xl">{p.price}</span>
              <span className="text-sm text-muted-foreground">/ month</span>
            </p>
            <p className="mt-3 text-sm text-muted-foreground">{p.blurb}</p>
            <Button className="mt-6" variant={p.featured ? "primary" : "secondary"} asChild>
              <Link href="/book-demo">{p.cta}</Link>
            </Button>
            <ul className="mt-7 space-y-2.5 text-sm">
              {p.features.map((f) => (
                <li key={f} className="flex gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden />
                  {f}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      <div className="mt-16 overflow-x-auto rounded-md border bg-card">
        <table className="w-full min-w-[760px] text-start text-sm">
          <caption className="sr-only">Plan comparison</caption>
          <thead>
            <tr className="border-b">
              <th scope="col" className="px-6 py-4 font-semibold">Compare plans</th>
              {PLANS.map((p) => (
                <th key={p.name} scope="col" className="px-6 py-4 font-semibold">
                  {p.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">
            {COMPARE.map(([label, ...vals]) => (
              <tr key={label}>
                <th scope="row" className="px-6 py-3.5 font-normal text-muted-foreground">
                  {label}
                </th>
                {vals.map((v, i) => (
                  <td key={i} className="px-6 py-3.5">
                    {v === true ? <Check className="size-4 text-success" aria-label="Included" /> : v === false ? <Minus className="size-4 text-muted-foreground/50" aria-label="Not included" /> : <span className="num">{v}</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-12 rounded-md border bg-muted/40 p-6 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Value-linked option for design partners.</span> We also offer a lower base fee plus a share of value measured in your decision ledger. Ask about it on the demo.
      </div>
    </div>
  );
}
