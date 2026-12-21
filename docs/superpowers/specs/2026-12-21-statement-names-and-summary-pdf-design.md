# Fynora statement names and the Fynora summary PDF

Status: draft for Sid's approval, 2026-12-21. Reviewed by ChatGPT before the branding decision.

## Why

Today every statement is shown by the file name the person uploaded, for example
`Credit%20Card%20Statement.pdf` or a bank's own code-like name. Two statements can look the same,
and the names look untidy. Sid wants Fynora to give every statement its own clean, unique, readable
name, and to put Fynora branding on what people download, so the product feels premium.

## Decisions already made (Sid, 2026-12-21)

1. Fynora names every statement. Inside the app the name does not contain the word Fynora.
2. The name the person gave the file is kept and shown only on the statement's detail page.
3. Every downloaded file name contains Fynora.
4. The bank's PDF is never changed. Branding goes into a separate Fynora summary PDF. (Sid first
   chose a cover page plus a footer on the bank's pages; he changed this after the review, because a
   changed bank statement can be refused as proof by lenders, visa offices or tax offices, breaks a
   digital signature, and re-locking a password-protected PDF is risky.)
5. "Download original" gives the exact uploaded bytes.

## Part 1 — the name shown in the app (web and phone)

Two lines:

- Line 1: `<bank short name> <account type> ••<last 4>`, for example `Axis Credit Card ••1234`.
- Line 2: `<Mon Year> statement`, for example `Nov 2026 statement`. The month is the month of
  the statement's end date, so a 24 Oct – 22 Nov card cycle is November.

Short names (Sid, 2026-12-21: "this is very big name"). The bank short name is the `shortName` in
`BankRegistry` (SBI, PNB, Kotak Mahindra, IDFC FIRST, Bank of Baroda), with a trailing "Bank" dropped
only where the name stays clear: Axis, HDFC, ICICI, Canara, UCO, RBL, DCB, IDBI, Bandhan. It is kept
where dropping it would read as an ordinary word: Indian Bank, Yes Bank, Federal Bank, Union Bank,
Central Bank. This is an explicit field per bank in `BankRegistry`, not a text rule. A bank the person
added themselves uses the short name they gave. Months are three letters.

The full dates stay on the smaller line below, as they are today.

Rules:

- **Worked out by the server each time it is read.** No new column, no migration, no backfill. If
  the account is renamed or the period is corrected, the name follows.
- **Bank name from the bank list**, not the nickname the person gave the account.
- **Account type from the account's product type when known** (checked: `Account.accountType` is only
  SAVINGS, CREDIT_CARD, WALLET or INVESTMENT, and a current or overdraft account is stored as SAVINGS
  with `productType` CURRENT or OVERDRAFT). So: Current, Overdraft when `productType` says so;
  otherwise the label the app already shows for the account type (Savings, Credit Card, Wallet,
  Investment).
- **Line 2 depends on how long the statement is** (proposed 2026-12-21 after Sid asked about three
  December statements for one account, 1–10, 11–20 and 21–31):
  - 28 to 35 days (one month or one card cycle): `Nov 2026 statement`.
  - Shorter than 28 days: the dates themselves, `1–10 Dec 2026`; across a month end,
    `25 Nov – 5 Dec 2026`.
  - Longer than 35 days: the months it covers, `Oct – Dec 2026`; across a year end,
    `Nov 2026 – Jan 2027`.
  So the three December statements read `1–10 Dec 2026`, `11–20 Dec 2026` and `21–31 Dec 2026`. The name depends only on the statement itself, never on the other
  statements, so it never changes when another one is added or deleted. No "(2)".
- **Two statements with exactly the same period** (the same statement uploaded twice) get the same
  name in the app; their downloaded file names are the same too. Handling the
  same statement uploaded twice belongs to the separate duplicate-statement plan.
- **Period not known:** `<bank> <type> ••<last 4>`, then `Uploaded Dec 2026`. The word
  "Uploaded" makes clear this is not the statement period.
- **No last 4 digits on the account:** leave the `••1234` part out.
- **Every statement has an account.** `statement_imports.account_id` is `NOT NULL`, so a saved statement
  always has a bank and account to name it by. A statement still being checked (an import job, not
  yet saved) keeps today's display; this feature names saved statements only.
- **Deleted account:** account deletion is a soft delete (statement history keeps showing the group
  for 7 days), so the bank and last 4 digits are still readable and the name does not change.
- **Long bank names:** shortened on screen with "…", the full name kept for screen readers.
- **Detail page:** adds `Uploaded as: <original name>`.

Where it shows: every place that shows a statement's file name today — Import, statement history,
the statement detail page, the "update your statements" banner, the transaction's source sheet, the
discard sheet, held statements, and the admin portal next to the original name. The server sends
`displayTitle`, `displaySubtitle` and the original `fileName`; clients stop showing `fileName` as
the main line.

### The "%20" names

Traced 2026-12-21: no Fynora upload route adds `%20`. The iPhone share sheet names a file by
`url.lastPathComponent` (already decoded), Android's share and picker by the provider's `DISPLAY_NAME`,
and the web by the browser's `File.name`; the server only strips paths and control characters
(`StatementUpload.safeFileName`). Sid confirmed the Axis file in question was saved from the bank's
statement email, so the file reached Fynora already named `Credit%20Card%20Statement.pdf`.

Decision: no decoding anywhere. The Fynora name is now the main line, which fixes what the screenshot
showed; "Uploaded as" on the detail page shows the name exactly as uploaded, because that is the true
name of the file on the person's device.

## Part 2 — downloaded file names

Short (Sid, 2026-12-21): `Fynora_<bank short name>_<type letter>_<last 4>_<dates>`, spaces in the bank
name become `-`, no extra code. Type letter (Sid, D1): `S` savings, `C` current, `OD` overdraft, `CC` credit
card, `W` wallet, `INV` investment.

| Statement | Original | Summary |
|---|---|---|
| One month | `Fynora_Axis_CC_1234_Nov2026.pdf` | `Fynora_Axis_CC_1234_Nov2026_Summary.pdf` |
| 1–10 Dec | `Fynora_Axis_CC_1234_1-10Dec2026.pdf` | `Fynora_Axis_CC_1234_1-10Dec2026_Summary.pdf` |
| 25 Nov – 5 Dec | `Fynora_Axis_CC_1234_25Nov-5Dec2026.pdf` | … `_Summary.pdf` |
| Oct – Dec | `Fynora_Axis_CC_1234_Oct-Dec2026.pdf` | … `_Summary.pdf` |
| No last 4 | `Fynora_Axis_CC_Nov2026.pdf` | … |
| No period | `Fynora_Axis_CC_1234_Uploaded-Dec2026.pdf` | … |

Two downloads of the same statement get the same name; the phone or computer adds `(1)` itself.
Names use only letters, digits, `-` and `_`, stay under 80 characters, and keep the extension. The
original's bytes are exactly what was uploaded, password lock included.

## Part 3 — the Fynora summary PDF

A new download, built by the server from the transactions Fynora already holds for that statement.
It never opens the bank's file, so it works for password-protected statements without asking for the
password, and for CSV statements.

Contents:

1. **Header:** Fynora logo, "Statement summary", plan badge, the statement's Fynora name, account,
   period, date prepared.
2. **Figures, in two labelled groups so nobody mistakes one for the other:**
   - "As shown on your statement": opening and closing balance (bank account) or total due and due
     date (credit card). A figure the statement did not have shows "Not on statement", never ₹0.
   - "From your transactions in Fynora": money in, money out, number of transactions. These follow
     the person's edits and deletions, so they can differ from the statement's own figures; the
     page says so in one line when they differ.
3. **Where the money went:** top categories with amounts, counted by the same rule the app's Reports
   page uses for spending (transfers between own accounts and card bill payments are not spending).
   Which class holds that rule is confirmed when building, not assumed.
4. **All transactions:** date, description, category, amount; money in and money out styled the way
   the app shows them (expenses in red).
5. **Every page footer:** "Made by Fynora from your statement on <date> · fynora.net · page n of m".
6. **Clear notice on page 1:** "Fynora summary. Made from the transactions in Fynora for the
   statement you uploaded, including any changes you made. Not issued or checked by <bank>. For an
   official statement, use the original file or ask your bank." With no bank known, "your bank".

Figures are the statement's transactions as they are in Fynora at download time, including the
person's own category changes. Deleted transactions are left out.

Built with PDFBox, like the existing invoice (`InvoiceService`), reusing its logo. A real font file is
bundled so `₹` prints; the invoice uses `Rs.` because PDFBox's built-in Helvetica has no `₹`.
Built with Inter (Regular and Bold, SIL Open Font License, licence file bundled beside it), the
typeface the web and phone apps already use. Checked while building: Inter has glyphs for `₹`, `•`
and `–`, and none for Devanagari, so Indian-script text goes through the D2 rule below.

### Look (Sid asked for a more premium PDF, 2026-12-21)

The page takes the apps' own light theme from `frontend/src/index.css`, so it reads as Fynora, not
as a generic report:

- **Colours:** Sid chose "Midnight" from four looks on 2026-12-21 (midnight, Fynora green, classic
  white, warm paper): a near-black top band (`--color-primary-dark`) with white text, over a white
  page using the apps' ink, muted, border and surface tones. Money in is the apps' green, money out
  the apps' red; a ₹0.00 row has no sign and no colour. The bright premium green
  (`--color-premium-fixed`, readable on black) appears only on the plan badge.
- **Type:** Manrope ExtraBold (the web's display face, SIL Open Font License, licence bundled) for the
  statement name and the large figures; Inter for everything else. Manrope's `•` sits wide apart, so
  the masking dots in the name are drawn in Inter Bold. Checked: Manrope has `₹ • – · —`, no Devanagari.
- **Page 1:** the dark band across the top with the logo (ringed in white so it shows on black) and
  "Fynora", "STATEMENT SUMMARY" and the person's plan badge (PLUS or PREMIUM, from their plan; any
  other plan code prints no badge rather than a wrong one), the statement's name large, its subtitle,
  then account, statement period and date prepared. Below it the notice in a rounded panel, then the
  two figure groups. The figures have no boxes (Sid turned down filled and outlined boxes): each
  figure in its own column with a thin divider between columns, under its section caption ("AS SHOWN
  ON YOUR STATEMENT" / "FROM YOUR TRANSACTIONS IN FYNORA"), which says whose figures they are.
  Categories show a bar and their share of spending.
- **Transactions:** rounded column heads, alternate rows lightly shaded, thin rules between rows.
- **Pages 2 onwards:** a slim running header (logo, statement name and subtitle, "STATEMENT
  SUMMARY") and the column heads again.
- Section captions are spaced capitals. Every label is drawn before its value, so copied text and
  screen readers read "Money in ₹1,000.00".

### Plus only (Sid, 2026-12-21)

The summary PDF is a paid feature. New entitlement key `STATEMENT_SUMMARY_PDF`, granted by a new
migration to the `PLUS` and `PREMIUM` plans, the same way `V219` granted `GMAIL_SYNC` to Plus.
The server checks `EntitlementService.hasEntitlement` on the summary endpoint and refuses a Free user
(this check is fail-closed: no row means no access). Statement names, file names and "Download
original" stay free for everyone.

## Download buttons

On statement history (web and phone) and the statement detail page:

- **Download summary** — side by side with Download original, same size. A Free user sees it with a Plus badge; tapping it opens the
  existing upgrade screen (`PremiumFeatureGate` on web, its phone equivalent) instead of downloading.
- **Download original** — for everyone, never hidden behind the Plus button. A short line under it:
  "The exact file you uploaded, unchanged."

## Found in the bug-and-gap review of PR 1 (2026-12-21)

- **A replaced statement.** "Import this one as a replacement?" (StatementImportService.supersede)
  keeps the original in the statement history beside its replacement, with its rows marked
  SUPERSEDED. Both would have carried the same name, and the original's summary would have said
  "No spending on this statement". Now the original's subtitle ends "· Replaced", both its file names
  end "_Replaced" (for example `Fynora_Axis_CC_1234_Nov2026_Replaced.pdf`), and its summary says it
  was replaced and that its transactions no longer count in reports, under "Where the money went"
  and in the notice.
- **A refresh can correct a statement's period** (STATEMENT_PERIOD_START/END facts). The "Update all"
  results now name and date each statement as it is after the refresh, matching the list the person
  returns to.
- **Rate limit.** The summary download is limited to 15 per 10 minutes per address, as statement
  refresh is: each call reads up to 20,000 rows and builds a PDF of up to about 2 MB.
- **More lists name statements.** Settings' saved statement passwords, the admin portal's waiting
  corrections and its learning queue now carry the Fynora name beside the uploaded one (they sent
  only the uploaded name). The data export keeps what is stored, as its statements do.
- **Very large amounts.** Amounts can have 14 digits; the amount columns now widen to fit the widest
  amount instead of running into the category text.
- **Checked and not a problem:** the extension of "Download original" comes from the saved format,
  and the saved format comes from the uploaded name ending in `.pdf`. A PDF without that ending
  cannot be saved: both apps refuse such a file, the server rejects PDF bytes sent as CSV, and
  shortening a long name keeps its extension.

## Rules added after the second review (2026-12-21)

ChatGPT reviewed this design as a hostile tester. These changes are adopted; the facts they rest on
were checked in the code where stated.

- **Day counting:** a statement's length counts both end days (1–10 Dec is 10 days). The month rule
  is therefore 28–35 days counted that way.
- **One-day statement:** `5 Dec 2026`. **Short statement across a year end:** both years,
  `30 Dec 2026 – 3 Jan 2027`.
- **Upload month** (no period) uses India time, so an upload at 11:45 pm on 31 Dec IST says Dec, not Jan.
- **Broken period** (end before start, or more than 400 days): the name says `Uploaded Dec 2026`, as
  if there were no period, and does not build a misleading range.
- **Last 4 digits** are shown only when they are exactly four digits; anything else is left out.
- **Summary only for saved statements.** It is offered on `statement_imports` rows, which exist only
  after a statement is confirmed (checked: `account_id` is `NOT NULL`). Held, failed or in-review
  statements have no summary.
- **Original download keeps its own type:** a CSV downloads as `.csv`, a PDF as `.pdf`, exact bytes.
- **Both downloads** send `Cache-Control: no-store` and `X-Content-Type-Options: nosniff` and stay
  attachments. Checked: today only the admin original view sets `no-store`; the customer download
  does not set it itself (whether Spring Security adds it by default is not established; checked while building).
- **Who may download:** the existing ownership check (`getOwned`) runs first on both downloads, then
  the Plus check on the summary, both before any PDF is built. Built: another person's statement is
  refused with the same 403 "does not belong to you" every statement route gives (not a 404); a
  statement id that does not exist is 404; a Free customer gets 403 `ENTITLEMENT_001`. The summary
  route is `GET /api/v1/statement-imports/{id}/summary`.
- **`%20` names:** fixed where they enter, on the upload route that produces them, once that route is
  traced. Stored names are not decoded by guessing, because `100%20Savings.pdf` can be a real name.
  Old rows are cleaned only if the trace shows which ones came from that route.
- **Custom bank names in file names:** letters and digits kept, everything else becomes `-`; if
  nothing is left, `Bank`. In the app the name is shown as plain text, never as HTML.
- **Transactions in the PDF:** in statement order, ties broken by the statement's own row order; long
  descriptions wrap; amounts never cut off; text is drawn as plain text.
- **Size:** target under 5 seconds for 1,000 transactions on the production server (to be measured,
  not assumed); above 20,000 transactions the summary is refused with a clear message instead of a
  cut-short file (`STATEMENT_SUMMARY_001`, 422), checked by a row count before any row is read.
  Measured on a development Mac, after a profile showed 99% of the time in PDFBox applying the font's
  ligature rules (turned off; the text is Latin only): 1,000 rows in 55-140 ms (about 125 KB with the
  redesign), 20,000 rows in 0.3-0.5 s (1.4-2.1 MB); before, 1.5 s and 27 s. Production is not measured yet; every build logs its row
  count, size and time.
- **Bank list changes** (a bank renamed in the list) change old statements' names too. Accepted: the
  name always reflects the current bank list.
- **Old phone app versions** keep working: `fileName` stays in every response; the new fields are added.

### Not adopted

- Unique names guaranteed by a code. Sid chose short names without a code, plus the account-type
  letter (D1). Two overlapping statements of one account can still share a file name; the device then
  adds `(1)`.
- Admin access to customer summaries: no admin summary endpoint is built.

## Delivery

- **PR 1 — server:** display name, `%20` fix, safe download names, summary PDF endpoint, tests.
- **PR 2 — web:** show the new names, the two download buttons, the detail page line.
- **PR 3 — phone:** the same on iOS and Android; reaches people in the next store build.

## Questions for Sid

1. ~~Is the summary PDF for everyone, or a Plus feature?~~ Plus only (decided 2026-12-21).
2. Transaction descriptions in Hindi or other Indian scripts: see D2.

### Decided after the second review

- **D1 — decided (Sid, 2026-12-21): add the account-type letter** to file names, so an Axis savings
  account and an Axis card ending 1234 save under different names. Two overlapping statements of one
  account can still match; the device then adds `(1)`.
- **D2 — decided (Sid, 2026-12-21): mark it, never drop.** Checked: Fynora uses PDFBox 3.0.8. Its own
  FAQ says 3.0.2+ draws Devanagari and Gujarati (Bengali since 3.0.0) but only partly (no GPOS, so
  vowel-sign placement can be off), and other Indian scripts not at all; the better engine is announced
  for 3.0.9, which is not released (Maven Central's newest is 3.0.8, checked 2026-12-21). Rule: the
  description as the app shows it if the font draws all of it; else the statement's English narration;
  if that also cannot be drawn in full, print what can be drawn and add "(full text in the app)" on
  that row. Letters are never dropped without that mark.
  Found while building: Fynora keeps no separate copy of the bank's narration -- a transaction has one
  `description`, which the person can edit, plus Fynora's `merchant` name. So the order as built is:
  the description; else the merchant name; else the drawable part with the mark. A description too
  long for four lines is cut with "… (full text in the app)".


## Test cases (from the second review, condensed)

Names — expected second line and original file name, Axis card ending 1234:

| Period | Line 2 | File |
|---|---|---|
| 24 Oct – 22 Nov 2026 | Nov 2026 statement | Fynora_Axis_CC_1234_Nov2026.pdf |
| 1–10 Dec 2026 | 1–10 Dec 2026 | Fynora_Axis_CC_1234_1-10Dec2026.pdf |
| 1–27 Nov (27 days) | 1–27 Nov 2026 | Fynora_Axis_CC_1234_1-27Nov2026.pdf |
| 1–28 Nov (28 days) | Nov 2026 statement | Fynora_Axis_CC_1234_Nov2026.pdf |
| 1 Dec – 4 Jan (35 days) | Jan 2027 statement | Fynora_Axis_CC_1234_Jan2027.pdf |
| 1 Dec – 5 Jan (36 days) | Dec 2026 – Jan 2027 | Fynora_Axis_CC_1234_Dec2026-Jan2027.pdf |
| 25 Nov – 5 Dec 2026 | 25 Nov – 5 Dec 2026 | Fynora_Axis_CC_1234_25Nov-5Dec2026.pdf |
| 30 Dec 2026 – 3 Jan 2027 | 30 Dec 2026 – 3 Jan 2027 | Fynora_Axis_CC_1234_30Dec2026-3Jan2027.pdf |
| 1–29 Feb 2028 | Feb 2028 statement | Fynora_Axis_CC_1234_Feb2028.pdf |
| 5 Dec 2026 only | 5 Dec 2026 | Fynora_Axis_CC_1234_5Dec2026.pdf |
| none, uploaded 21 Dec | Uploaded Dec 2026 | Fynora_Axis_CC_1234_Uploaded-Dec2026.pdf |
| end before start | Uploaded Dec 2026 | Fynora_Axis_CC_1234_Uploaded-Dec2026.pdf |
| CSV, Nov | Nov 2026 statement | Fynora_Axis_CC_1234_Nov2026.csv |

Must work: leading zero in last 4 (`••0123`); account nickname change leaves the name alone; bank or
last-4 correction changes it; the same name on web, iPhone and Android; screen readers say "ending
1234"; old phone app still shows `fileName`; Indian Bank / Yes Bank keep "Bank"; Bank of Baroda
becomes `Bank-of-Baroda` in file names.

Must fail safely: last 4 like `12A4` or `12345` (left out); custom bank name with `../`, line
breaks, quotes or HTML (plain text in the app, `-` in file names, no header injection); a real
`100%20Savings.pdf` name not turned into `100 Savings.pdf`; another user's statement id (not found,
no data); Free user calling the summary address directly (refused before any PDF is built); expired
or refunded Plus (follows the live entitlement); empty statement (summary says 0 transactions, with
the reason); missing balances ("Not on statement", never ₹0); description with 100,000 characters
or HTML/formula text (wrapped or cut with a mark, drawn as text); a transaction edited or deleted
while the PDF is built (one consistent read); storage read failure on the original (clear error, never
a cut-short file); 20,001 transactions (clear refusal).

Summary figures, worked example: statement with opening ₹1,000, closing ₹1,300, salary +₹500 and
groceries −₹200. Summary shows statement figures ₹1,000 / ₹1,300 and Fynora figures in ₹500, out ₹200,
2 transactions. After the groceries row is deleted: Fynora figures in ₹500, out ₹0, 1 transaction,
statement figures unchanged, plus the one-line "differs from your statement" note.

## Checks before calling it done

- Names worked out correctly for: card, savings, current account, no last 4, no period, no account,
  three statements in one month (1–10, 11–20, 21–31), 27, 28, 35 and 36 days (the edges of the
  one-month rule), across a month end, across a year end, February, renamed account, deleted
  account.
- `%20` fix checked on the real upload route that produces it, and on names with a real `%`.
- Summary PDF opened and read on Mac Preview, Chrome, iPhone Files and Android; figures match the
  app's numbers for the same statement; `₹` prints; a 1,000-transaction statement builds within the
  time limit.
- Summary endpoint refuses a Free user and serves a Plus, Premium and gifted-Plus user; Free user
  sees the upgrade screen on web and phone.
- Migration version checked against `origin/main` and open PRs before it is added.
- Original download is byte-for-byte the stored file (compared by SHA-256).
- Full server, web and phone test suites, lint and type checks.
