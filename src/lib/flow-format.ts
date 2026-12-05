/** EGP formatter shared by the /flow page (server) and its charts (client). */
export const k = (v: number) => {
  const a = Math.abs(v);
  const s = v < 0 ? "−" : "";
  if (a >= 1e6) return `${s}EGP ${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${s}EGP ${Math.round(a / 1e3).toLocaleString("en-US")}K`;
  return `${s}EGP ${Math.round(a).toLocaleString("en-US")}`;
};
