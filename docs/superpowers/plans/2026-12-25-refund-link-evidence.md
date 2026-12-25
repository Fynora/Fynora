# Evidence-Based Refund Links Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. CLAUDE.md forbids handing this work's review to subagents.

**Goal:** Link a refund only when something names the payment or the shop, and let the customer confirm, see and undo a refund link in plain words.

**Architecture:** The rule moves out of `ReconciliationService`'s loop into one pure class, `RefundEvidence`, which the automatic pass and the one-tap suggestion both use. Two new endpoints on `TransactionService` link and unlink, modelled on `markTransfer` and `unmarkTransfer`. The clients read a new `refund` part of the existing explanation response and a new `refundSuggestion` on each row of the existing "not counted yet" list.

**Tech Stack:** Java, Spring Boot, Flyway, PostgreSQL, JUnit 5, Mockito, Testcontainers; React with Vitest; React Native with Jest.

**Spec:** `docs/superpowers/specs/2026-12-25-refund-link-evidence-design.md`

## Global Constraints

- Search window: same account, purchase on or before the refund, at most **180** days earlier, refund no larger than what is left. Reversal rule: **3** days. Shop word: **5** letters or more. All three live in `ReconciliationPolicy`.
- Tax refunds are never linked. A refund word alone never links.
- Gateways are recognised only by `CounterpartyIdentity.identifiesOnePayee`. No second list.
- Deploying must not change an existing link. Rechecking old links is not part of this work.
- Automatic matching never changes a link the user confirmed, and never links a credit the user has explained.
- Customer words are copied exactly from the spec's "What the customer sees". Web and phone use the same words.
- New response fields are additions only, so installed phone apps keep working.
- Test data is made up. Never commit or quote a real narration. Commits carry no AI attribution.
- Tasks 1 to 7 are one pull request (server and web). Task 8 is a second one (phone). Merging each needs Sid's yes. Start each from a fresh `origin/main` worktree.
- Run every command from the worktree's full path. At most two heavy builds at once on this Mac.

## Decisions this plan adds to the spec

- **A credit with no sender id is not treated as a gateway.** `identifiesOnePayee` says "no" for an empty id, but nothing there points to a gateway. An id that is present and names no one payee does block the shop rule. The merchant label is checked too, as `"name:" + label`. That check knows only some gateway names (Razorpay, PayU, Cashfree and a few more). PhonePe, Paytm and Google Pay are caught by their ids, not their names, so a row labelled only "PhonePe" with no sender id still counts as a shop. Task 2, step 6 must look for such rows. If one links, stop and ask Sid before widening the shared list, because other features use it.
- **One-tap questions are only for credits from an organisation, or on a card.** Never for a person, or an unknown sender on a bank account: a friend paying back must not be asked "Is this a refund?".
- **"Not sure" uses the unlink endpoint** on a credit that has no link: it only sets the mark.
- **Undo needs a way back.** `unlink-refund` takes `askAgain`, default false. With true it leaves no mark, so the question returns. It is used to undo a "Yes" and a "Not sure".
- **A confirmed credit whose text says reversal is stored as REVERSAL, otherwise REFUND**, the same as automatic links.

## Review Focus

1. A purchase deleted after the user said Yes: the credit goes back to "not counted yet", with no error on either screen.
2. Two sessions confirm two refunds against one purchase at once: the total never passes the purchase amount.
3. A statement refresh changes a confirmed purchase to less than its refund: the link stays and "You paid" shows ₹0, never a negative amount.
4. A sender with three credits, one of them with a likely purchase: "Every payment from …" still works for the other two, and the count shown is two.
5. The purchase was already partly refunded: the question and "This now cost you" use what is left, not the printed amount.

---

### Task 1: The rule as one class

**Files:**
- Create: `backend/src/main/java/com/finora/service/RefundEvidence.java`
- Modify: `backend/src/main/java/com/finora/service/ReconciliationPolicy.java`
- Test: `backend/src/test/java/com/finora/service/RefundEvidenceTest.java`

**Interfaces:**
- Produces:
  - `ReconciliationPolicy.REVERSAL_ONLY_WINDOW_DAYS = 3L`, `ReconciliationPolicy.MIN_SHOP_WORD_LETTERS = 5`
  - `enum RefundEvidence.Kind { SAME_REFERENCE, SAME_SHOP, SHOP_IN_TEXT, REVERSAL_IN_DAYS, EMI_CONVERSION }`
  - `record RefundEvidence.Purchase(Transaction row, BigDecimal left, String sharedReference)`
  - `static Map<UUID, Kind> RefundEvidence.qualifying(Transaction credit, boolean onCard, List<Purchase> purchases)`: the purchases that may be linked. `purchases` are already limited to the same account, the window and enough left.
  - `static List<Purchase> RefundEvidence.atSameShop(Transaction credit, List<Purchase> purchases, boolean needsMoneyBackWord)`: used by Task 5. Empty when names in the text fit two different shops.

- [ ] **Step 1: Write the failing tests**, one per line, each asserting the exact map returned:
  - `sameReference_linksAnyAmount`
  - `refundWordAlone_linksNothing` (only a person, rent and a cash withdrawal to choose from)
  - `sameShopWithWord_partRefund_linksWhenOnePurchaseFits`, and `..._linksNothingWhenTwoFit`
  - `sameShopWithWord_exactAmount_linksEvenWhenALargerPurchaseFits` (only the exact one is returned)
  - `sameShopWithoutWord_exactAmount_links`, `..._partAmount_linksNothing`, `..._fromAPerson_linksNothing`, `..._interest_linksNothing`
  - `reversalWord_exactAmount_linksAtThreeDays_notAtFour`, and `..._linksNothingWhenTwoFit`
  - `shopNamedInText_linksAtFiveLetters_notAtFour` (credit `GATEWAY EXAMPLETRIPREFUND`, purchase merchant `Exampletrip`, type BUSINESS)
  - `shopNamedInText_twoShopsWithTheSameFirstWord_linksNothing`
  - `shopWordWithoutTheRefundWordInTheSameRun_linksNothing` (`EXAMPLETRIP REFUND` is two runs)
  - `purchaseAndRefundThroughTheSameGateway_linksNothing` (key `vpa:pg.razorpay`; and again with an empty key and label `Razorpay`)
  - `maskedSenderId_linksNothingByShop`, `noSenderId_stillLinksByShop`
  - `emiConversion_onACard_linksTheExactAmount`, `..._onABankAccount_linksNothing`
- [ ] **Step 2: Run** `./mvnw -q -Dtest=RefundEvidenceTest test` in `backend`. Expected: compile error, `RefundEvidence` not found.
- [ ] **Step 3: Implement `RefundEvidence`.** Words come from `MoneyBackWords`, card conversion from `FlowClassifier.namesEmiConversion`. A "run" is a stretch of letters in the lower-cased description. When a purchase qualifies in more than one way, the first in enum order wins. Move `isFromAnOrganisation` and `isSameMerchant` here from `ReconciliationService`, package-visible, and call them from there.
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): one place that decides what proves a refund`

### Task 2: The automatic pass uses the rule

**Files:**
- Create: `backend/src/main/resources/db/migration/V<next>__refund_rejected_at.sql` (V388 was the highest on 2026-12-25; list `origin/main` again first)
- Modify: `entity/Transaction.java`, `service/ReconciliationService.java` (refund pass, about 858-1030), `service/ReconciliationExplanation.java`
- Test: `backend/src/test/java/com/finora/service/ReconciliationServiceTest.java`

**Interfaces:**
- Consumes: `RefundEvidence.qualifying`
- Produces: `Transaction.getRefundRejectedAt()/setRefundRejectedAt(Instant)`; the explanation's `reason.evidence` = the `Kind` name, or `USER_CONFIRMED`; `ReconciliationService.setInflowChoices(InflowChoiceService)`, setter-injected like `setJoinReader`, so the four hand-built constructors in tests stay valid.

- [ ] **Step 1: Write the failing tests** in `ReconciliationServiceTest`:
  - `refund_wordOnly_isLeftUnlinked`
  - `refund_shopNamedInText_beatsANearerCashWithdrawal`
  - `refund_rejectedByTheUser_isNeverLinkedAgain` (`refundRejectedAt` set; status stays OK after two runs)
  - `refund_creditWithARowAnswer_isSkipped`, `..._withASenderAnswer_...`, `..._confirmedInThePeopleLedger_...`
  - `refund_alreadyLinkedByTheOldRule_isLeftAlone` (word-only link, status REFUND, unchanged after a run)
  - `refund_sameRowsInAnyOrder_giveTheSameLinks` (five rows, every order)
  - `refund_recordsWhichEvidenceLinkedIt`
- [ ] **Step 2: Run** `./mvnw -q -Dtest=ReconciliationServiceTest test`. Expected: the new tests fail.
- [ ] **Step 3: Implement.** The migration is `ALTER TABLE transactions ADD COLUMN refund_rejected_at TIMESTAMPTZ;` with a comment like V191's. In the pass, collect the purchases that pass today's account, date and amount checks, call `qualifying`, then choose among the results with today's order: shared reference first, then `isCloserRefundMatch`. Skip a credit when `refundRejectedAt` is set, or `InflowChoices.chosenFor(credit)` is not null, or `PeopleLedger.creditDecision(credit)` is not null. Load those answers once per run, and only when the first credit has a qualifying purchase.
- [ ] **Step 4: Run the class again.** Expected: new tests pass. Some older tests fail because they assert word-only links. For each one, either give its rows a real shop or change the assertion to "not linked", and write its name and the reason in the pull request. Do not weaken a test that fails for any other reason: read the row that changed first.
- [ ] **Step 5: Run** `./mvnw -q -Dtest='Reconciliation*Test,RefundNettingTest,FlowTotalsTest,FlowClassifierTest,FlywayMigrationVersionUniquenessTest' test`. Expected: PASS.
- [ ] **Step 6: Measure again with the real gateway check.** Outside the repository, run old and new builds over the seven local statements and list every credit whose link differs. Expected: 18 links before, 11 after, with the same seven dropped. If it differs, stop and explain each different row before going on.
- [ ] **Step 7: Repeat on statements not used to shape the rule**, if Sid has supplied any. Read every link that differs. If there are none, write "not checked on unseen statements" in the pull request.
- [ ] **Step 8: Commit** `feat(backend): link refunds only on real evidence`

### Task 3: Link and unlink

**Files:**
- Modify: `transactions/TransactionService.java`, `transactions/TransactionController.java`, `transactions/TransactionDto.java`, `service/TransactionGraphService.java`, `service/ReconciliationService.java`, `service/ReconciliationExplanation.java`, `inflow/InflowKindService.java` (the refusal text)
- Test: `TransactionServiceTest.java`, `TransactionGraphServiceTest.java`, and create `backend/src/test/java/com/finora/transactions/RefundLinkIT.java`

**Interfaces:**
- Produces:
  - `POST /api/v1/transactions/{id}/link-refund`, body `LinkRefundRequest(@NotNull UUID purchaseTransactionId)`, returns `TransactionDto`
  - `POST /api/v1/transactions/{id}/unlink-refund?askAgain=false`, returns `TransactionDto`
  - `TransactionService.linkRefund(UUID userId, UUID creditId, UUID purchaseId)`, `unlinkRefund(UUID userId, UUID creditId, boolean askAgain)`
  - `TransactionGraphService.confirm(PendingEdge edge)`: turns an existing edge for that pair and type into USER_CONFIRMED, or adds it
  - `TransactionGraphService.rejectRefundEdges(UUID creditId)`: only REFUND and REVERSAL edges that start at the credit

- [ ] **Step 1: Write the failing tests.** `RefundLinkIT` runs against the real database:
  - `unlink_clearsTheLinkAndStaysUndone_afterImportEditAndDelete`
  - `unlink_twice_changesNothingTheSecondTime`; `unlink_ofACreditWithNoLink_onlySetsTheMark`; `unlink_ofMoneyOut_isRefused`
  - `unlink_keepsTheRowsOtherLinks` (a card-payment edge on the same row survives)
  - `unlink_withAskAgain_leavesNoMark`
  - `link_afterUnlink_worksAgain`, and the link then survives another import and a statement refresh
  - `link_isRefused` for: another user's purchase (404), another account, a purchase after the credit, more than is left, a credit that is money out, a purchase that is money in, a transfer, a duplicate, and a credit already linked elsewhere
  - `link_clearsTheMarkAndTheRowsOwnAnswer`
  - `twoLinksAtOnce_neverTakeMoreThanThePurchase`: two threads, two ₹300 credits, one ₹500 purchase; exactly one succeeds (Review Focus 2)
  - `deletingThePurchase_releasesAConfirmedLink` (Review Focus 1)
  - `anotherUsersCredit_is404` for both endpoints
  - `totals_beforeAndAfterUnlink`: month, category and income figures from `ReportService`, for a credit with and without a refund word
- [ ] **Step 2: Run** `./mvnw -q -Dtest=RefundLinkIT,TransactionServiceTest,TransactionGraphServiceTest test`. Expected: FAIL.
- [ ] **Step 3: Implement.** `linkRefund` first locks the user row with `UserRepository.lockById`, then reads both rows and what is left. Refusals are 400 with one plain sentence each. The 180-day limit does not apply to a link the user confirms. Audit actions: `TRANSACTION_REFUND_LINKED` and `TRANSACTION_REFUND_UNLINKED`. An unlink that changes nothing writes no audit entry. `ReconciliationExplanation.manualRefund` records `evidence = USER_CONFIRMED`.
- [ ] **Step 4: Change the refusal in `notChoosableReason`** to: `This payment is already matched to the purchase it gives money back for. Choose "Not this purchase" first.`
- [ ] **Step 5: Run the tests again, plus** `-Dtest='InflowKind*Test,InflowKindServiceIT,InflowControllerIT'`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(backend): let people confirm and undo a refund link`

### Task 4: What the refund was for, and what the purchase cost

**Files:**
- Create: `backend/src/main/java/com/finora/transactions/RefundViewDto.java`, `backend/src/main/java/com/finora/transactions/RefundViewService.java`
- Modify: `transactions/TransactionExplanationDto.java`, `transactions/TransactionExplanationService.java`
- Test: `TransactionExplanationServiceTest.java`, and create `RefundViewServiceTest.java`

**Interfaces:**
- Produces: `TransactionExplanationDto.refund()`, null when there is nothing to show:
  - `RefundViewDto(Purchase purchase, List<Refund> refunds, BigDecimal youPaid, boolean splitBill, String reason, boolean unlinkedByYou, boolean lowersSpending)`
  - `Purchase(UUID id, String label, LocalDate date, BigDecimal amount)`, `Refund(UUID id, LocalDate date, BigDecimal amount)`
  - On a purchase: `refunds` and `youPaid` are set. On a linked refund: `purchase` and `reason`. On a credit with the mark set and no link: `unlinkedByYou`, and `lowersSpending` when its text says refund or reversal.

- [ ] **Step 1: Write the failing tests:**
  - `youPaid_equalsWhatSpendingCounts` for one refund (₹1,346 less ₹1,205 is ₹141), two refunds, and a full refund (₹0), each compared with `RefundNetting.reportableAmount`
  - `youPaid_isNeverNegative` (Review Focus 3)
  - `reason_forEachEvidence`: the six sentences from the spec's table, word for word
  - `oldLinkWithNoStoredEvidence_keepsItsOldReason_andNamesThePurchase`
  - `splitBill_isFlagged` (from `BillSplitRepository.findByUserIdAndBillTxnId`, or a share in the people ledger)
  - `summary_namesThePurchase`: `Refund for Exampletrip, 11 Oct`, with the year added when it differs from the refund's year. Installed phone apps show this text already.
  - `missingPurchase_showsTheOldSummary_withoutAnError`
- [ ] **Step 2: Run** `./mvnw -q -Dtest=RefundViewServiceTest,TransactionExplanationServiceTest test`. Expected: FAIL.
- [ ] **Step 3: Implement.** The purchase label is the merchant, or the description when there is none.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(backend): name the purchase on a refund and show what it cost`

### Task 5: The likely purchase

**Files:**
- Create: `backend/src/main/java/com/finora/inflow/RefundSuggestions.java`
- Modify: `inflow/InflowReviewService.java`, `inflow/InflowDtos.java`
- Test: create `RefundSuggestionsTest.java`; extend `InflowReviewServiceTest.java` and `InflowControllerIT.java`

**Interfaces:**
- Consumes: `RefundEvidence.atSameShop(credit, purchases, false)`
- Produces: `UnresolvedRowDto` gains `RefundSuggestionDto refundSuggestion`, null when there is none; `RefundSuggestionDto(UUID purchaseTransactionId, String label, LocalDate date, BigDecimal amount, BigDecimal costAfter)`. `label` names the shop. `costAfter` is what is left of the purchase, less this credit.

- [ ] **Step 1: Write the failing tests:**
  - `suggestsTheNearestPurchaseAtTheSameShop` (₹280 against ₹421 gives `costAfter` 141)
  - `usesWhatIsLeft_whenThePurchaseWasPartlyRefunded` (Review Focus 5)
  - `noSuggestion` for: a refund or reversal word, the mark set, a person, an unknown sender on a bank account, a purchase of another account, one dated after the credit, one 181 days earlier, one with too little left, an investment payment, a transfer, a gateway
  - `suggestsForAnUnnamedCreditOnACard_whenTheShopIsInTheText`
  - `readsPurchasesOnce_forAWholeList`: one purchase query for twenty credits
  - `InflowControllerIT.unresolved_neverSuggestsAnotherUsersPurchase`
- [ ] **Step 2: Run** `./mvnw -q -Dtest='RefundSuggestionsTest,InflowReviewServiceTest,InflowControllerIT' test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Only purchases with status OK that are not transfers count.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Regenerate the API types:** `backend/scripts/generate-openapi-spec.sh`, then `npm run generate:types` in `frontend`, `mobile` and `admin-portal`.
- [ ] **Step 6: Commit** `feat(backend): suggest the purchase a credit may refund`

### Task 6: The one-tap question on the web

**Files:**
- Create: `frontend/src/lib/refundQuestions.ts`, `frontend/src/components/inflow/RefundQuestion.tsx`, `frontend/src/components/inflow/WhatWasIt.tsx`, with a test beside each
- Modify: `frontend/src/api/endpoints.ts`, `frontend/src/pages/MoneyReview.tsx`, `frontend/src/components/inflow/ImportMoneyInCard.tsx`, and their tests

**Interfaces:**
- Produces:
  - `transactionsApi.linkRefund(id, purchaseTransactionId)`, `transactionsApi.unlinkRefund(id, askAgain = false)`
  - `reviewItems(senders: UnresolvedSender[]): ReviewItem[]`, where an item is `{ kind: 'refund', row, sender }` or `{ kind: 'sender', sender }`. A sender's remaining rows keep one sender item, with `rows`, `count`, `total`, `latestDate` and `sampleTransactionId` worked out again from those rows. Order: by amount, largest first.
  - `<RefundQuestion row sender kinds onChanged onMoreChoices />`
  - `<WhatWasIt transactionId kinds onDone onMoreChoices />`, reused in Task 7

- [ ] **Step 1: Write the failing tests:**
  - `reviewItems`: one sender with three credits, one suggested, gives a question and a sender item with count 2 (Review Focus 4); a response without `refundSuggestion` gives today's list
  - `RefundQuestion` shows `Train App sent you ₹280 on 31 Oct.` and `Is this a refund for your ₹421 payment on 27 Oct?`
  - Yes calls `linkRefund` once, even on a double click, then shows `Done. This now cost you ₹141.` and Undo; Undo calls `unlinkRefund(id, true)`
  - No shows `What was it?` with `Refund for something else`, `Income`, `More choices`, `Not sure`; the first two call `setChoice(id, kindId, 'ROW')` with the built-in REFUND and INCOME kinds; their Undo calls `clearChoice(id, 'ROW')`
  - Not sure calls `unlinkRefund(id)`; the credit then shows in the sender list, and Undo calls `unlinkRefund(id, true)`
  - More choices opens the existing `UnresolvedSenderRow` for that payment
  - A failed request shows a plain message and keeps the question; the result line is announced to screen readers; focus moves to the result
- [ ] **Step 2: Run** `npx vitest run src/lib/refundQuestions.test.ts src/components/inflow src/pages/MoneyReview.test.tsx` in `frontend`. Expected: FAIL.
- [ ] **Step 3: Implement.** An answered question stays on screen as its result line until the page is left, so the list reloading does not remove its Undo. `ImportMoneyInCard` keeps its limit of three items and its "See all".
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): ask in one tap whether money back is a refund`

### Task 7: Refund details on the web, and the release checks

**Files:**
- Create: `frontend/src/components/RefundDetails.tsx` and its test
- Modify: `frontend/src/pages/Ledger.tsx` (`ExplanationModal`, and the comment above the transfer button), `frontend/src/pages/Ledger.test.tsx`

**Interfaces:**
- Consumes: `explanation.refund`, `linkRefund`, `unlinkRefund`, `WhatWasIt`
- Produces: `<RefundDetails transactionId refund onOpenPurchase onChanged />`

- [ ] **Step 1: Write the failing tests:**
  - A purchase shows `Refunded on 20 Oct: −₹1,205` for each refund, then `You paid: ₹141`; a split bill shows `After refund: ₹141`
  - A refund shows `Refund for Exampletrip, 11 Oct`, its reason and `Not this purchase`; choosing the name opens that purchase in the same panel, also when it is not on the current page of the list
  - `Not this purchase` calls `unlinkRefund(id)`, then shows `Not linked to a purchase` and Undo; with a refund word it adds `It still lowers your October spending`; without one it shows `WhatWasIt`; Undo calls `linkRefund` with the old purchase
  - The list still shows the printed amount
- [ ] **Step 2: Run** `npx vitest run src/components/RefundDetails.test.tsx src/pages/Ledger.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** The panel can open a purchase from `refund.purchase` alone, without a new request for the row. `More choices` opens the existing "Counts as" picker below it.
- [ ] **Step 4: Run again.** Expected: PASS.
- [ ] **Step 5: Run everything:** `./mvnw -q verify` in `backend`; `npm run lint`, `npx tsc -b` and `npm test` in `frontend`; type-check `mobile` and `admin-portal` against the new API types. Use Node 22, as CI does. Expected: all pass.
- [ ] **Step 6: Check in a real browser** with made-up data, at phone and desktop width, light and dark, by keyboard only: Yes and Undo, No and each answer, Not this purchase and Undo, a purchase with two refunds. After each, confirm the dashboard and report totals moved as expected.
- [ ] **Step 7: Commit** `feat(frontend): show and undo what a refund was for`, then open the pull request. List the tests changed on purpose, the statement comparison from Task 2, and anything not checked.

### Task 8: The phone (second pull request)

**Files:**
- Create in `mobile/src`: `lib/refundQuestions.ts`, `components/inflow/RefundQuestion.tsx`, `components/inflow/WhatWasIt.tsx`, `components/RefundDetails.tsx`, with a test beside each
- Modify in `mobile/src`: `api/endpoints.ts`, `types/index.ts`, `screens/MoneyReviewScreen.tsx`, `components/inflow/ImportMoneyInCard.tsx`, `screens/TransactionDetailSheet.tsx`, `screens/LedgerScreen.tsx`, `components/TransactionExplanationModal.tsx`, and their tests

**Interfaces:** the same names, arguments and words as Tasks 6 and 7.

- [ ] **Step 1: Write the failing tests:** the same cases as Tasks 6 and 7, plus: the detail sheet opens at once and adds the refund part when it arrives; with no connection the sheet still opens and shows no refund part.
- [ ] **Step 2: Run** `npm test -- RefundQuestion RefundDetails refundQuestions MoneyReviewScreen TransactionDetailSheet ImportMoneyInCard TransactionExplanationModal` in `mobile`. Expected: FAIL.
- [ ] **Step 3: Implement.** `RefundDetails` sits in `TransactionDetailSheet` and reads the existing `['transaction-explanation', id]` query. Do not repeat it inside `TransactionExplanationModal`. Use the existing haptics and toast helpers. Every button is at least 44 points tall and has a screen-reader label.
- [ ] **Step 4: Run** the same tests, then `npm run typecheck`, `npm run lint` and `npm test`. Expected: PASS.
- [ ] **Step 5: Check on the iOS simulator and the Android emulator** with a local server and made-up data, including large text and a screen reader. A real phone check follows the store build.
- [ ] **Step 6: Commit** `feat(mobile): ask, show and undo refunds as on the web`, then open the pull request.

## After release

- Confirm by content that both pull requests are on `main`, and that the migration ran.
- A count of old links the new rule would drop is a separate, read-only step, only on Sid's word.
