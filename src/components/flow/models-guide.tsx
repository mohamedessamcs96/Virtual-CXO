"use client";

/**
 * /flow/models: a learning guide to every model the engine uses.
 * Text comes in English and Arabic from src/lib/models-guide.ts and is picked by the language switch,
 * so the DOM translator has nothing to do here (Arabic strings are skipped by it).
 */
import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpen, Lightbulb, MapPin, TriangleAlert } from "lucide-react";
import { AGENTS } from "@/lib/agents";
import { useLang } from "@/lib/i18n";
import { MODELS, PARTS, ROLE_AR, type L, type Model } from "@/lib/models-guide";
import type { AgentId } from "@/lib/types";
import { cn } from "@/lib/utils";

const UI = {
  eyebrow: { en: "The flow · Models", ar: "المسار · النماذج" },
  title: { en: "Every model, explained", ar: "كل نموذج، بشرح مبسّط" },
  intro: {
    en: "The board's numbers come from these models, not from the AI. Each one below says what it answers, how it works, a worked example you can check with a calculator, and which advisor uses it.",
    ar: "أرقام المجلس تأتي من هذه النماذج، لا من الذكاء الاصطناعي. كل نموذج أدناه يشرح السؤال الذي يجيب عنه، وكيف يعمل، ومثالًا محلولًا يمكنك التحقق منه بالآلة الحاسبة، وأي مستشار يستخدمه.",
  },
  back: { en: "Back to the flow", ar: "العودة إلى المسار" },
  howRead: { en: "How to learn with this page", ar: "كيف تتعلم بهذه الصفحة" },
  howReadText: {
    en: "Go in order: each part builds on the one before. Read the analogy first, then redo the example by hand. Numbers are in thousands of EGP (K) and kept small and round on purpose.",
    ar: "اقرأ بالترتيب: كل جزء يبني على ما قبله. اقرأ التشبيه أولًا، ثم أعد حل المثال بيدك. الأرقام بآلاف الجنيهات (ألف) ومقصود أن تكون صغيرة ومقرّبة.",
  },
  byAdvisor: { en: "Models by advisor", ar: "النماذج حسب المستشار" },
  byAdvisorText: { en: "Pick a seat at the table to see the models it relies on.", ar: "اختر مقعدًا على الطاولة لترى النماذج التي يعتمد عليها." },
  part: { en: "Part", ar: "الجزء" },
  contents: { en: "Contents", ar: "المحتويات" },
  think: { en: "Think of it like", ar: "فكّر فيه كأنه" },
  how: { en: "How it works", ar: "كيف يعمل" },
  formula: { en: "The formula", ar: "المعادلة" },
  example: { en: "Worked example", ar: "مثال محلول" },
  answer: { en: "Answer", ar: "النتيجة" },
  who: { en: "Who uses it", ar: "من يستخدمه" },
  where: { en: "Where you see it", ar: "أين تراه" },
  limits: { en: "What it can't tell you", ar: "ما لا يستطيع إخبارك به" },
  models: { en: "models", ar: "نماذج" },
  nextTitle: { en: "See them work together", ar: "شاهدها تعمل معًا" },
  nextText: { en: "The flow page runs three real questions through these models, step by step, with the AI's words and the math's numbers side by side.", ar: "صفحة المسار تمرّر ثلاثة أسئلة حقيقية عبر هذه النماذج خطوة بخطوة، مع كلمات الذكاء الاصطناعي وأرقام الرياضيات جنبًا إلى جنب." },
  open: { en: "Open the flow", ar: "افتح المسار" },
} satisfies Record<string, L>;

const SEATS: AgentId[] = ["cfo", "cmo", "cso", "coo", "chro", "risk", "chair", "challenger", "quant"];

/** Signed numbers and ranges stay LTR inside Arabic text ("−15.7", "10–20"), as in the app's translator. */
const ISOLATE = /(?<![A-Za-z^\d.])(?:[<>\u2264\u2265]\s?)?[+\u2212-]?\d(?:[\d,.]*\d)?(?:\s?[\u2013-]\s?\d(?:[\d,.]*\d)?)*/g;

export function useT() {
  const { lang } = useLang();
  return { lang, t: (l: L) => (lang === "ar" ? l.ar.replace(ISOLATE, "\u2066$&\u2069") : l.en) };
}

function roleName(id: AgentId, lang: string) {
  return lang === "ar" ? (ROLE_AR[id] ?? AGENTS[id].short) : AGENTS[id].short;
}

function RoleChip({ id }: { id: AgentId }) {
  const { lang } = useT();
  const A = AGENTS[id];
  const Icon = A.icon;
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground ring-1 ring-inset ring-border">
      <Icon className="size-3.5 text-muted-foreground" aria-hidden />
      {roleName(id, lang)}
    </span>
  );
}

function ModelCard({ m, n }: { m: Model; n: number }) {
  const { t } = useT();
  return (
    <article id={m.id} className="scroll-mt-24 space-y-5 rounded-lg border bg-card p-5 sm:p-6">
      <header className="space-y-2">
        <p className="num text-xs font-semibold text-muted-foreground">{String(n).padStart(2, "0")}</p>
        <h3 className="font-display text-2xl leading-tight tracking-[-0.01em]">{t(m.name)}</h3>
        <p className="text-base text-foreground/85">{t(m.plain)}</p>
      </header>

      <div className="flex gap-3 rounded-md bg-brass/10 p-4 text-sm ring-1 ring-inset ring-brass/30">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
        <p>
          <span className="font-semibold">{t(UI.think)}: </span>
          {t(m.analogy)}
        </p>
      </div>

      <section className="space-y-2">
        <h4 className="text-sm font-semibold">{t(UI.how)}</h4>
        <ol className="space-y-2 text-sm">
          {m.steps.map((s, i) => (
            <li key={i} className="flex gap-3">
              <span className="num flex size-5 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary">{i + 1}</span>
              <span className="text-foreground/85">{t(s)}</span>
            </li>
          ))}
        </ol>
      </section>

      {m.formula && (
        <section className="space-y-2">
          <h4 className="text-sm font-semibold">{t(UI.formula)}</h4>
          <div className="num overflow-x-auto whitespace-pre rounded-md bg-muted/60 px-3 py-2 text-sm" dir="ltr">
            {m.formula}
          </div>
        </section>
      )}

      <section className="space-y-3 rounded-md border border-primary/25 bg-primary-soft/40 p-4">
        <h4 className="text-sm font-semibold text-primary">{t(UI.example)}</h4>
        <p className="text-sm">{t(m.example.setup)}</p>
        <ul className="space-y-1.5 text-sm">
          {m.example.lines.map((l, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden />
              <span>{t(l)}</span>
            </li>
          ))}
        </ul>
        <p className="rounded-md bg-card p-3 text-sm ring-1 ring-inset ring-primary/20">
          <span className="font-semibold text-primary">{t(UI.answer)}: </span>
          {t(m.example.result)}
        </p>
      </section>

      <section className="space-y-2">
        <h4 className="text-sm font-semibold">{t(UI.who)}</h4>
        <ul className="divide-y rounded-md border">
          {m.uses.map((u) => (
            <li key={u.who} className="flex flex-col gap-1.5 px-3 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-3">
              <RoleChip id={u.who} />
              <span className="text-foreground/85">{t(u.why)}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="flex gap-2.5 rounded-md bg-muted/50 p-3">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            <span className="font-semibold">{t(UI.where)}: </span>
            <span className="text-foreground/85">{t(m.where)}</span>
          </p>
        </div>
        <div className="flex gap-2.5 rounded-md bg-muted/50 p-3">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            <span className="font-semibold">{t(UI.limits)}: </span>
            <span className="text-foreground/85">{t(m.limits)}</span>
          </p>
        </div>
      </div>
    </article>
  );
}

export function ModelsGuide() {
  const { t, lang } = useT();
  const number = new Map(MODELS.map((m, i) => [m.id, i + 1]));

  return (
    <div>
      <section className="border-b bg-muted/30">
        <div className="mx-auto max-w-6xl space-y-5 px-4 py-14 sm:px-6">
          <Link href="/flow" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden />
            {t(UI.back)}
          </Link>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t(UI.eyebrow)}</p>
          <h1 className="font-display text-4xl tracking-[-0.02em] sm:text-5xl">{t(UI.title)}</h1>
          <p className="max-w-3xl text-lg text-muted-foreground">{t(UI.intro)}</p>

          <div className="grid gap-4 pt-2 lg:grid-cols-[1fr_1.4fr]">
            <div className="space-y-2 rounded-lg border bg-card p-5">
              <h2 className="flex items-center gap-2 font-medium">
                <BookOpen className="size-4 text-primary" aria-hidden />
                {t(UI.howRead)}
              </h2>
              <p className="text-sm text-muted-foreground">{t(UI.howReadText)}</p>
              <ol className="space-y-1.5 pt-2 text-sm">
                {PARTS.map((p) => {
                  const first = MODELS.find((m) => m.part === p.n)!;
                  return (
                    <li key={p.n}>
                      <a href={`#${first.id}`} className="group flex items-baseline gap-2 hover:text-primary">
                        <span className="num text-xs font-semibold text-muted-foreground">{p.n}</span>
                        <span className="font-medium group-hover:underline">{t(p.title)}</span>
                        <span className="num text-xs text-muted-foreground">
                          · {MODELS.filter((m) => m.part === p.n).length} {t(UI.models)}
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="space-y-3 rounded-lg border bg-card p-5">
              <div>
                <h2 className="font-medium">{t(UI.byAdvisor)}</h2>
                <p className="text-sm text-muted-foreground">{t(UI.byAdvisorText)}</p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {SEATS.map((id) => {
                  const mine = MODELS.filter((m) => m.uses.some((u) => u.who === id));
                  return (
                    <details key={id} className="group rounded-md border px-3 py-2 open:bg-muted/30">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm">
                        <RoleChip id={id} />
                        <span className="num text-xs text-muted-foreground">
                          {mine.length} {t(UI.models)}
                        </span>
                      </summary>
                      <ul className="mt-2 space-y-1 text-sm">
                        {mine.map((m) => (
                          <li key={m.id}>
                            <a href={`#${m.id}`} className="text-primary hover:underline">
                              {t(m.name)}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </details>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[220px_1fr]">
        <nav aria-label={t(UI.contents)} className="hidden lg:block">
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] space-y-4 overflow-y-auto pe-2 text-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t(UI.contents)}</p>
            {PARTS.map((p) => (
              <div key={p.n} className="space-y-1">
                <p className="flex gap-2 font-medium">
                  <span className="num text-muted-foreground">{p.n}</span>
                  {t(p.title)}
                </p>
                <ul className="space-y-0.5 border-s ps-3">
                  {MODELS.filter((m) => m.part === p.n).map((m) => (
                    <li key={m.id}>
                      <a href={`#${m.id}`} className="block py-0.5 text-muted-foreground hover:text-foreground">
                        {t(m.name)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        <div className="min-w-0 space-y-14">
          {PARTS.map((p) => (
            <section key={p.n} className="space-y-5">
              <div className="space-y-1 border-b pb-3">
                <p className={cn("text-xs font-semibold text-primary", lang === "en" && "uppercase tracking-[0.14em]")}>
                  {t(UI.part)} <span className="num">{p.n}</span>
                </p>
                <h2 className="font-display text-3xl tracking-[-0.01em]">{t(p.title)}</h2>
                <p className="text-muted-foreground">{t(p.intro)}</p>
              </div>
              {MODELS.filter((m) => m.part === p.n).map((m) => (
                <ModelCard key={m.id} m={m} n={number.get(m.id)!} />
              ))}
            </section>
          ))}

          <section className="flex flex-col items-start gap-3 rounded-lg border bg-muted/30 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-2xl">{t(UI.nextTitle)}</h2>
              <p className="max-w-xl text-sm text-muted-foreground">{t(UI.nextText)}</p>
            </div>
            <Link href="/flow" className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
              {t(UI.open)}
              <ArrowRight className="size-4" aria-hidden />
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}
