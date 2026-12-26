# Home page redesign: one statement travels down the page

Status: written 2026-12-22, approved by Sid the same day. Nothing is built. The mock-up this
describes is throwaway and stays out of the repository. Two fresh readers checked this doc as the
people who would build and test it, and their points are worked in. Sid then answered the four
open decisions the same day. His answers are in "What Sid decided".

## Why

The home page today is fifteen sections. Each one explains a part of Fynora in its own layout with
its own small animation, so the page reads as a list of things the product does.

Sid asked for the page to be taken "to the next level", then for "crazy animation and scroll
effects, like it be developed as premium SaaS landing page". Three mock-ups followed. He approved
the third with "Keep this level".

The idea behind all three: stop describing the product and show it working, once. One sample bank
statement arrives at the top of the page. As the visitor scrolls, that same statement is read,
checked, sorted, and turned into the answer to "where did the money go?". The rest of the page is
short: it learns, you can ask it questions, what it will never do, the price, the last doubts.
Fifteen sections become eight.

## What Sid decided

| When | What he said | What it settles |
|---|---|---|
| 2026-12-22 | "Yes, mock it up" | The idea above, fifteen sections cut to eight, as a throwaway mock-up. |
| 2026-12-22 | "I want crazy animation and scroll effects, like it be developed as premium SaaS landing page" | The page is driven by scroll and heavily animated. |
| 2026-12-22 | "Push it further", then "Keep this level" | Mock-up version 3 is the approved look and amount of movement. |
| 2026-12-22 | "Keep, add Skip" (offered: keep the pinned film with a Skip control and an off switch, or change it) | The pinned film stays. It gets a Skip control. |
| 2026-12-22 | Told that the build would follow approach 1 below unless he said otherwise. He did not object. | Approach 1. This is silence, not an explicit pick. |
| 2026-12-22 | Asked whether phones should get the pinned film as in the mock-up: "Film on phones" | Phones get the film. He looks at it on his own phones on a preview before anything goes live. If it feels bad there, phones get the plain page. |
| 2026-12-22 | Asked whether the Ask Fyn section should show sample answers as in the mock-up: "Show sample answers" | It does, under the label "Sample answers". |
| 2026-12-22 | Asked how long a visitor's "motion off" choice should last: "This visit only" | Nothing is stored in the browser, and no legal page changes. |
| 2026-12-22 | Asked where the Android "Get the app" strip should sit on the new page: "Top, as today" | Both strips keep today's place. The page still moves down once when the Android strip appears. |
| 2026-12-22 | Told that the dark page was taken as settled from the mock-up. He did not object. | The whole page is dark. This is silence, not an explicit pick. |

Standing decisions of his that this page keeps: no 3D statement on phones (2026-12-20), expenses
red and income green, no "Free forever", no "Most Popular" on this page, the ₹799 plan is not
marketed here, no bank names on this page, the current F logo stays.

## The five decisions that were Sid's

Four are settled by his answers on 2026-12-22. The fifth, the dark page (item 2), rests on the
mock-up he approved; approving this doc confirms it.

The first three overturn a rule that is written down in the code or in an earlier spec.

1. **Ask Fyn shows sample answers. Decided: yes.** The rule until now, written in `AskFyn.tsx`:
   the section shows the four real questions and "no answers are mocked, so no invented figure
   appears here". The file does not say who set that rule or when. The new page shows a phone
   with a sample answer to each question, under the label "Sample answers". The answers are
   worked out from the sample statement on the same page. The section still does not name
   Anthropic (his decision, 2026-09-21); the FAQ does.
2. **The whole page is dark. Taken from the mock-up, not asked.** The rule today (`index.css`): a
   light page with three dark sections. The mock-up is graphite from the top to the last section,
   then turns to paper for the ending and the footer.
3. **Phones get the pinned film and the moving dots. Decided: yes.** The rules until now: no
   pinned scroll on phones and no WebGL below 768px. Phones get the film in one column with a
   flat statement (no 3D) and a lighter dot layer. Not established: whether he has tried the
   mock-up on his own phone. So the film on phones is judged again before anything goes live: on
   a preview build he scrolls the page on his own phones, and there his word is the pass mark
   (see "How it will be checked"). If it fails there, phones get the plain version described
   below. "Phones" here means touch devices whose shorter screen side is under 600px; tablets
   and laptops keep the film.

The last two came out of the readers' check of this doc. Neither can be seen in the mock-up.

4. **The motion switch's choice lasts for the visit. Decided.** It is kept in the page's memory
   and is gone after a reload. Not chosen: remembering it between visits. That would store one
   more small value in the browser, and the Cookie Policy lists every such value (a test holds
   the policy to that list), so it would mean changing a legal page.
5. **The two strips keep today's place. Decided.** The Android "Get the app" strip (Android
   browsers only) can appear only once the page's script has run, and the offer strip only once
   its request has come back. Both sit at the very top of the page, in its flow, so the page
   moves down by the strip's height when one appears, as it does today. Not chosen, for the
   Android strip: fixed to the bottom of the screen, as it already is on the other public pages
   that show it. Nothing would move, but the strip would stay over the film until it is closed,
   and the film would give up that height (those pages reserve 4.5rem for it, 72px at the usual
   text size).

## Goals

1. A visitor sees Fynora's promise happen to one statement in one continuous scroll: uploaded,
   checked (with one line held back), sorted, and shown as where the money went.
2. Fifteen sections become eight. One sign-up label everywhere: "Import a statement".
3. The look and the amount of movement of mock-up version 3.
4. Nobody is trapped. The film can be skipped, all movement can be switched off, and the page
   without movement is complete on its own.
5. The headline appears as fast as it does today.
6. No library is added. Three are removed (`gsap`, `three`, `@react-three/fiber`).
7. Every rule the page already obeys still holds: the claims test, the accessibility tests, the
   contrast tests, the prerender, the content security policy.

## Not changing

- The headline, the page title, the description, the structured data, `llms.txt`.
- Prices, plans, live offers and how they are fetched (`plans.ts`, `offers.ts`).
- The sign-in page and every other public page, with one exception: the bank pages' button reads
  the same label as the home page's, so it also becomes "Import a statement".
- The words other pages read from `landing-config.ts`: `hero.headline`, `hero.headlineAccent`,
  `hero.blurb`, `faq`, `footer`, `everywhere` and `signInAssurances`.
- Where the buttons go: every sign-up and sign-in link goes to `/auth`.
- The footer's links, store badges, QR codes, credit and trademark lines.
- The rules about what the page may claim. Nothing is relaxed.
- The app's own light and dark setting. This page ignores it, as it does today.

## What would make this a failure

- A visitor feels stuck in the film. This is the complaint that removed the last pinned scene in
  August 2026.
- The headline appears later than today, or the new page moves it after it appears: when React
  replaces the prerendered page, when the film switches on, when a font or a canvas arrives. (A
  strip arriving can still move the page, as today. That is Sid's item 5.)
- Any sentence that exists only as animation: missing with JavaScript off, with reduced motion,
  for a screen reader, or for a search crawler.
- A sample figure that reads as a claim about real customers, or any wording the claims test bans.
- The sample statement's own numbers do not add up. The page's promise is "we check it".
- Scrolling stutters on an ordinary phone.
- The movement code ships as a copy of the mock-up's: correct on screen, unreadable to the next
  person who has to change a scene.
- The sign-in page or another public page changes as a side effect, beyond the one button label.

## What this replaces

This doc replaces four specs for the home page: `2026-08-22-hero-cinematic-reveal-design.md`,
`2026-08-22-global-chrome-design.md`, `2026-08-23-scroll-storytelling-design.md` and
`2026-08-23-learning-section-animation-design.md`. The sections they describe are removed.

| Rule on record | What happens to it | Decided by |
|---|---|---|
| Pinned scroll was removed on 2026-08-23 (PR #318) after feedback that pinning the page for about 2.5 screens felt bad. | Overturned. The new page pins for 4.35 screens (the film), 2 screens (the months) and 1.3 screens (the ending): 7.65 in all. Skip and the motion switch are the answer to the old complaint. | Sid: "Keep, add Skip" |
| The import demo runs only when a button is clicked; nothing plays by itself (2026-09-22). | Overturned for this page. The film is driven by scrolling. Nothing plays on a timer except the background. | The approved mock-up; approving this doc confirms it |
| The moving background belongs to the hero only. | Overturned. It sits behind the whole dark part of the page. | The approved mock-up; approving this doc confirms it |
| Ask Fyn shows no made-up answers (a note in `AskFyn.tsx`, undated). | Overturned. | Sid, 2026-12-22: "Show sample answers" |
| The Ask Fyn section does not say where a question is sent; the FAQ and the privacy policy do (2026-09-21). | Kept. | |
| The page is light, with dark sections used sparingly. | Overturned. | The approved mock-up; approving this doc confirms it |
| No pinned scroll and no WebGL on phones. | Overturned, with his own look at the film on his phones before anything goes live. "No 3D statement on phones" is kept. | Sid, 2026-12-22: "Film on phones" |
| Text and numbers that mean something are real page text, never drawn in a canvas. | Kept. | |
| WebGL is detected first, with a still fallback. Canvas code loads late and is not in the first download. | Kept. | |
| Reduced motion shows the finished state, with no timers. | Kept, and made simpler: see "The two versions". | |
| A pinned part still answers to Page Down, the arrow keys and Space. Buttons stay real links. | Kept. | |

## Approaches

| | Approach | For | Against |
|---|---|---|---|
| 1 | **React draws every section from the copy and price files. The mock-up's own movement code, rewritten to be readable and tested, moves it. Chosen.** | The approved look comes from the sums that already produce it, so the result can be checked against the mock-up number for number. No library is added and three go. Smallest download (see "Sizes"). Words stay in the copy file where the claims test reads them. | The movement code is ours to maintain and test. There is no community behind it. |
| 2 | Rebuild the movement on the libraries already installed: GSAP ScrollTrigger for scroll, three.js for the background, framer-motion for small reveals. | Well-known tools with documentation. | Version 3's movement would be recreated by hand across three systems, with a real chance of not matching what was approved. Keeps those libraries on this page. Its pinning is the library mechanism that was shipped and pulled in August. |
| 3 | framer-motion only (it is already in the first download). | Nothing extra to fetch. | The stage's fit-to-screen sizing and the two canvas layers still need custom code, so most of approach 1 gets written anyway, on a scroll feature this code base has never used. |
| 4 | Ship the mock-up file almost as it is, as a sealed block inside the page. | Fastest. Identical to the mock-up. | Its words are built by script: not in the prerendered page, not in the copy file, invisible without JavaScript. Prices would be typed twice. It breaks the "real page text" rule. |
| 5 | CSS scroll-driven animations with a script fallback. | Can run off the main thread where the browser supports it. | Browser support is recent and uneven (not re-checked for this doc), so the fallback has to exist anyway: two systems to keep in step. The fit-to-screen sizing cannot be done in CSS. |

Three independent reviewers ranked all five, one reading as the future maintainer, one for
delivery and one for the visitor. Each put approach 1 first. Their conditions are in "How it is
built", "How it ships" and "How it will be checked". Their strongest warning: the mock-up's code
is dense and has no clean stop, so approach 1 is right only as a readable rewrite, not as a copy.

## The design

The mock-up (version 3, a single HTML file kept outside the repository and published as a private
artifact named "Fynora home page mock-up") is the reference for look and timing. Where this doc and
the mock-up differ, this doc wins; the differences are listed in "Where the real page differs".

### The two versions

The page exists in two versions, built from the same elements and the same words.

**Plain.** Ordinary HTML and CSS. Nothing is pinned, nothing moves except hover and focus, there is
no canvas. Every word is visible. The film's four steps are stacked one after another as text, the
sample statement is shown once (beside the headline, where there is room), and the money bar at
the end can still be pressed. This is the version in the prerendered HTML.

**Film.** The plain page with the movement switched on: the pinned stage, the pinned months, the
pinned ending, the reveals, and the two background canvases.

The page always starts plain. The movement code is fetched after the first paint and switches the
film on only when all of these are true:

1. The device does not ask for reduced motion.
2. The visitor has not switched motion off.
3. The stage fits the screen with readable text (the mock-up's rule: film text at least 10.9px,
   statement text at least 9.5px, the stage scaled down to 85% at most).
4. Switching on will not move anything the visitor is looking at. In practice: the visitor is
   still at the top of the page.
5. The browser has everything the film cannot do without. The builder lists those features, and
   the page asks the browser's own support test for each. It never goes by the browser's name.

If any of them fails, or the code fails to load, the page stays plain, silently. The plain page is
never an error state. The movement code should arrive as early as it can without delaying the
headline, because a visitor who scrolls before it arrives keeps the plain page for that visit.

Three rules keep the switch invisible.

1. In both versions the hero fills exactly the first screen, so nothing below it is on screen
   when the switch happens.
2. The plain hero is the film's first frame: same words, same sizes, same place, the statement in
   the same starting pose. In the mock-up the plain layout is a different, smaller layout.
3. The headline is never hidden and never replays an entrance: not when React replaces the
   prerendered page, and not when the film switches on.

The plain page's look on a wide screen has not been drawn. The mock-up shows it only on screens
too small for the film. The builder draws it from these rules: the hero as above; then Check, Sort
and See as three blocks, each a heading and its text in one readable column; the See block ends
with the sentence, the bar across the page, its labels and the payment list. It is shown to Sid in
the first preview.

When the screen changes size or turns, the film is measured again. If it no longer fits, the page
goes plain; if it fits again, the film comes back. Either way the visitor stays at the same step
of the story (Upload, Check, Sort, See, or the section they were reading). The fourth condition
above guards only the automatic start after loading. A turn of the phone or a press of the motion
switch already changes the whole screen, so the film may start from there.

### Running order

| # | Section | What it shows | Link target | Words come from |
|---|---|---|---|---|
| 1 | Film | Headline, then Check, Sort and See, on one sample statement | `#how` lands on the Check step | `hero`, `importSection`, new step lines |
| 2 | Categories | Two rows of category names drifting sideways | none | built-in category names |
| 3 | It remembers | Six months side by side; one correction made once, then filled in by Fynora every month after | `#features` (no link on the page opens it any more) | `learning` |
| 4 | More features | Seven tiles: People, Budgets, Goals, Reports, Insights, Trips and events, Statement to Excel (added 2026-12-26) | `#more-features`: "Features" in the top bar and "What it does" in the footer | `home.more`, sample rows in `sampleMonth.ts` |
| 5 | Ask Fyn | Four real questions; a phone showing a sample answer to each | `#ask-fyn` | `askFyn`, new sample answers |
| 6 | Never | Five things Fynora will never do, why, and three of the six things it always does | `#trust`, and `#security` lands here too | `trust` |
| 7 | Pricing | Free and Plus, monthly or yearly | `#pricing` | `plans.ts`, `offers.ts` |
| 8 | FAQ | All nine questions with their full answers | `#faq`, directly after pricing | `faq` |
| 9 | Ending | One line, one button; the page turns from graphite to paper | none | `finalCta` |
| | Footer | Today's footer, on paper | | `footer`, `everywhere.nativeNote` |

`#difference` is retired with its section. Nothing in the web app, the phone app, the admin site or
the server links to it (checked by search on 2026-12-22).

### The film

Positions are in screens scrolled, counted from the moment the film's own top edge reaches the top
of the screen. These are the mock-up's numbers.

| From | To | What happens |
|---|---|---|
| 0 | 0.95 | The statement, tilted beside the headline, turns to face the visitor and lies flat. The headline's words leave between 0.04 and 0.42. |
| 1 | 2.05 | **Check.** The rows are read top to bottom. A counter shows rows checked and the running balance. One row is marked "This line was not read"; while it is held the counter stops at 6 of 12 and the balance so far turns red. The text beside it moves through three states: "Reading line by line", "One line doesn't add up. Held back.", "Everything matches". |
| 2.12 | 2.92 | **Sort.** Each row gets its category and the rows regroup by category. Counters show payments sorted and categories found. |
| 3 | 4.1 | **See.** The rows fly into one bar, each into its category's part, sized by its amount. |
| 4.02 | 4.27 | Labels and amounts appear under the bar, with the sentence "You kept ₹51,613 of the ₹1,24,812 that came in." |
| 4.05 | | The bar's parts can be pressed to list their payments. |
| 4.35 | | The film ends and the page scrolls on. |

A rail at the foot of the stage names the four steps (Upload, Check, Sort, See), shows how far
each has run, and jumps to a step when pressed. As in the mock-up, it shows in the wide layout
only. The compact layout keeps the counters but has no rail (the mock-up also drops the counters
on some of its shortest screens), and the one-column layout has neither. There the steps are
reached by scrolling.

### Screen sizes

The mock-up sorts every screen into a layout. Keep its rules unless testing shows a better number.

- **Wide** (1000px and wider, 620px and taller): words on the left, statement on the right, tilted
  in 3D at the start.
- **Compact** (shorter than 620px and at least 800px wide): the same side by side, smaller. This
  is a large phone on its side or a short laptop window. The mock-up's rule was "at least 569px
  wide, or more than 1.3 times as wide as tall". Testing the built page showed a better number:
  below 800px wide the statement lay over the hero's words and its second button (seen at
  640x360, 667x375 and 568x320), so those screens are one column.
- **One column** (narrower than 1000px and not compact): words on top, the statement flat under
  them. No 3D. This is a phone or a tablet held upright.
- **Plain**: any screen where the stage cannot be fitted at readable sizes.

Below 1000px the section links fold into a menu. The other sections go to one column below 620px
wide, on anything narrower than 1000px that is at least 620px tall, and on any screen shorter
than 304px. Effects that follow the pointer run only on devices with a mouse.

```
Wide, Check step                                   One column, Check step
+------------------------------------------------+ +----------------------+
| F Fynora  Features Ask Fyn ...  Sign in [Import]| | F    [Import]    [=] |
|                                                | | We check it before   |
| We check it before    +----------------------+ | | you trust it.        |
| you trust it.         | Sample statement     | | | One line doesn't add |
|                       | 01 Aug Salary credit | | | up. Held back.       |
| One line doesn't      | 03 Aug House rent    | | | +------------------+ |
| add up. Held back.    | ...                  | | | | Sample statement | |
| We double-check the   | 14 Aug [not read]    | | | | 01 Aug Salary .. | |
| statement by hand ... | ...                  | | | | 14 Aug [not read]| |
|                       +----------------------+ | | +------------------+ |
| Rows checked 6 of 12   Balance so far ₹1,15,090 | |                 Skip |
| Upload  Check  Sort  See                  Skip | +----------------------+
+------------------------------------------------+
```

### Header, strips and footer

- The header floats over the page as a rounded bar, as in the mock-up: logo, five section links
  (Features, Ask Fyn, Trust, Pricing, FAQ), the motion switch, "Sign in", and the "Import a
  statement" button. It is clear at the very top and gains a dark backing once the page has
  scrolled. Its text must be readable over whatever is behind it in both versions, with and
  without JavaScript.
- On phones the header shows the logo, the "Import a statement" button and a menu button. The menu
  holds the section links, "Sign in" and the motion switch. The three must fit on one line down to
  320px wide; the word "Fynora" may give way to the F mark alone.
- The fixed "Import" bar at the bottom of phone screens goes, with its spacer. The header button
  replaces it, so the film has the whole screen below the header.
- The offer strip and the Android "Get the app" strip stay where they are today: in the page at the
  very top, scrolling away with it (Sid's item 5). The header sits below them and sticks once
  they have gone. Neither strip may cover the film's controls. With a strip showing, the headline
  and the Import button must still be on the first screen. A strip that arrives after the visitor
  has scrolled must not move what is on the screen: the page corrects its scroll position in the
  same frame, or leaves the strip out for that visit.
- On an iPhone, production also carries Apple's own app banner: a tag the build adds only when the
  App Store id is set, which today is production only. Safari draws the banner itself, at the top
  of the page. Not established: how tall it is, and whether the Simulator draws it. The
  first-screen rule must hold with it showing. It can be looked at only on a real iPhone, on a
  build that has the id. So either a preview is given that variable (a Cloudflare setting, Sid's
  to change) or the look waits until the page is live. The plan asks him which.
- The footer keeps everything it has. It is restyled onto paper. Its "Security" link points to
  `#trust`.

### Skip and the motion switch

**Skip.** A pinned part longer than one and a half screens shows a Skip control for as long as it
is pinned. That is the film (4.35 screens) and the months (2 screens). The ending (1.3 screens)
has none. Skip sits at the foot of the pinned part, on the right, in every layout. In the film's
wide layout it ends the rail's row and appears with the rail, after the headline has left. In the
compact and one-column layouts there is no rail, so Skip takes the foot's right corner by
itself: as short as its word allows, with a touch area of at least 44px, and never over the
statement, the bar or any text. The fit rule in "The two versions" counts the room it takes. Not
established: whether that tips any phone size from film into plain. The first size sweep on the
real page reports it. The mock-up has no Skip, so none of this could be read from it. Pressing
Skip scrolls to the top of the next section. It is a real button, reachable by keyboard, named
"Skip this part" for screen readers. The months' Skip is hidden once their pin has let go
(2026-12-26): a link to the section after them stops 90px down the screen, and before this the
button's outline showed under the header in that strip.

**Motion switch.** One control in the header, and in the phone menu, that turns all movement off or
on. Off means the plain version, at once, staying at the same place in the story. On means the
film, at once, at the same place. It reads "Motion on" or "Motion off", whichever is true now,
and is announced as a switch named "Motion". The choice lasts for the visit (Sid's item 4): it is
kept in the page's memory, so it holds until the page is reloaded or closed, and nothing is
written to the browser's storage. The switch is hidden whenever the film cannot run at all (the
device asks for reduced motion, the stage does not fit the screen, or the browser lacks
something the film needs), because the page is already plain and stays that way. The background
moves by
itself for longer than five seconds, so this switch is also the "pause" that accessibility rule
2.2.2 asks for.

### Movement

| What | Tied to | In the plain version |
|---|---|---|
| The film | Scroll, pinned | Four stacked blocks of text, the statement once, the bar |
| Step rail filling | Scroll | Not shown |
| Category rows drifting | Scroll and time | The names, still, wrapped in two rows |
| Months sliding sideways, each card's category flipping | Scroll, pinned | The six cards in a grid, already flipped |
| Headings rising word by word | Entering the screen, once | Still |
| Ask Fyn phone: a question and its answer appear, the figure counts up | Press, and scroll until the first press | The four questions and answers as a list |
| "Never" lines and the reason revealing | Scroll | Still |
| Plan cards tilting up into place | Entering the screen | Still |
| Price counting between monthly and yearly | Press | The price changes at once |
| The paper circle growing over the ending | Scroll, pinned | A paper-coloured section |
| Statement leaning toward the pointer | Pointer, on devices with a mouse | None |
| Two background canvases: a slow silk shade, and dots that gather into rows, follow the rows into the bar, and close as a rupee sign | Scroll and time | A still gradient |

The price count-up runs only when no live offer is showing. With an offer, the existing offer
price block swaps as it does today.

### Words and sample figures

- **One rule for words.** Everything a visitor can read is drawn by React from
  `landing-config.ts`, `plans.ts` and `offers.ts`. No wording lives in a section file or in the
  movement code. A reviewed sentence is used whole: the mock-up shortened some (for example it
  dropped ", unless you change only that one transaction" from the learning line), and the real
  page does not.
- **New and shortened sentences.** The mock-up's words were compared with the copy and price
  files for this doc. More than forty strings are not there as written. They are of four kinds.
  1. Shortened or reworded versions of reviewed sentences: the lines beside the Check and Sort
     steps, the learning line, the Ask Fyn safety line, some of the lines and the reason under
     "Never", two FAQ answers, the plan lines. The real page uses the reviewed sentence, whole.
  2. Wording the new page needs: the button label "Import a statement"; the step names Upload,
     Check, Sort, See; "Reading line by line"; "One line doesn't add up. Held back."; "Everything
     matches"; "Then it sorts every payment."; the counter labels "Rows checked", "Balance so
     far", "Payments sorted" and "Categories found"; "This line was not read"; "You kept ... of
     the ... that came in."; "Press a part of the bar to see its payments."; "The rest", "Kept",
     "Spent"; "Changed by you, once"; "Filled in by Fynora"; "Sample statement"; "Sample
     answers"; the four sample answers and the line under each; the headings "Correct it once. It
     remembers." and "Simple pricing. GST included."; "Skip"; "Motion on" and "Motion off"; and
     the names read out by screen readers ("Jump to a step", "Ask about your money", "Example
     questions"). Each goes into the copy file and through the four questions in
     `docs/project-management/standards/marketing-claims-checklist.md` before it ships. Where a
     reviewed sentence already says the same thing, the reviewed one is used.
  3. Sample data: the statement rows, the shop names on the month cards, the category names.
  4. The mock-up's own footer note, which does not ship.

  The comparison was made on the mock-up, so the build repeats it on the real page: a test fails
  on any sentence that does not come from the copy, price or sample-data files.
- **The "Never" section.** All five "never" lines, and the reason in full (`trust.whyLead` and
  `trust.whyBody`; the mock-up stops after the first sentence of the body). Of the six "always"
  lines in the copy file it shows three, as the mock-up does: the original file stays yours to
  download, transactions and statements are never shown to other users, and export or delete
  from Settings. The other three are said elsewhere on the same page: "No transaction is added
  until you confirm" under the headline, "You can see why a category was chosen" as the fifth
  "never" line, and who may open a statement that is checked by hand in the FAQ answer about it.
- **FAQ.** All nine questions with their full answers, as today. The structured data lists all
  nine, and the claims test requires the answer about AI. Each question is closed until the
  visitor opens it (owner's decision, 2026-12-24, after seeing all nine open on a phone); every
  answer is in the markup all the same, and all nine are opened for a print.
- **The month cards.** The box behind the remembered row of each card is a pale wash of the
  category chip's mint, not the page's warm paper colour (owner's decision, 2026-12-25, after
  seeing the cards on the live page beside a soft grey and an outline with no fill).
- **The features block.** "Features" in the top bar used to open "Correct it once", which is one
  feature. It now opens a block of seven tiles that follows the months (owner's decision,
  2026-12-26, after seeing three pictures: this block, a Features page of its own, and a menu
  under the link; he chose the block alone). The tiles are People, Budgets, Goals, Reports, Insights, Trips and events, and
  Statement to Excel, each with one sentence that says what its screen in the app shows. Left out
  on purpose: investments (not marketed on the public page, owner's decision 2026-09-21), the
  year in review (the web app's menu has no way in to it), and anything only the paid plan has
  (advanced reports, the merchants card). The tiles are unequal on a wide screen (7 and 5 of
  twelve columns, then 3, 4 and 5, then 5 and 7), two columns from 600px with the three fuller
  tiles a row each, and one column on a phone. They stand on four of the page's colours: white,
  the mint wash, mint and the raised panel. The rows drawn under People and the bars under
  Budgets are invented and hidden from screen readers, and a note under the block says "Sample
  figures." The block moves a little, by the owner's decision of 2026-12-26: its heading comes up
  like every other, each tile comes up once when it reaches the screen (the tiles of one row one
  after another), and the bars under Budgets fill once. A tile already on the screen when the
  film starts is left alone, and with the film off, under reduced motion and on the plain page
  every tile is in place with its bars full. `#features` stays on the months, because the movement code finds them by it;
  the new block is `#more-features`. Skip in the months now goes to this block, the section after
  them, where it went to Ask Fyn before. Only the converter tile is a link, because the converter
  is the one of the seven a visitor can open without an account.
- **Ask Fyn on a phone.** In one column, with the film on, the four questions and answers are a
  conversation inside a drawn phone (owner's decision, 2026-12-24). The plain page keeps the list.
  The drawn phone is no taller than the screen and stays on it while the visitor scrolls: each
  stretch of scrolling asks the next question, and the earlier ones go up out of its screen, as
  on a wide screen (owner's decision, 2026-12-25, after seeing the first build's phone, which held
  the whole conversation and was longer than a phone's screen). A press there asks nothing, so
  every question can still be reached by scrolling. Where a phone that fits the screen would have
  no room for an answer, the long phone with the whole conversation remains, each pair coming in
  as it comes up the screen.
- **Ask Fyn on a wide screen** is the mock-up's (owner's decision, 2026-12-25, after seeing the
  build beside the mock-up). The questions go down the left in large words, the one being asked
  lit and a little larger. The phone stands beside the heading, turns in three dimensions as the
  section passes, and leans a little towards a mouse. Its screen carries its name and a drawn box
  to type in; the chat between them is empty until the first question is well on the screen, then
  keeps the earlier questions and answers, fainter, above the newest. A question asked going
  forward comes in and its figure counts up. Kept from the build, where the mock-up differs: the
  resting grey that passes contrast (below), the phone's height following the screen's instead of
  the whole phone being scaled, and a press that shows its answer without moving the page.
- **The rupee sign** at the ending is the heading font's own sign at its heaviest, with the dots
  spread evenly over it, so a phone's 2,400 dots still make a whole sign (2026-12-24).
- **Plans.** The plan lines and prices come from `plans.ts` unchanged, through `priceForCycle`. The
  yearly saving note stays. Both cards end in the same button, "Import a statement", to `/auth`
  (today they read "Start free" and "Get started"). The Monthly or Yearly choice is still saved
  on the device on every change, as today. The comparison table and "Why a subscription?" are
  not on the new page.
- **Apps.** The sentence that says the app is live on both stores (`everywhere.nativeNote`) moves
  to the footer, above the store badges. Ask Fyn's small print is "Sample answers." and the
  existing line about the daily limit.
- **The sample month.** One data file holds the sample statement: an opening balance of ₹42,180
  and twelve rows for August 2026 (₹1,24,812 in, ₹73,199 out, ₹51,613 kept, closing ₹93,793).
  Every figure on the page that depends on it is worked out from that file, never typed a second
  time: the running balance, the bar, the sentence, and the four sample answers. Four of the rows
  already appear on the site with the same amounts. The statement is labelled "Sample statement",
  the chat "Sample answers".
- **Category names** in the drifting rows and on the rows' tags must be real built-in categories.
  Checked for this doc: the mock-up's twelve drifting names and all twelve row tags are in the
  product's built-in list (`DefaultCategories.java`). A name added later is checked the same way.

What the home page no longer says, because its section is gone: the list of problems, the
before-and-after comparison, the eight-card list of capabilities, the five-step security chain,
"every device", and the four audiences. Of the capabilities, budgets, goals, reports and the
dashboard are still named, as plan lines. Recurring payments and Financial Memory are not named
anywhere on the new page: no plan line carries them (read in `plans.ts` on 2026-12-22). The copy
for all of these stays in the copy file only where another page or `llms.txt` still reads it.

### Colours and type

- Graphite page `#111317`, main text `#F4F1EC`, second text `#B9B6AE`, mint `#8ED3AE`, green
  `#3DA870`, red `#F87171`; the statement is white with ink `#161513`; the ending and footer are
  paper `#F4F1EC`. The main button is paper with ink text. These become variables under
  `.marketing` in `index.css`, each declared there once under the page's `--m-` prefix. The
  canvases read them from there.
- Measured for this doc: every text pair in the mock-up passes AA contrast except one. The Ask Fyn
  questions in their resting state use `#5d5b57` on graphite, which measures 2.74 to 1. It is
  lifted to a grey that passes 4.5 to 1.
- Type is Manrope for headings and Inter for text, from the site's own font files. The mock-up
  asks Google's font service for them; the real page must not (a test forbids those hosts). Every
  size is fitted again with the site's files. The headline stays within two lines on a wide screen.
- Expenses red, income green, as everywhere in Fynora.

### Reading order and accessibility

- One `h1`, the headline. Each section has an `h2`.
- In the film, the words of all four steps stay readable by a screen reader at any scroll
  position, in story order. Only the controls of a step that is not on screen leave the tab
  order. The mock-up does not do this: it hides off-screen steps completely.
- Keyboard: Page Down, Space and the arrow keys scroll through every pinned part. Everything a
  mouse can do, a keyboard can do: the four step buttons, Skip, the bar's parts, the questions,
  the billing toggle, the FAQ.
- Counting numbers and the canvases are hidden from screen readers. The bar's payment list and
  the chat answer are announced politely when they change.
- "Skip to content" stays as the first link. Anything outside `main` sits in a landmark.
- Touch targets are at least 44px.
- The background's own movement stops when the tab is hidden and when motion is off.

### How it loads

- The build prerenders the plain page for `/`. `HomeCrawlerFallback` and its first-frame helper go.
  The reason the real page could not be prerendered before (its hero started invisible) no longer
  applies. A crawler, a visitor without JavaScript and the first paint all get the whole page.
- The app mounts with `createRoot`, not hydration, so React replaces the prerendered page with an
  identical one. That stays: moving to hydration, or to a lighter first script for this page, is
  a project of its own. Not checked: whether a visitor who scrolled before that moment keeps
  their place. The build must test it and hold the place.
- The headline font is preloaded as it is today.
- The movement code is its own file, fetched with its own error handling. If it fails, nothing
  is shown and nothing reloads. It is not in the first download.
- The film can start only after the app's main script has run and the movement file has arrived.
  The site's own code notes that the main script is large and runs late on a slow connection.
  So on a phone there is a stretch where the plain page is up and the film is not ready, and a
  visitor who scrolls in that stretch keeps the plain page. How long it is has not been
  measured. The build measures it (first paint to film-ready, on the same slowed-down phone
  profile as the speed numbers) and reports it. No pass mark is set here. How early the
  movement file is asked for (a preload hint in the prerendered page is one way) is the
  builder's choice, as long as the headline is not delayed.
- The content security policy allows no inline script. The mock-up sets its layout classes from an
  inline script in the head; the real page uses CSS media queries instead (the classes depend
  only on width and height).
- A link with a section in it (for example `/#pricing`) lands on that section in both versions,
  including on first load.

## How it is built

React and the movement code have a hard line between them.

- **React owns every element and every word.** The movement code creates no elements and writes
  no sentences. The mock-up builds most of its content by script, setting markup from strings in
  fifteen places; none of that survives. The one kind of text the movement code changes is a
  counting number whose final value React already drew.
- **The movement code owns position, size, opacity and layout state** on elements React hands
  it, and React never restyles those elements after they are drawn. It is plain TypeScript with no
  React in it.
- **Its sums are separate from its hands.** Where everything is at a given moment is a pure
  function of one number (how far the film has run) and the measured layout. That function, the
  fit-to-screen search and the plain-or-film decision are tested without a browser.
- **The pin is a setting, not the foundation.** Where the progress number comes from (scroll,
  today) is replaceable. Each of the three pinned parts has its own off state (stacked, a flat
  row, unpinned), and the film's length is one value. If the pin is shortened or dropped again,
  as it was in August, the scenes are not rewritten.
- **One timeline, written once, with names.** The mock-up keeps a scene's timing in several
  places (two tables, plus numbers inside the drawing code) and its state in one- and two-letter
  names. The real code has one named table that the film, the rail, the dots and the tests all
  read. A second person can change one scene's timing in one place.
- **One loop.** It reads the scroll position once a frame and listens to no scroll event. It
  measures the page when the size changes, when the fonts arrive, and when a strip above the
  page appears or is closed, not every frame (the mock-up reads ten or eleven element positions
  on every frame). It does nothing on a frame where nothing
  changed. Per frame it changes position, scale and opacity only, wherever it can. The mock-up
  also changes a text colour, a blur and a clip shape per frame; each of those stays only if it
  is smooth on the test phones (named in "How it will be checked"), and is listed.
- **It starts and stops cleanly.** It survives being started twice (the app runs in strict mode),
  and it stops completely when the visitor leaves the page: no loop, no observers, no WebGL
  context left behind, nothing left written on `html` or `body`. The mock-up has no stop at all.
- **The canvases are optional at every step.** They are created by the movement code, never in
  the markup, only in the film version, only where WebGL exists, with fewer dots on screens
  narrower than 1000px (2,400 against 9,000). If the context is lost, or the device cannot draw
  them smoothly, they switch themselves off and the gradient remains.
- **Nothing is hard-coded twice.** The mock-up writes the row count, twelve, into its markup, its
  sums, its arrays and its shader code, and repeats its colours as numbers in the shaders. The
  real code takes both from one place.
- **It explains itself.** The folder opens with a short guide: the timeline table, how to change
  a scene, how to switch a pin off.

Left to the builder: file and function names; which of the small reveals run from the shared loop
and which from plain CSS, as long as every supported browser still shows them; how `#how` is made
to land on the Check step in the film; the grey that replaces `#5d5b57`; whether the browser's
top bar is tinted to match the page.

## How it ships

Built in steps behind a build-time switch. The switch chooses which home page the build takes
in: today's or the new one. It is not a lazy import and not a check made in the browser.
`App.tsx` imports the home page eagerly on purpose, because it is the first thing a signed-out
visitor sees, and a lazy import would put the app's loading screen between the prerendered page
and the real one. So a build with the switch on starts exactly as the finished page will, and
its first-paint and speed numbers are real from the first step. A build with the switch off
holds nothing of the new page, and `/` is today's page, untouched.

How the choice is wired is the builder's (an alias in the bundler's settings is one way). Two
things are fixed. The app's build and the prerender's own build follow the same switch. And two
tests hold it: the output of a switch-off build contains no file and no sentence of the new
page, and in a switch-on build the prerendered `/` is the new plain page.

The switch is on in three places only:

- Where a build variable sets it: the development server, a local build, the home page's own
  check job.
- On Cloudflare previews of this work's own branches. The build already reads the branch name
  Cloudflare gives it (`frontend/scripts/crawlPolicy.mjs` uses it to tell a preview from
  production). The rule here is narrower than that file's: a named pattern for this work's
  branches, set in the plan. Previews of every other branch keep today's page, so other work in
  flight never shows a half-built home page. Nothing changes in the Cloudflare account.
- For everyone, at step 6.

The steps:

1. The switch, and the plain page: all eight sections from the copy files, the new header and
   footer, the claims test run against it. With the switch on, the prerender writes the plain
   page for `/`. A job of its own builds with the switch on and holds the two tests above.
2. The browser tests join that job (the size sweep and the first-screen checks), and the core of
   the movement code is written: measuring, the film, start and stop.
3. The other sections' movement, and the controls React owns: Skip, the motion switch, the
   questions, the billing toggle.
4. The two canvases, with their gates.
5. The numbers and the hand checks: speed, size and layout shift before and after, the time to
   film-ready, everything under "By hand", and Sid's look at the film on his own phones. If the
   film fails on phones, call 15 is applied here, before anything goes live.
6. The new page becomes the only home page: the switch, the old page, `HomeCrawlerFallback`,
   their tests and the libraries are deleted. After this step, going back is a revert.

Until step 6, production serves today's page and today's prerendered HTML for `/`.

Forecast, not a measurement: a reviewer put the build at three to five working days, from the
size of the mock-up and the pace of the sign-in redesign, with a preview of the plain page on the
first day and of the film around the second or third. Sid's review time is not in that number.
Nor is what the readers' check added afterwards: the home page's own check job and the second
build.

## Where the real page differs from the mock-up

1. Words, prices and plan lines come from the copy and price files, whole.
2. Nine FAQ answers in full, not four short ones.
3. The real footer, the real routes, live offers.
4. Skip, and the motion switch. The mock-up has neither.
5. Reduced motion gives the plain page. The mock-up kept the pin and showed four still frames.
6. The plain hero is the film's first frame, and the plain page is the default. In the mock-up
   the film is the default and the plain layout is a smaller, script-made fallback.
7. A phone menu, and the Import button in the phone header. The mock-up hides both.
8. Screen readers can read every step of the film.
9. The film's position is counted from its own top edge, so a strip above it changes nothing. The
   mock-up counts from the top of the page.
10. One grey is lifted for contrast.
11. The site's own font files, with sizes fitted again.
12. No inline script, and nothing written on `html`.
13. The film asks the browser's own support test before it starts. The mock-up starts it
    everywhere.
14. Above the header the real page can carry an offer strip, the Android app strip and, on an
    iPhone, Apple's own app banner. The mock-up has none of them.

## Calls made here, not by Sid

1. The off switch exists at all. It was offered together with Skip; his reply named Skip only.
2. The switch lives in the header and the phone menu, reads "Motion on" or "Motion off", and is
   hidden when the film cannot run at all. How long its choice lasts is Sid's item 4.
3. Skip also appears on the months. It does not appear on the ending.
4. Reduced motion gets the plain page, not the mock-up's four still frames.
5. The film switches on only when that cannot move the page; otherwise the visit stays plain.
6. The plain page is what gets prerendered, and `HomeCrawlerFallback` is deleted.
7. On phones the Import button moves into the header and the bottom bar goes.
8. `#how` lands on the Check step. `#security` lands on the "Never" section. `#difference` retires.
9. The header links keep the mock-up's labels: Features, Ask Fyn, Trust, Pricing, FAQ.
10. Nine full FAQ answers; plan lines from the price file; no comparison table.
11. The app sentence moves to the footer; Ask Fyn keeps the daily-limit line.
12. The bank pages' button takes the new label, because it reads the same key.
13. `gsap`, `three`, `@react-three/fiber` and `@types/three` are removed once nothing imports them.
14. The canvases switch themselves off on a device that cannot draw them smoothly.
15. If the film fails on phones (Sid's look at it on his own phones, or the 50 ms rule on the
    slowed-down phone profile), phones ship with the plain page: touch devices whose shorter
    screen side is under 600px, a number set here. Tablets and laptops keep the film. This would
    be reported, not decided silently.
16. Browsers: the page must read correctly, plain at least, on every browser the build targets.
    The build names no target, so the bundler's default list applies. Read on 2026-12-22 from an
    older local install, it is Chrome 111, Edge 111, Firefox 114, Safari 16.4 and iOS 16.4; it
    is read again once this work has its own install. The film must run on current Chrome, Edge,
    Firefox and Safari, and on Safari from iOS 16.4, the phone app's own floor. On anything in
    between, the support test decides (the fifth condition): film where everything it needs is
    there, plain where it is not. The repository's browser tests leave Safari's engine out, with
    a comment that the product's support list does not include it. For this page that cannot
    hold, because iPhone browsers run on Safari's engine. So the home page's own check adds a
    run on that engine (call 18), and Safari itself on an iPhone is checked by hand.
17. Several pull requests behind a switch, not one large one.
18. The home page gets its own browser check on pull requests that touch it. It is a job of its
    own that needs only the frontend: it builds with the switch on, serves the built,
    prerendered output, and runs the size sweep and the first-screen checks on Chrome's engine
    and on Safari's. The browser run that pull requests already have (a smoke run, on Chrome's
    engine only) cannot stand in: it starts the whole product on the development server, which
    serves no prerendered page and no security headers. Not established: that Safari's engine
    runs this check on the pull-request machines. If it does not, that one run moves to the
    nightly workflow, which already installs that engine when asked, and the plan says so.
19. The smoothness bar in "How it will be checked" (no frame over 50 ms with the processor slowed
    four times) is a starting point set here. No budget is on record.
20. The "Never" section shows three of the six "always" lines, as the mock-up does. The other
    three are said elsewhere on the page.
21. Both plan cards end in "Import a statement". Today they read "Start free" and "Get started".
22. The sign-up button reads "Import a statement" everywhere, as in the mock-up. Today the main
    button reads "Import your first statement"; the shorter label also fits the header button.

Calls 23 to 32 came out of the readers' check.

23. Skip's place: the foot of the pinned part, on the right, in every layout, and by itself
    where the layout has no rail. The mock-up has no Skip to copy.
24. The new page no longer names recurring payments or Financial Memory. Their cards went with
    the capabilities section, and no plan line carries them.
25. The switch picks the home page at build time and is never a lazy import. It is on for this
    work's own previews by branch name, not for every preview.
26. The order of the steps: with the switch on, the plain page is prerendered from step 1, and
    step 5 is numbers, hand checks and Sid's look, not new code.
27. A fifth condition for the film: the browser's own support test. With it goes one rule for
    every CSS feature the page uses. It works on the oldest browsers the build targets, or it
    has a fallback written beside it, or it is on the film's must-have list and tested by that
    fifth condition. The builder lists each feature with which of the three it is.
28. The app keeps mounting the way it does today. The time from first paint to film-ready is
    measured and reported, with no pass mark.
29. The test phones are Sid's own iPhone and Android phone, plus Chrome's phone emulation with
    the processor slowed four times. On his phones his word decides; on the emulation the 50 ms
    rule does.
30. The mock-up's check script stays outside the repository, with the mock-up. The check is
    written again as a browser test from the rules and the size list in "The size sweep", with
    five sizes added here. The first run on the real page is the baseline.
31. A strip that arrives after the visitor has scrolled does not move what is on the screen.
32. The first screen must also hold with Apple's app banner showing. Looking at that needs a
    real iPhone and a build that carries the App Store id.

## Parts

| File or folder | What happens |
|---|---|
| `frontend/vite.config.ts`, `frontend/scripts/prerender.mjs`, `frontend/src/App.tsx` | The switch: which home page the build takes in. Never a lazy import. The exact wiring is the builder's. All of it goes at the last step. |
| `frontend/src/pages/Landing.tsx` | Untouched until the last step. Until then the new page (the eight sections, the header, the footer, the two strips) lives beside it in its own file, which takes its place and its name at the last step. |
| `frontend/src/pages/landing/` section files | One file per new section. Old section files, the `hero/` folder, the import demo and the page's helper components are deleted at the last step, once nothing imports them. `SiteFooter` keeps its name and its export: a test outside the page imports it. |
| `frontend/src/assets/landing/` | Stays. The shared `GetTheApp` component reads its store badges from here. |
| `frontend/src/pages/landing/landing-config.ts` | New sentences added; the button label becomes "Import a statement". A block stays only if something still reads it. |
| `frontend/src/pages/landing/plans.ts`, `offers.ts`, `OfferBanner.tsx` | Unchanged. |
| A sample-month data file in `frontend/src/pages/landing/` | New. The twelve rows and the opening balance. |
| A movement folder in `frontend/src/pages/landing/` | New. Pure sums, the film, the other sections, the two canvases, start and stop, the short guide. Loaded late. |
| `frontend/src/index.css` | The `.marketing` variables and classes for the new page. Old `m-` rules removed when unused. The first `:root`, `.dark`, `.glass-page` and `.flow-hero` rules keep their place (a contrast test reads them by position). |
| `frontend/scripts/ssr-entry.tsx` | Follows the switch. On: `/` renders the new plain page. Off: `HomeCrawlerFallback`, until the last step. |
| `frontend/src/pages/HomeCrawlerFallback.tsx` and its test | Deleted at the last step. Three comments elsewhere name files this work deletes, and are corrected: in `frontend/src/lib/normalizeLocation.ts`, in its test, and in `frontend/src/pages/auth-entry/StatementScene.tsx`. |
| `frontend/package.json`, `frontend/src/test/setup.ts` | The three libraries, the type package and the test clean-up for them removed. |
| `frontend/src/components/OpenInAppBanner.tsx` | Behaviour unchanged (Sid's item 5). Its comment and its test's wording are corrected at the last step: on `/` the strip stays at the top because a bar fixed to the bottom would sit over the film and its Skip control. The phone bar that the comment names today is gone by then. |
| `frontend/src/pages/CookiePolicy.tsx` and its test | Unchanged: the motion choice is not stored (Sid's item 4). |
| Tests under `frontend/src/pages/` and `frontend/src/pages/landing/` | Rewritten for the new sections. The claims test stays and keeps every ban; its one rule that counts sign-up buttons by label learns the new label. |
| The home page's browser check, and `.github/workflows/ci.yml` | New (call 18): the tests, their own settings file (they read the built output; the existing settings start the development server) and the job. Where the tests live is the plan's; `e2e/` already carries the browser-test tool, so nothing is added to the app's own packages. |
| `e2e/tests/user-portal/journey.spec.ts` | Changed at the last step. Its home page check looks for a link named "get started", "register" or "sign up". The new page has none of those, so it looks for "Import a statement". This test runs nightly, not on pull requests. |
| `docs/project-management/standards/marketing-claims-checklist.md` | Run for every new sentence. Its row that says the apps are on no store is out of date against the copy file and the claims test, and is corrected. |

Imported from outside the home page (a script read every import under `frontend/src` and
`frontend/scripts` on 2026-12-22): `landing-config.ts` (19 files), `plans.ts` (9) and `offers.ts`
(4), which keep their shape; `SiteFooter`, by one test; and `Hero`, `Nav`, `MagneticLink` and
`primitives`, by `HomeCrawlerFallback.tsx`, which goes at the last step. Every other file under
`pages/landing/` is free to change.

Traps the builder should know:

- The pinned stage uses sticky positioning, which stops working under any ancestor that clips its
  overflow. A search found none today in `index.html`, `App.tsx`, `Landing.tsx` or the page-level
  rules of `index.css`; the new wrappers must not add one.
- Raw colour values are allowed only in files under `pages/landing/`, and `Landing.tsx` is not one
  of them.
- Every CSS variable used without a fallback must be declared in `index.css`.
- The commit check blocks an added line that holds a run of ten or more digits, unless the run
  looks like a placeholder. Sample amounts and timings stay well under that.
- Lint fails on a promise left unhandled.
- The test environment has no layout, no WebGL, and media queries that never match, so page-level
  tests see the plain version.

## How it will be checked

**The gates that exist.** Lint with no warnings, type-check, the whole frontend test suite, and a
full build including the prerender. The claims test, the accessibility test, the colour tests and
the prerender tests all pass, rewritten where they pinned the old page and never loosened.

**New tests.**
- The timeline: each step starts and ends where the table above says, and never runs backwards.
- Positions at fixed moments: for a given progress and layout, each row is where it should be.
- The fit search: it picks the right layout for a list of screen sizes, and plain when nothing fits.
- Plain or film: each of the five conditions alone forces plain.
- Start and stop: after stopping, no loop, no observer and no WebGL context remains, and starting
  twice does no harm.
- The sample month: rows sum to the closing balance; in minus out equals kept; the bar's parts
  sum to the total; every sample answer equals what the rows give.
- Words: every sentence on the page comes from the copy, price or sample-data files.
- The prerendered page: one `h1`, every section's words present and visible, no canvas, no hidden
  text, every section link resolves, all policy links present.
- Skip lands on the next section. The motion choice is applied before the film can start, holds
  when the visitor leaves the home page and comes back without a full page load, and writes
  nothing to the browser's storage.
- A reload with the film on: the visitor comes back at the same section or step, on the plain
  page (the film does not start under a visitor who is not at the top). The place is noted in
  the page's own history entry, which a reload keeps; nothing is written to the browser's
  storage and no cookie is set. A reload of the plain page at its foot comes back at its foot.
- The switch: the two output tests in "How it ships".
- A strip that arrives late: with the page scrolled, what is on the screen does not move.

**Against the mock-up.** Before the rewrite is trusted, the mock-up's own positions are recorded
in a real browser over a grid of scroll positions and screen sizes, and the real page is compared
with them number for number. Each difference is fixed or listed with its reason.

**The size sweep.** The mock-up came with a check script. It opens the page at a list of screen
sizes and reads the browser's own layout and hit-testing, not the page's layout code. That
script is tied to the mock-up's markup and stays outside the repository with it. The check is
written again as a browser test for the real page, with these rules, at every size:

- In the film, at each step: no text or button is off the screen or under the header; no text
  touches the statement, the rail's buttons or other text; a date, an amount or a name on the
  statement is never cut short or out of its row; no category tag sits on an amount; the stage
  is not empty; the bar is there at the end.
- No text is smaller than the limits in "The two versions".
- In the plain version: nothing runs off the side or sits on anything else, and the first button
  is on the first screen.
- The months: no card is cut or under the header, and no heading sits on a card.
- Ask Fyn: the phone is whole, on the screen and clear of the header; pressing each question
  shows its answer, whole, on the screen.
- The ending: its button is on the screen.
- The page never scrolls sideways.
- New for the real page: Skip is on the screen and covers nothing; with a strip showing, the
  headline and the Import button are on the first screen.

For each size it also records film or plain, so a longer sentence that tips a screen into plain
is seen. No such record exists for the last mock-up: while it was being built its check ran at up
to 52 sizes at a time, and the last version did not get a full run. So the first run on the real
page is the baseline, and Sid sees it.

The sizes, width by height. The first 70 are every size the mock-up's check was ever run at,
read back from this work's own record:

```
280x653 300x500 320x300 320x480 320x568 320x640 320x720 360x300 360x560 360x640
360x740 375x553 375x667 375x812 390x664 390x800 393x852 400x300 412x915 430x932
480x320 500x400 500x560 557x600 558x600 560x440 568x270 568x320 592x360 600x900
619x500 619x619 620x400 620x619 640x304 653x280 667x331 667x375 700x250 700x560
740x360 768x1024 800x304 800x500 820x1180 844x340 844x390 900x619 915x412 932x380
932x430 999x800 1000x582 1000x619 1000x620 1000x800 1024x560 1024x600 1024x768
1180x820 1200x260 1280x600 1280x640 1280x720 1366x768 1440x860 1536x864 1920x600
1920x1080 2560x1440
```

Edges of the layout rules that those runs missed are checked too: `799x500` against `800x500`
(the compact layout's width), `640x360` beside `667x375` (phones on their side, which are one
column), and `640x303` (the one-column edge at 304 tall). Two of those five were already among
the 70, so this adds three sizes.

The first run on the real page (23 December) found three faults, all fixed in the page:

- At 280px wide the header's mark, button and menu were 11px wider than the bar, so the menu
  button ran off the side and the page scrolled sideways. Under 300px wide the bar's gaps and the
  button are now smaller.
- On a screen shorter than 620px in one column, the first "Import a statement" button was below
  the first screen at 17 of the sizes, and with the Android "Get the app" strip showing the
  headline was cut off at 7. On such a screen the buttons now come straight after the headline,
  with the paragraph after them, and the headline is sized by the height that is left. The
  compact layout does the same under 360px tall. Every word stays on the page. This is a
  difference from the mock-up, which kept the paragraph above the buttons at every size.
- In WebKit, the engine of every iPhone browser, the page moved 2530px down (at 1440x860) at the
  moment the app replaced the prerendered page: the browser's scroll anchoring held on to an
  element of the page being removed. A reload from 5000px ended at 7530px every time, and a link
  to a section such as `/#how` ended far past it in about one load in six. The running page now
  arrives with anchoring switched off and switches it back on once it is in place. Anchoring
  stays on for the prerendered page: switching it off there cost Chromium 28px on a reload,
  because the browser could no longer keep the reader's place while the fonts arrived. Two
  checks were added for this: a reload leaves the page where it was, and a page opened at a
  section never jumps away from it on the way. Only Playwright's WebKit was run, not Safari
  itself.

Eleven sizes were added on either side of the edges of those two rules: `280x400` `299x600`
`300x600` `599x400` `600x400` `799x619` `799x620` `800x359` `800x360` `1000x359` `1920x300`.
That makes 84 sizes. The list the checks run is `e2e/home/sizes.ts`.

The sweep runs in the home page's own job (call 18) on every pull request that touches the home
page.

**By hand, on a preview build, with proof.** The repository's browser tests, on pull requests
and nightly alike, run against the development server, which sends no security headers and
serves no prerendered page. The home page's own check reads the built page, but not Cloudflare's
headers, a real phone or a screen reader. So these stay by hand.
- The production build with the real security headers: no blocked script, no console error. A
  real Cloudflare Pages preview is the authority; `npx wrangler pages dev dist`, run from
  `frontend/`, is the local stand-in.
- Reduced motion; JavaScript off; WebGL off; WebGL context lost part-way.
- Keyboard only, top to bottom. A screen reader (VoiceOver), top to bottom.
- Scrolling the whole page in Chrome's phone emulation with the processor slowed four times: no
  frame longer than 50 ms. This and Sid's own phones are "the test phones".
- Safari in the iOS Simulator, Chrome in the Android emulator, Firefox on the Mac.
- A visitor who scrolls before the script arrives keeps their place.
- A link straight to each section lands on it.
- On an Android browser, the app strip arriving: at the top of the page it pushes the page down
  once, as today; with the page scrolled, nothing on the screen moves.
- Last, Sid's own phones, an iPhone and an Android phone: the whole page, top to bottom, on
  each. His word is the pass mark for the film on phones (his item 3). On the iPhone, also the
  first screen with Apple's app banner showing, if the preview carries the App Store id.

**Speed and size, before and after, from the same machine and the same kind of build.** The time
to the headline (three runs each) must not be worse. The first download for `/` must not be
larger. Layout shift on the first screen must not be worse, measured both times with the Android
strip showing, which needs a test that presents itself as an Android browser. The time from
first paint to film-ready is reported, with no pass mark. All of these go in the pull request.

Not checked while writing this doc, and owed by the build: the mock-up on real Safari, on a real
phone and on a slower laptop; the mock-up's last version at the full list of screen sizes; frame
rate on a phone; how long the plain page is up before the film is ready, and how many phone
visitors scroll in that time and so never see the film; today's layout shift with the Android
strip showing; how tall Apple's app banner is, and whether the Simulator draws it; whether an
offer is live today; whether Skip's place tips any phone size into plain; whether Safari's
engine runs in the pull-request job; the browser support of each CSS feature the mock-up leans
on (`@property`, `color-mix()`, `svh` units, `text-wrap: balance`, `overflow: clip`, the
standalone `rotate` property, `mask-composite`); and the new sentences against the product.

## Sizes

Measured on the mock-up file, which is not a built bundle: its movement code is 43,546 characters,
18,394 bytes compressed, of which the two canvases are 3,808; its styles are 27,717 characters,
7,787 bytes compressed. The real code will differ, because the words and the markup move to React
and the rewrite adds names and a stop. It cannot be measured until it exists.

What the home page stops fetching: three.js (86,549 and 100,960 bytes compressed, for its two
files) and GSAP with ScrollTrigger (28,302 and 17,961). These are whole files from an older local
install, not what the bundler ships today. framer-motion stays: the app's own buttons use it, so
it is in the first download whatever this page does.

No performance budget is on record for this page. The last measured change was PR #2079
(2026-10-10), which put the real headline into the prerendered page: in a throttled phone test
the time to the largest element went from 4.28 s to 1.88 s, with no layout shift. This design
keeps that mechanism. That "no layout shift" is no baseline for the strips: the Android strip
has been on by default only since 2026-11-10, a month after that test. Today's figure with the
strip showing is not on record, so the build measures it before it changes anything.

## Left for later

- Counting how often Skip and the motion switch are used. The site counts page views, and its
  step counters record signed-in users only, so there is nowhere to send a signed-out visitor's
  press.
- Whether the sign-in page should follow the dark look. It was redesigned on 2026-12-19 and keeps
  that look.
- A light version of this page. The page is dark by design; see Sid's item 2.
- The other public pages (bank pages, help, policies) keep their current look.
