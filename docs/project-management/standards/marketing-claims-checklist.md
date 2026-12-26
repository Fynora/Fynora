# Marketing Claims Checklist

Applies to every public-facing surface: the landing page, store listings, the app's own empty
states, screenshots, and anything else a person reads before they trust us with a bank statement.

## Why this exists

Finora asks people to upload their financial records. That trust is the product. A claim that
turns out to be untrue does not cost us a conversion — it costs us the only thing we are selling,
and it is the kind of damage that is cheap to avoid and expensive to repair.

This is not hypothetical. The landing page has already shipped, at various points:

- three invented testimonials with fabricated personas ("Product manager, Bengaluru") under the
  heading "What early users are saying";
- four animated counters presented as live platform metrics (`486,000+ Transactions Processed`)
  that were simply made up;
- "PDF import is on the roadmap" while PDF import was fully built;
- `₹149` and `₹249` price points that nobody had decided on, for tiers with no billing behind them;
- an "Encrypted end to end" badge, when what is true is TLS in transit and bcrypt hashing;
- a newsletter box that thanked you and discarded your address.

Every one of those passed review. None of them was malicious — they were placeholders that
outlived the intention to replace them, or a designer's comp implemented literally. That is the
failure mode this checklist is aimed at.

## The four questions

Ask these of **every sentence** on a public surface. Not every section — every claim.

1. **Is this already implemented?**
2. **If yes, can I point at the implementation?** A file, an endpoint, a migration. "I'm fairly
   sure we do that" is a no.
3. **If not, is it clearly labelled as a future capability?** Labelled where a skimmer will see it,
   not in a footnote. A status badge where the price goes, not a small tag beside a price.
4. **Could a reasonable person read this as promising more than we deliver?** Superlatives and
   comparatives are where this usually goes wrong — "bank-level", "military-grade", "complete",
   "instantly", "guaranteed".

If any answer is unclear, **rewrite the copy**. Softening it is almost always cheap; a page that
says less but is entirely true reads as more confident, not less.

## Specific rules

| Rule | Why |
| --- | --- |
| No testimonials without a real, consenting, attributable person | Fabricated social proof on a financial product is the worst-case version of this failure |
| No customer or employer logos without written permission | Third-party trademarks implying a relationship are a legal exposure, not just a copy problem |
| No usage counters unless queried live from real usage | A hardcoded "12,400 users" is a lie with a number attached |
| No price on a tier that cannot be bought | See `plans.ts` — status goes where the price would go |
| No "encrypted" without naming what and where | We have TLS in transit and bcrypt hashing; say that |
| No form that does not submit anywhere | A mailto that works beats a form that pretends |
| No investment tracking as a plan benefit, and no investment performance figure | Investments are a small free side feature (Product, 2026-09-21): add holdings by hand, see SIP/broker transactions under Investments. There is no market-price feed, NAV or returns calculation, so "Investment insights" or "Investment +12%" claims something that does not exist. `landing-claims.test.tsx` enforces it |
| Unreleased ≠ unmentionable | Advertising a future plan is fine. Implying it is available is not |

## Product facts, and where to verify them

Check these before repeating them; they drift.

| Claim | Source of truth |
| --- | --- |
| Number of banks recognized | `BankRegistry` |
| Statement layout capabilities | Capability Registry in `financial-document-intelligence-principles.md` |
| Default categories | `DefaultCategories` (`backend/src/main/java/com/finora/util/DefaultCategories.java`) |
| Password hashing | `SecurityConfig` (bcrypt, cost 12) |
| Statement file integrity | `ContentAddress` / `StatementStorage` — digest re-derived on read |
| Password-protected PDF support | `ImportController` (`password` request param) |
| What is purchasable | `frontend/src/pages/landing/plans.ts` — the public page shows Free and Plus only; Premium still exists in `PLANS` for the in-app Billing page |
| Native mobile app status | Live on Google Play and on the App Store (India storefront). The evidence and the dates it was checked are in the comment above `everywhere.nativeNote` in `landing-config.ts`. Re-check both stores before changing that wording |
| Gmail sync | Dropped for v1 (owner, 2026-09-21). Not described on any public surface: the landing page, the plans and Help. `landing-claims.test.tsx`, `plans.test.ts` and `Help.test.tsx` enforce it. The privacy policy still describes it, because the in-app connection and the `V219` Plus entitlement still exist; remove that section only once the feature is switched off |
| Bank feed / Account Aggregator | NOT available and not promisable: an FIU must itself be regulated by RBI/SEBI/IRDAI/PFRDA and Fynora is not (Sahamati FAQ; Setu docs). Do not say "coming". Settings still shows a Bank Sync tab. Never claim "no connection to your bank". `landing-claims.test.tsx` enforces it |
| Investments | A small side feature. Not marketed anywhere on the public page |
| Bank names | Allowed on the bank statement pages (`/banks/*`, `frontend/src/pages/bankPages.ts`) for statement formats and download steps, only for banks measured clean on the real corpus, each page with a not-affiliated line (owner decision, 2026-10-31, replacing the 2026-09-21 ban). Bank password rules are never published. The landing page itself still names no bank (`landing-claims.test.tsx`) |
| Self-service account deletion | Exists — `POST /account/delete` in `UserController` |
| Raw transaction export | Not built. Reports CSV and statement download exist |

## The home page film: new wording, reviewed 2026-12-22

The home page (`frontend/src/pages/landing/home/`) reuses the reviewed sentences in
`landing-config.ts`, `plans.ts` and the FAQ whole. The strings below are the ones it added, in
`landing-config.ts` (`home`) and `sampleMonth.ts`. Each was taken through the four questions. Question 3 is "not
a future capability" for every row, so the table leaves it out.

The sample statement, its amounts, the month cards and the sample answers are invented for
illustration. They are labelled "Sample statement" and "Sample answers" on the page, and no figure
on the page is a measurement of the product.

| String | 1. Implemented? | 2. Where | 4. Could it promise more than we deliver? |
| --- | --- | --- | --- |
| "Import a statement" (the one sign-up button label) | Yes | `ImportController`; the Free plan in `plans.ts` | No. The button opens sign-up, exactly as the "Import your first statement" button before it did. One label, `hero.primaryCta`, on the home page and on every bank page |
| "Upload", "Check", "Sort", "See" (step names) | Yes | `ImportController`; `TrustPredicate` and the validators; Ledger and `TransactionExplanationService`; `Dashboard.tsx` and `dashboard/MoneyFlowHero.tsx` | No. Names of four things the product does, in order |
| "Reading line by line" | Yes | `ImportController` stages the rows that were read, and the customer confirms them | No. It describes the sample being read, with no promise of speed or accuracy |
| "One line doesn't add up. Held back." | Yes | `BalanceChainValidator`, `TrustPredicate`, `HeldStatementService` | A risk, handled. The film clears the hold in a second; a real hold is a check by hand that can take up to 48 hours, and it is the statement that waits, not one line. The reviewed card "It holds back what it can't verify", which says exactly that, is shown whole beside this line |
| "Everything matches" | Yes | `BalanceChainValidator`, `StatementTotalsValidator`, the printed-against-read count check in `TrustPredicate` | A risk, handled. "Everything" is the sample's twelve rows and its closing balance, under the "Sample statement" label. The reviewed card beside it says the comparison happens when the statement prints counts or balances |
| "This line was not read" | Yes | A confirmed dropped row is one of the hold conditions in `TrustPredicate` | No. A label on one sample row |
| "Then it sorts the payments." | Yes | Ledger, `TransactionExplanationService` | Rewritten. The first draft said "Then it sorts every payment." That promised more than the product does: a payment Fynora is not sure about waits for the customer to sort (`learning.footnote` says so on the same page, and `StatementImportService` shows such a payment as "Uncategorized"). `landing-config.test.ts` keeps "every payment" out |
| "Rows checked", "Balance so far", "Payments sorted", "Categories found" (counter labels), and the count form "6 of 12" | Yes | The running balance check is `BalanceChainValidator`. The numbers come from `sampleMonth.ts` | No. They count the sample statement |
| "You kept ... of the ... that came in." | Yes | `dashboard/MoneyFlowHero.tsx`, `MoneyFlowBuilder` | No. The two amounts are the sample's, worked out in `sampleMonth.ts` |
| "Press a part of the bar to see its payments." | Yes | The bar on the page is a row of buttons. The product's own bar is `dashboard/FlowBar.tsx`, also a row of buttons | No. An instruction for the page's own bar |
| "The rest", "Kept", "Spent" (bar labels) | Yes | `dashboard/FlowBar.tsx`: largest category first, then the rest, then what was kept | No |
| "Correct it once. It remembers." | Yes | Already reviewed: `learning.title` and `learning.titleLine2`, used as one heading | No change in meaning |
| "Changed by you, once", "Filled in by Fynora" (month card labels) | Yes | `FinancialMemory.tsx` ("Rules learned", "Manual corrections") | No. The reviewed `learning.blurb`, with its exception "unless you change only that one transaction", is shown whole beside the cards |
| "Sample statement", "Sample answers", "Sample answers." | Not a claim | n/a | No. These labels are what keeps the sample from reading as real data |
| The four sample answers and the line under each (`SAMPLE_ANSWERS` in `sampleMonth.ts`) | Yes | The four questions are the reviewed `askFyn.examples`; spending by category is `FynGetSpendByCategoryTool` | A risk, handled. A visitor could take a figure for real output. Every figure is worked out from the sample statement on the same page, sits under "Sample answers", and the reviewed Ask Fyn sentences are shown whole beside them |
| "Simple pricing. GST included." | Yes | Already the heading on today's page (`Pricing.tsx`); `priceIncludesGst` in `plans.ts` | No |
| "Save N%" on the yearly price, "Incl. GST" | Yes | Both are on today's page (`Pricing.tsx`). The percentage is worked out by `yearlySavingsPct` in `plans.ts` from the two prices shown, and "Incl. GST" shows only where the plan sets `priceIncludesGst` | No |
| "Skip", "Skip this part", "Motion on", "Motion off", "Motion" | Yes, from the step that adds the two controls | `frontend/src/pages/landing/home/` | No. Each control does what its label says |
| "Features", "Ask Fyn", "Trust", "Pricing", "FAQ", "Sign in", "Menu", "Main", "Skip to content", "Billing cycle", "Monthly", "Yearly" | Not a claim | n/a | No. Names of the page's own sections and controls |
| "Date", "Details", "Amount", "Balance" (the sample statement's column names, read out by screen readers and not drawn) | Not a claim | n/a | No. Names of the four columns the sample statement shows |
| "Jump to a step", "Ask about your money", "Example questions", "Some of the categories", "Where the money went" (names read out by screen readers) | Yes | The category names shown are in `DefaultCategories`; `sampleMonth.test.ts` checks each one. "Where the money went" is the name the product's own bar carries (`dashboard/FlowBar.tsx`) | No. "Some" is accurate: the strip shows twelve of the built-in names |
| "Get the app" in the header, and "Scan with your phone camera" above its two QR codes (added 2026-12-25) | Yes | Both apps are on their stores (`everywhere.nativeNote`, already reviewed). "Get the app" is the reviewed `footer.appLabel`. The codes and badges are `landing/StoreLinks.tsx`, the same ones the footer shows: the Play code is built from `playStoreLink`, the App Store code encodes `APP_STORE_URL` | No. An instruction for the two codes under it; each code opens the store listing its badge names |
| The link preview picture, `frontend/public/og-image.png` (replaced 2026-12-25) | Yes | A picture of the home page's own first screen: the reviewed headline, the sample statement under its "Sample statement" label, and "PDF and CSV statements from Indian banks and credit cards", which is the reviewed `hero.blurb` cut to its first claim | No. It says nothing the page does not say, and the statement in it carries its "Sample statement" label |

### The features block, added 2026-12-26

The block the "Features" link opens (`home.more` in `landing-config.ts`). Question 3 is "not a
future capability" for every row. Investments are left out because of the rule above, and the year
in review because the web app's menu has no way in to it. Nothing here names a paid-only part:
advanced reports and the merchants card are behind `PremiumFeatureGate` and are not described.

| String | 1. Implemented? | 2. Where | 4. Could it promise more than we deliver? |
| --- | --- | --- | --- |
| "More than a sorted statement." and "Here is what else you can do once your statements are in." | Yes | The seven screens below | No. Neither names a plan or says every feature works from a statement alone: budgets and goals are set by hand, and the sentences under them say so |
| People: "Fynora finds the people in your payments and shows who owes you and whom you owe." | Yes | `pages/People.tsx` ("Owed to you", "You owe", open balances largest first), `lib/people.ts` | No. The People screen's own empty state says the people Fynora finds in payments show up after a statement is imported; the tile promises no count and no accuracy |
| Budgets: "Set a monthly limit for a category. See which are on track and which are heading over." | Yes | `pages/Budgets.tsx`: a monthly limit per category, grouped as over, heading over at this pace, and on track | No |
| Goals: "Set a target, add what you have saved, and see how far along you are." | Yes | `pages/Goals.tsx`: target amount, contributions added by hand, percentage complete | No. "add what you have saved" says the amounts are entered, not found |
| Reports: "Where your money went, one month at a time." | Yes | `pages/Reports.tsx`, whose own heading is "Where your money went", with a month picker | No. The comparison across years and the merchants card are paid and are not mentioned |
| Insights: "One month in a sentence, what is worth a second look, and what is still to go out." | Yes | `pages/Insights.tsx`. The month's sentence comes from fixed rules on the server, and that answer stays where AI is not allowed (insights redesign design, "Headline" and the AI section after it) | No. It does not say "AI", so the AI plan lines the claims test holds back stay held back |
| Trips and events: "Group a trip's payments to see what it cost and who owes you." | Yes | `pages/Events.tsx`, which says the same in its own empty state | No |
| Statement to Excel: "Turn a statement PDF into an Excel or CSV file. Free, and it needs no account." and the link "Open the statement converter" | Yes | `pages/StatementConverter.tsx` at `/bank-statement-to-excel`; `converter/converterContent.ts` says free and no account | A risk, handled. The converter has hourly and daily limits and refuses a file whose amounts do not add up; its own page says both, and the tile promises neither speed nor every file |
| The rows under People and Budgets (`MORE_PEOPLE`, `MORE_BUDGETS` in `sampleMonth.ts`) and "Sample figures." | Not a claim | n/a | No. Invented names and amounts, hidden from screen readers, under a note that says they are a sample. The budget categories are built-in names; `middleSections.test.tsx` checks each |

## What is automated

`frontend/src/pages/landing/landing-claims.test.tsx` renders the real landing page and fails the
build on the patterns above that can be detected mechanically — fabricated social proof, invented
prices on unavailable tiers, banned security superlatives, dead forms.

It cannot check whether a sentence is *true*. That part is the reviewer's job, and the four
questions are the review. The test exists so that the mistakes we have **already made once** cannot
come back silently.

## When to run the checklist

- Any PR touching `frontend/src/pages/landing/**` or public copy
- Before a store submission
- Before any launch announcement
- When a feature ships, check whether a "coming soon" label somewhere is now stale — an
  out-of-date limitation is a claim too, just in the other direction
