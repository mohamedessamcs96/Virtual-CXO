import {
  Boxes,
  Cog,
  Cpu,
  Crown,
  Handshake,
  Landmark,
  Megaphone,
  ShieldExclamationPoint,
  Sigma,
  Swords,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { AgentId, DecisionClass, Tier } from "./types";

export type AgentMeta = {
  id: AgentId;
  short: string;
  name: string;
  domain: string;
  icon: LucideIcon;
  /** Tailwind classes: tinted surface + text, used for avatars and accents. */
  tone: string;
  structural?: boolean;
};

export const AGENTS: Record<AgentId, AgentMeta> = {
  chair: { id: "chair", short: "Chair", name: "Chair", domain: "Frames the question, arbitrates, writes the package", icon: Crown, tone: "bg-slate-200 text-slate-800 dark:bg-slate-700/60 dark:text-slate-100", structural: true },
  cfo: { id: "cfo", short: "CFO", name: "Chief Financial Officer", domain: "Margin, cash, working capital", icon: Landmark, tone: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300" },
  cmo: { id: "cmo", short: "CMO", name: "Chief Marketing Officer", domain: "Leads, CAC, channel mix", icon: Megaphone, tone: "bg-pink-100 text-pink-800 dark:bg-pink-500/15 dark:text-pink-300" },
  cso: { id: "cso", short: "CSO", name: "Chief Sales Officer", domain: "Pipeline, win rate, coverage", icon: Handshake, tone: "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300" },
  coo: { id: "coo", short: "COO", name: "Chief Operating Officer", domain: "Capacity, utilization, unit cost", icon: Cog, tone: "bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-300" },
  chro: { id: "chro", short: "CHRO", name: "Chief People Officer", domain: "Headcount cost, attrition, ramp", icon: Users, tone: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300" },
  ctio: { id: "ctio", short: "CTIO", name: "Chief Technology Officer", domain: "Systems cost, automation", icon: Cpu, tone: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300" },
  cpo: { id: "cpo", short: "CPO", name: "Chief Product Officer", domain: "Product mix, roadmap value", icon: Boxes, tone: "bg-lime-100 text-lime-800 dark:bg-lime-500/15 dark:text-lime-300" },
  risk: { id: "risk", short: "Risk", name: "Chief Risk Officer", domain: "Concentration, liquidity, stress", icon: ShieldExclamationPoint, tone: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300" },
  quant: { id: "quant", short: "Quant", name: "Quant Analyst", domain: "Sole route to forecasts, solver and simulation", icon: Sigma, tone: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300", structural: true },
  challenger: { id: "challenger", short: "Challenger", name: "Challenger", domain: "Attacks the weakest assumption", icon: Swords, tone: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300", structural: true },
};

export const DOMAIN_AGENTS: AgentId[] = ["cfo", "cmo", "cso", "coo", "chro", "ctio", "cpo", "risk"];

export const TIER_META: Record<Tier, { label: string; hint: string; className: string; dot: string }> = {
  recommended: {
    label: "Recommended",
    hint: "Quality gates passed, model rung 2+, tight interval, no unresolved objection.",
    className: "bg-success-soft text-success ring-success/25",
    dot: "bg-success",
  },
  directional: {
    label: "Directional",
    hint: "Short history, wide intervals or weak causal evidence. Options compared, not ranked.",
    className: "bg-warning-soft text-warning ring-warning/25",
    dot: "bg-warning",
  },
  needs_input: {
    label: "Needs input",
    hint: "Required data is missing or the Challenger raised an unresolved objection.",
    className: "bg-info-soft text-info ring-info/25",
    dot: "bg-info",
  },
  abstain: {
    label: "Abstain",
    hint: "Quality gates failed. The board will not answer until the data is fixed.",
    className: "bg-danger-soft text-danger ring-danger/25",
    dot: "bg-danger",
  },
};

export const CLASS_LABEL: Record<DecisionClass, string> = {
  budget_allocation: "Budget allocation",
  headcount: "Headcount & workforce",
  pricing: "Pricing",
  capacity: "Capacity & operations",
  cash: "Cash & working capital",
  portfolio: "Customer & product portfolio",
  roadmap: "Project & roadmap sequencing",
  risk: "Risk & reserve policy",
};
