import type { Metadata } from "next";
import { ConceptsGuide } from "@/components/flow/concepts-guide";

export const metadata: Metadata = {
  title: "Business concepts, explained",
  description: "Revenue, margin, cash flow, runway, CAC, break-even, price elasticity and more: what each means, a worked example, and where you see it in Mashura. In English and Arabic.",
};

export default function ConceptsPage() {
  return <ConceptsGuide />;
}
