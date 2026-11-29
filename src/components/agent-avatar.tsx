import { AGENTS } from "@/lib/agents";
import type { AgentId } from "@/lib/types";
import { cn } from "@/lib/utils";

export function AgentAvatar({ id, size = "md", className, pulse }: { id: AgentId; size?: "sm" | "md" | "lg"; className?: string; pulse?: boolean }) {
  const a = AGENTS[id];
  const Icon = a.icon;
  const dims = size === "sm" ? "size-6 [&_svg]:size-3.5" : size === "lg" ? "size-10 [&_svg]:size-5" : "size-8 [&_svg]:size-4";
  return (
    <span className={cn("relative inline-flex shrink-0 items-center justify-center rounded-lg", a.tone, dims, className)} aria-hidden>
      <Icon />
      {pulse ? <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-card animate-pulse-soft" /> : null}
    </span>
  );
}
