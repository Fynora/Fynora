# Relationships in People — design

Date: 2026-11-28. Status: draft for Sid's approval.

## 1. Why

Sid: "less manual work, auto categorise payments to cook and landlord."

Money paid to people is the biggest unsorted bucket. A payment to a named individual with no other
evidence lands in `Personal Transfer` (`CategorizationService.P2P_CATEGORY`, the
`PersonToPersonTransferDetector` step). V123's own comment names who is in that residue: "a driver paid
directly ..., a maid, a landlord, a tutor". The 2026-11-15 measurement (categorization roadmap, idea 4)
found person payments are about 56% of the rows waiting for a category.

Fynora can already remember a category per payee: changing one payment's category with "apply to all
similar" learns it (`CategorizationService.learn`) and pins it for the payee and direction
(`UserMerchantCategoryResolutionService.pin`), and later imports read that ahead of the
`Personal Transfer` step. But the customer has to find a payment and recategorise it, and there is no
category for household staff at all.

A relationship tag lets the customer say once, on the person, "this is my cook", and Fynora files that
person's payments from then on.

## 2. Goals, non-goals, anti-goals

Goals
- A customer can tag a person with a relationship on the person page (web and phone).
- A service tag (Landlord, Tutor, Doctor, Cook, Maid, ...) files that person's past and future payments
  into its category without further taps.
- A family tag replaces today's Family switch and keeps its behaviour (no loan questions).
- Quick sort's person question offers the tags, so the customer can tag without visiting the person page
  (part C).

Non-goals
- Prefilling the Split screen from Flatmate tags (after People Part 7 is built).
- Cash payments: they have no payee, so a tag cannot reach them.
- Reports by relationship ("spent on family vs friends").
- Using the old admin-only `relationships` table (V18). It stays as it is, untouched.

Anti-goals (a failure even if it works)
- A payment the customer set by hand is changed by a tag.
- A tag files payments for a different person who shares a weak key (masked UPI id, gateway-only name).
- Relationship tags leave the customer's account: no shared corpus vote, no AI prompt, no analytics.
- A shipped app (old store build) breaks because of the change.

## 3. Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen, first)** | The tag is a shortcut to the per-payee memory that already exists: tagging runs the same learn + pin as "apply to all similar", and re-files past payments not set by hand. | Small; reuses tested code; no new categorisation step. The tag and the payee's category can drift apart later (handled in §5.4). |
| B | A new categorisation step: role → category, checked before `Personal Transfer`. | Tag always decides, no drift; but it changes the import pipeline order and needs corpus-wide re-verification. Not worth the risk. |
| **C (chosen, second)** | Fynora asks: Quick sort's person question offers the tags; the answer does A. | Least manual work. Built on #2558 (smarter person question) and #2663 (who is this). |

Sid chose A first, then C (2026-11-28).

Correction to the earlier sketch of C: it was described as "when Fynora sees money going to the same
person every month (RecurringService)". The 2026-11-14 production count found steady monthly person
payments are rare; most money to people goes to payees paid many times with varying amounts. So C asks
on every person question in Quick sort, not only on monthly ones.

## 4. The tags (decided by Sid 2026-11-28)

| Group | Tags | Category | Loan questions |
|---|---|---|---|
| Family | Spouse, Parent, Child, Sibling, Relative | unchanged | off |
| Shared money | Friend, Flatmate, Colleague | unchanged | on |
| Service | Landlord | `Rent` | on, money in only |
| Service | Tutor | `Education` | on, money in only |
| Service | Doctor | `Health` | on, money in only |
| Service | Cook, Maid, Driver, Gardener, Watchman, Dhobi | **Household help** (new) | on, money in only |
| Other | Other | unchanged | on |

- One new system category, **Household help** (Sid 2026-11-28: one category, not one per role).
- "Unchanged" means the tag does not touch categories.
- "Loan questions off" means what Family means today: no "lent?" question, no "settle it" nudge, not in
  the Insights "With people" list (`PeopleSuggestions` lines 91, 138, 162; `insightsFeed.ts` withPeople).
- "On, money in only" (Sid 2026-12-04, resolving this table against §5.3): a service tag does not turn
  loan questions off. Money in from a service-tagged person (a cook paying something back, a landlord
  returning a deposit) is still asked about, because it can be a real loan. Money out is never asked
  "lent?": a payment the tag filed counts as the user's own choice of category.
- One tag per person.

## 5. Part A: tag on the person page

### 5.1 What the customer sees

Person page (web `Person.tsx`, phone `PersonScreen.tsx`), replacing the Family switch:

```
Who is Ramesh to you?
[ Cook ▾ ]
Payments to Ramesh file as Household help.
```

The picker groups the tags as in §4 and has "None". The helper line changes with the tag: a service tag
names its category; a family tag says "Money with family is never asked about as a loan" (today's
copy); a shared-money tag or Other says nothing.

Choosing a service tag shows, before saving, what it will do, using the existing similar-summary count
(`TransactionService.similarSummary`):

```
File 7 payments to Ramesh as Household help?
2 you set yourself stay as they are.
[ Cancel ]  [ File them ]
```

### 5.2 What saving does (backend)

`PUT /people/person/settings` gains an optional `relationship` field.

For a service tag, in one transaction:
1. Save the tag on `person_settings`.
2. Pin the tag's category for the payee, money out only (`pin(userId, key, DEBIT, categoryId)`), and
   `learn` it, exactly as "apply to all similar" does from one of the payee's rows.
3. Re-file the payee's money-out rows whose category the customer has not set by hand, marking them
   chosen, as `learnAndMarkSimilar` does.
4. Re-run reconciliation for the changed rows, as the category change path does.
5. Audit record (`PERSON_RELATIONSHIP_SET`, with old and new tag and the count re-filed).

Only money out is filed. Money in from a cook is rare and could be a refund or repayment, so filing it
as an expense category would be a guess.

Only for keys that identify one payee (`CounterpartyIdentity.identifiesOnePayee`). The person page is
only reachable for such keys today (`paymentPeople` sets `trackable` from the same check); the
endpoint refuses others anyway.

No shared corpus vote: `sharedCorpusService.recordObservation` is not called for tag-driven filing
(person keys are not corpus-eligible today; the tag path makes that explicit).

### 5.3 Storage and compatibility

Migration **V349** (V343–V348 were taken by other PRs while this was built; re-check `origin/main` and open branches before
writing it):
- `person_settings.relationship VARCHAR(20) NULL`, with a CHECK on the tag list.
- Existing `family = true` rows get `relationship = 'RELATIVE'`.
- Seed the **Household help** system category for every existing user, following V123's pattern
  (`lower(name)` NOT EXISTS guard, a user's own same-named category kept as it is), and add it to
  `DefaultCategories` with an existing `CategoryPalette` token.

The `family` column stays and is kept in step: `family = true` exactly when the tag is in the family
group. Every current reader (`familyKeys`, suggestions, insights, export) keeps working unchanged.

Old apps send `PUT /people/person/settings { personKey, family }` with no `relationship`:
- `family: true` with no family-group tag sets `RELATIVE`; with one already set, keeps it.
- `family: false` clears a family-group tag; other tags are left alone.

`PersonDto` and `PersonDetailDto` gain `relationship` (nullable) beside `family`. Download My Data's
`PersonExport` gains it too. Account deletion is already covered (`ON DELETE CASCADE`).
The tag filing records (the Undo history) stay out of Download My Data (Sid, 2026-12-03); they are
deleted with their payment, and so with the account.

### 5.4 Drift, removal, undo (my calls; Sid to correct)

- **"Only this" on a tagged person's payment:** a one-off; the tag stays.
- **"Apply to all similar" with a different category on a tagged person's payment (service tag):** the
  apps ask "Is Ramesh still your Cook?". As decided in §5.6 (Sid, 2026-12-03, "Offer to remove tag"):
  No clears the tag and applies the new category to all similar payments; Yes keeps the tag and changes
  only that payment, because the tag goes on deciding future ones.
- **Changing or removing a tag:** payments already filed keep their category. Changing to another
  service tag offers to re-file again (§5.1 confirm). Catch: step 3 marks re-filed rows as chosen
  (`categoryManuallySet = true`), the same as "apply to all similar", so a second tag would see them as
  the customer's own and skip them. The re-file on a tag change therefore targets rows the previous tag
  filed that are still in its category (from the record kept for undo), plus rows not set by hand.
- **Undo:** right after saving, the snackbar's Undo puts back the previous tag and each re-filed row's
  previous category. Rows go back through `TransactionService.restoreCategoryChoice` (built for the
  let-go undo: it restores a saved `Transaction.CategoryChoice` only while the row is still in the
  tag's category, so a choice the customer made since stays). Saving must therefore record each
  re-filed row's previous `CategoryChoice`.
- **Undo gap, for the builder to settle:** nothing today removes or restores a payee pin
  (`UserMerchantCategoryResolutionService` has `pin` but no unpin), and `learn` adds a confirmation to
  the merchant's distribution that has no reverse either. Undo must at least put back the previous pin
  (or remove it if there was none); new code. Whether the learned confirmation can be left in place
  after an undo, or tagging should pin without calling `learn`, depends on the §5.5 measurement.

### 5.5 Will next month's payment really land in the category?

Not established. The import order (`CategorizationService.suggest`) is: user rules, then the merchant's
learned category distribution, then remembered narration, then keywords, then the shared corpus, then
the payee's saved pin, then shop trade, then `Personal Transfer`. Steps 1–5 run before the pin. The
2026-11-15 payoff work already chose the soft wording "Fynora will remember this for <payee>" for this
reason.

So the builder must, before building:
- Check whether `merchantNormalizationEngine.resolve` returns a merchant for typical person narrations
  (if it does, `learn` writes to the distribution, which ranks ahead of keywords).
- Measure over the real corpus, at value level, for payees that would be tagged: after tag + re-import
  (or the statement refresh path), which category each row lands in, and list any row that does not
  land in the tag's category with the step that won.

If a step wins over the pin for a meaningful share of rows, come back to Sid with the counts before
changing the order. The UI copy must not promise "always" until that is measured.

### 5.6 Measured, and decided: the tag always wins (Sid, 2026-12-03)

Production, read-only, money out to person keys, by what decided the row today: Personal Transfer step
1079 rows (481 payees); learned category 266 (27); set by hand 177 (32); global rule 32 (4); merchant
default, keyword or file 23 (18). Every row has a merchant, so `learn` writes to the distribution, and
the distribution's top category is the one with the most confirmations
(`ConfidenceEngine.topCategory`). A tag's single `learn` loses to a payee's earlier confirmations, so
approach A would have filed past payments and let new ones drift back for those payees.

Sid chose "tag always wins", which is approach B from §3, replacing §5.2 steps 2 and the pin parts of
§5.4:
- A service tag is its own step in `CategorizationService.suggest` and `suggestReadOnly`: after the
  customer's own rules, before Fynora's built-in (global) rules and the learned distribution. Money
  out only, keys that identify one payee only. The customer's own rule still wins: it is their
  explicit choice.
- Saving a tag no longer calls `learn` or `pin`. It re-files past money-out payments (§5.2 step 3) and
  records each for undo. Left as they are: a payment with a People answer (lent, paid back, let go),
  a transfer between the customer's own accounts, and a payment already in the tag's category.
- Undo names the save it reverses. A stale Undo (the tag changed again since) does nothing.
- "Why this category?" on a payment the tag filed says so: "Filed as Household help because you
  tagged this person as Cook." Undo puts the rows and the previous tag back; there is no pin to restore, so
  the §5.4 undo gap is gone.
- The step's answer is labelled like a payee category the customer chose (`LEARNED_PATTERN`, full
  confidence), so it is not sent to review and counts as the customer's choice.
- Risk named in §3 ("corpus-wide re-verification") is limited to tagged payees: with no tag the step
  returns nothing and every row takes the same path as before.
- Drift (§5.4) under B: a future payment follows the tag, so "Yes, still my Cook" plus a different
  category for all similar payments would be undone by the next import. **Decided (Sid, 2026-12-03:
  "Offer to remove tag"):** when the customer moves a tag-filed payment to another category, the app
  asks "Is Ramesh still your Cook?". No removes the tag, and the change applies as the customer chose
  (all similar included). Yes keeps the tag, and only that payment changes: the tag goes on deciding
  future payments, so "all similar" is not offered alongside a kept tag. "All similar" reaches the
  rows the tag filed that are still where it put them (the tag stored them as chosen, but the customer
  chose the tag, not each payment); a payment the customer set by hand stays theirs.
- Other ways in, found in the 2026-12-03 review: a tag saved while an import waits on its review screen
  decides that import's money-out rows at confirm (unless the customer chose the row's category on the
  review screen, the file named it, or their own rule decided it). A past payment the tag re-filed says
  why on "Why this category?" until the customer moves it. Undo names the tag its save set and does
  nothing once the person's tag is another, so a stale Undo cannot clear a later tag even when that save
  filed nothing or the Undo was already used.

## 6. Part C: tags in Quick sort

Quick sort already asks who a payee is (#2663) and then what the payment was, with the person answer
list from #2558:

```
[Personal Transfer] [Friend Repayment] [Groceries] [Transport] [Rent] [More…]
```

For a payee answered or detected as a person (`PERSON_PAID` questions), add a line under the question:

```
Who is Ramesh to you?  [Cook] [Maid] [Driver] [Landlord] [Family] [Friend] [More…]
```

- Tapping a service tag does part A for that person (tag, pin, re-file) and answers the question with
  the tag's category; the payoff line (#2566) says what was filed.
- Tapping Family or Friend tags the person and leaves the category question open (those tags don't
  file).
- The category answers keep working as today for customers who ignore the line.
- New fields go in the question payload as optional, so old store builds ignore them (the same
  constraint as the People suggestion kinds: shipped apps must never get a value they don't know in an
  existing enum).

C is its own PR after A is merged and measured.

## 7. Privacy

- Tags are personal data about third parties. They stay in the customer's account: in Download My Data,
  hard-deleted with the account, never sent to the shared corpus, AI prompts, analytics events or logs.
- Real names and values never appear in code comments, tests or docs (synthetic fixtures only).

## 8. PRs

1. Backend: V349, tag on person settings, filing, undo, export, OpenAPI regenerated (additive only).
2. Web person page + drift question.
3. Phone person page + drift question (ships with the next store build).
4. Part C: backend question payload, then web and phone.

## 9. Left to the builder

- Exact copy within the apps' existing tone, icon token for Household help, picker layout.
- How the drift question is wired into each app's category change flow.
- Tests at every level, including: old-app `family` only requests; a weak key refused; manual rows
  untouched; money in untouched; undo restoring every row; a user who already has a "Household help"
  category; the §5.5 corpus measurement.
