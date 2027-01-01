import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { PAGES_WITHOUT_BAR } from './openPage';

/**
 * Source-scan guard for the floating tab pill (same pattern as src/theme/glassMigration.test.ts).
 * The pill floats over every screen reachable from the tabs, so each one must ask for bottom room
 * with useTabBarSpace(); one that forgets hides its last rows behind the pill. A text check: it
 * proves each screen asks, not that the room is right. The simulator pass checks that.
 */
const SRC = join(__dirname, '..');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

function reachableScreens(): string[] {
  const imported = [...read('navigation/AppTabs.tsx').matchAll(/from '\.\.\/(screens\/[^']+)'/g)].map((m) => `${m[1]}.tsx`);
  return [...new Set(imported)].sort();
}

// A vertical scrolling list: the tag, then its props up to the closing `>`, with no `horizontal`.
const VERTICAL_SCROLL = /<(?:Tab)?(ScrollView|FlatList|SectionList)\b(?![^>]*\bhorizontal\b)/;
const LAYOUT_WITH_ROOM = /<AuthScreenLayout\b/;
const ASKS = /\buseTabBarSpace\(/;
// The pages the bar is never on leave room for the phone's own edge instead.
const WITHOUT_BAR = PAGES_WITHOUT_BAR.map((name) => `screens/${name}Screen.tsx`);

it('finds every screen reachable from the tabs', () => {
  // Imported by AppTabs. A drop means the import scan broke.
  expect(reachableScreens()).toHaveLength(44);
});

it('every screen reachable from the tabs that scrolls asks for room under the pill', () => {
  const missing = reachableScreens().filter((f) => !WITHOUT_BAR.includes(f)).filter((f) => {
    const src = read(f);
    return VERTICAL_SCROLL.test(src) && !ASKS.test(src);
  });
  expect(missing).toEqual([]);
});

it('screens that scroll through AuthScreenLayout get the room from the layout itself', () => {
  const throughLayout = reachableScreens().filter((f) => LAYOUT_WITH_ROOM.test(read(f)));
  expect(throughLayout).toEqual(['screens/settings/VerifyEmailChangeScreen.tsx']);
  expect(ASKS.test(read('components/AuthScreenLayout.tsx'))).toBe(true);
});

it('the pages without the bar are real pages that leave room for the phone\'s own edge', () => {
  for (const f of WITHOUT_BAR) {
    expect(reachableScreens()).toContain(f);
    expect(read(f)).toMatch(/padForTabBar\([^\n]*, bottom\)/);
    expect(ASKS.test(read(f))).toBe(false);
  }
});

// Every .tsx under src, tests aside.
function sources(dir = ''): string[] {
  return readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = join(dir, e.name);
    if (e.isDirectory()) return sources(rel);
    return /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [rel] : [];
  });
}

it('every list that leaves room for the bar also moves it', () => {
  // Ask Fyn and Quick note open over the tabs: their room is 0 there and there is no bar to move.
  const overTabs = [
    'components/fyn/FynView.tsx', 'screens/FynScreen.tsx', 'screens/QuickNoteScreen.tsx', 'navigation/useTabBarSpace.ts',
  ];
  // A plain list, up to the line that closes its tag, that pads itself for the bar.
  const plain = /<(ScrollView|FlatList|SectionList)\b(?:(?!\n\s*>|<\/?[A-Z])[\s\S])*?padForTabBar\([^\n]*tabBar\)/;
  const using = sources().filter((f) => ASKS.test(read(f)) && !overTabs.includes(f));
  expect(using.length).toBeGreaterThanOrEqual(40);
  expect(using.filter((f) => plain.test(read(f)))).toEqual([]);
  expect(using.filter((f) => !/<Tab(ScrollView|FlatList|SectionList)\b/.test(read(f)))).toEqual([]);
});
