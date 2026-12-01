import { redirect } from "next/navigation";

/** Actions now live inside the Decision Ledger ("In flight"), next to the decisions they belong to. */
export default function ActionsRedirect() {
  redirect("/app/ledger?tab=in-flight");
}
