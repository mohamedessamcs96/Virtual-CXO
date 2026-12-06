"use client";

/**
 * Charts for the /flow walkthrough. All data comes from src/lib/flow-snapshot.json, written by
 * `python manage.py flow_snapshot` from a real run of the engine on the Miller Space Lab example.
 */
import * as React from "react";
import { CartesianGrid, Legend, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Slider } from "@/components/ui/slider";
import { k } from "@/lib/flow-format";

const AXIS = { fontSize: 11, fill: "var(--muted-foreground)" };
const GRID = { stroke: "var(--border)", strokeDasharray: "2 4" };
const CH_COLOR: Record<string, string> = { meta: "var(--chart-1)", google: "var(--chart-4)" };
const short = (v: number) => (Math.abs(v) >= 1e3 ? `${(v / 1e3).toFixed(v % 1000 ? 1 : 0)}K` : String(Math.round(v)));

type Ch = { id: string; label: string; current: number; M: number; half_sat: number; k_adstock: number; alpha: number; lam: number; sigma: number; ub: number };

const hill = (a: number, kk: number, alpha: number) => (a <= 0 ? 0 : a ** alpha / (a ** alpha + kk ** alpha));

/** Response curves: gross profit a month at each monthly ad spend, with a slider on the selected channel. */
export function ResponseCurves({ channels, step }: { channels: Ch[]; step: number }) {
  const [sel, setSel] = React.useState(channels[0].id);
  const ch = channels.find((c) => c.id === sel)!;
  const top = Math.max(...channels.map((c) => Math.max(c.ub, c.current * 2.4)));
  const [spend, setSpend] = React.useState(ch.current);
  const gp = (c: Ch, x: number) => c.M * hill(x / (1 - c.lam), c.k_adstock, c.alpha);
  const rows = Array.from({ length: 61 }, (_, i) => {
    const x = (top * i) / 60;
    const r: Record<string, number> = { spend: Math.round(x) };
    for (const c of channels) r[c.id] = Math.round(gp(c, x));
    return r;
  });
  const y = gp(ch, spend);
  const y0 = gp(ch, ch.current);
  const marg = (gp(ch, spend + step) - y) / step;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Channel">
        {channels.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={sel === c.id}
            onClick={() => {
              setSel(c.id);
              setSpend(c.current);
            }}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-sm ${sel === c.id ? "border-foreground bg-card font-medium" : "text-muted-foreground"}`}
          >
            <span className="size-2.5 rounded-full" style={{ background: CH_COLOR[c.id] }} />
            {c.label}
          </button>
        ))}
      </div>
      <div className="h-64" dir="ltr">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={rows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid {...GRID} vertical={false} />
            <XAxis dataKey="spend" type="number" domain={[0, top]} tickFormatter={short} tick={AXIS} tickLine={false} axisLine={false} />
            <YAxis tickFormatter={short} tick={AXIS} tickLine={false} axisLine={false} width={44} />
            <Tooltip
              content={({ active, payload, label }) =>
                active && payload?.length ? (
                  <div className="rounded-lg border bg-card px-3 py-2 text-xs shadow-lg">
                    <div className="mb-1 font-medium">Spend {k(Number(label))} a month</div>
                    {payload.map((p) => (
                      <div key={String(p.dataKey)} className="num flex justify-between gap-4 text-muted-foreground">
                        <span>{p.name}</span>
                        <span className="text-foreground">{k(Number(p.value))}</span>
                      </div>
                    ))}
                  </div>
                ) : null
              }
            />
            <Legend wrapperStyle={{ fontSize: 12 }} />
            {channels.map((c) => (
              <Line key={c.id} dataKey={c.id} name={`${c.label}: gross profit a month`} stroke={CH_COLOR[c.id]} strokeWidth={sel === c.id ? 2.5 : 1.25} strokeOpacity={sel === c.id ? 1 : 0.45} dot={false} isAnimationActive={false} />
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
          <Slider id="flow-spend" min={0} max={Math.round(Math.max(ch.ub, ch.current * 2.4) / step) * step} step={step} value={[spend]} onValueChange={(v) => setSpend(v[0])} />
        </div>
        <dl className="grid grid-cols-3 gap-4 text-sm sm:min-w-[22rem]">
          <div>
            <dt className="text-xs text-muted-foreground">Gross profit a month</dt>
            <dd className="num font-medium">EGP {(Math.round(y / 10) * 10).toLocaleString("en-US")}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">vs today</dt>
            <dd className="num font-medium">
              {y - y0 >= 0 ? "+" : ""}
              {k(y - y0)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Next EGP 1 brings</dt>
            <dd className="num font-medium">EGP {marg.toFixed(2)}</dd>
          </div>
        </dl>
      </div>
    </div>
  );
}

/** Each option's P10–P50–P90 range of gain. */
export function OptionRanges({ options, note }: { options: { title: string; p10: number; p50: number; p90: number; option_id: string }[]; note: string }) {
  const lo = Math.min(0, ...options.map((o) => o.p10));
  const hi = Math.max(0, ...options.map((o) => o.p90));
  const pos = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="space-y-4">
      {options.map((o) => (
        <div key={o.option_id} className="grid items-center gap-2 sm:grid-cols-[15rem_1fr]">
          <div className="text-sm font-medium">{o.title}</div>
          <div className="relative h-8" dir="ltr">
            <div className="absolute inset-y-3 h-px w-full bg-border" />
            <div className="absolute -top-0.5 h-7 w-px bg-foreground/50" style={{ left: pos(0) }} />
            <div className="absolute top-1.5 h-4 rounded-full" style={{ left: pos(o.p10), width: `calc(${pos(o.p90)} - ${pos(o.p10)})`, background: o.p50 > 0 ? "color-mix(in oklab, var(--chart-1) 30%, transparent)" : "color-mix(in oklab, var(--chart-5) 30%, transparent)" }} title={`P10 ${k(o.p10)} · P90 ${k(o.p90)}`} />
            <div className="absolute top-0.5 h-6 w-1 -translate-x-1/2 rounded-full" style={{ left: pos(o.p50), background: o.p50 > 0 ? "var(--chart-1)" : "var(--chart-5)" }} title={`P50 ${k(o.p50)}`} />
            <span className="num absolute -bottom-3 text-[10px] text-muted-foreground" style={{ left: pos(o.p50), transform: "translateX(-50%)" }}>
              {k(o.p50)}
            </span>
          </div>
        </div>
      ))}
      <p className="pt-2 text-xs text-muted-foreground">{note}</p>
    </div>
  );
}
