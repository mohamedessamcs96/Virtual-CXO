import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { readSession, SESSION_COOKIE } from "@/server/auth";
import { companies } from "@/server/store";

/** The product needs the company's state first: no confirmed state → onboarding. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) redirect("/sign-in?next=/app");
  const company = await companies.get(session.email);
  if (company?.status !== "confirmed") redirect("/onboarding");
  return <AppShell companyName={company.profile.name}>{children}</AppShell>;
}
