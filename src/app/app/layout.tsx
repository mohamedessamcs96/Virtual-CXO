import { redirect } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { getMe } from "@/lib/backend";

/** The product needs the company's state first: no confirmed state → onboarding. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me) redirect("/sign-in?next=/app");
  if (me.company?.status !== "confirmed") redirect("/onboarding");
  return (
    <AppShell companyName={me.company.name} staff={me.staff}>
      {children}
    </AppShell>
  );
}
