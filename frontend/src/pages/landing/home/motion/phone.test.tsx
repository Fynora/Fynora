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

  /** `said` is how tall each question and its answer are together in the phone; `pairs` gives each its own. */
  function show({ phone = 600, said = 300, room = 560, pairs }: { phone?: Size; said?: Size; room?: Size; pairs?: number[] } = {}) {
    render(
      <div data-home-film="" className="home-film" data-film="on">
        <AskFynSection />
      </div>,
    );
    sized(one('.hf-phone'), { offsetHeight: phone });
    all('[data-answer]').forEach((answer, i) => {
      sized(answer, { clientHeight: room });
      sized(answer.querySelector('.hf-me')!, { offsetTop: 40 });
      sized(answer.querySelector('.hf-fyn')!, { offsetTop: 40, offsetHeight: pairs ? pairs[i] : said });
    });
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

  it('shows the questions beside a phone where the phone fits, with nothing asked yet', () => {
    show();
    const sections = createSections(root(), WIDE);
    expect(list()).toHaveAttribute('data-phone', '');
    expect(turn()).toEqual(NONE);
    sections.stop();
  });

  it("draws the phone's name and its box to type in inside the frame, and they are nothing to a screen reader", () => {
    show();
    const handset = one('.hf-phone');
    expect(handset).toHaveAttribute('aria-hidden', 'true');
    expect([...handset.children].map((child) => child.textContent)).toEqual(['Ask Fyn', 'Ask about your money']);
    expect(handset.querySelector('input, button, a')).toBeNull();
  });

  const older = () => all('.hf-question').map((question) => question.hasAttribute('data-old'));
  const fresh = () => all('.hf-question').map((question) => question.hasAttribute('data-new'));
  const raised = () => all('[data-answer]').map((answer) => answer.style.getPropertyValue('--hf-up'));
  const figures = () => all('[data-answer] b').map((figure) => figure.textContent);
  const pose = () => list().style.getPropertyValue('--hf-pose');
  const section = () => one('#ask-fyn');

  it('keeps the earlier questions and answers above the newest, each moved up by what came after it', () => {
    show({ pairs: [120, 140, 160, 180] });
    const sections = createSections(root(), WIDE);
    scrolledTo(-1000, -660, 300, 1080);
    sections.frame(frame(16));
    expect(turn()).toEqual(only(2));
    expect(older()).toEqual([true, true, false, false]);
    // 16px stand between one answer and the next question.
    expect(raised()).toEqual(['-332px', '-176px', '0px', '0px']);

    // Back at the first: nothing is above it, and nothing is moved.
    scrolledTo(300, 640, 980, 1320);
    sections.frame(frame(32));
    expect(turn()).toEqual(only(0));
    expect(older()).toEqual(NONE);
    expect(raised()).toEqual(['0px', '0px', '0px', '0px']);
    sections.stop();
  });

  it('marks the newest as new when it was asked going forward, and not when the visitor went back to it', async () => {
    show();
    const sections = createSections(root(), WIDE);
    // Before the first question is well on the screen nothing has arrived.
    scrolledTo(700, 1040, 1380, 1720);
    sections.frame(frame(16));
    expect(turn()).toEqual(NONE);
    expect(fresh()).toEqual(NONE);

    scrolledTo(500, 840, 1180, 1520);
    sections.frame(frame(32));
    expect(fresh()).toEqual(only(0));

    scrolledTo(60, 400, 740, 1080);
    sections.frame(frame(48));
    expect(fresh()).toEqual(only(1));

    scrolledTo(300, 640, 980, 1320);
    sections.frame(frame(64));
    expect(turn()).toEqual(only(0));
    expect(fresh()).toEqual(NONE);

    fireEvent.click(buttons()[3]);
    await vi.waitFor(() => expect(turn()).toEqual(only(3)));
    expect(fresh()).toEqual(only(3));
    sections.stop();
  });

  it("counts the newest answer's figure up from nothing, a moment after it is asked, and it is not read out meanwhile", () => {
    show();
    const real = figures();
    const sections = createSections(root(), WIDE);
    const first = one('[data-answer="0"] b');
    sections.frame(frame(1000));
    expect(first).toHaveTextContent(real[0]!.replace(/\d[\d,]*/, '0'));
    expect(first).toHaveAttribute('aria-hidden', 'true');
    // It waits while its bubble comes in.
    sections.frame(frame(1419));
    expect(first).toHaveTextContent(real[0]!.replace(/\d[\d,]*/, '0'));

    sections.frame(frame(1420 + 300));
    const part = Number(first.textContent!.replace(/\D/g, ''));
    const whole = Number(real[0]!.replace(/\D/g, ''));
    expect(part).toBeGreaterThan(0);
    expect(part).toBeLessThan(whole);

    sections.frame(frame(1420 + 900));
    expect(figures()).toEqual(real);
    expect(first).not.toHaveAttribute('aria-hidden');
    // The others were never touched.
    sections.frame(frame(5000));
    expect(figures()).toEqual(real);
    sections.stop();
  });

  it('keeps the words after a figure while it counts', async () => {
    show();
    const real = figures();
    const sections = createSections(root(), WIDE);
    fireEvent.click(buttons()[3]);
    await vi.waitFor(() => expect(turn()).toEqual(only(3)));
    sections.frame(frame(16));
    expect(real[3]).toMatch(/\d\D+$/);
    expect(figures()[3]).toBe(real[3]!.replace(/\d[\d,]*/, '0'));
    sections.stop();
  });

  it('puts a figure back at once when another question is asked before its count is over, and when the film stops', () => {
    show();
    const before = root().innerHTML;
    const real = figures();
    const sections = createSections(root(), WIDE);
    sections.frame(frame(1000));
    sections.frame(frame(1600));
    expect(figures()[0]).not.toBe(real[0]);

    scrolledTo(60, 400, 740, 1080);
    sections.frame(frame(1616));
    expect(figures()[0]).toBe(real[0]);
    expect(one('[data-answer="0"] b')).not.toHaveAttribute('aria-hidden');
    expect(figures()[1]).not.toBe(real[1]);

    sections.stop();
    expect(root().innerHTML).toBe(before);
  });

  it('turns the phone to face the visitor as the section comes up the screen, and away as it leaves', () => {
    show();
    const sections = createSections(root(), WIDE);
    section().getBoundingClientRect = () => box(H - 1, 2000);
    sections.frame(frame(16));
    expect(pose()).toBe('translateY(90px) rotateY(50deg) rotateX(22deg) rotateZ(-9deg)');

    // Half-way through: at rest, a little turned.
    section().getBoundingClientRect = () => box(-600, 2000);
    sections.frame(frame(32));
    expect(pose()).toBe('translateY(0px) rotateY(-12deg) rotateX(4deg) rotateZ(1.5deg)');

    section().getBoundingClientRect = () => box(-1999, 2000);
    sections.frame(frame(48));
    expect(pose()).toBe('translateY(0px) rotateY(-48deg) rotateX(4deg) rotateZ(1.5deg)');

    // Off the screen it is left alone.
    section().getBoundingClientRect = () => box(-5000, 2000);
    sections.frame(frame(64));
    expect(pose()).toBe('translateY(0px) rotateY(-48deg) rotateX(4deg) rotateZ(1.5deg)');
    sections.stop();
    expect(pose()).toBe('');
  });

  it('turns the phone a little towards a mouse, never a finger, and only where pointers lean things', () => {
    show();
    const sections = createSections(root(), WIDE, { leans: true });
    section().getBoundingClientRect = () => box(-600, 2000);
    const settle = () => {
      for (let i = 1; i <= 300; i++) sections.frame({ y: 0, dt: 16, t: 16 * i });
      return /rotateY\((-?[\d.]+)deg\) rotateX\((-?[\d.]+)deg\)/.exec(pose())!.slice(1).map(Number);
    };
    fireEvent.pointerMove(root(), { clientX: W, clientY: H, pointerType: 'touch' });
    expect(settle()).toEqual([-12, 4]);

    // At the right-hand foot of the screen: 8 degrees more across, 5 less up.
    fireEvent.pointerMove(root(), { clientX: W, clientY: H, pointerType: 'mouse' });
    const [across, up] = settle();
    expect(across).toBeCloseTo(-4, 1);
    expect(up).toBeCloseTo(-1, 1);
    sections.stop();

    cleanup();
    show();
    const still = createSections(root(), WIDE);
    section().getBoundingClientRect = () => box(-600, 2000);
    fireEvent.pointerMove(root(), { clientX: W, clientY: H, pointerType: 'mouse' });
    still.frame(frame(16));
    still.frame(frame(32));
    expect(pose()).toBe('translateY(0px) rotateY(-12deg) rotateX(4deg) rotateZ(1.5deg)');
    still.stop();
  });

  it('stands the phone beside the heading: the words keep to their column and the phone is lifted to their top', () => {
    show();
    const wrap = one('#ask-fyn .hf-wrap');
    wrap.firstElementChild!.getBoundingClientRect = () => box(280, 80);
    const sections = createSections(root(), WIDE);
    expect(wrap).toHaveAttribute('data-beside', '');
    expect(list().style.getPropertyValue('--hf-lift')).toBe('220px');

    sections.resize(UPRIGHT);
    expect(wrap).not.toHaveAttribute('data-beside');
    expect(list().style.getPropertyValue('--hf-lift')).toBe('');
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
    expect(turn()).toEqual(NONE);
    sections.frame(frame(24));
    expect(turn()).toEqual(only(1));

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

  it("counts only the room between the phone's name and its box: an answer as tall as that fits, one a pixel taller does not", () => {
    for (const [said, fits] of [
      [343, true],
      [344, false],
    ] as const) {
      show({ said, room: 560 });
      for (const answer of all('[data-answer]')) {
        answer.style.paddingTop = '128px';
        answer.style.paddingBottom = '89px';
      }
      const sections = createSections(root(), WIDE);
      expect(list().hasAttribute('data-phone'), `an answer ${said}px tall`).toBe(fits);
      sections.stop();
      cleanup();
    }
  });

  it('asks the questions in turn as the visitor scrolls: the first once it is well on the screen, then the last one to have reached the middle', () => {
    show();
    const sections = createSections(root(), WIDE);
    // Until the first question is 72% of the way down the screen or higher, the phone's chat is empty.
    scrolledTo(577, 917, 1257, 1597);
    sections.frame(frame(8));
    expect(turn()).toEqual(NONE);
    scrolledTo(576, 916, 1256, 1596);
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

    // And above the first again: the chat is empty, as it began.
    scrolledTo(600, 940, 1280, 1620);
    sections.frame(frame(96));
    expect(turn()).toEqual(NONE);
    expect(older()).toEqual(NONE);
    sections.stop();
  });

  it('asks nothing new while the questions are off the screen', () => {
    show();
    const sections = createSections(root(), WIDE);
    sections.frame(frame(8));
    expect(turn()).toEqual(only(0));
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
