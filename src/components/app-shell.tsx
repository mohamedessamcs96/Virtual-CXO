"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BookOpenCheck,
  CalendarDays,
  LogOut,
  FlaskConical,
  LayoutDashboard,
  HeartPulse,
  Lightbulb,
  Menu,
  MessagesSquare,
  Moon,
  Plus,
  Route,
  Settings,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { useCompany, useDataHealth } from "@/lib/api";
import { isGuided } from "@/lib/company";
import { useQuery } from "@tanstack/react-query";
import { Button } from "./ui/button";
import { Kbd } from "./ui/misc";
import { LogoMark } from "./logo";
import { BRAND } from "@/lib/brand";
import { Tooltip } from "./ui/tooltip";
import { useAsk, useTheme } from "./providers";
import { LanguageToggle } from "@/lib/i18n";
import { AskAgentDialog } from "./ask-agent-dialog";

/** Eight items for a customer. Actions live inside the Ledger ("In flight"); demo requests are staff-only. */
const NAV = [
  { href: "/app", label: "Dashboard", icon: LayoutDashboard, hint: "Your numbers, risks and what to decide next" },
  { href: "/app/recommendations", label: "Recommendations", icon: Lightbulb, hint: "What the board would do now, ranked" },
  { href: "/app/decision-room", label: "Decision Room", icon: MessagesSquare, hint: "Convene the board on a question" },
  { href: "/app/plan", label: "Plan", icon: Route, hint: "Annual goal, quarters, months, weeks" },
  { href: "/app/ledger", label: "Decision Ledger", icon: BookOpenCheck, hint: "Decisions in flight and scored" },
  { href: "/app/scenario-lab", label: "Scenario Lab", icon: FlaskConical, hint: "Move levers, see the model respond" },
  { href: "/app/data-health", label: "Data Health", icon: HeartPulse, hint: "Quality gates and what to fix" },
  { href: "/app/settings", label: "Settings", icon: Settings, hint: "Objective, constraints, roster" },
];
/** Advanced tools left out of the menu in guided mode (still reachable, and shown while open). */
const ADVANCED = ["/app/scenario-lab", "/app/data-health"];
const STAFF_NAV = [{ href: "/app/demo-requests", label: "Demo requests", icon: CalendarDays, hint: "Meetings booked from the website (staff only)" }];

function isActive(pathname: string, href: string) {
  return href === "/app" ? pathname === "/app" : pathname.startsWith(href);
}

function NavList({ onNavigate, staff }: { onNavigate?: () => void; staff?: boolean }) {
  const pathname = usePathname();
  const health = useDataHealth();
  const failing = health.data?.gates.filter((g) => g.status === "fail").length ?? 0;
  const guided = isGuided(useCompany().data);
  const items = [...NAV, ...(staff ? STAFF_NAV : [])].filter((n) => !guided || !ADVANCED.includes(n.href) || isActive(pathname, n.href));
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {items.map((n) => {
        const active = isActive(pathname, n.href);
        const Icon = n.icon;
        return (
          <Link
            key={n.href}
            href={n.href}
            onClick={onNavigate}
            aria-current={active ? "page" : undefined}
            className={cn(
              "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              active ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="flex-1">{n.label}</span>
            {n.href === "/app/data-health" && failing > 0 ? (
              <span className="rounded-full bg-danger-soft px-1.5 text-[11px] font-semibold text-danger" aria-label={`${failing} failing gate`}>
                {failing}
              </span>
            ) : null}
          </Link>
        );
      })}
      {guided ? (
        <Link href="/app/settings?tab=region" onClick={onNavigate} className="mt-2 px-3 text-[11px] leading-snug text-muted-foreground hover:text-foreground">
          Guided mode: advanced tools are hidden. Show them in Settings.
        </Link>
      ) : null}
    </nav>
  );
}

function ThemeToggle() {
  const { setTheme } = useTheme();
  return (
    <Tooltip content="Toggle light / dark">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Toggle colour theme"
        onClick={() => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark")}
      >
        <Sun className="dark:hidden" />
        <Moon className="hidden dark:block" />
      </Button>
    </Tooltip>
  );
}

function Brand({ companyName }: { companyName: string }) {
  return (
    <Link href="/app" className="flex items-center gap-2.5 px-1" aria-label={`${BRAND.name} dashboard`}>
      <LogoMark />
      <span className="leading-tight">
        <span className="block font-display text-[17px] font-medium leading-none">{BRAND.name}</span>
        <span className="mt-1 block text-[11px] text-muted-foreground">{companyName}</span>
      </span>
    </Link>
  );
}

function SidebarFooter() {
  return (
    <div className="space-y-3">
      <div className="rounded-lg border bg-muted/50 p-3 text-[11px] leading-relaxed text-muted-foreground">
        <div className="mb-1 flex items-center gap-1.5 font-medium text-foreground">
          <ShieldCheck className="size-3.5 text-success" aria-hidden /> Decision support
        </div>
        Every figure is traceable to your data or a stated assumption. Nothing is committed without your approval. Your data is never used for training.
      </div>
      <Link href="/onboarding" className="block px-1 text-[12px] text-muted-foreground hover:text-foreground">
        Update company numbers →
      </Link>
    </div>
  );
}

function EngineStatus() {
  const { data } = useQuery({ queryKey: ["status"], queryFn: async () => (await (await fetch("/api/v1/status")).json()) as { llm: "live" | "scripted"; model: string | null; scripted_reason?: string | null } });
  if (!data) return null;
  const live = data.llm === "live";
  return (
    <Tooltip content={live ? `Advisors run on ${data.model}. Every number comes from the solver and simulation.` : `Demo mode: advisor text is pre-written because ${data.scripted_reason ?? "no GEMINI_API_KEY is set"}. The solver and simulation are real.`}>
      <span tabIndex={0} className={cn("hidden items-center gap-1.5 rounded-full border px-3 py-1 text-xs md:inline-flex", live ? "text-foreground" : "border-warning/40 bg-warning-soft/50 text-warning")}>
        <span className={cn("size-1.5 rounded-full", live ? "bg-success" : "bg-warning")} aria-hidden />
        {live ? "Live board" : "Demo board"}
      </span>
    </Tooltip>
  );
}

export function AppShell({ children, companyName, staff = false }: { children: React.ReactNode; companyName: string; staff?: boolean }) {
  const firm = useQuery({
    queryKey: ["firm-state"],
    queryFn: async () => {
      const r = await fetch("/api/v1/firm-state");
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as { snapshot_version: string; snapshot_at: string };
    },
    retry: 3,
    retryDelay: 800,
  });
  const snapAt = firm.data?.snapshot_at && !Number.isNaN(Date.parse(firm.data.snapshot_at)) ? firm.data.snapshot_at : null;
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const { openAsk } = useAsk();

  React.useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  return (
    <div className="flex min-h-screen">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:start-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:shadow">
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col justify-between border-e bg-card px-3 py-4 lg:flex">
        <div className="space-y-6">
          <Brand companyName={companyName} />
          <NavList staff={staff} />
        </div>
        <SidebarFooter />
      </aside>

      {/* Mobile drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-slate-950/40" onClick={() => setMobileOpen(false)} />
          <div className="absolute inset-y-0 start-0 flex w-72 flex-col justify-between bg-card px-3 py-4 shadow-xl animate-fade-in">
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <Brand companyName={companyName} />
                <Button variant="ghost" size="icon-sm" aria-label="Close menu" onClick={() => setMobileOpen(false)}>
                  <X />
                </Button>
              </div>
              <NavList staff={staff} onNavigate={() => setMobileOpen(false)} />
            </div>
            <SidebarFooter />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur sm:px-6">
          <Button variant="ghost" size="icon-sm" className="lg:hidden" aria-label="Open menu" onClick={() => setMobileOpen(true)}>
            <Menu />
          </Button>
          {snapAt && firm.data ? (
          <Tooltip content="Every number on screen is computed from this KPI snapshot. Sessions store it for replay.">
            <Link
              href="/app/data-health"
              className="hidden items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs text-muted-foreground hover:text-foreground sm:inline-flex"
            >
              <span className="size-1.5 rounded-full bg-success" aria-hidden />
              <span className="font-mono">{firm.data.snapshot_version}</span>
              <span aria-hidden>·</span>
              <span>updated {fmtDate(snapAt, { month: "short", day: "numeric" })}</span>
            </Link>
          </Tooltip>
          ) : null}
          <EngineStatus />
          <div className="ms-auto flex items-center gap-1.5">
            <Button variant="secondary" size="sm" onClick={() => openAsk()} aria-keyshortcuts="Meta+J">
              <MessagesSquare /> <span className="hidden sm:inline">Ask an advisor</span>
              <span className="hidden items-center gap-0.5 md:inline-flex">
                <Kbd>⌘</Kbd>
                <Kbd>J</Kbd>
              </span>
            </Button>
            <Button size="sm" asChild>
              <Link href="/app/decision-room">
                <Plus /> <span className="hidden sm:inline">New decision</span>
              </Link>
            </Button>
            <LanguageToggle />
            <ThemeToggle />
            <Tooltip content="Sign out">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Sign out"
                onClick={async () => {
                  await fetch("/api/auth/sign-out", { method: "POST" });
                  router.push("/");
                  router.refresh();
                }}
              >
                <LogOut />
              </Button>
            </Tooltip>
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>
      <AskAgentDialog />
    </div>
  );
}
