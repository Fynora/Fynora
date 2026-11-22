# Admin dashboard redesign

Status: approved by Sid, 2026-11-22 ("Approve and commit"). Sid left the design to Claude ("you tell what should be
the best for admin"), ruled out a shorter page ("do not make the admin dashboard shorter"), and took
Claude's 8 picks from a list of 13 extra ideas ("Take your 8 picks").

## Why

The admin home (`/`, `admin-portal/src/pages/Dashboard.tsx`) is the first page every admin sees.
Today it:

- **Copies other pages without pointing to them.** The activation funnel and sign-ups by source also
  live on Activation; the system status list and recent imports also live on System Health and
  Diagnostics. The skipped-rows count appears three times on home alone.
- **Disagrees with the newer pages.** "Total users", the funnel, and the today tiles count everyone
  except the bootstrap account (`UserRepository.countByEmailNot`, plain `countByCreatedAtAfter`
  style counts, `countDistinctUsersEverActivated` over all of `statement_imports`), so staff accounts
  are included. Activation and Platform Analytics count customers only (`account_scope = 'USER'`).
  The same label shows two different numbers.
- **Puts customer data on the first page.** Recent imports shows each customer's email and file name.
- **Wastes a query.** `AdminOperationalDashboardService.overview()` reads the latest 8 audit rows on
  every load (`recentActivity`); the page never shows them. Those rows are also served under
  `PLATFORM_STATS_VIEW`, not `AUDIT_VIEW`.
- **Misses work that is waiting.** Unanswered support tickets, failed payments, the merchant-review
  and learning queues, layout review, and statements needing review after a reader update all have
  endpoints but are not on home.

## Goal

An admin opening home learns, in this order: is anyone waiting on us, how is today going, is
Fynora growing, what are customers spending on, and how are imports and the servers doing. Every
band links to the page that goes deeper.

Non-goals: replacing any existing page; new data sources; mobile admin. Anti-goals: a shorter page
(Sid ruled it out); any figure that includes staff where the deeper page does not; any customer
name, email, or file name on home; a merchant or category bought from by fewer than 3 customers.

## The page, top to bottom

Every current section stays. New parts are marked **new**, changed ones **fixed**.

0. **Health banner** (as today): pulse line, overall status, uptime, updated time, refresh, alerts.
   Adds a "System Health →" link.

1. **Waiting on us** (today's "Needs attention", extended). Rows in this order, each shown only when
   its count is above zero and the admin holds the permission its source needs:
   - holds past the 48-hour promise (as today, danger style)
   - background jobs needing attention (as today, danger style)
   - **new** support tickets nobody has picked up: tickets in status `OPEN`
     (`GET /admin/support/tickets?status=OPEN&size=1`, use the page total; `SUPPORT_MANAGE`) →
     Support Tickets. v1 tickets have no reply thread, so "not picked up" is the honest word,
     not "unanswered".
   - **new** payments failed or past due (`GET /admin/subscriptions/health`: `paymentFailedCount`,
     `pastDueCount`; `SUBSCRIPTION_MANAGEMENT_VIEW`) → Subscriptions
   - held statements and held imports (as today)
   - imports with skipped rows, locked accounts, category review, possible duplicates (as today;
     the last two keep no link because no page acts on them)
   - **new: store-review robots.** "3 new accounts look like store-review robots" → Users, filtered
     to those accounts, where a **Mark all internal** button sets the existing internal flag on each
     (one `USER_INTERNAL_ACCOUNT_SET` audit row per account, `USER_UPDATE`). Home shows the count
     only; names and emails stay on Users. See "Store-review robot accounts" below.
   - **new: Assigned to me.** A short line under the list: "On you: 2 holds, 1 ticket", linking to
     Needs a decision and to Support Tickets filtered to `claim=MINE`. Tickets already support
     `claim=MINE`. Holds need the backend to say which rows belong to the signed-in admin (see
     Backend).
   - **new: Work queues strip.** One row of small counts, each a link, each shown only with its
     permission: merchant review outstanding (`/admin/merchant-review/count`, `MERCHANT_REVIEW`),
     learning queue pending and failed (`/admin/learning-queue/summary`, `LEARNING_QUEUE_MANAGE`),
     layout review queue (`/admin/imports/layout-registry/review-queue`, `PLATFORM_DIAGNOSTICS_VIEW` or
     `LAYOUT_REGISTRY_MANAGE`), held
     imports reprocessing (`/admin/held-imports/summary`, `IMPORT_TRIAGE_MANAGE`), statements needing
     review after a reader update (`/admin/statement-refresh/summary`, status `NEEDS_REVIEW`,
     `PLATFORM_DIAGNOSTICS_VIEW`).
   - When nothing at all is waiting: the calm "Nothing needs attention right now." line, as today.

2. **Today vs yesterday** (as today, **fixed**): total users, active today, transactions, imports,
   imports with skipped rows. Customers only, so staff accounts and their imports and transactions
   are not counted.

3. **Growth.**
   - **new** This week vs last week, customers only: new sign-ups; customers whose first-ever import
     happened in the week; imports. "Paying" shows the current active subscription count
     (`activeCount`) with no comparison, because no history of that count exists.
   - **new** Range switch for this band and the chart: 7 days or 30 days. Default 7 days. ("Today"
     was in the first mockup; it is dropped because band 2 already shows today, and a one-day chart
     is a single point.)
   - Platform activity chart (as today) follows the range switch, and **new** shows Activation's
     release markers as vertical lines with their label, so a release's effect is visible.
   - Activation funnel (**fixed**: customers only, so it matches Activation) → Activation.
   - Sign-ups by source (as today) → Activation.

4. **What customers spend on (new).** Top 5 categories and top 5 merchants for the last full month,
   from `GET /admin/analytics/platform` (`PLATFORM_ANALYTICS_VIEW`), which already applies the
   3-customer floor and leaves staff out. Links to Platform Analytics and Merchant Intelligence. Hidden
   without the permission.

5. **Imports and system.**
   - **new** Top import failure reasons this week: failure code, bank, count
     (`GET /admin/imports/analyses/failures/summary?since=…`, `PLATFORM_DIAGNOSTICS_VIEW`) → Import
     Health.
   - **new** A bank changed its statement format: count of drifting layouts and of unknown headers
     seen in more than one layout (`/admin/imports/layouts/drifting`,
     `/admin/imports/layouts/unknown-headers`, `PLATFORM_DIAGNOSTICS_VIEW`) → Layout Intelligence.
   - Recent imports (**fixed**): no customer email and no file name. Shows bank, format, rows
     imported and skipped, and time. System Health keeps its own fuller version.
   - System status list (as today) → System Health.
   - Import success rate and inactive 7+ days (as today).

6. **Team and voice.**
   - **new** Feedback this week by type, counts only (`SUPPORT_MANAGE`) → Feedback.
   - **new** Recent admin actions: the last 8 actions taken by staff accounts, showing who, what, and
     when. Never the customer's name or email. Gated on `AUDIT_VIEW` → Audit Log.
   - Lifetime totals (**fixed**: customers only) and quick actions (as today).

## Store-review robot accounts

Sid, 2026-11-22: sending the app for Google or Apple review creates accounts automatically. A
read-only production check that day (counts only) found 14: every one signed in with Google, has
an email of the form `name.NNNNN@gmail.com`, never verified a phone, has no push device and no
sign-up source, never imported, and was not seen on a second day. The first appeared 2026-10-23.
They inflate total users, sign-ups, and the funnel wherever internal accounts are not skipped.

Sid chose one-click confirm (option A) over marking them automatically at sign-up (B) or counting
only phone-verified sign-ups (C). A person confirms because the email shape alone is not proof: a
real customer can have that kind of address. B would silently drop such a customer from every
count; C would also hide real people who stopped at the phone step, which Activation needs.

**Suspected robot** = `account_scope = 'USER'`, `internal_account = false`, status not deleted,
`sign_in_method = 'GOOGLE'`, `phone_verified = false`, never uploaded a statement (no import, import job or parse attempt), and email matching
`^[a-z]+\.[0-9]{5}@gmail\.com$` (case-insensitive). An account that later verifies a phone or
imports drops out of the list on its own.

Marking is the existing internal flag, so it changes only what admin numbers count; the account
keeps working and an admin can unmark it on the user page. The 14 existing accounts are left for
this row to pick up once it ships, unless Sid marks them by hand first.

## Rules

- Each panel loads on its own query and shows only when the admin holds its permission. A panel the
  admin cannot see is not rendered (no permission error on home). A panel whose request fails shows
  a short "Couldn't load" line in place, and only when it has no data; cached data stays on screen
  during a failed refetch.
- Customers only means `account_scope = 'USER'`, `internal_account = false` (the flag an admin
  sets on a user's page for testers, V279), and status not `PENDING_DELETION` or `DELETED`: the
  definition Activation already uses (`ActivationFunnelService`). It applies to every count on home, including category review and possible
  duplicates.
- "First-ever import" uses the same "ever" rule as the funnel today
  (`countDistinctUsersEverActivated`): a customer counts in the week of their earliest import, even
  if that import was later deleted.
- "Today", "this week", and "last week" use the existing reporting zone
  (`app.platform.reporting-zone`, Asia/Kolkata). A week is the last 7 days including today,
  compared with the 7 days before it.
- No customer name, email, file name, or free-text answer anywhere on home.
- The notification bell keeps sharing the overview query; its item list must stay the same as home's
  "Waiting on us" rows that come from the overview.

## Backend changes needed

- **Staff out of the dashboard counts:** total users, active today, transactions, imports, skipped
  rows (today, yesterday, and the trend), funnel, and lifetime totals all restricted to customer
  accounts.
- **Activity trend by range:** accept 7 or 30 days. Today it runs 3 queries per day; 30 days must
  use grouped queries, not 90.
- **Weekly growth figures:** sign-ups, first-ever imports, and imports for this week and last week,
  customers only. Can live on the overview response or a new `/admin/dashboard/growth`.
- **Holds assigned to me:** the decision queue knows each row's assignee
  (`assignedEngineerId` on the held review) but sends only a name. Add a flag or a count for "assigned
  to the signed-in admin".
- **Feedback since a date:** `GET /admin/feedback/breakdown` is all-time; add an optional `since`.
- **Release markers by range:** markers are only served inside the full Activation report. Add a
  light read of markers between two dates (same `PLATFORM_ANALYTICS_VIEW`).
- **Recent admin actions:** `/admin/audit-logs` has no "staff actors only" filter; add one, or a
  dedicated endpoint gated on `AUDIT_VIEW`.
- **Store-review robots:** a count on the overview (`PLATFORM_STATS_VIEW`), a Users-list filter for
  the same rule, and a bulk "mark internal" endpoint taking the listed ids, gated on `USER_UPDATE`,
  that re-checks each id against the rule and the USER scope before setting the flag, and writes
  one audit row per account.
- **Remove `recentActivity` from the overview** once nothing reads it, so audit rows stop being served
  under `PLATFORM_STATS_VIEW`.

## Approaches considered

- **A. To-do first, shorter page.** Waiting-on-us list and four weekly numbers; everything else
  removed and reached by links. Rejected by Sid: the page must not get shorter.
- **B. Same page, cleaned up.** Keep the layout, delete the copies, fix counts. Least work, but the
  page would lose content and the urgent rows would still compete with charts.
- **C. Launchpad.** One card per area with a headline number. Everything is one click away, but
  urgent items do not stand out from routine ones.
- **Chosen: the full-length page in bands** (Sid's "brainstorm more" then "Take your 8 picks" on the
  extras, after the band mockup). It keeps every section, puts waiting work first, fixes the wrong
  counts and the customer data, and adds the 8 extras.

Extras not picked (left out on purpose, Sid can add later): notifications failing to send, learning
jobs failed as a separate row (pending and failed already appear in the work queues strip), why
sign-ups stopped, paying customers by status, and what's live right now (flags, festival icon, next
push campaign).

## Calls Claude made (Sid can change them)

- Band order: waiting on us, today, growth, spending, imports and system, team and voice.
- A waiting ticket means status `OPEN` (not yet picked up). `IN_PROGRESS` is not counted.
- Range switch is 7 or 30 days, not "today" (see band 3).
- Growth defaults to 7 days. "Paying" is shown without a comparison because there is no history.
- Spending snapshot uses the last full month, matching Platform Analytics' default.
- Recent imports on home drops the file name as well as the email, because file names can carry a
  customer's name or account number.
- Suggested delivery in three PRs: (1) staff-out counts, customer data off home, band order, links,
  and the overview audit-row removal; (2) waiting-on-us additions, assigned to me, work queues, and
  the import warnings, and the store-review robots row; (3) growth band with range switch and markers, spending snapshot, feedback,
  and recent admin actions.

## Left to the builder

Component split and file layout, exact copy within the rules above, chart drawing of markers, and
how each new count is batched on the backend.
