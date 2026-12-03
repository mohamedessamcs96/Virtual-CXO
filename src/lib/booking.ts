/**
 * Demo scheduling rules, shared by the booking page and the API.
 * Sales team works Sunday to Thursday, 10:00–17:00 Cairo time, 30-minute demos.
 */
export const SALES_TZ = "Africa/Cairo";
export const DEMO_MINUTES = 30;
const WORKDAYS = new Set([0, 1, 2, 3, 4]); // Sun..Thu
const FIRST = { h: 10, m: 0 };
const LAST = { h: 16, m: 30 };
const MIN_NOTICE_MS = 4 * 60 * 60 * 1000;
export const DAYS_AHEAD = 21;

/** Offset in minutes of a timezone at a given instant, e.g. Cairo → +120. */
function tzOffsetMinutes(tz: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(at);
  const name = parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT";
  const m = name.match(/GMT([+-])(\d{1,2})(?::(\d{2}))?/);
  if (!m) return 0;
  return (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** Wall-clock time in the sales timezone → UTC instant. */
function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, tz = SALES_TZ) {
  const guess = new Date(Date.UTC(y, mo, d, h, mi));
  const off = tzOffsetMinutes(tz, guess);
  const first = new Date(guess.getTime() - off * 60_000);
  const off2 = tzOffsetMinutes(tz, first);
  return off2 === off ? first : new Date(guess.getTime() - off2 * 60_000);
}

/** Calendar date (y, m, d) of an instant in the sales timezone. */
function zonedDate(at: Date, tz = SALES_TZ) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" }).formatToParts(at);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { y: Number(get("year")), m: Number(get("month")) - 1, d: Number(get("day")), wd };
}

export type DaySlots = { key: string; date: Date; slots: string[] };

/** All bookable slots (ISO UTC strings) grouped by sales-timezone day. */
export function generateSlots(now = new Date()): DaySlots[] {
  const out: DaySlots[] = [];
  for (let i = 0; i < DAYS_AHEAD; i++) {
    const day = zonedDate(new Date(now.getTime() + i * 86_400_000));
    if (!WORKDAYS.has(day.wd)) continue;
    const slots: string[] = [];
    for (let h = FIRST.h, m = FIRST.m; h < LAST.h || (h === LAST.h && m <= LAST.m); m += DEMO_MINUTES, h += Math.floor(m / 60), m %= 60) {
      const t = zonedToUtc(day.y, day.m, day.d, h, m);
      if (t.getTime() - now.getTime() >= MIN_NOTICE_MS) slots.push(t.toISOString());
    }
    if (slots.length) out.push({ key: `${day.y}-${String(day.m + 1).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`, date: zonedToUtc(day.y, day.m, day.d, 12, 0), slots });
  }
  return out;
}

export function isBookableSlot(iso: string, now = new Date()) {
  return generateSlots(now).some((d) => d.slots.includes(iso));
}

export const COMPANY_SIZES = ["1–9", "10–19", "20–49", "50–99", "100–200", "Over 200"] as const;
export const REVENUE_BANDS = ["Under EGP 3M", "EGP 3M–10M", "EGP 10M–50M", "EGP 50M–150M", "EGP 150M–500M", "Over EGP 500M"] as const;
export const ROLES = ["Owner / CEO", "Managing director", "Finance lead", "Commercial lead", "Operations lead", "Other"] as const;
