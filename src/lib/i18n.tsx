"use client";

/**
 * Language switch (English / Arabic with RTL).
 *
 * The UI is written in English. In Arabic mode a translator walks the DOM and swaps text, placeholders and
 * aria labels using the dictionary in i18n-ar.ts. Numbers keep their Latin digits and are carried through
 * pattern entries ("Cash covers # months"). Anything without an entry stays in English rather than breaking.
 * The original text is remembered per node so switching back is lossless.
 */
import * as React from "react";
import { Direction } from "radix-ui";
import { Languages } from "lucide-react";
import { AR } from "./i18n-ar";

export type Lang = "en" | "ar";

const LangCtx = React.createContext<{ lang: Lang; setLang: (l: Lang) => void }>({ lang: "en", setLang: () => {} });
export const useLang = () => React.useContext(LangCtx);

const NUM = /\d[\d,.]*/g;

/** Translate one string (exact entry, then number-pattern, then " · " segments). Returns null when unknown. */
export function tr(raw: string): string | null {
  const s = raw.trim();
  if (!s || !/[A-Za-z]/.test(s)) return null;
  const out = trRaw(s);
  return out == null ? null : out.replace(ISOLATE, "\u2066$&\u2069");
}

/** Signed numbers and numeric ranges become LTR isolates so "+516", "−3.58" and "10–20" keep their order inside Arabic text. */
const ISOLATE = /(?:[<>\u2264\u2265]\s?)?[+\u2212-]?\d[\d,.]*(?:\s?[\u2013-]\s?\d[\d,.]*)*/g;

function trRaw(s: string): string | null {
  const exact = AR[s];
  if (exact) return exact;
  if (s.startsWith("Evidence: ")) return "الدليل: " + s.slice(10);
  // Sentences assembled from parts: translate each part.
  for (const [en, ar] of PREFIXES) {
    if (!s.startsWith(en)) continue;
    const rest = trRaw(s.slice(en.length));
    // "How …" is only an explainer prefix when the rest is known; otherwise it's ordinary text (often the owner's own question).
    if (rest != null) return ar + rest;
    if (en !== "How ") return ar + s.slice(en.length);
  }
  let m = s.match(/^Raised (\w{3} \d+) by the rule: (.+)$/);
  if (m) return `أُثير في ${trRaw(m[1]) ?? m[1]} بقاعدة: ${trRaw(m[2]) ?? trRaw(m[2].charAt(0).toUpperCase() + m[2].slice(1)) ?? m[2]}`;
  m = s.match(/^The leading option starts spending on (.+), which you haven't used yet, so its return is an estimate sized to your company, not evidence\. Start with a small test and the next session will know more\.$/);
  if (m) {
    const names = m[1].split(/, | and /).map((n) => trRaw(n) ?? n);
    return `الخيار الأول يبدأ الإنفاق على ${names.join(" و")}، وهي قنوات لم تستخدمها بعد، لذا عائده تقدير بحجم شركتك وليس دليلًا. ابدأ بتجربة صغيرة وستعرف الجلسة القادمة أكثر.`;
  }
  m = s.match(/^Quantified (\w{3} \d+) by the board's model from your numbers$/);
  if (m) return `قيس في ${trRaw(m[1]) ?? m[1]} بنموذج المجلس من أرقامك`;
  m = s.match(/^This scores "(.+)" against its prediction and tightens next quarter's forecast\.$/);
  if (m) return `هذا يقيّم «${trRaw(m[1]) ?? m[1]}» مقابل توقعه ويُحكم توقعات الربع القادم.`;
  if (s.includes(" Not yet: ")) {
    const [a, b] = s.split(" Not yet: ");
    const ta = trRaw(a) ?? a;
    const tb = trRaw(b.charAt(0).toUpperCase() + b.slice(1)) ?? b;
    if (ta !== a || tb !== b) return `${ta} ليس بعد: ${tb}`;
  }
  if (s.startsWith("Reviewing ")) {
    const rest = s.slice(10);
    const r = trRaw(rest) ?? trRaw(rest[0].toUpperCase() + rest.slice(1));
    if (r) return "مراجعة " + r;
  }
  const nums = s.match(NUM) ?? [];
  if (nums.length) {
    const pat = AR[s.replace(NUM, "#")];
    if (pat) {
      let i = 0;
      return pat.replace(/#/g, () => nums[i++] ?? "");
    }
  }
  if (s.includes(" · ")) {
    const parts = s.split(" · ").map((p) => trRaw(p) ?? p);
    if (parts.some((p, i) => p !== s.split(" · ")[i])) return parts.join(" · ");
  }
  return null;
}

const PREFIXES: [string, string][] = [
  ["Status of: ", "حالة: "],
  ["Owner of: ", "مسؤول: "],
  ["Due date of: ", "موعد: "],
  ["Person doing: ", "المنفّذ: "],
  ["Attribution method for ", "طريقة القياس لـ "],
  ["Column for ", "عمود "],
  ["How ", "كيف يُحسب: "],
];

const ATTRS = ["placeholder", "aria-label", "title", "alt"] as const;
const textOrig = new WeakMap<Node, { en: string; ar: string }>();
const attrOrig = new WeakMap<Element, Record<string, { en: string; ar: string }>>();
const SKIP = new Set(["SCRIPT", "STYLE", "CODE", "PRE", "TEXTAREA", "NOSCRIPT"]);

function translateText(node: Text, toArabic: boolean) {
  const rec = textOrig.get(node);
  const cur = node.nodeValue ?? "";
  if (!toArabic) {
    if (rec && cur === rec.ar) node.nodeValue = rec.en;
    return;
  }
  if (rec && cur === rec.ar) return; // already ours
  const t = tr(cur);
  if (!t) return;
  const lead = cur.match(/^\s*/)![0];
  const trail = cur.match(/\s*$/)![0];
  const ar = lead + t + trail;
  textOrig.set(node, { en: cur, ar });
  node.nodeValue = ar;
}

function translateAttrs(el: Element, toArabic: boolean) {
  const store = attrOrig.get(el) ?? {};
  for (const a of ATTRS) {
    const cur = el.getAttribute(a);
    if (cur == null) continue;
    const rec = store[a];
    if (!toArabic) {
      if (rec && cur === rec.ar) el.setAttribute(a, rec.en);
      continue;
    }
    if (rec && cur === rec.ar) continue;
    const t = tr(cur);
    if (!t) continue;
    store[a] = { en: cur, ar: t };
    el.setAttribute(a, t);
  }
  attrOrig.set(el, store);
}

function walk(root: Node, toArabic: boolean) {
  if (root.nodeType === Node.TEXT_NODE) {
    if (!(root.parentElement && (SKIP.has(root.parentElement.tagName) || root.parentElement.closest("[data-no-translate]")))) translateText(root as Text, toArabic);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  const el = root as Element;
  if (el.closest("[data-no-translate]")) return;
  if (!SKIP.has(el.tagName) || el.tagName === "TEXTAREA") translateAttrs(el, toArabic);
  if (SKIP.has(el.tagName)) return;
  const tw = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let n: Node | null = tw.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) {
      const p = n.parentElement;
      if (p && !SKIP.has(p.tagName) && !p.closest("[data-no-translate]")) translateText(n as Text, toArabic);
    } else if ((!SKIP.has((n as Element).tagName) || (n as Element).tagName === "TEXTAREA") && !(n as Element).closest("[data-no-translate]")) translateAttrs(n as Element, toArabic);
    n = tw.nextNode();
  }
}

export function LangProvider({ initial, children }: { initial: Lang; children: React.ReactNode }) {
  const [lang, setLangState] = React.useState<Lang>(initial);

  const setLang = React.useCallback((l: Lang) => {
    setLangState(l);
    try {
      document.cookie = `lang=${l}; path=/; max-age=31536000; samesite=lax`;
    } catch {}
  }, []);

  React.useEffect(() => {
    const html = document.documentElement;
    html.lang = lang;
    html.dir = lang === "ar" ? "rtl" : "ltr";
    document.title = document.title; // keep
    let raf = 0;
    const pending = new Set<Node>();
    const flush = () => {
      raf = 0;
      pending.forEach((n) => n.isConnected && walk(n, lang === "ar"));
      pending.clear();
    };
    walk(document.body, lang === "ar");
    if (lang !== "ar") return;
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.type === "characterData") pending.add(m.target);
        else if (m.type === "attributes") pending.add(m.target);
        else m.addedNodes.forEach((n) => pending.add(n));
      }
      if (!raf) raf = requestAnimationFrame(flush);
    });
    obs.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] });
    return () => {
      obs.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [lang]);

  return (
    <LangCtx.Provider value={{ lang, setLang }}>
      <Direction.Provider dir={lang === "ar" ? "rtl" : "ltr"}>{children}</Direction.Provider>
    </LangCtx.Provider>
  );
}

/** Button that flips the whole app between English and Arabic. Its own label is never translated. */
export function LanguageToggle({ className }: { className?: string }) {
  const { lang, setLang } = useLang();
  return (
    <button
      type="button"
      data-no-translate
      onClick={() => setLang(lang === "ar" ? "en" : "ar")}
      lang={lang === "ar" ? "en" : "ar"}
      aria-label={lang === "ar" ? "Switch to English" : "التبديل إلى العربية"}
      className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${className ?? ""}`}
    >
      <Languages className="size-4" aria-hidden />
      {lang === "ar" ? "English" : "العربية"}
    </button>
  );
}
