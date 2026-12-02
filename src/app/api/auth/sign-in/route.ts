import type { NextRequest } from "next/server";
import * as z from "zod/v4";
import { createSessionToken, sessionCookie } from "@/server/auth";
import { authFailure as failure } from "@/server/auth-response";
import { dummyHash, verifyPassword } from "@/server/password";
import { companies, ledger, users } from "@/server/store";
import { sampleCompany } from "@/lib/company";

const Input = z.union([
  z.object({ email: z.string().trim().toLowerCase().regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/), password: z.string().min(1).max(200) }),
  z.object({ demo: z.literal(true) }),
]);

const MAX_FAILURES = 5;
const LOCK_MINUTES = 15;
const WRONG = "Email or password is incorrect.";

/**
 * Sign in with email and password, or open the product tour (a private copy of the sample
 * company per visitor, no account needed).
 */
export async function POST(req: NextRequest) {
  const parsed = Input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid", message: "Enter your email and password." }, { status: 400 });

  try {
    if ("demo" in parsed.data) return await tour(req);

    const { email, password } = parsed.data;
    const fails = await users.failures.get(email);
    if (fails.locked_until && fails.locked_until > Date.now()) {
      const mins = Math.ceil((fails.locked_until - Date.now()) / 60_000);
      return Response.json({ error: "locked", message: `Too many attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` }, { status: 429 });
    }

    const user = await users.get(email);
    // Always run one hash so a missing account takes as long as a wrong password.
    const ok = user ? await verifyPassword(password, user.password_hash) : (await verifyPassword(password, await dummyHash()), false);
    if (!ok) {
      const count = fails.count + 1;
      await users.failures.set(email, count >= MAX_FAILURES ? { count: 0, locked_until: Date.now() + LOCK_MINUTES * 60_000 } : { count });
      return Response.json({ error: "invalid_credentials", message: WRONG }, { status: 401 });
    }

    await users.failures.clear(email);
    await users.update(email, { last_login_at: new Date().toISOString() });
    const company = await companies.get(email);
    const token = await createSessionToken({ email, name: user!.name, role: "owner" });
    const res = Response.json({ ok: true, next: company?.status === "confirmed" ? "/app" : "/onboarding" });
    res.headers.append("Set-Cookie", sessionCookie(token));
    return res;
  } catch (error) {
    return failure(error);
  }
}

async function tour(req: NextRequest) {
  // Each visitor gets their own copy of the sample company; a returning visitor resumes theirs.
  const tourId = req.cookies.get("vcxo_tour")?.value?.match(/^[a-z0-9]{10}$/)?.[0] ?? crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  const email = `tour-${tourId}@sample.mashura.app`;
  if (!(await companies.get(email))) {
    await companies.save(sampleCompany(email));
    await ledger.seedSample(email);
  }
  const token = await createSessionToken({ email, name: "Guest", role: "owner" }, 1);
  const res = Response.json({ ok: true, next: "/app" });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.headers.append("Set-Cookie", sessionCookie(token, 1));
  res.headers.append("Set-Cookie", `vcxo_tour=${tourId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure}`);
  return res;
}
