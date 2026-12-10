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
  chair: { id: "chair", short: "Chair", name: "Chair", domain: "Frames the question, arbitrates, writes the package", icon: Crown, tone: "bg-primary text-primary-foreground", structural: true },
  cfo: { id: "cfo", short: "CFO", name: "Chief Financial Officer", domain: "Margin, cash, working capital", icon: Landmark, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  cmo: { id: "cmo", short: "CMO", name: "Chief Marketing Officer", domain: "Leads, CAC, channel mix", icon: Megaphone, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  cso: { id: "cso", short: "CSO", name: "Chief Sales Officer", domain: "Pipeline, win rate, coverage", icon: Handshake, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  coo: { id: "coo", short: "COO", name: "Chief Operating Officer", domain: "Capacity, utilization, unit cost", icon: Cog, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  chro: { id: "chro", short: "CHRO", name: "Chief People Officer", domain: "Headcount cost, attrition, ramp", icon: Users, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  ctio: { id: "ctio", short: "CTIO", name: "Chief Technology Officer", domain: "Systems cost, automation", icon: Cpu, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  cpo: { id: "cpo", short: "CPO", name: "Chief Product Officer", domain: "Product mix, roadmap value", icon: Boxes, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  risk: { id: "risk", short: "Risk", name: "Chief Risk Officer", domain: "Concentration, liquidity, stress", icon: ShieldExclamationPoint, tone: "bg-muted text-foreground/75 ring-1 ring-inset ring-border" },
  quant: { id: "quant", short: "Quant", name: "Quant Analyst", domain: "Sole route to forecasts, solver and simulation", icon: Sigma, tone: "bg-primary-soft text-primary", structural: true },
  challenger: { id: "challenger", short: "Challenger", name: "Challenger", domain: "Attacks the weakest assumption", icon: Swords, tone: "bg-brass/15 text-brass", structural: true },
};

export const DOMAIN_AGENTS: AgentId[] = ["cfo", "cmo", "cso", "coo", "chro", "ctio", "cpo", "risk"];

export const TIER_META: Record<Tier, { label: string; hint: string; className: string; dot: string }> = {
  recommended: {
    label: "Recommended",
    hint: "Safe to act on: your data passed every check, the likely range is narrow, and no advisor objected.",
    className: "bg-success-soft text-success ring-success/25",
    dot: "bg-success",
  },
  directional: {
    label: "Best estimate",
    hint: "The best guess the data allows, but the range is wide or the history is short. Treat it as direction, ideally test it first.",
    className: "bg-warning-soft text-warning ring-warning/25",
    dot: "bg-warning",
  },
  needs_input: {
    label: "Needs input",
    hint: "A number is missing or an advisor raised an objection that isn't settled yet. Add the data to get a firm answer.",
    className: "bg-info-soft text-info ring-info/25",
    dot: "bg-info",
  },
  abstain: {
    label: "Abstain",
    hint: "Your data failed a quality check, so the board won't answer until it is fixed.",
    className: "bg-danger-soft text-danger ring-danger/25",
    dot: "bg-danger",
  },
};

export const CLASS_LABEL: Record<DecisionClass, string> = {
  budget_allocation: "Budget allocation",
  headcount: "Headcount & workforce",
  pricing: "Pricing",
  new_location: "New location",
  capacity: "Capacity & operations",
  cash: "Cash & working capital",
  portfolio: "Customer & product portfolio",
  roadmap: "Project & roadmap sequencing",
  risk: "Risk & reserve policy",
};
