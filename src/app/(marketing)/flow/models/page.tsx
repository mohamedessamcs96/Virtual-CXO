import type { Metadata } from "next";
import { ModelsGuide } from "@/components/flow/models-guide";

export const metadata: Metadata = {
  title: "Every model, explained",
  description: "Each model behind Mashura's numbers: what it answers, how it works, a worked example, and which advisor (CFO, CMO, CSO…) uses it.",
};

export default function ModelsPage() {
  return <ModelsGuide />;
}
