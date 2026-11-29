"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, CalendarCheck, CalendarDays, Check, Clock, Download, Globe, LoaderCircle, MessagesSquare, Video } from "lucide-react";
import { COMPANY_SIZES, generateSlots, REVENUE_BANDS, ROLES, SALES_TZ } from "@/lib/booking";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/misc";

type Booking = { id: string; slot_utc: string; name: string; email: string; company: string };

function useLocalTz() {
  const [tz, setTz] = React.useState<string | null>(null);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only value, read after mount
    setTz(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);
  return tz;
}

const fmt = (iso: string, tz: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-US", { timeZone: tz, ...o });

export default function BookDemoPage() {
  const tz = useLocalTz();
  const [days, setDays] = React.useState<ReturnType<typeof generateSlots>>([]);
  const [taken, setTaken] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(true);
  const [dayKey, setDayKey] = React.useState<string | null>(null);
  const [slot, setSlot] = React.useState<string | null>(null);
  const [step, setStep] = React.useState<"time" | "details" | "done">("time");
  const [booking, setBooking] = React.useState<Booking | null>(null);

  React.useEffect(() => {
    const all = generateSlots();
    fetch("/api/bookings")
      .then((r) => r.json())
      .then((d: { taken: string[] }) => {
        setDays(all);
        setTaken(new Set(d.taken));
        setDayKey(all.find((x) => x.slots.some((s) => !d.taken.includes(s)))?.key ?? all[0]?.key ?? null);
      })
      .finally(() => setLoading(false));
  }, []);

  const day = days.find((d) => d.key === dayKey);
  const zone = tz ?? SALES_TZ;

  return (
    <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
      <div className="grid gap-10 lg:grid-cols-[360px_minmax(0,1fr)]">
        <aside className="space-y-6">
          <div className="space-y-3">
            <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-brass">Book a demo</p>
            <h1 className="font-display text-4xl font-normal leading-tight tracking-[-0.02em]">See your board work on a real decision</h1>
            <p className="text-muted-foreground">A 30-minute video call with a decision analyst. Bring a question you&apos;re facing; we&apos;ll run a live board session on it.</p>
          </div>
          <ul className="space-y-3 text-sm">
            {[
              { icon: Clock, t: "30 minutes, no slides" },
              { icon: Video, t: "Video call, link sent by email" },
              { icon: MessagesSquare, t: "A live board session on your question" },
              { icon: CalendarCheck, t: "Leave with a sample decision package" },
            ].map(({ icon: I, t }) => (
              <li key={t} className="flex items-center gap-3">
                <span className="flex size-8 items-center justify-center rounded-md border text-brass">
                  <I className="size-4" aria-hidden />
                </span>
                {t}
              </li>
            ))}
          </ul>
          {slot && step !== "time" ? (
            <div className="rounded-xl border bg-card p-4 text-sm">
              <p className="text-xs font-medium text-muted-foreground">Your slot</p>
              <p className="font-semibold">{fmt(slot, zone, { weekday: "long", month: "long", day: "numeric" })}</p>
              <p>
                {fmt(slot, zone, { hour: "numeric", minute: "2-digit" })} to {fmt(new Date(new Date(slot).getTime() + 30 * 60_000).toISOString(), zone, { hour: "numeric", minute: "2-digit" })}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">{zone.replace("_", " ")}</p>
            </div>
          ) : null}
        </aside>

        <div className="rounded-md border bg-card shadow-sm">
          <ol className="flex border-b text-sm" aria-label="Booking steps">
            {(["time", "details", "done"] as const).map((s, i) => {
              const idx = ["time", "details", "done"].indexOf(step);
              return (
                <li key={s} aria-current={step === s ? "step" : undefined} className={cn("flex flex-1 items-center gap-2 px-5 py-3.5", i <= idx ? "text-foreground" : "text-muted-foreground")}>
                  <span className={cn("num flex size-5 items-center justify-center rounded-full text-[11px] font-semibold", i < idx ? "bg-success text-white" : i === idx ? "bg-primary text-primary-foreground" : "bg-muted")}>{i < idx ? <Check className="size-3" /> : i + 1}</span>
                  <span className="hidden sm:inline">{["Pick a time", "Your details", "Confirmed"][i]}</span>
                </li>
              );
            })}
          </ol>

          {step === "time" ? (
            <div className="space-y-6 p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-semibold">
                  <CalendarDays className="size-4 text-primary" /> Choose a day
                </h2>
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Globe className="size-3.5" /> Times shown in {zone.replace("_", " ")}
                </span>
              </div>
              {loading ? (
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
                  {Array.from({ length: 7 }).map((_, i) => (
                    <Skeleton key={i} className="h-16 rounded-xl" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 xl:grid-cols-7" role="radiogroup" aria-label="Day">
                  {days.map((d) => {
                    const free = d.slots.filter((s) => !taken.has(s)).length;
                    const active = d.key === dayKey;
                    return (
                      <button
                        key={d.key}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={!free}
                        onClick={() => {
                          setDayKey(d.key);
                          setSlot(null);
                        }}
                        className={cn("rounded-xl border px-2 py-2.5 text-center transition-colors disabled:opacity-40", active ? "border-primary bg-primary-soft" : "hover:bg-muted/60")}
                      >
                        <span className="block text-[11px] uppercase text-muted-foreground">{fmt(d.date.toISOString(), SALES_TZ, { weekday: "short" })}</span>
                        <span className="num block text-lg font-semibold leading-tight">{fmt(d.date.toISOString(), SALES_TZ, { day: "numeric" })}</span>
                        <span className="block text-[11px] text-muted-foreground">{fmt(d.date.toISOString(), SALES_TZ, { month: "short" })}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {day ? (
                <div className="space-y-3">
                  <h2 className="font-semibold">Available times on {fmt(day.date.toISOString(), SALES_TZ, { weekday: "long", month: "long", day: "numeric" })}</h2>
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-5" role="radiogroup" aria-label="Time">
                    {day.slots.map((s) => {
                      const isTaken = taken.has(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          role="radio"
                          aria-checked={slot === s}
                          disabled={isTaken}
                          onClick={() => setSlot(s)}
                          className={cn("num rounded-lg border py-2.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:line-through disabled:opacity-40", slot === s ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary/50")}
                        >
                          {fmt(s, zone, { hour: "numeric", minute: "2-digit" })}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <div className="flex justify-end border-t pt-5">
                <Button size="lg" disabled={!slot} onClick={() => setStep("details")}>
                  Continue
                </Button>
              </div>
            </div>
          ) : step === "details" && slot ? (
            <DetailsForm
              slot={slot}
              tz={zone}
              onBack={() => setStep("time")}
              onTaken={(s) => {
                setTaken((t) => new Set(t).add(s));
                setSlot(null);
                setStep("time");
              }}
              onDone={(b) => {
                setBooking(b);
                setStep("done");
              }}
            />
          ) : booking ? (
            <Confirmation booking={booking} tz={zone} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DetailsForm({ slot, tz, onBack, onDone, onTaken }: { slot: string; tz: string; onBack: () => void; onDone: (b: Booking) => void; onTaken: (slot: string) => void }) {
  const [f, setF] = React.useState({ name: "", email: "", company: "", role: "Owner / CEO", company_size: "", revenue_band: "", decision: "", website: "" });
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [formError, setFormError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const local: Record<string, string> = {};
    if (f.name.trim().length < 2) local.name = "Enter your full name";
    if (!/^\S+@\S+\.\S+$/.test(f.email)) local.email = "Enter a valid email address";
    if (f.company.trim().length < 2) local.company = "Enter your company name";
    if (!f.company_size) local.company_size = "Choose your company size";
    setErrors(local);
    if (Object.keys(local).length) return;
    setPending(true);
    setFormError(null);
    const res = await fetch("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, slot_utc: slot, timezone: tz, revenue_band: f.revenue_band || undefined, decision: f.decision || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    setPending(false);
    if (res.status === 409) return onTaken(slot);
    if (!res.ok) {
      setErrors(data.fields ?? {});
      setFormError(data.message ?? "Please check the highlighted fields.");
      return;
    }
    onDone(data);
  };

  const select = "h-9 w-full rounded-lg border border-input bg-card px-3 text-sm aria-invalid:border-danger";
  return (
    <form onSubmit={submit} className="space-y-5 p-5 sm:p-6" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Full name" htmlFor="name" error={errors.name}>
          <Input id="name" autoComplete="name" value={f.name} onChange={set("name")} aria-invalid={!!errors.name || undefined} />
        </Field>
        <Field label="Work email" htmlFor="email" error={errors.email} hint="We'll send the calendar invite here.">
          <Input id="email" type="email" autoComplete="email" value={f.email} onChange={set("email")} aria-invalid={!!errors.email || undefined} />
        </Field>
        <Field label="Company" htmlFor="company" error={errors.company}>
          <Input id="company" autoComplete="organization" value={f.company} onChange={set("company")} aria-invalid={!!errors.company || undefined} />
        </Field>
        <Field label="Your role" htmlFor="role">
          <select id="role" className={select} value={f.role} onChange={set("role")}>
            {ROLES.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
        <Field label="Company size" htmlFor="size" error={errors.company_size}>
          <select id="size" className={select} value={f.company_size} onChange={set("company_size")} aria-invalid={!!errors.company_size || undefined}>
            <option value="">Choose…</option>
            {COMPANY_SIZES.map((r) => (
              <option key={r} value={r}>
                {r} people
              </option>
            ))}
          </select>
        </Field>
        <Field label="Annual revenue (optional)" htmlFor="rev">
          <select id="rev" className={select} value={f.revenue_band} onChange={set("revenue_band")}>
            <option value="">Prefer not to say</option>
            {REVENUE_BANDS.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="What decision would you like to bring? (optional)" htmlFor="decision" hint="e.g. “Should we hire two sales reps or spend more on ads?” We'll prepare the session around it.">
        <Textarea id="decision" rows={3} value={f.decision} onChange={set("decision")} maxLength={1000} />
      </Field>
      <div aria-hidden className="absolute -left-[9999px]">
        <label>
          Leave empty <input tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} />
        </label>
      </div>
      {formError ? (
        <p role="alert" className="text-sm text-danger">
          {formError}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-3 border-t pt-5">
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft /> Change time
        </Button>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? <LoaderCircle className="animate-spin" /> : null} Confirm booking
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">We use these details only to prepare and run your demo.</p>
    </form>
  );
}

function Confirmation({ booking, tz }: { booking: Booking; tz: string }) {
  const start = new Date(booking.slot_utc);
  const end = new Date(start.getTime() + 30 * 60_000);
  const g = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const gcal = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent("Mashura demo")}&dates=${g(start)}/${g(end)}&details=${encodeURIComponent("30-minute demo. A video link will be emailed before the call.")}`;
  const [cancelled, setCancelled] = React.useState(false);
  return (
    <div className="space-y-6 p-6 sm:p-8">
      <div className="flex items-start gap-4">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-success-soft text-success">
          <Check className="size-6" />
        </span>
        <div>
          <h2 className="text-xl font-semibold">{cancelled ? "Booking cancelled" : `You're booked, ${booking.name.split(" ")[0]}`}</h2>
          <p className="text-muted-foreground">
            {cancelled ? "We've released the slot. You can book another time whenever suits you." : `A confirmation and video link will go to ${booking.email}.`}
          </p>
        </div>
      </div>
      <div className="rounded-xl border bg-muted/40 p-4">
        <p className="font-semibold">{fmt(booking.slot_utc, tz, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}</p>
        <p className="num">
          {fmt(booking.slot_utc, tz, { hour: "numeric", minute: "2-digit" })} to {fmt(end.toISOString(), tz, { hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">Mashura demo for {booking.company}</p>
      </div>
      {!cancelled ? (
        <div className="flex flex-wrap gap-2">
          <Button asChild>
            <a href={`/api/bookings/${booking.id}/ics`}>
              <Download /> Add to calendar (.ics)
            </a>
          </Button>
          <Button variant="secondary" asChild>
            <a href={gcal} target="_blank" rel="noopener noreferrer">
              Add to Google Calendar
            </a>
          </Button>
          <Button
            variant="ghost"
            onClick={async () => {
              await fetch(`/api/bookings/${booking.id}`, { method: "DELETE" });
              setCancelled(true);
            }}
          >
            Cancel booking
          </Button>
        </div>
      ) : (
        <Button asChild>
          <Link href="/book-demo" onClick={() => window.location.reload()}>
            Book another time
          </Link>
        </Button>
      )}
      <div className="border-t pt-5">
        <p className="mb-2 text-sm font-semibold">To get the most from the call</p>
        <ul className="space-y-1.5 text-sm text-muted-foreground">
          <li>• Have one real decision in mind, with a rough sense of the options.</li>
          <li>• If you can, bring last year&apos;s monthly revenue, cost and cash from your accounting export.</li>
          <li>• Meanwhile, you can explore the product tour with sample data.</li>
        </ul>
        <Button variant="link" className="mt-2" asChild>
          <Link href="/sign-in">Open the product tour →</Link>
        </Button>
      </div>
    </div>
  );
}
