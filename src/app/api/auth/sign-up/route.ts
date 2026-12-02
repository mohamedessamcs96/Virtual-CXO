import type { NextRequest } from "next/server";
import * as z from "zod/v4";
import { createSessionToken, sessionCookie } from "@/server/auth";
import { hashPassword, passwordProblem } from "@/server/password";
import { companies, users } from "@/server/store";
import { authFailure as failure } from "@/server/auth-response";

const Input = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(80),
  email: z.string().trim().toLowerCase().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email, like name@company.com."),
  password: z.string(),
});

/** Create an account. The new company starts at onboarding. */
export async function POST(req: NextRequest) {
  const parsed = Input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid", message: parsed.error.issues[0]?.message ?? "Check the form and try again." }, { status: 400 });
  const { name, email, password } = parsed.data;
  if (email.endsWith("@sample.mashura.app")) return Response.json({ error: "invalid", message: "Use your own email address." }, { status: 400 });
  const problem = passwordProblem(password, email);
  if (problem) return Response.json({ error: "weak_password", message: problem }, { status: 400 });

  try {
    // Sign the session first: if the server can't issue one, no account is left half-created.
    const token = await createSessionToken({ email, name, role: "owner" });
    const created = await users.create({ email, name, password_hash: await hashPassword(password), created_at: new Date().toISOString(), last_login_at: new Date().toISOString() });
    if (!created) return Response.json({ error: "exists", message: "An account with this email already exists. Sign in instead." }, { status: 409 });
    const company = await companies.get(email);
    const res = Response.json({ ok: true, next: company?.status === "confirmed" ? "/app" : "/onboarding" });
    res.headers.append("Set-Cookie", sessionCookie(token));
    return res;
  } catch (error) {
    return failure(error);
  }
}
