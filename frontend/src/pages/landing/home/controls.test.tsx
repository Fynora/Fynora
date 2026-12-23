import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MotionSwitch, SkipButton } from './controls';
import type { MotionState } from './motion';

const FILM_ON: MotionState = { film: true, canRun: true, reason: null, step: 0 };

describe('the motion switch', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('says what is true now and is announced as a switch named Motion', async () => {
    const onChange = vi.fn();
    render(<MotionSwitch state={FILM_ON} onChange={onChange} />);
    const s = screen.getByRole('switch', { name: 'Motion' });
    expect(s).toHaveTextContent('Motion on');
    expect(s).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(s);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it('reads "Motion off" once the visitor has switched it off, and a press asks for it back', async () => {
    const onChange = vi.fn();
    render(<MotionSwitch state={{ film: false, canRun: true, reason: 'motion-off', step: 0 }} onChange={onChange} />);
    const s = screen.getByRole('switch', { name: 'Motion' });
    expect(s).toHaveTextContent('Motion off');
    expect(s).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(s);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  // A visitor who arrived part-way down has the plain page, but has switched nothing off.
  it('reads "Motion on" while the film only waits for the top of the page', () => {
    render(<MotionSwitch state={{ film: false, canRun: true, reason: 'scrolled', step: 0 }} onChange={() => {}} />);
    expect(screen.getByRole('switch', { name: 'Motion' })).toHaveTextContent('Motion on');
  });

  it('is not there when the film cannot run at all', () => {
    render(<MotionSwitch state={{ film: false, canRun: false, reason: 'reduced-motion', step: 0 }} onChange={() => {}} />);
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('is a real button, so the keyboard works it', async () => {
    const onChange = vi.fn();
    render(<MotionSwitch state={FILM_ON} onChange={onChange} />);
    await userEvent.tab();
    expect(screen.getByRole('switch', { name: 'Motion' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('Skip', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  const box = (top: number): DOMRect => ({ top, bottom: top + 400, left: 0, right: 0, width: 0, height: 400, x: 0, y: top, toJSON: () => ({}) });

  it('names Skip for screen readers and scrolls to the next section', async () => {
    const target = document.createElement('section');
    target.id = 'next-part';
    target.getBoundingClientRect = () => box(1830);
    document.body.append(target);
    vi.spyOn(window, 'scrollY', 'get').mockReturnValue(2000);
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

    render(<SkipButton to="next-part" />);
    const skip = screen.getByRole('button', { name: 'Skip this part' });
    expect(skip).toHaveTextContent('Skip');
    await userEvent.click(skip);
    // The top of the target on the page: where it is on the screen, and how far the page is scrolled.
    expect(scrollTo).toHaveBeenCalledWith({ top: 3830 });
  });

  it('does nothing when the part it points at is not on the page', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    render(<SkipButton to="not-there" />);
    await userEvent.click(screen.getByRole('button', { name: 'Skip this part' }));
    expect(scrollTo).not.toHaveBeenCalled();
  });
});
