"use client";

import { explainError } from "@/lib/api";
import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { LanguageToggle } from "@/lib/i18n";
import { Logo } from "@/components/marketing/site-chrome";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { SignInBackdrop, SignInCards } from "@/components/sign-in-art";

type Mode = "sign-in" | "sign-up";

function PasswordInput({ id, value, onChange, autoComplete }: { id: string; value: string; onChange: (v: string) => void; autoComplete: string }) {
  const [show, setShow] = React.useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? "text" : "password"} autoComplete={autoComplete} value={value} onChange={(e) => onChange(e.target.value)} required className="pe-10" />
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground"
        aria-label={show ? "Hide password" : "Show password"}
      >
        {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export default function SignInPage() {
  return (
    <React.Suspense>
      <SignInScreen />
    </React.Suspense>
  );
}

function SignInScreen() {
  const params = useSearchParams();
  const [mode, setMode] = React.useState<Mode>(params.get("mode") === "sign-up" ? "sign-up" : "sign-in");
  const [name, setName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
    setPassword("");
  };

  const go = (next: string) => {
    const back = new URLSearchParams(window.location.search).get("next");
    // New companies always start at onboarding; returning ones go where they were headed.
    window.location.assign(next === "/onboarding" ? "/onboarding" : back && back.startsWith("/") && !back.startsWith("//") ? back : next);
  };

  const submit = async (e?: React.FormEvent, demo = false) => {
    e?.preventDefault();
    setError(null);
    if (!demo) {
      if (mode === "sign-up" && !name.trim()) return setError("Enter your name.");
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError("Enter a valid email, like name@company.com.");
      if (mode === "sign-up" && password.length < 8) return setError("Use at least 8 characters for your password.");
      if (!password) return setError("Enter your password.");
    }
    setPending(true);
    const url = demo || mode === "sign-in" ? "/api/auth/sign-in" : "/api/auth/sign-up";
    const body = demo ? { demo: true } : mode === "sign-in" ? { email, password } : { name, email, password };
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    if (!res) {
      setError("Couldn't reach the server. Check your internet connection and try again.");
      setPending(false);
      return;
    }
    if (!res.ok) {
      setError(explainError(res.status, await res.json().catch(() => null)));
      setPending(false);
      return;
    }
    go(((await res.json()) as { next: string }).next);
  };

  const signUp = mode === "sign-up";

  return (
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="flex flex-col px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <Logo />
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <Link href="/" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-3.5 rtl:rotate-180" /> Back to site
            </Link>
          </div>
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-12">
          <h1 className="font-display text-3xl font-normal tracking-[-0.01em]">{signUp ? "Create your account" : "Sign in to your board"}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{signUp ? "Set up your company's board in a few minutes." : "Welcome back. Enter your email and password."}</p>

          <div role="tablist" aria-label="Account" className="mt-6 grid grid-cols-2 rounded-lg bg-muted p-1 text-sm">
            {(["sign-in", "sign-up"] as Mode[]).map((m) => (
              <button
                key={m}
                role="tab"
                type="button"
                aria-selected={mode === m}
                onClick={() => switchMode(m)}
                className={cn("rounded-md py-1.5 font-medium transition-colors", mode === m ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
              >
                {m === "sign-in" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {signUp ? (
              <Field label="Your name" htmlFor="name">
                <Input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
            ) : null}
            <Field label="Email" htmlFor="email">
              <Input id="email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            </Field>
            <Field label="Password" htmlFor="password" hint={signUp ? "At least 8 characters." : undefined}>
              <PasswordInput id="password" value={password} onChange={setPassword} autoComplete={signUp ? "new-password" : "current-password"} />
            </Field>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="w-full" disabled={pending}>
              {pending ? <LoaderCircle className="animate-spin" /> : null} {signUp ? "Create account" : "Sign in"}
            </Button>
          </form>

          <p className="mt-4 text-center text-sm text-muted-foreground">
            {signUp ? "Already have an account? " : "New to Mashura? "}
            <button type="button" onClick={() => switchMode(signUp ? "sign-in" : "sign-up")} className="font-medium text-primary hover:underline">
              {signUp ? "Sign in" : "Create an account"}
            </button>
          </p>

          <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
            <span className="h-px flex-1 bg-border" /> or <span className="h-px flex-1 bg-border" />
          </div>
          <Button variant="secondary" className="w-full" onClick={() => submit(undefined, true)} disabled={pending}>
            Explore with a sample company
          </Button>
          <p className="mt-3 text-center text-xs text-muted-foreground">No account needed. You get your own private copy of a sample company.</p>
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
