# The home page's film

The home page (`../../../HomeFilm.tsx`) is a plain page: ordinary markup and CSS, complete
without any of this folder. The code here lays a film over that markup after the page is drawn,
where the screen and the visitor allow it. It creates no element. It only writes styles and a few
attributes onto elements React already drew, and takes every one of them off again when the film
ends.

The design is `docs/superpowers/specs/2026-12-22-home-page-statement-film-design.md`.

## The files

| File | What it is |
| --- | --- |
| `timeline.ts` | The film's timetable, and the three easing sums. Numbers only. |
| `mode.ts` | The layout rule (wide, compact, one column) as a sum and as media queries. |
| `decide.ts` | Plain page or film: one pure decision from what is known about the visitor. |
| `fit.ts` | The search for the largest stage scale at which nothing overflows. |
| `filmPose.ts` | Where everything is at a moment of the film: a pure function of that moment and the measured layout. No browser. |
| `measure.ts` | The only code that reads sizes from the page. Produces the layout `filmPose` needs. |
| `marks.ts` | Remembers every style, attribute and text the film writes, so they can all be taken off. |
| `film.ts` | Draws one pose onto the page, through `marks`. |
| `loop.ts` | The one animation loop. Reads the scroll position once a frame and hands on a value that trails it. |
| `index.ts` | `startHomeMotion`: measures, decides, starts and stops the loop, and keeps the visitor's place when the page changes between plain and film. |

Nothing here listens for scroll events. The loop asks the browser how far the page is scrolled
once a frame.

## The timetable

Every time is in screens scrolled from the film's own top edge: at 1 the visitor has scrolled one
screen height into it. The table is `FILM` in `timeline.ts`.

| Name | From | To | What happens |
| --- | --- | --- | --- |
| `flatten` | 0 | 0.95 | Upload. The statement comes to lie flat. On a phone it is also fitted to the screen. |
| `headlineLeaves` | 0.04 | 0.42 | The first screen's words go. |
| `check` | 1 | 2.05 | The rows are read; one is held; everything matches. `CHECK` splits this stretch. |
| `sort` | 2.12 | 2.92 | Each row gets its category and the rows regroup. |
| `see` | 3 | 4.1 | The rows become one bar of where the money went. |
| `labels` | 4.02 | 4.27 | The names under the bar arrive. |
| `barPressableFrom` | 4.05 | | The bar's parts can be pressed. |
| `end` | 4.35 | | The film is over and the page scrolls on. |
| `jumpTo` | | | Where a link to a step lands: 0, 1.03, 2.15, 3.03. |
| `readFrom` | | | Where a visitor who was reading a step on the plain page is put when the film takes over: 0, 1.03, 2.42, 3.42. The first moment that step's words are whole. |

Who reads it:

- `filmPose.ts` reads every time. It is the only place a time becomes a position.
- `index.ts` reads `end`, `jumpTo`, `readFrom` and `railFrom`, to say which step the film is at,
  where a link to a step goes, and where a visitor of the plain page is put.
- `home.css` holds the film's length once more, because CSS cannot read a TypeScript file: the
  film's section is `535svh` tall, which is `(PINS.film + 1)` screens. `stage.test.ts` fails if
  the two disagree.

## Changing a scene

1. Change its times in `timeline.ts`. Nothing else holds a time.
2. Change what it does in `filmPose.ts`, test first in `filmPose.test.ts`. The function is pure,
   so a test is a moment, a layout and the pose expected.
3. If the scene needs a new thing drawn, add the field to `FilmPose`, and write it to the page in
   `film.ts` through `marks`, never directly. Anything written another way is left behind when
   the film ends.
4. How a thing looks when it is still belongs in `home.css`, under `.home-film[data-film]`.
5. Run the browser checks (`e2e/home`, see `e2e/README.md`). `mockup.spec.ts` compares the film
   with the approved mock-up to the pixel. A change made on purpose gets a row, with its reason,
   in `e2e/home/fixtures/mockup-differences.md`.

One timing is worked out, not written down. In one column a statement that starts under the foot
of the first screen (a short phone) comes up sooner than `flatten` says, by just enough to have
taken a quarter of the screen's height by the time the headline has gone
(`SEEN_ONCE_HEADLINE_GONE` in `filmPose.ts`). A statement that already shows on the first screen
keeps the timetable's pace.

The first screen is a special case. The plain page's first screen is the film's first frame:
same words, same sizes, same place. A change to either must be made to both, and
`e2e/home/film.spec.ts` compares them at every size the film shows at.

## Switching the pin off

The film holds the screen still for 4.35 screens of scrolling. That is a setting.

- **Shorter or longer:** change the times in `FILM`, then `PINS.film` and the `535svh` in
  `home.css` to match.
- **Off on phones:** set `PHONES_PLAIN` to `true` in `decide.ts`. Phones get the plain page.
- **Off for everyone:** stop calling `startHomeMotion` in `HomeFilm.tsx` (the effect commented
  "The film"). Nothing else changes: the plain page, with the four steps one under another, is
  the film's off state and is complete without it.

## When the film shows

`decide.ts` says film only when all of these hold: the visitor has not asked for less movement;
the browser has everything in the table below marked must-have; the stage fits the screen with
readable text (`fit.ts`, down to 85% of full size, text never under 10.9px and statement text
never under 9.5px); and the visitor is at the top of the page. Otherwise the page stays plain. A
visitor who arrives part-way down gets the film once they are back at the very top.

Which screen sizes get the film is recorded in `e2e/home/baseline.json` and checked on every
run.

A visitor who leaves the home page with the film showing and comes back with Back is put by the
browser at the height they left at. The page starts plain, and the plain page is shorter, so the
same height is a different place. `index.ts` notes the place as the film ends and scrolls the
plain page to it (`left`). `HomeFilm.tsx` ends the film in a layout effect's cleanup so that the
note is taken before the app scrolls for the next page.

The film can also be taken away while the visitor is in it: a small phone turned on its side is
too short for it, the device starts asking for less movement, or the page is printed. The page
is then the plain page at the step the film was at. When the film comes back, the browser has
kept the height the page was scrolled to, not the place, and the plain page is already laid out
for the new screen, so the step read off it would be another one. `index.ts` keeps the place the
film was at (`kept`) and, while the visitor has not scrolled since, returns to that very moment.
Once they have scrolled the plain page, they are put at the step they are reading, at its
`readFrom` time.

The end of a print, or a device that stops asking for less movement, brings back only a film
that was taken away part-way (or one that was at the top of the page). A visitor who never had
the film on this page is not pulled into it part-way down: for them it is the page's first look
again, which waits for the top. A change of the screen's size is different on purpose: someone
who turns their phone gets the film from wherever they are.

Whether they have scrolled is not read off the height at the moment the screen changes: WebKit
moves the page by itself when a window changes height. While a place is kept, the loop (still the
only one, and still no scroll listener) looks once a frame, draws nothing, and takes a move for
the visitor's only on a screen of the size last measured. It stops at the first such move.

## Printing

On paper the pinned stage is one frame followed by four screens of nothing, and the words of the
other steps are not printed. `index.ts` listens for `beforeprint` and `afterprint`: the page is
the plain page while it prints, and the film again afterwards.

## When the film goes wrong

A stage the film cannot draw on would sit pinned and still for five screens of scrolling, which
is worse than no film. So nothing in `index.ts` lets an error out. If measuring or drawing
throws, or `film.ts` cannot find a part it moves, the page becomes the plain page at the place
the visitor was, the film is not tried again on that page, and the error is reported once with
`reportError`, where the page's error monitoring hears it.

## Screen readers

The words of all four steps stay in the page in story order at every moment: a step that is not
on screen is see-through, not hidden, and only its links and buttons leave the tab order. A
number that is part-way through counting is hidden from screen readers (`aria-hidden`) until it
shows its whole value. The heading of the last step holds such a number, so while the film shows
it carries its whole sentence as `aria-label`.

Not yet checked with a real screen reader.

## What is written every frame besides position, scale and opacity

Position and scale are `transform`; a frame that only changes those and `opacity` costs the
browser no layout. These cost more, and each is kept on purpose:

| What | Where | When | Why it is kept |
| --- | --- | --- | --- |
| `width`, `height` of a row's face | 12 elements | while the rows become the bar (`see`) | The row's paper grows into its part of the bar. A scale would stretch its rounded corners. |
| `background` of a row's face | 12 elements | the same stretch | The paper takes its category's colour (`color-mix`). |
| `box-shadow` of a lifted row's face | 4 elements, wide and compact only | the first half of `flatten`, 0 to about 0.43 | The shadow fades as the row settles onto the paper. |
| `height`, `--hf-rh`, `--hf-fit` of the statement | 1 element, one column and compact only | `flatten`, 0 to 0.95 | The statement starts at the plain page's size and is fitted to the screen as it comes to lie flat. Beside the words on a wide screen these never change. |
| `--hf-paper`, `--hf-paper-z`, `--hf-beam`, `--hf-beam-y`, `--hf-glint`, `--hf-glint-x` | the statement and the bar | their scenes | They drive pseudo-elements (the sheet of paper, the reading beam, the glint), which script cannot style directly. |
| The text of five counters | 5 elements | while each counts | The number shown is the film's. |

`marks.ts` writes a value only when it differs from the last one written, so a thing that is
still costs nothing.

In one column `--hf-fit` is used in two halves by the stylesheet: the type goes small over the
first half, the columns narrow over the second. They must not change together. Chromium on Linux,
on an ordinary screen, draws every letter a whole number of pixels wide, so a number at 11.7px is
as wide there as at 12.5px, and it was cut in a column already narrowed for 11.7px. No browser on
a Mac shows this, so the browser checks also measure the dates and numbers that way themselves
(`geometry.ts`, "where letters are whole pixels wide").

None of this has been timed on a real phone yet. That check is in the design's "By hand" list
and comes before the page is switched on for visitors.

## What the film needs from the browser

The oldest browsers the web app is built for: Chrome 111, Edge 111, Firefox 114, Safari 16.4,
iOS 16.4. That is the default build target of the Vite version installed here (8.4.4:
`chrome111`, `edge111`, `firefox114`, `safari16.4`, `ios16.4`, read from
`node_modules/vite/dist/node`); `vite.config.ts` sets no target of its own.

First versions below are from MDN's browser-compat-data (the `mdn/browser-compat-data`
repository, read on 2026-12-23). Edge follows Chrome and iOS follows Safari in that data.

| Feature | Chrome | Firefox | Safari | On the oldest target | In `supported()` |
| --- | --- | --- | --- | --- | --- |
| `svh` units | 108 | 101 | 15.4 | works | must-have, asked |
| `overflow: clip` | 90 | 81 | 16 | works | must-have, asked |
| `color-mix()` | 111 | 113 | 16.2 | works | must-have, asked |
| Media queries in range syntax, `(width >= 800px)` | 104 | 102 | 16.4 | works | must-have, asked |
| `transform-style: preserve-3d` | 36 | 16 | 9 | works | not asked |
| `clamp()` | 79 | 75 | 13.1 | works | not asked |
| `:is()` | 88 | 78 | 14 | works | not asked |
| `inset` | 87 | 66 | 14.1 | works | not asked |
| `position: sticky` | 56 | 32 | 13 | works | not asked |
| `text-wrap: balance` | 114 | 121 | 17.5 | has a fallback: the headline wraps as ordinary text | not asked |
| `overflow-anchor` | 56 | 66 | none before 27 | has a fallback: a browser without it does not anchor, which is what the rule asks for | not asked |

The page uses none of `@property`, `mask-composite`, the standalone `rotate` property, `:has()`
or container queries. (`@property` would not do: Firefox has it only from 128.)

`supported()` in `measure.ts` asks the four must-haves, plus `ResizeObserver`,
`IntersectionObserver` and `matchMedia`. The first two it asks in the stylesheet's own words,
`(height: 100svh) and (overflow-x: clip)`: `home.css` puts its wide and compact layouts inside
that same `@supports`, so the film can never run in a browser that is drawing the one-column
page at a wide size. The range-syntax question is there because a browser that cannot read the
layout queries answers "no" to all of them and would look like a screen with no layout at all.

Not tried in a real browser at the oldest versions.
