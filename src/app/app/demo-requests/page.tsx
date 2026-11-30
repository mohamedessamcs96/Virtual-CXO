"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, Download } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState, PageHeader, Skeleton } from "@/components/ui/misc";

type Booking = { id: string; slot_utc: string; name: string; email: string; company: string; role: string; company_size: string; revenue_band?: string; decision?: string; timezone: string; created_at: string; status: "confirmed" | "cancelled" };

export default function DemoRequestsPage() {
  // Captured once per visit; the list refetches every 30 s anyway.
  const [now] = React.useState(() => Date.now());
  const { data, isLoading } = useQuery({
    queryKey: ["bookings"],
    queryFn: async () => (await (await fetch("/api/bookings?view=all")).json()) as { bookings: Booking[] },
    refetchInterval: 30_000,
  });
  const list = data?.bookings ?? [];
  const upcoming = list.filter((b) => b.status === "confirmed" && Date.parse(b.slot_utc) > now);
  const fmt = (iso: string) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  return (
    <div className="space-y-6">
      <PageHeader title="Demo requests" description="Meetings booked from the website. Each one includes the decision the prospect wants to bring." actions={<Badge tone="primary">{upcoming.length} upcoming</Badge>} />
      <Card>
        <CardContent className="px-0 pb-0 pt-0">
          {isLoading ? (
            <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-14" />)}</div>
          ) : list.length === 0 ? (
            <div className="p-5">
              <EmptyState icon={<CalendarDays />} title="No demo requests yet" description="Bookings from /book-demo appear here as soon as they're made." />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-start text-[13px]">
                <thead>
                  <tr className="border-b bg-muted/40 text-xs text-muted-foreground">
                    <th scope="col" className="px-5 py-2.5 font-medium">When (your time)</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Who</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Company</th>
                    <th scope="col" className="px-3 py-2.5 font-medium">Decision to bring</th>
                    <th scope="col" className="px-5 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {list.map((b) => (
                    <tr key={b.id} className="align-top">
                      <td className="px-5 py-3">
                        <div className="num font-medium">{fmt(b.slot_utc)}</div>
                        <div className="text-xs text-muted-foreground">their zone: {b.timezone}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium">{b.name}</div>
                        <a href={`mailto:${b.email}`} className="text-xs text-primary hover:underline">{b.email}</a>
                        <div className="text-xs text-muted-foreground">{b.role}</div>
                      </td>
                      <td className="px-3 py-3">
                        <div>{b.company}</div>
                        <div className="text-xs text-muted-foreground">{b.company_size} people{b.revenue_band ? ` · ${b.revenue_band}` : ""}</div>
                      </td>
                      <td className="max-w-xs px-3 py-3 text-muted-foreground">{b.decision || "—"}</td>
                      <td className="px-5 py-3">
                        <Badge tone={b.status === "cancelled" ? "neutral" : Date.parse(b.slot_utc) < now ? "neutral" : "success"}>{b.status === "cancelled" ? "Cancelled" : Date.parse(b.slot_utc) < now ? "Past" : "Confirmed"}</Badge>
                        <Button variant="link" size="sm" className="mt-1 block text-xs" asChild>
                          <a href={`/api/bookings/${b.id}/ics`}>
                            <Download className="inline size-3" /> .ics
                          </a>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
