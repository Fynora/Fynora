import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SAMPLE_ROWS } from '../sampleMonth';
import { PINS } from './timeline';

/**
 * The stylesheet and the movement code share a few names and numbers, and neither can import the
 * other. These hold the two together.
 */
const read = (file: string): string => readFileSync(`src/pages/landing/home/${file}`, 'utf8');
const css = read('home.css').replace(/\/\*[\s\S]*?\*\//g, '');
const writers = ['motion/measure.ts', 'motion/film.ts', 'motion/index.ts', 'motion/sections.ts'].map(read).join('\n');

describe('the film stage in the stylesheet', () => {
  it('makes the film as long as the timeline says: its length in screens, and one more to leave by', () => {
    const heights = [...css.matchAll(/\.home-film\[data-film\] \.hf-film \{[^}]*?\bheight: ([^;]+);/g)].map((m) => m[1]);
    expect(heights).toEqual([`${Math.round((PINS.film + 1) * 100)}svh`]);
  });

  it('pins the months and the ending for as long as the timeline says, and one screen more', () => {
    const heightOf = (part: string) => [...css.matchAll(new RegExp(`\\.home-film\\[data-film\\] \\.${part}\\[data-pinned\\] \\{[^}]*?\\bheight: ([^;]+);`, 'g'))].map((m) => m[1]);
    expect(heightOf('hf-remembers')).toEqual([`${Math.round((PINS.months + 1) * 100)}svh`]);
    expect(heightOf('hf-final')).toEqual([`${Math.round((PINS.ending + 1) * 100)}svh`]);
  });

  it('reads every length the movement code sets, under the same name', () => {
    const set = [...new Set([...writers.matchAll(/'(--hf-[a-z-]+)'/g)].map((m) => m[1]))].sort();
    expect(set.length).toBeGreaterThan(10);
    const unread = set.filter((name) => !css.includes(`var(${name},`) && !css.includes(`var(${name})`));
    expect(unread).toEqual([]);
  });

  it('is set every length it reads, by the stylesheet itself or by the movement code', () => {
    const read = [...new Set([...css.matchAll(/var\((--hf-[a-z-]+)/g)].map((m) => m[1]))];
    const declared = new Set([...css.matchAll(/(--hf-[a-z-]+)\s*:/g)].map((m) => m[1]));
    const unset = read.filter((name) => !declared.has(name) && !writers.includes(`'${name}'`)).sort();
    expect(unset).toEqual([]);
  });

  it('has a rule for every mark the movement code puts on the page', () => {
    const marks = [...new Set([...writers.matchAll(/'(data-(?!screen|stage|sheet|row|cell|scene|counter|strip|detail|face|part)[a-z-]+)'/g)].map((m) => m[1]))].sort();
    expect(marks).toEqual([
      'data-alarm',
      'data-asked',
      'data-away',
      'data-bar-live',
      'data-beside',
      'data-chat',
      'data-fill',
      'data-film',
      'data-fit',
      'data-in',
      'data-new',
      'data-off',
      'data-old',
      'data-phone',
      'data-pinned',
      'data-rise',
      'data-said',
      'data-small',
      'data-tier',
      'data-turn',
    ]);
    for (const mark of marks) expect(css, mark).toContain(`[${mark}`);
  });

  it('gives the header the same room the measuring code does', () => {
    const header = /const HEADER = (\d+);/.exec(read('motion/measure.ts'))?.[1];
    expect(header).toBeDefined();
    const fallbacks = [...new Set([...css.matchAll(/var\(--hf-hb, ([^)]+)\)/g)].map((m) => m[1]))];
    expect(fallbacks).toEqual([`${header}px`]);
  });

  // The plain page is the film's first frame, so it stands the same four rows off the paper, by
  // the same amounts. filmPose.ts lifts row i by (34 + 3i) px times the layout's depth, and the
  // depth is the row height over 38, kept between 0.45 and 1.
  it('stands the same rows off the paper as the film’s first frame, by the same amounts', () => {
    const lifts = Object.fromEntries([...css.matchAll(/\.hf-row\[data-row='(\d+)'\] \{\s*--hf-lift: (\d+);/g)].map((m) => [Number(m[1]), Number(m[2])]));
    const want = Object.fromEntries(SAMPLE_ROWS.flatMap((row, i) => (row.lifted ? [[i, 34 + i * 3]] : [])));
    expect(lifts).toEqual(want);
    expect(css).toContain('translateZ(clamp(0.45px * var(--hf-lift, 0), var(--hf-rh, 41px) * var(--hf-lift, 0) / 38, 1px * var(--hf-lift, 0)))');
    const pose = read('motion/filmPose.ts');
    expect(pose).toContain('(34 + i * 3) * depth');
    expect(read('motion/measure.ts')).toContain('depth: clamp(rowH / 38, 0.45, 1)');
  });

  it('gives a lifted row the same shadow on the plain page as in the film', () => {
    const shadow = /'box-shadow',\s*lifted\s*\?\s*`(-?\d+px \d+px \d+px -?\d+px) rgb\((\d+ \d+ \d+) \/ \$\{n\(([\d.]+) \* pose\.lift\)\}\)`/.exec(read('motion/film.ts'));
    expect(shadow).not.toBeNull();
    const [, offsets, colour, strength] = shadow!;
    expect(css).toMatch(new RegExp(`\\.home-film \\.hf-row\\[data-lifted\\] \\{[^}]*box-shadow: ${offsets} rgb\\(${colour} / ${strength}\\);`));
  });

  it('looks at the stage from the distance the measuring code assumes', () => {
    const distance = /const HOP_ZOOM = (\d+) \/ \(\1 - \d+\);/.exec(read('motion/measure.ts'))?.[1];
    expect(distance).toBeDefined();
    expect(css).toContain(`perspective: ${distance}px;`);
  });
});
