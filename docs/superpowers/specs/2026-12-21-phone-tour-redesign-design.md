# Phone app tour: redesign — Design

**Status:** Sid asked for this on 2026-12-21 ("make tour more interesting, reframe the wordings and
make the buttons look good, they block the screen", then "add some animation as well"). Phone app
only. The web tour is unchanged.

## 1. Why

People sign up but do not add a statement (see the 2026-12-20 activation readings). The tour is the
one moment every new phone user is guided through the app, and today it hides the app it is
describing and puts adding a statement third of seven.

## 2. What the tour does today (read from the code on origin/main)

- `RootNavigator` renders the real `AppTabs` with `TourOverlay` on top while the setup step is
  `tour`. Finishing or skipping moves the setup step to `success`; it never completes setup itself.
- `TourOverlay` (`mobile/src/onboarding/TourOverlay.tsx`) is an `AppModal` with a 60% black layer
  over the whole screen and a card stuck to the bottom edge, covering the tab bar.
- Nothing is highlighted. The spotlight was left as a "follow-up" because a step that changes tab
  must wait for its target to mount.
- "Skip" is 12 pt grey text. There is no progress indicator, no icon, and no animation.
- Android's back button does nothing during the tour (no `onRequestClose`).
- Seven steps (`tourSteps.ts`): Home, Accounts, Import, Transactions, Budgets, Goals, Insights.
  Accounts, Budgets and Goals point at rows inside the More list.
- Targets are already registered: Home, Transactions and Insights tab icons (`AppTabs`), the "+"
  button (`ImportFabButton`), and the Accounts, Budgets and Goals rows (`MoreScreen`).

## 3. Goals, non-goals, anti-goals

**Goals**
- The app stays visible during the tour; the step's control is highlighted.
- Adding a statement is the second step, and the clearest one.
- Short, friendly wording; good-looking controls; progress shown.
- Calm animation that makes each step feel connected to the next.

**Non-goals**
- The web tour, the setup screens before and after the tour, the checklist card.
- Letting people tap through to the highlighted control during the tour.

**Anti-goals**
- Anything that changes the bottom bar's design (standing rule).
- Motion that ignores the phone's Reduce Motion setting, or loops that make tests slow.
- A tour that can trap someone: Skip and Android back must always work.

## 4. Approaches considered

1. **Restyle only** (no dark layer, nicer card, new wording, no highlight). Cheapest, but the card
   still says "the + button" without showing it.
2. **Highlight targets on the bottom bar only** — chosen. Every step points at something on the
   bottom bar, which is always on screen, so there is no "wait for the screen to mount" race.
   Accounts, Budgets and Goals become one "More" step.
3. **Highlight targets anywhere** (rows inside More, cards on Home). Needs waiting for each screen
   to mount and scroll; more steps, more ways to break; not worth it for a five-step tour.

## 5. Design

### 5.1 Steps and wording (5 steps)

| # | Tab shown | Highlight | Icon | Title | Line |
|---|-----------|-----------|------|-------|------|
| 1 | Home | Home tab | `home` | Your money at a glance | Spending, budgets and balances, all from the statements you add. |
| 2 | Home | "+" button | `document-text` | Start here: add a statement | Tap + and choose a PDF or CSV from your bank. Fynora reads it and sorts every transaction. |
| 3 | Transactions | Transactions tab | `swap-horizontal` | Every rupee, sorted | Search, filter, and change any category with a tap. |
| 4 | Insights | Insights tab | `stats-chart` | See where it goes | Spot your patterns and habits, month by month. |
| 5 | More | More tab | `flag` | Plan ahead | Budgets, savings goals and all your accounts are under More. |

Step 2 stays on Home: the "+" opens a menu, not the Import screen, so opening Import there would
show a screen the highlighted button does not lead to.

### 5.2 Layout

- Still one transparent `AppModal`, so taps cannot reach the app underneath (the app keeps moving
  while someone reads), but with no dark layer: a very light scrim (about 8% black) only, so the app
  is clearly visible.
- A highlight ring around the target: a rounded outline in the brand colour with a soft glow, a few
  points larger than the target.
- The card floats above the bottom bar (bottom offset = `pillCoverHeight(insets.bottom)` + 12),
  with side margins, rounded corners, glass surface. It never covers the bottom bar or the ring.
- Card contents, top to bottom: icon in a tinted circle and "Skip tour" (a real button, top right);
  title; one line; a row with progress dots on the left, and "Back" (arrow, from step 2) and the
  primary button on the right. The primary button reads "Next", and "Done" on step 5.
- Android back = Skip. Screen readers hear "Step 2 of 5" with the title; the ring is hidden from
  them.

```
┌───────────────────────────────────────┐
│   (app, fully visible)                │
│ ┌───────────────────────────────────┐ │
│ │ (📄)                    Skip tour │ │
│ │ Start here: add a statement       │ │
│ │ Tap + and choose a PDF or CSV ... │ │
│ │ ● ━━ ● ● ●           ←  [ Next ]  │ │
│ └───────────────────────────────────┘ │
│  ( Home  Txns  (+)  Insights  More )  │  ← "+" has the ring
└───────────────────────────────────────┘
```

### 5.3 Animation (Reanimated 4, already in the app)

| Moment | Motion | Reduce Motion on |
|--------|--------|------------------|
| Tour opens | Card fades in and rises 24 pt (280 ms, ease-out); ring fades in | Fade only |
| Next / Back | Ring glides to the new target (spring, about 350 ms); title, line and icon slide out and in from the side you are moving towards (220 ms) | Ring jumps; text cross-fades |
| Each step | Icon pops in (scale 0.85 to 1, spring) | No scale |
| Ring, while shown | Gentle breathing glow: outline grows by about 6% and fades, repeating every 1.6 s | Static ring |
| Progress | Active dot widens into a short bar (200 ms) | Instant |
| Taps | Light haptic on Next/Back, success haptic on Done (existing `lib/haptics`, honours the in-app switch) | Same |

The repeating glow must be mocked or off in Jest (`reanimated-infinite-animation-fake-timers`).

### 5.4 Measuring the highlight

- All five targets are on the bottom bar, which is always mounted, so they always exist.
- Add a `more` target (More tab icon); remove the now-unused `accounts`, `budgets`, `goals`
  registrations from `MoreScreen`.
- Ring position = `target.measureInWindow` minus the overlay root's own `measureInWindow`. Both
  are measured in the same frame, so Android edge-to-edge, the status bar and the modal's origin
  cancel out.
- Measure when the step changes (after one frame, since the tab change moves the bar's focus
  state, not its position), and again on rotation or window size change. The bar slides away when
  the keyboard is open; no keyboard can be open during the tour.
- If a target cannot be measured (null ref, zero size), show the card without a ring. The tour
  never blocks on measurement.

## 6. What changes

- `mobile/src/onboarding/tourSteps.ts`: five steps, add `icon` and `target` fields.
- `mobile/src/onboarding/TourOverlay.tsx`: rebuilt as in §5, split into a few small parts
  (spotlight ring, card, dots) in the same folder.
- `mobile/src/navigation/AppTabs.tsx`: register `more`.
- `mobile/src/screens/MoreScreen.tsx`: drop the three unused registrations.
- `mobile/src/navigation/RootNavigator.tsx`: Skip also on Android back (via the overlay); no other
  flow change.
- Tests: `TourOverlay.test.tsx` rewritten, new tests for the measuring helper, existing
  `RootNavigator.test.tsx` tour tests still pass.

## 7. Release and measurement

Reaches people with the next store build after 1.2.5. Before and after that build, compare how many
new phone users reach the last setup screen, and how many open Import on their first day (the
activation counts from PR #2896).

## 8. Left to the builder

Exact colours from the existing theme, spring settings within the timings above, icon names if an
Ionicons name differs, and how the overlay is split into files.
