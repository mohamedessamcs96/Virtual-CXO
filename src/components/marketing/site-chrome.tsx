"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Menu, Moon, Sun, X } from "lucide-react";
import { Wordmark } from "@/components/logo";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { useTheme } from "@/components/providers";
import { LanguageToggle } from "@/lib/i18n";

const LINKS = [
  { href: "/#how", label: "How it works" },
  { href: "/#engine", label: "The engine" },
  { href: "/model", label: "The model" },
  { href: "/flow", label: "The flow" },
  { href: "/flow/concepts", label: "Business concepts" },
  { href: "/#trust", label: "Trust" },
  { href: "/pricing", label: "Pricing" },
];

export function Logo() {
  return (
    <Link href="/" aria-label={`${BRAND.name} home`}>
      <Wordmark />
    </Link>
  );
}

export function SiteNav() {
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();
  const { setTheme } = useTheme();
  return (
    <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Logo />
        <nav aria-label="Main" className="hidden items-center gap-1 md:flex">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              className={cn("rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground", pathname === l.href && "text-foreground")}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-2 md:flex">
          <LanguageToggle />
          <Button variant="ghost" size="icon-sm" aria-label="Toggle colour theme" onClick={() => setTheme(document.documentElement.classList.contains("dark") ? "light" : "dark")}>
            <Sun className="dark:hidden" />
            <Moon className="hidden dark:block" />
          </Button>
          <Button variant="ghost" size="sm" asChild>
            <Link href="/sign-in">Sign in</Link>
          </Button>
          <Button size="sm" asChild>
            <Link href="/book-demo">Book a demo</Link>
          </Button>
        </div>
        <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? <X /> : <Menu />}
        </Button>
      </div>
      {open ? (
        <div className="border-t bg-background px-4 pb-4 md:hidden">
          <LanguageToggle className="mt-2" />
          <nav aria-label="Mobile" className="flex flex-col py-2">
            {LINKS.map((l) => (
              <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-md px-2 py-2.5 text-sm">
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" asChild>
              <Link href="/sign-in">Sign in</Link>
            </Button>
            <Button asChild>
              <Link href="/book-demo">Book a demo</Link>
            </Button>
          </div>
        </div>
      ) : null}
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t bg-card">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-xs text-sm text-muted-foreground">{BRAND.name} ({BRAND.arabic}) means counsel. A quantified, auditable board for owner-led companies. Decision support, not a substitute for your judgment.</p>
        </div>
        {[
          { h: "Product", l: [["How it works", "/#how"], ["The engine", "/#engine"], ["Pricing", "/pricing"], ["Book a demo", "/book-demo"]] },
          { h: "Trust", l: [["Accuracy framework", "/#trust"], ["Security & data", "/#security"], ["FAQ", "/#faq"]] },
          { h: "Account", l: [["Sign in", "/sign-in"], ["Product tour", "/sign-in"]] },
        ].map((c) => (
          <div key={c.h}>
            <p className="mb-3 text-sm font-semibold">{c.h}</p>
            <ul className="space-y-2 text-sm text-muted-foreground">
              {c.l.map(([label, href]) => (
                <li key={label}>
                  <Link href={href} className="hover:text-foreground">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-xs text-muted-foreground sm:px-6">
          <span>© {new Date().getUTCFullYear()} {BRAND.name}. All rights reserved.</span>
          <span>Recommendations are decision support with stated uncertainty. Outcomes depend on execution and markets.</span>
        </div>
      </div>
    </footer>
  );
}
