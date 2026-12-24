import { BAR_LANDING, HELD_ROW, OPENING_BALANCE, PART_OF_ROW, SAMPLE_ROWS, TOTALS } from '../sampleMonth';
import { CHECK, FILM, easeOut, seg, smooth } from './timeline';

/**
 * Where everything in the film is at one moment, as plain numbers.
 *
 * `filmPose(u, layout)` is the approved mock-up's film, as a function with no side effects: the
 * same `u` and layout always give the same answer, so it can be tested without a browser. The
 * code that draws (film.ts) only writes these numbers to the page.
 *
 * Left out on purpose: the entrance played when the mock-up loaded (the plain page is the
 * film's first frame), everything for reduced motion (reduced motion is the plain page), and
 * the slow drift of the lifted rows over time (a pose depends on scroll alone).
 */

/** What the film is drawn into, measured from the page. Lengths are px of the stage. */
export interface FilmLayout {
  oneColumn: boolean;
  compact: boolean;
  stageW: number;
  stageH: number;
  /** Width of the content column, and its left edge on the stage. */
  W: number;
  L: number;
  sheetW: number;
  sheetH: number;
  rowH: number;
  /** Height of the statement's head, above its first row. */
  headH: number;
  /**
   * The statement as the plain page draws it. In one column the film starts from these and
   * arrives at the three above as the statement comes to lie flat, so that switching the film on
   * changes nothing on the first screen. Beside the words the two are the same.
   */
  rest: { sheetH: number; rowH: number; headH: number };
  /**
   * Where the plain page's layout has the statement (on the stage), the box its rows are in (on
   * the statement), and each row (in that box), before any transform. Given only beside the
   * words. The drawing code leaves each of them there and adds only the film's movement, because
   * a browser counts a thing whose place in the layout changes as having moved, even when a
   * tilt put on it in the same frame leaves it exactly where it was (see film.ts).
   */
  anchor?: { x: number; y: number; rowsY: number; rows: number[] };
  /** The middle of the statement on the first screen, and its scale there. */
  hero: { x: number; y: number; s: number };
  /** The middle of the statement once it lies flat. */
  check: { x: number; y: number };
  /** Top and height of the bar on the stage. */
  barY: number;
  barH: number;
  /** How far a row may swing sideways while it changes place. */
  hop: number;
  /** How far a row's name and amount move left to make room for its category. */
  nameShift: number;
  /** A factor on every distance towards or away from the viewer. */
  depth: number;
}

export interface Box {
  opacity: number;
  x: number;
  y: number;
  z: number;
}

export interface RowPose {
  /** From the statement's top-left corner. The drawing code adds `shake` to `x`. */
  x: number;
  y: number;
  z: number;
  rotX: number;
  w: number;
  h: number;
  /** 0..1 on the way to the colour of bar part `part`. */
  toPart: number;
  part: number;
  /** Opacities. */
  text: number;
  tick: number;
  tag: number;
  dateBalance: number;
  /** Sideways move of the name and the amount, in px (negative is left). */
  nameShift: number;
  /** Sideways tremble of the held row, in px. */
  shake: number;
  /** 0..1..0 while the row is in the air changing place; the drawing code shades it by this. */
  hop: number;
}

export interface FilmPose {
  /** `x`, `y`: the statement's top-left corner on the stage. Rotations in degrees. */
  sheet: { x: number; y: number; scale: number; rotX: number; rotY: number; rotZ: number };
  /**
   * How far the statement has come from the plain page's size to the size that fits this screen:
   * 0 on the first screen, 1 once it lies flat. Always 1 on a wide screen, where the plain page's
   * statement is the fitted one.
   * `sheetH` and `rowH` are its height and the height of one row at this moment.
   */
  fit: number;
  sheetH: number;
  rowH: number;
  /** Opacity of the paper behind the rows, and how far it is pushed back. */
  paper: number;
  paperZ: number;
  /** `foot` is the row at the foot of the stage: Skip and, beside the words, the rail. */
  scenes: { hero: Box; check: Box; sort: Box; see: Box; rail: Box; foot: Box };
  /** 0 reading, 1 one line held back, 2 everything matches. */
  checkState: 0 | 1 | 2;
  held: boolean;
  /** 0..1..0 over the time a line is held. */
  alarm: number;
  rowsRead: number;
  balance: number;
  sorted: number;
  categories: number;
  /** The rupees the closing sentence says were kept: counts down as payments land. */
  keptShown: number;
  /** 1..0: how far the four lifted rows stand off the statement. Always 0 in one column. */
  lift: number;
  rows: RowPose[];
  labels: number;
  barPressable: boolean;
  railFill: [number, number, number, number];
  step: 0 | 1 | 2 | 3;
  /** The reading light: `y` from the statement's top edge. */
  beam: { y: number; opacity: number };
  /** The shine across the finished bar: `x` in percent of its own width. */
  glint: { opacity: number; x: number };
}

// When the words of each part come and go, in the same screens-scrolled as FILM.
const WORDS = {
  checkIn: [0.72, 1], checkOut: [2.06, 2.2],
  sortIn: [2.16, 2.42], sortOut: [2.96, 3.1],
  seeIn: [3.12, 3.42],
  rail: [0.2, 0.5],
  glint: [3.95, 4.3],
} as const;

/** How many px the reading light (`FilmPose.beam.y`) sits above the line it reads. */
export const BEAM_ABOVE = 90;

const mix = (a: number, b: number, p: number): number => a + (b - a) * p;
/** `-0` is a different number from `0` to a test, and means nothing here. */
/** In one column: the share of the screen's height the statement has taken, at least, once the headline has gone. */
const SEEN_ONCE_HEADLINE_GONE = 0.25;
/** `smooth` the other way round: how far along it is when it has reached `r`. */
const unsmooth = (r: number): number => 0.5 - Math.sin(Math.asin(1 - 2 * r) / 3);

const box = (opacity: number, x: number, y: number, z: number): Box => ({ opacity: opacity + 0, x: x + 0, y: y + 0, z: z + 0 });

const ROWS = SAMPLE_ROWS.length;
const PAYMENTS = BAR_LANDING.length;

/**
 * For each row: its place in the bar's landing order (-1 for money that came in), and its place
 * in the statement once the rows are regrouped: payments in landing order, then the money in.
 */
const LANDING_OF_ROW: readonly number[] = SAMPLE_ROWS.map((_, row) => BAR_LANDING.findIndex((b) => b.row === row));
const CREDIT_ROWS: readonly number[] = LANDING_OF_ROW.flatMap((landing, row) => (landing < 0 ? [row] : []));
const REGROUPED_PLACE: readonly number[] = LANDING_OF_ROW.map((landing, row) => (landing < 0 ? PAYMENTS + CREDIT_ROWS.indexOf(row) : landing));

/**
 * How loud the alarm of the held row is at a moment of the film: nothing until the check stops
 * at that row, whole half-way through the wait, nothing again as the check reads on. The
 * background canvas reddens by the same amount (silk.ts).
 */
export function alarmAt(uRaw: number): number {
  const u = uRaw > 0 ? Math.min(uRaw, FILM.end) : 0;
  const s = seg(u, FILM.check[0], FILM.check[1]);
  return s > CHECK.heldFrom && s < CHECK.heldTo ? Math.sin(Math.PI * seg(s, CHECK.heldFrom, CHECK.heldTo)) : 0;
}

export function filmPose(uRaw: number, layout: FilmLayout, pointer?: { x: number; y: number }): FilmPose {
  const u = uRaw > 0 ? Math.min(uRaw, FILM.end) : 0;
  const { oneColumn: one, W, L, sheetW, sheetH, hero, check, barY, barH, depth } = layout;
  const tx = one ? 0 : (pointer?.x ?? 0);
  const ty = one ? 0 : (pointer?.y ?? 0);

  const a = seg(u, FILM.flatten[0], FILM.flatten[1]);
  const p = smooth(a);
  // Where the statement has to be fitted to the screen (one column, and a short wide screen) it
  // starts as the plain page has it and is fitted by the time it lies flat. From here on `rowH`
  // and `headH` are its sizes at this moment. (On a short wide screen only its type is fitted:
  // the two sets of sizes are the same.)
  const fit = one || layout.compact ? p : 1;
  const rowH = fit === 1 ? layout.rowH : mix(layout.rest.rowH, layout.rowH, fit);
  const headH = fit === 1 ? layout.headH : mix(layout.rest.headH, layout.headH, fit);
  const s = seg(u, FILM.check[0], FILM.check[1]);
  const g = seg(u, FILM.sort[0], FILM.sort[1]);
  const m = seg(u, FILM.see[0], FILM.see[1]);
  // Rises and falls once while the statement goes from tilted to flat.
  const burst = Math.sin(Math.PI * a);
  // Four rows stand off the tilted paper. A statement that lies flat, in one column, has none.
  const lift = one ? 0 : 1 - smooth(a * 2.2);

  // The words of each part.
  const h0 = seg(u, FILM.headlineLeaves[0], FILM.headlineLeaves[1]);
  const c1 = easeOut(seg(u, WORDS.checkIn[0], WORDS.checkIn[1]));
  const c2 = seg(u, WORDS.checkOut[0], WORDS.checkOut[1]);
  const o1 = easeOut(seg(u, WORDS.sortIn[0], WORDS.sortIn[1]));
  const o2 = seg(u, WORDS.sortOut[0], WORDS.sortOut[1]);
  const f1 = easeOut(seg(u, WORDS.seeIn[0], WORDS.seeIn[1]));
  const ro = seg(u, WORDS.rail[0], WORDS.rail[1]);
  // The foot row. On a wide screen its room is under the words, where nothing else ever is, so
  // it comes with the rail. In one column and on a short wide screen its room is under the
  // statement, and until the statement lies flat the statement is on its way through there.
  const fo = one || layout.compact ? seg(u, FILM.flatten[1], FILM.check[0]) : ro;

  // The statement: tilted, thrown open, then flat. One column never tilts or scales it.
  //
  // On a short phone the first screen is all words and the statement starts under its foot. Left
  // to the pace above, the headline would be gone with next to nothing in its place. There the
  // statement comes up sooner, just enough to have taken its share of the screen by then; one
  // that already shows on the first screen keeps its own pace.
  let rise = p;
  if (one) {
    const from = hero.y - sheetH / 2;
    const to = check.y - sheetH / 2;
    const gone = FILM.headlineLeaves[1];
    const need = from > to ? Math.min(0.9, (from - (1 - SEEN_ONCE_HEADLINE_GONE) * layout.stageH) / (from - to)) : 0;
    if (need > smooth(seg(gone, FILM.flatten[0], FILM.flatten[1]))) {
      rise = smooth(seg(u, FILM.flatten[0], FILM.flatten[0] + (gone - FILM.flatten[0]) / unsmooth(need)));
    }
  }
  const X = mix(hero.x, check.x, p) - sheetW / 2;
  const Y = mix(hero.y, check.y, rise) - sheetH / 2;
  const sheet = one
    ? { x: X, y: Y, scale: 1, rotX: 0, rotY: 0, rotZ: 0 }
    : {
        x: X,
        y: Y,
        scale: mix(hero.s, 1, p) * (1 + 0.22 * burst),
        rotX: mix(50, 0, p) + 18 * burst + ty * 4 * (1 - p),
        rotY: burst * -24 + tx * 4 * (1 - m) + 0,
        rotZ: mix(-26, 0, p) + burst * 10,
      };

  // The check: read down to the held row, wait, then read on.
  const held = s > CHECK.heldFrom && s < CHECK.heldTo;
  const afterHold = seg(s, CHECK.heldTo, CHECK.countDoneAt);
  const read =
    s < CHECK.heldFrom
      ? Math.floor((s / CHECK.heldFrom) * (HELD_ROW + 0.99))
      : s < CHECK.heldTo
        ? HELD_ROW
        : HELD_ROW + 1 + Math.floor(afterHold * (ROWS - HELD_ROW - 1 + 0.01));
  const rowsRead = Math.min(ROWS, read);
  const lightAt = s < CHECK.heldFrom ? (s / CHECK.heldFrom) * (HELD_ROW + 0.5) : s < CHECK.heldTo ? HELD_ROW + 0.5 : mix(HELD_ROW + 0.5, ROWS, afterHold);
  const lightOn = s > 0 && s < 1 ? Math.min(1, s * 14, (1 - s) * 14) : 0;
  const alarm = alarmAt(u);
  const checkState = held ? 1 : s >= CHECK.matchedFrom ? 2 : 0;

  // The rows: in the statement, thrown open, tagged and regrouped, then into the bar.
  let landed = 0;
  let sorted = 0;
  const seen = new Set<string>();
  const spentShare = TOTALS.spent / TOTALS.moneyIn;

  const rows = SAMPLE_ROWS.map((row, i): RowPose => {
    const place = REGROUPED_PLACE[i];
    const far = place - i;
    const tagged = easeOut(seg(g, 0.03 + i * 0.032, 0.15 + i * 0.032));
    const moving = seg(g, 0.5 + place * 0.014, 0.84 + place * 0.014);
    const hop = Math.sin(Math.PI * moving);
    if (tagged > 0.5) {
      sorted += 1;
      seen.add(row.category);
    }

    let x =
      (one ? (i % 2 ? 1 : -1) * burst * layout.stageW * 0.16 : 0) +
      hop * Math.sign(far) * Math.min(layout.hop, Math.abs(far) * layout.hop * (one ? 0.3 : 0.2143));
    let y = headH + mix(i, place, smooth(moving)) * rowH;
    let z =
      1 +
      (row.lifted ? lift * (34 + i * 3) * depth : 0) +
      (one ? 0 : burst * (i - 5.5) * 88 * depth) +
      hop * (one ? 20 : 22 + Math.abs(far) * 15);
    let rotX = 0;
    let w = sheetW;
    let h = rowH;
    let text = 1;
    let toPart = 0;
    let shake = 0;

    if (held && i === HELD_ROW) {
      z += one ? 0 : 26;
      shake = Math.sin(s * 260) * 5 * alarm;
    }

    if (m > 0) {
      // The bar's place, seen from the statement's corner.
      const barX = L - X;
      const barTop = barY - Y;
      const landing = LANDING_OF_ROW[i];
      if (landing < 0) {
        // Money that came in: first across the whole bar, then drawn back to the part kept.
        toPart = easeOut(seg(m, 0, 0.2));
        const drawnBack = smooth(seg(m, 0.8, 1));
        const spentW = spentShare * W + 2;
        x = mix(x, barX + drawnBack * spentW, toPart);
        y = mix(y, barTop, toPart);
        w = mix(sheetW, W - drawnBack * spentW, toPart);
        h = mix(rowH, barH, toPart);
        z = mix(1, i === CREDIT_ROWS[0] ? 0.4 : 0.2, toPart);
      } else {
        const slot = BAR_LANDING[landing];
        const t = seg(m, 0.13 + landing * 0.065, 0.38 + landing * 0.065);
        toPart = smooth(t);
        const arc = Math.sin(Math.PI * t);
        x = mix(x, barX + slot.x * W, toPart);
        y = mix(y, barTop, toPart);
        w = mix(sheetW, Math.max(2, slot.w * W - (slot.last ? 3 : 1)), toPart);
        h = mix(rowH, barH, toPart);
        z = mix(1, 2, toPart) + arc * (one ? 120 : 420);
        rotX = (1 - toPart) * toPart * 4 * -70 + (one ? 0 : arc * 30);
        landed += -row.amount * seg(t, 0.6, 1);
      }
      text = 1 - seg(toPart, 0, 0.22);
    }

    return {
      x: x + 0,
      y,
      z,
      rotX: rotX + 0,
      w,
      h,
      toPart,
      part: PART_OF_ROW[i],
      text: held && i === HELD_ROW ? 0 : text,
      tick: (i < read ? 1 : 0) * (1 - tagged),
      tag: tagged * text,
      dateBalance: 1 - tagged,
      nameShift: -layout.nameShift * tagged + 0,
      shake,
      hop,
    };
  });

  const glint = seg(u, WORDS.glint[0], WORDS.glint[1]);
  let step: 0 | 1 | 2 | 3 = 0;
  if (u >= FILM.railFrom[1] - 0.01) step = 1;
  if (u >= FILM.railFrom[2] - 0.01) step = 2;
  if (u >= FILM.railFrom[3] - 0.01) step = 3;

  return {
    sheet,
    fit,
    sheetH: fit === 1 ? sheetH : mix(layout.rest.sheetH, sheetH, fit),
    rowH,
    paper: 1 - seg(m, 0, 0.14),
    paperZ: one ? 0 : -burst * 500 * depth + 0,
    scenes: {
      hero: box(1 - h0, 0, -h0 * layout.stageH * 0.16, h0 * 420),
      check: box(c1 * (1 - c2), (1 - c1) * -90 - c2 * 80, 0, 0),
      sort: box(o1 * (1 - o2), -o2 * 80, 0, (1 - o1) * -160),
      see: box(f1, 0, (1 - f1) * 70, 0),
      rail: box(ro, 0, (1 - ro) * 14, 0),
      // Beside the words on a wide screen it rises with the rail. Elsewhere it stands at the very
      // foot of the screen, with nothing under it to rise out of.
      foot: box(fo, 0, one || layout.compact ? 0 : (1 - fo) * 14, 0),
    },
    checkState,
    held,
    alarm,
    rowsRead,
    balance: rowsRead ? TOTALS.balances[rowsRead - 1] : OPENING_BALANCE,
    sorted,
    categories: seen.size,
    keptShown: Math.round(TOTALS.moneyIn - landed),
    lift,
    rows,
    labels: seg(u, FILM.labels[0], FILM.labels[1]),
    barPressable: u > FILM.barPressableFrom,
    railFill: [0, 1, 2, 3].map((i) => seg(u, FILM.railFrom[i], FILM.railTo[i])) as [number, number, number, number],
    step,
    beam: { y: headH + lightAt * rowH - BEAM_ABOVE, opacity: lightOn },
    glint: { opacity: Math.sin(Math.PI * glint), x: mix(-110, 340, glint) },
  };
}
