"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Bookmark, LoaderCircle, MessagesSquare, RotateCcw, Trash2, TriangleExclamationPoint } from "lucide-react";
import { AGENTS } from "@/lib/agents";
import { simulateScenario, useLevers, usePresets } from "@/lib/api";
import type { Lever } from "@/lib/types";
import { cn, fmtMoney, fmtValue } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { CashFanChart, TornadoChart } from "@/components/charts/charts";
import { EstimateText, Num } from "@/components/num";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/misc";
import { Slider } from "@/components/ui/slider";

type Saved = { id: string; name: string; values: Record<string, number>; gp: number };
const COMPONENT_LABEL: Record<string, string> = { meta: "Meta", google: "Google", outbound: "Outbound", reps: "Sales reps", price: "List price", utilization: "Utilization", opex: "Operating expense", hires: "Non-sales hires", discount: "Discount", client: "Largest client" };

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Levers that are a change from today (signed) rather than a level (unsigned). */
const DELTA_LEVERS = new Set(["price.list", "opex.change"]);

function fmtLever(l: Lever, v: number) {
  if (l.unit === "%") return DELTA_LEVERS.has(l.lever_id) ? `${v > 0 ? "+" : ""}${v}%` : `${v}%`;
  if (l.lever_id === "headcount.nonsales") return `${v > 0 ? "+" : ""}${v} people`;
  if (l.unit.startsWith("EGP")) return `${fmtMoney(v)}/mo`;
  return `${v} ${l.unit}`;
}

export default function ScenarioLabPage() {
  const router = useRouter();
  const levers = useLevers();
  const [overrides, setValues] = React.useState<Record<string, number>>({});
  const [saved, setSaved] = React.useState<Saved[]>([]);
  const [name, setName] = React.useState("");
  const base = React.useMemo(() => Object.fromEntries((levers.data?.levers ?? []).map((l) => [l.lever_id, l.current_value])), [levers.data]);
  const values = React.useMemo(() => ({ ...base, ...overrides }), [base, overrides]);

  // Saved scenarios are a per-browser convenience. Read after mount so SSR markup matches.
  React.useEffect(() => {
    try {
      const s = localStorage.getItem("vcxo-scenarios");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from browser storage
      if (s) setSaved(JSON.parse(s));
    } catch {}
  }, []);
  const persist = (next: Saved[]) => {
    setSaved(next);
    try {
      localStorage.setItem("vcxo-scenarios", JSON.stringify(next));
    } catch {}
  };

  const debounced = useDebounced(values, 200);
  const sim = useQuery({
    queryKey: ["simulate", debounced],
    queryFn: () => simulateScenario(debounced),
    enabled: Object.keys(debounced).length > 0,
    placeholderData: keepPreviousData,
  });

  const changed = levers.data?.levers.filter((l) => values[l.lever_id] !== l.current_value) ?? [];
  const reset = () => setValues({});

  const bringToBoard = () => {
    const desc = changed.map((l) => `${l.label} to ${fmtLever(l, values[l.lever_id])}`).join(", ");
    try {
      sessionStorage.setItem("vcxo-prefill", `Should we change ${desc || "nothing"}? I've modelled it in the Scenario Lab.`);
    } catch {}
    router.push("/app/decision-room");
  };

  const r = sim.data;
  const computing = sim.isFetching;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Scenario Lab"
        description="Move any lever and watch the model respond. Nothing here is committed, so use it to check the model behaves sensibly before you take it to the board."
        actions={
          <>
            <Button variant="secondary" onClick={reset} disabled={!changed.length}>
              <RotateCcw /> Reset to today
            </Button>
            <Button onClick={bringToBoard} disabled={!changed.length}>
              <MessagesSquare /> Take to the board
            </Button>
          </>
        }
      />

      <Presets onPick={(levers) => setValues(levers)} />

      <div className="grid gap-6 xl:grid-cols-[380px_minmax(0,1fr)]">
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div>
                <CardTitle>Levers</CardTitle>
                <CardDescription>Bounds come from the lever registry. The marker shows today&apos;s value.</CardDescription>
              </div>
              {changed.length ? <Badge tone="primary">{changed.length} changed</Badge> : null}
            </CardHeader>
            <CardContent className="space-y-5">
              {!levers.data
                ? Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)
                : levers.data.levers.map((l) => {
                    const v = values[l.lever_id] ?? l.current_value;
                    const moved = v !== l.current_value;
                    return (
                      <div key={l.lever_id} className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-2 text-[13px] font-medium" htmlFor={l.lever_id}>
                            <AgentAvatar id={l.owner_agent} size="sm" className="size-5 rounded-md [&_svg]:size-3" />
                            {l.label}
                          </label>
                          <span className={cn("num text-[13px] font-semibold", moved && "text-primary")}>{fmtLever(l, v)}</span>
                        </div>
                        <div className="relative">
                          <Slider
                            id={l.lever_id}
                            value={[v]}
                            min={l.lb}
                            max={l.ub}
                            step={l.step}
                            onValueChange={([nv]) => setValues((s) => ({ ...s, [l.lever_id]: nv }))}
                            aria-label={l.label}
                          />
                          <span className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded bg-muted-foreground/50" style={{ left: `${((l.current_value - l.lb) / (l.ub - l.lb)) * 100}%` }} aria-hidden />
                        </div>
                        {r?.warnings.filter((w) => w.lever_id === l.lever_id).map((w) => (
                          <p key={w.text} role="alert" className="flex items-start gap-1.5 rounded-md bg-danger-soft/60 px-2 py-1 text-[11px] text-danger">
                            <TriangleExclamationPoint className="mt-px size-3 shrink-0" aria-hidden /> {w.text}
                          </p>
                        ))}
                        <div className="flex justify-between text-[11px] text-muted-foreground">
                          <span>
                            {AGENTS[l.owner_agent].short} · {l.lead_time_days}d lead · {l.reversibility}
                          </span>
                          {moved ? (
                            <button className="text-primary hover:underline" onClick={() => setValues((s) => ({ ...s, [l.lever_id]: l.current_value }))}>
                              reset
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Saved scenarios</CardTitle>
                <CardDescription>Bring one into a board session as a starting option.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              <form
                className="flex gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!name.trim() || !r) return;
                  persist([{ id: crypto.randomUUID(), name: name.trim(), values, gp: r.op_profit.p50 }, ...saved]);
                  setName("");
                }}
              >
                <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this scenario" aria-label="Scenario name" />
                <Button type="submit" variant="secondary" disabled={!name.trim()}>
                  <Bookmark /> Save
                </Button>
              </form>
              {saved.length === 0 ? (
                <EmptyState title="No saved scenarios" description="Save a lever combination to compare it later or take it to the board." />
              ) : (
                <ul className="divide-y rounded-xl border">
                  {saved.map((s) => (
                    <li key={s.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <button className="min-w-0 text-start" onClick={() => setValues(s.values)}>
                        <span className="block truncate text-[13px] font-medium">{s.name}</span>
                        <span className="num block text-[11px] text-muted-foreground">12-month operating profit {fmtMoney(s.gp)}</span>
                      </button>
                      <Button variant="ghost" size="icon-sm" aria-label={`Delete ${s.name}`} onClick={() => persist(saved.filter((x) => x.id !== s.id))}>
                        <Trash2 />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {saved.length >= 1 ? <Compare saved={saved} current={values} /> : null}
            </CardContent>
          </Card>
        </div>

        <div className="min-w-0 space-y-6">
          <section aria-label="Scenario outcome" aria-busy={computing} className="grid gap-4 sm:grid-cols-3">
            <OutcomeTile label="12-month operating profit" loading={!r}>
              {r ? (
                <>
                  <EstimateText e={r.op_profit} className="text-2xl font-semibold" rangeClassName="text-[13px]" />
                  <span className={cn("num mt-1 block text-xs font-medium", r.delta_vs_today >= 0 ? "text-success" : "text-danger")}>{fmtMoney(r.delta_vs_today, { sign: true })} vs today</span>
                </>
              ) : null}
            </OutcomeTile>
            <OutcomeTile label="Cash cover, month 12" loading={!r}>
              {r ? (
                <>
                  <EstimateText e={r.runway} className="text-2xl font-semibold" rangeClassName="text-[13px]" />
                  <span className="mt-0.5 block text-xs text-muted-foreground">Today {r.cover_today.toFixed(1)} mo, same measure as the Dashboard</span>
                </>
              ) : null}
            </OutcomeTile>
            <OutcomeTile label="Lowest cash in 12 months" loading={!r}>
              {r ? (
                <>
                  <Num prov={{ kind: "simulation", ref: "scenario.min_cash", label: "Minimum of median monthly cash path" }} className="text-2xl font-semibold">
                    {fmtMoney(r.min_cash)}
                  </Num>
                  <span className="mt-1 block text-xs text-muted-foreground">floor {fmtMoney(r.cash_floor)}</span>
                </>
              ) : null}
            </OutcomeTile>
          </section>

          {r?.floor_breach_month ? (
            <div role="alert" className="flex items-start gap-3 rounded-xl border border-danger/40 bg-danger-soft/50 p-4 text-sm">
              <TriangleExclamationPoint className="mt-0.5 size-4 shrink-0 text-danger" />
              <p>
                <span className="font-semibold">This plan risks the cash floor.</span> The pessimistic (P10) cash path drops below {fmtMoney(r.cash_floor)} in {r.floor_breach_month}. The board would reject it as infeasible.
              </p>
            </div>
          ) : null}

          <Card>
            <CardHeader>
              <div>
                <CardTitle>Cash path, next 12 months</CardTitle>
                <CardDescription>Median with the 10th to 90th percentile band. The band widens with time and with how far you move from observed history.</CardDescription>
              </div>
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
                {computing ? (
                  <>
                    <LoaderCircle className="size-3.5 animate-spin" /> Recomputing
                  </>
                ) : r ? (
                  `Computed in ${r.computed_ms} ms`
                ) : null}
              </span>
            </CardHeader>
            <CardContent className={cn("transition-opacity", computing && "opacity-60")}>
              {r ? <CashFanChart data={r.cash_path} floor={r.cash_floor} /> : <Skeleton className="h-60" />}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div>
                <CardTitle>What moves the result most</CardTitle>
                <CardDescription>Change in 12-month operating profit when each parameter is 25% worse or 25% better than estimated. Long bars are where better data pays off.</CardDescription>
              </div>
            </CardHeader>
            <CardContent className={cn("transition-opacity", computing && "opacity-60")}>
              {r ? <TornadoChart data={r.tornado} /> : <Skeleton className="h-56" />}
            </CardContent>
          </Card>

          {r ? (
            <Card>
              <CardHeader>
                <CardTitle>Contribution by lever</CardTitle>
              </CardHeader>
              <CardContent>
                <dl className="grid gap-2 sm:grid-cols-3">
                  {Object.entries(r.components).filter(([, v]) => Math.abs(v) >= 1).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2 text-[13px]">
                      <dt className="text-muted-foreground">{COMPONENT_LABEL[k] ?? k}</dt>
                      <dd className={cn("num font-medium", v > 1 ? "text-success" : v < -1 ? "text-danger" : "")}>{fmtValue(Math.round(v), "EGP", { sign: true })}</dd>
                    </div>
                  ))}
                </dl>
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function OutcomeTile({ label, children, loading }: { label: string; children: React.ReactNode; loading: boolean }) {
  return (
    <Card>
      <CardContent className="pt-4">
        <div className="mb-1 text-[13px] font-medium text-muted-foreground">{label}</div>
        {loading ? <Skeleton className="h-12" /> : children}
      </CardContent>
    </Card>
  );
}

function Presets({ onPick }: { onPick: (levers: Record<string, number>) => void }) {
  const { data, isLoading } = usePresets();
  if (isLoading) return <Skeleton className="h-16 rounded-xl" />;
  if (!data?.presets.length) return null;
  return (
    <section aria-label="Starting points" className="grid gap-3 md:grid-cols-3">
      {data.presets.map((p) => (
        <button key={p.id} type="button" onClick={() => onPick(p.levers)} className="rounded-xl border bg-card p-3 text-start transition-colors hover:border-primary/40 hover:bg-primary-soft/30">
          <span className="block text-[13px] font-semibold">Start from: {p.name}</span>
          <span className="block text-xs text-muted-foreground">{p.description}</span>
        </button>
      ))}
    </section>
  );
}

/** Two scenarios side by side, recomputed on the same model. */
function Compare({ saved, current }: { saved: Saved[]; current: Record<string, number> }) {
  const options = [{ id: "current", name: "Current sliders", values: current }, ...saved.map((s) => ({ id: s.id, name: s.name, values: s.values }))];
  const [a, setA] = React.useState(options[0].id);
  const [b, setB] = React.useState(options[1]?.id ?? options[0].id);
  const A = options.find((o) => o.id === a) ?? options[0];
  const B = options.find((o) => o.id === b) ?? options[1] ?? options[0];
  const ra = useQuery({ queryKey: ["simulate", A.values], queryFn: () => simulateScenario(A.values) });
  const rb = useQuery({ queryKey: ["simulate", B.values], queryFn: () => simulateScenario(B.values) });
  const rows: [string, (r: NonNullable<typeof ra.data>) => string][] = [
    ["Operating profit, 12 months", (r) => fmtMoney(r.op_profit.p50)],
    ["vs today", (r) => fmtMoney(r.delta_vs_today, { sign: true })],
    ["Cash cover, month 12", (r) => `${r.runway.p50.toFixed(1)} mo`],
    ["Lowest cash", (r) => fmtMoney(r.min_cash)],
    ["Cash floor", (r) => (r.floor_breach_month ? `at risk by ${r.floor_breach_month}` : "holds")],
  ];
  const pick = (v: string, set: (s: string) => void, label: string) => (
    <select aria-label={label} value={v} onChange={(e) => set(e.target.value)} className="h-8 w-full min-w-24 truncate rounded-md border bg-card px-2 text-xs">
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <p className="text-[13px] font-semibold">Compare side by side</p>
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th scope="col" className="w-2/5" />
            <th scope="col" className="px-1 pb-1.5 font-normal">{pick(a, setA, "First scenario")}</th>
            <th scope="col" className="px-1 pb-1.5 font-normal">{pick(b, setB, "Second scenario")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(([label, f]) => (
            <tr key={label}>
              <th scope="row" className="py-1.5 text-start font-normal text-muted-foreground">{label}</th>
              <td className="num px-1 py-1.5 text-end font-medium">{ra.data ? f(ra.data) : "…"}</td>
              <td className="num px-1 py-1.5 text-end font-medium">{rb.data ? f(rb.data) : "…"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
