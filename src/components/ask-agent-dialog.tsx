"use client";

import * as React from "react";
import { useMutation } from "@tanstack/react-query";
import { errorText } from "@/lib/api";
import { LoaderCircle, Send, ShieldCheck, TriangleExclamationPoint } from "lucide-react";
import { AGENTS } from "@/lib/agents";
import { askAgent } from "@/lib/api";
import type { AgentId } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AgentAvatar } from "./agent-avatar";
import { useAsk } from "./providers";
import { Button } from "./ui/button";
import { Dialog, DialogContent } from "./ui/dialog";
import { Textarea } from "./ui/input";

const ACTIVE: AgentId[] = ["cfo", "cmo", "cso", "chro", "coo", "risk", "quant", "challenger"];
const DISABLED: AgentId[] = ["ctio", "cpo"];

export function AskAgentDialog() {
  const { open, setOpen, agent: initialAgent } = useAsk();
  // Radix unmounts closed content, so AskForm starts fresh on every open.
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent title="Ask an advisor" description="A direct question to one executive, outside a board session. Answers draw on the current KPI snapshot." className="max-w-xl">
        <AskForm initialAgent={initialAgent ?? "cfo"} />
      </DialogContent>
    </Dialog>
  );
}

function AskForm({ initialAgent }: { initialAgent: AgentId }) {
  const [agent, setAgent] = React.useState<AgentId>(initialAgent);
  const [q, setQ] = React.useState("");
  const m = useMutation({ meta: { inline: true }, mutationFn: ({ a, question }: { a: AgentId; question: string }) => askAgent(a, question) });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!q.trim()) return;
    m.mutate({ a: agent, question: q.trim() });
  };

  return (
        <form onSubmit={submit} className="space-y-4 p-5">
          <fieldset>
            <legend className="mb-2 text-[13px] font-medium">Who do you want to ask?</legend>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4" role="radiogroup">
              {[...ACTIVE, ...DISABLED].map((id) => {
                const disabled = DISABLED.includes(id);
                const selected = agent === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    disabled={disabled}
                    title={disabled ? "Disabled: not enough data in this domain" : AGENTS[id].domain}
                    onClick={() => {
                      setAgent(id);
                      m.reset();
                    }}
                    className={cn(
                      "flex items-center gap-2 rounded-lg border px-2 py-1.5 text-start text-[13px] transition-colors",
                      selected ? "border-primary bg-primary-soft" : "hover:bg-muted",
                      disabled && "cursor-not-allowed opacity-45",
                    )}
                  >
                    <AgentAvatar id={id} size="sm" />
                    <span className="truncate font-medium">{AGENTS[id].short}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{AGENTS[agent].domain}</p>
          </fieldset>

          <div className="relative">
            <Textarea
              rows={3}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={`e.g. What's driving the change in ${agent === "cmo" ? "CAC" : agent === "cfo" ? "cash runway" : "this metric"}?`}
              aria-label="Your question"
              autoFocus
            />
          </div>
          <div className="flex items-center justify-end gap-3">
            <Button type="submit" disabled={!q.trim() || m.isPending}>
              {m.isPending ? <LoaderCircle className="animate-spin" /> : <Send />}
              Ask {AGENTS[agent].short}
            </Button>
          </div>

          <div aria-live="polite">
            {m.isPending ? (
              <div className="flex items-center gap-3 rounded-xl border bg-muted/40 p-4 text-sm text-muted-foreground">
                <AgentAvatar id={agent} pulse /> {AGENTS[agent].short} is reading the snapshot…
              </div>
            ) : m.data ? (
              <div className="space-y-3 rounded-xl border bg-muted/40 p-4 animate-fade-in">
                <div className="flex items-center gap-2">
                  <AgentAvatar id={m.data.agent} size="sm" />
                  <span className="text-sm font-medium">{AGENTS[m.data.agent].name}</span>
                  <span className="ms-auto rounded-full bg-card px-2 py-0.5 text-[11px] text-muted-foreground ring-1 ring-border">{m.data.mode === "live" ? m.data.model : m.data.fallback_reason ? "scripted (AI didn't answer)" : "scripted"}</span>
                </div>
                {m.data.mode !== "live" && m.data.fallback_reason ? (
                  <p role="status" className="flex items-start gap-1.5 rounded-lg bg-warning-soft/60 px-2.5 py-1.5 text-xs">
                    <TriangleExclamationPoint className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden /> {m.data.fallback_reason}
                  </p>
                ) : null}
                <p className="text-sm leading-relaxed">{m.data.answer}</p>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <ShieldCheck className="size-3.5 text-success" aria-hidden />
                  Grounded in <span className="font-mono">{m.data.snapshot_version}</span>
                  {m.data.citations.map((c) => (
                    <span key={c} className="rounded bg-card px-1.5 py-0.5 font-mono ring-1 ring-border">
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            ) : m.isError ? (
              <p role="alert" className="text-sm text-danger">The advisor couldn&apos;t answer. {errorText(m.error)}</p>
            ) : null}
          </div>
        </form>
  );
}
