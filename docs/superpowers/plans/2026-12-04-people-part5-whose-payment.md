# People Part 5: whose payment, and people typed in by name — plan

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 5. Its first tool ("Same
person as…") was replaced by payee joins (`2026-12-01-payee-joins-design.md`, #2692/#2710/#2713). This
plan builds the other two.

**Sid's decisions (2026-12-04):**
- The button reads **"Whose payment is this?"**. The existing "Who is this?" is the person-or-shop question
  and keeps its name.
- People typed in by name are made only from that picker ("Someone new"). No "Add person" on People yet.
- A typed-in person can be joined to a real UPI id in this part (a payee join whose main is a typed-in
  person).

## Rules

- **Whose payment** is offered on a plain payment (not a transfer, refund or reversal) whose payee key is
  not one person (`CounterpartyIdentity.identifiesOnePayee` false). Never on a clear-id payment: those use
  payee joins.
- The picker lists the user's people: clear keys with a payment on a live account, one per joined person,
  newest first, plus typed-in people; a search narrows by name. "Someone new" takes a name (1–60
  characters after trimming) and makes a typed-in person `manual:<uuid>`, named in `person_settings`.
- Stored as `payment_people (user_id, txn_id, person_key)`, one row per payment. Nothing in
  `transactions` changes. The payment then counts as that person's everywhere People reads a payment's
  person: Lent, Paid back and Borrowed are offered on it, its answer is stored under that person, the row
  names them, and "Show all payments" on their page lists it.
- **Change** picks another person; **Not their payment** removes the row. Both are refused while a loan
  answer is on the payment (the answer was saved under that person): "Undo Lent first, then change whose
  payment this is." with the answer's own word.
- A typed-in person's label is the typed name. Rename (Part 8) works on them as on anyone. They have no
  bank name.
- **Joining a typed-in person:** on a clear-id person's page, "Same person as…" also lists typed-in people.
  The join's main is the typed-in person, so the joined person keeps the typed name and both balances read
  as one. Undo as any join. A typed-in person is never the joined side (it has no payments to move).
- Never touched: the shared corpus, AI understandings, Quick sort and categories. They keep the bank's
  key. `payment_people` is People only.
- Older apps: `PaymentPeopleDto` gains optional fields; nothing existing changes shape.

## Global constraints

- Flyway V351 (re-check open PRs and remote branches before committing).
- New tables join the account purge and data export (`PeopleData`), and the phone change-sync stamp if
  People is stamped (check `mobile-change-sync-per-section-stamp`).
- Every People write takes the existing per-user advisory lock.
- Web and phone change together. Phone is JavaScript only.
- `npx -y node@22` for web/phone. Commit messages carry no AI attribution.

## Review focus

1. A payment chosen as Rahul's, answered Lent, then the choice undone: refused, and nothing is orphaned.
2. A payment re-uploaded or deleted: its `payment_people` row goes with it (FK cascade) and the balance
   drops it, as for loan entries.
3. A typed-in person joined to a UPI id, then the join undone: two people again, each with its own entries.
4. Another customer's txn id or person key: 404/refused, never read.
5. Someone new with a blank name, 61 characters, or the same name as an existing person: refused, refused,
   and allowed (two people can share a name; the picker shows both).

## Tasks

1. **Migration + entity + helper.** `V351__payment_people.sql` (FK to users and transactions, on delete
   cascade; unique (user_id, txn_id)). `PaymentPerson` entity + repository. `PersonKeys` in `people/`:
   `of(PayeeJoins, Map<UUID,String>)`, `personOf(Transaction)`, `static isOnePerson(String)` (clear or
   `manual:`), `static isTyped(String)`. Unit tests first.
2. **Service + endpoints.** In `PeopleService`: read every payment's person through `PersonKeys` (the
   `answer`, `paymentPeople`, `personOf` and labels paths); `whoseCandidates`, `choosePerson`,
   `clearPerson`. `PeopleController`: `GET /people/payments/{txnId}/whose?q=`,
   `PUT /people/payments/{txnId}/person` (`{personKey}` or `{newName}`), `DELETE` same path.
   `PaymentPeopleDto` gains `canChoosePerson` and `personChosen`. New error code for the refused undo.
   `PeopleServiceIT` covers each rule and review-focus 1, 2, 4, 5.
3. **Transactions "Show all payments"** (`TransactionService` personOf filter, repository search): also
   lists payments chosen as that person. IT.
4. **Payee joins to a typed-in person.** `PayeeJoinService.candidates` adds typed-in people; `join`
   accepts `mainKey` (a `manual:` key the user owns) instead of `mainTxnId`; preview likewise. IT for
   review-focus 3.
5. **Export and purge.** `PeopleData` exports and deletes `payment_people`; the export guard test passes.
6. **Web.** `PeopleModal.tsx`: "Whose payment is this?" in place of the reason line when
   `canChoosePerson`; a picker (search, list, Someone new); Change / Not their payment once chosen. Person
   page renders a typed-in person; the join picker lists typed-in people. Tests.
7. **Phone.** The same in `PeopleTransactionSection.tsx`, `PeopleLookAtRow.tsx` where the row shows,
   and the phone person page. Tests.
8. **Verify.** Backend `verify`, web and phone suites, lint, types, OpenAPI types regenerated (frontend,
   mobile, admin-portal). Value-level check on a local stack: lend on an unclear payment chosen as a typed
   person, join that person to a UPI id, undo the join, undo the answer, undo the choice; balances and
   Reports at each step. Tap through in Chrome and the iPhone simulator.
