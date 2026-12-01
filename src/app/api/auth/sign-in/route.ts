import type { NextRequest } from "next/server";
import * as z from "zod/v4";
import { createSessionToken, SESSION_COOKIE } from "@/server/auth";
import { companies, ledger, StorageUnavailableError } from "@/server/store";
import { sampleCompany } from "@/lib/company";

// Any address that looks like an email is accepted; no password in the demo.
const Input = z.object({ email: z.string().trim().regex(/^[^\s@]+@[^\s@]+$/).optional(), password: z.string().optional(), demo: z.boolean().optional() });

/**
 * Demo sign-in: any email opens the demo tenant as Owner. No password is checked.
 * Replace with Clerk/Auth0 before real customers sign in.
 */
export async function POST(req: NextRequest) {
  const parsed = Input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "invalid", message: "Enter an email address, like name@company.com." }, { status: 400 });
  // The product tour gives every visitor their own copy of the sample company, so one prospect's
  // approvals and edits never show up in another's demo. A returning visitor resumes their copy.
  const tourId = req.cookies.get("vcxo_tour")?.value?.match(/^[a-z0-9]{10}$/)?.[0] ?? crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  const raw = parsed.data.email ?? (parsed.data.demo ? `tour-${tourId}@sample.mashura.app` : null);
  if (!raw) return Response.json({ error: "invalid", message: "Enter an email address, like name@company.com." }, { status: 400 });
  const email = raw.toLowerCase();
  // The product tour opens a ready-made sample company; everyone else starts at onboarding.
  let company;
  try {
    if (parsed.data.demo && !(await companies.get(email))) {
      await companies.save(sampleCompany(email));
      await ledger.seedSample(email);
    }
    company = await companies.get(email);
  } catch (error) {
    console.error("[sign-in] storage failed", error);
    const message = error instanceof StorageUnavailableError ? error.message : "We couldn't reach the database. Try again in a moment.";
    return Response.json({ error: "storage_unavailable", message }, { status: 503 });
  }
  const token = await createSessionToken({ email, name: email.split("@")[0], role: "owner" });
  const res = Response.json({ ok: true, next: company?.status === "confirmed" ? "/app" : "/onboarding" });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.headers.append("Set-Cookie", `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${7 * 86400}${secure}`);
  if (parsed.data.demo && !parsed.data.email) res.headers.append("Set-Cookie", `vcxo_tour=${tourId}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${secure}`);
  return res;
}
