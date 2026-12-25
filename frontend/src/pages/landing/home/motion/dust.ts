import { BAR_LANDING, BAR_PARTS, PART_OF_ROW, SAMPLE_ROWS } from '../sampleMonth';
import { BEAM_ABOVE, filmPose, type FilmLayout, type FilmPose } from './filmPose';
import { DUST, ENDING_LIGHT, FILM, easeOut, seg, smooth } from './timeline';
import { createKeeper, readColour, release, type LoomPlan } from './webgl';

/**
 * The film's dots: specks of light drawn by the graphics card on a canvas that stands fixed over
 * the film and under everything after it.
 *
 * They drift in the air, rise as sparks off the line the check is reading, are drawn into the
 * statement's rows as the sorting ends, fly with each row to its part of the bar in that part's
 * colour, and at the ending close into a rupee sign that bursts as the paper opens from it.
 *
 * Nothing about the statement is typed here. Where a row stands and where it lands are read from
 * `filmPose`, the pose the film itself is drawn from; how many rows and bar parts there are, and
 * how the money is shared between them, from sampleMonth.ts; every colour from the stylesheet.
 *
 * It is the second kind of element the movement code creates (the first is the silk, silk.ts),
 * hidden from screen readers and from the pointer, and placed by the stylesheet (`.hf-dust` in
 * home.css). It is optional: where the browser makes no canvas `createDust` returns null having
 * added nothing, and the film is whole without it.
 */

/** The moment a frame is drawn for. */
export interface DustMoment {
  /** How far into the film the page is, in screens. It goes on counting below the film. */
  u: number;
  /** The film's own running time, in ms. */
  t: number;
  /** The size the stage is drawn at: one px of the layout is this many on the screen. */
  scale: number;
}

export interface Dust {
  /**
   * Draws one frame. `pose` and `layout` are the film's own; `ending` is how near the pinned
   * ending is (see `Sections.ending`).
   */
  frame(pose: FilmPose, layout: FilmLayout, ending: number, at: DustMoment): void;
  /** The screen changed size. */
  resize(): void;
  /**
   * Takes the canvas out of the page. Its context is kept for the next dots, or given back to
   * the browser if it can draw no more.
   */
  stop(): void;
}

/** The page's colours the dots are mixed from, by their `--m-` names. */
export const DUST_COLOURS = ['paper', 'mint', 'green', 'red'] as const;
/**
 * The names the colours of the bar's parts are handed in by, in the bar's order. Which colour a
 * part has is the stylesheet's to say (`--hf-part`), so the caller reads them off the page.
 */
export const DUST_PARTS: readonly string[] = BAR_PARTS.map((_, i) => `bar-${i}`);

const ROWS = SAMPLE_ROWS.length;
const PARTS = BAR_PARTS.length;

/** The widest the picture is drawn, in px, and the most px it has for one of the screen's. */
const WIDEST = 2600;
const SHARPEST = 2;

/** How many dots a screen this wide gets. */
export function dotCount(width: number): number {
  return width >= DUST.narrowBelow ? DUST.many : DUST.few;
}

// ---------- The rupee sign ----------
// The sign of the page's heading font at its heaviest (Manrope 800): its outline, read off the font
// file once and kept here as four shapes, in a box one unit tall and seven tenths as wide round
// the sign's middle. Read off the font in the browser instead, it would be whichever font had
// arrived, and a browser that blurs what a page reads back from a drawing (as some do against
// tracking) would hand back noise.

/** The bowl with its two arms, the leg, the second bar, and the top bar past the bowl: x, y, x, y… */
const OUTLINE: readonly (readonly number[])[] = [
  [
    -0.35, -0.5, -0.093, -0.5, -0.047, -0.496, -0.004, -0.489, 0.048, -0.473, 0.094, -0.45, 0.132, -0.42, 0.163, -0.384,
    0.188, -0.344, 0.213, -0.275, 0.224, -0.197, 0.223, -0.129, 0.21, -0.054, 0.184, 0.012, 0.166, 0.041, 0.145, 0.068,
    0.12, 0.091, 0.091, 0.112, 0.059, 0.128, 0.024, 0.142, -0.043, 0.157, -0.097, 0.161, -0.35, 0.161, -0.35, -0.015,
    -0.115, -0.015, -0.076, -0.019, -0.049, -0.026, -0.018, -0.043, 0.01, -0.074, 0.027, -0.112, 0.035, -0.169, 0.027,
    -0.227, 0.01, -0.265, -0.018, -0.296, -0.049, -0.313, -0.076, -0.32, -0.115, -0.323, -0.35, -0.324,
  ],
  [-0.35, 0.161, -0.142, 0.118, 0.287, 0.5, 0.025, 0.5],
  [-0.344, -0.099, -0.344, -0.24, 0.35, -0.24, 0.35, -0.099],
  [-0.142, -0.36, -0.142, -0.5, 0.344, -0.5, 0.344, -0.36],
];
/** Half the width and half the height of the sign's box. */
const HALF_WIDE = 0.35;
const HALF_TALL = 0.5;
/** The most a dot stands off its own place, so the sign's edge is dust and not a ruled line. */
const GRAIN = 0.012;
/** How much of its own square of the sign a dot may stand anywhere in: under 1, no two dots meet. */
const LOOSE = 0.7;

/** Whether a place is on a stroke of the rupee sign. */
export function inRupeeSign(x: number, y: number): boolean {
  if (Math.abs(x) > HALF_WIDE || Math.abs(y) > HALF_TALL) return false;
  for (const shape of OUTLINE) {
    let inside = false;
    for (let i = 0, j = shape.length - 2; i < shape.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [shape[i], shape[i + 1], shape[j], shape[j + 1]];
      if (ay > y !== by > y && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) inside = !inside;
    }
    if (inside) return true;
  }
  return false;
}

/** The middles of the squares of side `step` that are on the sign, row by row: x, y, x, y… */
function squares(step: number): number[] {
  const found: number[] = [];
  const across = Math.ceil((HALF_WIDE * 2) / step);
  const down = Math.ceil((HALF_TALL * 2) / step);
  for (let row = 0; row < down; row += 1) {
    const y = (row + 0.5 - down / 2) * step;
    for (let column = 0; column < across; column += 1) {
      const x = (column + 0.5 - across / 2) * step;
      if (inRupeeSign(x, y)) found.push(x, y);
    }
  }
  return found;
}

/** How much of its box the sign covers, measured once. */
let inked = 0;
const ink = (): number => {
  if (inked === 0) inked = (squares(0.004).length / 2) * 0.004 * 0.004;
  return inked;
};

/**
 * A place in the rupee sign for each of `count` dots (x, y, x, y…), spread evenly over it: the
 * sign is cut into as many squares as there are dots, and each dot has a square to itself. Thrown
 * at it by chance instead, the dots clump and leave holes, and a phone's few make half a sign.
 * Which dot has which square is by chance, so dots that fly in together fill it all over.
 */
export function rupeeSigns(count: number, random: () => number = Math.random): Float32Array {
  const places = new Float32Array(Math.max(0, count) * 2);
  if (count <= 0) return places;
  // The squares never come out at exactly the number asked for: they are made a little smaller
  // until there are enough, and the few over are left empty.
  let step = Math.sqrt(ink() / count);
  let found = squares(step);
  for (let tries = 0; found.length / 2 < count && tries < 60; tries += 1) {
    step *= 0.99;
    found = squares(step);
  }
  const total = found.length / 2;
  const order = Array.from({ length: total }, (_, i) => i);
  for (let i = total - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const loose = Math.min(step * LOOSE, GRAIN);
  for (let i = 0; i < count; i += 1) {
    const square = order[i % total];
    places[i * 2] = found[square * 2] + (random() - 0.5) * loose;
    places[i * 2 + 1] = found[square * 2 + 1] + (random() - 0.5) * loose;
  }
  return places;
}

// ---------- Which row each dot belongs to ----------

/**
 * Each row's share of the dots: a payment's is its share of the money that came in (its width in
 * the bar), and the rows of money that came in share what was kept, by their size.
 */
const SHARES: readonly { row: number; share: number }[] = (() => {
  const paid = BAR_LANDING.map(({ row, w }) => ({ row, share: w }));
  const spent = paid.reduce((sum, p) => sum + p.share, 0);
  const credits = SAMPLE_ROWS.map((_, row) => row).filter((row) => !BAR_LANDING.some((landing) => landing.row === row));
  const cameIn = credits.reduce((sum, row) => sum + SAMPLE_ROWS[row].amount, 0);
  return [...paid, ...credits.map((row) => ({ row, share: cameIn > 0 ? ((1 - spent) * SAMPLE_ROWS[row].amount) / cameIn : 0 }))];
})();

/**
 * Four numbers for each of `count` dots: the row it belongs to, that row's part of the bar, and
 * its place in the rupee sign (across and down).
 */
export function dustHomes(count: number, random: () => number = Math.random): Float32Array {
  const homes = new Float32Array(count * 4);
  const signs = rupeeSigns(count, random);
  for (let i = 0; i < count; i += 1) {
    let pick = random();
    let row = SHARES[SHARES.length - 1].row;
    for (const next of SHARES) {
      if (pick < next.share) {
        row = next.row;
        break;
      }
      pick -= next.share;
    }
    homes[i * 4] = row;
    homes[i * 4 + 1] = PART_OF_ROW[row];
    homes[i * 4 + 2] = signs[i * 2];
    homes[i * 4 + 3] = signs[i * 2 + 1];
  }
  return homes;
}

// ---------- Where the rows are ----------

/**
 * For each row, where its dots gather and where they land, in px of the screen (left, top, width,
 * height): the row's place once the statement is sorted, and its place in the bar. Both are the
 * film's own poses, at the moment the last step starts and at the film's end. The statement lies
 * flat and still from long before the first to the second.
 */
export function dustRects(layout: FilmLayout, scale: number): { from: Float32Array; to: Float32Array } {
  const fill = (pose: FilmPose): Float32Array => {
    const rects = new Float32Array(ROWS * 4);
    pose.rows.forEach((row, i) => {
      rects[i * 4] = (pose.sheet.x + row.x) * scale;
      rects[i * 4 + 1] = (pose.sheet.y + row.y) * scale;
      rects[i * 4 + 2] = row.w * scale;
      rects[i * 4 + 3] = row.h * scale;
    });
    return rects;
  };
  return { from: fill(filmPose(FILM.see[0], layout)), to: fill(filmPose(FILM.end, layout)) };
}

// ---------- What a frame is drawn from ----------

export interface DustValues {
  /** Seconds of the film's own time, and how far the page has scrolled, in px of the screen. */
  time: number;
  scroll: number;
  /** 0..1: how much of the loose dots shows. */
  air: number;
  /** 0..1: how far the loose dots have been drawn into their rows. */
  gather: number;
  /** 0..1..0: the alarm of the held row. */
  alarm: number;
  /** For each row, 0..1: how far it is on its way to the bar. 0 for a row that is not on its way. */
  flight: number[];
  /** The line the check is reading: left, top and width in px of the screen, and how bright. */
  beam: [number, number, number, number];
  /** The rupee sign: its middle (across, down) and its height in px of the screen, and 0..1 how closed. */
  sign: [number, number, number, number];
  /** 0..1: how far the sign has burst. */
  burst: number;
  /** How far a row's dots are thrown on their way to the bar, as a share of the whole throw. */
  reach: number;
}

/**
 * The numbers one frame is drawn from. `wide` is the width of the screen in px. Every number that
 * comes out is one the graphics card can use, whatever comes in.
 */
export function dustValues(pose: FilmPose, layout: FilmLayout, ending: number, at: DustMoment, wide: number): DustValues {
  const u = Number.isFinite(at.u) ? at.u : 0;
  const t = at.t > 0 && Number.isFinite(at.t) ? at.t : 0;
  const k = at.scale > 0 && Number.isFinite(at.scale) ? at.scale : 1;
  const tall = layout.stageH * k;
  const inFilm = u < FILM.end;

  // The ending: how far through its pin, and how closed the sign is.
  const through = ending > 0 ? Math.min(ending, 1) : 0;
  const closed = smooth(seg(ending, DUST.signIn[0], DUST.signIn[1])) * (1 - seg(through, DUST.signOut[0], DUST.signOut[1]));
  // The sign stands where the paper will open from: that far under the ending's top edge.
  const top = ending < 0 ? -ending * tall : 0;

  const arrived = easeOut(seg(t, DUST.arrive[0], DUST.arrive[1]));
  const loose = u < DUST.airGone[0] ? 1 : inFilm ? 1 - smooth(seg(u, DUST.airGone[0], DUST.airGone[1])) : seg(u, FILM.end, FILM.end + DUST.airBack);

  return {
    time: t / 1000,
    scroll: u * tall,
    air: arrived * loose * (1 - seg(through, DUST.airOut[0], DUST.airOut[1])),
    gather: inFilm ? smooth(seg(u, DUST.gather[0], DUST.gather[1])) : 0,
    alarm: pose.alarm,
    // Past the film the rows are in the bar for good, and their dots are let back into the air.
    flight: pose.rows.map((row) => (inFilm ? row.toPart : 0)),
    beam: [pose.sheet.x * k, (pose.sheet.y + pose.beam.y + BEAM_ABOVE) * k, layout.sheetW * k, pose.beam.opacity],
    sign: closed > 0 ? [wide / 2, top + (ENDING_LIGHT.y / 100) * tall, Math.min(DUST.signWide * wide, DUST.signTall * tall), closed] : [0, 0, 0, 0],
    burst: seg(through, DUST.burst[0], DUST.burst[1]),
    reach: wide > 0 && Number.isFinite(wide) ? Math.min(1, Math.max(DUST.throwLeast, wide / DUST.throwFull)) : DUST.throwLeast,
  };
}

/** Whether a frame drawn from these would show any dot at all. */
function shows(v: DustValues): boolean {
  return v.air > 0 || v.beam[3] > 0 || v.sign[3] > 0 || v.flight.some((f) => f > 0 && f < 1);
}

// ---------- The picture ----------

/**
 * Each dot has four random numbers of its own (`seed`) and a home (`home`: its row, its part of
 * the bar, and its place in the rupee sign). Everything is in px of the screen, from its top left
 * corner. No colour is typed here, and neither is the number of rows or of bar parts.
 */
const VERTEX = `
precision highp float;
attribute vec4 seed, home;
uniform vec2 size;
uniform float time, scroll, ratio, alarm, air, gather, burst, reach;
uniform vec4 beam, mark;
uniform vec4 from[${ROWS}], to[${ROWS}];
uniform float flight[${ROWS}];
uniform vec3 part[${PARTS}];
uniform vec3 paper, mint, green, red;
varying mediump vec4 colour;
void main() {
  float depth = seed.z * seed.z;

  // Loose in the air: a third of the dots, drifting, the far ones slower; trembling with the alarm.
  vec2 p = vec2(seed.x, fract(seed.y - scroll / size.y * (.1 + .45 * seed.z))) * (size + 120.) - 60.;
  p += vec2(sin(time * .19 + seed.w * 6.283), cos(time * .15 + seed.x * 9.42)) * (8. + 26. * seed.z);
  p += vec2(sin(time * 37. + seed.x * 90.), cos(time * 41. + seed.y * 90.)) * alarm * (3. + 9. * seed.z);
  float a = air * step(seed.w, .3) * (.06 + .46 * depth);
  float s = 1. + 2.6 * depth;
  vec3 c = mix(mix(paper, mint, step(.7, fract(seed.w * 13.7))), red, alarm * .9);

  // Caught by the line the check is reading, and rising off it like sparks.
  float lit = step(.62, seed.w) * beam.w;
  float rise = fract(time * (.35 + .5 * seed.z) + seed.y);
  p = mix(p, vec2(beam.x + seed.x * beam.z, beam.y - rise * (14. + 56. * seed.z)), lit);
  a = mix(a, (1. - rise) * .9, lit);
  s = mix(s, 1.3 + 1.6 * seed.z, lit);
  c = mix(c, mix(green, red, alarm), lit);

  // Drawn into its row, then thrown with it to its place in the bar.
  vec4 start = vec4(0.);
  vec4 end = vec4(0.);
  float f = 0.;
  for (int i = 0; i < ${ROWS}; i++) {
    if (abs(float(i) - home.x) < .5) {
      start = from[i];
      end = to[i];
      f = flight[i];
    }
  }
  vec3 landed = paper;
  for (int i = 0; i < ${PARTS}; i++) {
    if (abs(float(i) - home.y) < .5) landed = part[i];
  }
  vec2 p0 = start.xy + seed.xy * start.zw;
  vec2 p1 = end.xy + seed.xy * end.zw;
  float drawn = smoothstep(0., 1., gather * 1.5 - seed.z * .5);
  p = mix(p, p0, drawn);
  a *= 1. - drawn;
  float flying = step(.0001, f);
  float t = clamp(f * 1.6 - seed.z * .6, 0., 1.);
  float arc = sin(3.14159 * t);
  vec2 thrown = mix(p0, p1, t * t * (3. - 2. * t))
    + vec2((seed.w - .5) * 260., -(30. + 210. * fract(seed.w * 7.3))) * arc * reach
    + vec2(sin(time * 3.1 + seed.x * 40.), cos(time * 2.7 + seed.y * 40.)) * 5. * arc;
  p = mix(p, thrown, flying);
  a = mix(a, arc * (.4 + .6 * seed.z), flying);
  s = mix(s, 1.5 + 2.6 * seed.z, flying);
  c = mix(c, landed, flying);

  // The rupee sign at the ending, and its burst as the paper opens.
  float closed = smoothstep(0., 1., mark.w * 1.6 - seed.w * .6);
  vec2 stood = mark.xy + home.zw * mark.z
    + vec2(sin(time * 1.3 + seed.x * 30.), cos(time * 1.1 + seed.y * 30.)) * 2.2
    + normalize(home.zw + vec2(.0001, .0002)) * burst * burst * (160. + 900. * seed.z);
  p = mix(p, stood, closed);
  a = mix(a, (.5 + .5 * seed.z) * (1. - burst), closed);
  s = mix(s, 1.4 + 2. * seed.z, closed);
  c = mix(c, mix(paper, mint, step(.45, fract(seed.z * 9.1))), closed);

  // A dot that cannot be seen is put off the picture, and costs nothing to draw.
  gl_Position = a < .004 ? vec4(2., 2., 2., 1.) : vec4(p.x / size.x * 2. - 1., 1. - p.y / size.y * 2., 0., 1.);
  gl_PointSize = s * ratio * 2.4;
  colour = vec4(c, a);
}`;

/** A soft round speck, brightest in its middle. */
const FRAGMENT = `
precision mediump float;
varying mediump vec4 colour;
void main() {
  float glow = smoothstep(1., 0., length(gl_PointCoord - .5) * 2.);
  glow *= glow * colour.a;
  gl_FragColor = vec4(colour.rgb * glow, glow);
}`;

const PLAN: LoomPlan = {
  className: 'hf-dust',
  alpha: true,
  vertex: VERTEX,
  fragment: FRAGMENT,
  uniforms: ['size', 'time', 'scroll', 'ratio', 'alarm', 'air', 'gather', 'burst', 'reach', 'beam', 'mark', 'from', 'to', 'flight', 'part', ...DUST_COLOURS],
};

/** The one context the dots have, handed from use to use (see `createKeeper`). */
const keeper = createKeeper(PLAN);

/**
 * `colours` are the page's own, by the names in `DUST_COLOURS` and `DUST_PARTS`. `lost` is called
 * if the browser takes the context away: the dots draw nothing from then on, and are the caller's
 * to stop.
 */
export function createDust(host: HTMLElement, colours: Record<string, string>, lost: () => void = () => {}): Dust | null {
  const own = DUST_COLOURS.map((name) => readColour(colours[name] ?? ''));
  const parts = DUST_PARTS.map((name) => readColour(colours[name] ?? ''));
  if (own.some((colour) => colour === null) || parts.some((colour) => colour === null)) return null;

  const doc = host.ownerDocument;
  const loom = keeper.take(doc);
  if (!loom) return null;
  const { canvas, context, program, uniforms } = loom;

  let seeds: WebGLBuffer | null = null;
  let homes: WebGLBuffer | null = null;
  /** How many dots the two lists hold, and the size of the screen and of the picture on it. */
  let count = 0;
  let wide = 0;
  let tall = 0;
  let ratio = 1;

  /** Hands the graphics card one list of four numbers a dot, as the dots' `name`. */
  const hand = (buffer: WebGLBuffer | null, name: string, numbers: Float32Array): void => {
    context.bindBuffer(context.ARRAY_BUFFER, buffer);
    context.bufferData(context.ARRAY_BUFFER, numbers, context.STATIC_DRAW);
    const at = context.getAttribLocation(program, name);
    context.enableVertexAttribArray(at);
    context.vertexAttribPointer(at, 4, context.FLOAT, false, 0, 0);
  };
  const fill = (n: number): void => {
    const random = new Float32Array(n * 4);
    for (let i = 0; i < random.length; i += 1) random[i] = Math.random();
    hand(seeds, 'seed', random);
    hand(homes, 'home', dustHomes(n));
    count = n;
  };

  /** The rows' places, and the layout and stage size they were worked out for. */
  let rectsFor: FilmLayout | null = null;
  let rectsAt = 0;

  const fit = (): void => {
    const view = doc.defaultView;
    // The canvas's own box where the page has laid it out: on a phone it is taller than the
    // window, to reach behind an address bar that slides away.
    wide = canvas.clientWidth || view?.innerWidth || 0;
    tall = canvas.clientHeight || view?.innerHeight || 0;
    ratio = Math.min(view?.devicePixelRatio || 1, SHARPEST, wide > WIDEST ? WIDEST / wide : SHARPEST);
    const width = Math.max(1, Math.round(wide * ratio));
    const height = Math.max(1, Math.round(tall * ratio));
    // Setting a canvas's size empties it, so it is set only when it has changed.
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.viewport(0, 0, width, height);
    const n = dotCount(view?.innerWidth ?? 0);
    if (n !== count) fill(n);
  };

  try {
    // Light adds to light: where dots cross they are brighter, and none hides another.
    context.enable(context.BLEND);
    context.blendFunc(context.ONE, context.ONE);
    context.clearColor(0, 0, 0, 0);
    DUST_COLOURS.forEach((name, i) => {
      const [r, g, b] = own[i]!;
      context.uniform3f(uniforms[name], r, g, b);
    });
    context.uniform3fv(uniforms.part, new Float32Array(parts.flatMap((colour) => colour!)));
    seeds = context.createBuffer();
    homes = context.createBuffer();
    // First in the page: everything that counts the parts after the film starts further down.
    // It is in the page before it is fitted, because its size is the stylesheet's to give.
    host.prepend(canvas);
    fit();
  } catch {
    canvas.remove();
    release(context);
    return null;
  }

  let stopped = false;
  let dead = false;
  /** The canvas is wiped and nothing is on it: it stays so until a dot shows. */
  let blank = false;
  const flights = new Float32Array(ROWS);

  const onLost = (): void => {
    dead = true;
    lost();
  };
  canvas.addEventListener('webglcontextlost', onLost);

  return {
    frame(pose, layout, ending, at) {
      if (stopped || dead) return;
      try {
        const v = dustValues(pose, layout, ending, at, wide);
        if (!shows(v)) {
          if (!blank) context.clear(context.COLOR_BUFFER_BIT);
          blank = true;
          return;
        }
        blank = false;
        const k = at.scale > 0 && Number.isFinite(at.scale) ? at.scale : 1;
        if (rectsFor !== layout || rectsAt !== k) {
          const rects = dustRects(layout, k);
          context.uniform4fv(uniforms.from, rects.from);
          context.uniform4fv(uniforms.to, rects.to);
          rectsFor = layout;
          rectsAt = k;
        }
        flights.set(v.flight);
        context.uniform2f(uniforms.size, wide, tall);
        context.uniform1f(uniforms.ratio, ratio);
        context.uniform1f(uniforms.time, v.time);
        context.uniform1f(uniforms.scroll, v.scroll);
        context.uniform1f(uniforms.air, v.air);
        context.uniform1f(uniforms.gather, v.gather);
        context.uniform1f(uniforms.alarm, v.alarm);
        context.uniform1f(uniforms.burst, v.burst);
        context.uniform1f(uniforms.reach, v.reach);
        context.uniform1fv(uniforms.flight, flights);
        context.uniform4f(uniforms.beam, v.beam[0], v.beam[1], v.beam[2], v.beam[3]);
        context.uniform4f(uniforms.mark, v.sign[0], v.sign[1], v.sign[2], v.sign[3]);
        context.clear(context.COLOR_BUFFER_BIT);
        context.drawArrays(context.POINTS, 0, count);
      } catch (error) {
        // The caller hears of it (and gives the dots up); this context is not drawn with again,
        // by these dots or by the next.
        dead = true;
        throw error;
      }
    },

    resize() {
      if (stopped || dead) return;
      fit();
      // A canvas whose size was set is empty.
      blank = false;
    },

    stop() {
      if (stopped) return;
      stopped = true;
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.remove();
      try {
        context.deleteBuffer(seeds);
        context.deleteBuffer(homes);
      } catch {
        // They go with the context.
      }
      keeper.give(loom, dead);
    },
  };
}
