"use client";

import * as React from "react";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { X } from "lucide-react";
import { errorText } from "@/lib/api";
import { TooltipProvider } from "./ui/tooltip";
import type { AgentId } from "@/lib/types";

// ---- theme ----------------------------------------------------------------
type Theme = "light" | "dark" | "system";
const ThemeCtx = React.createContext<{ theme: Theme; setTheme: (t: Theme) => void }>({ theme: "system", setTheme: () => {} });
export const useTheme = () => React.useContext(ThemeCtx);

/** Runs before first paint (see Next docs: preventing flash before hydration). */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('vcxo-theme')||'system';var d=t==='dark'||(t==='system'&&matchMedia('(prefers-color-scheme: dark)').matches);document.documentElement.classList.toggle('dark',d);}catch(e){}})()`;

function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = React.useState<Theme>(() => {
    if (typeof window === "undefined") return "system";
    try {
      return (localStorage.getItem("vcxo-theme") as Theme) || "system";
    } catch {
      return "system";
    }
  });

  React.useEffect(() => {
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.classList.toggle("dark", theme === "dark" || (theme === "system" && mq.matches));
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  const setTheme = React.useCallback((t: Theme) => {
    setThemeState(t);
    try {
      localStorage.setItem("vcxo-theme", t);
    } catch {}
  }, []);

  return <ThemeCtx.Provider value={{ theme, setTheme }}>{children}</ThemeCtx.Provider>;
}

// ---- ask-an-agent (global, §12.8: "The CEO can always ask any single agent") ----
const AskCtx = React.createContext<{ open: boolean; agent?: AgentId; openAsk: (agent?: AgentId) => void; setOpen: (o: boolean) => void }>({
  open: false,
  openAsk: () => {},
  setOpen: () => {},
});
export const useAsk = () => React.useContext(AskCtx);

function AskProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const [agent, setAgent] = React.useState<AgentId | undefined>();
  const openAsk = React.useCallback((a?: AgentId) => {
    setAgent(a);
    setOpen(true);
  }, []);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return <AskCtx.Provider value={{ open, agent, openAsk, setOpen }}>{children}</AskCtx.Provider>;
}

// ---- error notices ----------------------------------------------------------
// Every failed request that a screen doesn't explain itself shows here, with the reason in plain words.
type Notice = { id: number; text: string };
let pushNotice: (text: string) => void = () => {};

function Notices() {
  const [list, setList] = React.useState<Notice[]>([]);
  React.useEffect(() => {
    let n = 0;
    pushNotice = (text) =>
      setList((l) => {
        if (l.some((x) => x.text === text)) return l; // the same problem once, not once per request
        const id = ++n;
        setTimeout(() => setList((x) => x.filter((y) => y.id !== id)), 12_000);
        return [...l.slice(-2), { id, text }];
      });
    return () => {
      pushNotice = () => {};
    };
  }, []);
  if (!list.length) return null;
  return (
    <div className="fixed bottom-4 end-4 z-[100] flex w-[min(26rem,calc(100vw-2rem))] flex-col gap-2">
      {list.map((x) => (
        <div key={x.id} role="alert" className="flex items-start gap-3 rounded-lg border border-danger/40 bg-card p-3 text-sm shadow-lg">
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-danger" aria-hidden />
          <p className="flex-1">{x.text}</p>
          <button type="button" aria-label="Dismiss" onClick={() => setList((l) => l.filter((y) => y.id !== x.id))} className="text-muted-foreground hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 } },
        queryCache: new QueryCache({ onError: (e, q) => (q.meta?.inline ? undefined : pushNotice(errorText(e))) }),
        mutationCache: new MutationCache({ onError: (e, _v, _c, m) => (m.options.meta?.inline ? undefined : pushNotice(errorText(e))) }),
      }),
  );
  return (
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <TooltipProvider>
          <AskProvider>{children}</AskProvider>
          <Notices />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
