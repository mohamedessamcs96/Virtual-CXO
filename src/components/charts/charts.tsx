"use client";

import * as React from "react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Cell,
} from "recharts";
import { fmtMoney, fmtValue } from "@/lib/utils";

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" };

function ChartTooltip({ active, payload, label, unit }: { active?: boolean; payload?: { name: string; value: number | [number, number]; color?: string; dataKey: string }[]; label?: string; unit: string }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border bg-card px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 font-medium">{label}</div>
      {payload
        .filter((p) => p.value != null && p.dataKey !== "join")
        .map((p) => (
          <div key={p.dataKey} className="num flex items-center justify-between gap-4 text-muted-foreground">
            <span>{p.name}</span>
            <span className="text-foreground">
              {Array.isArray(p.value) ? `${fmtValue(p.value[0], unit)} to ${fmtValue(p.value[1], unit)}` : fmtValue(p.value, unit)}
            </span>
          </div>
        ))}
    </div>
  );
}

/** Small KPI sparkline: actuals solid, forecast dashed with an interval band. */
export function Sparkline({ data, unit, height = 56 }: { data: { period: string; actual: number | null; forecast?: number; p10?: number; p90?: number }[]; unit: string; height?: number }) {
  const rows = data.map((d) => ({ ...d, band: d.p10 != null && d.p90 != null ? [d.p10, d.p90] : undefined }));
  const lastActual = [...rows].reverse().find((d) => d.actual != null)?.period;
  return (
    <div className="-mx-1">
      <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: 4 }}>
          <YAxis hide domain={["dataMin", "dataMax"]} />
          <XAxis dataKey="period" hide />
          <Tooltip content={<ChartTooltip unit={unit} />} cursor={{ stroke: "var(--border)" }} />
          <Area dataKey="band" name="Likely range" stroke="none" fill="var(--chart-band)" isAnimationActive={false} />
          <Line dataKey="actual" name="Actual" stroke="var(--chart-1)" strokeWidth={1.75} dot={false} isAnimationActive={false} />
          <Line dataKey="forecast" name="Forecast" stroke="var(--chart-1)" strokeWidth={1.5} strokeDasharray="3 3" dot={false} isAnimationActive={false} />
          {lastActual && lastActual !== rows.at(-1)?.period ? <ReferenceLine x={lastActual} stroke="var(--muted-foreground)" strokeOpacity={0.45} strokeDasharray="2 2" /> : null}
        </ComposedChart>
      </ResponsiveContainer>
      </div>
      <div className="mt-0.5 flex justify-between px-1 text-[10px] text-muted-foreground" aria-hidden>
        <span>{rows[0]?.period}</span>
        {lastActual && lastActual !== rows.at(-1)?.period ? <span>forecast from {lastActual}</span> : null}
        <span>{rows.at(-1)?.period}</span>
      </div>
    </div>
  );
}

/** Full history chart: actual vs forecast with interval band. */
export function HistoryChart({ data, unit, height = 220 }: { data: { period: string; actual: number; forecast: number; p10: number; p90: number }[]; unit: string; height?: number }) {
  const rows = data.map((d) => ({ ...d, band: [d.p10, d.p90] }));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="period" tick={AXIS} tickLine={false} axisLine={false} interval="preserveStartEnd" />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={(v) => fmtValue(v, unit)} domain={["auto", "auto"]} />
          <Tooltip content={<ChartTooltip unit={unit} />} />
          <Area dataKey="band" name="Likely range" stroke="none" fill="var(--chart-band)" isAnimationActive={false} />
          <Line dataKey="forecast" name="Forecast" stroke="var(--muted-foreground)" strokeDasharray="4 3" dot={false} strokeWidth={1.5} isAnimationActive={false} />
          <Line dataKey="actual" name="Actual" stroke="var(--chart-1)" strokeWidth={2} dot={{ r: 2.5, fill: "var(--chart-1)" }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Monthly cash path with P10–P90 band and the cash floor (Scenario Lab). */
export function CashFanChart({ data, floor, height = 240 }: { data: { period: string; p50: number; band: [number, number] }[]; floor: number; height?: number }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="period" tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={88} tickFormatter={(v) => fmtMoney(v)} domain={[0, "auto"]} />
          <Tooltip content={<ChartTooltip unit="EGP" />} />
          <ReferenceLine y={floor} stroke="var(--danger)" strokeDasharray="4 3" label={{ value: "Cash floor", position: "insideBottomLeft", fontSize: 11, fill: "var(--danger)" }} />
          <Area dataKey="band" name="Likely cash range" stroke="none" fill="var(--chart-band)" isAnimationActive={false} />
          <Line dataKey="p50" name="Median cash" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** One monthly measure (revenue, operating profit) on its own axis: median line, likely range shaded, today's level dashed. */
export function MonthlyFanChart({
  data,
  today,
  name,
  color = "var(--chart-1)",
  zeroLine = false,
  height = 220,
}: {
  data: { period: string; p50: number; band: [number, number] }[];
  today: number;
  name: string;
  color?: string;
  zeroLine?: boolean;
  height?: number;
}) {
  // Pad the axis around the data and today's level, so a flat line still gets readable, distinct ticks.
  const vals = [today, ...data.flatMap((d) => d.band), ...(zeroLine ? [0] : [])];
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const pad = Math.max((hi - lo) * 0.15, Math.max(Math.abs(lo), Math.abs(hi)) * 0.08, 1000);
  const domain: [number, number] = [lo - pad, hi + pad];
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="period" tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={88} tickFormatter={(v) => fmtMoney(v)} domain={domain} tickCount={5} allowDataOverflow />
          <Tooltip content={<ChartTooltip unit="EGP" />} />
          {zeroLine ? <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeOpacity={0.6} /> : null}
          <ReferenceLine y={today} stroke="var(--muted-foreground)" strokeDasharray="4 3" label={{ value: "Today", position: "insideTopLeft", fontSize: 11, fill: "var(--muted-foreground)" }} />
          <Area dataKey="band" name="Likely range" stroke="none" fill={color} fillOpacity={0.14} isAnimationActive={false} />
          <Line dataKey="p50" name={name} stroke={color} strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Category tick that wraps on word boundaries (Recharts' default wrapping drops the spaces). */
function WrappedTick({ x, y, payload }: { x?: number; y?: number; payload?: { value: string } }) {
  const words = String(payload?.value ?? "").split(" ");
  const lines: string[] = [""];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if (cur && (cur + " " + w).length > 20) lines.push(w);
    else lines[lines.length - 1] = cur ? `${cur} ${w}` : w;
  }
  return (
    <text x={x} y={(y ?? 0) - ((lines.length - 1) * 6)} textAnchor="end" fill="var(--muted-foreground)" fontSize={11}>
      {lines.map((l, i) => (
        <tspan key={i} x={x} dy={i === 0 ? 4 : 12}>
          {l}
        </tspan>
      ))}
    </text>
  );
}

/** Tornado: which parameters move the objective most. */
export function TornadoChart({ data, height }: { data: { param: string; low: number; high: number }[]; height?: number }) {
  const rows = data.map((d) => ({ param: d.param, low: Math.min(d.low, d.high), high: Math.max(d.low, d.high) }));
  if (!rows.length || Math.max(...rows.map((r) => Math.max(Math.abs(r.low), Math.abs(r.high)))) < 1000)
    return <p className="py-6 text-center text-[13px] text-muted-foreground">Change a lever to see what moves the result most.</p>;
  return (
    <div style={{ height: height ?? 48 * rows.length + 30 }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" stackOffset="sign" margin={{ top: 0, right: 16, bottom: 0, left: 0 }} barCategoryGap={10}>
          <CartesianGrid stroke="var(--border)" horizontal={false} />
          <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(v) => fmtMoney(v, { sign: true })} />
          <YAxis type="category" dataKey="param" tick={<WrappedTick />} width={140} tickLine={false} axisLine={false} />
          <Tooltip content={<ChartTooltip unit="EGP" />} cursor={{ fill: "var(--muted)" }} />
          <ReferenceLine x={0} stroke="var(--muted-foreground)" />
          <Bar dataKey="low" name="25% worse than estimated" stackId="t" fill="var(--chart-5)" radius={[4, 0, 0, 4]} isAnimationActive={false} />
          <Bar dataKey="high" name="25% better than estimated" stackId="t" fill="var(--chart-2)" radius={[0, 4, 4, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Ledger: cumulative value created vs cumulative subscription cost. */
export function ValueVsCostChart({ data, height = 240 }: { data: { period: string; value: number; cost: number; predicted: number }[]; height?: number }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="period" tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={88} tickFormatter={(v) => fmtMoney(v)} />
          <Tooltip content={<ChartTooltip unit="EGP" />} />
          <Area dataKey="value" name="Realized value, cumulative" stroke="var(--chart-2)" fill="var(--chart-2)" fillOpacity={0.12} strokeWidth={2} isAnimationActive={false} />
          <Line dataKey="predicted" name="Predicted value, cumulative" stroke="var(--chart-1)" strokeDasharray="4 3" dot={false} strokeWidth={1.5} isAnimationActive={false} />
          <Line dataKey="cost" name="Subscription cost, cumulative" stroke="var(--muted-foreground)" dot={false} strokeWidth={1.5} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Option comparison: P10–P90 range bars for each option. */
export function BaselineBars({ data, height = 200 }: { data: { name: string; value: number; highlight?: boolean }[]; height?: number }) {
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="name" tick={AXIS} tickLine={false} axisLine={false} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={64} tickFormatter={(v) => fmtMoney(v)} />
          <Tooltip content={<ChartTooltip unit="EGP" />} cursor={{ fill: "var(--muted)" }} />
          <Bar dataKey="value" name="Value" radius={[4, 4, 0, 0]} isAnimationActive={false}>
            {data.map((d) => (
              <Cell key={d.name} fill={d.highlight ? "var(--chart-1)" : "var(--chart-band)"} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Do nothing vs the recommended plan, on one scale. */
export function PathCompareChart({ data, height = 220 }: { data: { month: number; do_nothing: number; plan: number }[]; height?: number }) {
  return (
    <div style={{ height }} role="img" aria-label="Cash balance by month: do nothing compared with the recommended plan">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="month" tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(m) => (m === 0 ? "Now" : `M${m}`)} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={56} domain={["auto", "auto"]} tickFormatter={(v) => fmtMoney(v, { currency: "" }).trim()} />
          <Tooltip content={<ChartTooltip unit="EGP" />} />
          <Line dataKey="do_nothing" name="Do nothing" stroke="var(--muted-foreground)" strokeDasharray="4 3" dot={false} strokeWidth={1.75} isAnimationActive={false} />
          <Line dataKey="plan" name="Recommended plan" stroke="var(--chart-2)" dot={false} strokeWidth={2.25} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

/** P10–P90 band with a median line over a numeric x axis (price grid, months). */
export function BandChart({ data, xLabel, xMoney = false, mark, height = 240 }: { data: { x: number; p10: number; p50: number; p90: number }[]; xLabel: string; xMoney?: boolean; mark?: number; height?: number }) {
  const rows = data.map((d) => ({ x: d.x, p50: d.p50, band: [d.p10, d.p90] as [number, number] }));
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={rows} margin={{ top: 8, right: 8, bottom: 14, left: 0 }}>
          <CartesianGrid stroke="var(--border)" vertical={false} />
          <XAxis dataKey="x" type="number" domain={["dataMin", "dataMax"]} tick={AXIS} tickLine={false} axisLine={false} tickFormatter={(v) => (xMoney ? fmtMoney(v) : String(v))} label={{ value: xLabel, position: "insideBottom", offset: -8, fontSize: 11, fill: "var(--muted-foreground)" }} />
          <YAxis tick={AXIS} tickLine={false} axisLine={false} width={88} tickFormatter={(v) => fmtMoney(v)} />
          <Tooltip content={<ChartTooltip unit="EGP" />} labelFormatter={(v) => (xMoney ? fmtMoney(Number(v)) : `${xLabel} ${v}`)} />
          <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeDasharray="4 3" />
          {mark != null ? <ReferenceLine x={mark} stroke="var(--chart-3)" strokeDasharray="4 3" label={{ value: "Today", position: "insideTopRight", fontSize: 11, fill: "var(--muted-foreground)" }} /> : null}
          <Area dataKey="band" name="Likely range" stroke="none" fill="var(--chart-band)" isAnimationActive={false} />
          <Line dataKey="p50" name="Median" stroke="var(--chart-1)" strokeWidth={2} dot={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
