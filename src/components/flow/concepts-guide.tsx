"use client";

/**
 * /flow/concepts: the business ideas behind the numbers, for an owner who is not a finance person.
 * Text comes in English and Arabic from src/lib/concepts-guide.ts and is picked by the language switch.
 */
import Link from "next/link";
import { ArrowLeft, ArrowRight, BookOpen, Lightbulb, MapPin, TriangleAlert } from "lucide-react";
import { CONCEPTS, CONCEPT_PARTS, type Concept } from "@/lib/concepts-guide";
import type { L } from "@/lib/models-guide";
import { cn } from "@/lib/utils";
import { useT } from "./models-guide";

const UI = {
  eyebrow: { en: "The flow · Concepts", ar: "المسار · المفاهيم" },
  title: { en: "The business words behind the numbers", ar: "كلمات الأعمال خلف الأرقام" },
  intro: {
    en: "Revenue, margin, cash flow, runway: what each one means, in plain words, with a small example you can redo with a calculator and where you see it in Mashura.",
    ar: "الإيرادات، الهامش، التدفق النقدي، المدة المتاحة: ماذا يعني كل منها بكلمات بسيطة، مع مثال صغير يمكنك إعادة حله بالآلة الحاسبة، وأين تراه في مشورة.",
  },
  back: { en: "Back to the flow", ar: "العودة إلى المسار" },
  howRead: { en: "How to use this page", ar: "كيف تستخدم هذه الصفحة" },
  howReadText: {
    en: "Go in order if the words are new: each part builds on the one before. If you only need one word, use the quick list. All examples use a small shop with round numbers in EGP.",
    ar: "اقرأ بالترتيب إذا كانت الكلمات جديدة عليك: كل جزء يبني على ما قبله. وإذا كنت تحتاج كلمة واحدة فقط، استخدم القائمة السريعة. كل الأمثلة عن محل صغير بأرقام مقرّبة بالجنيه المصري.",
  },
  quick: { en: "Quick list", ar: "القائمة السريعة" },
  part: { en: "Part", ar: "الجزء" },
  contents: { en: "Contents", ar: "المحتويات" },
  concepts: { en: "concepts", ar: "مفاهيم" },
  think: { en: "Think of it like", ar: "فكّر فيه كأنه" },
  formula: { en: "The formula", ar: "المعادلة" },
  example: { en: "Worked example", ar: "مثال محلول" },
  answer: { en: "So", ar: "الخلاصة" },
  where: { en: "Where you see it", ar: "أين تراه" },
  watch: { en: "Watch out", ar: "انتبه" },
  model: { en: "Go deeper", ar: "للتعمق" },
  nextTitle: { en: "Now see them in a real decision", ar: "شاهدها الآن في قرار حقيقي" },
  nextText: { en: "The flow page runs four real questions for one small business: every number there uses the words above.", ar: "صفحة المسار تمرّر أربعة أسئلة حقيقية على نشاط صغير: وكل رقم فيها يستخدم الكلمات أعلاه." },
  open: { en: "Open the flow", ar: "افتح المسار" },
  models: { en: "Every model, explained", ar: "كل نموذج، بشرح مبسّط" },
} satisfies Record<string, L>;

function ConceptCard({ c, n }: { c: Concept; n: number }) {
  const { t, lang } = useT();
  return (
    <article id={c.id} className="scroll-mt-24 space-y-5 rounded-lg border bg-card p-5 sm:p-6">
      <header className="space-y-2">
        <p className="num text-xs font-semibold text-muted-foreground">{String(n).padStart(2, "0")}</p>
        <h3 className="font-display text-2xl leading-tight tracking-[-0.01em]">{t(c.name)}</h3>
        <p className="text-base text-foreground/85">{t(c.plain)}</p>
      </header>

      <div className="flex gap-3 rounded-md bg-brass/10 p-4 text-sm ring-1 ring-inset ring-brass/30">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-brass" aria-hidden />
        <p>
          <span className="font-semibold">{t(UI.think)}: </span>
          {t(c.analogy)}
        </p>
      </div>

      {c.formula && (
        <section className="space-y-2">
          <h4 className="text-sm font-semibold">{t(UI.formula)}</h4>
          <div className={cn("overflow-x-auto whitespace-pre rounded-md bg-muted/60 px-3 py-2 text-sm", lang === "en" && "num")} dir={lang === "ar" ? "rtl" : "ltr"}>
            {t(c.formula)}
          </div>
        </section>
      )}

      <section className="space-y-3 rounded-md border border-primary/25 bg-primary-soft/40 p-4">
        <h4 className="text-sm font-semibold text-primary">{t(UI.example)}</h4>
        <p className="text-sm">{t(c.example.setup)}</p>
        <ul className="space-y-1.5 text-sm">
          {c.example.lines.map((l, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/60" aria-hidden />
              <span>{t(l)}</span>
            </li>
          ))}
        </ul>
        <p className="rounded-md bg-card p-3 text-sm ring-1 ring-inset ring-primary/20">
          <span className="font-semibold text-primary">{t(UI.answer)}: </span>
          {t(c.example.result)}
        </p>
      </section>

      <div className="grid gap-3 text-sm sm:grid-cols-2">
        <div className="flex gap-2.5 rounded-md bg-muted/50 p-3">
          <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            <span className="font-semibold">{t(UI.where)}: </span>
            <span className="text-foreground/85">{t(c.where)}</span>
          </p>
        </div>
        <div className="flex gap-2.5 rounded-md bg-muted/50 p-3">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          <p>
            <span className="font-semibold">{t(UI.watch)}: </span>
            <span className="text-foreground/85">{t(c.watch)}</span>
          </p>
        </div>
      </div>

      {c.model && (
        <Link href={`/flow/models#${c.model.id}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline">
          {t(UI.model)}: {t(c.model.label)}
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      )}
    </article>
  );
}

export function ConceptsGuide() {
  const { t, lang } = useT();
  const number = new Map(CONCEPTS.map((c, i) => [c.id, i + 1]));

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

          <div className="grid gap-4 pt-2 lg:grid-cols-[1fr_1.6fr]">
            <div className="space-y-2 rounded-lg border bg-card p-5">
              <h2 className="flex items-center gap-2 font-medium">
                <BookOpen className="size-4 text-primary" aria-hidden />
                {t(UI.howRead)}
              </h2>
              <p className="text-sm text-muted-foreground">{t(UI.howReadText)}</p>
              <ol className="space-y-1.5 pt-2 text-sm">
                {CONCEPT_PARTS.map((p) => {
                  const first = CONCEPTS.find((c) => c.part === p.n)!;
                  return (
                    <li key={p.n}>
                      <a href={`#${first.id}`} className="group flex items-baseline gap-2 hover:text-primary">
                        <span className="num text-xs font-semibold text-muted-foreground">{p.n}</span>
                        <span className="font-medium group-hover:underline">{t(p.title)}</span>
                        <span className="num text-xs text-muted-foreground">
                          · {CONCEPTS.filter((c) => c.part === p.n).length} {t(UI.concepts)}
                        </span>
                      </a>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="space-y-3 rounded-lg border bg-card p-5">
              <h2 className="font-medium">{t(UI.quick)}</h2>
              <dl className="grid gap-x-6 gap-y-2.5 text-sm sm:grid-cols-2">
                {CONCEPTS.map((c) => (
                  <div key={c.id}>
                    <dt>
                      <a href={`#${c.id}`} className="font-medium text-primary hover:underline">
                        {t(c.name)}
                      </a>
                    </dt>
                    <dd className="line-clamp-2 text-xs text-muted-foreground">{t(c.plain)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-[220px_1fr]">
        <nav aria-label={t(UI.contents)} className="hidden lg:block">
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] space-y-4 overflow-y-auto pe-2 text-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">{t(UI.contents)}</p>
            {CONCEPT_PARTS.map((p) => (
              <div key={p.n} className="space-y-1">
                <p className="flex gap-2 font-medium">
                  <span className="num text-muted-foreground">{p.n}</span>
                  {t(p.title)}
                </p>
                <ul className="space-y-0.5 border-s ps-3">
                  {CONCEPTS.filter((c) => c.part === p.n).map((c) => (
                    <li key={c.id}>
                      <a href={`#${c.id}`} className="block py-0.5 text-muted-foreground hover:text-foreground">
                        {t(c.name)}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </nav>

        <div className="min-w-0 space-y-14">
          {CONCEPT_PARTS.map((p) => (
            <section key={p.n} className="space-y-5">
              <div className="space-y-1 border-b pb-3">
                <p className={cn("text-xs font-semibold text-primary", lang === "en" && "uppercase tracking-[0.14em]")}>
                  {t(UI.part)} <span className="num">{p.n}</span>
                </p>
                <h2 className="font-display text-3xl tracking-[-0.01em]">{t(p.title)}</h2>
                <p className="text-muted-foreground">{t(p.intro)}</p>
              </div>
              {CONCEPTS.filter((c) => c.part === p.n).map((c) => (
                <ConceptCard key={c.id} c={c} n={number.get(c.id)!} />
              ))}
            </section>
          ))}

          <section className="flex flex-col items-start gap-3 rounded-lg border bg-muted/30 p-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-display text-2xl">{t(UI.nextTitle)}</h2>
              <p className="max-w-xl text-sm text-muted-foreground">{t(UI.nextText)}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/flow" className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
                {t(UI.open)}
                <ArrowRight className="size-4" aria-hidden />
              </Link>
              <Link href="/flow/models" className="inline-flex items-center gap-1.5 rounded-md border bg-card px-4 py-2 text-sm font-medium hover:bg-muted">
                {t(UI.models)}
              </Link>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
