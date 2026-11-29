import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { Estimate } from "./types";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const LOCALE = "en-US";

/** EGP 1.42M · EGP 845K · EGP 12,400 */
export function fmtMoney(n: number, opts: { currency?: string; sign?: boolean; precise?: boolean } = {}) {
  const { currency = "EGP", sign = false, precise = false } = opts;
  const abs = Math.abs(n);
  let body: string;
  if (!precise && abs >= 1_000_000) body = `${(abs / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
  else if (!precise && abs >= 10_000) body = `${Math.round(abs / 1_000)}K`;
  else body = Math.round(abs).toLocaleString(LOCALE);
  const s = n < 0 ? "−" : sign && n > 0 ? "+" : "";
  return `${s}${currency} ${body}`;
}

export function fmtPct(n: number, opts: { sign?: boolean; digits?: number } = {}) {
  const { sign = false, digits = 1 } = opts;
  const s = n < 0 ? "−" : sign && n > 0 ? "+" : "";
  return `${s}${Math.abs(n).toFixed(digits)}%`;
}

export function fmtNumber(n: number, digits = 0) {
  return n.toLocaleString(LOCALE, { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

export function fmtValue(n: number, unit: Estimate["unit"] | string, opts: { sign?: boolean } = {}) {
  switch (unit) {
    case "EGP":
      return fmtMoney(n, opts);
    case "%":
      return fmtPct(n, opts);
    case "months":
      return `${opts.sign && n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)} mo`;
    case "ratio":
      return `${n.toFixed(2)}×`;
    default:
      return `${opts.sign && n > 0 ? "+" : ""}${fmtNumber(n)}`;
  }
}

export function fmtDate(iso: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }) {
  return new Date(iso).toLocaleDateString(LOCALE, { timeZone: "UTC", ...opts });
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export function clamp(n: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, n));
}
