"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CalendarCheck, CircleCheck, HeartPulse, ListChecks, MessagesSquare, RotateCcw, ShieldCheck, Swords } from "lucide-react";
import { usePackage, useSession, ApiError, errorText } from "@/lib/api";
import { useBoardSession } from "@/lib/use-board-session";
import { AgentColumn, LiveOptions, PhaseStepper, StatusLine, Transcript } from "@/components/board-session";
import { DecisionPackageView, PackageAudit, PackageWork } from "@/components/decision-package";
import { BoardTable } from "@/components/board-table";
import { DataFix, type FixKind } from "@/components/data-fix";
import { TierBadge } from "@/components/tier-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, Skeleton } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const session = useSession(id);
  // The server replays stored events instantly, then follows the live session.
  const { state, retry } = useBoardSession(id, session.data ? "live" : null);
  const ready = state.status === "complete";
  const pkg = usePackage(state.packageId, ready);
  // When the package lands, bring it forward unless the user picked a tab. The session stays one click away.
  const [tabChoice, setTab] = React.useState<"board" | "package" | "audit" | null>(null);
  const tab = tabChoice ?? (ready ? "package" : "board");

  if (session.isError) {
    const notFound = session.error instanceof ApiError && session.error.status === 404;
    return (
      <div className="mx-auto max-w-lg space-y-4 py-16">
        <EmptyState
          title={notFound ? "We couldn't find this session" : "This session couldn't be loaded"}
          description={notFound ? "It may belong to another account, or it was removed. Your recent sessions are in the Decision Room." : errorText(session.error)}
          action={
            <Button asChild>
              <Link href="/app/decision-room">
                <ArrowLeft className="rtl:rotate-180" /> Back to the Decision Room
              </Link>
            </Button>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        <Link href="/app/decision-room" className="inline-flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-3.5" /> Decision Room
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs font-medium text-muted-foreground">
              Session <span className="font-mono">{id}</span>
              {session.data ? ` · ${session.data.horizon_months}-month horizon · ${session.data.depth} depth` : null}
            </p>
            <h1 className="max-w-4xl text-xl font-semibold leading-snug tracking-tight sm:text-2xl">
              {session.data?.question ?? <Skeleton className="h-7 w-96" />}
            </h1>
          </div>
          {state.tier ? <TierBadge tier={state.tier} size="md" /> : null}
        </div>
        <ProgressSteps state={state} />
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as "board" | "package" | "audit")}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="package" disabled={!ready}>
              <ListChecks /> Decision
            </TabsTrigger>
            <TabsTrigger value="board">
              <MessagesSquare /> The board&apos;s work
            </TabsTrigger>
            <TabsTrigger value="audit" disabled={!ready}>
              <ShieldCheck /> Audit
            </TabsTrigger>
          </TabsList>
          {state.status === "complete" || state.status === "abstained" ? (
            <Button variant="ghost" size="sm" onClick={retry}>
              <RotateCcw /> Replay transcript
            </Button>
          ) : null}
        </div>

        <TabsContent value="board" className="mt-4 space-y-4 focus-visible:outline-none">
          <StatusLine state={state} />
          <PhaseStepper state={state} />
          {state.status === "abstained" && state.abstain ? <Abstention text={state.abstain.text} needs={state.abstain.needs} question={session.data?.question} /> : null}
          {state.status === "error" ? (
            <Card>
              <CardContent className="flex items-center justify-between gap-3 pt-5">
                <p className="text-sm">{state.statusLine}</p>
                <Button onClick={retry}>Reconnect</Button>
              </CardContent>
            </Card>
          ) : null}
          <Card className="hidden overflow-visible md:block">
            <CardContent className="px-2 pb-2 pt-4">
              <BoardTable state={state} />
            </CardContent>
          </Card>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="md:hidden">
              <AgentColumn state={state} />
            </div>
            <Transcript state={state} />
            <LiveOptions state={state} />
          </div>
          {pkg.data ? <PackageWork pkg={pkg.data} /> : null}
        </TabsContent>

        <TabsContent value="audit" className="mt-4 max-w-xl focus-visible:outline-none">
          {pkg.data ? <PackageAudit pkg={pkg.data} /> : null}
        </TabsContent>

        <TabsContent value="package" className="mt-4 focus-visible:outline-none">
          {pkg.data ? (
            <DecisionPackageView pkg={pkg.data} onAdjust={() => setTab("board")} />
          ) : (
            <div className="space-y-4">
              <Skeleton className="h-64 rounded-xl" />
              <Skeleton className="h-96 rounded-xl" />
            </div>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** The CEO sees three states; the eight engineering phases live under "The board's work". */
function ProgressSteps({ state }: { state: ReturnType<typeof useBoardSession>["state"] }) {
  const order = ["convene", "briefing", "proposals", "quantification", "debate", "challenge", "arbitration", "package"];
  const idx = state.phase ? order.indexOf(state.phase) : -1;
  const done = state.status === "complete";
  const cur = done ? 2 : idx <= 1 ? 0 : idx <= 5 ? 1 : 2;
  const steps = ["Framing the question", "Analysing the options", "Decision ready"];
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Progress">
      {steps.map((label, i) => {
        const status = done || i < cur ? "done" : i === cur ? (state.status === "abstained" ? "stopped" : "active") : "todo";
        return (
          <li key={label} aria-current={status === "active" ? "step" : undefined}>
            <div className={`h-1 rounded-full transition-colors duration-500 ${status === "done" ? "bg-primary" : status === "active" ? "animate-pulse-soft bg-primary/50" : status === "stopped" ? "bg-danger" : "bg-muted"}`} />
            <div className={`mt-1.5 text-xs font-medium ${status === "todo" ? "text-muted-foreground/70" : ""}`}>{label}</div>
          </li>
        );
      })}
    </ol>
  );
}

function Abstention({ text, needs, question }: { text: string; needs: string[]; question?: string }) {
  // The missing data is entered right here in a side panel, then the same question is asked again.
  const router = useRouter();
  const [saved, setSaved] = React.useState(false);
  const all = needs.join(" ").toLowerCase();
  const stale = all.includes("monthly close");
  const kind: FixKind | null = stale || /month|histor|financial|cash/.test(all) ? "months" : /lead|enquir|spend|ads?\b|win rate|buy|sales|utiliz|capacity|client/.test(all) ? "sales" : /floor|limit|goal/.test(all) ? "limits" : null;
  const askAgain = () => {
    try {
      if (question) sessionStorage.setItem("vcxo-prefill", question);
    } catch {}
    router.push("/app/decision-room");
  };
  return (
    <Card className="border-danger/30">
      <CardContent className="space-y-4 pt-5">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-danger-soft text-danger">
            <Swords className="size-4" />
          </span>
          <div className="space-y-1">
            <h2 className="text-base font-semibold">The board won&apos;t guess on this one</h2>
            <p className="text-sm text-muted-foreground">{text}</p>
          </div>
        </div>
        <div className="rounded-xl bg-muted/60 p-4">
          <p className="mb-2 text-[13px] font-semibold">To get a quantified answer, provide:</p>
          <ol className="list-decimal space-y-1.5 ps-5 text-[13px]">
            {needs.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ol>
        </div>
        {saved ? (
          <p className="flex items-center gap-2 rounded-lg bg-success-soft/60 px-3 py-2 text-[13px]">
            <CircleCheck className="size-4 text-success" /> Saved. Ask the same question again and the board will use your new numbers.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {saved ? (
            <Button onClick={askAgain}>
              <RotateCcw /> Ask the same question again
            </Button>
          ) : kind ? (
            <DataFix kind={kind} onSaved={() => setSaved(true)}>
              <Button>
                <CalendarCheck /> {kind === "months" ? (stale ? "Enter the missing months here" : "Add your monthly numbers here") : kind === "sales" ? "Add these numbers here" : "Set your limits here"}
              </Button>
            </DataFix>
          ) : null}
          <Button variant="secondary" asChild>
            <Link href="/app/data-health">
              <HeartPulse /> See all data checks
            </Link>
          </Button>
          <Button variant="secondary" asChild>
            <Link href="/app/decision-room">Ask a different question</Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
