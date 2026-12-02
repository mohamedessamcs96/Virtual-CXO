import { notFound } from "next/navigation";
import { getMe } from "@/lib/backend";

/** Demo requests are internal: only the Mashura team sees them, never a customer account. */
export default async function StaffOnly({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me?.staff) notFound();
  return children;
}
