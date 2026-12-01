# People part 9: all payments with a person — plan

**Goal:** "Show all payments" on the person page opens Transactions narrowed to that person, money sent and received.

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 9.

**Architecture:** One new optional list filter, `personOf=<transaction id>`, beside `payeeOf`. The person page learns which id to send from a new optional `paymentTxnId`. Web and phone reuse the "See all" heading and chip.

## Decisions (mine, from the spec and the code)

- **An id in the URL, not the key.** A key can be a phone number (`vpa:<number>`); `payeeOf` already sends an id for that reason.
- **All payments means what the plain list shows for that person:** both directions, with refunds, transfers and reversals. `payeeOf` leaves those out so "See all 14" holds exactly 14; this button promises no count. Duplicates stay visible and tagged, and the totals already leave them out on both apps.
- **Deleted accounts stay out**, as on the plain list. No live payment: `paymentTxnId` is null and there is no button.
- **Unclear keys list nothing.** A `cut:` or `masked:` key can hold several people.
- **Older server:** it would ignore `personOf` and list everyone, so the button shows only when `paymentTxnId` came back.
- **Joins and "Who is this?" (Part 5) are not built.** The filter reuses the query's `payeeKey`, which payee joins PR 3 already turns into `payeeKeys`, so it follows joins from that change. `txn_person` joins in with Part 5.
- **No migration.**

## Review Focus

- A row of someone else's, a deleted row, or a blank key: an empty list, never everyone.
- Paging by `after` inside the filter, and both sort orders.
- Type, status, search and dates left on from before: cleared on arrival, then narrow the list when the user sets them again.
- The name changes while the list is open (rename, back to the bank's, reload).
- `payeeOf` ("See all 14") stays exactly 14.

## Task 1: server filter

**Files:** `TransactionRepository` (`search`/`searchFromPlace`), `TransactionService.search`, `TransactionDto.FilterRequest`, `TransactionController`; test `QuickSortIT` and a new `PersonPaymentsIT`.

- Query clause: `payeeKey IS NULL OR (counterpartyKey = payeeKey AND (payeeType IS NULL OR (txnType = payeeType AND <today's exclusions>)))`, `payeeType` CAST so PostgreSQL can type the null. `personOf` sends a key with no type.
- `FilterRequest` gains a trailing `UUID personOf`; the old arities stay. `payeeOf` wins when both are sent.
- [ ] Failing IT: both directions, refund and transfer included, other person and other user excluded, deleted account excluded, deleted anchor still works, unclear key and someone else's id empty, `after` paging in date and amount order, `type=INCOME` narrows, `payeeOf` unchanged.
- [ ] Implement, pass, commit `feat(backend): transactions can be narrowed to everything with one person`.

## Task 2: the id the person page sends

**Files:** `PeopleDtos.PersonDetailDto` (trailing optional `UUID paymentTxnId`), `PeopleService.person`; tests `PeopleServiceIT`, `PeopleControllerIT`; regenerate the OpenAPI spec and the three clients' types.

- The newest payment with that key in a live account; null when there is none.
- [ ] Failing test, implement, pass, drift check, commit.

## Task 3: web

**Files:** `api/endpoints.ts`, `lib/ledgerUrlFilters.ts` (`?person=<id>`), `lib/payeePattern.ts` (`SeeAllState` gains `both`), `pages/Person.tsx`, `pages/Ledger.tsx`; their tests.

- Button "Show all payments" in the person card. Heading "Payments with Rahul"; with no name in the link, "One person's payments". "Show all payments" beside the heading (which clears the filter) is renamed "Show everyone's payments" for both headings, so two buttons never share one label.
- The list request, the category chips and the summary cards all carry `personOf`; Clear drops it.
- [ ] Failing tests, implement, pass, commit.

## Task 4: phone

**Files:** `api/endpoints.ts`, `navigation/types.ts`, `lib/ledgerFilterTotals.ts` (`isNarrowedLedger`), `lib/payeePattern.ts` (chip), `screens/PersonScreen.tsx`, `screens/LedgerScreen.tsx`; their tests.

- Button "Show all payments" opens the Transactions tab with the chip "Payments with Rahul", which follows a rename (`usePersonLabel`).
- The saved list on the phone is not touched: a narrowed list is not saved today.
- [ ] Failing tests, implement, pass, commit.

## Task 5: verify

- Full `./mvnw verify`, web, phone, admin `tsc`, OpenAPI drift, PII scan.
- Value check: one test user's Reports totals and person balances the same before and after (this part changes no figure).
- Tap through on a local stack: web in a browser, phone on the simulator.
