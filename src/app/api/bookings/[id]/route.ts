import type { NextRequest } from "next/server";
import { bookings } from "@/server/store";

/** Cancel a booking. The booking id is an unguessable UUID shared only with the person who booked. */
export async function DELETE(_req: NextRequest, ctx: RouteContext<"/api/bookings/[id]">) {
  const { id } = await ctx.params;
  const b = await bookings.cancel(id);
  return b ? Response.json(b) : Response.json({ error: "not_found" }, { status: 404 });
}
