"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, LoaderCircle } from "lucide-react";
import { LanguageToggle } from "@/lib/i18n";
import { Logo } from "@/components/marketing/site-chrome";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { SignInBackdrop, SignInCards } from "@/components/sign-in-art";

export default function SignInPage() {
  const [email, setEmail] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const signIn = async (e?: React.FormEvent, demo = false) => {
    e?.preventDefault();
    setPending(true);
    setError(null);
    const res = await fetch("/api/auth/sign-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(demo ? { demo: true } : { email }),
    });
    if (!res.ok) {
      setError((await res.json().catch(() => null))?.message ?? "Sign-in failed. Try again.");
      setPending(false);
      return;
    }
    const data = (await res.json()) as { next: string };
    const next = new URLSearchParams(window.location.search).get("next");
    // New companies always start at onboarding; returning ones go where they were headed.
    window.location.assign(data.next === "/onboarding" ? "/onboarding" : next && next.startsWith("/") && !next.startsWith("//") ? next : "/app");
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <Link href="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-3.5" /> Back to site
            </Link>
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="font-display text-3xl font-normal tracking-[-0.01em]">Sign in to your board</h1>
          <p className="mt-1 text-sm text-muted-foreground">Enter any email address to continue.</p>
          <form onSubmit={signIn} className="mt-8 space-y-4" noValidate>
            <Field label="Email" htmlFor="email">
              <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? <LoaderCircle className="animate-spin" /> : null} Sign in
            </Button>
          </form>
          <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          <Button variant="secondary" className="w-full" onClick={() => signIn(undefined, true)} disabled={pending}>
            Explore with a sample company
          </Button>
          <p className="mt-6 text-center text-sm text-muted-foreground">
            New here?{" "}
            <Link href="/book-demo" className="font-medium text-primary hover:underline">
              Book a demo
            </Link>
          </p>
          <p className="mt-8 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">Demo environment: sign in with any email address. No password needed.</p>
        </div>
      </div>
      <div className="relative hidden overflow-hidden lg:block" style={{ background: "linear-gradient(160deg, #1d5446 0%, #17463A 45%, #0f3128 100%)" }}>
        <SignInBackdrop />
        <div className="relative flex h-full flex-col gap-10 p-12 text-[#F6F4EE] [@media(max-height:820px)]:gap-6 [@media(max-height:820px)]:py-8">
          <div className="flex min-h-0 flex-1 items-center [@media(max-height:820px)]:[zoom:0.78]">
            <SignInCards />
          </div>
          <span className="block h-px w-12 bg-brass" aria-hidden />
          <p className="-mt-4 max-w-md font-display text-3xl leading-snug [@media(max-height:820px)]:text-2xl">“Every figure we show you is traceable to your own data or a stated assumption.”</p>
          <p className="mt-4 max-w-md opacity-80">That&apos;s the standard every decision package is held to before you see it.</p>
        </div>
      </div>
    </div>
  );
}
