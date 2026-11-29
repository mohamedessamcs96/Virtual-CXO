"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, LoaderCircle, ShieldCheck } from "lucide-react";
import { Logo } from "@/components/marketing/site-chrome";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";

export default function SignInPage() {
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const signIn = async (e?: React.FormEvent, demo = false) => {
    e?.preventDefault();
    setPending(true);
    setError(null);
    const res = await fetch("/api/auth/sign-in", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(demo ? { email: "ceo@demo-company.com", password: "demo-tour" } : { email, password }),
    });
    if (!res.ok) {
      setError((await res.json().catch(() => null))?.message ?? "Sign-in failed. Try again.");
      setPending(false);
      return;
    }
    const next = new URLSearchParams(window.location.search).get("next");
    window.location.assign(next && next.startsWith("/") && !next.startsWith("//") ? next : "/app");
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <Logo />
          <Link href="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-3.5" /> Back to site
          </Link>
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="text-2xl font-semibold tracking-tight">Sign in to your board</h1>
          <p className="mt-1 text-sm text-muted-foreground">Use your work email.</p>
          <form onSubmit={signIn} className="mt-8 space-y-4" noValidate>
            <Field label="Work email" htmlFor="email">
              <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={6} />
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
            Take the product tour with demo data
          </Button>
          <p className="mt-6 text-center text-sm text-muted-foreground">
            New here?{" "}
            <Link href="/book-demo" className="font-medium text-primary hover:underline">
              Book a demo
            </Link>
          </p>
          <p className="mt-8 rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">Demo environment: any email with a password of 6 or more characters opens the sample company.</p>
        </div>
      </div>
      <div className="relative hidden overflow-hidden bg-primary lg:block">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(255,255,255,0.18),transparent_60%)]" aria-hidden />
        <div className="relative flex h-full flex-col justify-end p-12 text-primary-foreground">
          <ShieldCheck className="mb-6 size-8 opacity-90" aria-hidden />
          <p className="max-w-md text-2xl font-semibold leading-snug">“Every figure we show you is traceable to your own data or a stated assumption.”</p>
          <p className="mt-4 max-w-md opacity-80">That&apos;s the standard every decision package is held to before you see it.</p>
        </div>
      </div>
    </div>
  );
}
