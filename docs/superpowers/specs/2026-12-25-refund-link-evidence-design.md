# Refund links need real evidence: design

Status: approved by Sid on 2026-12-25. No code has been written. This is the second version: Sid asked for
the five customer changes in "What the customer sees".

## Why

When money comes back, Fynora links it to an earlier purchase and takes it off that purchase, in the
purchase's month and category. Today the word "refund" alone is enough: the engine picks the closest purchase
on the same account that is large enough, whoever it was paid to.

- **A link can put money in the wrong place.** On local statements, a shop's refund was linked to a payment to
  a person, and a travel refund to a cash withdrawal.
- **A link can change totals.** A credit with no refund word, linked only by business name, leaves income or
  the "not counted yet" list. A link also outranks the user's own answer about that credit.
- **The user cannot undo it.** Transfers and duplicates can be undone. Refund links cannot, and the message on
  such a credit offers no way out.

An unlinked refund is not lost: if the text says refund or reversal, it lowers spending in its own month and
category (`RefundNetting.withUnlinkedOffsets`). So leaving a doubtful refund unlinked is the safer error.

## Goals

1. Link a refund only on evidence that names the payment or the shop.
2. Let the user undo any refund or reversal link, and never make it again by itself.
3. Never link a credit the user has already explained.
4. Make refunds easy: the app finds the likely purchase, and the user only answers Yes or No.
5. Show, on the purchase and on the refund, what came back and for what.

**Not in this work:** transfer matching, card bill links, refunds paid to a different account, searching for and
picking any purchase by hand, changing the confidence score, and changing links that already exist.

**This would be a failure if:** past months change without the user being told, or users get a new queue of
questions.

## The rule

The search is unchanged: same account, purchase on or before the refund, at most 180 days earlier, and a
refund no larger than what is left of the purchase. Tax refunds are still never linked.

A purchase qualifies when **any one** of these holds:

| # | Evidence | Part refund allowed? |
|---|---|---|
| 1 | Both rows carry the same 12-digit reference | Yes |
| 2 | Same shop, and a refund or reversal word | Only if exactly one purchase at that shop can cover it |
| 3 | Same shop, no such word, sender is an organisation, not interest | No, exact amount only |
| 4 | Reversal word, and exactly one purchase of that exact amount in the last 3 days | No |
| 5 | A card's EMI conversion of the exact amount (as today) | No |

If several purchases qualify, the existing order decides: same reference, exact amount, nearest date, then the
remaining tie-breaks. A refund word alone never links.

**"Same shop" means either:**

- the two rows have the same merchant label, and the credit's sender is not a payment gateway's own id; or
- the purchase was paid to a business, and one run of letters in the credit's text **starts with** the first
  word of that shop's name (5 letters or more) and also contains the refund or reversal word, as in
  `EXAMPLESHOPREFUND`. If purchases at two different shops fit this way, the credit stays unlinked.

Gateways are recognised with the existing `CounterpartyIdentity.identifiesOnePayee`. No second list is added.

**Credits the user has explained are skipped.** That covers an answer on the row (`inflow_kind_id`), a
remembered answer for its sender, and a credit confirmed in the people ledger as a share, repayment or loan. An
answer of "Refund" is included: it already lowers spending in the credit's own month.

### What happens to a credit that is not linked

| Credit | Result, using what exists today |
|---|---|
| Says refund or reversal | Lowers spending in its own month and category |
| From a business over UPI, no refund word | Appears in the existing "not counted yet" list, where the user can choose Refund |
| Unexplained credit on a card | Same list |
| Business credit by NEFT or IMPS, no refund word | Counts as income, as a client or employer payment does |

No new question screen or alert is added. The question inside the existing list gets easier, as described next.

## What the customer sees

All names and amounts here are made up.

### 1. One clear question

In the "not counted yet" list, and in the same list after an import, a credit with a likely purchase asks:

> Train App sent you ₹280 on 31 Oct.
> Is this a refund for your ₹421 payment on 27 Oct?
> **Yes, refund** · No

- **Yes** links the two and shows "Done. This now cost you ₹141."
- **No** asks "What was it?": Refund for something else, Income, More choices (the existing picker), Not sure.
  The first two save the existing Refund and Income answers for **this payment only**, never for every payment
  from the sender.
- **Not sure** leaves the credit in the list with the existing picker, and does not suggest a purchase again.
- Every answer offers Undo on the spot.
- Credits without a likely purchase keep today's question. If a sender has several credits, each one with a
  likely purchase gets its own question.

**The likely purchase** is at the same shop ("same shop" as defined above, without needing a refund word), on
the same account, on or before the credit and at most 180 days earlier, still counted as spending, and with
enough left to cover the credit. Investment payments are never suggested. If several fit, suggest the nearest
one. A guess is acceptable here because nothing changes until the user says Yes.

### 2. What the purchase really cost

A purchase with a linked refund shows this in its details:

> Refunded on 20 Oct: −₹1,205
> **You paid: ₹141**

Several refunds are listed one by one. The amount in the transaction list stays as the bank printed it. On a
split bill, the last line reads "After refund", because "Your share" is already shown there and means something
else.

### 3. The refund names its purchase

"Refund for Exampletrip, 11 Oct" replaces "Matched as a refund of an earlier purchase", and tapping it opens the
purchase. Below it is the reason in plain words:

| Evidence | Words |
|---|---|
| Same reference | Both payments have the same reference number. |
| Same shop | It came from the same shop. |
| Shop named in the text | The shop name is in the payment text. |
| Reversal within 3 days | The same amount came back within 3 days. |
| EMI conversion | Your card changed this purchase to EMI. |
| The user said Yes | You told us this. |

Links made before this release keep the old reason if no better one was stored, but still name the purchase.

### 4. "Not this purchase"

This is the undo, on every refund and reversal link, automatic or confirmed. Afterwards the refund reads "Not
linked to a purchase". If its text says refund or reversal, it adds "It still lowers your October spending".
Otherwise it asks "What was it?" as above. Undo is offered on the spot.

### 5. Ask only when the answer matters

A credit whose text already says refund or reversal is never asked about, because it lowers spending either way.

## How links and undo are stored

- **Undo:** `POST /api/v1/transactions/{id}/unlink-refund`, built like `unmarkTransfer`: owner check, no error if
  already unlinked, clears the link, status and explanation, and writes an audit entry. Reject only the refund or
  reversal edge. `rejectEdgesTouchingTransactions` would also reject the row's other links, so it must not be used.
- **It stays undone:** a new nullable column `transactions.refund_rejected_at`, like `transfer_rejected_at`. The
  refund pass and the suggestion both skip any credit that has it. "Not sure" sets it too. The mark is on the
  credit, so it covers every purchase, not only the rejected one.
- **Yes, and undoing an undo:** `POST /api/v1/transactions/{id}/link-refund` with the purchase id. The server
  checks again that both rows belong to the user and the same account, that the credit is money in and the purchase
  money out, the dates, the amount left, and that neither row is a transfer or duplicate. It clears
  `refund_rejected_at` and any answer saved on that row, and stores the link as confirmed by the user.
- **A rejected pair is blocked for good** by `TransactionGraphService.linkAll`. So linking a pair that was undone
  earlier must change that edge to confirmed, not add a new one.
- **Two requests at once** must not take more from a purchase than it cost.
- **Automatic matching never changes a confirmed link.** Deleting either payment removes it, as today.
- The message "already matched to the purchase it gives money back for" also tells the user to choose "Not this
  purchase" first.
- The suggestion is worked out when the list is read. It is not stored and counts in no total.

## Links that already exist

The pass skips rows that are already linked, so **deploying this changes no past month by itself.** Old links
can be undone one at a time.

An old link can still be released by something the user does, such as deleting or replacing a statement. The
credit is then judged by the new rule.

Rechecking all old links would change past figures for real customers, so it is **not part of this approval.**
After release, a read-only count can show how many links the new rule would drop and how much each month would
move. Sid decides from those numbers.

## Evidence

Measured 2026-12-25 with the real engine and a patched copy, outside the repository.

**Seven local statements.** Today's rule links 18 credits. This rule links 11: 10 unchanged and 1 corrected.
The other 7 become unlinked:

- 4 say "refund" and still lower spending. In all four, the likely purchase is in the same month. One of these
  is a link that was clearly wrong.
- 3 have no refund word: 1 is money back from an investment platform and 2 look like real part refunds. **Until
  the user answers, those 2 no longer lower spending.** This is the main cost of the rule. The one-tap question is
  meant to recover them; that has not been tested.

**Made-up refunds on 95 real purchases.** These cases are deliberately hard, so they are not real-life error
rates.

| Case | Today: wrong purchase | This rule: wrong purchase | This rule: not linked |
|---|---|---|---|
| Refund word, purchase never imported | 91 | 0 | 95 |
| Refund word, different name, 40% refund | 85 | 0 | 95 |
| Refund word, different name, full refund | 9 | 0 | 95 |
| Same shop, refund word, 40% refund | 83 | 0 | 32 |
| Same shop, refund word, full refund | 9 | 2, same shop | 0 |
| Same shop, no refund word, full refund | 2 | 2, same shop | 0 |
| Reversal word, full amount | 2 | 0 | 6 |
| Reversal word, purchase never imported | 87 | 5, of which 3 same shop | 90 |

**Limits of this evidence**

- The rule was shaped on the same seven statements.
- The test copy recognised gateways with a short name list, not with `identifiesOnePayee`. The first build step
  must repeat the run with the real check.
- The test copy did not include the two-shops check or the skip for explained credits.
- The made-up same-shop cases set the shop name directly, so they do not test name reading.
- Made-up reversals arrived within 3 days, so they cannot show whether 3 days is the right limit.
- In production, 50 of 69 refund links rest on a refund or reversal word only. How many of those are wrong is
  not established.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **Name the payment or the shop (chosen)** | Few wrong links. Some real part refunds stay unlinked |
| Link only on a shared payment ID (ChatGPT's advice) | Fewest wrong links. Clear shop refunds with no shared ID would each need confirming |
| Refund word plus one exact amount within 7 days | More links, but 7 of 95 went to a wrong purchase when the real one was missing |

Sid chose the first on 2026-12-25, and the five customer changes the same day. The gateway check, the two-shops check and the exact wording of rule 2 were
settled while writing this document.

## Building it

1. **Server and web, one release.** Migration (take the next free number when building), the rule, link and undo,
   the suggestion, the purchase details, and all five web changes. The rule never goes live without undo and the
   one-tap question on web.
2. **Phone.** The same five changes, with the same words. They reach customers only with the next store build.
   Until then, phone users keep today's question and can undo on the web. The server must keep working with
   phone apps that do not know the new fields.
3. **Count of old links.** Read-only, only on Sid's word.

The builder decides code layout, but the thresholds (180 days, 3 days, 5 letters) belong in
`ReconciliationPolicy`. Load the user's answers once per run, not once per credit.

## Checks before release

- **Before release:** run old and new rules on statements that were not used here, and read every link that
  differs. If none are available, say so in the pull request instead of calling the rule proven.
- **Each rule:** one case that links and one just outside it: 3 and 4 days, 4 and 5 letters, one and two
  possible purchases, 180 and 181 days.
- **The known failures:** refund word with only a person, rent or cash withdrawal to choose from; two shops
  whose names start with the same word; purchases and refunds through the same gateway.
- **Answers:** each of the three kinds of user answer stops a link.
- **Undo:** survives another import, edit and delete; repeated calls are harmless; another user's row gives 404.
- **Totals:** month, category and income figures before and after an unlink, for a credit with and without a
  refund word.
- **Question:** no suggestion for a credit with a refund word, an investment payment, a used-up purchase, or a
  credit marked Not sure. An answer reaches one payment only, never the sender's other payments.
- **Yes:** refuses another user's purchase, another account, a later purchase and an amount above what is left.
  Yes, undo, then Yes again works, and the link survives another import.
- **You paid:** equals what the app counts as spending, for one refund, several refunds and a full refund (₹0).
- **Screens:** web at phone and desktop width, then a real phone after the store build; keyboard and screen
  reader for every new button.
- **Order:** the same rows in any order give the same links.
- **Existing tests:** some assert today's word-only links. Each one is changed on purpose and listed in the
  pull request.
