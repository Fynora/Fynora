import { describe, expect, it } from 'vitest';
import { BAR_LANDING, HELD_ROW, SAMPLE_ROWS, TOTALS } from '../sampleMonth';
import { filmPose, type FilmLayout, type FilmPose } from './filmPose';
import { FILM } from './timeline';

/** A wide screen, 1440x860. */
function layout(): FilmLayout {
  return {
    oneColumn: false, compact: false,
    stageW: 1440, stageH: 860, W: 1240, L: 100,
    sheetW: 600, sheetH: 632, rowH: 41, headH: 92,
    rest: { sheetH: 632, rowH: 41, headH: 92 },
    hero: { x: 1010, y: 470, s: 1.05 }, check: { x: 1040, y: 430 },
    barY: 430, barH: 172, hop: 140, nameShift: 60, depth: 1,
  };
}

/** A phone, 390x800, one column. */
function phone(): FilmLayout {
  return {
    oneColumn: true, compact: false,
    stageW: 390, stageH: 800, W: 350, L: 20,
    sheetW: 350, sheetH: 478, rowH: 34, headH: 70,
    rest: { sheetH: 478, rowH: 34, headH: 70 },
    hero: { x: 195, y: 520, s: 1 }, check: { x: 195, y: 440 },
    barY: 300, barH: 120, hop: 60, nameShift: 40, depth: 1,
  };
}

/** A short phone, 360x640: the statement has to be shorter than the plain page's to fit. */
function shortPhone(): FilmLayout {
  return {
    ...phone(),
    stageW: 360, stageH: 640, W: 320, sheetW: 320,
    sheetH: 336, rowH: 21, headH: 54,
    rest: { sheetH: 514, rowH: 34, headH: 70 },
    hero: { x: 180, y: 791, s: 1 }, check: { x: 180, y: 460 },
  };
}

const near = (got: number[], want: number[]) => got.forEach((g, i) => expect(g).toBeCloseTo(want[i], 9));

/** Every number in a pose, with the path to it. */
function numbers(value: unknown, path = 'pose'): [string, number][] {
  if (typeof value === 'number') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => numbers(v, `${path}[${i}]`));
  if (value && typeof value === 'object') return Object.entries(value).flatMap(([k, v]) => numbers(v, `${path}.${k}`));
  return [];
}

describe('filmPose', () => {
  it('starts as the hero: tilted statement, full headline, nothing read', () => {
    const p = filmPose(0, layout());
    near([p.sheet.rotX, p.sheet.rotY, p.sheet.rotZ], [50, 0, -26]);
    expect(p.scenes.hero.opacity).toBe(1);
    expect([p.rowsRead, p.sorted, p.step]).toEqual([0, 0, 0]);
    expect(p.balance).toBe(42180);
    expect(p.keptShown).toBe(TOTALS.moneyIn);
    expect(p.sheet.scale).toBeCloseTo(1.05, 9);
    // The statement's middle is where the layout puts it for the hero.
    near([p.sheet.x + 300, p.sheet.y + 316], [1010, 470]);
  });

  it('is flat by 0.95 and stays flat', () => {
    for (const u of [0.95, 1.5, 3, 4.35]) {
      const s = filmPose(u, layout()).sheet;
      near([s.rotX, s.rotY, s.rotZ, s.scale], [0, 0, 0, 1]);
      near([s.x + 300, s.y + 316], [1040, 430]);
    }
  });

  it('never tilts the statement in one column', () => {
    for (let u = 0; u <= 4.35; u += 0.05) {
      const s = filmPose(u, phone(), { x: 1, y: -1 }).sheet;
      near([s.rotX, s.rotY, s.rotZ, s.scale], [0, 0, 0, 1]);
    }
  });

  it('holds one line back at 6 of 12 with the balance so far', () => {
    const p = filmPose(1 + 1.05 * 0.57, layout());
    expect([p.checkState, p.held, p.rowsRead, p.balance]).toEqual([1, true, 6, 115090]);
    expect(p.rows[HELD_ROW].text).toBe(0);
    // Only the held row is blanked and only it shakes.
    p.rows.forEach((r, i) => {
      if (i !== HELD_ROW) {
        expect(r.text).toBe(1);
        expect(r.shake).toBe(0);
      }
    });
    expect(p.rows[HELD_ROW].shake).not.toBe(0);
    expect(p.alarm).toBeGreaterThan(0.9);
  });

  it('shakes nothing and raises no alarm outside the hold', () => {
    for (const u of [0, 0.5, 1.2, 1.8, 2.05, 2.5, 3.5, 4.35]) {
      const p = filmPose(u, layout());
      expect(p.held).toBe(false);
      expect(p.alarm).toBe(0);
      p.rows.forEach((r) => expect(r.shake).toBe(0));
    }
  });

  it('reads all twelve and says everything matches by the end of Check', () => {
    const p = filmPose(2.05, layout());
    expect([p.checkState, p.held, p.rowsRead, p.balance]).toEqual([2, false, 12, 93793]);
    expect(p.balance).toBe(TOTALS.closing);
    p.rows.forEach((r) => expect(r.tick).toBe(1));
    expect(p.beam.opacity).toBe(0);
  });

  it('ticks a row once it is read, top to bottom', () => {
    const p = filmPose(1 + 1.05 * 0.25, layout());
    expect(p.rowsRead).toBeGreaterThan(0);
    expect(p.rowsRead).toBeLessThan(HELD_ROW);
    p.rows.forEach((r, i) => expect(r.tick).toBe(i < p.rowsRead ? 1 : 0));
    // The light is on, and on the line being read.
    expect(p.beam.opacity).toBe(1);
    expect(p.beam.y).toBeGreaterThan(92 - 90);
    expect(p.beam.y).toBeLessThan(92 + HELD_ROW * 41 - 90);
  });

  it('keeps the rows in the statement’s order until Sort', () => {
    const l = layout();
    const p = filmPose(1.5, l);
    p.rows.forEach((r, i) => {
      expect(r.y).toBeCloseTo(l.headH + i * l.rowH, 9);
      expect([r.w, r.h, r.toPart]).toEqual([l.sheetW, l.rowH, 0]);
    });
  });

  it('sorts twelve payments into eleven categories by the end of Sort', () => {
    const p = filmPose(2.92, layout());
    expect([p.sorted, p.categories]).toEqual([12, 11]);
    p.rows.forEach((r) => {
      expect(r.tag).toBe(1);
      expect(r.dateBalance).toBe(0);
      expect(r.tick).toBe(0);
      expect(r.nameShift).toBe(-60);
    });
  });

  it('regroups the rows: payments by category, largest first, then the money that came in', () => {
    const l = layout();
    const p = filmPose(2.95, l);
    BAR_LANDING.forEach((b, place) => expect(p.rows[b.row].y).toBeCloseTo(l.headH + place * l.rowH, 9));
    expect(p.rows[0].y).toBeCloseTo(l.headH + 10 * l.rowH, 9);
    expect(p.rows[11].y).toBeCloseTo(l.headH + 11 * l.rowH, 9);
    // Every place is taken once.
    expect(new Set(p.rows.map((r) => Math.round((r.y - l.headH) / l.rowH))).size).toBe(12);
    p.rows.forEach((r) => {
      expect(r.x).toBeCloseTo(0, 9);
      expect(r.hop).toBeCloseTo(0, 9);
    });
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
      expect(r.rotX).toBeCloseTo(0, 9);
      expect(r.text).toBe(0);
    });
    expect(p.keptShown).toBe(51613);
  });

  it('lays the money that came in over the part of the bar that was kept', () => {
    const l = layout(), p = filmPose(4.1, l);
    const from = l.L + (TOTALS.spent / TOTALS.moneyIn) * l.W + 2;
    for (const i of [0, 11]) {
      const r = p.rows[i];
      expect(SAMPLE_ROWS[i].amount).toBeGreaterThan(0);
      expect(r.x + p.sheet.x).toBeCloseTo(from, 3);
      expect(r.x + p.sheet.x + r.w).toBeCloseTo(l.L + l.W, 3);
      expect(r.y + p.sheet.y).toBeCloseTo(l.barY, 3);
      expect([r.toPart, r.part]).toEqual([1, 5]);
    }
    expect(p.paper).toBe(0);
  });

  it('fills the bar from left to right with no part over another', () => {
    const l = layout(), p = filmPose(4.35, l);
    const parts = BAR_LANDING.map((b) => p.rows[b.row]);
    parts.forEach((r, i) => {
      if (i > 0) expect(r.x).toBeGreaterThanOrEqual(parts[i - 1].x + parts[i - 1].w);
    });
    const last = parts[parts.length - 1];
    expect(p.rows[0].x).toBeGreaterThanOrEqual(last.x + last.w);
  });

  it('shows labels and lets the bar be pressed at the end', () => {
    expect(filmPose(4.02, layout()).labels).toBe(0);
    expect(filmPose(4.27, layout()).labels).toBe(1);
    expect(filmPose(4.04, layout()).barPressable).toBe(false);
    expect(filmPose(4.06, layout()).barPressable).toBe(true);
  });

  it('shows one set of words at a time, and the rail from the first scroll on', () => {
    expect(filmPose(0, layout()).scenes).toMatchObject({ hero: { opacity: 1 }, check: { opacity: 0 }, sort: { opacity: 0 }, see: { opacity: 0 }, rail: { opacity: 0 } });
    expect(filmPose(1.5, layout()).scenes).toMatchObject({ hero: { opacity: 0 }, check: { opacity: 1 }, sort: { opacity: 0 }, see: { opacity: 0 }, rail: { opacity: 1 } });
    expect(filmPose(2.7, layout()).scenes).toMatchObject({ hero: { opacity: 0 }, check: { opacity: 0 }, sort: { opacity: 1 }, see: { opacity: 0 } });
    expect(filmPose(4, layout()).scenes).toMatchObject({ hero: { opacity: 0 }, check: { opacity: 0 }, sort: { opacity: 0 }, see: { opacity: 1 } });
    // Words in place are not moved.
    expect(filmPose(1.5, layout()).scenes.check).toEqual({ opacity: 1, x: 0, y: 0, z: 0 });
  });

  // The foot row holds Skip (and, beside the words, the rail). Beside the words its room is under
  // the words, where nothing else ever is, so it comes as soon as the headline goes.
  it('brings the foot row in with the rail on a wide screen', () => {
    for (const u of [0, 0.2, 0.35, 0.5, 1.5, 4.35]) expect(filmPose(u, layout()).scenes.foot).toEqual(filmPose(u, layout()).scenes.rail);
    expect(filmPose(0, layout()).scenes.foot.opacity).toBe(0);
    expect(filmPose(0.5, layout()).scenes.foot).toEqual({ opacity: 1, x: 0, y: 0, z: 0 });
  });

  // Where the statement takes the foot of the screen, the room for Skip is under the statement
  // once it lies flat. Until then the statement is on its way through that corner.
  it('holds the foot row back until the statement lies flat, in one column and on a short wide screen', () => {
    const shortWide: FilmLayout = { ...layout(), compact: true };
    for (const small of [phone(), shortPhone(), shortWide]) {
      for (const u of [0, 0.5, 0.9, FILM.flatten[1]]) expect(filmPose(u, small).scenes.foot.opacity).toBe(0);
      expect(filmPose(FILM.check[0], small).scenes.foot).toEqual({ opacity: 1, x: 0, y: 0, z: 0 });
      expect(filmPose(FILM.end, small).scenes.foot.opacity).toBe(1);
      const way = [0.95, 0.96, 0.97, 0.98, 0.99, 1].map((u) => filmPose(u, small).scenes.foot.opacity);
      way.slice(1).forEach((o, i) => expect(o).toBeGreaterThan(way[i]));
      // The row stands at the very foot of the screen there. It only becomes clear; it does not
      // rise into place, which would start it under the screen's edge.
      for (const u of [0, 0.95, 0.97, 0.99, 1, 2]) expect(filmPose(u, small).scenes.foot.y).toBe(0);
    }
    // Beside the words on a wide screen it has room under it, and rises with the rail.
    expect(filmPose(0.35, layout()).scenes.foot.y).toBeGreaterThan(0);
  });

  it('fills the rail part by part and names the part the film is in', () => {
    expect(filmPose(0.5, layout()).railFill).toEqual([0.5, 0, 0, 0]);
    expect(filmPose(4.35, layout()).railFill).toEqual([1, 1, 1, 1]);
    const steps = [0.5, 0.98, 1, 1.5, 2.12, 2.9, 3, 4.35].map((u) => filmPose(u, layout()).step);
    expect(steps).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);
    FILM.jumpTo.forEach((u, i) => expect(filmPose(u, layout()).step).toBe(i));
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
    expect(filmPose(Number.NaN, layout())).toEqual(filmPose(0, layout()));
  });

  it('gives a finite number for everything, in both layouts, all the way through', () => {
    for (const make of [layout, phone]) {
      for (let u = 0; u <= 4.36; u += 0.007) {
        const p = filmPose(u, make(), { x: 0.6, y: -0.4 });
        expect(p.rows).toHaveLength(12);
        for (const [path, n] of numbers(p)) expect(Number.isFinite(n), `${path} at ${u}`).toBe(true);
      }
    }
  });

  it('keeps every opacity between 0 and 1', () => {
    const shown = (p: FilmPose) => [
      p.paper, p.labels, p.beam.opacity, p.glint.opacity, p.lift,
      ...Object.values(p.scenes).map((s) => s.opacity),
      ...p.rows.flatMap((r) => [r.text, r.tick, r.tag, r.dateBalance, r.toPart]),
    ];
    for (const make of [layout, phone]) {
      for (let u = 0; u <= 4.35; u += 0.013) {
        for (const o of shown(filmPose(u, make()))) {
          expect(o).toBeGreaterThanOrEqual(0);
          expect(o).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('leans the statement to the pointer only while it is tilted', () => {
    const still = filmPose(0, layout());
    const leaning = filmPose(0, layout(), { x: 1, y: 1 });
    expect(leaning.sheet.rotX - still.sheet.rotX).toBeCloseTo(4, 9);
    expect(leaning.sheet.rotY - still.sheet.rotY).toBeCloseTo(4, 9);
    // Flat, the statement no longer leans forward; it still turns a little until the bar is built.
    expect(filmPose(2, layout(), { x: 1, y: 1 }).sheet.rotX).toBeCloseTo(0, 9);
    expect(filmPose(4.1, layout(), { x: 1, y: 1 }).sheet).toEqual(filmPose(4.1, layout()).sheet);
  });

  it('lifts four rows off the statement at the start and sets them down as it flattens', () => {
    const p = filmPose(0, layout());
    expect(p.lift).toBe(1);
    p.rows.forEach((r, i) => {
      if (SAMPLE_ROWS[i].lifted) expect(r.z).toBeGreaterThan(30);
      else expect(r.z).toBe(1);
    });
    expect(filmPose(0.95, layout()).lift).toBe(0);
    // In one column the statement lies flat, as the plain page has it, and no row is lifted.
    filmPose(0, phone()).rows.forEach((r) => expect(r.z).toBe(1));
    expect(filmPose(0, phone()).lift).toBe(0);
  });

  it('throws the rows open in depth on the way to flat, and not at all in one column', () => {
    const wide = filmPose(0.475, layout());
    expect(wide.rows[11].z - wide.rows[0].z).toBeGreaterThan(500);
    expect(wide.paperZ).toBeLessThan(-400);
    const one = filmPose(0.475, phone());
    expect(one.paperZ).toBe(0);
    // In one column the rows part sideways instead, odd rows one way and even the other.
    expect(one.rows[1].x).toBeGreaterThan(0);
    expect(one.rows[2].x).toBeLessThan(0);
    wide.rows.forEach((r) => expect(r.x).toBe(0));
  });

  it('starts a phone’s statement exactly as the plain page has it', () => {
    const l = shortPhone();
    const p = filmPose(0, l);
    expect(p.fit).toBe(0);
    expect([p.sheetH, p.rowH]).toEqual([l.rest.sheetH, l.rest.rowH]);
    p.rows.forEach((r, i) => {
      expect(r.y).toBeCloseTo(l.rest.headH + i * l.rest.rowH, 9);
      expect(r.h).toBe(l.rest.rowH);
    });
    // Its top edge is where the first screen put it, whatever its height is on the way.
    expect(p.sheet.y).toBeCloseTo(l.hero.y - l.sheetH / 2, 9);
  });

  it('fits a phone’s statement to the screen by the time it lies flat, and keeps it so', () => {
    const l = shortPhone();
    for (const u of [0.95, 1.5, 2.5, 2.92]) {
      const p = filmPose(u, l);
      expect(p.fit).toBe(1);
      expect([p.sheetH, p.rowH]).toEqual([l.sheetH, l.rowH]);
    }
    filmPose(0.95, l).rows.forEach((r, i) => {
      expect(r.y).toBeCloseTo(l.headH + i * l.rowH, 9);
      expect(r.h).toBe(l.rowH);
    });
    // The light reads down the fitted rows.
    expect(filmPose(1 + 1.05 * 0.999, l).beam.y).toBeCloseTo(l.headH + 12 * l.rowH - 90, 0);
  });

  // On a short phone the first screen is all words and the statement starts under its foot.
  // Measured before this rule, at 320x480: the headline had gone and 28px of statement showed.
  describe('a statement that starts under the foot of the first screen', () => {
    /** The sizes measured on the page at 320x480 and 360x560. */
    const tiny = (): FilmLayout => ({
      ...shortPhone(),
      stageW: 320, stageH: 480, W: 280, sheetW: 280,
      sheetH: 242, rowH: 14, headH: 46,
      hero: { x: 160, y: 714, s: 1 }, check: { x: 160, y: 347 },
    });
    const small = (): FilmLayout => ({
      ...shortPhone(),
      stageH: 560, sheetH: 259, rowH: 15, headH: 50,
      hero: { x: 180, y: 716.5, s: 1 }, check: { x: 180, y: 418.5 },
    });
    const onScreen = (l: FilmLayout, u: number) => l.stageH - filmPose(u, l).sheet.y;

    it('has taken a quarter of the screen by the time the headline has gone', () => {
      for (const l of [tiny(), small(), shortPhone()]) {
        expect(onScreen(l, FILM.headlineLeaves[1])).toBeGreaterThanOrEqual(l.stageH / 4 - 1e-6);
      }
    });

    it('still starts where the plain page has it and ends in its place', () => {
      for (const l of [tiny(), small()]) {
        expect(filmPose(0, l).sheet.y).toBeCloseTo(l.hero.y - l.sheetH / 2, 9);
        for (const u of [0.95, 1.5, 3]) expect(filmPose(u, l).sheet.y).toBeCloseTo(l.check.y - l.sheetH / 2, 9);
      }
    });

    it('comes up steadily, never back down, and without a jump', () => {
      for (const l of [tiny(), small()]) {
        let prev = filmPose(0, l).sheet.y;
        for (let u = 0.005; u <= 1; u += 0.005) {
          const y = filmPose(u, l).sheet.y;
          expect(y).toBeLessThanOrEqual(prev + 1e-9);
          expect(prev - y).toBeLessThan(l.stageH * 0.02);
          prev = y;
        }
      }
    });

    it('is not hurried where it already shows on the first screen', () => {
      const l = phone();
      const own = (u: number) => {
        const a = Math.min(1, u / FILM.flatten[1]);
        return l.hero.y + (l.check.y - l.hero.y) * (a * a * (3 - 2 * a)) - l.sheetH / 2;
      };
      for (const u of [0.2, 0.42, 0.5, 0.8]) expect(filmPose(u, l).sheet.y).toBeCloseTo(own(u), 9);
    });
  });

  it('shrinks a phone’s statement steadily on the way, never back and forth', () => {
    const l = shortPhone();
    let prev = filmPose(0, l);
    for (let u = 0.01; u <= 0.96; u += 0.01) {
      const p = filmPose(u, l);
      expect(p.fit).toBeGreaterThanOrEqual(prev.fit);
      expect(p.rowH).toBeLessThanOrEqual(prev.rowH);
      expect(p.sheetH).toBeLessThanOrEqual(prev.sheetH);
      expect(prev.rowH - p.rowH).toBeLessThan(0.5);
      prev = p;
    }
  });

  it('never refits a statement that sits beside the words on a wide screen', () => {
    const l = { ...layout(), rest: { sheetH: 700, rowH: 50, headH: 100 } };
    for (const u of [0, 0.4, 0.95, 3]) {
      const p = filmPose(u, l);
      expect(p.fit).toBe(1);
      expect([p.sheetH, p.rowH]).toEqual([l.sheetH, l.rowH]);
    }
    filmPose(0, l).rows.forEach((r, i) => expect(r.y).toBeCloseTo(l.headH + i * l.rowH, 9));
  });

  // A short wide screen: the statement keeps its size (the plain page's is the fitted one), but
  // its type may have to shrink, and that too starts from the plain page's.
  it('starts a short wide screen from the plain page as well, with nothing to resize', () => {
    const l = { ...layout(), compact: true, sheetH: 248, rowH: 14, headH: 52, rest: { sheetH: 248, rowH: 14, headH: 52 } };
    expect(filmPose(0, l).fit).toBe(0);
    expect(filmPose(0.95, l).fit).toBe(1);
    for (const u of [0, 0.4, 0.95]) expect([filmPose(u, l).sheetH, filmPose(u, l).rowH]).toEqual([248, 14]);
  });

  it('scales depth with the layout’s depth', () => {
    const shallow = { ...layout(), depth: 0.5 };
    expect(filmPose(0.475, shallow).paperZ).toBeCloseTo(filmPose(0.475, layout()).paperZ / 2, 9);
  });

  // A phone lets the page be pulled past its top, and the film is still drawn while the visitor
  // reads the rest of the page under it.
  it('holds its first picture above the film and its last one below it', () => {
    for (const make of [layout, phone, shortPhone]) {
      for (const u of [-3, -0.4, -0.001]) expect(filmPose(u, make()), `at ${u}`).toEqual(filmPose(0, make()));
      for (const u of [4.36, 5, 40]) {
        const p = filmPose(u, make());
        for (const [path, n] of numbers(p)) expect(Number.isFinite(n), `${path} at ${u}`).toBe(true);
        expect(p.scenes, `at ${u}`).toEqual(filmPose(FILM.end, make()).scenes);
        expect(p.rows, `at ${u}`).toEqual(filmPose(FILM.end, make()).rows);
      }
    }
  });

  it('has a step’s words whole at the place a visitor who was reading that step is put', () => {
    for (const make of [layout, phone, shortPhone]) {
      const at = (step: 1 | 2 | 3) => filmPose(FILM.readFrom[step], make()).scenes;
      expect(at(1).check.opacity).toBe(1);
      expect(at(2).sort.opacity).toBe(1);
      expect(at(3).see.opacity).toBe(1);
      // ...and nothing of the step before is still fading under them.
      expect(at(2).check.opacity).toBe(0);
      expect(at(3).sort.opacity).toBe(0);
    }
    expect(filmPose(FILM.readFrom[1], layout()).step).toBe(1);
    expect(filmPose(FILM.readFrom[2], layout()).step).toBe(2);
    expect(filmPose(FILM.readFrom[3], layout()).step).toBe(3);
  });
});
