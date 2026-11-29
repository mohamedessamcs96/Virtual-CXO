import type { NextRequest } from "next/server";
import { bookings } from "@/server/store";

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const esc = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, "\\n");

export async function GET(_req: NextRequest, ctx: RouteContext<"/api/bookings/[id]/ics">) {
  const { id } = await ctx.params;
  const b = (await bookings.list()).find((x) => x.id === id);
  if (!b) return new Response("Not found", { status: 404 });
  const start = new Date(b.slot_utc);
  const end = new Date(start.getTime() + b.duration_min * 60_000);
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Virtual CXO Board//Demo//EN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${b.id}@virtual-cxo-board`,
    `DTSTAMP:${stamp(new Date(b.created_at))}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc("Virtual CXO Board demo")}`,
    `DESCRIPTION:${esc(`30-minute demo for ${b.company}.${b.decision ? `\nDecision to bring: ${b.decision}` : ""}\nA video link will be emailed before the call.`)}`,
    b.status === "cancelled" ? "STATUS:CANCELLED" : "STATUS:CONFIRMED",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");
  return new Response(ics, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="virtual-cxo-demo.ics"` } });
}
