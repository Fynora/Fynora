import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { AskFynSection } from '../AskFynSection';
import { layoutMode } from './mode';
import { createSections } from './sections';

describe('createSections: the Ask Fyn phone', () => {
  const H = 800;
  const W = 1440;
  const WIDE = layoutMode(W, H);
  const UPRIGHT = layoutMode(390, 800);
  type Size = number | (() => number);

  const one = (selector: string) => document.querySelector<HTMLElement>(selector)!;
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const root = () => one('[data-home-film]');
  const list = () => one('.hf-questions');
  const buttons = () => all('button[data-question]');
  const box = (top: number, height: number) => ({ top, bottom: top + height, left: 0, right: W, width: W, height, x: 0, y: top, toJSON: () => ({}) });
  const frame = (t: number) => ({ y: 0, dt: 16, t });
  /** The test browser lays nothing out: each size the movement code reads is given by hand. */
  const sized = (el: Element, sizes: Record<string, Size>) => {
    for (const [name, size] of Object.entries(sizes)) Object.defineProperty(el, name, { configurable: true, get: typeof size === 'function' ? size : () => size });
  };
  /** Which questions are the one the phone shows. */
  const turn = () => all('.hf-question').map((question) => question.hasAttribute('data-turn'));
  const only = (i: number) => [0, 1, 2, 3].map((n) => n === i);
  const NONE = [false, false, false, false];
  /** Where the four questions stand on the screen, and the list they are in. */
  let tops: number[];
  const scrolledTo = (...next: number[]) => {
    tops = next;
  };

  function show({ phone = 600, said = 300, room = 560 }: { phone?: Size; said?: Size; room?: Size } = {}) {
    render(
      <div data-home-film="" className="home-film" data-film="on">
        <AskFynSection />
      </div>,
    );
    sized(one('.hf-phone'), { offsetHeight: phone });
    for (const answer of all('[data-answer]')) sized(answer, { scrollHeight: said, clientHeight: room });
    list().getBoundingClientRect = () => box(tops[0], 1400);
    buttons().forEach((button, i) => {
      button.getBoundingClientRect = () => box(tops[i], 60);
    });
  }

  beforeEach(() => {
    tops = [500, 840, 1180, 1520];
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

  it('shows the questions beside a phone, with the first one asked, where the phone fits', () => {
    show();
    const sections = createSections(root(), WIDE);
    expect(list()).toHaveAttribute('data-phone', '');
    expect(turn()).toEqual(only(0));
    sections.stop();
  });

  /** Which questions have been said in the one-column chat. */
  const spoken = () => all('.hf-question').map((question) => question.hasAttribute('data-said'));

  it('shows the questions as a chat inside the phone where they are in one column, none said before it is reached', () => {
    // The chat starts below an 800px screen.
    scrolledTo(900, 1100, 1300, 1500);
    show();
    const sections = createSections(root(), UPRIGHT);
    expect(list()).toHaveAttribute('data-chat', '');
    expect(list()).not.toHaveAttribute('data-phone');
    expect(turn()).toEqual(NONE);
    sections.frame(frame(16));
    expect(spoken()).toEqual(NONE);
    sections.stop();
  });

  it('says each question of the chat as it comes up the screen, and it stays said', () => {
    scrolledTo(900, 1100, 1300, 1500);
    show();
    const sections = createSections(root(), UPRIGHT);

    // One pixel short of the line: 86 hundredths of the way down an 800px screen.
    scrolledTo(689, 889, 1089, 1289);
    sections.frame(frame(16));
    expect(spoken()).toEqual(NONE);

    scrolledTo(688, 888, 1088, 1288);
    sections.frame(frame(32));
    expect(spoken()).toEqual(only(0));

    scrolledTo(288, 488, 688, 888);
    sections.frame(frame(48));
    expect(spoken()).toEqual([true, true, true, false]);

    // Back down the page: what was said is still there.
    scrolledTo(900, 1100, 1300, 1500);
    sections.frame(frame(64));
    expect(spoken()).toEqual([true, true, true, false]);

    // And a visitor who arrives below the chat finds all of it said.
    scrolledTo(-2000, -1800, -1600, -1400);
    sections.frame(frame(80));
    expect(spoken()).toEqual([true, true, true, true]);
    sections.stop();
  });

  it('a press in the chat asks nothing in turn: the chat has no turns', async () => {
    scrolledTo(100, 300, 500, 700);
    show();
    const sections = createSections(root(), UPRIGHT);
    sections.frame(frame(16));
    fireEvent.click(buttons()[2]);
    await Promise.resolve();
    await Promise.resolve();
    expect(turn()).toEqual(NONE);
    expect(all('.hf-question')[2]).toHaveAttribute('data-asked');
    sections.stop();
  });

  it('goes from the chat to the phone beside the questions when the screen grows, and back with nothing said', () => {
    scrolledTo(100, 300, 500, 900);
    show();
    const sections = createSections(root(), UPRIGHT);
    sections.frame(frame(16));
    expect(spoken()).toEqual([true, true, true, false]);

    sections.resize(WIDE);
    expect(list()).not.toHaveAttribute('data-chat');
    expect(list()).toHaveAttribute('data-phone', '');
    expect(spoken()).toEqual(NONE);
    expect(turn()).toEqual(only(0));

    sections.resize(UPRIGHT);
    expect(list()).toHaveAttribute('data-chat', '');
    expect(list()).not.toHaveAttribute('data-phone');
    expect(turn()).toEqual(NONE);
    expect(spoken()).toEqual(NONE);
    sections.frame(frame(32));
    expect(spoken()).toEqual([true, true, true, false]);
    sections.stop();
  });

  it('leaves the page as React drew it after stop of the chat', () => {
    scrolledTo(100, 300, 500, 700);
    show();
    const before = root().innerHTML;
    const sections = createSections(root(), UPRIGHT);
    sections.frame(frame(16));
    expect(spoken()).toEqual([true, true, true, false]);
    sections.stop();
    expect(root().innerHTML).toBe(before);
    sections.frame(frame(32));
    expect(root().innerHTML).toBe(before);
  });

  it('leaves the list as it is where the phone is taller than the screen has room for', () => {
    // 800px of screen, less the header's 88px and 24px of air: 688px.
    show({ phone: 689 });
    const sections = createSections(root(), WIDE);
    expect(list()).not.toHaveAttribute('data-phone');
    expect(turn()).toEqual(NONE);
    sections.stop();
  });

  it('shows the phone when it is exactly as tall as the room', () => {
    show({ phone: 688 });
    const sections = createSections(root(), WIDE);
    expect(list()).toHaveAttribute('data-phone', '');
    sections.stop();
  });

  it('leaves the list as it is where an answer would not fit inside the phone', () => {
    show({ said: 570, room: 560 });
    const sections = createSections(root(), WIDE);
    expect(list()).not.toHaveAttribute('data-phone');
    expect(turn()).toEqual(NONE);
    sections.stop();
  });

  it('asks the questions in turn as the visitor scrolls: the last one to have reached the middle of the screen', () => {
    show();
    const sections = createSections(root(), WIDE);
    // The first is asked before it reaches the middle: the phone is never empty.
    sections.frame(frame(16));
    expect(turn()).toEqual(only(0));

    scrolledTo(300, 640, 980, 1320);
    sections.frame(frame(32));
    expect(turn()).toEqual(only(0));

    // The second is at the middle of the screen, to the pixel.
    scrolledTo(60, 400, 740, 1080);
    sections.frame(frame(48));
    expect(turn()).toEqual(only(1));

    scrolledTo(-1000, -660, -320, 20);
    sections.frame(frame(64));
    expect(turn()).toEqual(only(3));

    // And back up.
    scrolledTo(-200, 140, 480, 820);
    sections.frame(frame(80));
    expect(turn()).toEqual(only(1));
    sections.stop();
  });

  it('asks nothing new while the questions are off the screen', () => {
    show();
    const sections = createSections(root(), WIDE);
    list().getBoundingClientRect = () => box(-3000, 1400);
    scrolledTo(-3000, -2660, -2320, -1980);
    sections.frame(frame(16));
    expect(turn()).toEqual(only(0));
    sections.stop();
  });

  it('shows the question the visitor presses, and from then on scrolling asks nothing', async () => {
    show();
    const sections = createSections(root(), WIDE);
    fireEvent.click(buttons()[2]);
    await vi.waitFor(() => expect(turn()).toEqual(only(2)));

    scrolledTo(-1000, -660, -320, 20);
    sections.frame(frame(16));
    expect(turn()).toEqual(only(2));

    fireEvent.click(buttons()[1]);
    await vi.waitFor(() => expect(turn()).toEqual(only(1)));
    sections.stop();
  });

  it('goes on showing the last answer when the visitor un-presses its question', async () => {
    show();
    const sections = createSections(root(), WIDE);
    fireEvent.click(buttons()[2]);
    await vi.waitFor(() => expect(turn()).toEqual(only(2)));
    fireEvent.click(buttons()[2]);
    await vi.waitFor(() => expect(document.querySelector('[data-asked]')).toBeNull());
    await Promise.resolve();
    expect(turn()).toEqual(only(2));
    sections.frame(frame(16));
    expect(turn()).toEqual(only(2));
    sections.stop();
  });

  it('shows a question that was pressed on the plain page, and scrolling asks nothing', () => {
    show();
    fireEvent.click(buttons()[3]);
    const sections = createSections(root(), WIDE);
    expect(turn()).toEqual(only(3));
    scrolledTo(60, 400, 740, 1080);
    sections.frame(frame(16));
    expect(turn()).toEqual(only(3));
    sections.stop();
  });

  it('goes back to the list when the screen stops having room, and to the same question when it has room again', () => {
    show();
    const sections = createSections(root(), WIDE);
    scrolledTo(60, 400, 740, 1080);
    sections.frame(frame(16));
    expect(turn()).toEqual(only(1));

    sections.resize(UPRIGHT);
    expect(list()).not.toHaveAttribute('data-phone');
    expect(turn()).toEqual(NONE);
    // The chat has no turns: a frame writes none.
    sections.frame(frame(32));
    expect(turn()).toEqual(NONE);

    sections.resize(WIDE);
    expect(list()).toHaveAttribute('data-phone', '');
    expect(turn()).toEqual(only(1));
    sections.stop();
  });

  it('measures again when the words change size', () => {
    let said = 300;
    show({ said: () => said });
    const sections = createSections(root(), WIDE);
    expect(list()).toHaveAttribute('data-phone', '');
    said = 600;
    sections.resize();
    expect(list()).not.toHaveAttribute('data-phone');
    sections.stop();
  });

  it('leaves the page as React drew it after stop, and hears no more presses', async () => {
    show();
    const before = root().innerHTML;
    const sections = createSections(root(), WIDE);
    sections.frame(frame(16));
    sections.stop();
    expect(root().innerHTML).toBe(before);

    fireEvent.click(buttons()[1]);
    await Promise.resolve();
    await Promise.resolve();
    expect(turn()).toEqual(NONE);
    expect(list()).not.toHaveAttribute('data-phone');
  });
});
