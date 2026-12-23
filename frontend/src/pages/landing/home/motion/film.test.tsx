import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { FilmSection } from '../FilmSection';
import { createFilm } from './film';
import { filmPose, type FilmLayout } from './filmPose';

const WIDE: FilmLayout = {
  oneColumn: false,
  compact: false,
  stageW: 1440,
  stageH: 800,
  W: 1240,
  L: 100,
  sheetW: 600,
  sheetH: 632,
  rest: { sheetH: 632, rowH: 41, headH: 92 },
  rowH: 41,
  headH: 92,
  hero: { x: 1080, y: 560, s: 1.1 },
  check: { x: 1040, y: 434 },
  barY: 400,
  barH: 160,
  hop: 40,
  nameShift: 60,
  depth: 1,
};
const ANCHOR = { x: 679.5, y: 314.25, rowsY: 92, rows: Array.from({ length: 12 }, (_, i) => i * 41) };

/** The x and y of the move a transform starts with. */
function move(el: HTMLElement): [number, number] {
  const found = /^translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(el.style.transform);
  if (!found) throw new Error(`no move in "${el.style.transform}"`);
  return [Number(found[1]), Number(found[2])];
}

describe('drawing the film', () => {
  let root: HTMLElement;
  const sheet = () => root.querySelector<HTMLElement>('[data-sheet]')!;
  const rows = () => [...root.querySelectorAll<HTMLElement>('[data-row]')];
  const states = () => [...root.querySelectorAll<HTMLElement>('[data-scene="check"] .hf-states > *')];

  beforeEach(() => {
    const { container } = render(
      <MemoryRouter>
        <div className="marketing home-film" data-home-film="">
          <main>
            <FilmSection film />
          </main>
        </div>
      </MemoryRouter>,
    );
    root = container.querySelector<HTMLElement>('[data-home-film]')!;
  });
  afterEach(cleanup);

  it('gives the statement and its rows no place of their own when the layout has none to keep', () => {
    const film = createFilm(root);
    expect(film.draw(filmPose(0.5, WIDE), WIDE)).toBe(true);
    expect(sheet().style.left).toBe('');
    expect(sheet().style.top).toBe('');
    expect(sheet().style.getPropertyValue('--hf-rt')).toBe('');
    for (const row of rows()) expect(row.style.top).toBe('');
    expect(rows()[0].parentElement!.style.top).toBe('');
  });

  it("leaves the statement, its rows' box and each row where the layout had them, and writes only the way from there", () => {
    for (const u of [0, 0.5, 1.4, 2.6, 3.4]) {
      const plain = createFilm(root);
      plain.draw(filmPose(u, WIDE), WIDE);
      const sheetWas = move(sheet());
      const rest = sheet().style.transform.replace(/^translate3d\([^)]*\)/, '');
      const rowsWere = rows().map(move);
      const turns = rows().map((row) => row.style.transform.replace(/^translate3d\([^,]*,[^,]*,/, ''));
      plain.clear();

      const kept: FilmLayout = { ...WIDE, anchor: ANCHOR };
      const film = createFilm(root);
      film.draw(filmPose(u, kept), kept);

      expect(sheet().style.left).toBe('679.5px');
      expect(sheet().style.top).toBe('314.25px');
      expect(move(sheet())[0]).toBeCloseTo(sheetWas[0] - 679.5, 1);
      expect(move(sheet())[1]).toBeCloseTo(sheetWas[1] - 314.25, 1);
      // The scale and the turns after the move are untouched.
      expect(sheet().style.transform.replace(/^translate3d\([^)]*\)/, '')).toBe(rest);

      const box = rows()[0].parentElement!;
      expect(box.style.top).toBe('92px');
      expect(sheet().style.getPropertyValue('--hf-rt')).toBe('92px');
      rows().forEach((row, i) => {
        expect(row.style.top).toBe(`${i * 41}px`);
        expect(move(row)[0]).toBeCloseTo(rowsWere[i][0], 1);
        // Where the row is drawn: the box's top, its own top, and the move. The same as before.
        expect(92 + i * 41 + move(row)[1]).toBeCloseTo(rowsWere[i][1], 1);
        expect(row.style.transform.replace(/^translate3d\([^,]*,[^,]*,/, '')).toBe(turns[i]);
      });

      film.clear();
      expect(sheet().style.left).toBe('');
      expect(sheet().style.top).toBe('');
      expect(box.style.top).toBe('');
      for (const row of rows()) expect(row.style.top).toBe('');
    }
  });

  it('keeps a message that is not shown 14px down, and 8px on a short wide screen, where Skip is under the words', () => {
    const film = createFilm(root);
    film.draw(filmPose(1.2, WIDE), WIDE);
    const shown = states().findIndex((state) => state.style.opacity === '1');
    expect(shown).toBeGreaterThanOrEqual(0);
    states().forEach((state, i) => expect(state.style.transform).toBe(i === shown ? 'translateY(0px)' : 'translateY(14px)'));
    film.clear();

    const short: FilmLayout = { ...WIDE, compact: true };
    const small = createFilm(root);
    small.draw(filmPose(1.2, short), short);
    states().forEach((state, i) => expect(state.style.transform).toBe(i === shown ? 'translateY(0px)' : 'translateY(8px)'));
  });

  // The rail's buttons are the page's: they come a moment after the film starts and go when it
  // stops. So how far each step has run is written on the foot row, which is always there, and
  // the stylesheet hands it down to each button's mark.
  it('writes how far each of the four steps has run on the foot row, and takes it off again', () => {
    const foot = root.querySelector<HTMLElement>('[data-foot]')!;
    const runs = () => ['upload', 'check', 'sort', 'see'].map((step) => foot.style.getPropertyValue(`--hf-run-${step}`));
    const film = createFilm(root);

    film.draw(filmPose(0, WIDE), WIDE);
    expect(runs()).toEqual(['0', '0', '0', '0']);
    // Half-way through the check: Upload has run, Check is part-way, the rest have not begun.
    film.draw(filmPose(1.56, WIDE), WIDE);
    expect(runs()).toEqual(['1', '0.5', '0', '0']);
    film.draw(filmPose(4.2, WIDE), WIDE);
    expect(runs()).toEqual(['1', '1', '1', '1']);

    // Nothing is written on the buttons themselves: they are React's.
    for (const button of root.querySelectorAll<HTMLElement>('[data-rail]')) expect(button.getAttribute('style')).toBeNull();
    expect(root.querySelectorAll('[data-rail]')).toHaveLength(4);

    film.clear();
    expect(runs()).toEqual(['', '', '', '']);
  });
});
