"use client";

import { TIER_META } from "@/lib/agents";
import type { Tier } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Tooltip } from "./ui/tooltip";

/** Tier badges are always visible, never buried (§12.8). */
export function TierBadge({ tier, size = "sm", className }: { tier: Tier; size?: "sm" | "md"; className?: string }) {
  const m = TIER_META[tier];
  return (
    <Tooltip content={m.hint}>
      <span
        tabIndex={0}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-full font-medium ring-1 ring-inset whitespace-nowrap",
          size === "md" ? "px-2.5 py-1 text-xs" : "px-2 py-0.5 text-[11px]",
          m.className,
          className,
        )}
      >
        <span className={cn("size-1.5 rounded-full", m.dot)} aria-hidden />
        {m.label}
      </span>
    </Tooltip>
  );
}
