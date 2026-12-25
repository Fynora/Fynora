# Home Page Statement Film Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fifteen-section home page with eight sections in which one sample bank
statement is uploaded, checked, sorted and shown as the visitor scrolls, without trapping anyone
and without making the headline later than it is today.

**Architecture:** React draws every section and every word from the copy, price and sample-data
files, and that output is complete as a plain page (it is what gets prerendered for `/`). A
separate plain-TypeScript movement module is fetched after first paint, switches the film on only
when five conditions hold, and from then on changes only the position, size and opacity of
elements React drew. Until the last step a build-time switch chooses which home page module is
bundled, so today's page ships unchanged while the new one is built in six pull requests.

**Tech Stack:** React 19, React Router 7, TypeScript 5, Vite 8, Tailwind 3, Vitest 5 with jsdom,
Playwright (already in `e2e/`), WebGL 1 for the two optional canvases. No dependency is added.

**Spec:** `docs/superpowers/specs/2026-12-22-home-page-statement-film-design.md`. Read it before
any task. This plan argues from it and does not repeat its reasons.

## Global Constraints

- No library is added. `gsap`, `three`, `@react-three/fiber` and `@types/three` are removed in
  the last pull request and not before.
- One sign-up label on the page: "Import a statement". Every sign-up and sign-in link goes to
  `/auth`.
- Not changed by any task: the headline, page title, description, structured data, `llms.txt`,
  prices, plans, offers, the footer's links, badges, QR codes, credit and trademark lines, and
  every other public page (the bank pages' button label changes only in the last pull request).
- The page always starts plain. The film switches on only when all five hold: no reduced motion;
  the visitor has not switched motion off; the stage fits with readable text; switching on moves
  nothing the visitor sees; every must-have browser feature passes the browser's own support
  test (never a browser name).
- Fit limits: film text at least 10.9px on screen, statement text at least 9.5px, stage scaled
  down to 85% at most.
- Pinned lengths in screens: film 4.35, months 2, ending 1.3. Skip appears on pinned parts longer
  than 1.5 screens (film and months, not the ending).
- Layouts: wide is at least 1000px wide and at least 620px tall; compact is shorter than 620px
  and at least 800px wide (changed from the mock-up's rule after testing the built page: see the
  spec's "Screen sizes"); one column is narrower than 1000px and not compact. Wide and compact
  apply only where the browser passes `@supports (height: 100svh) and (overflow-x: clip)`;
  elsewhere every screen is one column. The other sections go one column below 620px wide, on anything
  narrower than 1000px that is at least 620px tall, and on any screen shorter than 304px.
- No 3D statement in the one-column layout. Pointer effects only with a mouse.
- Colours: graphite `#111317`, text `#F4F1EC`, second text `#B9B6AE`, mint `#8ED3AE`, green
  `#3DA870`, red `#F87171`, statement white with ink `#161513`, paper `#F4F1EC`. Expenses are
  red, income is green. Grey text must reach 4.5:1 on its background.
- Sample month: opening ₹42,180, twelve August 2026 rows, ₹1,24,812 in, ₹73,199 out, ₹51,613
  kept, closing ₹93,793. Every figure that depends on these is computed, never typed twice.
- Movement code creates no element and writes no word. The one exception is a counting number
  whose final value React drew.
- One animation loop. It reads scroll once a frame. No scroll event listener anywhere. Per frame
  it changes position, scale and opacity only; any other per-frame style that is kept is listed
  in the movement folder's guide.
- Canvases are optional, created by the movement code, film only, WebGL only, 2,400 dots below
  1000px wide against 9,000, and switch themselves off on context loss or a slow device.
- The content security policy allows no inline script and no inline event handler. Layout
  decisions before JavaScript runs use media queries.
- Touch targets are at least 44px. One `h1`. Each section has an `h2`.
- Browser floor: Chrome 111, Edge 111, Firefox 114, Safari 16.4, iOS 16.4.
- Page text never contains "Free forever", "Most Popular", the word "premium", a bank name, or a
  long dash.
- Raw colour values appear only in files under `frontend/src/pages/landing/`. Every CSS variable
  used without a fallback is declared in `frontend/src/index.css`.
- Commits: conventional (`feat(frontend): ...`), no AI attribution trailer, no run of ten or
  more digits in any committed file (the commit hook rejects it), hooks never bypassed.

## Review Focus

Five conditions the spec implies but does not list a test for, most likely first. Each has a
test in the task named.

1. The visitor leaves for `/auth` and presses Back: the browser restores the scroll position in
   the middle of the page while the page starts plain. They should land on the same part of the
   story, plain, with the motion switch able to start the film. Task 16.
2. A deploy lands while a visitor has the old HTML open and the movement file's address no
   longer exists. The page should stay plain, show no motion switch and log no unhandled
   rejection. Task 16.
3. The browser translates the page (Chrome offers this to many visitors in India) and rewrites
   text nodes. Scrolling, pressing a bar part and the billing toggle should still work, and no
   counter should throw. Task 21.
4. The reduced-motion setting is switched on in the operating system while the film is running.
   The page should turn plain at once at the same step. Task 17.
5. Storage is blocked, so reading `window.localStorage` itself throws. The page should render
   and the Monthly and Yearly toggle should still switch prices. Task 8.

---

## Decisions this plan makes

The spec left these to the plan. Sid can overrule any of them before work starts.

1. **The switch.** The new page is bundled when the build variable `FINORA_HOME_FILM` is `true`,
   or on a Cloudflare Pages preview whose branch name matches `/(^|\/)home-film(-|$)/`, so every
   branch of this work is named `feature/home-film-<step>`. `main` never matches.
   `FINORA_HOME_FILM=false` turns a matching preview back off. A small Vite plugin redirects two
   module files; nothing in app code reads the variable. The same variable works for the dev
   server (`FINORA_HOME_FILM=true npm run dev`).
2. **New copy lives in its own file until the last step.** `landing-config.ts` is imported by
   nineteen files, so adding the new sentences there would put them in today's bundle and
   changing `hero.primaryCta` there would change live pages. New wording goes in `homeCopy.ts`
   and is merged into `landing-config.ts` in the last pull request.
3. **The new page has its own footer file until the last step**, because restyling `SiteFooter`
   now would change today's page. It takes the `SiteFooter` name and export at the end.
4. **Styles.** New variables are added to the existing `.marketing` block in `index.css` with
   names that do not collide. Class rules go in `home.css`, imported only by the new page, so
   today's bundle does not grow.
5. **Layout before JavaScript.** The mock-up chose its layout with an inline script, which the
   content security policy forbids. The same rule is written once as media query strings that
   both the stylesheet and the movement code use.
6. **The claims test is shared.** The bans in `landing-claims.test.tsx` move into one shared
   suite that runs against both pages, since a copy would trip the duplication scan.
7. **Browser checks** live in `e2e/home/` with their own settings file and are served by
   `npx wrangler pages dev dist`, so they run against the real response headers.
8. **The mock-up is not in the repository.** Its positions are recorded once into a committed
   file of numbers; the recorder stays in the git-ignored `scratch/` folder.
9. **Wording the mock-up had and the spec's list does not:** the section name "Some of the
   categories" is kept as a screen-reader heading and goes through the claims checklist. The
   sentence the mock-up showed under "Then it sorts every payment." is in neither the copy file
   nor the spec's list, so it is left out. The mock-up shortened three reviewed sentences in the
   Check step; the page uses them whole, as the spec requires, so the film's text is longer than
   the mock-up's.
10. **FAQ answers are closed until opened** (changed 2026-12-24 on the owner's word; this plan
    first had them all open). Every answer is still in the markup, and all are opened for a print.
11. **Scrolling before the script arrives** leaves the page plain. The film then starts by
    itself the next time the visitor is back at the very top, or at once from the motion switch.
12. **A strip that arrives late** (an offer, the Android app strip) keeps its place at the top;
    the page corrects its scroll position in the same frame instead of hiding the strip.

**Open question for Sid, needed before Task 25:** the Apple Smart App Banner shows only on a
real iPhone with a build that carries the App Store id. Either a preview is given that variable
(a Cloudflare setting, Sid's to change) or its look is checked after the page is live.

## File map

All paths are under `frontend/` unless they start with another folder.

| File | Responsibility |
| --- | --- |
| `scripts/homeFilmSwitch.mjs` | `homeFilmEnabled`, the Vite plugin |
| `src/pages/homePage.ts`, `src/pages/homePrerender.ts` | The two modules the plugin redirects |
| `src/pages/HomeFilm.tsx` | The new page: shell, strips, landmarks, late load of movement |
| `src/pages/landing/home/homeCopy.ts` | New wording only |
| `src/pages/landing/home/sampleMonth.ts` | The sample month and everything computed from it |
| `src/pages/landing/home/home.css` | Class rules for the new page, prefix `hf-` |
| `src/pages/landing/home/HomeHeader.tsx` | Floating header, phone menu |
| `src/pages/landing/home/FilmSection.tsx` | Hero, four steps, statement, money bar, rail |
| `src/pages/landing/home/CategoriesSection.tsx` | Two rows of category names |
| `src/pages/landing/home/RemembersSection.tsx` | Six month cards |
| `src/pages/landing/home/AskFynSection.tsx` | Four questions and sample answers |
| `src/pages/landing/home/NeverSection.tsx` | Five nevers, the reason, three always lines |
| `src/pages/landing/home/PricingSection.tsx` | Two plan cards, billing toggle |
| `src/pages/landing/home/FaqSection.tsx` | Nine questions |
| `src/pages/landing/home/EndingSection.tsx` | Closing line and button |
| `src/pages/landing/home/HomeFooter.tsx` | Footer on paper |
| `src/pages/landing/home/controls.tsx` | Skip button, motion switch |
| `src/pages/landing/home/motionChoice.ts` | The visitor's motion choice, in page memory |
| `src/pages/landing/home/useTopShiftGuard.ts` | Keeps the screen still when a strip arrives |
| `src/pages/landing/home/motion/README.md` | Guide: timeline table, changing a scene, pin off |
| `src/pages/landing/home/motion/timeline.ts` | The one named timeline table |
| `src/pages/landing/home/motion/mode.ts` | Layout rule as media queries and as a pure function |
| `src/pages/landing/home/motion/decide.ts` | Plain or film, pure |
| `src/pages/landing/home/motion/fit.ts` | Fit search, pure |
| `src/pages/landing/home/motion/filmPose.ts` | Position as a function of progress, pure |
| `src/pages/landing/home/motion/measure.ts` | Reads sizes from the page |
| `src/pages/landing/home/motion/loop.ts` | The one loop |
| `src/pages/landing/home/motion/film.ts` | Writes a film pose to the elements |
| `src/pages/landing/home/motion/sections.ts` | Movement of the other sections |
| `src/pages/landing/home/motion/silk.ts`, `dust.ts` | The two canvases |
| `src/pages/landing/home/motion/index.ts` | `startHomeMotion` |
| `e2e/playwright.home.config.ts`, `e2e/home/` | Browser checks for the home page |

## Before every pull request

- [ ] Confirm the spec and this plan are on `main` (`git ls-tree -r --name-only origin/main`
      and look for both file names). If not, stop: the docs pull request merges first.
- [ ] `git fetch origin`, then a fresh worktree from `origin/main` on a branch named
      `feature/home-film-<step>`. Never reuse a branch whose work was squash-merged.
- [ ] `npm ci` at the repository root (the commit hook needs it), in `frontend/` and, from the
      second pull request on, in `e2e/`. Use Node 22, which is what CI runs.
- [ ] Copy the mock-up (`index.html` and `geo.cjs`) into the new worktree's git-ignored
      `scratch/landing-mockup/`. It lives in the same folder of the worktree this plan was
      written in.
- [ ] Before pushing: `npm run lint`, `npm test` and `npm run build` in `frontend/`, all clean,
      then the checks in the repository's `CLAUDE.md` (merge state by content, full CI run if
      the repository is private).

---

# Pull request 1: the switch and the plain page

Branch `feature/home-film-plain`. Ends with the new plain page prerendered for `/` when the
switch is on, today's page untouched when it is off, and a CI job that proves both.

### Task 1: The build switch

**Files:**
- Create: `frontend/scripts/homeFilmSwitch.mjs`
- Create: `frontend/scripts/homeFilmSwitch.test.ts`
- Create: `frontend/src/pages/homePage.ts`, `frontend/src/pages/homePrerender.ts`
- Create: `frontend/src/pages/HomeFilm.tsx` (a stub here; Task 9 fills it)
- Modify: `frontend/src/App.tsx:19-21,165`, `frontend/scripts/ssr-entry.tsx:24,48`
- Modify: `frontend/vite.config.ts` (plugins list)

**Interfaces:**
- Produces: `homeFilmEnabled(env: Record<string, string | undefined>): boolean`
- Produces: `homeFilmSwitch(enabled: boolean): import('vite').Plugin`
- Produces: `HOME_FILM_BRANCH: RegExp` equal to `/(^|\/)home-film(-|$)/`
- Produces: the attribute `data-home-film` on the new page's root, used by build checks.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, expect, it } from 'vitest';
import { homeFilmEnabled, homeFilmSwitch } from './homeFilmSwitch.mjs';

describe('homeFilmEnabled', () => {
  it.each([
    [{ FINORA_HOME_FILM: 'true' }, true],
    [{ FINORA_HOME_FILM: 'TRUE' }, false],
    [{ FINORA_HOME_FILM: '1' }, false],
    [{}, false],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'feature/home-film-plain' }, true],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'home-film' }, true],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'main' }, false],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'feature/home-filmography' }, false],
    [{ CF_PAGES_BRANCH: 'feature/home-film-plain' }, false],
    [{ CF_PAGES: '1', CF_PAGES_BRANCH: 'feature/home-film-plain', FINORA_HOME_FILM: 'false' }, false],
  ])('%j gives %s', (env, expected) => {
    expect(homeFilmEnabled(env)).toBe(expected);
  });
});

describe('homeFilmSwitch', () => {
  const resolved = (id: string) => ({ resolve: async () => ({ id }) });
  it('redirects the two home modules to the new page when on', async () => {
    const plugin = homeFilmSwitch(true);
    for (const name of ['homePage.ts', 'homePrerender.ts']) {
      const out = await plugin.resolveId.call(resolved(`/r/frontend/src/pages/${name}`), './x', '/r/a.ts', {});
      expect(out).toMatch(/\/src\/pages\/HomeFilm\.tsx$/);
    }
  });
  it('leaves every other module alone, and does nothing when off', async () => {
    const on = homeFilmSwitch(true);
    expect(await on.resolveId.call(resolved('/r/frontend/src/pages/Landing.tsx'), './x', '/r/a.ts', {})).toBeNull();
    expect(homeFilmSwitch(false).resolveId).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run in `frontend/`: `npm test -- scripts/homeFilmSwitch.test.ts`
Expected: FAIL, the module does not exist.

- [ ] **Step 3: Write `homeFilmSwitch.mjs`**

`homeFilmEnabled` returns `false` for `FINORA_HOME_FILM === 'false'`, `true` for `'true'`, and
otherwise `env.CF_PAGES === '1' && HOME_FILM_BRANCH.test(env.CF_PAGES_BRANCH ?? '')`, the same
shape `isNonProduction` in `scripts/crawlPolicy.mjs` uses. The plugin has `enforce: 'pre'` and a
`resolveId` that resolves through `this.resolve(source, importer, { ...options, skipSelf: true })`
and compares the resolved id's ending, so it does not depend on how an importer spells the path.

- [ ] **Step 4: Add the two redirected modules and point their readers at them**

`src/pages/homePage.ts` is `export { default } from './Landing';`. `src/pages/homePrerender.ts`
is `export { HomeCrawlerFallback as default } from './HomeCrawlerFallback';`. `App.tsx` imports
its home page from `./pages/homePage` and `ssr-entry.tsx` imports the `/` renderer from
`../src/pages/homePrerender`. `HomeFilm.tsx` for now default-exports a component that renders
`<div className="marketing home-film" data-home-film=""><main id="main-content"><h1>` with
`hero.headline` and `hero.headlineAccent`. Add `homeFilmSwitch(homeFilmEnabled(process.env))`
as the first plugin in `vite.config.ts`.

The prerender's server build in `scripts/prerender.mjs:169-179` passes no `configFile: false`,
so Vite loads `vite.config.ts` and the plugin applies there too (read in Vite's own source:
`if (configFile !== false)` then `loadConfigFromFile`). Task 10's build check proves it.

- [ ] **Step 5: Run the tests**

Run: `npm test -- scripts/homeFilmSwitch.test.ts src/pages/Landing.test.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add frontend/scripts/homeFilmSwitch.mjs frontend/scripts/homeFilmSwitch.test.ts frontend/src/pages/homePage.ts frontend/src/pages/homePrerender.ts frontend/src/pages/HomeFilm.tsx frontend/src/App.tsx frontend/scripts/ssr-entry.tsx frontend/vite.config.ts
git commit -m "feat(frontend): build switch that chooses the home page module"
```

### Task 2: The sample month

**Files:**
- Create: `frontend/src/pages/landing/home/sampleMonth.ts`
- Test: `frontend/src/pages/landing/home/sampleMonth.test.ts`

**Interfaces:**
- Produces:

```ts
export interface SampleRow { day: number; name: string; amount: number; category: string; lifted?: true }
export const OPENING_BALANCE: number;            // 42180
export const HELD_ROW: number;                   // 6, the row of 14 August
export const SAMPLE_PERIOD: string;              // '1 to 31 August 2026'
export const SAMPLE_ROWS: readonly SampleRow[];  // twelve, in date order
export const TOTALS: { moneyIn: number; spent: number; kept: number; closing: number; balances: readonly number[] };
export interface BarPart { name: string; amount: number; rows: readonly number[] }
export const BAR_PARTS: readonly BarPart[];      // four largest spending categories, 'The rest', 'Kept'
export const BAR_LANDING: readonly { row: number; part: number; x: number; w: number; last: boolean }[];
export const SAMPLE_BUDGET: { category: string; limit: number };  // Dining, 6000
export const SAMPLE_ANSWERS: readonly { amount: number; suffix: string; line: string }[];
export const MONTH_CARDS: readonly { month: string; teaStall: number; others: readonly [string, number][] }[];
export const CATEGORY_ROWS: readonly [readonly string[], readonly string[]];
export const RECURRING_PAYEE: string;            // 'Tea stall'
export const STATEMENT_LABELS: { opening: string; closing: string; count(n: number): string };
// 'Opening balance', 'Closing balance', `${n} transactions`
export function rupees(n: number): string;       // '₹' + Indian grouping of the rounded value
```

Rows, as `[day, name, amount, category, lifted]`:
`[1,'Salary credit',124500,'Salary']`, `[3,'House rent',-28000,'Rent']`,
`[5,'Electricity bill',-1780,'Utilities']`, `[8,'Swiggy',-860,'Dining',1]`,
`[10,'School fees',-18500,'Education']`, `[11,'Amazon Pay',-2450,'Shopping',1]`,
`[14,'Grocery store',-6420,'Groceries']`, `[17,'Petrol pump',-1500,'Transport']`,
`[20,'Netflix',-649,'Subscriptions',1]`, `[22,'Flight tickets',-9800,'Travel',1]`,
`[26,'Family dinner',-3240,'Dining']`, `[31,'Interest credit',312,'Interest & Cashback']`.

Month cards, as `[month, tea stall, name, amount, name, amount]`:
`['August',640,'Bus pass',500,'Cinema',720]`, `['September',815,'Bookshop',435,'Pharmacy',280]`,
`['October',590,'Metro card',300,'Florist',450]`, `['November',720,'Taxi',380,'Bakery',260]`,
`['December',905,'Gift shop',1150,'Bus pass',500]`,
`['January',680,'Stationery',340,'Metro card',300]`. The payee every card repeats is
`RECURRING_PAYEE`, "Tea stall"; it moves from "Shopping" to "Dining".

Category rows: `Groceries, Dining, Rent, Utilities, Transport, Shopping` and
`Health, Education, Subscriptions, Travel, Insurance, Entertainment`.

Sample answers, in the order of `askFyn.examples`. Each line is built from the data, not typed:
the closing balance with "In your one tracked account, as of 31 August."; the amount spent with
"Across 10 payments in August. The largest was house rent."; the Dining total with "Two
payments: Swiggy and a family dinner."; what is left of the Dining budget, suffix " left", with
"Dining is at ₹4,100 of ₹6,000 for August."

`BAR_LANDING` lists each spending row in landing order: categories by size, a category's rows
together, `x` and `w` as fractions of money in, `part` capped at 4, `last` true on the final row
of each of the four named parts and of the whole list.

- [ ] **Step 1: Write the failing test**

```ts
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as m from './sampleMonth';
import { askFyn } from '../landing-config';

describe('sample month', () => {
  it('adds up', () => {
    expect(m.SAMPLE_ROWS).toHaveLength(12);
    expect(m.TOTALS.moneyIn).toBe(124812);
    expect(m.TOTALS.spent).toBe(73199);
    expect(m.TOTALS.kept).toBe(51613);
    expect(m.TOTALS.closing).toBe(93793);
    expect(m.TOTALS.balances[5]).toBe(115090);
    expect(m.SAMPLE_ROWS[m.HELD_ROW].day).toBe(14);
  });
  it('splits the bar into parts that add up to the money that came in', () => {
    expect(m.BAR_PARTS.map((p) => [p.name, p.amount])).toEqual([
      ['Rent', 28000], ['Education', 18500], ['Travel', 9800], ['Groceries', 6420],
      ['The rest', 10479], ['Kept', 51613],
    ]);
    expect(m.BAR_PARTS.reduce((s, p) => s + p.amount, 0)).toBe(m.TOTALS.moneyIn);
    const end = m.BAR_LANDING[m.BAR_LANDING.length - 1];
    expect(end.x + end.w).toBeCloseTo(m.TOTALS.spent / m.TOTALS.moneyIn, 10);
    expect(m.BAR_LANDING).toHaveLength(10);
  });
  it('answers the four questions the copy file asks, from the data', () => {
    expect(m.SAMPLE_ANSWERS).toHaveLength(askFyn.examples.length);
    expect(m.SAMPLE_ANSWERS.map((a) => m.rupees(a.amount) + a.suffix)).toEqual([
      '₹93,793', '₹73,199', '₹4,100', '₹1,900 left',
    ]);
    expect(m.SAMPLE_ANSWERS[1].line).toBe('Across 10 payments in August. The largest was house rent.');
    expect(m.SAMPLE_ANSWERS[3].line).toBe('Dining is at ₹4,100 of ₹6,000 for August.');
  });
  it('uses only category names the product ships', () => {
    const java = fs.readFileSync(
      path.resolve(process.cwd(), '../backend/src/main/java/com/finora/util/DefaultCategories.java'), 'utf8');
    const used = new Set([...m.SAMPLE_ROWS.map((r) => r.category), ...m.CATEGORY_ROWS.flat()]);
    for (const name of used) expect(java, name).toContain(`"${name}"`);
  });
  it('formats rupees with Indian grouping', () => {
    expect(m.rupees(124812)).toBe('₹1,24,812');
    expect(m.rupees(0)).toBe('₹0');
    expect(m.rupees(649.6)).toBe('₹650');
  });
});
```

- [ ] **Step 2: Run it and see it fail** (`npm test -- src/pages/landing/home/sampleMonth.test.ts`)
- [ ] **Step 3: Write `sampleMonth.ts`.** Only the rows, the opening balance, the held row, the
      budget, the month cards and the category rows are literals; every other export is derived.
- [ ] **Step 4: Run the test and see it pass**
- [ ] **Step 5: Commit** (`feat(frontend): sample month for the home page film`)

### Task 3: New wording and its review

**Files:**
- Create: `frontend/src/pages/landing/home/homeCopy.ts`
- Test: `frontend/src/pages/landing/home/homeCopy.test.ts`
- Modify: `docs/project-management/standards/marketing-claims-checklist.md`

**Interfaces:**
- Produces `homeCopy`, with exactly these strings:

```ts
export const homeCopy = {
  cta: 'Import a statement',
  nav: { features: 'Features', askFyn: 'Ask Fyn', trust: 'Trust', pricing: 'Pricing', faq: 'FAQ',
    signIn: 'Sign in', menu: 'Menu', main: 'Main', skipToContent: 'Skip to content' },
  billing: { name: 'Billing cycle', monthly: 'Monthly', yearly: 'Yearly' },
  steps: ['Upload', 'Check', 'Sort', 'See'],
  check: {
    reading: 'Reading line by line',
    held: "One line doesn't add up. Held back.",
    matched: 'Everything matches',
    notRead: 'This line was not read',
  },
  sortHeading: 'Then it sorts every payment.',
  counters: { rows: 'Rows checked', balance: 'Balance so far', sorted: 'Payments sorted', categories: 'Categories found' },
  see: {
    kept: (kept: string, moneyIn: string) => `You kept ${kept} of the ${moneyIn} that came in.`,
    hint: 'Press a part of the bar to see its payments.',
    rest: 'The rest', keptLabel: 'Kept', spent: 'Spent',
  },
  remembers: { heading: 'Correct it once. It remembers.', changed: 'Changed by you, once', filled: 'Filled in by Fynora' },
  sample: { statement: 'Sample statement', answers: 'Sample answers', answersNote: 'Sample answers.' },
  pricingHeading: 'Simple pricing. GST included.',
  skip: { label: 'Skip', name: 'Skip this part' },
  motion: { on: 'Motion on', off: 'Motion off', name: 'Motion' },
  names: { rail: 'Jump to a step', ask: 'Ask about your money', examples: 'Example questions', categories: 'Some of the categories' },
} as const;
```

- [ ] **Step 1: Write the failing test.** It walks every string in `homeCopy` (calling
      `see.kept('₹1', '₹2')`) and asserts: no long dash (`/[\u2013\u2014]/`), no match for
      `/free forever|most popular|\bpremium\b/i`, `homeCopy.cta` is exactly
      `'Import a statement'`, and `homeCopy.steps` is exactly `['Upload', 'Check', 'Sort', 'See']`.
      Bank names are covered by the shared claims suite in Task 9, which reads the page.
- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Write `homeCopy.ts`** exactly as above.
- [ ] **Step 4: Take each new sentence through the checklist.** In
      `marketing-claims-checklist.md`, answer its four questions for every string above in one
      new table, and correct the existing row that says the apps are on no store
      (`everywhere.nativeNote` in `landing-config.ts` says they are live on both).
- [ ] **Step 5: Run the test and see it pass**
- [ ] **Step 6: Commit** (`feat(frontend): wording for the new home page, reviewed`)

### Task 4: Colours and the stylesheet

**Files:**
- Modify: `frontend/src/index.css:459-483` (the `.marketing` block only)
- Create: `frontend/src/pages/landing/home/home.css`
- Test: `frontend/src/pages/landing/home/homeColours.test.ts`

**Interfaces:**
- Produces these variables, added inside the existing `.marketing` block, after its last
  variable: `--m-graphite: #111317`, `--m-paper: #F4F1EC`, `--m-text: var(--m-paper)`,
  `--m-text-2: #B9B6AE`, `--m-text-3: #8A877F`, `--m-mint: #8ED3AE`, `--m-green: #3DA870`,
  `--m-red: #F87171`, `--m-part-2: #D3CEC4`, `--m-part-3: #B5B0A6`, `--m-part-4: #99958C`,
  `--m-part-5: #7A766E`. The statement uses the existing `--m-surface` and `--m-ink`. Bar parts
  one to six are `--m-paper`, `--m-part-2` to `--m-part-5`, `--m-green`.
- Produces `home.css`, plain CSS with no `@layer` (a file without `@tailwind` directives cannot
  use it), every class prefixed `hf-`, every rule scoped under `.home-film`.
- `--m-text-3` replaces the mock-up's `#5d5b57`, which reaches only 2.74:1 on graphite. The
  value above is a proposal; the test decides.

- [ ] **Step 1: Write the failing test.** It reads `src/index.css`, takes the hex value of each
      variable above from the `.marketing` block, and asserts with the WCAG contrast formula
      (reuse the function `src/lib/glassContrast.test.ts` uses; read its imports first):
      `--m-text`, `--m-text-2`, `--m-text-3`, `--m-mint` and `--m-red` on `--m-graphite` are
      each at least 4.5; `--m-ink` on `--m-surface` and on `--m-paper` at least 4.5; `--m-ink`
      on each of the six bar part colours at least 4.5 except any part whose label the design
      draws in white, which is then checked against white. It also asserts that no variable
      name above is declared twice in `index.css`, and that `home.css` contains no hex colour
      that also appears as a variable value (use the variable).
- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Add the variables and start `home.css`** with the page base:
      `.marketing.home-film` gets `background: var(--m-graphite)` and `color: var(--m-text-2)`;
      headings use Manrope, text uses Inter, from the site's own font files.
- [ ] **Step 4: Run it with the tests that read `index.css`**

Run: `npm test -- src/pages/landing/home/homeColours.test.ts src/css-custom-properties.test.ts src/theme-tokens.test.ts src/lib/glassContrast.test.ts`
Expected: PASS. If a contrast assertion fails, change the grey, not the assertion.

- [ ] **Step 5: Commit** (`feat(frontend): colour variables and stylesheet for the new home page`)

### Task 5: Header

**Files:**
- Create: `frontend/src/pages/landing/home/HomeHeader.tsx`
- Test: `frontend/src/pages/landing/home/HomeHeader.test.tsx`
- Modify: `frontend/src/pages/landing/home/home.css`

**Interfaces:**
- Consumes: `Logo` from `../Nav`, `homeCopy.cta`.
- Produces: `HomeHeader(props: { controls?: React.ReactNode })`. `controls` is the slot the
  motion switch fills in Task 17; it renders in the wide header and inside the phone menu.

Content: logo linking to `/`, five links in a `nav` named "Main" (`Features` to `#features`,
`Ask Fyn` to `#ask-fyn`, `Trust` to `#trust`, `Pricing` to `#pricing`, `FAQ` to `#faq`),
"Sign in" to `/auth`, "Import a statement" to `/auth`. Below 1000px wide the links, "Sign in"
and the slot fold into a `details` element whose `summary` is a 44px button named "Menu", so
the menu opens without JavaScript. Logo, Import button and menu button stay on one line down to
320px wide; the word "Fynora" may give way to the F mark there. The header is `position:
sticky` at the top, floating and rounded, at most 72px tall. It has its dark backing by
default, so it is readable over every section without JavaScript; a sentinel at the top of the
page and an `IntersectionObserver` set `data-at-top`, which makes it clear over the hero. No
scroll listener.

- [ ] **Step 1: Write the failing test** (render inside `MemoryRouter`):

```tsx
it('offers five section links, sign in and one sign-up label', () => {
  const nav = screen.getByRole('navigation', { name: 'Main' });
  expect(within(nav).getAllByRole('link').map((a) => a.getAttribute('href')))
    .toEqual(['#features', '#ask-fyn', '#trust', '#pricing', '#faq']);
  expect(screen.getAllByRole('link', { name: 'Import a statement' })[0]).toHaveAttribute('href', '/auth');
  expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', '/auth');
  expect(screen.queryByText(/get started|start free|sign up/i)).toBeNull();
});
it('keeps the phone menu usable without JavaScript', () => {
  const menu = document.querySelector('details.hf-menu');
  expect(menu?.querySelector('summary')).toHaveAccessibleName('Menu');
  expect(within(menu as HTMLElement).getAllByRole('link', { hidden: true })).toHaveLength(6);
});
it('renders the controls slot in the bar and in the phone menu', () => {
  render(<MemoryRouter><HomeHeader controls={<button>probe</button>} /></MemoryRouter>);
  expect(screen.getAllByRole('button', { name: 'probe', hidden: true })).toHaveLength(2);
});
```

- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Write the component and its rules in `home.css`**
- [ ] **Step 4: Run the test and see it pass**
- [ ] **Step 5: Commit** (`feat(frontend): header for the new home page`)

### Task 6: The film section, plain

**Files:**
- Create: `frontend/src/pages/landing/home/FilmSection.tsx`
- Test: `frontend/src/pages/landing/home/FilmSection.test.tsx`
- Modify: `frontend/src/pages/landing/home/home.css`

**Interfaces:**
- Consumes: `hero`, `importSection`, `trustStrip` from `../landing-config`; `homeCopy`;
  everything from `sampleMonth`.
- Produces: `FilmSection()`. Its DOM carries these hooks, which the movement code and the
  browser checks rely on: section `id="film"`; `data-scene="hero" | "check" | "sort" | "see"`
  on the four step blocks; `id="how"` on the Check block; `data-sheet` on the statement;
  `data-row={i}` on each of the twelve rows, each holding `data-cell="date" | "name" | "amount" |
  "balance" | "tick" | "tag"`; `data-counter="rows" | "balance" | "sorted" | "categories" |
  "kept"` (the last is the kept amount inside the See sentence, in its own `span`);
  `data-bar` on the money bar and `data-part={i}` on its six buttons; `data-detail` on the list
  of payments; `data-stage` on the element the film pins.

Content, in this order:
1. Hero: the `h1` with `hero.headline` and `hero.headlineAccent`; `hero.blurb`; "Import a
   statement" to `/auth`; `hero.secondaryCta` linking to `#how`; two assurance lines, "Never
   asks for your bank password" from `trustStrip` and "No transaction is added until you
   confirm" from `hero.assurances`; the statement, titled "Sample statement" with
   `SAMPLE_PERIOD`, opening balance, twelve rows, "12 transactions" and the closing balance.
   The hero block fills exactly the first screen (`100svh`) in both versions, and the header
   floats over it.
2. Check: `h2` `importSection.titleLine2`; three states, each an `h3` from `homeCopy.check` with
   the whole reviewed sentence it stands for (the first, second and third entries of
   `importSection.proofs`, body text unshortened); the two counters.
3. Sort: `h2` `homeCopy.sortHeading`; the two counters.
4. See: `h2` with `homeCopy.see.kept(rupees(TOTALS.kept), rupees(TOTALS.moneyIn))`; the bar as
   six buttons with `aria-pressed`, each labelled with its part name and amount; the detail
   list, `aria-live="polite"`, showing `homeCopy.see.hint` until a part is pressed, then that
   part's payments (name and signed amount; the Kept part lists the two credits and a "Spent"
   line with the amount spent). Expense amounts are red, income green.

The statement appears once. Where there is room it sits beside the headline; in the plain page
the Check, Sort and See blocks follow as three blocks, heading and text in one readable column,
and See ends with the sentence, the bar across the page, the labels and the payment list. All
four step blocks are in the accessibility tree at all times, in story order.

- [ ] **Step 1: Write the failing test**

```tsx
it('tells the whole story as text, in order, with one h1', () => {
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  const order = [...document.querySelectorAll('[data-scene]')].map((e) => e.getAttribute('data-scene'));
  expect(order).toEqual(['hero', 'check', 'sort', 'see']);
  expect(screen.getByText('You kept ₹51,613 of the ₹1,24,812 that came in.')).toBeInTheDocument();
  for (const s of ['Reading line by line', "One line doesn't add up. Held back.", 'Everything matches'])
    expect(screen.getByRole('heading', { level: 3, name: s })).toBeInTheDocument();
});
it('draws twelve rows whose balances run to the closing balance', () => {
  expect(document.querySelectorAll('[data-row]')).toHaveLength(12);
  expect(document.querySelector('[data-row="11"] [data-cell="balance"]')).toHaveTextContent('93,793');
});
it('shows the final counter values, which the film counts up to', () => {
  expect(document.querySelector('[data-counter="rows"]')).toHaveTextContent('12 of 12');
  expect(document.querySelector('[data-counter="balance"]')).toHaveTextContent('₹93,793');
  expect(document.querySelector('[data-counter="categories"]')).toHaveTextContent('11');
});
it('lists a bar part\'s payments when it is pressed', async () => {
  expect(screen.getByText('Press a part of the bar to see its payments.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /The rest.*₹10,479/ }));
  const detail = document.querySelector('[data-detail]') as HTMLElement;
  expect(within(detail).getAllByText(/Swiggy|Amazon Pay|Electricity bill|Petrol pump|Netflix|Family dinner/)).toHaveLength(6);
  expect(screen.getByRole('button', { name: /The rest/ })).toHaveAttribute('aria-pressed', 'true');
});
it('links "See how it works" to the Check block', () => {
  expect(document.getElementById('how')?.getAttribute('data-scene')).toBe('check');
});
```

- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Write the component and its plain-layout rules.** The four layouts in the
      plain page come from media queries only (Task 12 names the query strings; until then use
      the numbers in Global Constraints).
- [ ] **Step 4: Run the test and see it pass**
- [ ] **Step 5: Commit** (`feat(frontend): the statement story as a plain section`)

### Task 7: Categories, It remembers, Ask Fyn, Never

**Files:**
- Create: `CategoriesSection.tsx`, `RemembersSection.tsx`, `AskFynSection.tsx`,
  `NeverSection.tsx` under `frontend/src/pages/landing/home/`
- Test: `frontend/src/pages/landing/home/middleSections.test.tsx`
- Modify: `frontend/src/pages/landing/home/home.css`

**Interfaces:**
- Consumes: `learning`, `askFyn`, `trust` from `../landing-config`; `homeCopy`; `CATEGORY_ROWS`,
  `MONTH_CARDS`, `SAMPLE_ANSWERS`, `rupees`.
- Produces: four components with no props. Hooks: `data-drift={0 | 1}` on the two category
  rows; section `id="features"` with `data-months` on the track and `data-month={i}` on each
  card; section `id="ask-fyn"` with `data-question={i}` on each question button and
  `data-answer={i}` on each answer; section `id="trust"` whose first child is an empty
  `<span id="security">`, with `data-never={i}` on each of the five lines.

Content:
- Categories: a visually hidden `h2` "Some of the categories"; the two rows as two lists.
- It remembers: `h2` "Correct it once. It remembers."; `learning.blurb` whole; six cards, each
  with its month, a "Tea stall" line with its amount, the category "Dining", the note "Changed
  by you, once" on the first card and "Filled in by Fynora" on the other five, and its two
  other payments. In the plain page the cards are a grid, already in their final state.
- Ask Fyn: `h2` `askFyn.title`; `askFyn.blurb`; a group named "Example questions" with one
  button per entry of `askFyn.examples`; each question's sample answer (amount, suffix, line).
  One set of elements only: the plain page shows them as a list of four questions and answers,
  and the film restyles the same elements as a chat in a phone. Small print: "Sample answers."
  and the second entry of `askFyn.points` (the daily-limit line). The section does not name
  Anthropic. A visually hidden `aria-live="polite"` line repeats the answer just asked.
- Never: `h2` `trust.title`; the five `trust.never` lines; `trust.whyLead` and `trust.whyBody`
  in full; and three of the six `trust.always` lines, chosen by meaning: the original file stays
  yours to download, never shown to other users, export or delete from Settings.

- [ ] **Step 1: Write the failing test.** One `describe` per section, asserting: the two
      category lists hold six names each and match `CATEGORY_ROWS`; six month cards, exactly one
      "Changed by you, once" and five "Filled in by Fynora"; four question buttons whose names
      equal `askFyn.examples` and four answers whose text contains `₹93,793`, `₹73,199`,
      `₹4,100` and `₹1,900 left`; pressing the third question sets its `aria-pressed` and puts
      its answer in the live line; the page text of Ask Fyn does not contain "Anthropic"; five
      never lines equal to `trust.never`; `trust.whyBody` present whole; exactly three always
      lines, each one of `trust.always`; `#security` and `#trust` both exist; each section has
      exactly one `h2`.
- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Write the four components and their plain rules**
- [ ] **Step 4: Run the test and see it pass**
- [ ] **Step 5: Commit** (`feat(frontend): categories, memory, Ask Fyn and never sections`)

### Task 8: Pricing, FAQ, ending, footer

**Files:**
- Create: `PricingSection.tsx`, `FaqSection.tsx`, `EndingSection.tsx`, `HomeFooter.tsx` under
  `frontend/src/pages/landing/home/`
- Test: `frontend/src/pages/landing/home/lowerSections.test.tsx`
- Modify: `frontend/src/pages/landing/home/home.css`

**Interfaces:**
- Consumes: `PRICING_CARDS`, `priceForCycle`, `yearlySavingsPct`, `INTENDED_BILLING_CYCLE_KEY`,
  `BillingCycle` from `../plans`; `useBillingOffers`, `offerFor`, `offerDisplay` from
  `../offers`; `faq`, `finalCta`, `footer`, `everywhere` from `../landing-config`; the footer
  assets and helpers `SiteFooter.tsx` uses today.
- Produces: four components with no props. Hooks: section `id="pricing"` with `data-plan={id}`
  on each card and `data-price` on the amount; section `id="faq"`; section `id="final"` with
  `data-flood` on the paper block.

Content:
- Pricing: `h2` "Simple pricing. GST included."; a group named "Billing cycle" with Monthly and
  Yearly buttons (`aria-pressed`); one card per entry of `PRICING_CARDS` with name, price from
  `priceForCycle`, its note, the "Save N%" note on yearly, "Incl. GST" where the plan says so,
  the plan's features, and "Import a statement" to `/auth`. With a live offer the card shows
  the same offer block `Pricing.tsx:62-87` shows today (badge, offer price, regular price struck
  through, note). No comparison table, no "Why a subscription?", no "Most popular". The choice
  is saved under `INTENDED_BILLING_CYCLE_KEY` on every change, inside `try`, as today.
- FAQ: `h2` `faq.title`; all nine `faq.items`, each a `details` element rendered open.
- Ending: `h2` `finalCta.title` and `finalCta.titleLine2` as one heading; `finalCta.footnote`;
  one "Import a statement" button to `/auth`. In the plain page it is a paper-coloured section.
- Footer: everything `SiteFooter` renders today, on paper, with `everywhere.nativeNote` above
  the store badges and the "Security" link pointing to `#trust`. Export `COLUMNS` from
  `SiteFooter.tsx` (an export only, nothing else in that file changes) and build the new
  footer's links from it, so the link labels are written once.

- [ ] **Step 1: Write the failing test.** Pricing: one card per `PRICING_CARDS` entry; within
      `#pricing` the number of links named "Import a statement" equals the number of available
      plans, each to `/auth`; pressing Yearly changes the Plus amount to the yearly price from
      `priceForCycle` and calls `localStorage.setItem(INTENDED_BILLING_CYCLE_KEY, 'yearly')`;
      with `billingApi.offers` mocked to return one live Plus offer (see `offers.test.tsx` for
      the shape, and call `resetBillingOffersCache()` first) the offer badge shows; the text
      has no "most popular". **Storage blocked (Review Focus 5):** with
      `Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } })`
      the section renders and pressing Yearly still changes the price. FAQ: nine `details`, all
      with the `open` attribute, the question and answer text equal to `faq.items`. Ending: one
      `h2`, one link, to `/auth`. Footer: render `SiteFooter` and `HomeFooter` side by side and
      assert the new set of `href` values equals the old set with `#security` replaced by
      `#trust`; the Play and App Store badges, both QR images, the credit line and
      `footer.trademark` are present; `everywhere.nativeNote` is present.
- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Write the four components and their plain rules**
- [ ] **Step 4: Run the test and see it pass**
- [ ] **Step 5: Commit** (`feat(frontend): pricing, questions, ending and footer`)

### Task 9: The page, and the tests that guard its words

**Files:**
- Modify: `frontend/src/pages/HomeFilm.tsx` (replace the stub)
- Create: `frontend/src/pages/landing/home/useTopShiftGuard.ts`
- Create: `frontend/src/pages/landing/landing-claims.shared.tsx`
- Modify: `frontend/src/pages/landing/landing-claims.test.tsx` (now calls the shared suite)
- Create: `frontend/src/pages/landing/home/home-claims.test.tsx`
- Create: `frontend/src/pages/landing/home/home-words.test.tsx`
- Create: `frontend/src/pages/HomeFilm.test.tsx`
- Modify: `frontend/src/pages/a11y.test.tsx:57-58` (add `['HomeFilm', () => <HomeFilm />]`)

**Interfaces:**
- Consumes: every component from Tasks 5 to 8; `OfferBanner`; the four head hooks `Landing.tsx`
  calls (`useCanonical('/')`, `useDocumentTitle(HOME_TITLE)`,
  `usePageDescription(HOME_TITLE, SITE_DESCRIPTION)`, `useRobotsNoindex(false)`).
- Produces: `HomeFilm` default export. Markup: root `<div className="marketing home-film"
  data-home-film="">`; first child a "Skip to content" link to `#main-content`; `OfferBanner`
  inside an `aside`; `HomeHeader`; `<main id="main-content">` with the eight sections in the
  spec's order; `HomeFooter`. No fixed phone bar and no spacer.
- Produces: `describeLandingClaims(name: string, renderPage: () => void, opts: { purchaseLabel: RegExp; has: { beforeAfter: boolean; capabilities: boolean; security: boolean; comparison: boolean } })`
  and `BANK_NAMES: RegExp`.
- Produces: `useTopShiftGuard(ref: React.RefObject<HTMLElement>): void`. A `ResizeObserver`
  on what sits above the page root; when the root's `offsetTop` changes by `d` while
  `window.scrollY > 0`, it calls `window.scrollBy(0, d)` in the same callback.

On mount the page honours a fragment in the address exactly as `Landing.tsx` does today
(`getElementById` then `scrollIntoView`, ignoring a fragment that names nothing or is not valid
encoding). `#difference` is retired and must do nothing.

- [ ] **Step 1: Move the claims into the shared suite.** Every test in
      `landing-claims.test.tsx` that says some text must not appear runs for both pages. A test
      that checks a section the new page does not have runs only where `opts.has` says so. The
      purchase-action rule counts controls in `#pricing` matching `opts.purchaseLabel`. The old
      file calls it with `/start free|get started|subscribe|buy|upgrade now/i` and all four
      flags true. Run `npm test -- src/pages/landing/landing-claims.test.tsx` and confirm the
      same number of tests pass as before the move (note both counts in the pull request).
- [ ] **Step 2: Write the failing tests for the new page**

`home-claims.test.tsx` calls the shared suite with `/import a statement/i` and all four flags
false.

`home-words.test.tsx`:

```tsx
it('shows no sentence that is not in the copy, price or sample-data files', () => {
  render(<MemoryRouter><HomeFilm /></MemoryRouter>);
  let text = document.querySelector('[data-home-film]')!.textContent!.replace(/\s+/g, ' ');
  for (const s of allowedStrings().sort((a, b) => b.length - a.length)) text = text.split(s).join(' ');
  expect(text.replace(/[^A-Za-z]+/g, ' ').trim()).toBe('');
});
```

`allowedStrings()` collects every string reachable in the exports of `landing-config.ts`,
`homeCopy.ts`, `plans.ts` and `sampleMonth.ts` (calling functions with the page's own values),
the footer's `COLUMNS` labels, plus the built forms the page prints from them: `rupees` of
every sample amount, "NN Aug" dates, "N of 12", "Save N%", "Incl. GST" (both as `Pricing.tsx`
prints them today), and the name `Fynora`. Anything else added to that list is named in the
pull request.

`HomeFilm.test.tsx`:

```tsx
it('has one h1, eight sections in order, and every in-page link resolves', () => {
  const ids = [...document.querySelectorAll('main > section')].map((s) => s.id);
  expect(ids).toEqual(['film', '', 'features', 'ask-fyn', 'trust', 'pricing', 'faq', 'final']);
  expect(document.querySelectorAll('h1')).toHaveLength(1);
  for (const s of document.querySelectorAll('main > section')) expect(s.querySelectorAll('h2').length).toBeGreaterThan(0);
  for (const a of document.querySelectorAll('a[href^="#"]'))
    expect(document.getElementById(a.getAttribute('href')!.slice(1)), a.getAttribute('href')!).not.toBeNull();
});
it('keeps everything outside main in a landmark, with the skip link first', () => {
  const root = document.querySelector('[data-home-film]')!;
  expect(root.querySelector('a')).toHaveAttribute('href', '#main-content');
  for (const el of root.children) expect(['A', 'ASIDE', 'HEADER', 'MAIN', 'FOOTER']).toContain(el.tagName);
});
it('is complete as static markup: no canvas, nothing hidden', () => {
  const html = renderToStaticMarkup(<StaticRouter location="/"><HomeFilm /></StaticRouter>);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.querySelectorAll('h1')).toHaveLength(1);
  expect(doc.querySelector('canvas')).toBeNull();
  expect(doc.querySelector('[hidden], [style*="display:none"], [style*="opacity:0"], [style*="visibility:hidden"]')).toBeNull();
  expect(doc.body.textContent).toContain('You kept ₹51,613 of the ₹1,24,812 that came in.');
});
it('scrolls to the section a fragment names, and ignores one that names nothing', () => {
  // same three cases Landing.test.tsx:79-120 covers, plus '#difference' and '#security'
});
it('writes nothing to storage and sets nothing on html or body by rendering', () => {
  const set = vi.spyOn(Storage.prototype, 'setItem');
  const before = [document.documentElement.className, document.body.className, document.cookie];
  render(<MemoryRouter><HomeFilm /></MemoryRouter>);
  expect(set.mock.calls.filter(([k]) => k !== INTENDED_BILLING_CYCLE_KEY)).toEqual([]);
  expect([document.documentElement.className, document.body.className, document.cookie]).toEqual(before);
});
```

- [ ] **Step 3: Run them and see them fail**
- [ ] **Step 4: Write the page**
- [ ] **Step 5: Run the whole frontend suite**

Run: `npm test` then `npm run lint` in `frontend/`
Expected: PASS, no warning. `a11y.test.tsx` reports no violation for `HomeFilm`.

- [ ] **Step 6: Commit** (`feat(frontend): the new home page as a plain page, with claims tests`)

### Task 10: Prerender, the two switch checks, and their CI job

**Files:**
- Create: `frontend/scripts/homeFilmBuild.test.ts`
- Modify: `.github/workflows/ci.yml` (new job after `frontend`)

**Interfaces:**
- Consumes: `homeCopy`, `data-home-film`.
- Produces: the job `home-film` ("Home page film"), which later pull requests extend.

- [ ] **Step 1: Write the build check.** It is skipped unless `HOME_FILM_BUILD_CHECK` is `off`
      or `on`, and reads `frontend/dist`. `walk` (every file under a folder) and `strings`
      (every string reachable in an object, calling functions with `'₹1'`) are two small local
      helpers.

```ts
const mode = process.env.HOME_FILM_BUILD_CHECK;
const files = () => walk('dist').filter((f) => /\.(html|js|css|txt)$/.test(f)).map((f) => [f, fs.readFileSync(f, 'utf8')] as const);
const sentences = strings(homeCopy).filter((s) => s.split(' ').length >= 4);

describe.skipIf(mode !== 'off')('switch off', () => {
  it('ships no file and no sentence of the new page', () => {
    for (const [name, body] of files()) {
      expect(body.includes('data-home-film'), name).toBe(false);
      for (const s of sentences) expect(body.includes(s), `${name}: ${s}`).toBe(false);
    }
  });
});
describe.skipIf(mode !== 'on')('switch on', () => {
  it('prerenders the new plain page for /', () => {
    const doc = new DOMParser().parseFromString(fs.readFileSync('dist/index.html', 'utf8'), 'text/html');
    expect(doc.querySelector('[data-home-film]')).not.toBeNull();
    expect(doc.querySelectorAll('h1')).toHaveLength(1);
    expect(doc.querySelector('canvas')).toBeNull();
    expect(doc.body.textContent).toContain('You kept ₹51,613 of the ₹1,24,812 that came in.');
    for (const id of ['film', 'features', 'ask-fyn', 'trust', 'security', 'pricing', 'faq', 'final', 'how'])
      expect(doc.getElementById(id), id).not.toBeNull();
    expect(doc.querySelector('link[rel="preload"][as="font"]')).not.toBeNull();
  });
});
```

"Four words or more" keeps short labels such as "Import a statement" out of the off check,
because the signed-in app already uses those words in other sentences.

- [ ] **Step 2: Run both builds locally and see the checks pass**

```bash
npm run build
HOME_FILM_BUILD_CHECK=off npm test -- scripts/homeFilmBuild.test.ts
FINORA_HOME_FILM=true npm run build
HOME_FILM_BUILD_CHECK=on npm test -- scripts/homeFilmBuild.test.ts
```

Expected: one test passes in each run. If the second run finds the old page in
`dist/index.html`, the prerender's server build did not load the plugin: pass
`homeFilmSwitch(homeFilmEnabled(process.env))` in the `plugins` list at
`scripts/prerender.mjs:171` as well.

- [ ] **Step 3: Add the CI job.** Same `needs`, runner and visibility condition as `frontend`
      (`ci.yml:1149-1168`), with `needs.changes.outputs.e2e == 'true'` added to the areas that
      start it.

```yaml
  home-film:
    name: Home page film
    needs: changes
    runs-on: ubuntu-latest
    timeout-minutes: 20
    steps:
      - uses: actions/checkout@<same pin as the frontend job>
      - uses: actions/setup-node@<same pin as the frontend job>
        with: { node-version: '22', cache: 'npm', cache-dependency-path: frontend/package-lock.json }
      - { name: Install, working-directory: frontend, run: npm ci }
      - { name: Build with the switch off, working-directory: frontend, run: npm run build }
      - name: Today's page is untouched
        working-directory: frontend
        run: HOME_FILM_BUILD_CHECK=off npm test -- scripts/homeFilmBuild.test.ts
      - { name: Build with the switch on, working-directory: frontend, run: FINORA_HOME_FILM=true npm run build }
      - name: The new plain page is prerendered
        working-directory: frontend
        run: HOME_FILM_BUILD_CHECK=on npm test -- scripts/homeFilmBuild.test.ts
```

- [ ] **Step 4: Check whether jobs are listed by name anywhere.** Run
      `grep -rn "frontend" scripts/check-merge-was-tested.py .github/workflows/*.yml` and add
      `home-film` wherever the `frontend` job is listed as one that must have run.
- [ ] **Step 5: Commit, push, open the pull request.** In its description: the two test counts
      from Task 9, the preview link, and a screenshot of the plain wide layout, which the
      mock-up never drew and Sid has not seen. Ask Sid to look at the preview before pull
      request 2 starts.

---

# Pull request 2: browser checks and the film

Branch `feature/home-film-core`. Ends with the film running from the plain page on a real
browser, checked at every size in `e2e/home/sizes.ts` (84 after Task 11; the design doc's "The
size sweep" says how the list got there).

### Task 11: Browser checks for the plain page

**Files:**
- Create: `e2e/playwright.home.config.ts`
- Create: `e2e/home/sizes.ts`, `e2e/home/geometry.ts`, `e2e/home/plain.spec.ts`
- Modify: `e2e/package.json` (script `test:home`), `.github/workflows/ci.yml` (`home-film` job)

**Interfaces:**
- Produces: `SIZES: readonly [number, number][]`, the seventy sizes in the spec plus
  `799x500`, `640x360`, `640x303` (`800x500` and `667x375` are already among the seventy) and
  the eleven sizes added on the edges of the rules that Step 2's fixes brought in.
- Produces: `layoutOf(width, height): 'wide' | 'compact' | 'oneColumn'`, the spec's rule, for
  checks that apply to one layout.
- Produces in `geometry.ts`, all run inside the page:
  `offScreen(sel): string[]`, `overlaps(a, b): string[]`, `underHeader(sel): string[]`,
  `smallText(root, min): string[]`, `scrollsSideways(): boolean`. Each returns the offenders,
  so a failure names the element.
- `e2e/home/baseline.json`, one line per size (`film` or `plain`), is written in Task 16 with
  `film.spec.ts`: until the film exists every size is plain, so there is nothing to record here.

Settings file: `testDir: './home'`, no `globalSetup`, two projects (`chromium`, `webkit`), one
`webServer` with `command: 'npx wrangler pages dev dist --port 4173'`, `cwd: '../frontend'`,
`url: 'http://localhost:4173'`. It does not start the API or the admin site.

- [ ] **Step 1: Write `plain.spec.ts`.** For every size, with JavaScript on and reduced motion
      emulated so the page stays plain: nothing is off the side and no two text blocks overlap
      (`overlaps('[data-home-film] h1, h2, h3, p, li, a, button', same)`); the first "Import a
      statement" button is inside the first screen; the page never scrolls sideways; with the
      Android app strip showing (Android user agent) the headline and that button are still
      inside the first screen; every link and button is at least 44px in each direction on a
      touch size; the load logs no console error and no blocked script. On wide sizes the
      headline takes at most two lines. Once,
      at `1440x860` and `390x800`: with JavaScript disabled the same text is present and the
      phone menu opens; `/#pricing`, `/#faq` and `/#how` each land with the named element at
      the top of the screen below the header, on first load, and the page is never anywhere
      else on the way there (its place is read on every frame and every change of its
      elements); a reload from 5000px down ends at 5000px. The last two were added after the
      first run: the design doc's "The size sweep" says what they caught.
- [ ] **Step 2: Run it** (`npm run build` with the switch on in `frontend/`, then
      `npx playwright test -c playwright.home.config.ts` in `e2e/`). Fix the page until it
      passes at every size in both engines.
- [ ] **Step 3: Extend the CI job** with `npm ci` in `e2e/`,
      `npx playwright install chromium`, `npx playwright install --with-deps webkit` (the smoke
      job's comment says why Chromium needs no `--with-deps`) and the run above, after the
      switch-on build. If WebKit cannot run on the pull request runner, say so in the pull
      request with the log line, keep Chromium in this job and add the WebKit project to
      `.github/workflows/e2e-nightly.yml` instead.
- [ ] **Step 4: Commit** (`test(frontend): browser checks for the new home page at 84 sizes`)

### Task 12: Timeline, layout rule, plain-or-film decision

**Files:**
- Create: `timeline.ts`, `mode.ts`, `decide.ts` under `frontend/src/pages/landing/home/motion/`
- Test: `timeline.test.ts`, `mode.test.ts`, `decide.test.ts` beside them
- Modify: `frontend/src/pages/landing/home/home.css` (use the query strings)

**Interfaces:**
- Produces:

```ts
// timeline.ts: screens scrolled from the film's own top edge
export const FILM = {
  end: 4.35,
  flatten: [0, 0.95], headlineLeaves: [0.04, 0.42],
  check: [1, 2.05], sort: [2.12, 2.92], see: [3, 4.1],
  labels: [4.02, 4.27], barPressableFrom: 4.05,
  railFrom: [0, 1, 2.12, 3], railTo: [1, 2.12, 3, 4.1],
  jumpTo: [0, 1.03, 2.15, 3.03],
} as const;
export const CHECK = { heldFrom: 0.44, heldTo: 0.7, countDoneAt: 0.95, matchedFrom: 0.93 } as const; // fractions of FILM.check
export const PINS = { film: 4.35, months: 2, ending: 1.3 } as const;
export const SKIP_LONGER_THAN = 1.5;
export const seg: (x: number, a: number, b: number) => number;   // 0..1, clamped
export const smooth: (x: number) => number;                      // x*x*(3-2x) on clamped x
export const easeOut: (x: number) => number;                     // 1-(1-x)^4 on clamped x

// mode.ts
export interface LayoutMode { wide: boolean; compact: boolean; oneColumn: boolean; sectionsOneColumn: boolean; short: boolean }
export const QUERIES: { compact: string; oneColumn: string; wide: string; sectionsOneColumn: string; short: string };
export function layoutMode(width: number, height: number): LayoutMode;

// decide.ts
export const PHONES_PLAIN = false;  // Task 25 may set this to true
export type PlainReason = 'reduced-motion' | 'motion-off' | 'no-fit' | 'scrolled' | 'unsupported' | 'phone';
export interface DecideInput {
  reducedMotion: boolean; motionOff: boolean; scale: number; scrollY: number;
  trigger: 'auto' | 'visitor' | 'resize'; supported: boolean; smallTouchScreen: boolean;
}
export function decide(i: DecideInput): { film: boolean; reason: PlainReason | null; canRun: boolean };
```

`layoutMode`: `compact = h < 620 && w >= 800`; `oneColumn = !compact && w <
1000`; `wide = !compact && !oneColumn`; `sectionsOneColumn = w < 620 || (w < 1000 && h >= 620)
|| h < 304`; `short = h < 620`. `QUERIES` says the same in media query syntax. `home.css` puts
its wide and compact rules inside `@supports (height: 100svh) and (overflow-x: clip)`; the
feature table of Task 16 must ask the same question, so the film never runs in a browser that
is drawing the one-column page at a wide size. Write the width and height limits in range syntax
(`(height < 620px)`) so sizes with a fraction agree with the function too; confirm range
syntax against the browser floor when filling the feature table in Task 16, and use
`(max-height: 619.98px)` forms if it is not supported there. `home.css` uses the `wide` and
`compact` strings verbatim (`short` is part of `compact`), and the movement code reads the
layout with `matchMedia` on the same strings, never from width and height, so the two cannot
disagree.

As built (23 December): the stylesheet is written smallest screen first, so it has no rule
"for one column" and names neither `oneColumn` nor `sectionsOneColumn`; the other sections'
columns stay under the opposite condition, in the older syntax, as merged. The unit test
therefore holds the stylesheet to `wide`, `compact` and `short` only, and reads every query
against `layoutMode` with a small reader of its own, at sizes with a fraction too. The browser
check of Task 11 carries the rest at every size in `SIZES`, in both engines: the browser's
answer to all five queries equals `layoutMode`, the statement is beside the words exactly when
the layout is wide or compact, and the plans are in two columns exactly when
`sectionsOneColumn` is false. Seen in the build: the minifier rewrites the older syntax into
range syntax as well (`(max-width: 799.98px)` comes out as `(width<=799.98px)`), so the built
stylesheet is range syntax throughout, whatever the source says.

`decide` takes a second argument, `phonesPlain = PHONES_PLAIN`, so the phone rule can be tested
while the switch is off. `canRun` is worked out from the conditions, not from the first reason:
with movement switched off in a browser that cannot run the film, the reason is `motion-off`
and `canRun` is false.

`decide`: plain with the first reason that applies, in the order of the type above; `scrolled`
applies only when `trigger` is `auto` and `scrollY >= 1`; `phone` only when `PHONES_PLAIN` and
`smallTouchScreen`. `canRun` is false for `reduced-motion`, `no-fit`, `unsupported` and `phone`.

- [ ] **Step 1: Write the failing tests**

```ts
// timeline.test.ts
it('starts at 0, ends at 4.35 and never runs backwards', () => {
  const marks = [FILM.flatten, FILM.check, FILM.sort, FILM.see, FILM.labels].flat();
  expect(Math.min(...marks)).toBe(0);
  expect(Math.max(...marks)).toBeLessThanOrEqual(FILM.end);
  for (const [a, b] of [FILM.flatten, FILM.check, FILM.sort, FILM.see, FILM.labels]) expect(a).toBeLessThan(b);
  expect([...FILM.railFrom]).toEqual([...FILM.railFrom].sort((x, y) => x - y));
  FILM.railFrom.forEach((from, i) => { expect(FILM.jumpTo[i]).toBeGreaterThanOrEqual(from); expect(FILM.jumpTo[i]).toBeLessThan(FILM.railTo[i]); });
});
it('pins the film for its own length and offers Skip only on the long parts', () => {
  expect(PINS.film).toBe(FILM.end);
  expect(Object.entries(PINS).filter(([, n]) => n > SKIP_LONGER_THAN).map(([k]) => k)).toEqual(['film', 'months']);
});

// mode.test.ts
it.each([
  [1000, 620, 'wide'], [999, 800, 'oneColumn'], [1000, 619, 'compact'], [799, 500, 'oneColumn'],
  [800, 500, 'compact'], [640, 360, 'oneColumn'], [667, 375, 'oneColumn'], [390, 800, 'oneColumn'],
  [844, 390, 'compact'], [1920, 600, 'compact'], [320, 300, 'oneColumn'], [400, 300, 'oneColumn'],
])('%ix%i is %s', (w, h, name) => {
  const m = layoutMode(w, h);
  expect(['wide', 'compact', 'oneColumn'].filter((k) => m[k as 'wide'])).toEqual([name]);
});
it.each([[619, 500, true], [620, 400, false], [999, 620, true], [999, 619, false], [640, 303, true], [640, 304, false], [1000, 800, false]])(
  'other sections one column at %ix%i: %s', (w, h, expected) => { expect(layoutMode(w, h).sectionsOneColumn).toBe(expected); });
it('uses the same media queries the stylesheet uses', () => {
  const css = fs.readFileSync('src/pages/landing/home/home.css', 'utf8');
  for (const q of [QUERIES.wide, QUERIES.compact, QUERIES.short]) expect(css).toContain(q);
});

// decide.test.ts
const ok: DecideInput = { reducedMotion: false, motionOff: false, scale: 1, scrollY: 0, trigger: 'auto', supported: true, smallTouchScreen: false };
it('runs the film when all five conditions hold', () => { expect(decide(ok)).toEqual({ film: true, reason: null, canRun: true }); });
it.each([
  [{ reducedMotion: true }, 'reduced-motion', false], [{ motionOff: true }, 'motion-off', true],
  [{ scale: 0 }, 'no-fit', false], [{ scrollY: 1 }, 'scrolled', true], [{ supported: false }, 'unsupported', false],
])('%j alone forces plain: %s', (change, reason, canRun) => {
  expect(decide({ ...ok, ...change })).toEqual({ film: false, reason, canRun });
});
it('lets the visitor or a turn of the phone start the film from anywhere', () => {
  expect(decide({ ...ok, scrollY: 900, trigger: 'visitor' }).film).toBe(true);
  expect(decide({ ...ok, scrollY: 900, trigger: 'resize' }).film).toBe(true);
});
```

- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Write the three modules**, then replace the numbers in `home.css` media queries
      with the `QUERIES` strings.
- [ ] **Step 4: Run them, and Task 11's browser checks again**
- [ ] **Step 5: Commit** (`feat(frontend): timeline table, layout rule and plain-or-film decision`)

### Task 13: Fit search

**Files:**
- Create: `frontend/src/pages/landing/home/motion/fit.ts`
- Test: `frontend/src/pages/landing/home/motion/fit.test.ts`

**Interfaces:**
- Produces:

```ts
export const FIT = { floor: 0.85, minText: 10.9, minSheetText: 9.5, step: 0.02, halvings: 4 } as const;
export interface Probe { fits: boolean; readable: boolean }
export function startScale(mode: LayoutMode, width: number): number; // oneColumn min(1, w/320); compact min(1, w/620); wide 1
export function findScale(k0: number, probe: (k: number) => Probe): number; // 0 means plain
```

`findScale`, the mock-up's search: 0 if `k0 < FIT.floor`. `k0` if it fits and is readable
there. Otherwise, if it fits at the floor: halve between the floor and `k0` four times for the
largest scale that fits; from there step down by 0.02 to the floor and return the first scale
that fits and is readable; then try the floor itself. Otherwise 0. A smaller stage can be
readable where a larger one is not, because its rows get taller and the larger type comes back.

- [ ] **Step 1: Write the failing test**

```ts
const always = () => ({ fits: true, readable: true });
it('keeps full size when it fits', () => { expect(findScale(1, always)).toBe(1); });
it('is plain when nothing fits', () => { expect(findScale(1, () => ({ fits: false, readable: true }))).toBe(0); });
it('is plain below the floor without probing', () => {
  const probe = vi.fn(always);
  expect(findScale(startScale(layoutMode(270, 600), 270), probe)).toBe(0);
  expect(probe).not.toHaveBeenCalled();
});
it('finds the largest scale that fits', () => {
  const k = findScale(1, (s) => ({ fits: s <= 0.9, readable: true }));
  expect(k).toBeGreaterThan(0.88); expect(k).toBeLessThanOrEqual(0.9);
});
it('steps down to a readable scale, and gives up at the floor', () => {
  expect(findScale(1, (s) => ({ fits: s <= 0.95, readable: s <= 0.9 }))).toBeLessThanOrEqual(0.9);
  expect(findScale(1, (s) => ({ fits: s <= 0.95, readable: false }))).toBe(0);
});
it('never returns a scale under 85%', () => {
  for (const limit of [0.851, 0.86, 0.9, 0.99]) expect(findScale(1, (s) => ({ fits: s <= limit, readable: true }))).toBeGreaterThanOrEqual(0.85);
});
```

- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Write `fit.ts`**
- [ ] **Step 4: Run it and see it pass**
- [ ] **Step 5: Commit** (`feat(frontend): fit search for the film stage`)

### Task 14: Film positions as a pure function

**Files:**
- Create: `frontend/src/pages/landing/home/motion/filmPose.ts`
- Test: `frontend/src/pages/landing/home/motion/filmPose.test.ts`

**Interfaces:**
- Consumes: `FILM`, `CHECK`, `seg`, `smooth`, `easeOut`; `SAMPLE_ROWS`, `TOTALS`, `HELD_ROW`,
  `BAR_LANDING`, `OPENING_BALANCE`.
- Produces:

```ts
export interface FilmLayout {
  oneColumn: boolean; compact: boolean;
  stageW: number; stageH: number; W: number; L: number;       // content width and left edge
  sheetW: number; sheetH: number; rowH: number; headH: number;
  hero: { x: number; y: number; s: number }; check: { x: number; y: number };
  barY: number; barH: number; hop: number; nameShift: number; depth: number;
}
export interface Box { opacity: number; x: number; y: number; z: number }
export interface RowPose {
  x: number; y: number; z: number; rotX: number; w: number; h: number;  // x, y from the statement's top-left
  toPart: number; part: number;          // 0..1 towards the colour of bar part `part`
  text: number; tick: number; tag: number; dateBalance: number; nameShift: number; shake: number;
}
export interface FilmPose {
  sheet: { x: number; y: number; scale: number; rotX: number; rotY: number; rotZ: number };  // x, y: top-left on the stage
  paper: number;
  scenes: { hero: Box; check: Box; sort: Box; see: Box; rail: Box };
  checkState: 0 | 1 | 2; held: boolean; rowsRead: number; balance: number;
  sorted: number; categories: number; keptShown: number;
  rows: RowPose[]; labels: number; barPressable: boolean; railFill: [number, number, number, number]; step: 0 | 1 | 2 | 3;
  beam: { y: number; opacity: number };
}
export function filmPose(u: number, layout: FilmLayout, pointer?: { x: number; y: number }): FilmPose;
```

The body is the mock-up's `film(u)` (its `<script>` block, the function of that name) with three
changes: it returns numbers instead of writing styles; the load entrance (`intro`) and the
reduced-motion branches (`calm`) are gone, because the plain hero is the first frame and
reduced motion is plain; and time-driven drift is left out of the pure function. In the
one-column layout every rotation of the statement is 0.

As built (23 December), the pose carries five numbers more than the list above, each one a
thing the mock-up's `film(u)` wrote to the page from a value the list did not expose: `paperZ`
(how far the paper is pushed back while the rows are thrown open), `alarm` (0..1..0 over the
hold), `lift` (how far the four lifted rows stand off the statement), `glint` (the shine across
the finished bar), and on each row `hop` (0..1..0 while it changes place, for its shadow). A
row's `x` does not include its `shake`; the drawing code adds the two. And one sentence above
was too wide: in one column the statement never tilts, but a row still turns over on its way
into the bar, as it does in the mock-up on a phone (`rotX` up to 70 degrees for a moment).

- [ ] **Step 1: Write the failing test** (a `layout()` helper builds a wide layout: stage
      `1440x860`, `W 1240`, `L 100`, `sheetW 600`, `rowH 41`, `headH 92`, `sheetH 632`,
      `barY 430`, `barH 172`; another builds a one-column one at `390x800`)

```ts
const near = (got: number[], want: number[]) => got.forEach((g, i) => expect(g).toBeCloseTo(want[i], 9));
it('starts as the hero: tilted statement, full headline, nothing read', () => {
  const p = filmPose(0, layout());
  near([p.sheet.rotX, p.sheet.rotY, p.sheet.rotZ], [50, 0, -26]);
  expect(p.scenes.hero.opacity).toBe(1);
  expect([p.rowsRead, p.sorted, p.step]).toEqual([0, 0, 0]);
});
it('is flat by 0.95 and stays flat', () => {
  for (const u of [0.95, 1.5, 3, 4.35]) { const s = filmPose(u, layout()).sheet; near([s.rotX, s.rotY, s.rotZ, s.scale], [0, 0, 0, 1]); }
});
it('never tilts the statement in one column', () => {
  for (let u = 0; u <= 4.35; u += 0.05) { const s = filmPose(u, phone()).sheet; near([s.rotX, s.rotY, s.rotZ], [0, 0, 0]); }
});
it('holds one line back at 6 of 12 with the balance so far', () => {
  const p = filmPose(1 + 1.05 * 0.57, layout());
  expect([p.checkState, p.held, p.rowsRead, p.balance]).toEqual([1, true, 6, 115090]);
  expect(p.rows[HELD_ROW].text).toBe(0);
});
it('reads all twelve and says everything matches by the end of Check', () => {
  const p = filmPose(2.05, layout());
  expect([p.checkState, p.held, p.rowsRead, p.balance]).toEqual([2, false, 12, 93793]);
});
it('sorts twelve payments into eleven categories by the end of Sort', () => {
  const p = filmPose(2.92, layout());
  expect([p.sorted, p.categories]).toEqual([12, 11]);
});
it('lands every row in its part of the bar by 4.1', () => {
  const l = layout(), p = filmPose(4.1, l);
  BAR_LANDING.forEach((b) => {
    const r = p.rows[b.row];
    expect(r.x + p.sheet.x).toBeCloseTo(l.L + b.x * l.W, 3);
    expect(r.y + p.sheet.y).toBeCloseTo(l.barY, 3);
    expect(r.h).toBeCloseTo(l.barH, 3);
    expect(r.w).toBeCloseTo(Math.max(2, b.w * l.W - (b.last ? 3 : 1)), 3);
    expect([r.toPart, r.part]).toEqual([1, b.part]);
  });
  expect(p.keptShown).toBe(51613);
});
it('shows labels and lets the bar be pressed at the end', () => {
  expect(filmPose(4.02, layout()).labels).toBe(0);
  expect(filmPose(4.27, layout()).labels).toBe(1);
  expect(filmPose(4.04, layout()).barPressable).toBe(false);
  expect(filmPose(4.06, layout()).barPressable).toBe(true);
});
it('never counts backwards and never jumps', () => {
  let prev = filmPose(0, layout());
  for (let u = 0.01; u <= 4.35; u += 0.01) {
    const p = filmPose(u, layout());
    for (const k of ['rowsRead', 'sorted', 'categories', 'step'] as const) expect(p[k]).toBeGreaterThanOrEqual(prev[k]);
    expect(p.keptShown).toBeLessThanOrEqual(prev.keptShown);
    expect(Math.abs(p.sheet.x - prev.sheet.x)).toBeLessThan(layout().stageW * 0.05);
    prev = p;
  }
});
it('is the same outside its range as at its ends', () => {
  expect(filmPose(-1, layout())).toEqual(filmPose(0, layout()));
  expect(filmPose(9, layout())).toEqual(filmPose(4.35, layout()));
});
```

- [ ] **Step 2: Run it and see it fail**
- [ ] **Step 3: Write `filmPose.ts`**
- [ ] **Step 4: Run it and see it pass**
- [ ] **Step 5: Commit** (`feat(frontend): film positions as a pure function of scroll progress`)

### Task 15: Agreement with the mock-up

**Files:**
- Create: `e2e/home/fixtures/mockup-poses.json`
- Create: `e2e/home/mockup.spec.ts`
- Create (not committed): `scratch/landing-mockup/record.cjs`

**Interfaces:**
- Produces: the fixture, an array of
  `{ size: [w, h], u: number, sheet: [x, y, w, h], rows: [x, y, w, h][] }`, bounding boxes in
  CSS pixels **rounded to two decimals** (unrounded numbers contain digit runs the commit hook
  rejects).

- [ ] **Step 1: Record the mock-up.** `record.cjs` opens `scratch/landing-mockup/index.html` in
      Chromium at `1440x860`, `1280x720`, `1024x768`, `844x390`, `768x1024`, `390x800` and
      `360x640`, and at each of `u = 0, 0.5, 0.95, 1.5, 2.05, 2.5, 2.92, 3.5, 4.1, 4.35` scrolls
      to `u` screens, waits until two frames report the same boxes, and writes the statement's
      and the twelve rows' `getBoundingClientRect()`. Skip a size where the mock-up is plain
      (`html.mini`), and say which in the pull request.
- [ ] **Step 2: Write `mockup.spec.ts`.** Same sizes and positions on the new page with the
      film on; compare `[data-sheet]` and each `[data-row]` box with the fixture, number for
      number, tolerance 1px. The text beside the statement is longer than the mock-up's
      (decision 9), so where a size's statement is smaller for that reason, the difference is
      listed in `e2e/home/fixtures/mockup-differences.md` with the measured cause, and the spec
      reads its tolerances from that file. An unexplained difference is a bug to fix, not a
      line to add.
- [ ] **Step 3: Leave it failing.** It passes at the end of Task 16.

As built (23 December): each fixture entry also carries `y`, the whole pixel the mock-up was
scrolled to for that moment (never past the film's end, where the stage lets go), and `screen`,
the screen height it was measured with; the spec scrolls the real page to the film's top plus
`y`, so both are at exactly the same moment. A row's box in the fixture is the box of its
coloured face. The mock-up ran the film at all seven sizes. The recorder switches off the slow
drift of the lifted rows, which never comes to rest. And one check was added that needs no
browser: `filmPose.mockup.test.ts` derives the layout from the recording and compares
`filmPose` with it, through the stage's perspective, at the three wide sizes and the four
moments where the statement is flat and no row is in the air. Every row is within 0.05px.
- [ ] **Step 4: Commit the fixture and the spec** (`test(frontend): mock-up positions as a fixture`)

### Task 16: Measuring, the loop, and switching the film on

**Files:**
- Create: `measure.ts`, `loop.ts`, `film.ts`, `index.ts`, `README.md` under
  `frontend/src/pages/landing/home/motion/`
- Test: `loop.test.ts`, `index.test.ts` beside them; `e2e/home/film.spec.ts`
- Modify: `frontend/src/pages/HomeFilm.tsx`, `frontend/src/pages/landing/home/home.css`

**Interfaces:**
- Consumes: Tasks 12 to 14; the DOM hooks from Tasks 6 to 8.
- Produces:

```ts
// loop.ts
export interface Clock { now(): number; raf(cb: (t: number) => void): number; caf(id: number): void; scrollY(): number }
export function createLoop(clock: Clock, frame: (f: { y: number; dt: number; t: number }) => void): { start(): void; stop(): void; running(): boolean };

// measure.ts
export function measureFilm(root: HTMLElement, mode: LayoutMode): { scale: number; layout: FilmLayout | null };
export function supported(): boolean;

// index.ts
export interface MotionState { film: boolean; canRun: boolean; reason: PlainReason | null; step: 0 | 1 | 2 | 3 }
export interface HomeMotion { stop(): void; yFor(id: string): number | null }
export interface MotionEnv { clock: Clock; measure: typeof measureFilm; supported(): boolean; reducedMotion: MediaQueryList }
export function startHomeMotion(root: HTMLElement, onState: (s: MotionState) => void, env?: Partial<MotionEnv>): HomeMotion;
```

Rules the code must follow:
- The loop is the only `requestAnimationFrame` user. `dt` is clamped to 50 ms. The scroll value
  it hands on eases towards the real one (`1 - exp(-dt / 85)`) and snaps when within 0.3px.
  When neither scroll, size nor pointer changed since the last frame it writes nothing.
- Screen height is the height of one `100svh` probe element, never `innerHeight`, so a phone's
  address bar sliding away does not re-lay out the film.
- `measureFilm` runs `findScale` with a probe that lays the stage out at a scale and reads real
  text sizes. It re-runs on a `ResizeObserver` (size change, a strip appearing or closing) and
  on `document.fonts.ready`.
- Film on means: `data-film="on"` on the page root, the film section's height set to
  `(PINS.film + 1)` screens, the stage sticky. Film off removes every inline style and
  attribute the movement code set. Sticky breaks under an ancestor that clips overflow, so no
  ancestor of the stage may have `overflow: hidden` or `clip`.
- Switching between film and plain on resize keeps the visitor at the same step: read `step`
  before, scroll to that step's place after.
- When `decide` says `scrolled`, an `IntersectionObserver` on a sentinel at the top of the page
  retries the automatic start once the visitor is back at `scrollY < 1` (decision 11).
- `yFor('how')` is the film's top plus `FILM.jumpTo[1]` screens while the film is on, and
  `null` when plain (the page then scrolls to the element).
- `startHomeMotion` called while a previous one for the same root is live stops that one
  first. `stop()` leaves no loop, no observer, no listener, nothing on `html` or `body`.
- The statement leans to the pointer only where `(hover: hover) and (pointer: fine)` matches.
- `performance.mark('home-film-ready')` the first time the film switches on.

`HomeFilm.tsx` loads the module after first paint and treats failure as plain:

```tsx
useEffect(() => {
  let motion: HomeMotion | undefined, gone = false;
  const id = requestAnimationFrame(() => {
    import('./landing/home/motion').then((m) => { if (!gone) motion = m.startHomeMotion(rootRef.current!, setState); }).catch(() => {});
  });
  return () => { gone = true; cancelAnimationFrame(id); motion?.stop(); };
}, []);
```

In-page links are handled by one click handler on the root: for `a[href^="#"]` it asks
`motion.yFor(id)` and scrolls there, or lets the browser scroll to the element.

The guide (`README.md`) opens the folder: the timeline table and what reads it, how to change a
scene, how to switch a pin off, the list of any per-frame style other than position, scale and
opacity that was kept and the phone it was checked on, and the CSS feature table. Fill that
table from MDN's browser-compat data for `@property`, `color-mix()`, `svh`, `text-wrap:
balance`, `overflow: clip`, standalone `rotate` and `mask-composite` against the browser floor
(look each one up; do not answer from memory): each is "works on the oldest target", "has a
fallback" (name it) or "must-have". `supported()` is `CSS.supports` on the must-haves only.
The guide also records the build target of the Vite version this worktree installed, read from
that install, and it must be the browser floor above.

- [ ] **Step 1: Write the failing unit tests**

```ts
// loop.test.ts (a fake Clock whose frames the test fires by hand)
it('clamps a long gap, so a sleeping laptop does not jump', () => {
  const seen: number[] = []; const loop = createLoop(clock, (f) => seen.push(f.dt)); loop.start();
  clock.fire(0); clock.fire(16); clock.fire(60_016);
  expect(seen[2]).toBe(50);
});
it('requests one frame at a time and none after stop', () => {
  const loop = createLoop(clock, () => {}); loop.start(); loop.start();
  expect(clock.pending()).toBe(1);
  loop.stop(); expect(clock.pending()).toBe(0); expect(loop.running()).toBe(false);
});

// index.test.ts (jsdom has no layout, so env.measure is a stub returning scale 1 and a layout)
it('starts plain and reports the film once all five conditions hold', () => { /* onState last call: { film: true, canRun: true, reason: null, step: 0 } */ });
it.each(['reduced-motion', 'no-fit', 'unsupported'])('stays plain and cannot run for %s', (reason) => { /* canRun false */ });
it('stays plain when the visitor has already scrolled, and starts when they return to the top', () => { /* scrollY 400 -> reason 'scrolled'; fire the sentinel observer with scrollY 0 -> film true */ });
it('leaves nothing behind after stop', () => {
  const before = snapshot(root);       // outerHTML, html and body class and style, counts of live observers and listeners
  const m = startHomeMotion(root, () => {}, env); clock.fire(0); clock.fire(16); m.stop();
  expect(snapshot(root)).toEqual(before);
  expect(clock.pending()).toBe(0);
});
it('is harmless to start twice, as strict mode does', () => {
  startHomeMotion(root, () => {}, env); const second = startHomeMotion(root, () => {}, env);
  expect(clock.pending()).toBe(1); second.stop(); expect(clock.pending()).toBe(0);
});
it('creates no element and no canvas', () => { /* element count under root unchanged while film is on */ });
```

`HomeFilm.test.tsx` gains (**Review Focus 2**): with `vi.mock('./landing/home/motion', () => {
throw new Error('gone'); })` the page renders, no `unhandledrejection` fires within two frames,
and no motion switch is in the document.

- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Write the five files and wire the page**
- [ ] **Step 4: Write `e2e/home/film.spec.ts` and make it pass.** For every size, with the film
      on where the baseline says `film`, at each of the ten positions of Task 15: nothing off
      screen or under the header; no text touching the statement or other text; the statement's
      date, amount and name never cut or out of their row; no tag on an amount; the stage not
      empty; the bar there at 4.35; no text under 10.9px and no statement text under 9.5px;
      never scrolls sideways. First run writes `baseline.json`; show it to Sid in the pull
      request as a table of sizes. Also, once each:
  - switching on at the top moves nothing: the headline's box is identical in the frame before
    and the frame after `data-film` appears, and no entrance animation runs on it;
  - scrolling to 1200px before the main script arrives (hold the script with `page.route`)
    keeps the same element at the top of the screen through the swap, within 2px, and the page
    stays plain;
  - **Review Focus 1:** go to `/auth` by the header link from the middle of the months, press
    Back: the page is plain, the months heading is on screen, the motion switch (Task 17, add
    the assertion there) starts the film at the months;
  - turning a phone size from `390x800` to `800x390` mid-film keeps the same step;
  - `/#pricing` with the film allowed lands on pricing and stays plain; pressing "Pricing" in
    the header with the film on lands on pricing;
  - Page Down, Space and the arrow keys scroll through the pinned film;
  - `matchMedia` on each `QUERIES` string agrees with `layoutMode` at every size in `SIZES`;
  - the movement file is not among the requests made before first paint;
  - after navigating to `/auth` and back inside the app no canvas, loop or `data-film` is left
    on the sign-in page.
- [ ] **Step 5: Run Task 15's comparison** and fix or list every difference.
- [ ] **Step 6: Commit, push, open the pull request** with the baseline table and the list of
      differences from the mock-up.

---

# Pull request 3: the other sections and the controls

Branch `feature/home-film-sections`.

### Task 17: Motion switch and Skip

**Files:**
- Create: `frontend/src/pages/landing/home/motionChoice.ts`, `controls.tsx`
- Test: `motionChoice.test.ts`, `controls.test.tsx`; additions to `e2e/home/film.spec.ts`
- Modify: `HomeFilm.tsx`, `FilmSection.tsx`, `RemembersSection.tsx`, `home.css`

**Interfaces:**
- Produces: `motionOff(): boolean`, `setMotionOff(off: boolean): void`,
  `onMotionChoice(cb: () => void): () => void`, backed by one module-level variable.
- Produces: `MotionSwitch(props: { state: MotionState; onChange(off: boolean): void })`, a
  `button` with `role="switch"`, `aria-checked`, accessible name "Motion", visible text
  "Motion on" or "Motion off", whichever is true now. It renders nothing when
  `state.canRun` is false.
- Produces: `SkipButton(props: { to: string })`, a `button` with text "Skip" and accessible
  name "Skip this part", rendered only while the film is on, which scrolls to the top of the
  section with that id. Touch area at least 44px.

Placement: the switch goes in the header's `controls` slot. Skip sits at the foot right of the
film and of the months in every layout; in the wide layout it ends the rail's row and appears
with the rail, after the headline has left. It never covers the statement, the bar or text, and
the fit probe counts its room.

- [ ] **Step 1: Write the failing tests**

```tsx
it('keeps the choice in memory only', () => {
  const set = vi.spyOn(Storage.prototype, 'setItem'); const cookie = document.cookie;
  setMotionOff(true);
  expect(motionOff()).toBe(true); expect(set).not.toHaveBeenCalled(); expect(document.cookie).toBe(cookie);
});
it('says what is true now and is announced as a switch named Motion', () => {
  render(<MotionSwitch state={{ film: true, canRun: true, reason: null, step: 0 }} onChange={onChange} />);
  const s = screen.getByRole('switch', { name: 'Motion' });
  expect(s).toHaveTextContent('Motion on'); expect(s).toHaveAttribute('aria-checked', 'true');
  await userEvent.click(s); expect(onChange).toHaveBeenCalledWith(true);
});
it('is not there when the film cannot run at all', () => { /* canRun false -> queryByRole('switch') null */ });
it('applies a choice made on an earlier visit to this page before the film can start', () => {
  setMotionOff(true); /* startHomeMotion with env: first onState is { film: false, reason: 'motion-off', canRun: true } */
});
it('names Skip for screen readers and scrolls to the next section', () => { /* name 'Skip this part'; click calls scrollTo with the target's top */ });
```

Browser additions: the motion choice holds after going to `/auth` and back inside the app;
switching off mid-film gives the plain page at the same step, switching on gives the film at
once; Skip in the film lands with the categories at the top, Skip in the months lands on Ask
Fyn; Skip is on screen and covers nothing at every size where the film runs; **Review Focus 4:**
`page.emulateMedia({ reducedMotion: 'reduce' })` while the film is at Sort turns the page plain
within one frame with the Sort block on screen, and the switch disappears.

- [ ] **Step 2: Run them and see them fail**
- [ ] **Step 3: Write the two files and place the controls.** The movement code listens to the
      `change` event of the reduced-motion media query and to `onMotionChoice`.
- [ ] **Step 4: Run unit and browser tests and see them pass**
- [ ] **Step 5: Commit** (`feat(frontend): motion switch and Skip`)

### Task 18: The rail

**Files:**
- Modify: `FilmSection.tsx`, `motion/film.ts`, `home.css`
- Test: `FilmSection.test.tsx`, `e2e/home/film.spec.ts`

**Interfaces:**
- Consumes: `homeCopy.steps`, `homeCopy.names.rail`, `FILM.jumpTo`, `FilmPose.railFill`,
  `MotionState.step`.
- Produces: an ordered list named "Jump to a step" with four buttons, `data-rail={i}`, the
  current one marked `aria-current="step"`. React draws it; it is shown only in the wide layout
  with the film on. The compact film keeps the counters and has no rail. The one-column film
  has neither: hide the counters there with CSS. No text may touch a rail button at any size.

- [ ] **Step 1: Write the failing tests.** Unit: four buttons named Upload, Check, Sort, See in
      a list named "Jump to a step"; not rendered when the film is off. Browser: in wide, the
      rail appears after the headline has left; pressing "Sort" scrolls to `FILM.jumpTo[2]`
      screens and marks Sort current; no rail in compact or one column; "See how it works"
      lands on Check in the film (`jumpTo[1]`) and on the Check block in the plain page;
      keyboard focus reaches all four in order.
- [ ] **Step 2 to 4: fail, implement, pass**
- [ ] **Step 5: Commit** (`feat(frontend): step rail for the film`)

### Task 19: Categories, headings, never lines, plan cards, price count

**Files:**
- Create: `frontend/src/pages/landing/home/motion/sections.ts`
- Test: `frontend/src/pages/landing/home/motion/sections.test.ts`; `e2e/home/sections.spec.ts`
- Modify: `motion/index.ts`, `home.css`, the section components where a hook is missing

**Interfaces:**
- Produces: pure helpers `driftOffset(scrollY: number, time: number, rowWidth: number, row: 0 | 1): number`,
  `neverReveal(top: number, screenH: number): { slide: number; fill: number }`,
  `planEnter(top: number, screenH: number, index: number): number`,
  `countTo(from: number, to: number, t: number): number`, and
  `createSections(root, mode): { frame(f): void; resize(): void; stop(): void }`.

Movement, each with its plain state:
- Category rows drift with scroll and time in opposite directions (`scrollY * 0.45 + time * 24`
  pixels, second row at 0.8 of that); plain: still, in two rows. React draws each row's names
  twice with the copy `aria-hidden`, so the strip wraps without the movement code adding nodes.
- Headings rise word by word on entering, once, by a CSS class an `IntersectionObserver` adds.
  React draws each word in its own `span` and the heading keeps its full text as its name.
- "Never" lines slide in and fill as they cross the screen.
- Plan cards rise in turn; with a mouse they tilt towards the pointer.
- The price counts between monthly and yearly over 700 ms, only when the card shows no live
  offer. React has already drawn the final value; the movement code writes intermediate values
  into the `data-price` node's own text and ends on exactly React's text.

- [ ] **Step 1: Write the failing tests.** `driftOffset` is periodic in `rowWidth` and the two
      rows move opposite ways; `neverReveal` is 0 below the screen and 1 by 56% up it;
      `countTo(249, 1999, 0)` is 249, `countTo(249, 1999, 1)` is 1999, and it is monotonic;
      `createSections(...).stop()` restores `snapshot(root)`. Browser: at every size in the
      baseline the categories never cause sideways scroll; after pressing Yearly the price
      text equals React's value within one second and never shows a value outside
      `[249, 1999]`; with a live offer mocked the offer block swaps with no counting.
- [ ] **Step 2 to 4: fail, implement, pass**
- [ ] **Step 5: Commit** (`feat(frontend): movement for categories, headings, nevers and plans`)

### Task 20: Months, the Ask Fyn phone, the ending

**Files:**
- Modify: `motion/sections.ts`, `motion/measure.ts`, `RemembersSection.tsx`,
  `AskFynSection.tsx`, `EndingSection.tsx`, `home.css`
- Test: `motion/sections.test.ts`; `e2e/home/sections.spec.ts`

**Interfaces:**
- Produces: `monthsPose(p: number, pan: number, cards: number): { x: number; flip: number[] }`
  (`p` is progress through the pin; the track slides by `pan * seg(p, 0.14, 0.86)`; card `j`
  flips around `p = 0.1 + j * 0.15`), `endingPose(p: number): { circle: number; scale: number }`
  (the paper circle grows over `seg(p, 0.2, 0.8)`).
- Each pinned part has an off state: months lie flat as a grid when the heading and cards
  cannot fit at 84% of full size or more; the ending is a paper-coloured section. The pin
  lengths come from `PINS` and nowhere else.

Ask Fyn: with the film on, the same question and answer elements are shown as a chat in a
phone. Until the visitor first presses a question, scrolling asks them in turn; after a press,
only presses change it. The answer's number may count up when it fits on one line. The answer
is announced through the live line from Task 7.

- [ ] **Step 1: Write the failing tests.** `monthsPose(0, 900, 6)` has `x` 0 and every flip 0;
      `monthsPose(1, 900, 6)` has `x` of minus 900 and every flip 1; flips never decrease;
      `endingPose(0.2).circle` is 0 and `endingPose(0.8).circle` is 1. Browser, at every size:
      no month card cut or under the header and no heading on a card; the phone whole, on
      screen and clear of the header, and each question shows its whole answer; the ending's
      button on screen at the end of its pin; with motion off the six cards are a grid already
      flipped and the four answers are a list.
- [ ] **Step 2 to 4: fail, implement, pass**
- [ ] **Step 5: Commit** (`feat(frontend): pinned months, Ask Fyn phone and the ending`)

### Task 21: Late strips, pinned-part accessibility, translated pages

**Files:**
- Modify: `HomeFilm.tsx` (use `useTopShiftGuard`), `motion/film.ts`, `motion/sections.ts`
- Test: `e2e/home/strips.spec.ts`, `e2e/home/a11y.spec.ts`

- [ ] **Step 1: Write the failing browser tests**
  - Late strip: hold the offers response with `page.route`, scroll to 600px, release it with
    one live offer; the element at the middle of the screen is the same element and its top
    moved less than 1px. Repeat with the film on at Check, and with the Android user agent for
    the app strip.
  - First screen: with either strip showing, the headline and the Import button are inside the
    first screen at every phone size in the list.
  - Reading order: at scroll positions 0, 1.5, 2.5 and 4.2 screens with the film on, the
    accessibility tree (`page.accessibility.snapshot()`) holds the four step headings in story
    order, and Tab from the top reaches only controls of the step on screen plus the header,
    Skip and rail.
  - Canvases and counting numbers are `aria-hidden`; the bar's list and the chat answer are
    live regions with `polite`.
  - **Review Focus 3:** wrap every text node under `main` in a `font` element, as Chrome's
    translation does, then scroll through the film, press a bar part, press Yearly and press a
    question: no page error, the detail list updates, the price changes.
- [ ] **Step 2 to 4: fail, implement, pass.** For the translated page the movement code must
      look a counter up by its `data-counter` hook each time it writes and write to that
      element's `textContent`, never hold a text node.
- [ ] **Step 5: Commit, push, open the pull request.**

---

# Pull request 4: the two canvases

Branch `feature/home-film-canvases`.

### Task 22: The silk shade

**Files:**
- Create: `frontend/src/pages/landing/home/motion/silk.ts`
- Test: `frontend/src/pages/landing/home/motion/canvasGate.test.ts`, `e2e/home/canvas.spec.ts`
- Modify: `motion/index.ts`, `home.css`

**Interfaces:**
- Produces: `canvasAllowed(i: { film: boolean; webgl: boolean; slowFrames: number; contextLost: boolean }): boolean`
  (true only with the film on, WebGL available, fewer than 30 frames over 50 ms in the last
  120, and no lost context), and
  `createSilk(host: HTMLElement, colours: Record<string, string>): { frame(u: number, t: number): void; resize(): void; stop(): void } | null`.

The movement code creates the canvas (the one kind of element it may create), `aria-hidden`,
fixed behind the page, `pointer-events: none`. Colours are read from the `--m-` variables with
`getComputedStyle`, never typed in the shader source. Without the canvas the background is the
still gradient in `home.css`. `stop()` removes the canvas and releases the context with
`WEBGL_lose_context`. It pauses while the tab is hidden.

- [ ] **Step 1: Write the failing tests.** `canvasAllowed` is false for each input alone being
      bad. In jsdom (`getContext` returns null) `createSilk` returns `null` and adds no
      element. Browser: with the film on a canvas exists and is `aria-hidden`; with motion off
      none exists; launching Chromium with `--disable-gpu --disable-software-rasterizer` gives
      no canvas, no console error, and the gradient; dispatching `webglcontextlost` removes it
      for the visit; after leaving the page no canvas remains.
- [ ] **Step 2 to 4: fail, implement, pass**
- [ ] **Step 5: Commit** (`feat(frontend): silk background canvas with its gates`)

### Task 23: The dots

**Files:**
- Create: `frontend/src/pages/landing/home/motion/dust.ts`
- Test: `canvasGate.test.ts`, `e2e/home/canvas.spec.ts`

**Interfaces:**
- Produces: `dotCount(width: number): number` (2,400 below 1000, otherwise 9,000) and
  `createDust(host, colours): { frame(pose: FilmPose, layout: FilmLayout, ending: number): void; resize(): void; stop(): void } | null`.

The dots gather into the statement's rows, follow each row into its part of the bar, and close
as a rupee sign at the ending. They take every position from the `FilmPose` and `BAR_LANDING`
the film already computed; the row count and the bar parts are not typed again in the shader.

- [ ] **Step 1: Write the failing tests.** `dotCount(999)` is 2400, `dotCount(1000)` is 9000.
      Browser: same gates as Task 22; with Chromium's CPU slowed four times
      (`Emulation.setCPUThrottlingRate`) on `390x800` the dots switch themselves off rather
      than hold frames over 50 ms, and the film keeps running.
- [ ] **Step 2 to 4: fail, implement, pass**
- [ ] **Step 5: Commit, push, open the pull request.**

---

# Pull request 5: numbers and hand checks

Branch `feature/home-film-numbers`. No page behaviour changes here unless a check fails.

### Task 24: Speed and size, before and after

**Files:**
- Create: `e2e/home/measure.spec.ts` (tagged `@measure`, not part of the CI run)

- [ ] **Step 1: Write the measuring spec.** Against a switch-off build and a switch-on build,
      each served by `npx wrangler pages dev dist`, in Chromium at `390x800` with the CPU
      slowed four times and the network held to 1.6 Mbps down and 150 ms round trip, three
      runs each: time to the headline (the largest-contentful-paint entry), layout shift
      (the sum of `layout-shift` entries without recent input) with the Android app strip
      showing, the list of files fetched before first paint with each file's gzip size from
      `node:zlib`, and for the new page the time from first contentful paint to the
      `home-film-ready` mark.
- [ ] **Step 2: Run it and put the table in the pull request.** The bar: time to headline not
      worse, first download for `/` not larger, layout shift not worse. Time to film-ready is
      reported with no pass mark. If a bar is missed, fix the page in this pull request and
      measure again; do not move the bar.
- [ ] **Step 3: Repeat the three timings on the Cloudflare preview** and add them.
- [ ] **Step 4: Commit** (`test(frontend): speed and size measurements for the home page`)

### Task 25: By hand, then Sid's phones

- [ ] **Step 1: Work through the spec's "By hand" list** on the preview and tick each line in
      the pull request with what was seen: real response headers with no blocked script and no
      console error; reduced motion; JavaScript off; WebGL off; context lost; keyboard only;
      VoiceOver; Chrome phone emulation at four times slowdown with no frame over 50 ms; Safari
      in the iOS Simulator; Chrome in the Android emulator; Firefox on a Mac; scrolling before
      the script arrives; a link to each section; the Android app strip. A line that cannot be
      done is written as not done, with why.
- [ ] **Step 2: The Apple Smart App Banner**, by whichever route Sid chose (the open question
      above). If it waits until the page is live, say so in the pull request.
- [ ] **Step 3: Sid's iPhone and Android phone, last.** Send the preview link and ask one
      question: does the film run smoothly on each phone.
- [ ] **Step 4: If the film fails on phones,** set `PHONES_PLAIN` to `true` in `decide.ts`,
      pass `smallTouchScreen` as `matchMedia('(pointer: coarse)').matches &&
      Math.min(screen.width, screen.height) < 600`, add the `decide` test
      (`{ smallTouchScreen: true }` gives `phone`, `canRun` false, only when the constant is
      true), update `baseline.json`, and say in the pull request that phones ship plain.
- [ ] **Step 5: Commit, push, open the pull request.**

---

# Pull request 6: the new page becomes the home page

Branch `feature/home-film-live`. Starts only after Sid says the preview is ready to go live.

**Carried from Task 25 (owner's decision, 2026-12-25).** Two checks could not be done when Task
25 closed, and both are owed before the page goes live:

- **A real Android phone.** The owner had none. Real Chrome was checked in the Android emulator
  only. On the phone: the film runs smoothly to its last step, the app strip arriving does not
  move what is being read, Ask Fyn is a chat in a phone, the questions at the foot are closed.
- **Apple's Smart App Banner on the iPhone's first screen.** The preview carries no App Store id,
  so no banner shows there. Check it on the first build that carries the id.

Firefox was skipped by the owner's decision and is not owed.

### Task 26: Remove the switch and the old page

**Files:**
- Rename: `frontend/src/pages/HomeFilm.tsx` to `frontend/src/pages/Landing.tsx` (default export
  `Landing`), `HomeFilm.test.tsx` to `Landing.test.tsx`
- Rename: `frontend/src/pages/landing/home/HomeFooter.tsx` content into
  `frontend/src/pages/landing/SiteFooter.tsx`, export name `SiteFooter`
- Delete: `frontend/scripts/homeFilmSwitch.mjs` and its test, `frontend/src/pages/homePage.ts`,
  `frontend/src/pages/homePrerender.ts`, `frontend/src/pages/HomeCrawlerFallback.tsx` and its
  test, `frontend/src/pages/landing/hero/firstFrame.ts`, the switch-off half of
  `frontend/scripts/homeFilmBuild.test.ts`
- Delete: every file under `frontend/src/pages/landing/` that only the old page used
- Modify: `frontend/src/App.tsx`, `frontend/scripts/ssr-entry.tsx`, `frontend/vite.config.ts`,
  `frontend/scripts/prerenderTitle.mjs` (comment), `frontend/package.json`,
  `frontend/package-lock.json`, `frontend/src/test/setup.ts:4-5,36-67`,
  `frontend/src/index.css`, `frontend/src/pages/landing/landing-config.ts`,
  `frontend/src/pages/landing/landing-claims.test.tsx`, `frontend/src/pages/a11y.test.tsx`,
  `frontend/src/lib/normalizeLocation.ts` and its test (comments),
  `frontend/src/pages/auth-entry/StatementScene.tsx` (comment),
  `frontend/src/components/OpenInAppBanner.tsx` and its test (comment and wording only),
  `e2e/tests/user-portal/journey.spec.ts:166-170`, `.github/workflows/ci.yml`

- [ ] **Step 1: Make the new page the page.** `App.tsx` imports `./pages/Landing` again;
      `ssr-entry.tsx` renders `Landing` for `/`; the plugin leaves `vite.config.ts`.
- [ ] **Step 2: Merge the copy.** Move `homeCopy` into `landing-config.ts` as `export const
      home`, delete `homeCopy.ts`, set `hero.primaryCta` to `'Import a statement'`. Keep every
      key another page reads: `hero.headline`, `hero.headlineAccent`, `hero.blurb`, `faq`,
      `footer`, `everywhere`, `signInAssurances`. Remove a key only after
      `grep -rn "<key>" frontend/src` shows no reader.
- [ ] **Step 3: Delete the old sections.** For each candidate (`UseCases`, `Hero`, `Nav`,
      `diagrams`, `Pricing`, `MagneticLink`, `TrustStrip`, `Everywhere`, `FinalCta`,
      `Capabilities`, `primitives`, `LearningSection`, `AskFyn`, `Trust`, `DashboardMock`,
      `ImportSection`, `BeforeAfter`, `Faq`, `Problem`, `Security`, `useLearningTimeline.ts`,
      `import-story/`, `hooks/`, `hero/`, and their tests) delete it only when
      `grep -rn` for its import path shows no importer outside the set being deleted. `Logo`
      moves from `Nav.tsx` to `frontend/src/pages/landing/Logo.tsx` first, and every importer
      is repointed. `plans.ts`, `offers.ts`, `OfferBanner.tsx` and `assets/landing/` stay.
- [ ] **Step 4: Remove the libraries.** First
      `grep -rn -e "from 'gsap" -e "from 'three" -e "@react-three" frontend/src` must print
      nothing. Then remove `gsap`, `three`, `@react-three/fiber` and `@types/three` from
      `package.json`, run `npm install` in `frontend/`, confirm none of the four names is left
      in `package-lock.json`, and remove the gsap clean-up from `src/test/setup.ts`.
- [ ] **Step 5: Clean the stylesheet.** Remove each old `m-` class and variable from
      `index.css` only after `grep -rn` shows no user, and the `@media (scripting: none)` hero
      rules. The first `:root`, `.dark`, `.glass-page` and `.flow-hero` rules keep their order.
- [ ] **Step 6: Update the tests that named the old page.** The shared claims suite keeps one
      caller. `journey.spec.ts` looks for a link named `/import a statement/i`. The CI job
      builds once, without the variable, and keeps the prerender check and the browser checks.
- [ ] **Step 7: Correct the comments** in the files listed above, and the checklist row for
      the button label.
- [ ] **Step 8: Verify**

```bash
npm run lint
npm test
npm run build
HOME_FILM_BUILD_CHECK=on npm test -- scripts/homeFilmBuild.test.ts
```

Then, in `e2e/`: `npx playwright test -c playwright.home.config.ts`. Then on the built page:
the bank pages' button reads "Import a statement" and nothing else on them changed (compare
the prerendered `dist/banks.html` text with the one from `origin/main`, expecting that one
difference); `dist/index.html` has the same title, description and structured data as
`origin/main`'s; `dist/llms.txt` is identical. Run Task 24's measurements once more against
this build and add them to the pull request.

- [ ] **Step 9: Commit, push, open the pull request.** After it merges, confirm by content that
      it landed (`gh pr view <n> --json state,mergedAt,headRefOid` against the branch tip) and
      check the live page: headline, the film on a desktop browser, plain with reduced motion.

## Left to the implementer

Names inside files; which reveals run from the loop and which from CSS; the tint of the
browser's top bar; the exact easing of anything the mock-up did not draw. Everything else in
this plan is a decision: change one only by saying so in the pull request, with the reason.
