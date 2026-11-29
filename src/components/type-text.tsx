"use client";

import * as React from "react";

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Reveals text progressively, like someone speaking it. Shows instantly when reduced motion is
 * preferred or `instant` is set. Give it a `key` of the text so a new statement restarts it.
 */
export function TypeText({ text, speed = 55, instant, className }: { text: string; speed?: number; instant?: boolean; className?: string }) {
  const [n, setN] = React.useState(() => (instant || reducedMotion() ? text.length : 0));
  React.useEffect(() => {
    if (n >= text.length) return;
    const perFrame = Math.max(1, Math.round(speed / 60));
    let i = n;
    let raf = requestAnimationFrame(function tick() {
      i = Math.min(text.length, i + perFrame);
      setN(i);
      if (i < text.length) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
    // Runs once per mounted statement; the parent remounts via `key` when text changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <span className={className} aria-label={text}>
      <span aria-hidden>{text.slice(0, n)}</span>
      {n < text.length ? <span aria-hidden className="ml-0.5 inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse-soft bg-current" /> : null}
    </span>
  );
}
