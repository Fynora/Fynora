# The home page's film

The home page (`../../../Landing.tsx`) is a plain page: ordinary markup and CSS, complete
without any of this folder. The code here lays a film over that markup after the page is drawn,
where the screen and the visitor allow it. It creates two elements, both canvases (see "The
background canvas" and "The dots"), and no other. Apart from that it only writes styles and a
few attributes onto elements React already drew, and takes every one of them off again when the
film ends.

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
| `sections.ts` | What moves in the sections after the film: the category names, the headings, the "never" lines, the plan cards and the price. Run by the same loop. |
| `canvasGate.ts` | Whether the film may have a canvas: the one rule, and the count of late frames it goes by. |
| `webgl.ts` | What both canvases share: asking the browser for a context a graphics card draws, building a program, and keeping one context per canvas for the page's whole life. |
| `silk.ts` | The background canvas: slow folds of light drawn with WebGL, behind the page. |
| `dust.ts` | The dots: specks of light over the film that go into the statement's rows, fly with them to the bar, and close into a rupee sign at the ending. |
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
- **Off for everyone:** stop calling `startHomeMotion` in `Landing.tsx` (the effect commented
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
plain page to it (`left`). `Landing.tsx` ends the film in a layout effect's cleanup so that the
note is taken before the app scrolls for the next page.

A reload is the same trap, and nothing in memory outlives it. Seen before it was handled, at
1440x860 and 390x800: a visitor reading the months came back in the section about what Fynora
never does. So the place is also noted in the page's own history entry (`reloadNote.ts`), which
a reload keeps and which goes when the tab does. Nothing is written to the browser's storage and
no cookie is set, so the Cookie Policy's list of stored values is unchanged.

- **When it is written.** Once the page has stood at one height for 0.4s of frames, once for each
  rest, and again as the page is hidden (`pagehide`, and the tab going out of sight, which is the
  last a tab dropped by a phone's browser hears). Chromium keeps nothing that is written as the
  page goes, so there the note from the last rest is the one that counts: a visitor who reloads
  within 0.4s of scrolling comes back at the same height, as before. WebKit keeps both.
- **When it is taken out.** When the film goes off (a plain page reloaded comes back where it
  was by itself), when the page is hidden at its top, and by the start that reads it.
- **Whose note it is.** The note says which page wrote it (the moment that page was opened). A
  start uses only a note from another page, and only when the film's own memory for Back has
  nothing.
- **When it is used.** Not before the page has loaded. The browser puts the page at the height
  it was left at as loading ends; seen in Chromium, a visitor scrolled to their place before
  that was put back at the old height. From then, for 0.3s of frames, a page standing within
  150px of the height it was left at (late fonts moved it 54px and 104px in WebKit on a slow
  machine), or at its end when it is too short to be scrolled that far, is scrolled to the
  place. After that the note is given up, and a visitor who has scrolled is left where they are.
- **The swap comes first.** The page a reload shows first is the prerendered one, and the app
  then puts its own in its place. Seen in WebKit at 1440x860 and 390x800: on that swap a reader
  within the film section's height of the page's foot was moved up to exactly that far from the
  foot (from 11149 to 8619), on the plain page with no film code involved. The film page is
  taller than the plain one, so the browser puts a reader left far down it at the plain page's
  foot. The swap then moved them, and the look after loading found the page at neither the
  noted height nor its end. `useTopShiftGuard` now puts the reader back where they were as the
  swap is made, before the frame is drawn.
- The page that loads is the plain one, as after Back: the film does not start under a visitor
  who is not at the top.
- **The first look waits for the browser.** On a document the browser reloaded, or came back to
  from another site (`reload` and `back_forward` in the browser's own record of the navigation),
  the film does not look at the page until the browser has had its turn to put it back. Seen in
  WebKit at 1440x860 and 390x800 with the fonts 250ms and 400ms late, every time it was tried,
  on a plain page reloaded at the months: the film's code arrived while the page still stood at
  the top, the film switched on there, the browser then left the page alone, and the visitor was
  at the top of the film, 5014px from their place. Measured in WebKit and Chromium: in the load
  event the page was not back yet, and by the first frame after it the page was. So the look
  comes two frames after the load event (`PLACED_AFTER_FRAMES`), and until then a late font, a
  change of size or the end of a print starts nothing either. An ordinary visit is looked at at
  once, as before, and so is a page of the app come back to in a document that loaded more than
  0.1s ago. What it costs: after a reload at the top of the page, the film comes on as loading
  ends, not as its code arrives; until then the page is the plain one.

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

## The motion switch and Skip

The visitor can switch the film off and on ("Motion on" / "Motion off", in the header). The
choice is `../motionChoice.ts`: one value in the page's memory, with listeners. Nothing is written
to browser storage or a cookie, so the choice lasts for the visit and a reload starts afresh.
`index.ts` hears a change and looks again at once, as a size change does: off gives the plain page
at the step the film was at, on gives the film at the same moment. While the film is off the page
is still measured, because the switch is shown only where the film could run
(`MotionState.canRun`): never on a screen too small for it, in a browser that lacks something it
needs, or on a device that asks for less movement.

Skip ("Skip this part") is the last control of the film. It stands in the foot row of the stage
(`[data-foot]`), which is on the page at all times so that the film has something to place, and
holds the button only while the film is on. Pressing it scrolls to the top of the next section.

- Beside the words (wide), the foot row is under the words, 22px from the foot of the screen, and
  comes in with the step names once the headline has left (0.2 to 0.5 of a screen). Skip is not
  at the far right there: on most laptop screens the statement reaches to within 40px of the
  foot, and a 44px button would lie over it.
- In one column the statement travels through the foot's right corner during the first screen, so
  the row comes in only once the statement lies flat (0.95 to 1), at the right. `measure.ts`
  keeps 46px at the foot of the screen free for it (`SKIP_ROOM`): the statement, the bar and the
  words are laid out above that line.
- On a short wide screen the statement is as tall as the screen allows and is left alone: its
  size there is also its size on the plain page, so making room under it would make it jump as
  the film switches on. Skip stands at the left, under the words, and the 46px are kept under the
  words and under the last picture's list instead. A message of the check that is not shown waits
  8px lower there, not 14px, so that it never slides over Skip. The row comes in at 0.95 to 1 as
  in one column.

Away from the wide layout the row only becomes clear: it does not rise into place, which would
start it under the edge of the screen. Skip is drawn at its real size whatever the stage's
scale. While the row is away it is hidden outright (`data-away`), so the button cannot be tabbed
to or pressed where the statement is.

Skip lands with the next section's top at the top of the screen, so that section's top padding is
at least 88px: its first line must clear the header, which is 72px deep.

The header keeps the switch's place in the bar from the first frame, empty until the page knows
whether the film can run. The links beside it would otherwise move 72px as the switch arrived.

## The rail

The rail names the film's four steps (Upload, Check, Sort, See), shows how far each has run, and
goes to a step when its button is pressed. It is `StepRail` in `../controls.tsx`, a list named
"Jump to a step", drawn by the page in the foot row, before Skip, only while the film is on. The
stylesheet shows it only beside the words on a wide screen. A short wide screen keeps the
counters and has no room for it; one column has neither the rail nor the counters. Where it is not
shown it is `display: none`, so a keyboard and a screen reader do not meet it either.

Three things about it have three owners:

- **Which step is current** is the page's. The film reports its step (`MotionState.step`), the
  page puts it in `../filmStep.ts`, and the rail alone listens there, so a change of step draws
  the rail again and nothing else. The current button carries `aria-current="step"`.
- **How far each step has run** is the film's. `film.ts` writes four numbers from 0 to 1 on the
  foot row every frame (`--hf-run-upload`, `--hf-run-check`, `--hf-run-sort`, `--hf-run-see`), and
  the stylesheet hands each to the line in its button. They are written on the row, not on the
  buttons, because the row is always on the page and the buttons arrive a moment after the film
  starts.
- **Where a press goes** is the film's to say (`HomeMotion.yForStep`, from `FILM.jumpTo`), so the
  press is taken by the page, which holds the film (`Landing.tsx`). The address does not change:
  a step of the film has no address of its own.

The foot row is as wide as the words column there, and the four steps share what Skip leaves of
it: 92px each where there is room, less on the narrowest wide screens (about 76px at 1000px
wide). Fixed 92px steps with Skip after them reached past the column, into the statement while
it was still turning flat.

After a press on Check, Sort or See the button is still on the screen and keeps the keyboard's
focus. Upload is the top of the film, where the foot row is hidden, so there the focus goes to
the headline (which can be focused by script and is not in the tab order): the next Tab is the
first button under the headline.

## The sections after the film

While the film is on, six things after it move too, two parts are pinned, and Ask Fyn becomes a
chat in a phone (`sections.ts`). Each has a plain state, which
is what React drew and what the stylesheet shows without the film; `stop` puts every one back.
`index.ts` starts them when the film switches on, calls `frame` from the film's loop on every
frame (some of them run by the clock, with the page standing still), and stops them when the page
goes plain. An error in them ends the film the same way an error in the film does.

| What | With the film | Plain |
| --- | --- | --- |
| The two rows of category names | Each row is one line and runs sideways: 0.45px for every px scrolled and 24px a second, the second row the other way at 0.8 of that (`driftOffset`). | Still, wrapped, in two rows. |
| Section headings | A heading still below the screen waits with its words out of sight, and they rise one after another, 55ms apart, the first time it is seen (`data-rise`). Once. | Simply there. |
| The five "never" lines | Each slides in from the left and is struck through as it climbs the screen (`neverReveal`). | In place and struck. |
| The reason under the "never" lines | Faint, and still readable, until it is on the screen; then lit word by word in reading order as it climbs (`reasonReveal`, `--hf-said`). | Simply there. |
| The plan cards | Come up into place as they reach the screen, one after the other (`planEnter`, `--hf-in`), and lean a little towards a mouse where they stand side by side. | In place. |
| The tiles of the features block | A tile that is below the screen when the film starts waits out of sight, 48px low (`data-in="wait"`). It comes up once, in under a second, when its own top is 8% up the screen (`tileSeen`, `data-in="go"`); the tiles of one row follow each other 110ms apart, none later than the third (`--hf-turn`). The bars under Budgets wait empty and fill once, when they are 12% up the screen (`data-fill`). A tile that is on the screen or above it when the film starts is never touched, so nothing a visitor is looking at is taken away, and a link that jumps to the block shows its tiles coming up. | In place, bars full. |
| The price | Counts from one cycle's figure to the other's over 700ms (`countTo`). | Changes at once. |

How each is done, where that is not obvious:

- **A row has no end** because React draws its names twice (`data-copy`, hidden from screen
  readers and not shown on the plain page). Half the row's width is one whole set, and the row is
  never drawn further along than that. A set narrower than the screen (a very wide monitor) would
  show its row's end as it ran, so there neither row runs.
- **A heading is watched, not measured**: an `IntersectionObserver` lets it go when its box has
  come 20px onto the screen. The rule is about where the box is, not how much of it shows, so
  there is no size of heading that can stay held, and out of sight, for good. One that is already on the screen or passed when the film switches on
  is left as it is, so nothing the visitor is looking at is taken away and brought back. Each word
  is in a box of its own (`../SplitHeading.tsx`) on the plain page too, so the heading breaks into
  the same lines either way; the heading's name for a screen reader is its whole sentence.
- **Where a line or a card is on the screen** is read from the page once a frame. Nothing here
  listens for scrolling. One above the other, each card comes in as it reaches the screen itself.
  A card leans towards a mouse only: a finger on a laptop's touch screen does nothing.
- **The price is React's.** When the cycle changes, React writes the new price. A
  `MutationObserver` hears of it before the browser paints, puts back the number that was showing,
  and the loop counts from it to React's, ending on React's own text. A press part-way turns the
  count round from the number showing. A price that is not a sign and a whole number is left
  alone. Where a live offer is shown (`data-price="offer"`) nothing counts, and neither does the
  change between an offer and a plain price: React swaps the whole block. While a number is
  part-way it is hidden from screen readers. The element is found afresh at each write and the
  text is set on it; no text node is kept. If a translator or an extension wraps the number in an
  element of its own part-way, that is not taken for the page changing its price: the count goes
  on to the price React last wrote.

The rows of names are one height on the plain page, where they wrap, and another with the film.
A place below the film is therefore not kept as a distance from the film's end. `index.ts` notes
which part the visitor is reading (`Reading`) and puts it back where it was when the page changes
between plain and film, or when they come back with Back:

- The part gone by is the first whose top is on the screen. Its top is put back to the pixel, so
  what the visitor is looking at does not move; the rows of names above it take up the difference.
- If no part starts on the screen, one part fills it. Should that part have changed height, the
  visitor is put as far through it as they were.
- On a page drawn afresh (Back) the part is another element. It is found by its id, or, having
  none (the footer), by where it stands among the parts after the film.
- A part's heading, when it is on the screen, is what is put back, not the part's top (`head`). A
  pinned part stands its heading in the middle of the screen; the same part on the plain page has
  it under the part's top.

### The two pinned parts: the months and the ending

Two parts after the film are pinned as the film is, each for its own length (`PINS` in
`timeline.ts`; the heights in `home.css` are held to it by a test). `sections.ts` measures whether
a part fits on one screen and only then marks it `data-pinned`; without the mark the stylesheet
shows the plain page's part, with the film on or not. The measuring is done with the mark on,
because the stylesheet lays the part out for the pin and the sizes are read from that.

| What | Pinned | Not pinned |
| --- | --- | --- |
| The months | Three screens tall. The heading and the six cards stay on the screen for two of them, the cards in one row that slides sideways (`monthsPose`, `--hf-months-x`). Each card's category is an empty dashed box until its month comes, then turns over into the category (`--hf-flip`, `data-off`). Skip stands at the foot and goes to the block of features, the section after the months. Once the pin has let go Skip is hidden outright (`data-away`), because a link to the next section stops with the pin's last 90px under the header. | The plain page's grid, every category filled in, no Skip. |
| The ending | 2.3 screens tall and dark. Its words are pinned for 1.3 of them on paper that opens from a circle (`endingPose`, `--hf-flood-clip`), and they come up from 0.7 of their size with it (`--hf-end-k`). | The plain page's paper-coloured section. |

- **The months fit, or lie flat.** Where the heading and the cards are too tall for the screen,
  each card first gives up its last line (`data-fit="1"`), then the sentence under the heading
  steps aside (`data-fit="2"`), and only then are the cards drawn smaller (`--hf-months-k`, with
  `--hf-months-h` giving back the room they no longer take). Below 0.84 of full size they are not
  pinned at all. The row slides exactly as far as brings the last card whole onto the screen, and
  stands still while the first category is filled in and while the last is.
- **A card that is not filled in still says its category** to a screen reader: the words are
  there, drawn in no colour.
- **The ending fits, or is not pinned.** Words a little too tall are drawn smaller
  (`--hf-end-fit`); below 0.7 of full size the ending is the plain section.
- **The ending's heading is not watched like the others.** It is under the paper until the circle
  opens, so it is held down (`data-split="late"`) and let go by the circle, once it is a fifth
  open. It is held only where the ending is pinned and still below the screen.
- **The heading is held before the ending is measured.** WebKit lays a held heading out taller
  than one that is not: its words are clipped boxes, and WebKit stands those on their bottom
  edge. Measured the other way round, the words came out 44px short at 1920x600 and the heading
  ended under the header.
- **Whatever has the keyboard is in sight.** While anything in the ending has the focus, the
  stylesheet shows the paper whole and the words at their size, wherever the pin is.
- **The pins change the page's height after the film is on.** `index.ts` puts the visitor back at
  their place a second time once `sections.ts` has pinned what fits.
- **`marks.forget(el)`** takes back everything this code wrote on one element, for a part that
  stops being pinned when the screen changes size.

### The Ask Fyn phone

The four questions and their sample answers are one set of elements (`../AskFynSection.tsx`). The
plain page shows them as a list. With the film, where the questions stand beside it and it fits,
the stylesheet shows the same elements as a chat in a phone: the questions down the left, far
enough apart that each has the screen to itself for a while, and a phone that stays on the screen
beside them and shows one answer. React draws the two things the chat needs besides (the phone's
frame, and each question said again above its answer); both are hidden from screen readers and
from the plain page. The movement code creates nothing and writes no words: it sets two marks.

- **`data-phone`** on the list, only where the sections are in more than one column, the phone is
  no taller than the screen less 112px (the header, its air, and air below), and every answer fits
  inside the phone. It is measured with the mark on, like the pins. Elsewhere, upright phones
  among them, the list stays as the plain page has it.
- **`data-turn`** on the one question whose answer the phone shows. Until the visitor presses a
  question it is the last one to have reached the middle of the screen (the first, before any
  has: the phone is never empty). React marks a pressed question `data-asked`; a
  `MutationObserver` hears of it, and from then on only presses change the phone. Un-pressing a
  question leaves its answer in the phone.
- **Nothing is taken from a screen reader.** An answer that is not shown is only not drawn
  (`opacity`), so all four are read as on the plain page, and a press is still announced by
  React's own live line. The buttons are the same buttons.
- Not built, and in the mock-up: the answer's figure counting up, and the phone turning in 3D.

## The background canvas

With the film on, the page stands on a still gradient (`.home-film[data-film]::before` in
`home.css`). Where the browser has WebGL, `silk.ts` lays a canvas over that gradient: slow folds
of light that move with the scrolling and with time, turn greener as the film goes on
(`SILK` in `timeline.ts`) and red for the moment the check stops at the row it cannot match
(`alarmAt` in `filmPose.ts`, the same sum the statement's own alarm uses). The plain page has
neither: it keeps its flat colour.

The canvas is optional at every step. The film is whole without it, and nothing it does may cost
the visitor the film.

- **It is one of the two elements the movement code creates** (the other is the dots canvas,
  below). `index.ts` puts it in as the film switches on and takes it out as the film goes. Each
  of the two has one canvas with one context for as long as the page's code lives: `webgl.ts`
  keeps the one that was taken out (at one pixel, so it holds no picture) and the next one draws
  with it. A browser hands out only so many contexts and counts one that was given back until it
  has cleared it away: with a context for each switch of the film, WebKit complained at the
  seventeenth. A context that was lost, or whose frame the graphics card refused, is not kept.
  The canvases are the first children of the page's root, so nothing that walks the parts after
  the film meets them. It carries `aria-hidden`, takes no pointer and no
  focus, and has no `style` attribute: the stylesheet places it (`.hf-silk`), fixed to the screen
  at layer -1. The root is a layer of its own while the film is on (`isolation: isolate`), which
  is what puts -1 in front of the page's colour and behind everything else in the page. By the
  layering rules a browser without `isolation` would paint both behind the page's colour, and
  show the flat page; that has not been tried in such a browser.
- **No colour is typed for it.** `index.ts` reads `--m-graphite`, `--m-green` and `--m-red` from
  the page and hands them over; every shade in the picture is one of those three made lighter or
  darker. A colour it cannot read as six hex digits means no canvas.
- **When there is none** (`canvasAllowed` in `canvasGate.ts`). The film is off; or the visitor's
  system draws pages in its own high-contrast colours or asks for more contrast (see below); or
  the browser made no WebGL context when asked, or would draw it with the processor (see below),
  or could not build the picture; or the context was lost (a graphics card that resets, a phone
  short of memory); or the device is slow: thirty of the last 120 frames each took over 50ms. The
  last three are for the rest of the stay on the page: the canvas is taken out and not tried
  again, whatever the motion switch does. A page opened afresh tries once more.
- **Not where the processor would draw it.** A browser with no graphics card to use draws WebGL
  with the processor, and a full-screen picture every frame then takes the film's own frames.
  Measured in such a browser with five pages open at once: frames of 77 to 117ms with the canvas,
  17ms without, and two quick presses on a button landing 471ms apart instead of 233. The
  late-frame count does not catch this, because few of those frames pass 50ms. So the context is
  asked for with `failIfMajorPerformanceCaveat`, and because the browser measured handed one out
  all the same, the context is also asked what draws it (`drawnByProcessor` in `webgl.ts`): the
  names software drawers give themselves mean no canvas. A browser that will not say is taken to
  have a graphics card.
- **Not over a visitor's high-contrast colours.** Under forced colours the browser repaints the
  page in the visitor's own colours (white with black text, say) and takes the gradient away, but
  a canvas is a picture and is left alone: it stayed dark over the visitor's white page. So with
  `(forced-colors: active)` or `(prefers-contrast: more)` (`HIGH_CONTRAST` in `canvasGate.ts`)
  no canvas is made, it goes if the setting is switched on part-way, and `home.css` hides both
  it and the gradient under the same query. The film plays on the flat page.
- **It comes in, it does not flash in.** The film switches on a moment after the plain page is
  first drawn (about a tenth of a second on a fast machine, longer on a slow network), and a
  whole background changing at once is a flash. The gradient and the canvas come in over 0.6s
  where the browser has `@starting-style`, and are simply there where it has not. Not for a
  visitor who asked for less motion.
- **The dimmest words stay readable over it.** The steps of the rail that are not the current one
  were the page's third text colour: 5.18 to 1 on the flat page, and 4.06 against the lightest
  fold of the canvas that passes behind them. They are now that colour mixed towards the second
  text colour, and a browser check holds them to 4.5 against the lightest pixel behind each.
- **It is as tall as the screen at its tallest** (`100lvh`), so that a phone whose address bar
  slides away shows no strip of flat colour at the foot. Reasoned from the units; not tried on a
  phone.
- **Late frames are counted from the browser's own frame times**, not the loop's, which never
  says more than 50ms. They are counted afresh for each canvas, and they are counted on frames
  that are not drawn.
- **It is not drawn where it cannot be seen.** Once the ending's paper is whole and fills the
  screen (`covered()` in `sections.ts`) the canvas is left as it is until some of it shows again.
  The paper is one small-viewport screen tall, so on a phone whose address bar has gone it does
  not fill the screen, and the canvas goes on being drawn in the strip below it.
- **Its time is the film's.** It moves by the sum of the loop's frame lengths, so a tab left in
  the background (where the browser draws no frames) comes back to it where it was. The green
  and the red close on their new value by elapsed time, not by frame, so they take as long on a
  slow screen as on a fast one.
- **It is small.** The picture is drawn at most 900px wide and stretched to the screen: it is
  all soft light. One triangle, one program, no texture, no depth buffer.
- **An error in it is the canvas's alone.** Making it, drawing it and taking it away are each
  caught in `index.ts`: the canvas goes, the error is reported once, and the film plays on.

On the machine these checks were written on, the test Chromium draws WebGL with the processor
(SwiftShader) and the test WebKit with the graphics card. So in every other browser check of the
home page Chromium runs the film with no canvas and WebKit runs it with one. Neither says
anything about a phone: timing it on a real one is in the design's "By hand" list.

The browser checks (`e2e/home/canvas.spec.ts`) ask the browser itself whether it has WebGL and
follow the answer, so they pass on a machine whose browser has none. The checks that are about
the canvas itself take the two processor conditions out of the page's request (`softwareAllowed`)
so that there is a canvas to check in Chromium too; one check leaves them in and expects the
canvas only where a graphics card draws. They hand the page its frame times (16ms, or 60ms to
play a slow device), because a busy test machine draws real frames late and the canvas would
switch itself off.

## The dots

`dust.ts` lays a second canvas over the film (`.hf-dust`, layer 5: over the film, under the
header and every section after it). It is see-through but for specks of light, added to what is
under them, so on the white statement they do not show. What they do:

- **In the air.** A third of them drift over the whole screen from the film's first two seconds,
  sliding as the page scrolls (the near ones faster), and tremble red with the check's alarm.
  Others rise like sparks off the line the check is reading.
- **Into the rows.** As the sorting ends every dot is drawn to a row of the statement and stops
  showing. How many go to a row follows the row's money (`dustHomes`).
- **To the bar.** In the last step each row's dots are thrown with it to its part of the bar, in
  that part's colour, over an arc. The arc is as wide as a desktop's on a screen 1440px wide or
  wider and narrower in step below that (`DUST.throwFull`, `throwLeast`): measured on a phone,
  the whole throw covered the heading above the bar.
- **The rupee sign.** As the pinned ending comes up the screen all of them close into a rupee
  sign round the point its paper opens from (`ENDING_LIGHT` in `timeline.ts`, which
  `sections.ts` uses for the circle too), and burst as the paper opens. The sign is drawn from
  five strokes (`rupeeSign`), not read off a font: the same shape in every browser, and no font
  to wait for. Where the ending is not pinned there is no sign.

Rules it keeps:

- **Every position is the film's own.** A row's place and its place in the bar are read from
  `filmPose` at the start of the last step and at the film's end (`dustRects`); how far a row
  has flown is the pose's own `toPart`; the line being read is the pose's `beam`. How near the
  ending is comes from `sections.ts` (`ending()`). Nothing is measured from the page, and the
  dots never take the pointer's place into account.
- **Nothing is typed twice.** The number of rows and of bar parts go into the shader from
  `sampleMonth.ts`. The four colours of its own are the page's `--m-*` variables, and each bar
  part's colour is read off the page where `home.css` gives it (`--hf-part` on whatever carries
  `data-part`). A colour that cannot be read means no dots.
- **2,400 dots below 1000px wide, 9,000 from there up** (`dotCount`), drawn at the screen's own
  sharpness up to twice, and at most 2600px wide.
- **The same gates as the background canvas, shared.** `index.ts` asks for the dots only where
  the silk was made. Late frames are counted once for both, and thirty in 120 take both away for
  the stay; so does either context being lost, high contrast, and the film going. If the dots
  alone cannot be made, or throw while being drawn, they alone go and the silk stays.
- **Nothing is drawn that cannot be seen.** A frame on which no dot shows wipes the canvas once
  and draws nothing until one does; under the ending's whole paper neither canvas is drawn.
- **They are drawn after the film**, in the same frame, from the pose the film was just drawn
  in, so a dot is never a frame behind its row.

Measured with Chromium's processor slowed (`Emulation.setCPUThrottlingRate`) at 390x800, the
canvases drawn by the processor: four times slower held at most 16 late frames in its worst 120
and kept both canvases. Twenty times slower reached the thirty and gave both up in five runs of
six (frames of 67ms with them, 17ms once they were gone); in the sixth it held ten late frames
and kept them, and why that run was fast was not found out. The film was on throughout.
`e2e/home/canvas.spec.ts` runs both rates and checks what must hold either way: canvases never
stay through more late frames than the rule allows, and never come back.

A graphics card's errors throw nothing, and a shader value whose name is misspelt is dropped
without a word. So one browser check walks the film, the ending and a change of width while
asking the card for its error flag after every draw and for the place of every value, in both
canvases. An empty canvas proves little by itself (it reads empty between frames as well), so
"no dot shows" is checked by the draws stopping, not by the picture being blank.

Forcing the processor to draw (which the page itself refuses) showed one fault that is the
browser's: half-way through the ending, headless Chromium painted a white bar at the foot of the
screen while both canvases were in the page. It is in neither canvas's picture, is no element of
the page, and was not there with a graphics card drawing.

## Nothing may move as the film switches on

A browser keeps a count of what moved on the page by itself (layout shift, the page's CLS
figure). It goes by a thing's place in the layout, not by what is seen: a statement whose place
changes is counted even when a tilt put on it in the same frame leaves it exactly where it was.
So beside the words `measure.ts` reads where the plain page's layout has the statement, the box
of its rows and each row (`FilmLayout.anchor`), and `film.ts` leaves them there and writes only
the way from there to where the film wants them. The place is kept as a place on the page: the
film's stage is the whole width of the screen and the plain one the width of the words, so the
same place has a different left on each. Before this the film switching on counted as 0.36 at
1440x860 (0.1 is the most a page may have and be called good); `e2e/home/film.spec.ts` now holds
it under 0.01 at ten sizes. In one column the statement lies flat and only slides, and nothing
was counted there.

## A strip that arrives late

Two strips can stand above the page: the offer strip, inside the page, which waits for the
server's answer, and the app shell's "Get the app" strip, above the page, for an Android phone
browser. Either may open after the visitor has scrolled. It takes its place at the top and what
the visitor is reading stays where it is on the screen.

- The offer strip: the browser keeps the place (scroll anchoring) and moves the page by the
  strip's height. The film must not take that for scrolling, so the loop trails the scroll
  position measured from where the film starts (`loop.ts`, `origin`), which `index.ts` reads
  afresh on every frame the film is on. Before this the statement slid 18px and back.
- A strip above the page: `useTopShiftGuard` (used by `Landing.tsx`) scrolls by as much as the
  page's start moved. It also covers the visitor who scrolled the server's page before the script
  ran: the script draws the page again with the strip above it in one go, and the guard scrolls
  by the difference before the frame is drawn. Not after a reload, Back or Forward.

`e2e/home/strips.spec.ts` holds both to under a pixel, frame by frame, in two engines. Both
engines keep the place by themselves; a browser that does not is not covered by a test.

Both strips at once (an Android phone browser while an offer is live) do not fit above the
headline and the first button on a short screen or a very narrow one: the button was up to 51px
below the first screen, and at the smallest sizes no type size makes it fit. So the guard marks
the page root with `data-strip-above` while anything stands above the page, and `home.css` hides
the page's own offer strip while that mark is on: under 560px tall, under 320px wide, and in one
pocket (540 to 600px wide, 620 to 660px tall, where the headline's larger setting starts). The
strip comes back if the visitor closes the app strip.

What this costs: on those screens the offer is shown only by its plan card, and only on the
billing cycle the offer is for. The cycle buttons start on Monthly, so a yearly offer is not seen
by a visitor who never presses Yearly.

The limits were measured, not reasoned, on a grid of sizes from 280 to 1180px wide and 250 to
700px tall with both strips showing. `strips.spec.ts` holds the headline and the button on the
first screen at every test size, right at the limits and around the pocket, in two engines. The
offer strip alone fits at every size of that grid from 300px tall up.

## A translated page

A browser's translation puts each piece of text inside an element of its own. The film holds on
to no text node: it finds the elements it writes numbers into by their `data-counter` and
`data-price` marks and writes to their `textContent`. `e2e/home/a11y.spec.ts` wraps every piece
of text under `main` that way, then scrolls the film, presses a bar part, changes the billing
cycle and presses a question, on the film and on the plain page.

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
| The text of a plan's price | 1 element | for 700ms after the billing cycle is changed | The price counts to its new figure. |
| `--hf-in`, `--hf-rx`, `--hf-ry` of a plan card, `--hf-struck` of a "never" line, `--hf-said` of a word of the reason | 2 cards, 5 lines, 35 words | while they cross the screen, or the mouse is over a card | The stylesheet turns each into a transform, an opacity or the width of the strike. A value that has not changed is not written again. |
| `data-in`, `--hf-turn` of a tile of the features block, `data-fill` of its bars | 7 tiles, 1 list | once each: when the film starts, and when the tile or the bars are first seen | The stylesheet turns each into a transition of opacity and transform. Once every tile is up the block is not read again. |
| `--hf-months-x`, `--hf-months-in` of the row of months, `--hf-flip` of a card | 1 row, 6 cards | while the months are pinned | The stylesheet turns each into a transform or an opacity. `data-off` on a card changes its category's paint twice in the whole pin. |
| `--hf-flood-clip` of the ending's paper, `--hf-end-k` of its words | 2 elements | while the ending is pinned | The paper opens from a circle: a `clip-path`, which costs a repaint of the paper and no layout. Once whole it is `none`. |

`marks.ts` writes a value only when it differs from the last one written, so a thing that is
still costs nothing.

The two canvases are the only things drawn on every frame whether or not anything moved: they
move by the clock. They cost the graphics card one small picture and one of dots a frame, and
the page no layout and no style (see "The background canvas" and "The dots").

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
