"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ClipboardList, Info, LoaderCircle, MessagesSquare } from "lucide-react";
import { industryKind, type CompanyState } from "@/lib/company";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

type Key = "spend_meta" | "spend_google" | "leads_per_month" | "win_rate_pct" | "rep_cost" | "sales_reps" | "ad_sales_share_pct";
export type Ask = { key: Key; label: string; hint: string; suffix: string };

// What a question is about, in English or Arabic. Rule-based on purpose: this runs before any AI call.
const MARKETING = /(\bads?\b|advert|marketing|budget|channel|spend|campaign|meta|facebook|instagram|google|leads?|sales|customers?|students?|registr|grow|increase|more (?:sales|clients)|إعلان|اعلان|تسويق|ميزاني|مبيعات|عملاء|طلاب|زياد|ازود|أزود|نمو|فيسبوك|جوجل)/i;
const HIRING = /(\breps?\b|salesperson|sales staff|hire|hiring|headcount|توظيف|موظف|مندوب|بياع)/i;
const UNSUPPORTED = /(branch|location|open (?:a|another|new)|price|pricing|new product|franchise|rent|فرع|مكان|موقع|سعر|أسعار|اسعار|منتج جديد|إيجار|ايجار)/i;

/** Inputs this question needs that the company hasn't entered yet. */
export function missingInputs(question: string, c: CompanyState | undefined): Ask[] {
  if (!c) return [];
  const com = c.commercial;
  const cur = c.profile.currency || "EGP";
  const consumer = industryKind(c.profile.industry) === "consumer";
  const out: Ask[] = [];
  if (MARKETING.test(question)) {
    if (com.spend_meta == null && com.spend_google == null && com.spend_outbound == null) {
      out.push({ key: "spend_meta", label: "Meta ads (Facebook, Instagram) per month", hint: "Enter 0 if you don't run them", suffix: cur });
      out.push({ key: "spend_google", label: "Google ads per month", hint: "Enter 0 if you don't run them", suffix: cur });
    }
    const runsAds = (com.spend_meta ?? 0) > 0 || (com.spend_google ?? 0) > 0 || (com.spend_meta == null && com.spend_google == null);
    if (runsAds && com.ad_sales_share_pct == null)
      out.push({ key: "ad_sales_share_pct", label: "Share of your sales that come from ads", hint: "A rough guess is fine. If almost every buyer found you through an ad, enter 90", suffix: "%" });
    if (com.leads_per_month == null)
      out.push({ key: "leads_per_month", label: consumer ? "Enquiries per month" : "Qualified leads per month", hint: "People who asked or showed interest, not only those who bought", suffix: "" });
    if (com.win_rate_pct == null)
      out.push({ key: "win_rate_pct", label: consumer ? "Share of enquiries that buy" : "Win rate on new deals", hint: consumer ? "Buyers ÷ enquiries × 100. 5 buyers from 40 enquiries = 12.5" : "Deals won ÷ deals decided × 100", suffix: "%" });
  }
  if (HIRING.test(question)) {
    if (com.sales_reps == null) out.push({ key: "sales_reps", label: "Sales staff today", hint: "Enter 0 if none", suffix: "" });
    if (com.rep_cost == null) out.push({ key: "rep_cost", label: "Monthly cost of one salesperson", hint: "Salary plus commission and insurance", suffix: cur });
    if (com.win_rate_pct == null && !out.some((a) => a.key === "win_rate_pct"))
      out.push({ key: "win_rate_pct", label: consumer ? "Share of enquiries that buy" : "Win rate on new deals", hint: "Won ÷ decided × 100", suffix: "%" });
  }
  return out;
}

/** True when the question is about something the calculations can't size yet (a branch, a price change...). */
export function outOfScope(question: string): boolean {
  return UNSUPPORTED.test(question) && !HIRING.test(question);
}

export function Preflight({ asks, company, unsupported, busy, onContinue }: { asks: Ask[]; company: CompanyState; unsupported: boolean; busy: boolean; onContinue: () => void }) {
  const qc = useQueryClient();
  const [vals, setVals] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const filled = asks.filter((a) => vals[a.key]?.trim() && Number.isFinite(Number(vals[a.key])));

  const saveAndGo = async () => {
    setSaving(true);
    setError(null);
    try {
      const commercial = { ...company.commercial };
      for (const a of filled) commercial[a.key] = Number(vals[a.key]);
      const res = await fetch("/api/v1/company", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...company, commercial }) });
      if (!res.ok) throw new Error();
      await qc.invalidateQueries();
      onContinue();
    } catch {
      setError("Couldn't save. Try again, or ask without them.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 rounded-xl border border-brass/40 bg-brass/5 p-4">
      {unsupported ? (
        <p className="flex gap-2 text-[13px] leading-relaxed">
          <Info className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
          <span>The board can calculate ad budgets and sales hiring today. A question about a new branch, a price change or a new product can&apos;t be sized yet: the board will stop and list what it would need instead of guessing. You can still ask it.</span>
        </p>
      ) : null}
      {asks.length ? (
        <>
          <div className="flex items-start gap-2">
            <ClipboardList className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
            <div>
              <p className="text-sm font-semibold">Before the board meets: these numbers would make the answer sharper</p>
              <p className="text-[13px] text-muted-foreground">Without them the board uses typical figures for your industry and says so. Anything you enter is saved to your company numbers.</p>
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
        <Button type="button" variant="secondary" onClick={onContinue} disabled={saving || busy}>
          {asks.length ? "Ask without them" : "Ask anyway"}
        </Button>
        {asks.length ? (
          <Button type="button" onClick={saveAndGo} disabled={saving || busy || filled.length === 0}>
            {saving || busy ? <LoaderCircle className="animate-spin" /> : <MessagesSquare />} Save and convene
          </Button>
        ) : null}
      </div>
    </div>
  );
}
