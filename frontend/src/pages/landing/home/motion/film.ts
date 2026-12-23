import { homeCopy } from '../homeCopy';
import { SAMPLE_ROWS, rupees } from '../sampleMonth';
import type { Box, FilmLayout, FilmPose } from './filmPose';
import { createMarks } from './marks';

/**
 * Draws one moment of the film: writes the numbers of a `FilmPose` onto the page.
 *
 * It decides nothing. Where things are is filmPose.ts; how big the stage is and where things
 * rest is measure.ts and the stylesheet. Every write goes through one list of marks, so `clear`
 * gives the page back as React drew it, and a write that changes nothing is not made.
 *
 * It creates no element and writes no word. The one exception is a counting number, whose last
 * value React already drew: while the film runs, the number on the page is the film's.
 */
export interface Film {
  /** Draws one frame. False when the page lacks a part the film moves, and nothing was drawn. */
  draw(pose: FilmPose, layout: FilmLayout): boolean;
  clear(): void;
}

interface RowParts {
  row: HTMLElement;
  face: HTMLElement;
  date: HTMLElement;
  name: HTMLElement;
  amount: HTMLElement;
  balance: HTMLElement;
  tick: HTMLElement;
  tag: HTMLElement;
  miss: HTMLElement | null;
  /** The colour of the bar part this row ends up in, as the stylesheet gives it to the row's tag. */
  colour: string;
}

interface Parts {
  stage: HTMLElement;
  sheet: HTMLElement;
  scenes: { el: HTMLElement; controls: HTMLElement[] }[];
  /** The row at the foot of the stage, where the rail and Skip are. A page without one is still a whole film. */
  foot: HTMLElement | null;
  states: HTMLElement[];
  counters: Record<'rows' | 'balance' | 'sorted' | 'categories' | 'kept', HTMLElement>;
  /** Each counter's number as the page drew it: the number it counts up to. */
  whole: Record<'rows' | 'balance' | 'sorted' | 'categories' | 'kept', string>;
  /** The heading the last counter sits in, and its whole sentence. */
  keptHeading: HTMLElement | null;
  keptSentence: string;
  rows: RowParts[];
  strip: HTMLElement;
  legend: HTMLElement;
  labels: HTMLElement[];
  detail: HTMLElement;
}

const SCENES = ['hero', 'check', 'sort', 'see'] as const;
/** How far each step has run, 0 to 1, as the stylesheet reads it for the rail. */
const RUNS = ['--hf-run-upload', '--hf-run-check', '--hf-run-sort', '--hf-run-see'] as const;
const TOTAL = String(SAMPLE_ROWS.length);

/** Two decimal places: finer than the eye, and short enough that a still thing writes the same text twice. */
const n = (x: number): string => String(Math.round(x * 100) / 100);
/** Three, for scales and turns, where a hundredth shows on a large thing. */
const fine = (x: number): string => String(Math.round(x * 1000) / 1000);

function find(root: HTMLElement): Parts | null {
  const one = <T extends HTMLElement = HTMLElement>(selector: string, from: ParentNode = root): T | null => from.querySelector<T>(selector);
  const all = (selector: string, from: ParentNode = root): HTMLElement[] => [...from.querySelectorAll<HTMLElement>(selector)];

  const stage = one('[data-stage]');
  const sheet = one('[data-sheet]');
  const strip = one('[data-strip]');
  const legend = one('[data-scene="see"] .hf-legend');
  const detail = one('[data-detail]');
  if (!stage || !sheet || !strip || !legend || !detail) return null;

  const scenes: Parts['scenes'] = [];
  for (const name of SCENES) {
    const el = one(`[data-scene="${name}"]`);
    if (!el) return null;
    scenes.push({ el, controls: all('a[href], button', el).filter((control) => !legend.contains(control)) });
  }

  // The parts are found before the film has written anything, so the numbers read here are the
  // page's own: the ones each counter ends on.
  const counters = {} as Parts['counters'];
  const whole = {} as Parts['whole'];
  for (const name of ['rows', 'balance', 'sorted', 'categories', 'kept'] as const) {
    const el = one(`[data-counter="${name}"]`);
    if (!el) return null;
    counters[name] = el;
    whole[name] = el.textContent ?? '';
  }
  const keptHeading = counters.kept.closest<HTMLElement>('h1, h2, h3');

  const rows: RowParts[] = [];
  for (const row of all('[data-row]')) {
    const cell = (name: string): HTMLElement | null => one(`:scope > [data-cell="${name}"]`, row);
    const parts = { face: one(':scope > [data-face]', row), date: cell('date'), name: cell('name'), amount: cell('amount'), balance: cell('balance'), tick: cell('tick'), tag: cell('tag') };
    const { face, date, name, amount, balance, tick, tag } = parts;
    if (!face || !date || !name || !amount || !balance || !tick || !tag) return null;
    const colour = getComputedStyle(tag).getPropertyValue('--hf-part').trim();
    rows.push({ row, face, date, name, amount, balance, tick, tag, miss: one('.hf-miss', row), colour });
  }
  if (rows.length !== SAMPLE_ROWS.length) return null;

  return {
    stage,
    sheet,
    scenes,
    foot: one('[data-foot]'),
    states: all('[data-scene="check"] .hf-states > div'),
    counters,
    whole,
    keptHeading,
    keptSentence: keptHeading?.textContent ?? '',
    rows,
    strip,
    legend,
    labels: all('button', legend),
    detail,
  };
}

export function createFilm(root: HTMLElement): Film {
  const marks = createMarks();
  let parts: Parts | null = null;

  /** Shows or hides one set of words, and takes its links and buttons out of reach while it is hidden. */
  const place = (scene: Parts['scenes'][number], box: Box): boolean => {
    const away = box.opacity < 0.01;
    marks.style(scene.el, 'opacity', n(box.opacity));
    marks.style(scene.el, 'transform', `translate3d(${n(box.x)}px, ${n(box.y)}px, ${n(box.z)}px)`);
    marks.attr(scene.el, 'data-away', away ? '' : null);
    for (const control of scene.controls) marks.attr(control, 'tabindex', away ? '-1' : null);
    return away;
  };

  return {
    draw(pose, layout) {
      // React may have drawn the section again since the parts were found.
      if (!parts || !parts.stage.isConnected) parts = find(root);
      if (!parts) return false;
      const { stage, sheet, scenes, states, counters, rows, strip, legend, labels, detail } = parts;

      place(scenes[0], pose.scenes.hero);
      place(scenes[1], pose.scenes.check);
      place(scenes[2], pose.scenes.sort);
      const seeAway = place(scenes[3], pose.scenes.see);

      // The foot row. What stands in it is the page's to put there and take away (Skip is there
      // only while the film is on), so it is not listed control by control as a scene's are: the
      // row is marked, and the stylesheet takes a marked row out of reach of pointer and keyboard.
      if (parts.foot) {
        const foot = pose.scenes.foot;
        marks.style(parts.foot, 'opacity', n(foot.opacity));
        marks.style(parts.foot, 'transform', `translate3d(0, ${n(foot.y)}px, 0)`);
        marks.attr(parts.foot, 'data-away', foot.opacity < 0.01 ? '' : null);
        // How far each step has run, for the rail. Its buttons are the page's too, so the four
        // numbers are written here on the row and the stylesheet hands each to its button's mark.
        for (let i = 0; i < RUNS.length; i += 1) marks.style(parts.foot, RUNS[i], fine(pose.railFill[i]));
      }

      // Where the plain page's layout has the statement, its rows' box and each row (beside the
      // words only). They are left exactly there, and what is written below is only the way from
      // there to where the film wants them. A browser's count of what moved on the page by
      // itself goes by a thing's place in the layout, and takes a move in that place for a move on
      // the screen even when a tilt put on in the same frame leaves the thing where it was.
      // Measured in Chromium before this: the film switching on counted as 0.36 at 1440x860,
      // against 0.1 for a page to be called good, with nothing on the screen having moved.
      const anchor = layout.anchor;
      const rowsBox = rows[0].row.parentElement;
      if (anchor) {
        marks.style(sheet, 'left', `${n(anchor.x)}px`);
        marks.style(sheet, 'top', `${n(anchor.y)}px`);
        marks.style(sheet, '--hf-rt', `${n(anchor.rowsY)}px`);
        if (rowsBox) marks.style(rowsBox, 'top', `${n(anchor.rowsY)}px`);
      }
      const rowsFrom = anchor && rowsBox ? anchor.rowsY : 0;

      // The statement. In one column it only slides; beside the words it tilts and turns.
      const s = pose.sheet;
      const move = `translate3d(${n(s.x - (anchor ? anchor.x : 0))}px, ${n(s.y - (anchor ? anchor.y : 0))}px, 0)`;
      marks.style(sheet, 'transform', layout.oneColumn ? move : `${move} scale(${fine(s.scale)}) rotateX(${fine(s.rotX)}deg) rotateY(${fine(s.rotY)}deg) rotateZ(${fine(s.rotZ)}deg)`);
      // Its size. Beside the words these never change; in one column they go from the plain
      // page's to the ones that fit this screen while the statement comes up to lie flat.
      marks.style(sheet, 'height', `${n(pose.sheetH)}px`);
      marks.style(sheet, '--hf-rh', `${n(pose.rowH)}px`);
      marks.style(sheet, '--hf-fit', fine(pose.fit));
      marks.style(sheet, '--hf-paper', n(pose.paper));
      marks.style(sheet, '--hf-paper-z', `${n(pose.paperZ)}px`);
      marks.style(sheet, '--hf-beam', n(pose.beam.opacity));
      marks.style(sheet, '--hf-beam-y', `${n(pose.beam.y)}px`);
      marks.attr(stage, 'data-alarm', pose.held ? '' : null);

      // The check: one of its three messages, and the two counters. A message that is not shown
      // waits a little lower, and slides there as it fades. On a short wide screen Skip stands
      // right under the words, so it goes only as far as stays clear of Skip (measure.ts keeps
      // 46px clear under the words, and Skip's outline starts 37px above the foot of the screen).
      const waits = layout.compact ? 'translateY(8px)' : 'translateY(14px)';
      states.forEach((state, i) => {
        const on = i === pose.checkState;
        marks.style(state, 'opacity', on ? '1' : '0');
        marks.style(state, 'transform', on ? 'translateY(0)' : waits);
      });
      // A number part-way through its count is a picture, not a fact: a screen reader is not
      // given it until it is whole. The heading the last one sits in would be read with a hole
      // in it, so that heading is given its whole sentence to read out instead.
      const count = (name: keyof Parts['counters'], value: string): void => {
        marks.text(counters[name], value);
        marks.attr(counters[name], 'aria-hidden', value === parts?.whole[name] ? null : 'true');
      };
      count('rows', homeCopy.counters.outOf(String(pose.rowsRead), TOTAL));
      count('balance', rupees(pose.balance));
      count('sorted', homeCopy.counters.outOf(String(pose.sorted), TOTAL));
      count('categories', String(pose.categories));
      count('kept', rupees(pose.keptShown));
      if (parts.keptHeading) marks.attr(parts.keptHeading, 'aria-label', parts.keptSentence);

      pose.rows.forEach((r, i) => {
        const p = rows[i];
        const from = anchor && rowsBox ? (anchor.rows[i] ?? 0) : 0;
        if (anchor && rowsBox) marks.style(p.row, 'top', `${n(from)}px`);
        marks.style(p.row, 'transform', `translate3d(${n(r.x + r.shake)}px, ${n(r.y - rowsFrom - from)}px, ${n(r.z)}px) rotateX(${fine(r.rotX)}deg)`);

        // The face is the row's paper. It grows into its part of the bar and takes that part's
        // colour; while a row is off the statement it throws a shadow.
        const turning = r.toPart > 0.02;
        marks.style(p.face, 'width', `${n(r.w)}px`);
        marks.style(p.face, 'height', `${n(r.h)}px`);
        marks.style(p.face, 'background', turning && p.colour ? `color-mix(in srgb, ${p.colour} ${n(Math.min(100, r.toPart * 260))}%, var(--m-surface))` : '');
        const lifted = SAMPLE_ROWS[i].lifted === true && pose.lift > 0.02;
        marks.style(
          p.face,
          'box-shadow',
          lifted
            ? `-18px 26px 30px -12px rgb(20 18 14 / ${n(0.4 * pose.lift)})`
            : r.hop > 0.02
              ? `0 ${n(16 * r.hop)}px ${n(28 * r.hop)}px -12px rgb(20 18 14 / ${n(0.5 * r.hop)}), inset 0 1px var(--m-line)`
              : turning
                ? 'none'
                : '',
        );

        // The words on the row: the date and the balance make way for the category, and the name
        // and the amount move over for it.
        const tagged = 1 - r.dateBalance;
        const aside = `translateX(${n(r.nameShift)}px)`;
        marks.style(p.date, 'opacity', n(r.text * r.dateBalance));
        marks.style(p.balance, 'opacity', n(r.text * r.dateBalance));
        marks.style(p.name, 'opacity', n(r.text));
        marks.style(p.amount, 'opacity', n(r.text));
        marks.style(p.name, 'transform', aside);
        marks.style(p.amount, 'transform', aside);
        marks.style(p.tick, 'opacity', n(r.text * r.tick));
        marks.style(p.tick, 'transform', i < pose.rowsRead ? 'scale(1)' : 'scale(0.3)');
        marks.style(p.tag, 'opacity', n(r.tag));
        marks.style(p.tag, 'transform', `translateX(${n((1 - tagged) * 18)}px) scale(${n(0.6 + 0.4 * tagged)})`);
        if (p.miss) marks.style(p.miss, 'opacity', pose.held ? '1' : '0');
      });

      // The names under the bar, and the list of a pressed part. Until they show, their buttons
      // are out of reach.
      const namesAway = seeAway || pose.labels < 0.01;
      marks.style(legend, 'opacity', n(pose.labels));
      marks.style(legend, 'transform', `translateY(${n((1 - pose.labels) * 20)}px)`);
      marks.attr(legend, 'data-away', namesAway ? '' : null);
      for (const label of labels) marks.attr(label, 'tabindex', namesAway ? '-1' : null);
      marks.style(detail, 'opacity', n(pose.labels));
      marks.style(strip, '--hf-glint', n(pose.glint.opacity));
      marks.style(strip, '--hf-glint-x', `${n(pose.glint.x)}%`);
      marks.attr(stage, 'data-bar-live', pose.barPressable ? '' : null);
      return true;
    },

    clear() {
      marks.clear();
      parts = null;
    },
  };
}
