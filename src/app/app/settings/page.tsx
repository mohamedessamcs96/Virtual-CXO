"use client";

import * as React from "react";
import { Download, Lock, LoaderCircle, ShieldCheck } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import type { CompanyState } from "@/lib/company";
import { AGENTS, DOMAIN_AGENTS } from "@/lib/agents";
import type { AgentId } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { PageHeader } from "@/components/ui/misc";
import { useLang } from "@/lib/i18n";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const NO_DATA: Partial<Record<AgentId, string>> = { ctio: "No systems-cost data", cpo: "No product-line data" };

const INITIAL = {
  objective: "gross_profit_12m",
  cashFloor: 2_500_000,
  maxHeadcount: 55,
  noBorrowing: true,
  covenant: "",
  roster: { cfo: true, cmo: true, cso: true, coo: true, chro: true, ctio: false, cpo: false, risk: true } as Record<string, boolean>,
  approvalThreshold: 500_000,
  language: "en",
  currency: "EGP",
  fiscalStart: "January",
  benchmarkOptIn: false,
};

export default function SettingsPage() {
  const { lang, setLang } = useLang();
  const qc = useQueryClient();
  const [s, setS] = React.useState(INITIAL);
  const [saved, setSaved] = React.useState(INITIAL);
  const [company, setCompany] = React.useState<CompanyState | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [saveErr, setSaveErr] = React.useState<string | null>(null);

  // Settings are the company's own saved state, not a demo form.
  React.useEffect(() => {
    fetch("/api/v1/company")
      .then((r) => (r.ok ? r.json() : null))
      .then((c: CompanyState | null) => {
        if (!c) return;
        const v: typeof INITIAL = {
          objective: c.objective.objective,
          cashFloor: c.objective.cash_floor ?? 0,
          maxHeadcount: c.objective.max_headcount ?? 0,
          noBorrowing: c.objective.no_borrowing,
          covenant: c.settings?.covenant ?? "",
          roster: { ...INITIAL.roster, ...(c.settings?.roster ?? {}) },
          approvalThreshold: c.settings?.approval_threshold ?? INITIAL.approvalThreshold,
          language: "en",
          currency: c.profile.currency,
          fiscalStart: c.profile.fiscal_start,
          benchmarkOptIn: c.settings?.benchmark_opt_in ?? false,
        };
        setCompany(c);
        setS(v);
        setSaved(v);
      })
      .catch(() => {});
  }, []);

  const save = async () => {
    if (!company) return;
    setSaving(true);
    setSaveErr(null);
    const next = {
      ...company,
      profile: { ...company.profile, currency: s.currency, fiscal_start: s.fiscalStart },
      objective: { ...company.objective, objective: s.objective as CompanyState["objective"]["objective"], cash_floor: s.cashFloor, max_headcount: s.maxHeadcount || null, no_borrowing: s.noBorrowing },
      settings: { covenant: s.covenant, roster: s.roster, approval_threshold: s.approvalThreshold, benchmark_opt_in: s.benchmarkOptIn },
    };
    try {
      const res = await fetch("/api/v1/company", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) });
      if (!res.ok) throw new Error();
      setCompany(await res.json());
      setSaved(s);
      qc.invalidateQueries();
    } catch {
      setSaveErr("Couldn't save your changes. Try again.");
    }
    setSaving(false);
  };
  const dirty = JSON.stringify(s) !== JSON.stringify(saved);
  const set = <K extends keyof typeof INITIAL>(k: K, v: (typeof INITIAL)[K]) => setS((x) => ({ ...x, [k]: v }));

  return (
    <div className="space-y-6 pb-20">
      <PageHeader title="Settings" description="The objective and hard constraints you set here are inherited by every board session." />
      <Tabs defaultValue="objective" className="space-y-5">
        <div className="overflow-x-auto">
          <TabsList>
            <TabsTrigger value="objective">Objective & constraints</TabsTrigger>
            <TabsTrigger value="roster">Board roster</TabsTrigger>
            <TabsTrigger value="people">People & approvals</TabsTrigger>
            <TabsTrigger value="region">Language & region</TabsTrigger>
            <TabsTrigger value="privacy">Data & privacy</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="objective" className="space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>What the board optimizes</CardTitle>
                <CardDescription>The default objective for every session. A single session can override it.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-3">
              {[
                { id: "gross_profit_12m", label: "Operating profit", hint: "After the cost of the plan. Recommended" },
                { id: "revenue_growth", label: "Revenue growth", hint: "Subject to the cash floor" },
                { id: "cash_preservation", label: "Cash preservation", hint: "For survival mode" },
              ].map((o) => (
                <label key={o.id} className={cn("cursor-pointer rounded-xl border p-4", s.objective === o.id && "border-primary bg-primary-soft/50")}>
                  <input type="radio" name="objective" className="sr-only" checked={s.objective === o.id} onChange={() => set("objective", o.id)} />
                  <span className="block text-sm font-medium">{o.label}</span>
                  <span className="block text-xs text-muted-foreground">{o.hint}</span>
                </label>
              ))}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Hard constraints</CardTitle>
                <CardDescription>No recommendation may breach these. If they conflict, the board tells you which pair is binding.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-2">
              <Field label="Cash floor (EGP)" htmlFor="floor" hint="Cash must stay above this in every month of the plan.">
                <Input id="floor" type="number" step={100000} value={s.cashFloor} onChange={(e) => set("cashFloor", Number(e.target.value))} />
              </Field>
              <Field label="Maximum headcount" htmlFor="hc" hint="Current headcount is 46.">
                <Input id="hc" type="number" value={s.maxHeadcount} onChange={(e) => set("maxHeadcount", Number(e.target.value))} />
              </Field>
              <Field label="Debt covenant (optional)" htmlFor="cov" hint="e.g. Net debt / EBITDA ≤ 2.5">
                <Input id="cov" value={s.covenant} onChange={(e) => set("covenant", e.target.value)} placeholder="None" />
              </Field>
              <div className="flex items-start justify-between gap-4 rounded-xl border p-4">
                <div>
                  <p className="text-[13px] font-medium">Owner rule: no borrowing</p>
                  <p className="text-xs text-muted-foreground">Excludes credit facilities from every plan.</p>
                </div>
                <Switch checked={s.noBorrowing} onCheckedChange={(v) => set("noBorrowing", v)} aria-label="No borrowing" />
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="roster">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Active executives</CardTitle>
                <CardDescription>Executives with no data in their domain are disabled rather than left to speculate. Chair, Quant and Challenger are always present.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-2">
              {(["chair", "quant", "challenger"] as AgentId[]).map((id) => (
                <div key={id} className="flex items-center gap-3 rounded-xl border bg-muted/30 p-3">
                  <AgentAvatar id={id} />
                  <div className="flex-1">
                    <p className="text-sm font-medium">{AGENTS[id].name}</p>
                    <p className="text-xs text-muted-foreground">{AGENTS[id].domain}</p>
                  </div>
                  <Badge>
                    <Lock className="size-3" /> Required
                  </Badge>
                </div>
              ))}
              {DOMAIN_AGENTS.map((id) => (
                <div key={id} className="flex items-center gap-3 rounded-xl border p-3">
                  <AgentAvatar id={id} className={cn(!s.roster[id] && "opacity-50")} />
                  <div className="flex-1">
                    <p className="text-sm font-medium">{AGENTS[id].name}</p>
                    <p className="text-xs text-muted-foreground">{NO_DATA[id] ? `${NO_DATA[id]}. Upload it to enable this executive.` : AGENTS[id].domain}</p>
                  </div>
                  <Switch
                    checked={s.roster[id]}
                    disabled={!!NO_DATA[id]}
                    onCheckedChange={(v) => set("roster", { ...s.roster, [id]: v })}
                    aria-label={`Enable ${AGENTS[id].name}`}
                  />
                </div>
              ))}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="people" className="space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Users and roles</CardTitle>
                <CardDescription>Only Owner and Executive roles can commit a decision.</CardDescription>
              </div>
              <Button variant="secondary" size="sm">Invite</Button>
            </CardHeader>
            <CardContent className="px-0">
              <table className="w-full text-start text-[13px]">
                <thead>
                  <tr className="border-y bg-muted/40 text-xs text-muted-foreground">
                    <th scope="col" className="px-5 py-2 font-medium">Person</th>
                    <th scope="col" className="px-5 py-2 font-medium">Role</th>
                    <th scope="col" className="px-5 py-2 font-medium">Can commit</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {[
                    ["You", "Owner", true],
                    ["Head of Delivery", "Executive", true],
                    ["Finance analyst", "Analyst", false],
                    ["External accountant", "Read only", false],
                  ].map(([n, r, c]) => (
                    <tr key={String(n)}>
                      <td className="px-5 py-2.5 font-medium">{n}</td>
                      <td className="px-5 py-2.5">
                        <Badge>{String(r)}</Badge>
                      </td>
                      <td className="px-5 py-2.5 text-muted-foreground">{c ? "Yes" : "No"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Approval rules</CardTitle>
                <CardDescription>Every decision needs explicit human approval. Nothing commits on its own.</CardDescription>
              </div>
            </CardHeader>
            <CardContent>
              <Field label="Require Owner approval above (EGP)" htmlFor="appr" hint="Executives can commit decisions below this predicted impact.">
                <Input id="appr" type="number" step={50000} value={s.approvalThreshold} onChange={(e) => set("approvalThreshold", Number(e.target.value))} className="max-w-xs" />
              </Field>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="region">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Language & region</CardTitle>
                <CardDescription>The interface is available in English and Arabic. Arabic switches the layout to right-to-left.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-3">
              <Field label="Language" htmlFor="lang">
                <select id="lang" value={lang} onChange={(e) => setLang(e.target.value === "ar" ? "ar" : "en")} className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm" data-no-translate>
                  <option value="en">English</option>
                  <option value="ar">العربية (Arabic)</option>
                </select>
              </Field>
              <Field label="Currency" htmlFor="cur">
                <select id="cur" value={s.currency} onChange={(e) => set("currency", e.target.value)} className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm">
                  <option>EGP</option>
                  <option>SAR</option>
                  <option>AED</option>
                  <option>USD</option>
                </select>
              </Field>
              <Field label="Fiscal year starts" htmlFor="fy">
                <select id="fy" value={s.fiscalStart} onChange={(e) => set("fiscalStart", e.target.value)} className="h-9 w-full rounded-lg border border-input bg-card px-3 text-sm">
                  {["January", "April", "July", "October"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </Field>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="privacy" className="space-y-6">
          <Card className="border-success/30">
            <CardContent className="flex items-start gap-3 pt-5">
              <ShieldCheck className="mt-0.5 size-5 shrink-0 text-success" />
              <div className="space-y-1 text-sm">
                <p className="font-medium">Your data is never used to train models and never leaves the processing region.</p>
                <p className="text-muted-foreground">Employee names never enter a prompt. Agents see aggregates and role-level data only. Every committed decision, rejection, assumption change and export is written to an audit log you can download.</p>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex items-start justify-between gap-4 pt-5">
              <div>
                <p className="text-sm font-medium">Contribute to the industry benchmark pool</p>
                <p className="max-w-xl text-xs text-muted-foreground">
                  Anonymized aggregates only, with at least 8 companies per cell and differential-privacy noise. In return, new forecasts start from better priors. Off by default. Requires written opt-in.
                </p>
              </div>
              <Switch checked={s.benchmarkOptIn} onCheckedChange={(v) => set("benchmarkOptIn", v)} aria-label="Benchmark pool opt-in" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-5">
              <div>
                <p className="text-sm font-medium">Export everything you own</p>
                <p className="text-xs text-muted-foreground">Company state, decision packages, ledger, actions and audit log, as one JSON file.</p>
              </div>
              <Button variant="secondary" asChild>
                <a href="/api/v1/export" download>
                  <Download /> Download export
                </a>
              </Button>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {dirty ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-card/95 backdrop-blur lg:start-60" role="region" aria-label="Unsaved changes">
          <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
            <p className="text-sm" role={saveErr ? "alert" : undefined}>{saveErr ?? "You have unsaved changes. New constraints apply to sessions convened after you save."}</p>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setS(saved)}>
                Discard
              </Button>
              <Button onClick={save} disabled={saving}>
                {saving ? <LoaderCircle className="animate-spin" /> : null} Save changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
