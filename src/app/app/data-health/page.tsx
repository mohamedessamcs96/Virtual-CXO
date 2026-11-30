"use client";

import * as React from "react";
import { ArrowRight, CircleCheck, CircleExclamationPoint, FileSpreadsheet, Keyboard, Plug, TriangleExclamationPoint, Upload } from "lucide-react";
import Link from "next/link";
import { useConnectors, useDataHealth } from "@/lib/api";
import type { DataHealth, GateStatus } from "@/lib/types";
import { cn, fmtDate, fmtNumber } from "@/lib/utils";
import { TierBadge } from "@/components/tier-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader, Progress, Skeleton } from "@/components/ui/misc";

const GATE: Record<GateStatus, { icon: typeof CircleCheck; className: string; label: string }> = {
  pass: { icon: CircleCheck, className: "text-success", label: "Passing" },
  warn: { icon: TriangleExclamationPoint, className: "text-warning", label: "Warning" },
  fail: { icon: CircleExclamationPoint, className: "text-danger", label: "Failing" },
};

export default function DataHealthPage() {
  const { data, isLoading } = useDataHealth();
  const [done, setDone] = React.useState<Set<string>>(new Set());

  return (
    <div className="space-y-6">
      <PageHeader title="Data Health" description="The board won't answer until your data passes these gates. Each failure comes with a plain-language fix." />
      {isLoading || !data ? (
        <div className="space-y-4">
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-96 rounded-xl" />
        </div>
      ) : (
        <>
          <NextActions data={data} done={done} onDone={(id) => setDone((s) => new Set(s).add(id))} />
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
            <Gates data={data} />
            <div className="space-y-6">
              <ClassReadiness data={data} />
              <Sources data={data} />
              <Connectors />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function NextActions({ data, done, onDone }: { data: DataHealth; done: Set<string>; onDone: (id: string) => void }) {
  const total = data.remediation.reduce((a, r) => a + r.confidence_gain, 0);
  const gained = data.remediation.filter((r) => done.has(r.id)).reduce((a, r) => a + r.confidence_gain, 0);
  return (
    <Card className="overflow-hidden">
      <div className="grid gap-0 lg:grid-cols-[320px_minmax(0,1fr)]">
        <div className="space-y-3 border-b bg-primary-soft/40 p-5 lg:border-b-0 lg:border-e">
          <h2 className="text-lg font-semibold leading-snug text-primary">Next best actions</h2>
          <p className="text-[13px] leading-relaxed text-muted-foreground">The quickest ways to firm up your board&apos;s answers, ranked by how much confidence each adds.</p>
          <div className="space-y-1.5 pt-1">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Confidence gained</span>
              <span className="num">
                +{Math.round(gained * 100)} of +{Math.round(total * 100)} pts
              </span>
            </div>
            <Progress value={(gained / total) * 100} tone="success" label="Confidence gained" />
          </div>
        </div>
        <ol className="divide-y">
          {data.remediation.map((r, i) => {
            const isDone = done.has(r.id);
            return (
              <li key={r.id} className={cn("flex flex-wrap items-center gap-4 px-5 py-4", isDone && "bg-success-soft/30")}>
                <span className={cn("num flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold", isDone ? "bg-success text-white" : "bg-muted")}>
                  {isDone ? <CircleCheck className="size-4" /> : i + 1}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className={cn("text-sm font-medium", isDone && "line-through decoration-muted-foreground/50")}>{r.title}</p>
                  <p className="text-xs text-muted-foreground">{r.why}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    <Badge tone="success">+{Math.round(r.confidence_gain * 100)} pts confidence</Badge>
                    <Badge>{r.effort}</Badge>
                    {r.unlocks ? <Badge tone="primary">{r.unlocks}</Badge> : null}
                  </div>
                </div>
                <Button size="sm" variant={i === 0 && !isDone ? "primary" : "secondary"} disabled={isDone} onClick={() => onDone(r.id)}>
                  {isDone ? "Done" : r.id === "r-outliers" ? "Review rows" : (
                    <>
                      <Upload /> Upload
                    </>
                  )}
                </Button>
              </li>
            );
          })}
        </ol>
      </div>
    </Card>
  );
}

function Gates({ data }: { data: DataHealth }) {
  const passing = data.gates.filter((g) => g.status === "pass").length;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Quality gates</CardTitle>
          <CardDescription>Checked on every ingest. A failing gate blocks recommendations, not just their display.</CardDescription>
        </div>
        <Badge tone={passing === data.gates.length ? "success" : "warning"}>
          {passing} of {data.gates.length} passing
        </Badge>
      </CardHeader>
      <CardContent className="px-0 pb-2">
        <ul className="divide-y">
          {data.gates.map((g) => {
            const m = GATE[g.status];
            const Icon = m.icon;
            return (
              <li key={g.id} className="flex gap-3 px-5 py-3.5">
                <Icon className={cn("mt-0.5 size-4 shrink-0", m.className)} aria-label={m.label} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <p className="text-sm font-medium">{g.label}</p>
                    <p className="num text-xs text-muted-foreground">
                      {g.observed} · <span className="text-foreground/70">needs {g.threshold}</span>
                    </p>
                  </div>
                  <p className="text-xs text-muted-foreground">{g.test}</p>
                  {g.fix ? (
                    <div className={cn("mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg p-2.5 text-[13px]", g.status === "fail" ? "bg-danger-soft/60" : "bg-warning-soft/60")}>
                      <span>{g.fix}</span>
                      <Button size="sm" variant="secondary">
                        Fix this <ArrowRight />
                      </Button>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}

function ClassReadiness({ data }: { data: DataHealth }) {
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>What the board can answer today</CardTitle>
          <CardDescription>Confidence tier per decision class, computed from your data.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {data.classes.map((c) => (
            <li key={c.decision_class} className="flex items-center justify-between gap-2 text-[13px]">
              <span>{c.label}</span>
              <TierBadge tier={c.tier} />
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function Sources({ data }: { data: DataHealth }) {
  const Icon = { upload: FileSpreadsheet, manual: Keyboard, connector: Plug };
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Sources</CardTitle>
          <CardDescription>Freshness of each source. Uploads trigger recomputation immediately.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="space-y-3">
          {data.sources.map((s) => {
            const I = Icon[s.kind];
            const g = GATE[s.freshness];
            return (
              <li key={s.name} className="flex items-start gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                  <I className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-medium">{s.name}</p>
                  <p className="num text-xs text-muted-foreground">
                    {fmtDate(s.last_ingested, { month: "short", day: "numeric" })} · {fmtNumber(s.rows)} rows
                  </p>
                </div>
                <span className={cn("mt-1 size-2 shrink-0 rounded-full", s.freshness === "pass" ? "bg-success" : s.freshness === "warn" ? "bg-warning" : "bg-danger")} aria-label={g.label} />
              </li>
            );
          })}
        </ul>
        <Button variant="secondary" className="mt-4 w-full" asChild>
          <Link href="/onboarding">
            <Upload /> Upload a file or update numbers
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

function Connectors() {
  const { data } = useConnectors();
  if (!data?.connectors.length) return null;
  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Connectors</CardTitle>
          <CardDescription>Live links to your accounting, CRM and ad accounts refresh numbers nightly. They arrive in a later release; today you upload or enter numbers.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ul className="space-y-2">
          {data.connectors.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 text-[13px]">
              <span>
                <span className="font-medium">{c.name}</span> <span className="text-muted-foreground">· {c.kind}</span>
              </span>
              <Badge>Coming soon</Badge>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
