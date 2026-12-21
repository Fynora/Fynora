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
| 2 | Home | "+" button | `document-text` | Add your first statement | Tap + and choose a PDF or CSV statement from your bank. You check the transactions before anything is added. |
| 3 | Transactions | Transactions tab | `swap-horizontal` | Every rupee, sorted | Search and filter your transactions, and fix a category if it's wrong. |
| 4 | Insights | Insights tab | `stats-chart` | See where it goes | Spot your patterns and habits, month by month. |
| 5 | More | More tab | `flag` | Plan ahead | Budgets, savings goals and all your accounts are under More. |

Step 2 stays on Home: the "+" opens a menu, not the Import screen, so opening Import there would
show a screen the highlighted button does not lead to.

### 5.2 Layout

- Not a native modal any more: an absolutely placed full-screen `View` rendered by `RootNavigator`
  next to `AppTabs`, in the same React Native root. It takes every touch, so the app cannot be
  tapped underneath, and shows a very light scrim (about 8% black) only, so the app is clearly
  visible. Being in the same root, the lock screen and the launch animation (both plain views over
  the root) cover it as they cover the app, and both measured rectangles are in one coordinate
  space (see §5.4). Android back is handled with `BackHandler` and skips the tour.
- A highlight ring around the target: a rounded outline in the brand colour with a soft glow, a few
  points larger than the target.
- The card floats above the bottom bar: bottom offset = `pillCoverHeight(insets.bottom)` + 12.
  `pillCoverHeight` is the exact height `FloatingTabBar` occupies (`tabBarLayout.ts`: pill height
  plus its bottom gap), so the card starts 12 pt above the pill. Side margins, rounded corners,
  glass surface. Its height is capped at the space above the pill minus the top safe area; past
  that, the text scrolls inside the card, so large text or landscape never pushes the buttons off
  screen or over the ring.
- Card contents, top to bottom: icon in a tinted circle and "Skip tour" (a real button, top right);
  title; one line; a row with progress dots on the left, and "Back" (arrow, from step 2) and the
  primary button on the right. The primary button reads "Next", and "Done" on step 5.
- Screen readers: the card is the only thing they can reach (`accessibilityViewIsModal` on iOS,
  the app behind marked `importantForAccessibility="no-hide-descendants"` on Android while the tour
  shows). On each step, focus moves to the title and "Step 2 of 5, Add your first statement" is
  announced: `AccessibilityInfo.announceForAccessibility` on iOS, a polite live region on Android.
  The ring is hidden from them.
- One press at a time: Next, Back, Done and Skip share one guard, released once the step change
  has rendered, so a double tap moves one step only.

```
┌───────────────────────────────────────┐
│   (app, fully visible)                │
│ ┌───────────────────────────────────┐ │
│ │ (📄)                    Skip tour │ │
│ │ Add your first statement          │ │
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
| Next / Back | Ring glides to the new target (spring, about 350 ms); title, line and icon move 12 pt in from the side you are moving towards while fading in, inside the card (220 ms) | Ring jumps; text cross-fades |
| Each step | Icon pops in (scale 0.85 to 1, spring) | No scale |
| Ring, while shown | Gentle breathing glow: outline grows by about 6% and fades, repeating every 1.6 s | Static ring |
| Progress | Active dot widens into a short bar (200 ms) | Instant |
| Taps | Light haptic on Next/Back, success haptic on Done (existing `lib/haptics`, honours the in-app switch) | Same |

The repeating glow must be mocked or off in Jest (`reanimated-infinite-animation-fake-timers`), and
cancelled when the ring unmounts. Reanimated's full-window `SlideInRight`/`SlideInLeft` are not used:
they start a whole window width away. Reduce Motion is read with Reanimated's `useReducedMotion()`,
which takes the setting when the app starts, the same as the bottom bar; a change made while the
app is open applies from the next launch.

### 5.4 Measuring the highlight

- All five targets are on the bottom bar, which is always mounted, so they always exist.
- Targets become the whole tab item (icon and label), registered on each tab's `Pressable` in
  `FloatingTabBar`, and the "+" button's wrapper. The icon-only registrations in `AppTabs` go, as do
  the now-unused `accounts`, `budgets`, `goals` registrations in `MoreScreen`.
- Ring position = `target.measureInWindow` minus the overlay root's own `measureInWindow`. On the
  New Architecture this is computed from the shadow tree. That is why the overlay must be in the
  same root as the bar: a native modal on Android is a separate dialog window whose real offset the
  shadow tree does not know, so the two numbers could disagree by the status bar's height.
- Measure on step change, when the overlay or the bar reports a new layout (`onLayout`), and on
  window size change. A result for a step that is no longer showing is dropped.
- If a target cannot be measured (no ref, zero or non-number size), show the card without a ring.
  The tour never waits on measurement.

## 6. What changes

- `mobile/src/onboarding/tourSteps.ts`: five steps, add `icon` and `target` fields.
- `mobile/src/onboarding/TourOverlay.tsx`: rebuilt as in §5, split into a few small parts
  (spotlight ring, card, dots) in the same folder.
- `mobile/src/navigation/FloatingTabBar.tsx`: register each tab item as a target (no visual change).
- `mobile/src/navigation/AppTabs.tsx`: drop the icon-only registrations; keep the "+" one.
- `mobile/src/screens/MoreScreen.tsx`: drop the three unused registrations.
- `mobile/src/navigation/RootNavigator.tsx`: unchanged flow; step 2's button only if §9 option A.
- Tests: `TourOverlay.test.tsx` rewritten, new tests for the measuring helper, existing
  `RootNavigator.test.tsx` tour tests still pass.

## 7. Release and measurement

Reaches people with the next store build after 1.2.5. Opening Import is not the goal; a saved
statement is. Before and after that build, compare, for new phone sign-ups, each import stage the
activation page already counts (PR #2896), from opening Import to a confirmed statement, and how
many finish the tour versus skip it. There is too little traffic for a split test today, so this is
a before-and-after reading, and is reported as one.

## 8. Review

ChatGPT reviewed this design and plan on 2026-12-21. Taken: same-root overlay instead of a native
modal (§5.2, §5.4), whole-tab targets, one guard for every button, a capped card, small in-card
motion instead of full-window slides, cancelled pulse, screen-reader announcements on both
platforms, honest step 2 and 3 wording, the stage-by-stage measure (§7). Not taken: cutting the
animation (Sid asked for it; it stays short and honours Reduce Motion). Open for Sid: step 2's
button (see §9).

## 9. Step 2's button (decided: A)

The card asks people to tap "+", but the tour takes touches. Option A (recommended): step 2 shows
"Add a statement" as its main button, which ends the tour, finishes setup and opens Import (the
`import` landing that the last setup screen already uses), with "Next" beside it to continue the
tour. Option B: keep only "Next"; people add a statement from the last setup screen.

Sid chose A on 2026-12-21. "Add a statement" finishes setup the same way the last setup screen's
"Import statement" does (`onboardingApi.complete()`, landing `import`, which `useSetupLanding`
opens); that code moves into a shared `useFinishSetup` hook. If finishing fails, the card shows
"We couldn't save that. Please try again." and stays on step 2.

## 10. Left to the builder

Exact colours from the existing theme, spring settings within the timings above, icon names if an
Ionicons name differs, and how the overlay is split into files.
