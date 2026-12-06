"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, CircleCheck, ClipboardPaste, LoaderCircle, ShieldCheck, Sparkles, TriangleExclamationPoint } from "lucide-react";
import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { COLLECTION_CYCLES, CONSTRAINT_CHOICES, GROWTH_STAGES, INDUSTRIES, INDUSTRY_INFO, INDUSTRY_TEMPLATES, industryKind, PRICING_MODELS, REVENUE_BANDS, SEASONALITY, SIZE_BANDS, intakeConfidence, missingRequired, periodLabel, sampleCompany, type CompanyState, type MonthRow } from "@/lib/company";
import { explainError } from "@/lib/api";
import { cn, fmtMoney } from "@/lib/utils";
import { LogoMark } from "@/components/logo";
import { CsvImport } from "@/components/csv-import";
import { LanguageToggle } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";

const STEPS = ["Company", "Your business", "Objective", "Financials", "Sales & marketing", "Review"];
const TITLES = ["Tell us about your company", "How your business works", "What should the board optimize?", "Your last 12 months", "How you sell", "Does this match your books?"];
const INTROS = [
  "Pick what fits. Everything you enter stays private to your company and can be changed later.",
  "A few taps. These tell the board how you earn and collect money, so it doesn't have to guess.",
  "These become hard constraints every recommendation must respect.",
  "Monthly totals from your accounting system. Paste straight from Excel: copy the four columns and press ⌘V in the first cell.",
  "Current monthly levels. Zero is a fine answer: the board starts every option from where you are today.",
  "Nothing unlocks until you confirm. If these don't match your own records, fix them first.",
];

const parseNum = (s: string): number | null => {
  const t = s.replace(/[,\s]/g, "").replace(/[^\d.\-]/g, "");
  if (!t || t === "-" || t === ".") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

async function saveError(res: Response): Promise<string[]> {
  const data = await res.json().catch(() => ({}));
  if (Array.isArray(data.missing)) return data.missing;
  if (data.error === "invalid" && Array.isArray(data.issues)) {
    return data.issues.map((issue: { path?: (string | number)[]; message?: string }) => {
      const field = issue.path?.join(".");
      return field ? `${field}: ${issue.message ?? "Invalid value"}` : issue.message ?? "Invalid request";
    });
  }
  return [explainError(res.status, data)];
}

/** Number input that shows thousands separators and stores a plain number. */
function NumInput({ value, onChange, id, placeholder, invalid, suffix, className, onPaste }: { value: number | null; onChange: (v: number | null) => void; id?: string; placeholder?: string; invalid?: boolean; suffix?: string; className?: string; onPaste?: (e: React.ClipboardEvent<HTMLInputElement>) => void }) {
  const [text, setText] = React.useState(value == null ? "" : value.toLocaleString("en-US"));
  const [focused, setFocused] = React.useState(false);
  const shown = focused ? text : value == null ? "" : value.toLocaleString("en-US");
  return (
    <div className="relative">
      <Input
        id={id}
        inputMode="decimal"
        value={shown}
        placeholder={placeholder}
        aria-invalid={invalid || undefined}
        className={cn("num text-end", suffix && "pe-12", className)}
        onFocus={() => {
          setText(value == null ? "" : String(value));
          setFocused(true);
        }}
        onBlur={() => setFocused(false)}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseNum(e.target.value));
        }}
        onPaste={onPaste}
      />
      {suffix ? <span className="pointer-events-none absolute end-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{suffix}</span> : null}
    </div>
  );
}

export default function OnboardingPage() {
  const router = useRouter();
  const [c, setC] = React.useState<CompanyState | null>(null);
  const [saving, setSaving] = React.useState<"idle" | "saving" | "saved" | "error">("idle");
  const [errors, setErrors] = React.useState<string[]>([]);
  const [confirming, setConfirming] = React.useState(false);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const loaded = React.useRef(false);

  React.useEffect(() => {
    fetch("/api/v1/company")
      .then((r) => {
        if (r.status === 401) {
          router.replace("/sign-in?next=/onboarding");
          return null;
        }
        return r.json();
      })
      .then((d: CompanyState | null) => {
        if (d) {
          loaded.current = true;
          // ?step=N opens a given step directly (links from Data Health and the Decision Room).
          const want = Number(new URLSearchParams(window.location.search).get("step"));
          setC(Number.isInteger(want) && want >= 0 && want <= 5 && new URLSearchParams(window.location.search).has("step") ? { ...d, step: want } : d);
        }
      });
  }, [router]);

  // Autosave to the server (resumable on any device).
  React.useEffect(() => {
    if (!c || !loaded.current) return;
    const t = setTimeout(async () => {
      setSaving("saving");
      try {
        const res = await fetch("/api/v1/company", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(c) });
        setSaving(res.ok ? "saved" : "error");
      } catch {
        setSaving("error");
      }
    }, 600);
    return () => clearTimeout(t);
  }, [c]);

  React.useEffect(() => {
    headingRef.current?.focus();
  }, [c?.step]);

  if (!c) {
    return (
      <div className="mx-auto max-w-4xl space-y-4 px-6 py-16">
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const step = c.step;
  const set = (fn: (x: CompanyState) => CompanyState) => setC((x) => (x ? fn(x) : x));
  const go = (n: number) => {
    setErrors([]);
    set((x) => ({ ...x, step: Math.max(0, Math.min(STEPS.length - 1, n)) }));
  };

  const validateStep = (): string[] => {
    if (step === 0) return [!c.profile.name.trim() && "Enter your company name", !c.profile.industry && "Choose an industry", !c.profile.size_band && "Choose a size band"].filter(Boolean) as string[];
    if (step === 2) return c.objective.cash_floor == null ? ["Set a cash floor (enter 0 if you have none)"] : [];
    if (step === 3) {
      const full = c.months.filter((m) => m.revenue != null && m.direct_cost != null && m.opex != null && m.cash != null).length;
      return full < 6 ? [`Fill at least 6 complete months (you have ${full}). Twelve gives the best forecasts.`] : [];
    }
    if (step === 4) {
      const e: string[] = [];
      if (c.commercial.spend_meta == null && c.commercial.spend_google == null && c.commercial.spend_outbound == null) e.push("Enter your monthly ads or selling spend, or switch on \"We don't run paid ads\"");
      if (c.commercial.sales_reps == null) e.push("Enter the number of sales staff, or switch on \"No dedicated sales staff\"");
      return e;
    }
    return [];
  };

  const next = () => {
    const e = validateStep();
    setErrors(e);
    if (!e.length) go(step + 1);
  };

  const confirm = async () => {
    setConfirming(true);
    try {
      const res = await fetch("/api/v1/company", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...c, confirm: true }) });
      if (res.ok) {
        router.push("/app");
        router.refresh();
        return;
      }
      setErrors(await saveError(res));
    } catch {
      setErrors(["Couldn't reach the server. Check your connection and try again."]);
    }
    setConfirming(false);
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <LogoMark />
            <span className="text-sm font-semibold">Set up your board</span>
          </div>
          <LanguageToggle />
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
            {saving === "saving" ? <LoaderCircle className="size-3.5 animate-spin" /> : saving === "error" ? <TriangleExclamationPoint className="size-3.5 text-danger" /> : <Check className="size-3.5 text-success" />}
            {saving === "saving" ? "Saving…" : saving === "error" ? "Couldn't save" : "Saved. Resume anytime."}
          </span>
        </div>
        <div className="mx-auto max-w-4xl space-y-3 px-4 pb-4 sm:px-6">
          <ConfidenceMeter c={c} />
          <ol className="grid grid-cols-6 gap-2" aria-label="Onboarding steps">
            {STEPS.map((label, i) => (
              <li key={label} aria-current={i === step ? "step" : undefined}>
                <button type="button" onClick={() => go(i)} className="block w-full cursor-pointer text-start" aria-label={`Go to step ${i + 1}: ${label}`}>
                  <div className={cn("h-1 rounded-full", i < step ? "bg-primary" : i === step ? "bg-brass" : "bg-muted")} />
                  <span className={cn("mt-1.5 hidden text-[11px] font-medium sm:block", i <= step ? "text-foreground" : "text-muted-foreground")}>
                    {i + 1}. {label}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 ref={headingRef} tabIndex={-1} className="font-display text-3xl font-medium tracking-tight outline-none">
              {TITLES[step]}
            </h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{INTROS[step]}</p>
          </div>
          {step < 5 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                // Only this step: the confidence meter must reflect what has actually been answered.
                const s = sampleCompany(c.tenant);
                set((x) => {
                  if (x.step === 0) return { ...x, profile: { ...s.profile, name: x.profile.name || s.profile.name } };
                  if (x.step === 1) return { ...x, business: s.business };
                  if (x.step === 2) return { ...x, objective: s.objective };
                  if (x.step === 3) return { ...x, months: s.months };
                  return { ...x, commercial: s.commercial };
                });
              }}
            >
              <Sparkles /> Fill this step with sample answers
            </Button>
          ) : null}
        </div>

        <div className="mt-8">
          {step === 0 && <StepProfile c={c} set={set} />}
          {step === 1 && <StepBusiness c={c} set={set} />}
          {step === 2 && <StepObjective c={c} set={set} />}
          {step === 3 && <StepFinancials c={c} set={set} />}
          {step === 4 && <StepCommercial c={c} set={set} />}
          {step === 5 && <StepReview c={c} />}
        </div>

        {errors.length ? (
          <div role="alert" className="mt-6 rounded-md border border-danger/30 bg-danger-soft/50 p-4 text-sm">
            <ul className="list-disc space-y-1 ps-5">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </main>

      <footer className="sticky bottom-0 border-t bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Button variant="ghost" onClick={() => go(step - 1)} disabled={step === 0}>
            <ArrowLeft /> Back
          </Button>
          {step < STEPS.length - 1 ? (
            <Button onClick={next}>
              Continue <ArrowRight />
            </Button>
          ) : (
            <Button onClick={confirm} disabled={confirming || missingRequired(c).length > 0}>
              {confirming ? <LoaderCircle className="animate-spin" /> : <CircleCheck />} Confirm and open my board
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
}

type StepProps = { c: CompanyState; set: (fn: (x: CompanyState) => CompanyState) => void };
const selectCls = "h-9 w-full rounded-lg border border-input bg-card px-3 text-sm";

function Chips({ label, value, options, onChange, hint, cols = "sm:grid-cols-3", typical }: { label: string; value?: string; options: { id: string; hint?: string }[]; onChange: (v: string) => void; hint?: string; cols?: string; typical?: boolean }) {
  return (
    <fieldset>
      <legend className="mb-2 text-[13px] font-medium">
        {label} {typical ? <span className="ms-1.5 rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-normal text-warning">Typical for your industry. Confirm or change.</span> : null}
      </legend>
      <div className={cn("grid gap-2", cols)}>
        {options.map((o) => (
          <label key={o.id} className={cn("cursor-pointer rounded-md border px-3 py-2.5 text-sm transition-colors", value === o.id ? "border-primary bg-primary-soft/50" : "hover:bg-muted/50")}>
            <input type="radio" name={label} className="sr-only" checked={value === o.id} onChange={() => onChange(o.id)} />
            <span className="flex items-center justify-between font-medium">
              {o.id} {value === o.id ? <Check className="size-4 text-primary" /> : null}
            </span>
            {o.hint ? <span className="block text-xs text-muted-foreground">{o.hint}</span> : null}
          </label>
        ))}
      </div>
      {hint ? <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p> : null}
    </fieldset>
  );
}

function ConfidenceMeter({ c }: { c: CompanyState }) {
  const { pct, unlocks } = intakeConfidence(c);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2" aria-live="polite">
      <div className="flex min-w-48 items-center gap-2.5">
        <span className="text-xs font-medium text-muted-foreground">Board confidence</span>
        <div className="h-1.5 w-28 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Board confidence">
          <div className="h-full rounded-full bg-primary transition-all duration-500" style={{ width: `${pct}%` }} />
        </div>
        <span className="num text-xs font-semibold">{pct}%</span>
      </div>
      <ul className="flex flex-wrap gap-1.5" aria-label="Decisions unlocked">
        {unlocks.map((u) => (
          <li key={u.label} title={u.on ? "Unlocked" : `Needs ${u.need}`} className={cn("flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]", u.on ? "border-success/40 bg-success-soft text-success" : "text-muted-foreground")}>
            {u.on ? <Check className="size-3" aria-label="unlocked" /> : null} {u.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function StepProfile({ c, set }: StepProps) {
  const p = c.profile;
  const up = (k: keyof CompanyState["profile"]) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set((x) => ({ ...x, profile: { ...x.profile, [k]: e.target.value } }));
  const pick = (k: keyof CompanyState["profile"]) => (v: string) => set((x) => ({ ...x, profile: { ...x.profile, [k]: v } }));
  return (
    <div className="space-y-6">
      <Field label="Company name" htmlFor="name">
        <Input id="name" value={p.name} onChange={up("name")} autoComplete="organization" />
      </Field>
      <Chips label="Industry" value={p.industry} options={INDUSTRIES.map((id) => ({ id, hint: INDUSTRY_INFO[id].hint }))} onChange={pick("industry")} hint="Sets your starting answers and the questions we ask. Pick the closest." cols="grid-cols-2 sm:grid-cols-3" />
      {p.industry && INDUSTRY_TEMPLATES[p.industry] && !c.business?.pricing_model ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary-soft/40 p-4">
          <p className="max-w-lg text-[13px]">
            <span className="font-medium">Start from the typical answers for {p.industry.toLowerCase()}?</span> We fill in how businesses like yours usually charge and collect. They stay marked as typical until you confirm or change them.
          </p>
          <Button size="sm" onClick={() => set((x) => ({ ...x, business: { ...INDUSTRY_TEMPLATES[x.profile.industry], prefilled: ["pricing_model", "collection_days", "growth_stage", "seasonality"] } }))}>
            <Sparkles /> Use typical answers
          </Button>
        </div>
      ) : null}
      <Chips label="Employees" value={p.size_band} options={SIZE_BANDS.map((id) => ({ id }))} onChange={pick("size_band")} cols="grid-cols-3 sm:grid-cols-6" />
      <Chips label={`Yearly revenue (${p.currency})`} value={p.revenue_band} options={REVENUE_BANDS.map((id) => ({ id }))} onChange={pick("revenue_band")} cols="grid-cols-3 sm:grid-cols-6" />
      <div className="grid gap-5 sm:grid-cols-3">
        <Field label="Country" htmlFor="country">
          <select id="country" className={selectCls} value={p.country} onChange={up("country")}>
            {["Egypt", "Saudi Arabia", "United Arab Emirates", "Jordan", "Other"].map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </Field>
        <Field label="Currency" htmlFor="currency">
          <select id="currency" className={selectCls} value={p.currency} onChange={up("currency")}>
            {["EGP", "SAR", "AED", "USD"].map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </Field>
        <Field label="Fiscal year starts" htmlFor="fy">
          <select id="fy" className={selectCls} value={p.fiscal_start} onChange={up("fiscal_start")}>
            {["January", "April", "July", "October"].map((i) => (
              <option key={i}>{i}</option>
            ))}
          </select>
        </Field>
      </div>
    </div>
  );
}

function StepBusiness({ c, set }: StepProps) {
  const b = c.business ?? {};
  const up = (patch: Partial<NonNullable<CompanyState["business"]>>) =>
    set((x) => ({ ...x, business: { ...x.business, ...patch, prefilled: (x.business?.prefilled ?? []).filter((k) => !(k in patch)) } }));
  const typ = (k: string) => !!b.prefilled?.includes(k);
  const cons = b.constraints ?? [];
  return (
    <div className="space-y-7">
      <Chips label="How do you charge?" value={b.pricing_model} options={PRICING_MODELS} onChange={(v) => up({ pricing_model: v })} cols="sm:grid-cols-3" typical={typ("pricing_model")} />
      <Chips label="How long do customers take to pay?" value={b.collection_days} options={COLLECTION_CYCLES.map((id) => ({ id, hint: id === "Paid on the spot" ? "Cash, card or wallet at purchase" : undefined }))} onChange={(v) => up({ collection_days: v })} cols="grid-cols-2 sm:grid-cols-5" typical={typ("collection_days")} />
      <Chips label="Where is the business right now?" value={b.growth_stage} options={GROWTH_STAGES} onChange={(v) => up({ growth_stage: v })} cols="sm:grid-cols-4" typical={typ("growth_stage")} />
      <Chips label="Does your year have a rhythm?" value={b.seasonality} options={SEASONALITY.map((id) => ({ id }))} onChange={(v) => up({ seasonality: v })} cols="grid-cols-2 sm:grid-cols-4" typical={typ("seasonality")} />
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">What is making this hard right now? <span className="font-normal text-muted-foreground">Pick any</span></legend>
        <div className="flex flex-wrap gap-2">
          {CONSTRAINT_CHOICES.map((k) => {
            const on = cons.includes(k);
            return (
              <button key={k} type="button" aria-pressed={on} onClick={() => up({ constraints: on ? cons.filter((x) => x !== k) : [...cons, k] })} className={cn("rounded-full border px-3 py-1.5 text-[13px] transition-colors", on ? "border-primary bg-primary-soft/60 font-medium" : "hover:bg-muted/50")}>
                {on ? <Check className="me-1 inline size-3.5 text-primary" /> : null}
                {k}
              </button>
            );
          })}
        </div>
      </fieldset>
      <Field label="Anything you've already decided or ruled out? (optional)" htmlFor="ruled" hint="So the board doesn't propose what you have already rejected.">
        <Input id="ruled" value={b.ruled_out ?? ""} onChange={(e) => up({ ruled_out: e.target.value })} placeholder="e.g. No layoffs, no new office this year" maxLength={300} />
      </Field>
    </div>
  );
}

function StepObjective({ c, set }: StepProps) {
  const o = c.objective;
  const up = <K extends keyof CompanyState["objective"]>(k: K, v: CompanyState["objective"][K]) => set((x) => ({ ...x, objective: { ...x.objective, [k]: v } }));
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="mb-2 text-[13px] font-medium">Objective</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {(
            [
              ["gross_profit_12m", "Operating profit", "Profit after the cost of the plan. Recommended"],
              ["revenue_growth", "Revenue growth", "Within your cash floor"],
              ["cash_preservation", "Cash preservation", "When survival comes first"],
            ] as const
          ).map(([id, label, hint]) => (
            <label key={id} className={cn("cursor-pointer rounded-md border p-4 transition-colors", o.objective === id ? "border-primary bg-primary-soft/50" : "hover:bg-muted/50")}>
              <input type="radio" name="obj" className="sr-only" checked={o.objective === id} onChange={() => up("objective", id)} />
              <span className="flex items-center justify-between text-sm font-medium">
                {label} {o.objective === id ? <Check className="size-4 text-primary" /> : null}
              </span>
              <span className="block text-xs text-muted-foreground">{hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={`Cash floor (${c.profile.currency})`} htmlFor="floor" hint="The lowest cash balance you'd accept in any month. Not sure? Many small businesses keep two to three months of costs.">
          <NumInput id="floor" value={o.cash_floor} onChange={(v) => up("cash_floor", v)} placeholder="e.g. 2,500,000" />
        </Field>
        <Field label={`Monthly revenue plan (${c.profile.currency}, optional)`} htmlFor="plan" hint="Used to compare actuals against plan. Leave empty to compare against trend.">
          <NumInput id="plan" value={o.revenue_plan_monthly} onChange={(v) => up("revenue_plan_monthly", v)} />
        </Field>
        <Field label="Maximum headcount (optional)" htmlFor="maxhc">
          <NumInput id="maxhc" value={o.max_headcount} onChange={(v) => up("max_headcount", v)} placeholder="No limit" />
        </Field>
        <div className="flex items-start justify-between gap-4 rounded-md border p-4">
          <div>
            <p className="text-[13px] font-medium">No borrowing</p>
            <p className="text-xs text-muted-foreground">Plans will never draw on credit facilities.</p>
          </div>
          <Switch checked={o.no_borrowing} onCheckedChange={(v) => up("no_borrowing", v)} aria-label="No borrowing" />
        </div>
      </div>
    </div>
  );
}

const COLS: { key: keyof Omit<MonthRow, "period">; label: string }[] = [
  { key: "revenue", label: "Revenue" },
  { key: "direct_cost", label: "Direct cost" },
  { key: "opex", label: "Operating expense" },
  { key: "cash", label: "Cash at month end" },
];

function StepFinancials({ c, set }: StepProps) {
  const update = (i: number, k: keyof Omit<MonthRow, "period">, v: number | null) => set((x) => ({ ...x, months: x.months.map((m, j) => (j === i ? { ...m, [k]: v } : m)) }));
  const paste = (rowStart: number, colStart: number) => (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData("text");
    if (!/[\t\n]/.test(text)) return;
    e.preventDefault();
    const rows = text.trim().split(/\r?\n/).map((r) => r.split("\t"));
    set((x) => ({
      ...x,
      months: x.months.map((m, i) => {
        const r = rows[i - rowStart];
        if (!r) return m;
        const next = { ...m };
        r.forEach((cell, j) => {
          const col = COLS[colStart + j];
          if (col) next[col.key] = parseNum(cell);
        });
        return next;
      }),
    }));
  };
  const filled = c.months.filter((m) => COLS.every((col) => m[col.key] != null)).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-2 text-muted-foreground">
          <ClipboardPaste className="size-4" /> Tip: paste a block of cells from Excel into any cell.
        </span>
        <span className="flex items-center gap-3">
          <CsvImport onLoad={(months) => set((x) => ({ ...x, months }))} />
          <span className={cn("num font-medium", filled >= 12 ? "text-success" : filled >= 6 ? "text-warning" : "text-muted-foreground")}>{filled} of 12 months complete</span>
        </span>
      </div>
      <Card>
        <CardContent className="overflow-x-auto px-0 pb-0">
          <table className="w-full min-w-[680px] text-start text-[13px]">
            <thead>
              <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">
                  Month
                </th>
                {COLS.map((col) => (
                  <th key={col.key} scope="col" className="px-2 py-2 text-end font-medium">
                    {col.label} <span className="font-normal">({c.profile.currency})</span>
                  </th>
                ))}
                <th scope="col" className="px-4 py-2 text-end font-medium">
                  Gross margin
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {c.months.map((m, i) => {
                const margin = m.revenue && m.direct_cost != null ? ((m.revenue - m.direct_cost) / m.revenue) * 100 : null;
                return (
                  <tr key={m.period}>
                    <th scope="row" className="whitespace-nowrap px-4 py-1.5 font-medium">
                      {periodLabel(m.period)}
                    </th>
                    {COLS.map((col, j) => (
                      <td key={col.key} className="px-2 py-1.5">
                        <NumInput value={m[col.key]} onChange={(v) => update(i, col.key, v)} onPaste={paste(i, j)} className="h-8" />
                      </td>
                    ))}
                    <td className={cn("num px-4 py-1.5 text-end", margin != null && margin < 0 ? "text-danger" : "text-muted-foreground")}>{margin != null ? `${margin.toFixed(1)}%` : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}

function StepCommercial({ c, set }: StepProps) {
  const com = c.commercial;
  const up = (k: keyof CompanyState["commercial"]) => (v: number | null) => set((x) => ({ ...x, commercial: { ...x.commercial, [k]: v } }));
  const patch = (p: Partial<CompanyState["commercial"]>) => set((x) => ({ ...x, commercial: { ...x.commercial, ...p } }));
  const cur = c.profile.currency;
  const kind = industryKind(c.profile.industry);
  // Many small businesses run no paid ads or have no sales staff: one switch answers the whole section with zeros.
  const noAds = com.spend_meta === 0 && com.spend_google === 0;
  const noSales = com.sales_reps === 0 && com.spend_outbound === 0;
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">Online ads per month</h2>
          <label className="flex items-center gap-2 text-[13px]">
            <Switch checked={noAds} onCheckedChange={(v) => patch(v ? { spend_meta: 0, spend_google: 0 } : { spend_meta: null, spend_google: null })} aria-label="We don't run paid ads" />
            We don&apos;t run paid ads
          </label>
        </div>
        {noAds ? (
          <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">No problem. The board will still weigh starting small with ads against your other options.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Meta (Facebook, Instagram)" htmlFor="meta">
              <NumInput id="meta" value={com.spend_meta} onChange={up("spend_meta")} suffix={cur} />
            </Field>
            <Field label="Google Ads" htmlFor="google">
              <NumInput id="google" value={com.spend_google} onChange={up("spend_google")} suffix={cur} />
            </Field>
          </div>
        )}
      </section>
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{kind === "consumer" ? "Sales staff and direct selling" : "Sales team"}</h2>
          <label className="flex items-center gap-2 text-[13px]">
            <Switch checked={noSales} onCheckedChange={(v) => patch(v ? { sales_reps: 0, spend_outbound: 0 } : { sales_reps: null, spend_outbound: null })} aria-label="No dedicated sales staff" />
            No dedicated sales staff
          </label>
        </div>
        {noSales ? (
          <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">Fine. Hiring a first salesperson stays on the table as an option the board can test.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Sales staff" htmlFor="reps" hint={kind === "consumer" ? "People whose job is selling (e.g. corporate orders)" : undefined}>
              <NumInput id="reps" value={com.sales_reps} onChange={up("sales_reps")} />
            </Field>
            <Field label="Cost per salesperson / month" htmlFor="repcost" hint="Salary, commission and other costs">
              <NumInput id="repcost" value={com.rep_cost} onChange={up("rep_cost")} suffix={cur} />
            </Field>
            <Field label={kind === "consumer" ? "Direct selling spend / month" : "Outbound spend / month"} htmlFor="outbound" hint={kind === "consumer" ? "Promoters, flyers, partnerships, B2B outreach" : "Tools, lists, events, SDRs"}>
              <NumInput id="outbound" value={com.spend_outbound} onChange={up("spend_outbound")} suffix={cur} />
            </Field>
          </div>
        )}
      </section>
      {/* Asked of every business, with or without sales staff: the board relates spend to these. */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">{kind === "consumer" ? "Enquiries and buyers" : "Leads and deals"}</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={kind === "consumer" ? "Enquiries / month" : "Qualified leads / month"} htmlFor="leads" hint="Optional">
            <NumInput id="leads" value={com.leads_per_month} onChange={up("leads_per_month")} />
          </Field>
          <Field label={kind === "consumer" ? "Share of enquiries that buy" : "Win rate"} htmlFor="win" hint="Optional">
            <NumInput id="win" value={com.win_rate_pct} onChange={up("win_rate_pct")} suffix="%" />
          </Field>
          {noAds ? null : (
            <Field label="Share of sales that come from ads" htmlFor="adshare" hint="Optional, a rough guess is fine">
              <NumInput id="adshare" value={com.ad_sales_share_pct ?? null} onChange={up("ad_sales_share_pct")} suffix="%" />
            </Field>
          )}
        </div>
      </section>
      <section className="space-y-3">
        <h2 className="text-sm font-semibold">
          Optional <span className="font-normal text-muted-foreground">· each one firms up a class of decisions</span>
        </h2>
        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="Total employees" htmlFor="hc">
            <NumInput id="hc" value={com.headcount} onChange={up("headcount")} />
          </Field>
          {kind !== "consumer" ? (
            <Field label="Pipeline coverage" htmlFor="cov" hint="Open deals ÷ monthly target">
              <NumInput id="cov" value={com.pipeline_coverage} onChange={up("pipeline_coverage")} suffix="×" />
            </Field>
          ) : null}
          {kind === "services" ? (
            <Field label="Billable utilization" htmlFor="util" hint="Share of paid hours billed">
              <NumInput id="util" value={com.utilization_pct} onChange={up("utilization_pct")} suffix="%" />
            </Field>
          ) : null}
          {kind !== "consumer" ? (
            <Field label="Largest client share" htmlFor="top" hint="Of yearly revenue">
              <NumInput id="top" value={com.top_client_share_pct} onChange={up("top_client_share_pct")} suffix="%" />
            </Field>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function StepReview({ c }: { c: CompanyState }) {
  const months = c.months.filter((m) => COLS.every((col) => m[col.key] != null));
  const missing = missingRequired(c);
  if (!months.length) return <p className="text-sm text-muted-foreground">Add your financials first.</p>;
  const cur = c.profile.currency;
  const last = months.at(-1)!;
  const last3 = months.slice(-3);
  const costs = last3.reduce((s, m) => s + m.direct_cost! + m.opex!, 0) / last3.length;
  const op = last3.reduce((s, m) => s + m.revenue! - m.direct_cost! - m.opex!, 0) / last3.length;
  const rev12 = months.reduce((s, m) => s + m.revenue!, 0);
  const gp12 = months.reduce((s, m) => s + m.revenue! - m.direct_cost!, 0);
  const data = months.map((m) => ({ period: periodLabel(m.period), revenue: m.revenue!, gp: m.revenue! - m.direct_cost!, cash: m.cash! }));
  const tiles: [string, string, string?][] = [
    [`Revenue, last ${months.length} months`, fmtMoney(rev12, { currency: cur })],
    ["Gross margin", `${((gp12 / Math.max(1, rev12)) * 100).toFixed(1)}%`, `${months.length}-month average`],
    ["Cash at last month end", fmtMoney(last.cash!, { currency: cur })],
    ["Cash covers", `${(last.cash! / Math.max(1, costs)).toFixed(1)} months`, "of direct cost + opex"],
    ["Operating profit / month", fmtMoney(op, { currency: cur, sign: true }), "average of last 3 months"],
    ["Marketing spend / month", fmtMoney((c.commercial.spend_meta ?? 0) + (c.commercial.spend_google ?? 0) + (c.commercial.spend_outbound ?? 0), { currency: cur })],
  ];
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-md border bg-border sm:grid-cols-3">
        {tiles.map(([k, v, s]) => (
          <div key={k} className="bg-card p-4">
            <div className="text-xs text-muted-foreground">{k}</div>
            <div className="num mt-0.5 font-display text-2xl">{v}</div>
            {s ? <div className="text-[11px] text-muted-foreground">{s}</div> : null}
          </div>
        ))}
      </div>
      <Card>
        <CardContent className="pt-5">
          <p className="mb-2 text-sm font-medium">Revenue, gross profit and cash</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--border)" vertical={false} />
                <XAxis dataKey="period" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} />
                <YAxis tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={80} tickFormatter={(v) => fmtMoney(v, { currency: cur })} />
                <Tooltip formatter={(v) => fmtMoney(Number(v), { currency: cur })} contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12 }} />
                <Area dataKey="cash" name="Cash" stroke="var(--brass)" fill="var(--brass)" fillOpacity={0.08} isAnimationActive={false} />
                <Line dataKey="revenue" name="Revenue" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
                <Line dataKey="gp" name="Gross profit" stroke="var(--chart-2)" strokeWidth={2} dot={false} strokeDasharray="4 3" isAnimationActive={false} />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>
      {missing.length ? (
        <div role="alert" className="rounded-md border border-warning/40 bg-warning-soft/50 p-4 text-sm">
          <p className="font-medium">Still needed before the board can run:</p>
          <ul className="mt-1 list-disc ps-5">
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-md bg-success-soft/60 p-4 text-sm">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
          <p>Everything the board needs is here. Confirm to open your board; you can update these numbers any time.</p>
        </div>
      )}
    </div>
  );
}
