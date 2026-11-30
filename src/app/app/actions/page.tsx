"use client";

import Link from "next/link";
import { CircleCheck, ListChecks, MessagesSquare } from "lucide-react";
import { useActions, useSetActionStatus } from "@/lib/api";
import type { TrackedAction } from "@/lib/types";
import { cn, fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/misc";

const STATUSES: { id: TrackedAction["status"]; label: string }[] = [
  { id: "todo", label: "To do" },
  { id: "doing", label: "In progress" },
  { id: "blocked", label: "Blocked" },
  { id: "done", label: "Done" },
];

export default function ActionsPage() {
  const { data, isLoading } = useActions();
  const set = useSetActionStatus();
  const items = data?.actions ?? [];
  const done = items.filter((a) => a.status === "done").length;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Actions"
        description="Every decision you approve becomes steps with an owner and a date. Mark them as they move so the ledger can score what actually happened."
        actions={
          <Button asChild>
            <Link href="/app/decision-room">
              <MessagesSquare /> New decision
            </Link>
          </Button>
        }
      />

      {isLoading ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : items.length === 0 ? (
        <EmptyState icon={<ListChecks />} title="No actions yet" description="Approve a recommendation in the Decision Room and its next steps will appear here." />
      ) : (
        <>
          <p className="text-sm text-muted-foreground" role="status">
            <span className="num font-semibold text-foreground">{done}</span> of <span className="num">{items.length}</span> done
          </p>
          <div className="space-y-3">
            {items.map((a) => {
              const overdue = a.status !== "done" && a.due < today;
              return (
                <Card key={a.id} className={cn(a.status === "done" && "opacity-70")}>
                  <CardContent className="flex flex-wrap items-start justify-between gap-4 pt-4">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-[11px] font-medium text-muted-foreground">{a.title}</p>
                      <p className={cn("text-sm font-medium leading-snug", a.status === "done" && "line-through")}>{a.text}</p>
                      <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        {a.owner} · due {fmtDate(a.due, { month: "short", day: "numeric" })}
                        {overdue ? <Badge tone="danger">Overdue</Badge> : null}
                        {a.status === "done" ? <CircleCheck className="size-3.5 text-success" aria-label="done" /> : null}
                      </p>
                    </div>
                    <div role="radiogroup" aria-label={`Status of: ${a.text}`} className="flex rounded-lg bg-muted p-1">
                      {STATUSES.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          role="radio"
                          aria-checked={a.status === s.id}
                          onClick={() => set.mutate({ id: a.id, status: s.id })}
                          className={cn("h-7 rounded-md px-2.5 text-xs font-medium transition-colors", a.status === s.id ? "bg-card shadow-sm" : "text-muted-foreground hover:text-foreground")}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
