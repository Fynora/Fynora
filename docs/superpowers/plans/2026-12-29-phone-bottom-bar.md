# Phone Bottom Bar Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.
> No subagents: the repository's `CLAUDE.md` keeps verification with the session that did the work.

**Goal:** The phone's bottom bar shows only the open tab's name, moves with the page's scroll, and opens a clearer
quick menu.

**Architecture:** `Tabs` owns one set of shared values (how far down the bar is, which list is moving it) and gives it
to every page through a context. `TabScrollView`, `TabFlatList` and `TabSectionList` are the plain React Native lists
with a Reanimated event handler registered on their native view, so the bar moves on the UI thread and each page's own
JavaScript `onScroll` keeps working. A list moves the bar only after a finger dragged it, so a page left behind, or one
that scrolls itself, cannot.

**Tech Stack:** Expo 58, React Native 0.88, Reanimated 4.7, React Navigation 7 bottom tabs, Jest + RNTL.

**Spec:** `docs/superpowers/specs/2026-12-29-phone-bottom-bar-design.md`

## Global Constraints

- Pill 60 pt tall, "+" 56 pt, 14 pt from the sides, 8 pt between; at most 480 pt wide together.
- Press areas at least 44 pt. Name 12 pt, grows to 1.3 times, shrinks to 0.7 before cutting off.
- Settle 400 ms, starting 120 ms after the last scroll event. Top zone 24 pt, end zone 4 pt.
- No bar on `WhoIsThis`, `SettingsBankSyncConfirm`, the Import check step and Ask Fyn.
- No new dependency, no version change. Commit messages carry no AI attribution.

## Review Focus

- Bar hidden, then the page is replaced (skeleton to content, list to "all done") or shrinks: the bar must return.
- A page still coasting after the person switched tab must not move the new tab's bar.
- Pull to refresh and the bounce at either end must not hide the bar.
- Bar hidden when a screen reader is switched on: it must return.
- Reduce Motion: Reanimated skips `withDelay` under it, which would settle on every scroll event.

### Task 1: Geometry (`mobile/src/navigation/tabBarLayout.ts`, test beside it)

- [ ] `tabWidths(pillWidth, openLabel: string | null, fontScale): { open, closed, iconWithName }`: closed at least 44;
      widths add up to the pill's inside; no open tab gives four equal slots; 320 pt drops the icon.
- [ ] `barTravel(insetBottom): number` is the cover height plus 16, so the shadow goes too.

### Task 2: Scroll rule (`tabBarScroll.ts`, test beside it)

- [ ] `followScroll({ y, lastY, offset, end, max }): { y, offset, show }` and `settleTo(offset, max)`, both worklets.
      Tests: point for point down and up, both clamps, bounce at both ends, top and end zones and one point past each,
      short page, exactly half and either side.

### Task 3: Shared lists (`useTabBarScroll.ts`, `TabScroll.tsx`, `lib/useScreenReaderOn.ts`)

- [ ] `useTabBarScrollState(insetBottom)`, `TabBarScrollContext`, `showTabBar(bar)`, `showTabBarIfMovedBy(bar, id)`.
- [ ] The three lists forward every prop and ref; bring the bar back when they unmount or become too short to scroll.

### Task 4: The bar (`FloatingTabBar.tsx`, `AppTabs.tsx`)

- [ ] Pill of four tabs, open tab a filled shape, "+" outside on the right; order for screen readers: tabs, then "+".
- [ ] `openPage(state): { key, name }`; a change of key shows the bar; names in `PAGES_WITHOUT_BAR` hide it.
- [ ] `TourOverlay` measures again once the open tab has finished opening.

### Task 5: Quick menu (`QuickActionSheet.tsx`)

- [ ] Small grey heading, Import statement as the large card, tiles for the rest, rows when a tile is too narrow.

### Task 6: Every page

- [ ] Swap each page's main list for the shared one; `tabBarSpace.guard.test.ts` fails on a plain one.
- [ ] The two new pages without a bar leave only the safe area at their bottom.

### Task 7: Verify

- [ ] Type check, lint, full Jest on Node 22; iPhone simulator and Android emulator per the spec's Checks; pull request.
