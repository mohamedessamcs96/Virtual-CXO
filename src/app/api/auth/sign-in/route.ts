import type { NextRequest } from "next/server";
import * as z from "zod/v4";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";

const Input = z.object({ email: z.email(), password: z.string().min(6) });

/**
 * Demo sign-in: any email with a 6+ character password opens the demo tenant as Owner.
 * Replace with Clerk/Auth0 before real customers sign in.
 */
export async function POST(req: NextRequest) {
  const parsed = Input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid", message: "Enter a valid email and a password of at least 6 characters." }, { status: 400 });
  const email = parsed.data.email.toLowerCase();
  const token = await createSessionToken({ email, name: email.split("@")[0], role: "owner" });
  const res = Response.json({ ok: true });
  res.headers.append("Set-Cookie", `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`);
  return res;
}
