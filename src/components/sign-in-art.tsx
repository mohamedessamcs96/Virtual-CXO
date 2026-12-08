import { MARK } from "@/components/logo";

/**
 * Sign-in illustration: a sample decision card from the product, floating over the logo's majlis
 * arches drawn large. Fixed brand colours (the panel is always deep green, in both themes).
 * Numbers are illustrative and the card is labelled "Sample company".
 */

const INK = "#1B231F";
const MUTED = "#5B635D";

/** Fan chart: median path with a P10–P90 band, plus today's plan as a dashed line. */
function FanChart() {
  const w = 300;
  const h = 96;
  const n = 12;
  const x = (i: number) => (i / (n - 1)) * w;
  const med = Array.from({ length: n }, (_, i) => 70 - i * 4.2 - Math.sin(i / 2) * 2);
  const lo = med.map((v, i) => v + 4 + i * 1.6);
  const hi = med.map((v, i) => v - 4 - i * 1.5);
  const base = Array.from({ length: n }, (_, i) => 70 - i * 1.6);
  const line = (ys: number[]) => ys.map((y, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const band = `${line(hi)} ${lo.map((y, i) => `L${x(n - 1 - i).toFixed(1)} ${lo[n - 1 - i].toFixed(1)}`).join(" ")} Z`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-24 w-full" aria-hidden>
      {[24, 48, 72].map((y) => (
        <line key={y} x1="0" x2={w} y1={y} y2={y} stroke="#E4E1D8" strokeWidth="1" />
      ))}
      <path d={band} fill={MARK.green} opacity="0.12" />
      <path d={line(base)} fill="none" stroke={MUTED} strokeWidth="1.5" strokeDasharray="4 4" />
      <path d={line(med)} fill="none" stroke={MARK.green} strokeWidth="2.25" strokeLinecap="round" />
      <circle cx={x(n - 1)} cy={med[n - 1]} r="3.5" fill={MARK.brass} />
    </svg>
  );
}

function RangeBar() {
  return (
    <div className="space-y-1.5">
      <div className="relative h-2 rounded-full" style={{ background: "#E9E6DD" }}>
        <div className="absolute inset-y-0 rounded-full" style={{ insetInlineStart: "22%", insetInlineEnd: "18%", background: MARK.green, opacity: 0.85 }} />
        <div className="absolute -top-1 h-4 w-0.5 rounded" style={{ insetInlineStart: "54%", background: MARK.brass }} />
      </div>
      <div className="flex justify-between text-[10px]" style={{ color: MUTED }}>
        <span>low +0.6M</span>
        <span>likely +1.4M</span>
        <span>high +2.1M</span>
      </div>
    </div>
  );
}

/** Decorative backdrop: the logo's arches drawn large, plus a soft light. */
export function SignInBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 select-none" aria-hidden>
      <svg viewBox="0 0 32 32" className="absolute -end-[18%] -top-[6%] h-[118%] opacity-[0.16]" preserveAspectRatio="xMidYMin meet">
        <path d={MARK.arches} fill="none" stroke={MARK.cream} strokeWidth="0.12" />
        <path d={MARK.arches} fill="none" stroke={MARK.brass} strokeWidth="0.06" transform="translate(16 16) scale(0.86) translate(-16 -16)" />
        <path d={MARK.finial} fill={MARK.brass} opacity="0.9" />
      </svg>
      <div className="absolute start-[12%] top-[10%] size-[420px] rounded-full blur-3xl" style={{ background: "radial-gradient(circle, rgba(184,137,58,0.22), transparent 70%)" }} />
    </div>
  );
}

/** A sample decision card, with a cash tile tucked under its corner. */
export function SignInCards() {
  return (
    <div className="relative mx-auto w-full max-w-[440px] select-none pb-10" aria-hidden>
      <div className="relative -rotate-[1.5deg] rounded-2xl p-6 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.55)]" style={{ background: MARK.cream, color: INK }}>
        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] font-semibold uppercase tracking-[0.12em]" style={{ color: MUTED }}>
            Board recommendation
          </span>
          <span className="rounded-full px-2 py-0.5 text-[11px] font-medium" style={{ background: "#E2EBE5", color: MARK.green }}>
            Recommended
          </span>
        </div>
        <p className="mt-3 font-display text-[22px] leading-snug">Shift 30% of Meta budget to outbound</p>
        <div className="mt-4 grid grid-cols-2 gap-4 border-y py-3" style={{ borderColor: "#E4E1D8" }}>
          <div>
            <p className="text-[11px]" style={{ color: MUTED }}>Operating profit, 12 mo</p>
            <p className="mt-0.5 text-lg font-semibold" style={{ color: MARK.green }}>+EGP 1.4M</p>
          </div>
          <div>
            <p className="text-[11px]" style={{ color: MUTED }}>Beats today&apos;s plan</p>
            <p className="mt-0.5 text-lg font-semibold">84% of runs</p>
          </div>
        </div>
        <div className="mt-4">
          <FanChart />
          <div className="mt-1 flex items-center gap-4 text-[10px]" style={{ color: MUTED }}>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded" style={{ background: MARK.green }} /> With the decision
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-0 w-4 border-t border-dashed" style={{ borderColor: MUTED }} /> Today&apos;s plan
            </span>
          </div>
        </div>
        <div className="mt-4">
          <RangeBar />
        </div>
        <div className="mt-4 flex items-center justify-between pe-36 text-[10px]" style={{ color: MUTED }}>
          <span>HiGHS · 10,000 simulations</span>
        </div>
      </div>
      <div className="absolute -end-5 bottom-0 w-44 rotate-[3deg] rounded-xl p-4 shadow-2xl" style={{ background: "#FBFAF6", color: INK }}>
        <p className="text-[11px] font-medium" style={{ color: MUTED }}>Cash cover</p>
        <p className="mt-0.5 font-display text-2xl">4.2 mo</p>
        <p className="mt-0.5 text-[11px]" style={{ color: MARK.green }}>Above the 3-month floor</p>
      </div>
      <p className="absolute -bottom-6 start-1 text-[11px] text-[#F6F4EE]/60">Sample company</p>
    </div>
  );
}
