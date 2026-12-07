"use client";

/**
 * Fix missing or stale data where you are. One side panel, opened from Data Health, the Scenario Lab or
 * a board refusal, so nobody has to leave the screen, find the right onboarding step and come back.
 * Every path writes the same company record onboarding fills in (PUT /v1/company):
 *   months  the monthly figures: type them, upload a CSV, or export one from your accounting tool
 *   sales   ad spend, enquiries, buyers, team (the commercial numbers)
 *   limits  cash floor, team-size limit, revenue goal
 */
import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Download, FileUp, Keyboard, LoaderCircle, Plug, TriangleExclamationPoint } from "lucide-react";
import { errorText, saveCompany, useCompany } from "@/lib/api";
import { industryKind, type CompanyState, type MonthRow } from "@/lib/company";
import { cn, fmtMoney } from "@/lib/utils";
import { CsvImport } from "./csv-import";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogTrigger } from "./ui/dialog";
import { Field, Input } from "./ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

export type FixKind = "months" | "sales" | "limits";

/** Which panel fixes each Data Health gate and each "next best action". */
export const GATE_FIX_KIND: Record<string, FixKind> = { history: "months", freshness: "months", consistency: "months", outliers: "months", completeness: "sales" };
export const REMEDIATION_FIX_KIND: Record<string, FixKind> = { "r-history": "months", "r-fresh": "months", "r-leads": "sales", "r-win": "sales", "r-util": "sales", "r-spend": "sales" };

const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const label = (p: string) => {
  const [y, m] = p.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
};
const shift = (p: string, k: number) => {
  const [y, m] = p.split("-").map(Number);
  const i = y * 12 + (m - 1) + k;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
};
const lastEnded = () => {
  const d = new Date();
  return shift(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, -1);
};
const parse = (s: string) => (s.trim() === "" ? null : Number.isFinite(Number(s.replace(/,/g, ""))) ? Number(s.replace(/,/g, "")) : NaN);
const andList = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const show = (n: number | null | undefined) => (n == null ? "" : String(n));

const TITLES: Record<FixKind, { title: string; description: string }> = {
  months: { title: "Your monthly numbers", description: "Type them in, upload a file, or export them from your accounting tool. Saved straight to your company numbers." },
  sales: { title: "Your sales and marketing numbers", description: "Rough figures are fine. Anything you leave empty, the board fills with typical figures for your industry and says so." },
  limits: { title: "Your limits and goal", description: "The board never recommends anything that breaks these." },
};

export function DataFix({ kind, children, onSaved }: { kind: FixKind; children: React.ReactNode; onSaved?: () => void }) {
  const [open, setOpen] = React.useState(false);
  const { data: company, isLoading, error } = useCompany();
  const t = TITLES[kind];
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent side="right" title={t.title} description={t.description} className="max-w-2xl">
        {isLoading ? (
          <p className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" /> Loading your numbers…
          </p>
        ) : !company ? (
          <p role="alert" className="m-5 rounded-lg bg-danger-soft px-3 py-2 text-[13px]">
            Your company numbers couldn&apos;t be loaded, so there is nothing to edit yet. {error ? errorText(error) : "Finish onboarding first."}
          </p>
        ) : (
          <Editor
            kind={kind}
            company={company}
            onDone={() => {
              setOpen(false);
              onSaved?.();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function Editor({ kind, company, onDone }: { kind: FixKind; company: CompanyState; onDone: () => void }) {
  const qc = useQueryClient();
  const [saving, setSaving] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const save = async (next: CompanyState) => {
    setSaving(true);
    setErr(null);
    try {
      await saveCompany(next);
      await qc.invalidateQueries();
      onDone();
    } catch (e) {
      setErr(`Nothing was saved. ${errorText(e)}`);
    } finally {
      setSaving(false);
    }
  };

  if (kind === "months") return <MonthsEditor company={company} saving={saving} err={err} setErr={setErr} onSave={save} />;
  if (kind === "sales") return <FieldsEditor company={company} fields={salesFields(company)} group="commercial" saving={saving} err={err} setErr={setErr} onSave={save} />;
  return <FieldsEditor company={company} fields={LIMIT_FIELDS(company)} group="objective" saving={saving} err={err} setErr={setErr} onSave={save} />;
}

type EditorProps = { company: CompanyState; saving: boolean; err: string | null; setErr: (s: string | null) => void; onSave: (c: CompanyState) => void };

// ---- monthly figures --------------------------------------------------------------------------

type Draft = Record<string, { revenue: string; direct_cost: string; opex: string; cash: string }>;
const COLS = [
  { key: "revenue", label: "Revenue" },
  { key: "direct_cost", label: "Direct cost" },
  { key: "opex", label: "Operating costs" },
  { key: "cash", label: "Cash at month end" },
] as const;

function initialPeriods(months: MonthRow[]): string[] {
  const have = months.map((m) => m.period).sort();
  const end = lastEnded();
  const out = new Set(have);
  // Every month from the newest on file up to last month, so a stale record shows exactly what's missing.
  let p = have.length ? shift(have[have.length - 1], 1) : shift(end, -11);
  for (let i = 0; p <= end && i < 24; i++, p = shift(p, 1)) out.add(p);
  return [...out].sort().slice(-36);
}

function MonthsEditor({ company, saving, err, setErr, onSave }: EditorProps) {
  const [draft, setDraft] = React.useState<Draft>(() => {
    const byP = Object.fromEntries(company.months.map((m) => [m.period, m]));
    return Object.fromEntries(initialPeriods(company.months).map((p) => [p, { revenue: show(byP[p]?.revenue), direct_cost: show(byP[p]?.direct_cost), opex: show(byP[p]?.opex), cash: show(byP[p]?.cash) }]));
  });
  const [tab, setTab] = React.useState("type");
  const [imported, setImported] = React.useState<number | null>(null);
  const periods = Object.keys(draft).sort();
  const newest = [...periods].reverse();
  const cur = company.profile.currency || "EGP";
  const empty = (p: string) => COLS.every((c) => draft[p][c.key].trim() === "");
  const missing = periods.filter((p) => COLS.some((c) => draft[p][c.key].trim() === ""));

  const merge = (rows: MonthRow[]) => {
    setDraft((d) => {
      const next = { ...d };
      for (const r of rows) next[r.period] = { revenue: show(r.revenue), direct_cost: show(r.direct_cost), opex: show(r.opex), cash: show(r.cash) };
      return Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)).slice(-36));
    });
    setImported(rows.length);
    setTab("type");
  };

  // Cash should move by about the month's operating profit; a big gap usually means a typo.
  const gap = (p: string, i: number) => {
    if (i === 0) return null;
    const prev = periods[i - 1];
    const v = Object.fromEntries(COLS.map((c) => [c.key, parse(draft[p][c.key])])) as Record<string, number | null>;
    const pc = parse(draft[prev].cash);
    if ([v.revenue, v.direct_cost, v.opex, v.cash, pc].some((x) => x == null || Number.isNaN(x))) return null;
    const profit = v.revenue! - v.direct_cost! - v.opex!;
    const moved = v.cash! - pc!;
    return Math.abs(moved - profit) > Math.max(1, v.revenue!) * 0.005 ? { moved, profit } : null;
  };

  const submit = () => {
    const months: MonthRow[] = [];
    for (const p of periods) {
      if (empty(p) && !company.months.some((m) => m.period === p)) continue; // a new month left blank is simply not added
      const vals = Object.fromEntries(COLS.map((c) => [c.key, parse(draft[p][c.key])])) as Record<string, number | null>;
      const bad = COLS.find((c) => Number.isNaN(vals[c.key]));
      if (bad) return setErr(`${bad.label} for ${label(p)} isn't a number ("${draft[p][bad.key]}"). Use digits only, like 45000.`);
      const neg = COLS.find((c) => c.key !== "cash" && (vals[c.key] ?? 0) < 0);
      if (neg) return setErr(`${neg.label} for ${label(p)} is negative. Enter costs and revenue as positive amounts.`);
      const blank = COLS.filter((c) => vals[c.key] == null);
      if (blank.length && blank.length < COLS.length) return setErr(`${label(p)} is missing ${andList(blank.map((c) => c.label.toLowerCase()))}. Fill all four, or clear the month to leave it out.`);
      months.push({ period: p, revenue: vals.revenue, direct_cost: vals.direct_cost, opex: vals.opex, cash: vals.cash });
    }
    if (!months.length) return setErr("Enter at least one month: revenue, direct cost, operating costs and cash at month end.");
    onSave({ ...company, months });
  };

  return (
    <div className="space-y-4 p-5">
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="type">
            <Keyboard /> Type it in
          </TabsTrigger>
          <TabsTrigger value="file">
            <FileUp /> Upload a file
          </TabsTrigger>
          <TabsTrigger value="tool">
            <Plug /> From your accounting tool
          </TabsTrigger>
        </TabsList>

        <TabsContent value="type" className="space-y-3 pt-4">
          {imported != null ? (
            <p className="flex items-center gap-2 rounded-lg bg-success-soft/60 px-3 py-2 text-[13px]">
              <Check className="size-4 text-success" /> {imported} months loaded from your file. Check them below, then save.
            </p>
          ) : null}
          {missing.length ? (
            <p className="rounded-lg bg-warning-soft/60 px-3 py-2 text-[13px]">
              {missing.length === 1 ? `${label(missing[0])} is` : `${missing.length} months are`} still empty (highlighted). The board needs your newest month to be at most 2 months old.
            </p>
          ) : null}
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-[13px]">
              <thead className="bg-muted/50 text-[11px] text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2 text-start font-medium">Month</th>
                  {COLS.map((c) => (
                    <th key={c.key} scope="col" className="px-1.5 py-2 text-start font-medium">
                      {c.label} <span className="font-normal">({cur})</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {newest.map((p) => {
                  const i = periods.indexOf(p);
                  const g = gap(p, i);
                  const isMissing = missing.includes(p);
                  return (
                    <React.Fragment key={p}>
                      <tr className={cn(isMissing && "bg-warning-soft/30")}>
                        <th scope="row" className="whitespace-nowrap px-3 py-1.5 text-start font-medium">{label(p)}</th>
                        {COLS.map((c) => (
                          <td key={c.key} className="px-1.5 py-1.5">
                            <Input
                              aria-label={`${c.label}, ${label(p)}`}
                              inputMode="decimal"
                              value={draft[p][c.key]}
                              onChange={(e) => {
                                const v = e.target.value.replace(c.key === "cash" ? /[^\d.,-]/g : /[^\d.,]/g, "");
                                setDraft((d) => ({ ...d, [p]: { ...d[p], [c.key]: v } }));
                              }}
                              className="num h-8 min-w-24 px-2 text-[13px]"
                            />
                          </td>
                        ))}
                      </tr>
                      {g ? (
                        <tr>
                          <td colSpan={5} className="px-3 pb-2 text-[11px] text-warning">
                            Cash moved {fmtMoney(g.moved, { sign: true, currency: cur })} but operating profit was {fmtMoney(g.profit, { currency: cur })}. Fine if a loan, owner money or late payments explain it; otherwise check the cash figure.
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Direct cost: what each sale costs you (materials, payment fees, providers&apos; share). Operating costs: everything else (salaries, rent, ads, tools). Cash: bank plus cash in hand on the last day.</p>
        </TabsContent>

        <TabsContent value="file" className="space-y-3 pt-4">
          <p className="text-[13px] leading-relaxed">Upload a CSV with one row per month. We match the columns for you and you confirm before anything changes. Excel or Google Sheets: File → Save as / Download → CSV.</p>
          <div className="flex flex-wrap gap-2">
            <CsvImport onLoad={merge} />
            <Button variant="secondary" size="sm" onClick={() => downloadTemplate(periods)}>
              <Download /> Download a template
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">The template already lists your months; fill it in Excel and upload it back.</p>
        </TabsContent>

        <TabsContent value="tool" className="space-y-3 pt-4">
          <p className="text-[13px] leading-relaxed">Live connections are coming. Until then, export a monthly report from your tool and upload it here; it takes about two minutes and we remember the layout for next month.</p>
          <ul className="divide-y rounded-xl border text-[13px]">
            {TOOLS.map((t) => (
              <li key={t.name} className="space-y-0.5 px-3 py-2.5">
                <p className="font-medium">{t.name}</p>
                <p className="text-xs text-muted-foreground">{t.how}</p>
              </li>
            ))}
          </ul>
          <CsvImport onLoad={merge} />
        </TabsContent>
      </Tabs>

      <Footer saving={saving} err={err} onSave={submit} />
    </div>
  );
}

const TOOLS = [
  { name: "Daftra, Qoyod or Wafeq", how: "Reports → Profit and loss, by month, for the last 12 months → export to Excel/CSV. Add a column with each month's closing bank and cash balance." },
  { name: "Odoo", how: "Accounting → Reporting → Profit and Loss, compare by month → export. Add the month-end cash balance from the Balance Sheet." },
  { name: "QuickBooks or Xero", how: "Profit and Loss by month → Export to Excel. Add the month-end bank balance column." },
  { name: "Your own Excel sheet", how: "Any sheet with a row per month works: month, revenue, direct cost, operating costs, cash at month end. Column names in English or Arabic." },
];

function downloadTemplate(periods: string[]) {
  const rows = ["Month,Revenue,Direct cost,Operating expense,Cash", ...periods.map((p) => `${p},,,,`)];
  const url = URL.createObjectURL(new Blob(["﻿" + rows.join("\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "monthly-numbers.csv";
  a.click();
  URL.revokeObjectURL(url);
}

// ---- commercial numbers and limits ----------------------------------------------------------------

type F = { key: string; label: string; hint: string; suffix: string; pct?: boolean };

function salesFields(c: CompanyState): F[] {
  const cur = c.profile.currency || "EGP";
  const kind = industryKind(c.profile.industry);
  const consumer = kind === "consumer";
  const out: F[] = [
    { key: "spend_meta", label: "Meta ads (Facebook, Instagram) per month", hint: "0 if you don't run them", suffix: cur },
    { key: "spend_google", label: "Google ads per month", hint: "0 if you don't run them", suffix: cur },
    { key: "ad_sales_share_pct", label: "Share of sales that come from ads", hint: "A rough guess is fine", suffix: "%", pct: true },
    { key: "leads_per_month", label: consumer ? "Enquiries per month" : "Qualified leads per month", hint: "People who asked or showed interest, not only buyers", suffix: "" },
    { key: "win_rate_pct", label: consumer ? "Share of enquiries that buy" : "Win rate on new deals", hint: consumer ? "Buyers ÷ enquiries × 100" : "Deals won ÷ deals decided × 100", suffix: "%", pct: true },
    { key: "headcount", label: "People on the team", hint: "Everyone you pay monthly, founders included", suffix: "" },
    { key: "sales_reps", label: "Sales staff", hint: "0 if none", suffix: "" },
    { key: "rep_cost", label: "Monthly cost of one salesperson", hint: "Salary, commission and insurance", suffix: cur },
    { key: "utilization_pct", label: consumer ? "Capacity in use" : "Billable utilization", hint: consumer ? "Share of your slots, seats or providers' time that gets booked" : "Billable hours ÷ available hours × 100", suffix: "%", pct: true },
    { key: "top_client_share_pct", label: "Largest client's share of revenue", hint: "0 if no single client matters", suffix: "%", pct: true },
  ];
  if (!consumer) {
    out.splice(2, 0, { key: "spend_outbound", label: "Outbound (calls, events, agencies) per month", hint: "0 if none", suffix: cur });
    out.push({ key: "pipeline_coverage", label: "Pipeline coverage", hint: "Open pipeline ÷ next quarter's target, e.g. 2.5", suffix: "×" });
  }
  return out;
}

const LIMIT_FIELDS = (c: CompanyState): F[] => [
  { key: "cash_floor", label: "Cash floor", hint: "The least cash you're willing to hold. No recommendation may take you below it.", suffix: c.profile.currency || "EGP" },
  { key: "max_headcount", label: "Largest team size", hint: "Leave empty for no limit", suffix: "" },
  { key: "revenue_plan_monthly", label: "Monthly revenue goal", hint: "What you're aiming for; used for alerts and the plan", suffix: c.profile.currency || "EGP" },
];

function FieldsEditor({ company, fields, group, saving, err, setErr, onSave }: EditorProps & { fields: F[]; group: "commercial" | "objective" }) {
  const src = company[group] as Record<string, unknown>;
  const [vals, setVals] = React.useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.key, show(src[f.key] as number | null)])));
  const submit = () => {
    const next: Record<string, unknown> = { ...src };
    for (const f of fields) {
      const v = parse(vals[f.key] ?? "");
      if (Number.isNaN(v)) return setErr(`"${vals[f.key]}" for ${f.label.toLowerCase()} isn't a number. Use digits only.`);
      if (v != null && v < 0) return setErr(`${f.label} can't be negative.`);
      if (f.pct && v != null && v > 100) return setErr(`${f.label} is a percentage, so it must be between 0 and 100 (you entered ${v}).`);
      next[f.key] = v;
    }
    if (group === "objective" && next.cash_floor == null) return setErr("The cash floor is required: the board checks every option against it. Enter 0 if you have no minimum.");
    onSave({ ...company, [group]: next });
  };
  return (
    <div className="space-y-4 p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => (
          <Field key={f.key} label={f.label} hint={f.hint} htmlFor={`df-${f.key}`}>
            <div className="relative">
              <Input id={`df-${f.key}`} inputMode="decimal" value={vals[f.key] ?? ""} placeholder="Not entered" onChange={(e) => setVals((v) => ({ ...v, [f.key]: e.target.value.replace(/[^\d.,]/g, "") }))} className={cn("num", f.suffix && "pe-12", !vals[f.key] && "bg-warning-soft/20")} />
              {f.suffix ? <span className="pointer-events-none absolute inset-y-0 end-3 flex items-center text-xs text-muted-foreground">{f.suffix}</span> : null}
            </div>
          </Field>
        ))}
      </div>
      <Footer saving={saving} err={err} onSave={submit} />
    </div>
  );
}

function Footer({ saving, err, onSave }: { saving: boolean; err: string | null; onSave: () => void }) {
  return (
    <div className="sticky bottom-0 -mx-5 space-y-2 border-t bg-card px-5 pt-3 pb-1">
      {err ? (
        <p role="alert" className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px]">
          <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-danger" aria-hidden /> {err}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">Saved to your company numbers. Data Health, the Scenario Lab and the board update at once.</p>
        <Button onClick={onSave} disabled={saving}>
          {saving ? <LoaderCircle className="animate-spin" /> : <Check />} Save
        </Button>
      </div>
    </div>
  );
}
