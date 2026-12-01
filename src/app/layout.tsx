import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { cookies } from "next/headers";
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Arabic, Newsreader } from "next/font/google";
import { BRAND } from "@/lib/brand";
import { Providers, THEME_SCRIPT } from "@/components/providers";
import { LangProvider, type Lang } from "@/lib/i18n";
import "./globals.css";

const sans = IBM_Plex_Sans({ variable: "--font-plex-sans", subsets: ["latin"], weight: ["400", "500", "600"] });
const arabic = IBM_Plex_Sans_Arabic({ variable: "--font-plex-arabic", subsets: ["arabic"], weight: ["400", "500", "600"] });
const mono = IBM_Plex_Mono({ variable: "--font-plex-mono", subsets: ["latin"], weight: ["400", "500"] });
const display = Newsreader({ variable: "--font-newsreader", subsets: ["latin"], weight: ["400", "500", "600"], style: ["normal", "italic"] });

export const metadata: Metadata = {
  title: { default: `${BRAND.name} · ${BRAND.tagline}`, template: `%s · ${BRAND.name}` },
  description: "A quantified, auditable executive board for owner-led companies.",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f4ee" },
    { media: "(prefers-color-scheme: dark)", color: "#0e1311" },
  ],
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const lang: Lang = (await cookies()).get("lang")?.value === "ar" ? "ar" : "en";
  return (
    <html lang={lang} dir={lang === "ar" ? "rtl" : "ltr"} suppressHydrationWarning className={`${sans.variable} ${mono.variable} ${display.variable} ${arabic.variable} h-full antialiased`}>
      <body className="min-h-full font-sans">
        {/* Sets the colour theme before first paint, without a script element inside React's tree. */}
        <Script id="theme" strategy="beforeInteractive">
          {THEME_SCRIPT}
        </Script>
        <LangProvider initial={lang}>
          <Providers>{children}</Providers>
        </LangProvider>
      </body>
    </html>
  );
}
