"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleCheck,
  CloudUpload,
  FileSpreadsheet,
  Flag,
  Keyboard,
  LoaderCircle,
  Plug,
  ShieldCheck,
  Sparkles,
  TriangleExclamationPoint,
} from "lucide-react";
import { saveOnboarding, uploadFile } from "@/lib/api";
import { CASH, DIRECT_COST, MONTHS, REVENUE } from "@/lib/mock/data";
import { cn, fmtMoney, fmtPct } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";

const STEPS = ["Company profile", "Objective & constraints", "Your data", "Confirm mapping", "Baseline review"];

type MappingRow = { source: string; sample: string; target: string; confidence: number; confirmed?: boolean };

type State = {
  step: number;
  profile: { name: string; industry: string; size: string; revenue: string; country: string; currency: string; fiscal: string };
  objective: { objective: string; cashFloor: string; maxHeadcount: string; noBorrowing: boolean };
  intake: { files: string[]; manual: boolean };
  mapping: MappingRow[];
  saveTemplate: boolean;
  flagged: string[];
};

const EMPTY: State = {
  step: 0,
  profile: { name: "", industry: "", size: "", revenue: "", country: "Egypt", currency: "EGP", fiscal: "January" },
  objective: { objective: "gross_profit_12m", cashFloor: "", maxHeadcount: "", noBorrowing: false },
  intake: { files: [], manual: false },
  mapping: [],
  saveTemplate: true,
  flagged: [],
};

const TARGETS = [
  "gl_entry.date",
  "gl_entry.account_code",
  "gl_entry.account_name",
  "gl_entry.debit",
  "gl_entry.credit",
  "department.cost_centre",
  "project.name",
  "customer_segment.name",
  "ignore",
];

const KEY = "vcxo-onboarding";

export default function OnboardingPage() {
  const router = useRouter();
  const [s, setS] = React.useState<State>(EMPTY);
  const [hydrated, setHydrated] = React.useState(false);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const headingRef = React.useRef<HTMLHeadingElement>(null);

  // Resumable: progress is saved on every change (§12.1).
  React.useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from browser storage
      if (raw) setS({ ...EMPTY, ...JSON.parse(raw) });
    } catch {}
    setHydrated(true);
  }, []);
  React.useEffect(() => {
    if (!hydrated) return;
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
    } catch {}
  }, [s, hydrated]);
  React.useEffect(() => {
    headingRef.current?.focus();
  }, [s.step]);

  const patch = <K extends keyof State>(k: K, v: Partial<State[K]> | State[K]) =>
    setS((x) => ({ ...x, [k]: Array.isArray(v) || typeof v !== "object" ? v : { ...(x[k] as object), ...v } }));

  const validate = (): boolean => {
    const e: Record<string, string> = {};
    if (s.step === 0) {
      if (!s.profile.name.trim()) e.name = "Enter your company's name";
      if (!s.profile.industry) e.industry = "Choose the closest industry";
      if (!s.profile.size) e.size = "Choose a size band";
    }
    if (s.step === 1) {
      if (!s.objective.cashFloor) e.cashFloor = "Set a cash floor. Enter 0 if you have none";
    }
    if (s.step === 2 && !s.intake.files.length && !s.intake.manual) e.intake = "Upload at least one file, or choose manual entry";
    if (s.step === 3 && s.mapping.some((m) => m.confidence < 0.8 && !m.confirmed)) e.mapping = "Confirm the highlighted columns before continuing";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const next = () => {
    if (!validate()) return;
    saveOnboarding(s).catch(() => {});
    setS((x) => ({ ...x, step: Math.min(STEPS.length - 1, x.step + 1) }));
  };
  const back = () => setS((x) => ({ ...x, step: Math.max(0, x.step - 1) }));

  const finish = () => {
    try {
      localStorage.removeItem(KEY);
    } catch {}
    router.push("/app");
  };

  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
              <Sparkles className="size-4" />
            </span>
            <span className="text-sm font-semibold">Set up your board</span>
          </div>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Check className="size-3.5 text-success" /> Progress saved. Resume anytime.
          </span>
        </div>
        <div className="mx-auto max-w-4xl px-4 pb-4 sm:px-6">
          <ol className="grid grid-cols-5 gap-2" aria-label="Onboarding steps">
            {STEPS.map((label, i) => (
              <li key={label} aria-current={i === s.step ? "step" : undefined}>
                <div className={cn("h-1 rounded-full", i < s.step ? "bg-primary" : i === s.step ? "bg-primary/60" : "bg-muted")} />
                <span className={cn("mt-1.5 hidden text-[11px] font-medium sm:block", i <= s.step ? "text-foreground" : "text-muted-foreground")}>
                  {i + 1}. {label}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-2 text-xs text-muted-foreground sm:hidden">
            Step {s.step + 1} of {STEPS.length}: {STEPS[s.step]}
          </p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6">
        <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">
          {["Tell us about your company", "What should the board optimize?", "Bring in what you have", "Check how we read your file", "Does this match your books?"][s.step]}
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          {
            [
              "About 15 minutes in total. You can skip anything you don't know, and the board will ask when it matters.",
              "These become hard constraints that every recommendation inherits. You can change them later in Settings.",
              "Excel or CSV exports from your accounting system are enough. If you have nothing, the interview alone gives you a working baseline with wider ranges.",
              "We proposed a mapping from your columns to our standard fields. Anything we're less than 80% sure about needs your confirmation.",
              "Nothing else unlocks until you confirm this. If the numbers don't match your own records, the board shouldn't advise you yet.",
            ][s.step]
          }
        </p>

        <div className="mt-8">
          {s.step === 0 && <StepProfile s={s} patch={patch} errors={errors} />}
          {s.step === 1 && <StepObjective s={s} patch={patch} errors={errors} />}
          {s.step === 2 && <StepIntake s={s} setS={setS} errors={errors} />}
          {s.step === 3 && <StepMapping s={s} setS={setS} errors={errors} />}
          {s.step === 4 && <StepBaseline s={s} setS={setS} />}
        </div>
      </main>

      <footer className="sticky bottom-0 border-t bg-card/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Button variant="ghost" onClick={back} disabled={s.step === 0}>
            <ArrowLeft /> Back
          </Button>
          {s.step < STEPS.length - 1 ? (
            <Button onClick={next}>
              Continue <ArrowRight />
            </Button>
          ) : (
            <Button onClick={finish} disabled={s.flagged.length > 0}>
              <CircleCheck /> Yes, this matches my books
            </Button>
          )}
        </div>
      </footer>
    </div>
  );
}

type StepProps = { s: State; errors: Record<string, string>; patch: <K extends keyof State>(k: K, v: Partial<State[K]>) => void };

function Select({ id, value, onChange, options, placeholder, invalid }: { id: string; value: string; onChange: (v: string) => void; options: string[]; placeholder?: string; invalid?: boolean }) {
  return (
    <select
      id={id}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-invalid={invalid || undefined}
      className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm aria-invalid:border-danger"
    >
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  );
}

function StepProfile({ s, patch, errors }: StepProps) {
  const p = s.profile;
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <Field label="Company name" htmlFor="name" error={errors.name}>
          <Input id="name" value={p.name} onChange={(e) => patch("profile", { name: e.target.value })} aria-invalid={!!errors.name || undefined} autoComplete="organization" placeholder="e.g. Nile Digital Studio" />
        </Field>
      </div>
      <Field label="Industry" htmlFor="industry" error={errors.industry} hint="Sets your starting driver tree and benchmarks.">
        <Select id="industry" value={p.industry} onChange={(v) => patch("profile", { industry: v })} invalid={!!errors.industry} placeholder="Choose…" options={["Professional services / agency", "Software", "Light manufacturing", "Retail", "Distribution"]} />
      </Field>
      <Field label="Employees" htmlFor="size" error={errors.size}>
        <Select id="size" value={p.size} onChange={(v) => patch("profile", { size: v })} invalid={!!errors.size} placeholder="Choose…" options={["20–49", "50–99", "100–200"]} />
      </Field>
      <Field label="Annual revenue (optional)" htmlFor="rev" hint="A band is fine.">
        <Select id="rev" value={p.revenue} onChange={(v) => patch("profile", { revenue: v })} placeholder="Prefer not to say" options={["EGP 10M–50M", "EGP 50M–150M", "EGP 150M–500M"]} />
      </Field>
      <div className="grid grid-cols-3 gap-3">
        <Field label="Country" htmlFor="country">
          <Select id="country" value={p.country} onChange={(v) => patch("profile", { country: v })} options={["Egypt", "Saudi Arabia", "UAE"]} />
        </Field>
        <Field label="Currency" htmlFor="currency">
          <Select id="currency" value={p.currency} onChange={(v) => patch("profile", { currency: v })} options={["EGP", "SAR", "AED", "USD"]} />
        </Field>
        <Field label="FY starts" htmlFor="fiscal">
          <Select id="fiscal" value={p.fiscal} onChange={(v) => patch("profile", { fiscal: v })} options={["January", "April", "July"]} />
        </Field>
      </div>
    </div>
  );
}

function StepObjective({ s, patch, errors }: StepProps) {
  const o = s.objective;
  return (
    <div className="space-y-6">
      <fieldset className="space-y-2">
        <legend className="mb-2 text-[13px] font-medium">Objective</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {[
            { id: "gross_profit_12m", label: "12-month gross profit", hint: "Recommended for most companies" },
            { id: "revenue_growth", label: "Revenue growth", hint: "Subject to your cash floor" },
            { id: "cash_preservation", label: "Cash preservation", hint: "When survival comes first" },
          ].map((x) => (
            <label key={x.id} className={cn("cursor-pointer rounded-xl border p-4 transition-colors", o.objective === x.id ? "border-primary bg-primary-soft/50" : "hover:bg-muted/50")}>
              <input type="radio" name="obj" className="sr-only" checked={o.objective === x.id} onChange={() => patch("objective", { objective: x.id })} />
              <span className="flex items-center justify-between text-sm font-medium">
                {x.label} {o.objective === x.id ? <Check className="size-4 text-primary" /> : null}
              </span>
              <span className="block text-xs text-muted-foreground">{x.hint}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={`Cash floor (${s.profile.currency})`} htmlFor="floor" error={errors.cashFloor} hint="The lowest cash balance you'd accept in any month.">
          <Input id="floor" inputMode="numeric" value={o.cashFloor} onChange={(e) => patch("objective", { cashFloor: e.target.value.replace(/[^\d]/g, "") })} placeholder="e.g. 2500000" aria-invalid={!!errors.cashFloor || undefined} />
        </Field>
        <Field label="Maximum headcount (optional)" htmlFor="hc">
          <Input id="hc" inputMode="numeric" value={o.maxHeadcount} onChange={(e) => patch("objective", { maxHeadcount: e.target.value.replace(/[^\d]/g, "") })} placeholder="No limit" />
        </Field>
        <div className="flex items-start justify-between gap-4 rounded-xl border p-4 sm:col-span-2">
          <div>
            <p className="text-[13px] font-medium">No borrowing</p>
            <p className="text-xs text-muted-foreground">An owner rule. Plans will never draw on credit facilities.</p>
          </div>
          <Switch checked={o.noBorrowing} onCheckedChange={(v) => patch("objective", { noBorrowing: v })} aria-label="No borrowing" />
        </div>
      </div>
    </div>
  );
}

function StepIntake({ s, setS, errors }: { s: State; setS: React.Dispatch<React.SetStateAction<State>>; errors: Record<string, string> }) {
  const [busy, setBusy] = React.useState(false);
  const [drag, setDrag] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  const handle = async (names: string[]) => {
    if (!names.length) return;
    setBusy(true);
    const job = await uploadFile(names[0]);
    setS((x) => ({ ...x, intake: { ...x.intake, files: [...new Set([...x.intake.files, ...names])] }, mapping: x.mapping.length ? x.mapping : job.mapping }));
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          handle([...e.dataTransfer.files].map((f) => f.name));
        }}
        className={cn("flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors", drag ? "border-primary bg-primary-soft/40" : "border-input")}
      >
        <span className="flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary">
          {busy ? <LoaderCircle className="size-6 animate-spin" /> : <CloudUpload className="size-6" />}
        </span>
        <div>
          <p className="text-sm font-medium">{busy ? "Reading your file…" : "Drop Excel, CSV or PDF files here"}</p>
          <p className="text-xs text-muted-foreground">General ledger, sales, marketing spend, payroll summary. Anything you have.</p>
        </div>
        <input ref={inputRef} type="file" multiple accept=".xlsx,.xls,.csv,.pdf" className="sr-only" onChange={(e) => handle([...(e.target.files ?? [])].map((f) => f.name))} />
        <div className="flex flex-wrap justify-center gap-2">
          <Button variant="secondary" onClick={() => inputRef.current?.click()} disabled={busy}>
            Choose files
          </Button>
          <Button variant="ghost" onClick={() => handle(["GL_export_2026.xlsx"])} disabled={busy}>
            Use a sample file
          </Button>
        </div>
      </div>

      {s.intake.files.length ? (
        <ul className="divide-y rounded-xl border">
          {s.intake.files.map((f) => (
            <li key={f} className="flex items-center gap-3 px-4 py-3 text-sm">
              <FileSpreadsheet className="size-4 text-success" />
              <span className="flex-1 truncate">{f}</span>
              <Badge tone="success">Parsed</Badge>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          aria-pressed={s.intake.manual}
          onClick={() => setS((x) => ({ ...x, intake: { ...x.intake, manual: !x.intake.manual } }))}
          className={cn("flex items-start gap-3 rounded-xl border p-4 text-left transition-colors", s.intake.manual ? "border-primary bg-primary-soft/50" : "hover:bg-muted/50")}
        >
          <Keyboard className="mt-0.5 size-5 text-muted-foreground" />
          <span>
            <span className="block text-sm font-medium">Type the key numbers instead</span>
            <span className="block text-xs text-muted-foreground">A monthly close screen with the 15 numbers that matter.</span>
          </span>
        </button>
        <div className="flex items-start gap-3 rounded-xl border border-dashed p-4 opacity-70">
          <Plug className="mt-0.5 size-5 text-muted-foreground" />
          <span>
            <span className="flex items-center gap-2 text-sm font-medium">
              Connect your systems <Badge>Coming soon</Badge>
            </span>
            <span className="block text-xs text-muted-foreground">Zoho Books, QuickBooks, Odoo, HubSpot, Meta Ads and more.</span>
          </span>
        </div>
      </div>
      {errors.intake ? (
        <p role="alert" className="text-sm text-danger">
          {errors.intake}
        </p>
      ) : null}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck className="size-3.5 text-success" /> Files are encrypted with a key unique to your company and never used to train models.
      </p>
    </div>
  );
}

function StepMapping({ s, setS, errors }: { s: State; setS: React.Dispatch<React.SetStateAction<State>>; errors: Record<string, string> }) {
  const rows = s.mapping;
  const update = (i: number, r: Partial<MappingRow>) => setS((x) => ({ ...x, mapping: x.mapping.map((m, j) => (j === i ? { ...m, ...r } : m)) }));
  if (!rows.length)
    return <p className="text-sm text-muted-foreground">You chose manual entry, so there&apos;s nothing to map. Continue to review your baseline.</p>;
  const needs = rows.filter((r) => r.confidence < 0.8 && !r.confirmed).length;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm">
          <span className="font-medium">GL_export_2026.xlsx</span> <span className="text-muted-foreground">· sheet “Journal” · 18,420 rows</span>
        </p>
        {needs ? <Badge tone="warning">{needs} column{needs > 1 ? "s" : ""} need your confirmation</Badge> : <Badge tone="success">All columns confirmed</Badge>}
      </div>
      <Card>
        <CardContent className="overflow-x-auto px-0 pb-0">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">Your column</th>
                <th scope="col" className="px-4 py-2 font-medium">Sample</th>
                <th scope="col" className="px-4 py-2 font-medium">Maps to</th>
                <th scope="col" className="px-4 py-2 font-medium">Confidence</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r, i) => {
                const low = r.confidence < 0.8;
                return (
                  <tr key={r.source} className={cn(low && !r.confirmed && "bg-warning-soft/40")}>
                    <td className="px-4 py-2.5 font-medium">{r.source}</td>
                    <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">{r.sample}</td>
                    <td className="px-4 py-2.5">
                      <select
                        value={r.target}
                        onChange={(e) => update(i, { target: e.target.value, confirmed: true })}
                        className="h-8 w-full rounded-md border border-input bg-card px-2 font-mono text-xs"
                        aria-label={`Field for ${r.source}`}
                      >
                        {TARGETS.map((t) => (
                          <option key={t}>{t}</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <Progress value={r.confidence * 100} tone={low ? "warning" : "success"} className="w-16" label={`Confidence ${Math.round(r.confidence * 100)}%`} />
                        <span className="num w-8 text-xs">{Math.round(r.confidence * 100)}%</span>
                        {low ? (
                          r.confirmed ? (
                            <Check className="size-4 text-success" aria-label="confirmed" />
                          ) : (
                            <Button size="sm" variant="secondary" onClick={() => update(i, { confirmed: true })}>
                              Confirm
                            </Button>
                          )
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {errors.mapping ? (
        <p role="alert" className="text-sm text-danger">
          {errors.mapping}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-4 rounded-xl border p-4">
        <div>
          <p className="text-[13px] font-medium">Save as a template</p>
          <p className="text-xs text-muted-foreground">Next month&apos;s export from the same system maps in one click.</p>
        </div>
        <Switch checked={s.saveTemplate} onCheckedChange={(v) => setS((x) => ({ ...x, saveTemplate: v }))} aria-label="Save mapping as template" />
      </div>
    </div>
  );
}

function StepBaseline({ s, setS }: { s: State; setS: React.Dispatch<React.SetStateAction<State>> }) {
  const toggle = (m: string) => setS((x) => ({ ...x, flagged: x.flagged.includes(m) ? x.flagged.filter((f) => f !== m) : [...x.flagged, m] }));
  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl bg-success-soft/60 p-4 text-sm">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
        <p>
          Reconciled to your general ledger. The largest monthly gap is <span className="num font-medium">0.18%</span> (August), within the 0.5% gate.
        </p>
      </div>
      <Card>
        <CardContent className="overflow-x-auto px-0 pb-0">
          <table className="w-full min-w-[640px] text-left text-[13px]">
            <thead>
              <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
                <th scope="col" className="px-4 py-2 font-medium">Month</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Revenue</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Direct cost</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Gross margin</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">Cash</th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  <span className="sr-only">Flag</span>
                </th>
              </tr>
            </thead>
            <tbody className="num divide-y">
              {MONTHS.map((m, i) => {
                const flagged = s.flagged.includes(m);
                return (
                  <tr key={m} className={cn(flagged && "bg-danger-soft/40")}>
                    <td className="px-4 py-2 font-medium">{m}</td>
                    <td className="px-4 py-2 text-right">{fmtMoney(REVENUE[i])}</td>
                    <td className="px-4 py-2 text-right">{fmtMoney(DIRECT_COST[i])}</td>
                    <td className="px-4 py-2 text-right">{fmtPct(((REVENUE[i] - DIRECT_COST[i]) / REVENUE[i]) * 100)}</td>
                    <td className="px-4 py-2 text-right">{fmtMoney(CASH[i])}</td>
                    <td className="px-4 py-1.5 text-right">
                      <Button variant="ghost" size="sm" aria-pressed={flagged} onClick={() => toggle(m)} className={cn(flagged ? "text-danger" : "text-muted-foreground")}>
                        <Flag /> {flagged ? "Flagged" : "Flag"}
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {s.flagged.length ? (
        <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/30 bg-danger-soft/40 p-4 text-sm">
          <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-danger" />
          <p>
            You flagged {s.flagged.join(", ")}. We&apos;ll hold recommendations until these match. Upload a corrected export or unflag the month once it&apos;s resolved.
          </p>
        </div>
      ) : null}
    </div>
  );
}
