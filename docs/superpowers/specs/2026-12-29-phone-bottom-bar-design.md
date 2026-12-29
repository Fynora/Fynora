# Phone bottom bar: open tab speaks, hides on scroll

**Status:** look picked by Sid from a tappable mock-up on 2026-12-29 ("B, open tab speaks"). This written design
waits for Sid's approval. It replaces the look in `2026-10-15-mobile-floating-tab-pill-design.md`; the room each
screen leaves at its bottom, set there, stays.

## Why

Sid asked for a redesign of the bottom bar, and for it to move out of the way while a page is read. Today the open
tab differs from the others only by a filled icon and slightly bolder 10 pt text.

## What a person sees

1. **A glass pill with four tabs:** Home, Transactions, Insights, More. The open tab is a solid dark shape (light in
   the dark theme) with its icon and name. The other three show their icon only. Tapping one slides the shape open.
2. **"+" is its own round button** to the right of the pill. It opens the same quick menu.
3. **Scrolling down slides the bar away; scrolling up brings it back.** "+" moves with it.
4. **Four places have no bar:** Ask Fyn and the step where a statement is checked (both already so), "Tell us who",
   and "Confirm your bank account". Each is one job with its own way out.

Where the tabs lead, the quick menu, the red dot on Insights and the More menu do not change.

## Rules for hiding

- Hides after about 14 pt of scrolling down, returns after about 8 pt up. Small finger movements do nothing.
- Always shown near the top of a page, at its very end, on a page too short to scroll, and whenever a tab or a page
  is opened or returned to.
- The bounce at the top or end of a list on iPhone does not count as scrolling.
- Never hides on scroll while a screen reader is on, or during the setup tour.
- Still hides while the keyboard is up, as today. With Reduce Motion on it goes and comes at once.
- The room at the bottom of a page stays the same while the bar is away, so nothing jumps.

## Size and fit

- Pill 60 pt tall, "+" 56 pt, 14 pt from the sides, 8 pt between them; at most 480 pt wide together, centred.
- Every press area is at least 44 pt. The open tab's name is 12 pt, grows with the text size up to 1.3 times, and
  shrinks to fit rather than being cut off. On a phone too narrow for icon and name, the open tab shows its name only.
- Glass on iPhone, solid on Android and with Reduce Transparency on, as every panel in the app.

## Screen readers

Every tab keeps its spoken name even when only its icon shows. The row reads as four tabs, then "Quick actions".

## Approaches

- **Chosen: one shared scroll rule that each page's main list plugs into.** It touches many page files by a line or
  two each, and a test fails if a page forgets it. The bar behaves the same everywhere.
- Hide only on the four tab pages: far fewer files, but the bar would stay put on Accounts, Reports and the rest.
- Drive the bar straight from the finger with animated lists: every list in the app would have to be replaced, and
  the bar slides over a fixed time anyway.

## Checks

- Tests first: the hiding rules at and either side of each distance; page end, short page, bounce, tab change,
  keyboard, screen reader, Reduce Motion; order and spoken names; the four places without a bar; the narrow phone.
- The setup tour rings the right tab after its shape has finished opening.
- iPhone simulator and Android emulator: light, dark, large text, a 320 pt wide phone, scroll speed on Transactions
  before and after.

## Not covered

A real phone, until a store build. It reaches customers only with that build, never over the air.

## Known cost

Three tabs show no name, so a new person has to learn their icons. The setup tour names each one.
