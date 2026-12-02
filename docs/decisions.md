# Product decisions

Three decisions the review document said block design work. Each was applied with the option the technical document recommends. They are defaults, not locks: change one by editing the files named under it.

## 1. First vertical: professional services and software agencies

**Applied.** Professional services / agency is the first industry in the list, the sample company, and the default for new tenants. Typical answers (how clients are charged, how long they take to pay, growth stage, seasonality, usual pain points) are offered as a one-tap template for every industry and are marked "typical for your industry" until the CEO confirms or changes them.

**Why.** Retainer billing, 30 to 90 day collection and a small set of levers (reps, ad channels, utilization) match what the quant core models today. The driver tree and the plan's candidate initiatives are built for this shape of business.

**Change it:** `INDUSTRIES` and `INDUSTRY_TEMPLATES` in `src/lib/company.ts`; candidate initiatives in `backend/core/plan/engine.py`.

## 2. Market order: Egypt first, Gulf next

**Applied.** Egypt is the default country and EGP the default currency. Saudi Arabia, the UAE and Jordan, and SAR, AED and USD, are already selectable. Arabic with a right-to-left layout ships now instead of waiting for phase 2, because the country and currency lists already imply the Gulf and Arabic is the buyer's first language.

**Why.** The launch segment in the technical document is Egyptian owner-managed companies (10M to 500M EGP). Shipping Arabic now costs little because the UI strings sit in one dictionary.

**Change it:** default country and currency in `emptyCompany` (`src/lib/company.ts`); Arabic text in `src/lib/i18n-ar.ts`.

## 3. Name: Mashura, مشورة

**Applied.** One Latin spelling, **Mashura**, and one Arabic form, **مشورة** ("counsel"), in `src/lib/brand.ts`. Nothing in the product, the page titles or the deck uses "Mashora". The staging address `mashora-alpha.vercel.app` is the only place the old spelling remains.

**Still to do outside the code:** register a `mashura` domain, point the production Vercel project at it, and keep `mashora` as a redirect. Renaming the Vercel project and domain is an account action; it cannot be done from the repository.

## 4. Who marks an action done, and how: in the product, by a named person

**Applied.** Every step carries an owner role and, optionally, a named person (name and email). Status (not started, in progress, done, blocked) is changed in the product, in the Ledger's "In flight" tab or the Plan's week view. There is no email or WhatsApp confirmation yet.

**Why.** It keeps the schema ready for both later options. The assignee identity already exists on each step, so adding an email or WhatsApp "mark done" link later doesn't change the data model, only adds a channel.

**Change it:** `TrackedAction.assignee` in `src/lib/types.ts`; the step editors in `src/app/app/ledger/page.tsx` and `src/app/app/plan/page.tsx`.

## 5. Internal screens stay internal

Demo requests are visible only to the Mashura team. Set `STAFF_EMAILS` (comma-separated addresses) or `STAFF_DOMAINS` (comma-separated domains) in the environment. Customer accounts get a 404 and never see the menu item.

## Still open

- Accounting connectors: build or partner (Zoho Books, QuickBooks, Odoo, Xero). The intake accepts CSV today; connectors are listed as coming soon.
