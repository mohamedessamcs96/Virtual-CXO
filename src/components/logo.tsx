import { cn } from "@/lib/utils";
import { BRAND } from "@/lib/brand";

/**
 * Mashura mark: two pointed arches of a majlis, the room where counsel is given, drawn as an M.
 * The brass diamond is the finial where both arches meet: the decision the counsel arrives at.
 * Brand colours are fixed (not theme tokens) so the mark looks the same everywhere.
 */
export const MARK = {
  green: "#17463A",
  cream: "#F6F4EE",
  brass: "#B8893A",
  arches: "M7 25V15.6C7 11.8 12.1 7.4 12.1 7.4L16 10.6l3.9-3.2C19.9 7.4 25 11.8 25 15.6V25H22V15.8c0-2.2-2.1-4.4-2.1-4.4S17.6 13.4 17.6 15.8V25H14.4V15.8c0-2.4-2.3-4.4-2.3-4.4S10 13.6 10 15.8V25Z",
  finial: "M16 4.6l1.7 2-1.7 2-1.7-2z",
};

export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-8 shrink-0", className)} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <rect width="32" height="32" rx="7.5" fill={MARK.green} />
      <path d={MARK.arches} fill={MARK.cream} />
      <path d={MARK.finial} fill={MARK.brass} />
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
