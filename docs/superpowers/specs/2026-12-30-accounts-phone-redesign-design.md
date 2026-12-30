# Accounts redesign, phone app

Date: 2026-12-30. Status: look approved by Sid on 2026-12-30; this design is waiting for approval. Nothing here is built.

Mock-up (version 1, light and dark, large text, made-up data): https://claude.ai/artifact/QKNyATeCqpVgfD9F9D1Cp2

Checked against `main` at `99395de90` by reading the code. No tests were run for this document. The web page this
follows is `2026-12-29-accounts-web-redesign-design.md` ("the web design"), which is live. Where this document is
silent, the web design's rule holds.

## 1. Why

- Each account is a tall card with its own Edit and Delete, so about two fit on a screen.
- No balance says where it came from or how old it is.
- **The phone still shows a figure for a bank account or wallet whose balance is not known**, while the net worth it
  gets from the server already leaves that account out. The phone knows this rule for cards only.
- Adding by hand cannot choose a bank or give the last four digits, so a later statement may open a second account.
- A credit limit or due date cannot be emptied, and an edit on the phone can overwrite a newer one made on the web.
- The delete question does not say what is lost.

## 2. Goals and limits

Goals: see net worth and all accounts at once; open one for the rest; never show a figure that is not known, on any
phone screen; say the same things as the web, word for word.

Limits:

- **No server change.** Everything needed is already sent and accepted.
- Net worth is the server's own figure, never a sum made on the phone.
- Nothing the screen can do today is lost, except the two things in section 11.
- Screenshots stay blocked here.

Not in this work: Investments beyond the note in section 7, Bank Sync itself, the Import tab's steps, and a history of
balance corrections.

What would make this a failure even if it works: a customer takes an old or incomplete figure for the money they have
today, or the phone and the web disagree about the same account.

## 3. Approaches considered

| Approach | For | Against |
|---|---|---|
| **A. Short rows, one sheet whose content is replaced (chosen)** | The list stays behind it. No window opens on a window, which has failed on iPhones before. Same way as Statement History. | The sheet has several faces to build. |
| B. A new full screen for each account | Room for everything; the usual Back. | Longer way round to compare two accounts, and forms would still need a sheet. |
| C. Keep the cards, add dates and "not known" | Smallest change. | Still two accounts to a screen; repeated buttons stay. |

## 4. The screen

From top to bottom: a back arrow and "Add account"; the title; the net worth card; the two groups; the Plus offer
(section 8). It scrolls with `TabScrollView`, so the bottom bar follows the finger. Pulling down refreshes; today's
screen has no pull to refresh.

### 4.1 Net worth card

- The Dashboard summary's `netWorth`, and three lanes on one scale: "In your accounts", "Investments", "Owed on cards".
  The bars are only a picture. The amounts beside them are read out.
- "Incomplete: 1 account and 1 card not known" opens the first unknown account.
- One line gives the oldest and newest balance dates and, when it is over 45 days old, names the oldest account as a
  link.
- With nothing known at all it says "Not known", not ₹0.

### 4.2 The list

- "Bank accounts and wallets", then "Credit cards", in the server's order. Investments are not listed.
- A row: logo, name, bank and last four digits, balance, and one line: "On 30 Nov", "30 Nov + 2 after",
  "You entered, 12 Dec", "Worked out, 30 Nov", "Pay by 4 Jan", "Balance not known". Amber when over 45 days old.
- The whole row is one button. At large text sizes the balance moves under the name.
- "Which bank is this?" stays under its row. "Choose bank" opens a form with only the bank in it, as on the web, not
  the whole of Edit details. Choosing "Other bank" again also counts as an answer, as today.

## 5. The sheet

Up to about nine tenths of the screen. It closes with the button, a tap outside, and Android's back button. Inside a
form, Android's back goes to the details first. The mock-up's small handle bar goes, as in Statement History: no sheet
in the app can be dragged.

In order: logo, name, bank; the balance and where it comes from; the limit bar for a card; a note when the balance is
old; the chart; "Import a statement"; transactions and statements with counts; the facts; "Edit details", "Correct the
balance", "Delete account".

- **Not known:** what to do and "Enter the balance" or "Enter the amount" come first.
- **Chart:** the web's rule (`accountMonths.ts`): up to 12 months, three known months or more, a dashed bar where no
  statement ends. Pressing a bar shows its month and amount. Bars are narrower than 44 pt with 12 months, so the
  whole height of each column is pressable, and a screen reader gets the chart as one adjustable item, month by month.
- **Import** opens the Import tab plainly. A Bank Sync account shows no import button unless its sync has stopped.
- **Transactions** opens the Transactions tab for this account. That filter (`accountId`) exists.
- **Statements** opens Statement History on this account. The screen can already show one account, but nothing can ask
  it to; it gains an `accountId` in its address.

If the open account goes away, for example deleted on the web, the sheet closes and the screen says so.

## 6. Actions

All four use the web's words, checks and messages (web design, section 6).

- **Add.** A choice first: import, or by hand. By hand: type, name, bank (optional for a wallet), balance, last four
  digits, then "More details". Changing the type or choosing a bank keeps what was typed. An empty balance is sent as none,
  and a typed 0 counts. The same bank, type and digits as another account asks before adding. One key per opening of
  the form, so pressing again after a lost reply does not make two.
- **Edit.** Name; a card's limit and due date, each with "Clear"; then "How we recognise its statements", with the
  warning once something there changes. The type cannot change. A Bank Sync account's bank, digits and IFSC are locked.
- **Correct the balance.** The figure Fynora has now, and what happens to it later.
- **Overdrawn.** The iPhone number pad has no minus. A switch, "This account is overdrawn", sits under the balance for
  a bank account, when adding and correcting. A card in credit stays possible: the correct form has "The bank owes me"
  in the same place.
- **Delete.** The app's own question box, with only the lines true for that account. Then the sheet closes and the row goes.
- **Changed somewhere else.** The version is sent. If it is old, nothing is saved, the present figure is shown and
  what was typed stays.

Closing a form with something typed in it asks "Leave without saving?". The web does not ask; on a phone a stray tap
outside the sheet is easy. While saving, closing is off and a second press does nothing.

After any change everything refreshes that `invalidateFinancialData` refreshes today. Statements and coverage are
already in it.

## 7. "Not known" everywhere on the phone

The one rule, `isBalanceUnknown`, replaces the cards-only one in every place that shows an account's balance:

| Where | Change |
|---|---|
| Home, "Net worth" | An unknown account says "Balance not known". "Add it" opens Accounts on that account. The note under the total counts accounts too. |
| Import, choosing an existing account | "Balance not known" in place of the figure. |
| Investments, net worth card | The note counts accounts too. |
| Older Home screen (`ClassicDashboardScreen`) | A note under "Total balance" when accounts are left out. |

"Add it" on Home opens a small sheet of its own today (`AddAmountOwedSheet`). It goes, since only Home and Accounts use it.

## 8. Plus

**Plus cannot be bought in the iPhone app today** (`iosPurchases.ts`; the Apple side is not finished). A price or a
"See Plus" button there would lead nowhere.

| | Android, or iPhone once purchases are on | iPhone today |
|---|---|---|
| Free, both places used | The offer card under the accounts | No card |
| "Add account" on Free with both used | "Add a third account with Plus", price, "See Plus" | "Free holds two accounts", and that statements can still go into those two. No price, no button. |

- The price is the Plan screen's own: the list price, or Google Play's first-month offer when there is one
  (`usePlusOffer`). **By the month only.** The phone does not sell the yearly plan, so the mock-up's "or ₹1,999 a year"
  goes.
- "See Plus" opens the Plan screen.
- Never for Plus customers, while the plan is not known, or on the first-time screen.
- Someone who left Plus with more than two accounts sees them all: "5 accounts. Free adds up to 2."
- The server decides. Its refusal (`ENTITLEMENT_002`) shows the same face.

## 9. Loading, failing and offline

- Loading shows the new screen's shape.
- Accounts fail: "We couldn't load your accounts" and "Try again", never the first-time screen.
- The total fails: the list works, and the card says so. No sum takes its place.
- Statements fail: no chart, one line and "Try again".
- Accounts and the summary are already kept on the phone for up to 24 hours, so they show at once on opening and are
  then refreshed. When that refresh fails, a line says the figures may be out of date.
- No accounts: the approved first-time screen. Someone with only investments sees it under their net worth.

## 10. Look and access

- The app's own parts: `GlassScreen`, `Card`, `Button`, `BankLogo`, `AppModal`, `AppAlert`, the shared type sizes and
  colours, in both themes. Where Statement History's sheet has a part that fits, both use one copy.
- Every button is at least 44 pt, or has its touch area widened to that.
- A row is read as one sentence, "ending 4821" and not the dots. Focus starts at the sheet's title and returns to the row.
- With the keyboard open, the field being typed in and its message stay in sight.
- Less motion, less transparency and haptics follow the app's rules.

## 11. What goes

- **Show and Hide on the account number.** The last four digits always show, as on the web. Fynora never holds the full number.
- **Adding an Investment here.** The Investments screen has its own form. The choice here made one without its kind.
- `AccountFormSheet.tsx` and `AddAmountOwedSheet.tsx`, with every rule in their tests kept or its removal explained.

## 12. Building it

Two pull requests, each leaving the app working.

1. **Rules, types and "not known" everywhere (section 7).** The web's `accountWords.ts` and `accountMonths.ts` come
   over with their tests and join `scripts/check-shared-client-files.py`, so the two apps cannot drift apart. Both
   import a few helpers the phone lacks or has in another form (`people.ts`, `statementMonths.ts`, `utils/date.ts`,
   `ledgerAddress.ts`); those few move to small shared files first. The phone's types gain the fields the server already sends.
2. **The screen, sheet and forms**, under `src/screens/accounts/`, plus the Statement History address.

It reaches customers only with the next store build. Pull request 2 can be reverted alone.

## 13. How we will know it is right

- The web's own cases run on the phone's copies of the rules.
- For the same data, net worth, dates, words and delete lines are the same as the web's.
- Not known: each type, a typed 0, and an older server that sends none of the new fields.
- Amounts: 1,00,396.53, 0, overdrawn, a card in credit, and text that is not a number.
- Two quick presses, a lost reply, and an account changed or deleted on the web while a form is open.
- Free, Plus, plan loading, plan failed, more than two accounts on Free; Android and iPhone.
- Every test of today's screen and form is gone through one by one: kept, moved, or removed with the reason.
- Looked at on an iPhone simulator and an Android emulator with made-up accounts: small and large phones, both themes,
  largest text, keyboard open, 1 and 12 accounts.
- A real phone with a store build is a separate check, and is not claimed until someone has done it.

## 14. Choices made here, open to correction

1. On an iPhone, no price and no Plus button until Apple purchases are on (8).
2. "Leave without saving?" when a form has something typed in it (6).
3. A switch for overdrawn, in place of typing a minus (6).
4. "Add it" on Home opens Accounts, not a small sheet of its own (7).
5. Only the monthly price on Android, as the phone sells no yearly plan (8).
6. A finished delete closes the sheet and does not open the next account, as in Statement History (6).
