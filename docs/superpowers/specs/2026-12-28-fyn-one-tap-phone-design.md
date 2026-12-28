# Ask Fyn in one tap on the phone

Approved by Sid in chat on 2026-12-28 ("Make it one tap", then "Yes, both"), from a mock-up.

## Why

Ask Fyn sits in the More section. App 1.2.6 adds a bar on Home and a row in the + menu, but from Transactions
and Insights it is still two taps, and opening it moves the person to the More section, so Back does not return
them to what they were looking at.

## What

1. **A button at the top right of Transactions and Insights.** On Transactions it is also in the bar that stays
   while the list scrolls. Home keeps its bar, More its row, and the + menu its row. Import gets no button: nobody
   should be led away halfway through a statement. The bottom bar does not change. The button shows only while
   Ask Fyn's ready answers are on.
2. **Fyn opens over the screen it was opened from.** Closing it shows that screen as it was: same place in the
   list, same filters, same month.
3. **The first question fits that screen**, from questions Fyn already answers without AI:
   - Home: how much was spent in the month on the page.
   - Transactions: the largest category of the month.
   - Insights: the month on the page and the one before it, side by side.
   The rest of the usual questions follow. The + menu uses the tab it was opened on.

## Approaches

- **Chosen: Fyn as a screen above the tabs.** Swipe back and Android's back button work by themselves, and the
  tabs under it keep their state. Links and notifications go to a tab by name while Fyn is open, so the app lets
  them reach the tabs under it.
- Fyn stays in More and Back jumps to the earlier tab: swipe back would still land in More, and More would open on
  Fyn later.
- A pop-up over the page: every link inside Fyn would first have to close it, and Past chats is a pop-up already.

## Left out

A floating button (it covers amounts) and a place in the bottom bar (Sid asked for that bar not to change).
No server change. Reaches phones with the store build after 1.2.6.
