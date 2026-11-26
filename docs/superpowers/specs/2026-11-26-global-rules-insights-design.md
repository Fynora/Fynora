# Global Rules: show what each rule does, and where rules are missing

Status: ideas approved by Sid on 2026-11-26 ("both, build all of them"). This design waits for his approval.

## Why

An admin opens Global Rules for two jobs:
- **Adding rules** for merchants that customers still have to sort by hand.
- **Checking** that the existing rules are right.

The page helps with neither today:
- **Matches** is a lifetime counter that only goes up (`category_rules.match_count`). It can't say whether a rule still does anything.
- **"Test this rule"** only checks a piece of text the admin types in, never real purchases.
- **No search or filter**, and a long paragraph sits on top of the table.

## What we know from the code

- **Which rule set a category.** Every transaction records it: `transactions.decision_source = GLOBAL_RULE` plus `decision_rule_id`. This is set only for ASSIGN_CATEGORY and MARK_INVESTMENT rules. MARK_TRANSFER, ADD_TAG and MARK_SUBSCRIPTION rules leave no per-purchase record, so for those the page keeps only the lifetime counter.
- **Customer changes are lost.** When a customer changes a category a rule set, the row becomes MANUAL and `decision_rule_id` is cleared. The audit row keeps only the previous category, not the rule. So we can count customer changes only from the day this ships.
- **Rule order.** Global rules are checked in order of priority, then comparison value (A to Z), then id (`findByScopeOrderByPriorityAscComparisonValueAscIdAsc`). A customer's own rules come first.
- **Merchant names that need a rule.** Merchant Intelligence already lists names where 20% or more of purchases are still to sort, bought from by at least 3 customers (`MerchantCatalogQuery`, filter NEEDS_SORTING).

## What we build

### PR 1: see what each rule does, find missing rules
1. **Summary line:**
   - rules on and off;
   - purchases the global rules set in the last 30 days, and their share of all purchases in those 30 days;
   - rules that set no purchase today.
2. **Live numbers per rule**, next to the existing lifetime count:
   - purchases it sets today;
   - customers ("fewer than 3" for 1 or 2, the same floor as other admin pages);
   - last 30 days;
   - when it last matched.

   Rules that leave no per-purchase record show a dash with a note saying why.
3. **"Needs a rule" panel:** the top 10 Merchant Intelligence names that need a rule, ordered by customers.
   - Each has a **Create rule** button that opens the form already filled in (DESCRIPTION contains the name).
   - A name an enabled global rule already matches is marked "a rule matches this name". Customers' own choices outrank global rules there, so a new rule would not help.
4. **Search, filters and sort:**
   - search the rule text and category;
   - filter: All, On, Off, Sets nothing, Clashes (Clashes arrives in PR 2);
   - sort: order checked (default), purchases, last matched.
5. **"How rules work":** the paragraph folds into a toggle, closed by default.

### PR 2: check a rule before and after saving
6. **Preview before saving.** In the rule form, show what the rule would catch: "would match 214 purchases from 31 customers; 40 of them are still to sort".
   - Real purchases are narrowed in SQL first, then checked with the same matching code the engine uses (`RuleEngineService`), so the preview never disagrees with the real result.
   - The preview reads only and changes nothing.
   - It never lists customers or their purchases, only counts.
7. **Clashes.** Two enabled global rules on the same field where one's text contains the other's (e.g. "amazon" and "amazon prime") and the actions differ.
   - The page says which one is checked first, so wins.
   - Shown as a tag on both rows and as the Clashes filter.
8. **Customer changes.** From the day this ships, count each time a customer changes a category a global rule set.
   - New columns `override_count` and `last_overridden_at` on `category_rules` (migration V338, checked free on 2026-11-26).
   - The page shows "changed by customers N times since <ship date>", never earlier numbers it does not have.

## Not doing

- No customer names, emails or purchase details anywhere on this page, only counts.
- No automatic rule creation and no automatic switching off. The admin decides.
- No change to how rules match or which rule wins.

## Approaches considered

- **Live numbers computed when the page loads, in one grouped SQL query (chosen).** Exact and always current. Cost: one query over transactions grouped by `decision_rule_id`. At the size measured on 22 Nov (1,000,033 local test transactions), similar grouped queries took about 1 second.
- **Store counts on each rule and update them as categories change:** fast to read, but every place that changes a category would have to keep them right. It would drift, and there are many such places.
- **Show only the lifetime counter, plus a "reset counter" button:** cheap, but it loses history and still says nothing about today.

## Left to the builder

- Exact copy, layout and test cases.
- The page size of the "Needs a rule" panel, if 10 reads badly.
