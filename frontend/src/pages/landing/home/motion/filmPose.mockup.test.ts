import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BAR_LANDING } from '../sampleMonth';
import { filmPose, type FilmLayout } from './filmPose';

/**
 * filmPose against the approved mock-up, without a browser.
 *
 * e2e/home/fixtures/mockup-poses.json holds the boxes the mock-up drew for the statement and its
 * twelve rows (recorded in Chromium; e2e/home/mockup.spec.ts compares the real page with it in a
 * browser). At the moments where the statement lies flat and no row is in the air, a row's box
 * is its place from filmPose seen through the stage's perspective, which is a short sum. So
 * those moments can be checked here, to a few hundredths of a pixel.
 *
 * The layout is taken from the recording itself (the statement's box, one row's box, the bar's
 * ends), so what is tested is everything else: the order after sorting, where and how wide each
 * payment lands, the gaps, the money that came in, and how deep each row sits.
 */
interface Recorded {
  size: [number, number];
  /** The moment asked for, in screens; `y` is the whole pixel the page was scrolled to for it. */
  u: number;
  y: number;
  screen: number;
  sheet: [number, number, number, number];
  rows: [number, number, number, number][];
}

const recorded = JSON.parse(readFileSync('../e2e/home/fixtures/mockup-poses.json', 'utf8')) as Recorded[];

// The stage's perspective (home.css and the mock-up): 1700px, seen from the middle of the screen.
const DISTANCE = 1700;
const WIDE = ['1440x860', '1280x720', '1024x768'];
const FLAT_AND_STILL = [2.05, 2.92, 4.1, 4.35];

const at = (size: string, u: number): Recorded => {
  const found = recorded.find((r) => r.size.join('x') === size && r.u === u);
  if (!found) throw new Error(`no recording for ${size} at ${u}`);
  return found;
};

describe('filmPose against the mock-up’s recorded boxes', () => {
  it('has the recording to compare with', () => {
    expect(recorded).toHaveLength(70);
    expect(new Set(recorded.map((r) => r.size.join('x'))).size).toBe(7);
    for (const r of recorded) expect(r.rows).toHaveLength(12);
  });

  describe.each(WIDE)('%s', (size) => {
    const read = at(size, 2.05);
    const landed = at(size, 4.35);
    const [width] = read.size;
    const eye = { x: width / 2, y: read.screen / 2 };
    const grow = (z: number) => DISTANCE / (DISTANCE - z);
    /** A length or a place as it was before the perspective, for something `z` px towards the eye. */
    const back = (seen: number, middle: number, z: number) => middle + (seen - middle) / grow(z);

    // The layout, from the recording: rows lie 1px off the statement, landed payments 2px, and the
    // first row (money in) 0.4px.
    const [sheetX, sheetY, sheetW, sheetH] = read.sheet;
    const first = BAR_LANDING[0].row;
    // From the distance between the first row and the last, not from one row's height. Seen
    // at 1280x720: taken from one row's recorded height, the eleventh row came out 0.15px
    // from where the mock-up drew it; taken from the distance, every row is within 0.05px.
    const rowH = (back(read.rows[11][1], eye.y, 1) - back(read.rows[0][1], eye.y, 1)) / 11;
    const headH = back(read.rows[0][1], eye.y, 1) - sheetY;
    const layout: FilmLayout = {
      oneColumn: false, compact: false,
      stageW: width, stageH: read.screen,
      sheetW, sheetH,
      rowH,
      headH,
      rest: { sheetH, rowH, headH },
      L: back(landed.rows[first][0], eye.x, 2),
      W: back(landed.rows[0][0] + landed.rows[0][2], eye.x, 0.4) - back(landed.rows[first][0], eye.x, 2),
      barY: back(landed.rows[first][1], eye.y, 2),
      barH: landed.rows[first][3] / grow(2),
      hero: { x: 0, y: 0, s: 1 },
      check: { x: sheetX + sheetW / 2, y: sheetY + sheetH / 2 },
      hop: 100, nameShift: 50, depth: 1,
    };

    it('reads a sensible layout out of the recording', () => {
      expect(layout.rowH).toBeGreaterThan(20);
      expect(layout.headH).toBeGreaterThan(40);
      expect(layout.W).toBeGreaterThan(width * 0.6);
      expect(layout.L).toBeGreaterThan(0);
    });

    it.each(FLAT_AND_STILL)('draws every row where the mock-up did at %s', (u) => {
      const want = at(size, u);
      // The moment the page was really at: the recording scrolls to a whole pixel.
      const pose = filmPose(want.y / want.screen, layout);
      expect(Math.abs(pose.sheet.x - want.sheet[0])).toBeLessThan(0.02);
      expect(Math.abs(pose.sheet.y - want.sheet[1])).toBeLessThan(0.02);
      pose.rows.forEach((row, i) => {
        const k = grow(row.z);
        const drawn = [
          eye.x + (pose.sheet.x + row.x - eye.x) * k,
          eye.y + (pose.sheet.y + row.y - eye.y) * k,
          row.w * k,
          row.h * k,
        ];
        drawn.forEach((n, side) => expect(Math.abs(n - want.rows[i][side]), `row ${i}, ${'xywh'[side]}: ${n} against ${want.rows[i][side]}`).toBeLessThan(0.05));
      });
    });
  });
});
