import { cn } from "@/lib/utils";
import { BRAND } from "@/lib/brand";

/**
 * Mashura mark: a round table seen from above. The broken ring is the seats around it,
 * the brass centre is the decision they converge on.
 */
export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8 shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <rect width="32" height="32" rx="7" fill="var(--primary)" />
      <circle cx="16" cy="16" r="9" fill="none" stroke="var(--primary-foreground)" strokeWidth="2.4" strokeDasharray="7.4 2.02" strokeDashoffset="1" strokeLinecap="butt" transform="rotate(-90 16 16)" />
      <circle cx="16" cy="16" r="3.4" fill="var(--brass)" />
    </svg>
  );
}

export function Wordmark({ className, size = "md" }: { className?: string; size?: "sm" | "md" | "lg" }) {
  const text = size === "lg" ? "text-2xl" : size === "sm" ? "text-base" : "text-[19px]";
  const mark = size === "lg" ? "size-10" : size === "sm" ? "size-7" : "size-8";
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className={mark} />
      <span className={cn("font-display font-medium leading-none tracking-[-0.01em]", text)}>{BRAND.name}</span>
    </span>
  );
}
