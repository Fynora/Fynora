import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MoreSection } from '../MoreSection';
import { layoutMode } from './mode';
import { createSections, tileSeen } from './sections';

describe('tileSeen', () => {
  const H = 800;

  it('is not yet for a tile below the screen or only just onto it, and yes from 8% up it', () => {
    expect(tileSeen(H * 1.4, H)).toBe(false);
    expect(tileSeen(H, H)).toBe(false);
    expect(tileSeen(H * 0.93, H)).toBe(false);
    expect(tileSeen(H * 0.91, H)).toBe(true);
    expect(tileSeen(0, H)).toBe(true);
  });

  it('is yes for a tile that has gone by above the screen', () => {
    expect(tileSeen(-3000, H)).toBe(true);
  });

  // A tile is only ever held out of sight on the strength of a "no" from here.
  it('is yes when it cannot tell where the tile is', () => {
    for (const h of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(tileSeen(H * 2, h)).toBe(true);
    expect(tileSeen(Number.NaN, H)).toBe(true);
  });
});

describe('createSections: the block of features', () => {
  const H = 800;
  const WIDE = layoutMode(1440, H);
  const ORDER = ['people', 'budgets', 'goals', 'reports', 'insights', 'events', 'converter'];
  /** Where each tile stands in the grid, px below the grid's top: rows of 2, 3 and 2. */
  const ROWS = [0, 0, 300, 300, 300, 490, 490];
  const BELOW = H * 2;

  const root = () => document.querySelector<HTMLElement>('[data-home-film]')!;
  const grid = () => document.querySelector<HTMLElement>('.hf-more-grid')!;
  const tile = (id: string) => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)!;
  const bars = () => document.querySelector<HTMLElement>('.hf-more-bars')!;
  const held = () => ORDER.map((id) => tile(id).getAttribute('data-in'));
  const turns = () => ORDER.map((id) => tile(id).style.getPropertyValue('--hf-turn'));
  const box = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: 1240, width: 1240, height, x: 0, y: top, toJSON: () => ({}) });
  const frame = (t: number, y = 0) => ({ y, dt: 16, t });
  /** The test browser lays nothing out: where each tile stands is given by hand. */
  const stand = (downs: number[], inGrid = true) => {
    Object.defineProperty(grid(), 'offsetTop', { configurable: true, get: () => (inGrid ? 0 : 1000) });
    ORDER.forEach((id, i) => {
      Object.defineProperty(tile(id), 'offsetTop', { configurable: true, get: () => downs[i] + (inGrid ? 0 : 1000) });
      Object.defineProperty(tile(id), 'offsetParent', { configurable: true, get: () => (inGrid ? grid() : document.body) });
    });
  };

  /** Draws the block with the grid's top `top` px down the screen, and the bars 180px under it. */
  function show(top: number, downs = ROWS, inGrid = true) {
    render(
      <MemoryRouter>
        <div data-home-film="" className="home-film" data-film="on">
          <MoreSection />
        </div>
      </MemoryRouter>,
    );
    stand(downs, inGrid);
    const at = vi.spyOn(grid(), 'getBoundingClientRect').mockReturnValue(box(top, 700));
    const drawn = vi.spyOn(bars(), 'getBoundingClientRect').mockReturnValue(box(top + 180, 90));
    return (next: number) => {
      at.mockReturnValue(box(next, 700));
      drawn.mockReturnValue(box(next + 180, 90));
    };
  }

  beforeEach(() => {
    vi.stubGlobal('innerHeight', H);
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('holds back every tile, and the bars, of a block that is below the screen when it starts', () => {
    show(BELOW);
    const sections = createSections(root(), WIDE);
    expect(held()).toEqual(['wait', 'wait', 'wait', 'wait', 'wait', 'wait', 'wait']);
    // Its turn in its own row: rows of 2, 3 and 2.
    expect(turns()).toEqual(['0', '1', '0', '1', '2', '0', '1']);
    expect(bars()).toHaveAttribute('data-fill', 'wait');
    sections.frame(frame(0));
    expect(held()).toEqual(['wait', 'wait', 'wait', 'wait', 'wait', 'wait', 'wait']);
    sections.stop();
  });

  it('never hides a tile that is already on the screen, or above it, when it starts', () => {
    // The first two rows are on the screen; the third is under its foot.
    show(H * 0.5);
    const sections = createSections(root(), WIDE);
    expect(held()).toEqual([null, null, null, null, null, 'wait', 'wait']);
    expect(turns()).toEqual(['', '', '', '', '', '0', '1']);
    expect(bars()).not.toHaveAttribute('data-fill');
    sections.frame(frame(0));
    expect(held()).toEqual([null, null, null, null, null, 'wait', 'wait']);
    expect(bars()).not.toHaveAttribute('data-fill');
    sections.stop();
  });

  it('does not hide a tile of which only a sliver is on the screen', () => {
    show(H * 0.97);
    const sections = createSections(root(), WIDE);
    expect(held()).toEqual([null, null, 'wait', 'wait', 'wait', 'wait', 'wait']);
    // The bars are 180px lower, under the foot of the screen.
    expect(bars()).toHaveAttribute('data-fill', 'wait');
    sections.stop();
  });

  it('touches nothing on a page opened below the block', () => {
    show(-2000);
    const before = root().outerHTML;
    const sections = createSections(root(), WIDE);
    sections.frame(frame(0));
    expect(root().outerHTML).toBe(before);
    sections.stop();
  });

  it('lets each tile go as it reaches the screen itself, row by row, and never holds it again', () => {
    const move = show(BELOW);
    const sections = createSections(root(), WIDE);

    move(H * 0.9);
    sections.frame(frame(16));
    expect(held()).toEqual(['go', 'go', 'wait', 'wait', 'wait', 'wait', 'wait']);

    move(H * 0.5);
    sections.frame(frame(32));
    expect(held()).toEqual(['go', 'go', 'go', 'go', 'go', 'wait', 'wait']);

    // Back under the foot of the screen, and through a change of screen: once is once.
    move(BELOW);
    sections.frame(frame(48));
    sections.resize();
    sections.frame(frame(64));
    expect(held()).toEqual(['go', 'go', 'go', 'go', 'go', 'wait', 'wait']);

    move(H * 0.2);
    sections.frame(frame(80));
    expect(held()).toEqual(['go', 'go', 'go', 'go', 'go', 'go', 'go']);
    sections.stop();
  });

  it('lets every tile go when the page jumps past the block', () => {
    const move = show(BELOW);
    const sections = createSections(root(), WIDE);
    move(-3000);
    sections.frame(frame(16));
    expect(held()).toEqual(['go', 'go', 'go', 'go', 'go', 'go', 'go']);
    expect(bars()).toHaveAttribute('data-fill', 'go');
    sections.stop();
  });

  it('reads where the tiles stand whether or not the grid is what they are measured from', () => {
    const move = show(BELOW, ROWS, false);
    const sections = createSections(root(), WIDE);
    expect(turns()).toEqual(['0', '1', '0', '1', '2', '0', '1']);
    move(H * 0.5);
    sections.frame(frame(16));
    expect(held()).toEqual(['go', 'go', 'go', 'go', 'go', 'wait', 'wait']);
    sections.stop();
  });

  it('counts the rows again when the screen changes: one above another, none waits for a neighbour', () => {
    show(BELOW);
    const sections = createSections(root(), WIDE);
    expect(turns()).toEqual(['0', '1', '0', '1', '2', '0', '1']);
    stand([0, 300, 560, 680, 800, 920, 1040]);
    sections.resize();
    expect(turns()).toEqual(['0', '0', '0', '0', '0', '0', '0']);
    expect(held()).toEqual(['wait', 'wait', 'wait', 'wait', 'wait', 'wait', 'wait']);
    sections.stop();
  });

  it('keeps no tile waiting longer than the third of its row', () => {
    show(BELOW, [0, 0, 0, 0, 300, 300, 300]);
    const sections = createSections(root(), WIDE);
    expect(turns()).toEqual(['0', '1', '2', '2', '0', '1', '2']);
    sections.stop();
  });

  it('fills the budget bars once, when the bars themselves are on the screen', () => {
    const move = show(BELOW);
    const sections = createSections(root(), WIDE);

    // The Budgets tile has reached the screen; its bars, 180px lower, have not.
    move(H * 0.9);
    sections.frame(frame(16));
    expect(tile('budgets')).toHaveAttribute('data-in', 'go');
    expect(bars()).toHaveAttribute('data-fill', 'wait');

    move(H * 0.6);
    sections.frame(frame(32));
    expect(bars()).toHaveAttribute('data-fill', 'go');

    move(BELOW);
    sections.frame(frame(48));
    sections.resize();
    sections.frame(frame(64));
    expect(bars()).toHaveAttribute('data-fill', 'go');
    sections.stop();
  });

  it('leaves the block exactly as React drew it when it stops, whatever had happened', () => {
    const move = show(BELOW);
    const before = root().outerHTML;
    const sections = createSections(root(), WIDE);
    expect(root().outerHTML).not.toBe(before);
    move(H * 0.5);
    sections.frame(frame(16));
    expect(root().outerHTML).not.toBe(before);

    sections.stop();
    expect(root().outerHTML).toBe(before);
    // Stopped is stopped.
    move(H * 0.2);
    sections.frame(frame(32));
    sections.resize();
    sections.stop();
    expect(root().outerHTML).toBe(before);
  });
});
