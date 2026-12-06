/** EGP formatter shared by the /flow page (server) and its charts (client). Small amounts stay whole. */
export const k = (v: number) => {
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  if (a >= 1e6) return `${s}EGP ${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e5) return `${s}EGP ${Math.round(a / 1e3).toLocaleString("en-US")}K`;
  if (a >= 1e3) return `${s}EGP ${(Math.round(a / 100) * 100).toLocaleString("en-US")}`;
  return `${s}EGP ${Math.round(a).toLocaleString("en-US")}`;
};
