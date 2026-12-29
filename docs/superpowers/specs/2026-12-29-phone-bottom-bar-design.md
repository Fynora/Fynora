# Phone bottom bar: open tab speaks, follows the scroll

**Status:** look picked by Sid from a tappable mock-up on 2026-12-29 ("B, open tab speaks"),
and its motion the same day ("2, follows finger"). This written design waits for Sid's approval. It replaces the look in `2026-10-15-mobile-floating-tab-pill-design.md`; the room each
screen leaves at its bottom, set there, stays.

## Why

Sid asked for a redesign of the bottom bar, and for it to move out of the way while a page is read. Today the open
tab differs from the others only by a filled icon and slightly bolder 10 pt text.

## What a person sees

1. **A glass pill with four tabs:** Home, Transactions, Insights, More. The open tab is a solid dark shape (light in
   the dark theme) with its icon and name. The other three show their icon only. Tapping one slides the shape open.
2. **"+" is its own round button** to the right of the pill. It opens the quick menu, which gets a new look (below).
3. **The bar follows the finger.** It sinks as far as the page is scrolled down and rises as far as it is scrolled up;
   a slow scroll moves it slowly. "+" moves with it.
4. **Four places have no bar:** Ask Fyn and the step where a statement is checked (both already so), "Tell us who",
   and "Confirm your bank account". Each is one job with its own way out.

5. **The back button on pages under More is an arrow only.** iPhone wrote the last page's name beside it, so "More"
   showed twice: at the top and on the open tab. Holding the arrow still lists the pages by name.

Where the tabs and the quick menu lead, the red dot on Insights and the More menu do not change.

## How the bar moves

- It moves one point for each point scrolled, between fully shown and fully off the bottom of the screen.
- When the page stops with the bar part way, it settles in about 0.4 seconds: back up if less than half is gone, away
  if more. A flick is one movement; the bar settles when the page stops, not when the finger lifts.
- Always fully shown near the top of a page, at its very end, on a page too short to scroll, and whenever a tab or a
  page is opened or returned to.
- The bounce at the top or end of a list on iPhone does not count as scrolling.
- Never moves while a screen reader is on, or during the setup tour.
- Still hides while the keyboard is up, as today.
- With Reduce Motion on it still follows the finger, but settles at once instead of gliding.
- Fully away, it cannot be pressed.
- The room at the bottom of a page stays the same while the bar is away, so nothing jumps.

## Quick menu

Sid, 2026-12-29: the menu's title must look different from its choices.

- "Quick actions" is a small grey heading.
- "Import statement" is one large dark card (light in the dark theme) with "PDF or CSV from your bank" under it.
- "Add transaction", "Add goal" and "Ask Fyn" are three tiles, each with its icon. Two tiles while Ask Fyn is off.
- At large text sizes the tiles become full-width rows, so no name is cut off.
- It opens, closes and leads to the same places as today: a tap outside, or Android back, closes it. The small handle
  drawn in the mock-up is left out, because the menu cannot be dragged.

## Size and fit

- Pill 60 pt tall, "+" 56 pt, 14 pt from the sides, 8 pt between them; at most 480 pt wide together, centred.
- Every press area is at least 44 pt. The open tab's name is 12 pt, grows with the text size up to 1.3 times, and
  shrinks to fit rather than being cut off. On a phone too narrow for icon and name, the open tab shows its name only.
- Glass on iPhone, solid on Android and with Reduce Transparency on, as every panel in the app.

## Screen readers

Every tab keeps its spoken name even when only its icon shows. The row reads as four tabs, then "Quick actions".

## Approaches

- **Chosen: the bar is moved by the page's own scroll, on the phone's drawing thread.** The main list of each page
  (about 40 page files) is swapped for a shared version that reports its scroll straight to the bar, with no trip
  through the app's JavaScript. A test fails if a page uses a plain list. This is what keeps it smooth on slow phones.
- Report the scroll through JavaScript: smaller change, but the bar would lag behind the finger when the app is busy.
- Soft glide, a timed slide started by a small scroll: less work, shown to Sid as motion 1, not picked.

## Checks

- Tests first: following down and up; settling at, just under and just over half; page end, short page, bounce, tab change,
  keyboard, screen reader, Reduce Motion; order and spoken names; the four places without a bar; the narrow phone; the
  quick menu with and without Ask Fyn.
- The setup tour rings the right tab after its shape has finished opening.
- iPhone simulator and Android emulator: light, dark, large text, a 320 pt wide phone, and scroll
  smoothness on Transactions before and after. If the bar stutters on Android, Sid is told before the pull request opens.

## Not covered

A real phone, until a store build. It reaches customers only with that build, never over the air.

## Known cost

Three tabs show no name, so a new person has to learn their icons. The setup tour names each one.
