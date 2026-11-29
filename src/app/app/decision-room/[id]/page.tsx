"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, HeartPulse, ListChecks, MessagesSquare, RotateCcw, Swords } from "lucide-react";
import { usePackage, useSession } from "@/lib/api";
import { useBoardSession } from "@/lib/use-board-session";
import { AgentColumn, LiveOptions, PhaseStepper, StatusLine, Transcript } from "@/components/board-session";
import { DecisionPackageView } from "@/components/decision-package";
import { BoardTable } from "@/components/board-table";
import { TierBadge } from "@/components/tier-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/misc";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function SessionPage() {
  const { id } = useParams<{ id: string }>();
  const session = useSession(id);
  // The server replays stored events instantly, then follows the live session.
  const { state, retry } = useBoardSession(id, session.data ? "live" : null);
  const ready = state.status === "complete";
  const pkg = usePackage(state.packageId, ready);
  // When the package lands, bring it forward unless the user picked a tab. The session stays one click away.
  const [tabChoice, setTab] = React.useState<"board" | "package" | null>(null);
  const tab = tabChoice ?? (ready ? "package" : "board");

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
        <PhaseStepper state={state} />
      </div>

      <Tabs value={tab} onValueChange={(v) => setTab(v as "board" | "package")}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            <TabsTrigger value="package" disabled={!ready}>
              <ListChecks /> Decision package
            </TabsTrigger>
            <TabsTrigger value="board">
              <MessagesSquare /> Board session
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
          {state.status === "abstained" && state.abstain ? <Abstention text={state.abstain.text} needs={state.abstain.needs} /> : null}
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
        </TabsContent>

        <TabsContent value="package" className="mt-4 focus-visible:outline-none">
          {pkg.data ? (
            <DecisionPackageView pkg={pkg.data} />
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

function Abstention({ text, needs }: { text: string; needs: string[] }) {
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
          <ol className="list-decimal space-y-1.5 pl-5 text-[13px]">
            {needs.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ol>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <Link href="/app/data-health">
              <HeartPulse /> Go to Data Health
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
