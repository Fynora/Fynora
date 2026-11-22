# Merchant Intelligence: a paged catalog of merchants customers buy from

Status: approved by Sid, 2026-11-22 ("Yes, build it"), from a mockup with sample numbers. He asked for
pagination and "something more informative for Admin" and left the design to Claude.

## Why

The page listed every merchant name with "users" and "merchant rows", all at once. Every new account
is given the same 34 starter merchants at sign-up (`MerchantSeedService`), so the top of the list was
those 34 names, each reading the number of accounts: it counted sign-ups, not merchants anyone buys
from. Names differing only in case were separate rows, and there was no paging.

## What

- **Summary:** merchant names with purchases; names first seen this month; the share of customers'
  merchants with purchases that are still the engine's unconfirmed guess (TEMPORARY or UNDER_REVIEW),
  linking to Merchant Review; starter merchants nobody has bought from ("9 of 34").
- **Table, 25 a page:** merchant, customers who bought there, purchases, share of purchases still to
  sort, last seen; tags for starter merchants, more than one spelling, and "needs a rule".
- **Search, filters and sort:** filters In use (default), Needs sorting, New this month, Starter never
  used; sort by customers (default), purchases, still to sort, last seen or name.
- **Privacy floor:** a name fewer than 3 customers bought from is not listed (it can be a person paid
  by UPI rather than a shop); the page says how many the current filter hides. Starter merchants with no purchases are our own brand list
  and are listed under their filter.
- The Gmail receipt parser section below is unchanged.

## Rules

- A **purchase** is an expense row on a merchant, not a duplicate, a linked transfer, a replaced
  statement's row, a card-bill payment matched in the transaction graph, on a deleted account, or
  dated after today. Customers only: account scope USER, not deleted.
- **Still to sort** = purchases with no category or flagged `needsCategoryReview`, as a share of
  purchases. **Needs a rule** = 20% or more, the threshold the dashboard already uses
  (`CATEGORY_REVIEW_SPEND_WARNING_THRESHOLD_PCT`).
- Names are grouped ignoring case and outer spaces; the row shows the spelling most customers have.
- **First seen** = the earliest `created_at` of any customer's merchant row with that name; "this
  month" is the platform reporting zone's calendar month (`ReportingDay`).

## Approaches

- **Pagination only:** keeps the starter-merchant noise at the top.
- **Paged catalog of real purchases (chosen).**
- **Fold into Platform Analytics:** that page is about money by period; this one is about the merchant
  list itself and what to clean up.

## Calls made while building (Claude's, Sid can change them)

- Counts are all time; "last seen" carries recency.
- The privacy floor is 3 customers, as on Platform Analytics.
- Counting, grouping, filtering, sorting and paging are one SQL statement (`MerchantCatalogQuery`), so
  the server only ever holds one page. Before that replaced the first in-memory version it was checked
  against it on random data: 3,960 combinations of filter, sort, search and page, all identical. On a
  local database with 5,006 accounts, 350,178 merchant rows and 1,000,033 transactions the statement
  takes about 1.0 to 1.2 seconds, nearly all of it counting purchases and grouping rows. If that grows
  too slow, the next step is a stored summary refreshed on a schedule.
