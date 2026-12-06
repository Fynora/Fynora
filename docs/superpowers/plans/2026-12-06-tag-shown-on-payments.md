# Tag shown on payments — implementation plan

**Goal:** show a person's tag on their payment rows and in payment details, and make the tag confirm say
that future payments are filed too.

**Spec:** `docs/superpowers/specs/2026-12-06-tag-shown-on-payments-design.md`

## Global constraints

- No migration.
- The field is optional, and an older client ignores it.
- The admin transaction view never carries the field.
- Synthetic fixtures only.
- Web and phone wording identical.

## Review focus

- A tagged key on a row the user changed to Business must show no tag.
- A joined spelling carries the main person's tag.
- A legacy family-only person shows RELATIVE.
- A chosen (unclear) payment shows its person's tag.
- Another user's tag never leaks onto a row.

## Task 1 — backend

- **Tests first.** `PersonPaymentsIT` gets `rowsCarryTheirPersonsTag`. It covers:
  - a tagged person's row shows COOK;
  - a joined spelling shows COOK;
  - a family-only person shows RELATIVE;
  - a BUSINESS row under the tagged key shows null;
  - a chosen payment shows its person's tag;
  - another user's row stays null.
- **Lookup.** Add `PersonNames.relationshipsFor(userId) -> Map<String, PersonRelationship>`, spread across
  joins, main spelling first.
- **DTO.** Add `TransactionDto.relationship` and `withRelationship`.
- **Service.** `TransactionService.RowNames` carries tags by key and by payment, and `withName` applies them.
- **Generated files.** Regenerate the OpenAPI spec and generated types.

## Task 2 — web

- **Tests first.**
  - `counterpartyLabel` tests for the tag form, with spoken text in the "Sent to your cook" style.
  - The Ledger row shows "Cook".
  - `CounterpartyChange` shows "Person · Cook".
  - The Person confirm copy.
- **Implementation.**
  - `Transaction.relationship?`.
  - `counterpartyLabel(type, direction, relationship?)`.
  - The `CounterpartyChange` prop.
  - The confirm copy.

## Task 3 — phone

The same as web: `counterpartyLabel`, `LedgerDayCard` / `ledgerRows` spoken label,
`CounterpartyChangeRow`, and the `PersonScreen` confirm.

## Task 4 — verify

- Full backend verify, web and phone suites, tsc, eslint.
- Tap-through on web, iOS and Android with a local DB.
