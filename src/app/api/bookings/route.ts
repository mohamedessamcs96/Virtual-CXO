import type { NextRequest } from "next/server";
import * as z from "zod/v4";
import { COMPANY_SIZES, DEMO_MINUTES, isBookableSlot, REVENUE_BANDS, ROLES } from "@/lib/booking";
import { bookings } from "@/server/store";
import { StorageUnavailableError } from "@/server/store";
import { isStaff, readSession, SESSION_COOKIE } from "@/server/auth";

const BookingInput = z.object({
  slot_utc: z.iso.datetime(),
  name: z.string().trim().min(2, "Enter your full name").max(120),
  email: z.email("Enter a valid email address").max(200),
  company: z.string().trim().min(2, "Enter your company name").max(160),
  role: z.enum(ROLES),
  company_size: z.enum(COMPANY_SIZES),
  revenue_band: z.enum(REVENUE_BANDS).optional(),
  decision: z.string().trim().max(1000).optional(),
  timezone: z.string().max(80).default("UTC"),
  website: z.string().max(0).optional(), // honeypot: real users leave it empty
});

/** Availability (public) or the full list (signed-in team only). */
async function getImpl(req: NextRequest) {
  const all = await bookings.list();
  if (req.nextUrl.searchParams.get("view") === "all") {
    const session = await readSession(req.cookies.get(SESSION_COOKIE)?.value);
    if (!session || !isStaff(session.email)) return Response.json({ error: "unauthorized" }, { status: 401 });
    return Response.json({ bookings: all.sort((a, b) => a.slot_utc.localeCompare(b.slot_utc)) });
  }
  return Response.json({ taken: all.filter((b) => b.status === "confirmed").map((b) => b.slot_utc) });
}

async function postImpl(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = BookingInput.safeParse(body);
  if (!parsed.success) {
    const fields = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.message]));
    return Response.json({ error: "invalid", fields }, { status: 400 });
  }
  const d = parsed.data;
  if (d.website) return Response.json({ error: "invalid" }, { status: 400 });
  const slot = new Date(d.slot_utc).toISOString();
  if (!isBookableSlot(slot)) return Response.json({ error: "slot_unavailable", message: "That time is no longer available. Pick another slot." }, { status: 409 });
  const booking = await bookings.add({
    id: crypto.randomUUID(),
    slot_utc: slot,
    duration_min: DEMO_MINUTES,
    name: d.name,
    email: d.email.toLowerCase(),
    company: d.company,
    role: d.role,
    company_size: d.company_size,
    revenue_band: d.revenue_band,
    decision: d.decision,
    timezone: d.timezone,
    created_at: new Date().toISOString(),
    status: "confirmed",
  });
  if (!booking) return Response.json({ error: "slot_taken", message: "Someone just booked that time. Pick another slot." }, { status: 409 });
  return Response.json(booking, { status: 201 });
}

export async function GET(req: NextRequest) {
  try {
    return await getImpl(req);
  } catch (error) {
    console.error("[bookings] request failed", error);
    const message = error instanceof StorageUnavailableError ? error.message : "Bookings are temporarily unavailable. Try again shortly.";
    return Response.json({ error: "storage_unavailable", message }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  try {
    return await postImpl(req);
  } catch (error) {
    console.error("[bookings] request failed", error);
    const message = error instanceof StorageUnavailableError ? error.message : "Bookings are temporarily unavailable. Try again shortly.";
    return Response.json({ error: "storage_unavailable", message }, { status: 503 });
  }
}
