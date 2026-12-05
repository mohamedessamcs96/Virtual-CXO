"use client";

/**
 * Charts for the /flow walkthrough. All data comes from src/lib/flow-snapshot.json, written by
 * `python manage.py flow_snapshot` from a real run of the engine on the sample company.
 */
import * as React from "react";
import { Area, Bar, BarChart, CartesianGrid, Cell, ComposedChart, Legend, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Slider } from "@/components/ui/slider";
import { k } from "@/lib/flow-format";

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" };
const GRID = { stroke: "var(--border)", strokeDasharray: "2 4" };
const CH_COLOR: Record<string, string> = { meta: "var(--chart-1)", google: "var(--chart-4)", outbound: "var(--chart-3)" };

const kShort = (v: number) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : `${Math.round(v / 1e3)}K`);

function Tip({ active, payload, label, fmt = k, labelFmt }: { active?: boolean; payload?: { name: string; value: number | number[]; color?: string; dataKey: string }[]; label?: string | number; fmt?: (v: number) => string; labelFmt?: (l: string | number) => string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border bg-card px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium">{labelFmt ? labelFmt(label ?? "") : label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="num flex items-center justify-between gap-4 text-muted-foreground">
          <span>{p.name}</span>
          <span className="text-foreground">{Array.isArray(p.value) ? `${fmt(p.value[0])} to ${fmt(p.value[1])}` : fmt(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

type Ch = { id: string; label: string; current: number; M: number; half_sat: number; k_adstock: number; alpha: number; lam: number; sigma: number; ub: number };

const hill = (a: number, kk: number, alpha: number) => (a <= 0 ? 0 : a ** alpha / (a ** alpha + kk ** alpha));

/** Hill response curves for the three channels, with a slider that moves a spend marker along one of them. */
export function ResponseCurves({ channels }: { channels: Ch[] }) {
  const [sel, setSel] = React.useState("meta");
  const ch = channels.find((c) => c.id === sel)!;
  const top = Math.max(...channels.map((c) => Math.max(c.ub, c.current * 2.4)));
  const [spend, setSpend] = React.useState(ch.current);
  const rows = Array.from({ length: 61 }, (_, i) => {
    const x = (top * i) / 60;
    const r: Record<string, number> = { spend: Math.round(x) };
    for (const c of channels) r[c.id] = Math.round(c.M * hill(x / (1 - c.lam), c.k_adstock, c.alpha));
    return r;
  });
  const y = ch.M * hill(spend / (1 - ch.lam), ch.k_adstock, ch.alpha);
  const y0 = ch.M * hill(ch.current / (1 - ch.lam), ch.k_adstock, ch.alpha);
  const dx = 1000;
  const marg = ((ch.M * hill((spend + dx) / (1 - ch.lam), ch.k_adstock, ch.alpha) - y) / dx);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Channel">
        {channels.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={sel === c.id} onClick={() => {
              setSel(c.id);
              setSpend(c.current);
            }} className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${sel === c.id ? "border-foreground bg-card font-medium" : "text-muted-foreground"}`}>
            <span className="size-2.5 rounded-full" style={{ background: CH_COLOR[c.id] }} />
            {c.label}
          </button>
        ))}
      </div>
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid {...GRID} vertical={false} />
            <XAxis dataKey="spend" type="number" domain={[0, top]} tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} />
            <YAxis tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} width={48} />
            <Tooltip content={<Tip labelFmt={(l) => `Spend ${k(Number(l))}/mo`} />} />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {channels.map((c) => (
              <Line key={c.id} dataKey={c.id} name={`${c.label}: gross profit / month`} stroke={CH_COLOR[c.id]} strokeWidth={sel === c.id ? 2.5 : 1.25} strokeOpacity={sel === c.id ? 1 : 0.45} dot={false} isAnimationActive={false} />
            ))}
            <ReferenceLine x={ch.current} stroke="var(--muted-foreground)" strokeDasharray="3 3" label={{ value: "today", fontSize: 10, fill: "var(--muted-foreground)", position: "insideTopLeft" }} />
            <ReferenceDot x={spend} y={y} r={6} fill={CH_COLOR[sel]} stroke="var(--card)" strokeWidth={2} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="grid gap-4 rounded-md border bg-card p-4 sm:grid-cols-[1fr_auto]">
        <div className="space-y-2">
          <label className="text-sm font-medium" htmlFor="flow-spend">
            Move {ch.label} spend: <span className="num">{k(spend)}</span> a month
          </label>
          <Slider id="flow-spend" min={0} max={Math.round(Math.max(ch.ub, ch.current * 2.4) / 5000) * 5000} step={5000} value={[spend]} onValueChange={(v) => setSpend(v[0])} />
        </div>
        <dl className="grid grid-cols-3 gap-4 text-sm sm:min-w-[24rem]">
          <div>
            <dt className="text-xs text-muted-foreground">Gross profit / month</dt>
            <dd className="num font-medium">{k(y)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">vs today</dt>
            <dd className="num font-medium">{y - y0 >= 0 ? "+" : ""}{k(y - y0)}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Next EGP 1 returns</dt>
            <dd className="num font-medium">EGP {marg.toFixed(2)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

/** True Hill curve against the 10-segment piecewise version the LP uses. */
export function PiecewiseChart({ points, truth }: { points: { adstock: number; gp: number }[]; truth: { adstock: number; gp: number }[] }) {
  const top = points.at(-1)!.adstock;
  const smooth = truth.length ? truth : [];
  const rows = points.map((p, i) => ({ adstock: p.adstock, pw: p.gp, truth: smooth[i]?.gp }));
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
          <CartesianGrid {...GRID} vertical={false} />
          <XAxis dataKey="adstock" type="number" domain={[0, top]} tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} width={48} />
          <Tooltip content={<Tip labelFmt={(l) => `Adstock ${k(Number(l))}`} />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line dataKey="truth" name="Hill curve (exact)" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="pw" name="10 straight segments (what HiGHS sees)" stroke="var(--chart-3)" strokeWidth={1.5} strokeDasharray="4 3" dot={{ r: 3 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Histogram of the 10,000 simulated 12-month gains for the leading option. */
export function Histogram({ bins, p10, p50, p90 }: { bins: { x0: number; x1: number; n: number }[]; p10: number; p50: number; p90: number }) {
  const rows = bins.map((b) => ({ mid: (b.x0 + b.x1) / 2, n: b.n, neg: b.x1 <= 0 }));
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 18, right: 16, bottom: 4, left: 8 }} barCategoryGap={1}>
          <CartesianGrid {...GRID} vertical={false} />
          <XAxis dataKey="mid" type="number" domain={["dataMin", "dataMax"]} tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={40} />
          <Tooltip content={<Tip fmt={(v) => `${v.toLocaleString("en-US")} draws`} labelFmt={(l) => `Gain about ${k(Number(l))}`} />} />
          <Bar dataKey="n" name="Simulated futures" radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {rows.map((r, i) => (
              <Cell key={i} fill={r.neg ? "var(--chart-5)" : "var(--chart-1)"} fillOpacity={0.85} />
            ))}
          </Bar>
          <ReferenceLine x={0} stroke="var(--foreground)" strokeOpacity={0.6} />
          {[
            [p10, "P10"],
            [p50, "P50"],
            [p90, "P90"],
          ].map(([v, l]) => (
            <ReferenceLine key={l as string} x={v as number} stroke="var(--chart-3)" strokeDasharray="4 3" label={{ value: l as string, position: "top", fontSize: 11, fill: "var(--foreground)" }} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** P10–P90 band of the simulated cash balance, month by month, against the floor. */
export function CashBand({ rows, floor, start }: { rows: { month: number; p10: number; p50: number; p90: number }[]; floor: number; start: number }) {
  const data = [{ month: 0, p50: start, band: [start, start] as [number, number] }, ...rows.map((r) => ({ month: r.month, p50: r.p50, band: [r.p10, r.p90] as [number, number] }))];
  return (
    <div className="h-60">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
          <CartesianGrid {...GRID} vertical={false} />
          <XAxis dataKey="month" tickFormatter={(m) => (m === 0 ? "Now" : `M${m}`)} tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} width={48} domain={[Math.min(floor, ...rows.map((r) => r.p10)) * 0.9, "auto"]} />
          <Tooltip content={<Tip labelFmt={(l) => (l === 0 ? "Now" : `Month ${l}`)} />} />
          <Area dataKey="band" name="P10 to P90" stroke="none" fill="var(--chart-band)" isAnimationActive={false} />
          <Line dataKey="p50" name="Median cash" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
          <ReferenceLine y={floor} stroke="var(--chart-5)" strokeDasharray="4 3" label={{ value: "cash floor", position: "insideBottomRight", fontSize: 11, fill: "var(--chart-5)" }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Chance constraint: breach rate of the solver's plan as the stress level z rises. */
export function ChanceSweep({ rows, picked }: { rows: { z: number; breach_pct: number; hires: number; objective: number }[]; picked: number }) {
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 22, right: 16, bottom: 4, left: 8 }}>
          <CartesianGrid {...GRID} vertical={false} />
          <XAxis dataKey="z" type="number" domain={[0, 3]} ticks={[0, 0.5, 1, 1.5, 2, 2.5, 3]} tick={AXIS} tickLine={false} axisLine={false} label={{ value: "stress level z", position: "insideBottomRight", offset: -2, fontSize: 11, fill: "var(--muted-foreground)" }} />
          <YAxis tickFormatter={(v) => `${v}%`} tick={AXIS} tickLine={false} axisLine={false} width={40} />
          <Tooltip
            content={({ active, payload }) => {
              if (!active || !payload?.length) return null;
              const r = payload[0].payload as { z: number; breach_pct: number; hires: number; objective: number };
              return (
                <div className="rounded-lg border bg-card px-3 py-2 text-xs shadow-lg">
                  <div className="font-medium">z = {r.z}</div>
                  <div className="num text-muted-foreground">Breach: {r.breach_pct}% of draws</div>
                  <div className="num text-muted-foreground">Hires: {r.hires}</div>
                  <div className="num text-muted-foreground">Objective: {k(r.objective)}</div>
                </div>
              );
            }}
          />
          <ReferenceLine y={10} stroke="var(--chart-5)" strokeDasharray="4 3" label={{ value: "10% limit", position: "insideTopRight", fontSize: 11, fill: "var(--chart-5)" }} />
          <ReferenceLine x={picked} stroke="var(--chart-3)" strokeDasharray="3 3" label={{ value: "chosen", position: "top", fontSize: 11, fill: "var(--foreground)" }} />
          <Line dataKey="breach_pct" name="Breach" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Revenue history with the backtested model's fit and a 3-month forecast range. */
export function ForecastChart({ periods, actual, fitted, ahead }: { periods: string[]; actual: number[]; fitted: number[]; ahead: { p10: number; p50: number; p90: number }[] }) {
  const rows: { p: string; actual?: number; fitted?: number; f?: number; band?: [number, number] }[] = periods.map((p, i) => ({ p, actual: actual[i], fitted: fitted[i] }));
  const last = rows.at(-1)!;
  last.f = last.actual;
  last.band = [last.actual!, last.actual!];
  ahead.forEach((a, i) => rows.push({ p: `+${i + 1}`, f: a.p50, band: [a.p10, a.p90] }));
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
          <CartesianGrid {...GRID} vertical={false} />
          <XAxis dataKey="p" tick={AXIS} tickLine={false} axisLine={false} interval={1} />
          <YAxis tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} width={48} domain={["auto", "auto"]} />
          <Tooltip content={<Tip />} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Area dataKey="band" name="Forecast P10 to P90" stroke="none" fill="var(--chart-band)" isAnimationActive={false} />
          <Line dataKey="actual" name="Actual revenue" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 2.5 }} isAnimationActive={false} />
          <Line dataKey="fitted" name="Model fit" stroke="var(--chart-4)" strokeWidth={1.5} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
          <Line dataKey="f" name="Forecast (median)" stroke="var(--chart-1)" strokeWidth={1.75} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Each option's P10–P50–P90 range of 12-month gain. */
export function OptionRanges({ options }: { options: { title: string; p10: number; p50: number; p90: number; option_id: string }[] }) {
  const lo = Math.min(...options.map((o) => o.p10));
  const hi = Math.max(...options.map((o) => o.p90));
  const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="space-y-3">
      {options.map((o, i) => (
        <div key={o.option_id} className="grid items-center gap-2 sm:grid-cols-[17rem_1fr]">
          <div className="text-sm">
            <span className="font-medium">{o.title}</span>
            {i === 0 ? <span className="ms-2 whitespace-nowrap rounded-full bg-primary-soft px-2 py-0.5 text-[11px] text-primary">rank 1</span> : null}
          </div>
          <div className="relative h-7" dir="ltr">
            <div className="absolute inset-y-3 h-px w-full bg-border" />
            <div className="absolute top-1/2 h-px bg-transparent" style={{ left: pos(0) }}>
              <div className="absolute -top-3 h-6 w-px bg-foreground/50" />
            </div>
            <div className="absolute top-1.5 h-4 rounded-full" style={{ left: pos(o.p10), width: `calc(${pos(o.p90)} - ${pos(o.p10)})`, background: o.p50 > 0 ? "color-mix(in oklab, var(--chart-1) 30%, transparent)" : "color-mix(in oklab, var(--chart-5) 30%, transparent)" }} title={`P10 ${k(o.p10)} · P90 ${k(o.p90)}`} />
            <div className="absolute top-0.5 h-6 w-1 -translate-x-1/2 rounded-full" style={{ left: pos(o.p50), background: o.p50 > 0 ? "var(--chart-1)" : "var(--chart-5)" }} title={`P50 ${k(o.p50)}`} />
            <span className="num absolute -bottom-3 text-[10px] text-muted-foreground" style={{ left: pos(o.p50), transform: "translateX(-50%)" }}>
              {k(o.p50)}
            </span>
          </div>
        </div>
      ))}
      <p className="pt-2 text-xs text-muted-foreground">Bar: P10 to P90 of 10,000 simulated futures. Tick: median (P50). Vertical line: zero, i.e. no better than today.</p>
    </div>
  );
}

/** Tornado: how much the leading option's gain moves when one input moves across its own P10–P90 range. */
export function Tornado({ rows }: { rows: { param: string; low: number; high: number }[] }) {
  const data = rows.map((r) => ({ param: r.param, range: [Math.min(r.low, r.high), Math.max(r.low, r.high)] as [number, number] }));
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, bottom: 4, left: 8 }}>
          <CartesianGrid {...GRID} horizontal={false} />
          <XAxis type="number" tickFormatter={kShort} tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis type="category" dataKey="param" tick={AXIS} tickLine={false} axisLine={false} width={170} />
          <Tooltip content={<Tip />} />
          <ReferenceLine x={0} stroke="var(--foreground)" strokeOpacity={0.5} />
          <Bar dataKey="range" name="Gain moves between" fill="var(--chart-4)" radius={4} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
