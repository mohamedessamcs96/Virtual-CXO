"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Clock, Info, Lock, LoaderCircle, MessagesSquare } from "lucide-react";
import { AGENTS, DOMAIN_AGENTS } from "@/lib/agents";
import { useCompany, useCreateSession, useSessions } from "@/lib/api";
import { exampleQuestions } from "@/lib/company";
import type { AgentId } from "@/lib/types";
import { cn, fmtDate } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/input";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/misc";
import { missingInputs, outOfScope, Preflight, questionKind } from "@/components/preflight";


/** Disabled at onboarding: no data in their domain (§7.1, "disabled rather than left to speculate"). */
const UNAVAILABLE: Partial<Record<AgentId, string>> = {
  ctio: "No systems-cost data yet",
  cpo: "No product-line data yet",
};

function suggest(q: string): AgentId[] {
  const s = q.toLowerCase();
  const out = new Set<AgentId>(["cfo"]);
  if (/(ad|marketing|budget|cac|channel|spend|campaign)/.test(s)) out.add("cmo");
  if (/(sales|rep|pipeline|deal|quota|hire)/.test(s)) out.add("cso");
  if (/(hire|headcount|team|people|salary)/.test(s)) out.add("chro");
  if (/(project|capacity|deliver|contractor|utili)/.test(s)) out.add("coo");
  if (/(risk|client|concentration|market|enter)/.test(s)) out.add("risk");
  if (out.size === 1) ["cmo", "cso", "coo"].forEach((a) => out.add(a as AgentId));
  return [...out].slice(0, 4);
}

export default function DecisionRoomPage() {
  const router = useRouter();
  const create = useCreateSession();
  const [question, setQuestion] = React.useState("");
  const [horizon, setHorizon] = React.useState(12);
  const [depth, setDepth] = React.useState<"standard" | "deep">("standard");
  const [participants, setParticipants] = React.useState<AgentId[]>(["cfo", "cmo", "cso", "chro"]);
  const [touched, setTouched] = React.useState(false);
  // Executives switched off in Settings › Board roster can't be seated (the backend enforces this too).
  const company = useCompany().data;
  const roster = company?.settings?.roster;
  // Example questions fit the kind of business (a café's owner asks about Ramadan ads, not pipelines).
  const EXAMPLES = exampleQuestions(company?.profile.industry);
  const allowed = React.useCallback((id: AgentId) => roster?.[id] !== false, [roster]);

  // Prefill handed over from the Scenario Lab. Read after mount so SSR markup matches.
  React.useEffect(() => {
    try {
      const pre = sessionStorage.getItem("vcxo-prefill");
      if (pre) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from browser storage
        setQuestion(pre);
        setParticipants(suggest(pre)); // switched-off executives are dropped when the session is created
        sessionStorage.removeItem("vcxo-prefill");
      }
    } catch {}
  }, []);

  const limit = depth === "standard" ? 4 : 8;
  const toggle = (id: AgentId) => {
    setTouched(true);
    setParticipants((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= limit ? p : [...p, id]));
  };

  const onQuestion = (q: string) => {
    setQuestion(q);
    if (!touched) setParticipants(suggest(q).filter(allowed));
  };

  // Asked once per question: missing inputs it needs, or a warning that it can't be sized yet.
  const [checked, setChecked] = React.useState<string | null>(null);
  const asks = missingInputs(question, company);
  const unsupported = outOfScope(question);
  const preflight = checked === question.trim() && company && (asks.length > 0 || unsupported);

  const submit = (e?: React.FormEvent, force = false, inputs?: Record<string, number | string>) => {
    e?.preventDefault();
    const seated = participants.filter(allowed);
    if (question.trim().length < 8 || seated.length === 0) return;
    if (!force && checked !== question.trim() && (asks.length > 0 || unsupported)) {
      setChecked(question.trim());
      return;
    }
    create.mutate(
      { question: question.trim(), horizon_months: horizon, depth, participants: seated, ...(inputs ? { inputs } : {}) },
      { onSuccess: (s) => router.push(`/app/decision-room/${s.id}`) },
    );
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Decision Room"
        description="Ask a question in plain language. The board frames it, each executive contributes from their domain, the analyst quantifies every option, and the Challenger attacks the weak ones."
      />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="min-w-0">
          <form onSubmit={submit}>
            <CardContent className="space-y-6 pt-5">
              <div className="space-y-2">
                <label htmlFor="question" className="text-sm font-semibold">
                  What decision are you facing?
                </label>
                <Textarea
                  id="question"
                  rows={3}
                  value={question}
                  onChange={(e) => onQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
                  }}
                  placeholder={`e.g. ${EXAMPLES[0]}`}
                  className="text-base"
                />
                <div className="flex flex-wrap gap-1.5">
                  {EXAMPLES.map((ex) => (
                    <button
                      key={ex}
                      type="button"
                      onClick={() => onQuestion(ex)}
                      className="rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>

              <details className="group rounded-xl border bg-muted/30 open:bg-transparent">
                <summary className="flex min-w-0 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[13px] [&::-webkit-details-marker]:hidden">
                  <span className="font-semibold">Advanced</span>
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {question.trim().length >= 8 ? `${participants.map((p) => AGENTS[p].short).join(", ")} · ` : "Board picked from your question · "}
                    {horizon} months · {depth === "standard" ? "Standard" : "Deep"}
                  </span>
                </summary>
                <div className="space-y-6 border-t p-4">
              <div className="grid gap-6 md:grid-cols-2">
                <Segmented
                  label="Horizon"
                  value={String(horizon)}
                  onChange={(v) => setHorizon(Number(v))}
                  options={[
                    { value: "6", label: "6 months" },
                    { value: "12", label: "12 months" },
                    { value: "18", label: "18 months" },
                  ]}
                />
                <Segmented
                  label="Depth"
                  value={depth}
                  onChange={(v) => {
                    setDepth(v as "standard" | "deep");
                    if (v === "standard") setParticipants((p) => p.slice(0, 4));
                  }}
                  options={[
                    { value: "standard", label: "Standard", hint: "Usually under a minute · up to 4 executives · 1 debate round" },
                    { value: "deep", label: "Deep", hint: "A few minutes · full board · 2 debate rounds" },
                  ]}
                />
              </div>

              <fieldset className="space-y-2.5">
                <legend className="flex w-full items-center justify-between text-sm font-semibold">
                  Who sits at the table
                  <span className="text-xs font-normal text-muted-foreground">
                    {participants.filter(allowed).length} of {limit} executives
                  </span>
                </legend>
                <div className="flex flex-wrap gap-2">
                  {(["chair", "quant", "challenger"] as AgentId[]).map((id) => (
                    <span key={id} className="inline-flex items-center gap-2 rounded-lg border bg-muted/50 py-1 ps-1 pe-2.5 text-[13px] text-muted-foreground" title="Always present">
                      <AgentAvatar id={id} size="sm" /> {AGENTS[id].short} <Lock className="size-3" aria-label="always included" />
                    </span>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {DOMAIN_AGENTS.map((id) => {
                    const on = participants.includes(id) && allowed(id);
                    const unavailable = UNAVAILABLE[id] ?? (allowed(id) ? undefined : "Off in Settings › Board roster");
                    const full = !on && participants.length >= limit;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={on}
                        disabled={!!unavailable}
                        onClick={() => toggle(id)}
                        className={cn(
                          "flex items-center gap-2.5 rounded-xl border p-2.5 text-start transition-colors",
                          on ? "border-primary bg-primary-soft/60" : "hover:bg-muted/60",
                          (unavailable || full) && "opacity-50",
                          unavailable && "cursor-not-allowed",
                        )}
                      >
                        <AgentAvatar id={id} />
                        <span className="min-w-0">
                          <span className="block text-[13px] font-medium">{AGENTS[id].short}</span>
                          <span className="block truncate text-[11px] text-muted-foreground">{unavailable ?? AGENTS[id].domain}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Info className="size-3.5" aria-hidden /> Suggested from your question. Executives with no data in their domain are disabled rather than left to speculate.
                </p>
              </fieldset>
                </div>
              </details>
              {preflight ? <Preflight key={checked} asks={asks} company={company} unsupported={unsupported} kind={questionKind(question)} busy={create.isPending} onContinue={(inputs) => submit(undefined, true, inputs)} /> : null}
            </CardContent>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-4">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Clock className="size-3.5" aria-hidden /> You&apos;ll watch the board work as it happens. ⌘ + Enter to convene.
              </span>
              <Button type="submit" size="lg" disabled={question.trim().length < 8 || participants.length === 0 || create.isPending}>
                {create.isPending ? <LoaderCircle className="animate-spin" /> : <MessagesSquare />} Convene the board
              </Button>
            </div>
          </form>
        </Card>

        <RecentSessions />
      </div>
    </div>
  );
}

function Segmented({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string; hint?: string }[] }) {
  const current = options.find((o) => o.value === value);
  return (
    <div className="space-y-2">
      <span className="text-sm font-semibold" id={`seg-${label}`}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={`seg-${label}`} className="flex rounded-lg bg-muted p-1">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={o.value === value}
            onClick={() => onChange(o.value)}
            className={cn("h-8 flex-1 rounded-md text-[13px] font-medium transition-colors", o.value === value ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}
          >
            {o.label}
          </button>
        ))}
      </div>
      {current?.hint ? <p className="text-xs text-muted-foreground">{current.hint}</p> : null}
    </div>
  );
}

function RecentSessions() {
  const { data, isLoading } = useSessions();
  return (
    <Card className="self-start">
      <CardHeader>
        <div>
          <CardTitle>Recent sessions</CardTitle>
          <CardDescription>Each session is stored with its snapshot, prompts and solver seed for exact replay.</CardDescription>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {isLoading ? (
          [0, 1].map((i) => <Skeleton key={i} className="h-16 rounded-xl" />)
        ) : !data?.sessions.length ? (
          <EmptyState title="No sessions yet" description="Your first board session will appear here." />
        ) : (
          data.sessions.map((s) => (
            <Link key={s.id} href={`/app/decision-room/${s.id}`} className="group block rounded-xl border p-3 transition-colors hover:border-primary/40">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[13px] font-medium leading-snug">{s.question}</p>
                <ArrowRight className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </div>
              <div className="mt-2 flex items-center gap-2 text-[11px] text-muted-foreground">
                <Badge tone={s.status === "complete" ? "success" : s.status === "abstained" ? "danger" : "primary"}>{s.status}</Badge>
                {fmtDate(s.created_at, { month: "short", day: "numeric" })} · {s.participants.length} executives
              </div>
            </Link>
          ))
        )}
      </CardContent>
    </Card>
  );
}
