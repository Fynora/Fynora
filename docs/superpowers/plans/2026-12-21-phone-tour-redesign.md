# Phone Tour Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> In this repository the owner's rule is no subagents: execute with superpowers:executing-plans,
> in this session.

**Goal:** Rebuild the phone app's setup tour so the app stays visible, the step's bottom-bar control
is highlighted with an animated ring, the card is compact and good-looking, and the five steps put
"add a statement" second.

**Architecture:** `TourOverlay` becomes a full-screen absolutely placed `View` (not a native modal)
rendered by `RootNavigator` beside the real `AppTabs`, in the same root. Every step targets a control on the always-mounted bottom bar, measured with
`measureInWindow` relative to the overlay's own root. The overlay is split into a pure geometry
helper, a spotlight ring, and a card; motion uses Reanimated 4 and honours Reduce Motion.

**Tech Stack:** React Native 0.88, Expo SDK 58, react-native-reanimated 4.7, Ionicons, Jest +
@testing-library/react-native.

**Spec:** `docs/superpowers/specs/2026-12-21-phone-tour-redesign-design.md`

## Global Constraints

- Phone app only (`mobile/`). Web tour unchanged.
- The bottom bar's design must not change (`FloatingTabBar`, `ImportFabButton` look the same).
- Wording exactly as spec §5.1; buttons read "Skip tour", "Back" (accessibility label), "Next",
  "Done".
- Every motion has a Reduce Motion form (`useReducedMotion()` from react-native-reanimated), per
  spec §5.3.
- No infinite animation may run in Jest (`withRepeat` only when not under test, or mocked).
- Haptics only through `mobile/src/lib/haptics.ts` (`hapticSelection`, `hapticSuccess`).
- Node 22 for every mobile command: `npx --yes node@22 node_modules/.bin/<tool>`.
- Commit messages: no AI attribution trailer (repository rule).

## Review Focus

1. **Android back during the tour** — must skip the tour. Test in Task 3.
2. **Target not measurable, or measured late** (no ref, zero/NaN size, a result arriving after the
   step changed) — card shows, no ring or the right ring, Next still works. Tests in Tasks 2 and 4.
3. **Fast repeated taps on any button** (two taps before a re-render) — one step per tap burst, never
   past step 5, `onFinish`/`onSkip` once. Test in Task 3.
4. **Large text (1.3x and above) on a 320 pt wide phone** — card grows upward, buttons stay on one
   row or wrap without clipping, card never covers the bottom bar. Checked in Task 5 on the
   simulator.
5. **Back on step 1 / Skip from the last step** — no Back on step 1; Skip on step 5 calls
   `onSkip` once. Test in Task 3.

---

### Task 1: Five steps and bottom-bar targets

**Files:**
- Modify: `mobile/src/onboarding/tourSteps.ts`
- Modify: `mobile/src/navigation/FloatingTabBar.tsx` (register each tab's `Pressable` as the
  target named by its route: Home→`home`, Transactions→`transactions`, Insights→`insights`,
  More→`more`; read `RegisterContext` through a new `useTourRegister()` export of
  `TourTargetRegistry.tsx` that returns `(key, node) => void`)
- Modify: `mobile/src/navigation/AppTabs.tsx:184-201` (remove icon-only registrations; keep `import`)
- Modify: `mobile/src/screens/MoreScreen.tsx:95-107` (drop `accounts`, `budgets`, `goals`
  registrations and their `ref` use in the row map)
- Test: `mobile/src/onboarding/tourSteps.test.ts` (new), `mobile/src/navigation/AppTabs.test.tsx`

**Interfaces:**
- Produces: `type TourTargetKey = 'home' | 'import' | 'transactions' | 'insights' | 'more'`;
  `interface TourStep { key: TourTargetKey; tab: 'Home' | 'Transactions' | 'Import' | 'Insights' | 'More'; icon: string /* Ionicons name */; title: string; body: string }`;
  `TOUR_STEPS: TourStep[]` (exactly the five rows of spec §5.1, in order; `key` doubles as the
  target key).

- [ ] **Step 1: Write the failing tests**

`tourSteps.test.ts`:
```ts
it('has the five steps in order, adding a statement second', () => {
  expect(TOUR_STEPS.map((s) => [s.key, s.tab])).toEqual([
    ['home', 'Home'], ['import', 'Home'], ['transactions', 'Transactions'],
    ['insights', 'Insights'], ['more', 'More'],
  ]);
  expect(TOUR_STEPS[1].title).toBe('Add your first statement');
  expect(TOUR_STEPS[1].body).toBe('Tap + and choose a PDF or CSV statement from your bank. You check the transactions before anything is added.');
});
it('gives every step an icon', () => {
  for (const s of TOUR_STEPS) expect(s.icon).toMatch(/^[a-z-]+$/);
});
```
`AppTabs.test.tsx`, in `AppTabs tour target registration`: add `<TargetProbe tourKey="more" />`
and expect all five probes (`home`, `transactions`, `import`, `insights`, `more`) to read `found`;
rename the test to say so. This renders the real `FloatingTabBar`, so it proves the new
registrations.

- [ ] **Step 2: Run and see them fail**

Run: `cd mobile && NODE_OPTIONS=--experimental-vm-modules npx --yes node@22 node_modules/.bin/jest src/onboarding/tourSteps src/navigation/AppTabs`
Expected: FAIL (seven steps; `probe-more` reads `missing`).

- [ ] **Step 3: Implement**

Write the five steps with the spec's §5.1 titles, lines and icons (`home`, `document-text`,
`swap-horizontal`, `stats-chart`, `flag`). Register targets in `FloatingTabBar` with ref callbacks
kept stable per route key (memoise per key, see the comment at the top of `TourTargetRegistry.tsx`
on why an unstable ref callback loops); remove `registerByTab` from `AppTabs` and its comment. In `MoreScreen`,
remove the three registrations and the row `ref`, and its comment.

- [ ] **Step 4: Run the tests and the More screen tests**

Run: `... jest src/onboarding src/navigation/AppTabs src/screens/MoreScreen`
Expected: PASS. (`TourOverlay.test.tsx` still passes: it uses its own steps.)

- [ ] **Step 5: Commit** — `feat(mobile): five tour steps, all on the bottom bar`

---

### Task 2: Ring geometry helper

**Files:**
- Create: `mobile/src/onboarding/tourGeometry.ts`
- Test: `mobile/src/onboarding/tourGeometry.test.ts`

**Interfaces:**
- Produces:
  - `interface Rect { x: number; y: number; width: number; height: number }`
  - `RING_PAD = 6` (points added on each side)
  - `ringRect(target: Rect | null, origin: Rect | null, pad?: number): Rect | null` — target minus
    origin, grown by `pad`; `null` when either is null or the target has zero width or height.
  - `measureRect(node: { measureInWindow(cb: (x: number, y: number, w: number, h: number) => void): void } | null): Promise<Rect | null>`
    — resolves `null` for a null node or a result with any non-finite number. No timeout: the
    overlay drops stale results instead (Task 4).

- [ ] **Step 1: Write the failing tests**

```ts
it('places the ring relative to the overlay and pads it', () => {
  expect(ringRect({ x: 100, y: 800, width: 40, height: 40 }, { x: 0, y: 24, width: 390, height: 820 }))
    .toEqual({ x: 94, y: 770, width: 52, height: 52 });
});
it('has no ring without a target, without an origin, or for a zero-size target', () => {
  const o = { x: 0, y: 0, width: 390, height: 844 };
  expect(ringRect(null, o)).toBeNull();
  expect(ringRect({ x: 1, y: 1, width: 10, height: 10 }, null)).toBeNull();
  expect(ringRect({ x: 1, y: 1, width: 0, height: 10 }, o)).toBeNull();
});
it('measureRect resolves null for a null node or a non-number result', async () => {
  await expect(measureRect(null)).resolves.toBeNull();
  await expect(measureRect({ measureInWindow: (cb) => cb(NaN, 2, 3, 4) })).resolves.toBeNull();
});
it('measureRect resolves the measured rect', async () => {
  await expect(measureRect({ measureInWindow: (cb) => cb(1, 2, 3, 4) }))
    .resolves.toEqual({ x: 1, y: 2, width: 3, height: 4 });
});
```

- [ ] **Step 2: Run and see them fail** — `... jest src/onboarding/tourGeometry` → FAIL (module missing).
- [ ] **Step 3: Implement** both functions in `tourGeometry.ts`.
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** — `feat(mobile): measure where the tour ring goes`

---

### Task 3: The card — layout, controls and its motion

**Files:**
- Create: `mobile/src/onboarding/TourCard.tsx`
- Modify: `mobile/src/onboarding/TourOverlay.tsx` (rewrite)
- Test: `mobile/src/onboarding/TourOverlay.test.tsx` (rewrite)

**Interfaces:**
- Consumes: `TourStep`, `TOUR_STEPS` (Task 1). Ring from Task 4 is added there.
- Produces:
  - `TourOverlay(props: { steps: TourStep[]; navigateToTab: (tab: TourStep['tab']) => void; onFinish: () => void; onSkip: () => void })`
    — same props as today, so `RootNavigator` is unchanged; root view has `testID="tour-overlay-root"`.
  - `TourCard(props: { step: TourStep; index: number; count: number; direction: 1 | -1; onNext: () => void; onBack: () => void; onSkip: () => void })`
    with `testID="tour-card"`.

Behaviour (spec §5.2, §5.3):
- Root: `View` with `StyleSheet.absoluteFill`, `testID="tour-overlay-root"`, backdrop
  `rgba(0,0,0,0.08)`, taking every touch (no `pointerEvents` pass-through); no `AppModal`.
  `BackHandler.addEventListener('hardwareBackPress', …)` calls `onSkip` and returns `true`; removed on
  unmount.
- Card absolutely placed: `left/right: 16`, `bottom: pillCoverHeight(insets.bottom) + 12`,
  `maxHeight: windowHeight - insets.top - pillCoverHeight(insets.bottom) - 24`, glass surface,
  radius 20; the title and line sit in a `ScrollView` that only scrolls when the cap is reached.
- Header row: icon in a tinted circle (`Ionicons`, size 20, circle 36) + "Skip tour" button
  (`Button variant="link"`) at the right.
- Title, line; footer row: dots (`count` dots, active one 18×6 pill, others 6×6), then Back
  (`Ionicons chevron-back` pressable, `accessibilityLabel="Back"`, only when `index > 0`) and the
  primary `Button` labelled "Next" or "Done".
- Screen readers: card container `accessibilityViewIsModal`; `RootNavigator` passes
  `importantForAccessibility="no-hide-descendants"` to the `AppTabs` wrapper while the tour shows.
  Title group `accessibilityLabel={`Step ${index + 1} of ${count}. ${step.title}`}`; on each step
  change, `AccessibilityInfo.setAccessibilityFocus` on it and, on iOS,
  `AccessibilityInfo.announceForAccessibility` with the same text; Android uses
  `accessibilityLiveRegion="polite"`.
- Next: `hapticSelection()`, or `hapticSuccess()` on Done. Back: `hapticSelection()`.
- One guard for all four buttons: a ref `busy` set on any press and cleared in an effect after the
  new step has rendered; presses while set are ignored. Done/Skip set a `finished` ref that is never
  cleared. Next on the last index never increments past it.
- Motion: card enters with `FadeInDown.duration(280)` (`FadeIn` when reduced); the title/line/icon
  group is keyed by `step.key` and enters with a custom entering animation: opacity 0→1 and
  translateX `12 * direction`→0 over 220 ms (opacity only when reduced). Not `SlideInRight`, which
  starts a window width away. Icon scales 0.85→1 with `withSpring` (skipped when reduced); active
  dot width animates with `withTiming(…, { duration: 200 })` (instant when reduced).

- [ ] **Step 1: Write the failing tests** (keep `TourTargetProvider` wrapper; mock
  `../lib/haptics`)

```ts
it('shows step 1 of 5 and moves on with Next', …)        // 'Your money at a glance', label 'Step 1 of 5. …', then 'Add your first statement'
it('navigates to each step’s tab', …)                     // navigateToTab called with 'Home', then on step 3 'Transactions'
it('has no Back on step 1 and goes back from step 2', …)  // queryByLabelText('Back') null; after Next, press Back → step 1
it('says Done on the last step and finishes once', …)     // press Next ×4; button 'Done'; press Done twice → onFinish called 1 time, hapticSuccess 1 time
it('Skip tour calls onSkip once, from any step', …)       // on step 5 press 'Skip tour' twice → onSkip 1 time
it('Android back skips the tour', …)                      // spy BackHandler.addEventListener, call the handler → returns true, onSkip called; listener removed on unmount
it('moves one step per burst of taps', …)                 // on steps 1-4, two Next presses in one act → advances exactly one step; two Back presses → back one
it('never goes past the last step on fast taps', …)       // on step 5, two Done presses in one act → onFinish 1, title still 'Plan ahead'
it('announces each step to screen readers', …)            // Platform.OS 'ios': announceForAccessibility called with 'Step 2 of 5. Add your first statement'
it('uses a selection haptic for Next and Back', …)
```

- [ ] **Step 2: Run** — `... jest src/onboarding/TourOverlay` → FAIL.
- [ ] **Step 3: Implement** `TourCard.tsx` and the new `TourOverlay.tsx` (no ring yet).
- [ ] **Step 4: Run** `... jest src/onboarding src/navigation/RootNavigator` → PASS.
- [ ] **Step 5: Commit** — `feat(mobile): a compact tour card that leaves the app visible`

---

### Task 3b: Step 2's "Add a statement" opens Import (spec §9, option A)

**Files:**
- Create: `mobile/src/onboarding/useFinishSetup.ts`, test `useFinishSetup.test.tsx`
- Modify: `mobile/src/onboarding/OnboardingNavigator.tsx` (use the hook; behaviour unchanged)
- Modify: `mobile/src/onboarding/TourCard.tsx`, `TourOverlay.tsx`, `tourSteps.ts`
  (`TourStep.action?: { label: string }` on step 2 only: `{ label: 'Add a statement' }`)
- Modify: `mobile/src/navigation/RootNavigator.tsx` (pass `onAddStatement`, `error`)
- Test: `TourOverlay.test.tsx`, `OnboardingNavigator.test.tsx`, `RootNavigator.test.tsx`

**Interfaces:**
- Produces: `useFinishSetup(): { finish: (landing: SetupLanding | null) => Promise<boolean>; error: string | null }`
  — `onboardingApi.complete()`, then `setLanding(landing)` and `setOnboardingCompleted(true)`;
  on failure sets `error` to "We couldn't save that. Please try again." and returns `false`.
- `TourOverlay` gains `onAddStatement: () => void` and `error?: string | null`.

- [ ] **Step 1: Failing tests** — step 2 shows "Add a statement" as the primary button and "Next"
  as secondary; pressing it calls `onAddStatement` once (same guard as the other buttons); other
  steps have no such button; `error` renders as an alert on the card. `useFinishSetup`: success sets
  landing and completed; failure returns false and sets the message. `RootNavigator`: the tour's
  `onAddStatement` calls `finish('import')`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4: Run** `src/onboarding
  src/navigation` — PASS, including the existing `OnboardingNavigator` tests unchanged.
- [ ] **Step 5: Commit** — `feat(mobile): add a statement straight from the tour`

### Task 4: The spotlight ring and its motion

**Files:**
- Create: `mobile/src/onboarding/TourSpotlight.tsx`
- Modify: `mobile/src/onboarding/TourOverlay.tsx` (measure and render the ring)
- Test: `mobile/src/onboarding/TourSpotlight.test.tsx`, `mobile/src/onboarding/TourOverlay.test.tsx`

**Interfaces:**
- Consumes: `ringRect`, `measureRect`, `RING_PAD`, `Rect` (Task 2); `useTourTarget(key)`.
- Produces: `TourSpotlight(props: { rect: Rect | null; pulse?: boolean })` — renders nothing for a
  null rect; otherwise an absolutely placed rounded outline (`borderRadius: rect.height / 2`,
  border 2, `c.primary`, soft shadow) with `testID="tour-spotlight"`,
  `importantForAccessibility="no-hide-descendants"`, `accessibilityElementsHidden`,
  `pointerEvents="none"`.

Behaviour:
- `TourOverlay` measures the overlay root (`ref`) and the current step's target (`useTourTarget(step.key)`)
  with `measureRect` when the step changes, when the root's `onLayout` fires, when the target
  registration changes, and on `useWindowDimensions()` change; sets `ringRect(target, origin)`.
  Each measurement carries a counter; a result whose counter is not the latest is dropped.
- Motion: position and size glide with `withSpring` (damping 18, stiffness 180) from the previous
  rect; first appearance fades in 200 ms. While shown and `pulse` is true and Reduce Motion is off,
  a second outline scales 1→1.06 and fades 0.6→0 on `withRepeat(withTiming(…, { duration: 1600 }), -1)`.
  Reduced: rect set instantly, no pulse. `cancelAnimation` on the pulse value on unmount.
- `pulse` defaults to `process.env.JEST_WORKER_ID === undefined` so no repeat runs in Jest.

- [ ] **Step 1: Write the failing tests**

`TourSpotlight.test.tsx`:
```ts
it('draws nothing without a rect', …)                     // queryByTestId('tour-spotlight') null
it('draws the ring at the rect, hidden from screen readers', …) // style left/top/width/height = rect; accessibilityElementsHidden true
```
`TourOverlay.test.tsx` (register a fake target with `measureInWindow: (cb) => cb(100, 800, 40, 40)`
via a probe component using `useRegisterTourTarget('home')`, and mock the overlay root's
`measureInWindow` to `(0, 0, 390, 844)`):
```ts
it('puts the ring around the step’s target', …)          // after act + rAF: spotlight left 94, top 794, width 52
it('shows the card without a ring when the target is missing', …) // step with key 'more' not registered: no spotlight, 'Next' works
it('drops a measurement that arrives after the step changed', …)  // target 'home' holds its callback; press Next; then fire it → ring stays at step 2's rect
```

- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** `TourSpotlight.tsx` and the measuring in `TourOverlay.tsx`.
- [ ] **Step 4: Run** `... jest src/onboarding src/navigation` → PASS, and check the run takes no
  longer than before (no repeating animation in Jest).
- [ ] **Step 5: Commit** — `feat(mobile): highlight the tour step on the bottom bar`

---

### Task 5: Verify on devices, full checks, pull request

**Files:**
- Modify: spec §8 only if a builder's call differs; `mobile/src/onboarding/TourOverlay.tsx` comments.

- [ ] **Step 1: Static checks and the whole phone suite**

Run in `mobile/`, in parallel: `npx --yes node@22 node_modules/.bin/tsc --noEmit`;
`node_modules/.bin/eslint src/onboarding src/navigation src/screens/MoreScreen.tsx --max-warnings 0`;
`NODE_OPTIONS=--experimental-vm-modules npx --yes node@22 node_modules/.bin/jest`.
Expected: 0 errors, 0 warnings, all suites pass. Then from the repo root
`python3 scripts/check-nav-tracking-coverage.py` and `python3 scripts/check-imports.py`.

- [ ] **Step 2: iOS simulator ("iPhone 17"), against a local fake API, never production**

Sign up a fresh account to the tour step. For each of the five steps take a screenshot and check:
ring sits on the right control, card above the bottom bar, app visible. Then: Back, Skip tour,
Done → last setup screen. Repeat with Reduce Motion on (Settings > Accessibility > Motion) and
with Larger Text at its largest standard size, and on the smallest simulator width available.

- [ ] **Step 3: Android emulator** (launch with `-gpu host`): same five-step check, plus the back
  button skips the tour, and the ring lines up, with both gesture navigation and three-button
  navigation, in light and dark.

- [ ] **Step 3b: Screen readers**: VoiceOver on the iOS simulator (Accessibility Inspector) and
  TalkBack on the emulator: each step is announced, focus lands on the card, the app behind cannot
  be reached, buttons read "Skip tour", "Back", "Next", "Done". A real phone is not available to
  this session; say so in the pull request.

- [ ] **Step 4: Fix anything found, re-run Steps 1-3 for what it touched.**

- [ ] **Step 5: Push and open the pull request** (repository public: open it after the push; check
  `gh repo view --json visibility` first). Body: what changed, the ChatGPT review and what was taken, screenshots of steps 1, 2 and 5, the
  devices checked, what was not checked, "reaches people with the next store build after 1.2.5".
