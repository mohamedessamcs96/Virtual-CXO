import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { isStaff, readSession, SESSION_COOKIE } from "@/server/auth";
import { companies } from "@/server/store";

/** The product needs the company's state first: no confirmed state → onboarding. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await readSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session) redirect("/sign-in?next=/app");
  // If storage is unavailable, onboarding shows the setup message instead of a crash page.
  const company = await companies.get(session.email).catch(() => null);
  if (company?.status !== "confirmed") redirect("/onboarding");
  return (
    <AppShell companyName={company.profile.name} staff={isStaff(session.email)}>
      {children}
    </AppShell>
  );
}
