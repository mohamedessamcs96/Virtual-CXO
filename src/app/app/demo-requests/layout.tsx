import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { isStaff, readSession, SESSION_COOKIE } from "@/server/auth";

/** Demo requests are internal: only the Mashura team sees them, never a customer account. */
export default async function StaffOnly({ children }: { children: React.ReactNode }) {
  const s = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!isStaff(s?.email)) notFound();
  return children;
}
