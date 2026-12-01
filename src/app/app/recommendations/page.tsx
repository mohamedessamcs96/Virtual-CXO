"use client";

import Link from "next/link";
import { Lightbulb } from "lucide-react";
import { useRecommendations } from "@/lib/api";
import type { Recommendation } from "@/lib/types";
import { fmtDate } from "@/lib/utils";
import { RecommendationCard } from "@/components/recommendation-card";
import { Button } from "@/components/ui/button";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/misc";

const GROUPS: { id: Recommendation["horizon"]; title: string; hint: string }[] = [
  { id: "now", title: "Act now", hint: "Recommended, quick to start and easy to reverse." },
  { id: "quarter", title: "This quarter", hint: "Worth doing; they need a board session or a longer lead time." },
  { id: "watch", title: "Watch", hint: "Not yet worth acting on, or the board needs more data first." },
];

export default function RecommendationsPage() {
  const { data, isLoading } = useRecommendations();
  const items = data?.items ?? [];
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Without being asked"
        title="Recommendations"
        description="What the board would do now, from your current numbers: each with the outcome it should deliver for your objective. Ranked by value at stake inside each horizon."
        actions={
          <Button variant="secondary" asChild>
            <Link href="/app/decision-room">Ask the board something else</Link>
          </Button>
        }
      />
      {isLoading ? (
        <Skeleton className="h-64 rounded-xl" />
      ) : items.length === 0 ? (
        <EmptyState icon={<Lightbulb />} title="Nothing to recommend right now" description="The board raises items here as your numbers change. Close each month on the Dashboard to keep it current." />
      ) : (
        GROUPS.map((g) => {
          const list = items.filter((i) => i.horizon === g.id);
          if (!list.length) return null;
          return (
            <section key={g.id} aria-labelledby={`h-${g.id}`} className="space-y-3">
              <div>
                <h2 id={`h-${g.id}`} className="text-base font-semibold">
                  {g.title} <span className="font-normal text-muted-foreground">· {list.length}</span>
                </h2>
                <p className="text-[13px] text-muted-foreground">{g.hint} Sorted by value at stake, largest first.</p>
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                {list.map((r) => (
                  <RecommendationCard key={r.key} r={r} />
                ))}
              </div>
            </section>
          );
        })
      )}
      {data?.dismissed.length ? (
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Dismissed</h2>
          <ul className="space-y-1 text-[13px] text-muted-foreground">
            {data.dismissed.map((d) => (
              <li key={d.key}>
                {d.title}: {d.reason} · {fmtDate(d.at, { month: "short", day: "numeric" })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
