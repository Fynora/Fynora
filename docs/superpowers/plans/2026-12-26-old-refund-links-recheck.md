# Cleaning up old refund links: the plan

**Done on 26 December 2026.** The job was added in #3006, tried, then applied with the owner's approval at each step. The result matched the trial, no customer was skipped, and the count afterwards found no old link without evidence. The job is now removed from the code; it can be read in #3006.

To put a link back, look in `audit_logs` for the action `REFUND_LINK_RECHECKED`. Each row names the refund (`entity_id`) and holds the old purchase, the old status and the new purchase, until the audit details are wiped after the normal retention period.

## Why

Before 25 December, Fynora could link a refund to a purchase only because the text said "refund". The new rule needs real evidence, such as the same reference number or the same shop. It does not look at refunds that are already linked, so the old links are still there.

A read-only count on 26 December found that most of the old links have no evidence under the new rule.

"No evidence" does not mean "wrong". Nobody has read these rows.

## What changes for the customer

For each old link, one of three things happens:

1. **It stays.** The new rule finds the same purchase.
2. **It moves.** The new rule finds a better purchase.
3. **It is removed.** The new rule finds no purchase it can prove.

A removed refund whose text says "refund" or "reversal" still lowers spending. It does so in the month and category of the refund itself, not of the old purchase. (A tax refund is the exception: it counts as income.) So most of the change is money moving between months and categories.

A removed refund whose text has no such word goes to "Money not counted yet", where the customer may get the one-tap question.

Links the customer made or confirmed are never touched.

## How to do it

| Option | Good | Bad |
|---|---|---|
| **A. Recheck with the app's own rule (recommended)** | Uses the real rule, can be tried first without saving, can be undone | Needs a small server change |
| B. A database script | Quick | Needs a second copy of the rule in another language, and the two could disagree |
| C. Leave it to customers | No work | They would have to spot the doubtful links themselves |

## How option A works

One small server job with three settings: **off**, **trial** and **apply**. It ships switched off.

For each customer who has old links:

1. Lock that customer's matching, so an import cannot run at the same moment.
2. Note the current links and the spending of each month and category.
3. Remove the old automatic links, together with their entries in the link history (matching skips a pair that is still recorded there), and run the normal matching again.
4. Compare the links and the months with what was noted.
5. In **trial**, cancel everything, so nothing is saved. In **apply**, save it.

A link made by the new rule is marked with its evidence, and old ones have no mark. So the job knows which links are left, and running it twice changes nothing more.

### Safety

- **All or nothing for each customer.** If anything fails, that customer's data stays as it was.
- **Refund links only.** If the recheck would change anything else, such as a transfer or a duplicate, the job skips that customer and reports it.
- **It can be undone.** For every link that moves or goes, the job records the old and the new purchase in the audit log.
- **Deleted accounts are left alone.** Normal matching does not read them, so their links could not be remade.
- **No private details in the logs.** The report says "customer 1" and gives counts and percentages. It has no names, amounts or payment text.

### What the trial shows

For each customer:

- how many links stay, move or are removed
- how many months change, and by what percentage
- the biggest change in any one category
- whether the customer would be skipped, and why

## Steps

1. **Build the job, switched off.** Test it on made-up data: a link that stays, one that moves, one that is removed, a link the customer confirmed, a part refund, two refunds for one purchase, a deleted account, a failure halfway, and running it twice. Open a pull request.
2. **Run the trial in production.** Needs the owner's approval. Saves no changes to customer data.
3. **Look at the results together.** Decide whether to apply, and whether to tell the customers affected.
4. **Apply.** Needs the owner's separate approval. Then run the 26 December count again: old links without evidence should be 0, apart from any customer the job skipped.
5. **Remove the job** in a small follow-up pull request, once the numbers are confirmed.

## Not included

- Changing the new refund rule itself.
- Rechecking transfers, duplicates or card bill payments.
- Messages to customers. That is decided after the trial, when the size of the change is known.
