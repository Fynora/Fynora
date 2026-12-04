# People Part 4: choosing a share's amount — plan

**Spec:** `docs/superpowers/specs/2026-11-27-people-feature-fixes-design.md`, Part 4.

**Goal:** the share picker shows an amount field, filled with the most that fits (what is left of the
credit and of the bill). The user can lower it. `POST /people/shares` already caps and accepts it.

**Sid's decision (2026-12-03):** the field shows only when one share is being linked: the "Share of
which bill?" picker, or "Who paid a share?" with exactly one credit ticked. Several ticked: no field,
each takes as much as fits (Part 11, unchanged). No server change.

## Rules

- Most that fits = min(what is left of the credit, what is left of the bill), from `GET /people/linkable`
  (the credit's id is asked too in "Share of which bill?"). Older server (no answer): the credit's amount
  and the bill's amount.
- The field starts at the most that fits and goes back to it whenever the choice changes.
- Untouched (or typed back to the most): no amount is sent, so the server keeps its own cap (it also
  counts this pair's own earlier link, which the app cannot see).
- Accepted: rupees with up to two decimals; commas only as Indian or international digit grouping (a keypad that types "," for the point must not turn 12,50 into 1,250). Refused in the app: empty, zero, more than
  fits, three decimals or letters. The Link button stays off until it reads.
- A pair already linked (found in the web tap-through, 2026-12-04): the server replaces the pair's own
  link, so the amount is the pair's total. The app reads `GET /people/bills/{billId}/shares`, adds the
  pair's own manual link (not a rule's share) back into the most that fits, and says "₹X is linked
  already. This amount replaces it". The running total counts only what is new; the done line adds the
  replaced link back. If those links cannot be read: no field, the link takes as much as fits.
- A lowered amount is named on the Link button ("Link ₹3,000 to 1 Oct Rent", "Link ₹4,000 of 2 Oct ₹9,000").

## Tasks

1. `lib/shareAmount.ts` (web and phone): `readShareAmount(text, most)` → `{ ok, amount }` or
   `{ ok: false, message }`; `amountText(n)`. Unit tests first.
2. Web `BillPickerModal.tsx`: field, credit-left lookup, send amount; tests in `BillPickerModal.test.tsx`.
3. Phone `BillPickerSheet.tsx`: the same; tests in `BillPickerSheet.test.tsx`.
4. Suites, lint, types both apps; tap through web and iPhone simulator on a local stack.
