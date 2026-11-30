import type { NextRequest } from "next/server";
import { bookings } from "@/server/store";
import { StorageUnavailableError } from "@/server/store";

/** Cancel a booking. The booking id is an unguessable UUID shared only with the person who booked. */
async function deleteImpl(_req: NextRequest, ctx: RouteContext<"/api/bookings/[id]">) {
  const { id } = await ctx.params;
  const b = await bookings.cancel(id);
  return b ? Response.json(b) : Response.json({ error: "not_found" }, { status: 404 });
}

export async function DELETE(req: NextRequest, ctx: RouteContext<"/api/bookings/[id]">) {
  try {
    return await deleteImpl(req, ctx);
  } catch (error) {
    console.error("[bookings] request failed", error);
    const message = error instanceof StorageUnavailableError ? error.message : "Bookings are temporarily unavailable. Try again shortly.";
    return Response.json({ error: "storage_unavailable", message }, { status: 503 });
  }
}
