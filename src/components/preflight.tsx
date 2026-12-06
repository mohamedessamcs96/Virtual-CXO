"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Info, LoaderCircle, MessagesSquare } from "lucide-react";
import { industryKind, type CompanyState } from "@/lib/company";
import { errorText, explainError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

type CompanyKey = "spend_meta" | "spend_google" | "leads_per_month" | "win_rate_pct" | "rep_cost" | "sales_reps" | "ad_sales_share_pct";
/** company: saved to the company's numbers. question: sent with this question only (a branch's set-up cost). */
export type Ask = { key: string; label: string; hint: string; suffix: string; scope: "company" | "question"; required?: boolean };
export type QuestionKind = "location" | "pricing" | null;

// What a question is about, in English or Arabic. Rule-based on purpose: this runs before any AI call.
const MARKETING = /(\bads?\b|advert|marketing|budget|channel|spend|campaign|meta|facebook|instagram|google|leads?|sales|customers?|students?|registr|grow|increase|more (?:sales|clients)|إعلان|اعلان|تسويق|ميزاني|مبيعات|عملاء|طلاب|زياد|ازود|أزود|نمو|فيسبوك|جوجل)/i;
const HIRING = /(\breps?\b|salesperson|sales staff|hire|hiring|headcount|توظيف|موظف|مندوب|بياع)/i;
const BRANCH = /(branch|second (?:location|site|shop|store|gym|clinic|café|cafe)|new (?:location|site|outlet)|open (?:a|another|a second|a new) |فرع|مكان جديد|موقع جديد)/i;
const PRICE = /(price|pricing|charge more|raise .*fee|سعر|أسعار|اسعار|تسعير|\d+\s*(?:egp|le|جنيه|ج\.م)?\s*(?:instead of|rather than|بدل|بدلا من|بدلًا من)\s*\d+|cheaper|discount|lower the (?:fee|cost)|خصم|أرخص|ارخص)/i;
const UNSUPPORTED = /(new product|franchise|acquire|merger|منتج جديد|امتياز|استحواذ)/i;

export function questionKind(question: string): QuestionKind {
  if (BRANCH.test(question)) return "location";
  if (PRICE.test(question)) return "pricing";
  return null;
}

/** Figures the question needs: company numbers not entered yet, or numbers specific to this question. */
export function missingInputs(question: string, c: CompanyState | undefined): Ask[] {
  if (!c) return [];
  const com = c.commercial;
  const cur = c.profile.currency || "EGP";
  const consumer = industryKind(c.profile.industry) === "consumer";
  const kind = questionKind(question);
  if (kind === "location")
    return [
      { key: "setup_cost", label: "Set-up cost of the new place", hint: "Fit-out, equipment, deposit, opening marketing", suffix: cur, scope: "question", required: true },
      { key: "fixed_monthly", label: "Its monthly fixed costs", hint: "Rent, staff, utilities, whether or not customers come", suffix: cur, scope: "question", required: true },
      { key: "price", label: "Average monthly revenue per customer", hint: "e.g. a gym membership, or what a regular spends a month", suffix: cur, scope: "question", required: true },
      { key: "customers", label: "Customers per month once it's established", hint: "Your best estimate; the model tests it high and low", suffix: "", scope: "question", required: true },
      { key: "capacity", label: "Most customers it can serve a month", hint: "Optional", suffix: "", scope: "question" },
      { key: "ramp_months", label: "Months to fill up", hint: "Optional, 6 if empty", suffix: "", scope: "question" },
    ];
  if (kind === "pricing")
    return [
      { key: "price", label: "Current price", hint: "Of the product or service in question", suffix: cur, scope: "question", required: true },
      { key: "units", label: "Units sold per month at that price", hint: "Students, members, orders...", suffix: "", scope: "question", required: true },
      { key: "unit_cost", label: "Cost of each extra unit", hint: "Optional. Materials, fees, commission; 0 for most courses", suffix: cur, scope: "question" },
      { key: "capacity", label: "Most units you can sell a month", hint: "Optional. Seats, slots, stock", suffix: "", scope: "question" },
      { key: "past_price", label: "A price you charged before", hint: "Optional. Lets the model measure how your customers react", suffix: cur, scope: "question" },
      { key: "past_units", label: "Units per month at that old price", hint: "Optional, with the old price", suffix: "", scope: "question" },
    ];
  const out: Ask[] = [];
  const ask = (key: CompanyKey, label: string, hint: string, suffix: string) => out.push({ key, label, hint, suffix, scope: "company" });
  if (MARKETING.test(question)) {
    if (com.spend_meta == null && com.spend_google == null && com.spend_outbound == null) {
      ask("spend_meta", "Meta ads (Facebook, Instagram) per month", "Enter 0 if you don't run them", cur);
      ask("spend_google", "Google ads per month", "Enter 0 if you don't run them", cur);
    }
    const runsAds = (com.spend_meta ?? 0) > 0 || (com.spend_google ?? 0) > 0 || (com.spend_meta == null && com.spend_google == null);
    if (runsAds && com.ad_sales_share_pct == null) ask("ad_sales_share_pct", "Share of your sales that come from ads", "A rough guess is fine. If almost every buyer found you through an ad, enter 90", "%");
    if (com.leads_per_month == null) ask("leads_per_month", consumer ? "Enquiries per month" : "Qualified leads per month", "People who asked or showed interest, not only those who bought", "");
    if (com.win_rate_pct == null)
      ask("win_rate_pct", consumer ? "Share of enquiries that buy" : "Win rate on new deals", consumer ? "Buyers ÷ enquiries × 100. 5 buyers from 40 enquiries = 12.5" : "Deals won ÷ deals decided × 100", "%");
  }
  if (HIRING.test(question)) {
    if (com.sales_reps == null) ask("sales_reps", "Sales staff today", "Enter 0 if none", "");
    if (com.rep_cost == null) ask("rep_cost", "Monthly cost of one salesperson", "Salary plus commission and insurance", cur);
    if (com.win_rate_pct == null && !out.some((a) => a.key === "win_rate_pct")) ask("win_rate_pct", consumer ? "Share of enquiries that buy" : "Win rate on new deals", "Won ÷ decided × 100", "%");
  }
  return out;
}

/** True when the question is about something the calculations can't size yet (a new product, a franchise...). */
export function outOfScope(question: string): boolean {
  return UNSUPPORTED.test(question) && !HIRING.test(question) && questionKind(question) === null;
}

export function Preflight({ asks, company, unsupported, kind, busy, onContinue }: { asks: Ask[]; company: CompanyState; unsupported: boolean; kind: QuestionKind; busy: boolean; onContinue: (inputs?: Record<string, number | string>) => void }) {
  const qc = useQueryClient();
  const [vals, setVals] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const num = (k: string) => (vals[k]?.trim() && Number.isFinite(Number(vals[k])) ? Number(vals[k]) : null);
  const filled = asks.filter((a) => num(a.key) != null);
  const questionAsks = asks.filter((a) => a.scope === "question");
  const missingRequired = asks.filter((a) => a.required && num(a.key) == null);

  const saveAndGo = async () => {
    setSaving(true);
    setError(null);
    try {
      const companyAsks = filled.filter((a) => a.scope === "company");
      if (companyAsks.length) {
        const commercial: Record<string, unknown> = { ...company.commercial };
        for (const a of companyAsks) commercial[a.key] = num(a.key);
        const res = await fetch("/api/v1/company", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...company, commercial }) });
        if (!res.ok) throw new Error(explainError(res.status, await res.json().catch(() => null)));
        await qc.invalidateQueries();
      }
      const inputs: Record<string, number | string> = {};
      for (const a of filled) if (a.scope === "question") inputs[a.key] = num(a.key)!;
      onContinue(questionAsks.length && kind ? { kind, ...inputs } : undefined);
    } catch (e) {
      setError(`Your figures weren't saved. ${errorText(e)} You can also ask without them.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-brass/40 bg-brass/5 p-4">
      {unsupported ? (
        <p className="flex gap-2 text-[13px] leading-relaxed">
          <Info className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
          <span>The board can calculate ad budgets, sales hiring, prices and opening a new location. A question about a new product, a franchise or an acquisition can&apos;t be sized yet: the board will stop and list what it would need instead of guessing. You can still ask it.</span>
        </p>
      ) : null}
      {asks.length ? (
        <>
          <div className="flex items-start gap-2">
            <ClipboardList className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
            <div>
              {questionAsks.length ? (
                <>
                  <p className="text-sm font-semibold">{kind === "location" ? "To size a new location, the model needs these figures" : "To find the best price, the model needs these figures"}</p>
                  <p className="text-[13px] text-muted-foreground">They are used for this question only. The model tests each one high and low, so a careful estimate is enough.</p>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold">Before the board meets: these numbers would make the answer sharper</p>
                  <p className="text-[13px] text-muted-foreground">Without them the board uses typical figures for your industry and says so. Anything you enter is saved to your company numbers.</p>
                </>
              )}
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {asks.map((a) => (
              <Field key={a.key} label={a.label} hint={a.hint} htmlFor={`pf-${a.key}`}>
                <div className="relative">
                  <Input id={`pf-${a.key}`} inputMode="decimal" value={vals[a.key] ?? ""} onChange={(e) => setVals((v) => ({ ...v, [a.key]: e.target.value.replace(/[^\d.]/g, "") }))} className={a.suffix ? "pe-12" : undefined} />
                  {a.suffix ? <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-xs text-muted-foreground">{a.suffix}</span> : null}
                </div>
              </Field>
            ))}
          </div>
        </>
      ) : null}
      {error ? <p className="text-[13px] text-danger">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="secondary" onClick={() => onContinue()} disabled={saving || busy}>
          {asks.length ? "Ask without them" : "Ask anyway"}
        </Button>
        {asks.length ? (
          <Button type="button" onClick={saveAndGo} disabled={saving || busy || filled.length === 0 || missingRequired.length > 0}>
            {saving || busy ? <LoaderCircle className="animate-spin" /> : <MessagesSquare />} {questionAsks.length ? "Convene with these figures" : "Save and convene"}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
