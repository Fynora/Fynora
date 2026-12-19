import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { hero } from '../landing/landing-config';
import { RupeeHeadline } from './RupeeHeadline';

const reel = (container: HTMLElement) => container.querySelector('.rupee-reel') as HTMLElement;

describe('RupeeHeadline', () => {
  it("is the page's main heading, read once as the home page's own sentence", () => {
    render(<RupeeHeadline />);
    expect(screen.getByRole('heading', { level: 1, name: hero.headlineAccent })).toBeInTheDocument();
  });

  it('keeps the moving copy away from screen readers', () => {
    const { container } = render(<RupeeHeadline />);
    expect(reel(container).closest('[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector('a, button, input, [tabindex]')).toBeNull();
  });

  it('goes from the sentence through four sample payments, with their categories, back to the sentence', () => {
    const { container } = render(<RupeeHeadline />);
    expect([...reel(container).children].map((line) => line.textContent)).toEqual([
      'every rupee went.',
      '₹2,450 went.Shopping',
      '₹860 went.Food',
      '₹1,780 went.Utilities',
      '₹649 went.Subscriptions',
      'every rupee went.',
    ]);
    const sentence = reel(container).closest('[aria-hidden="true"]') as HTMLElement;
    expect(`${sentence.firstElementChild?.textContent} ${reel(container).lastElementChild?.textContent}`).toBe(hero.headlineAccent);
  });
});

// Sid, 2026-12-20: it must not keep moving while someone types.
describe('once someone taps a field', () => {
  function renderWithForm() {
    const { container, unmount } = render(
      <><RupeeHeadline /><label>Email<input /></label><label>Code<input /></label><button>Sign in with Apple</button></>,
    );
    return { heading: container.querySelector('.rupee-headline') as HTMLElement, reel: reel(container), unmount };
  }

  it('stops for good, even after they leave the field', async () => {
    const { heading } = renderWithForm();
    expect(heading).not.toHaveClass('is-still');
    await userEvent.click(screen.getByLabelText('Email'));
    expect(heading).toHaveClass('is-still');
    await userEvent.click(document.body);
    expect(heading).toHaveClass('is-still');
  });

  it('rolls from wherever it is to the sentence instead of jumping, and only the first time', async () => {
    const { reel: moving } = renderWithForm();
    moving.style.transform = 'matrix(1, 0, 0, 1, 0, 100)';
    const animate = vi.fn();
    moving.animate = animate;
    await userEvent.click(screen.getByLabelText('Email'));
    await userEvent.click(screen.getByLabelText('Code'));
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledWith(
      [{ transform: 'matrix(1, 0, 0, 1, 0, 100)' }, { transform: 'none' }], expect.objectContaining({ duration: 400 }));
  });

  it('has nothing to roll when it is already resting, as it always is with less motion', async () => {
    const { reel: resting } = renderWithForm();
    resting.style.transform = 'none';
    const animate = vi.fn();
    resting.animate = animate;
    await userEvent.click(screen.getByLabelText('Email'));
    expect(animate).not.toHaveBeenCalled();
  });

  it('carries on when they only tap a button', async () => {
    const { heading } = renderWithForm();
    await userEvent.click(screen.getByRole('button'));
    expect(heading).not.toHaveClass('is-still');
  });

  it('stops listening when it goes', () => {
    const removed = vi.spyOn(document, 'removeEventListener');
    renderWithForm().unmount();
    expect(removed).toHaveBeenCalledWith('focusin', expect.any(Function));
    removed.mockRestore();
  });
});

describe("the headline's styles", () => {
  const css = readFileSync('src/index.css', 'utf8');
  const start = css.indexOf("/*  Sign-in page on phones: the moving headline");
  const block = css.slice(start);

  it('moves by transform only, so nothing fades through weak contrast or shifts the form', () => {
    expect(start).toBeGreaterThan(-1);
    const frames = [...block.matchAll(/@keyframes (rupee-\w+) \{([\s\S]*?\})\s*\}/g)];
    expect(frames.map((f) => f[1])).toEqual(['rupee-reel', 'rupee-tag']);
    for (const [, , body] of frames) {
      const moved = [...body.matchAll(/([\w-]+):/g)].map((m) => m[1]);
      expect(new Set(moved)).toEqual(new Set(['transform', ...(moved.includes('animation-timing-function') ? ['animation-timing-function'] : [])]));
    }
  });

  // Sid, 2026-12-20: on a phone it repeats, the next play starting two seconds after the last one ends.
  it('repeats, resting two seconds on the sentence between plays', () => {
    const seconds = Number(/animation: rupee-reel ([\d.]+)s [\d.]+s infinite/.exec(block)?.[1]);
    const stops = [.../@keyframes rupee-reel \{([\s\S]*?)\n\}/.exec(block)![1].matchAll(/([\d.]+)%[,\s]*(?:[\d.]+%\s*)?\{ transform: translateY\((\S+?)\)/g)];
    const [, restStarts, resting] = stops[stops.length - 1];
    expect(resting).toBe('0');
    expect(seconds * (1 - Number(restStarts) / 100)).toBeCloseTo(2, 1);
    // The categories keep the same beat, or they would drift away from their payments.
    expect(block).toContain(`animation: rupee-tag ${seconds}s infinite backwards`);
  });

  // The first and last lines are the same sentence, so going back to the start cannot be seen.
  it('starts each play on the same sentence the last one ended on', () => {
    const { container } = render(<RupeeHeadline />);
    const lines = [...reel(container).children];
    expect(lines[0].textContent).toBe(lines[lines.length - 1].textContent);
    expect(block).toMatch(/0% \{ transform: translateY\(6em\)/);
    // Five lines of 1.2em.
    expect(lines).toHaveLength(6);
    expect(block).toMatch(/\.rupee-line \{[^}]*height: 1\.2em/);
  });

  it('has no movement left once it is still', () => {
    expect(block).toContain('.rupee-headline.is-still :is(.rupee-reel, .rupee-tag) { animation: none; }');
  });

  it('shows the finished sentence, still, to someone who asked for less motion', () => {
    const reduced = block.slice(block.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reduced).toContain('.rupee-reel, .rupee-tag { animation: none; }');
    // The resting place is the last line, so with no animation that is what shows.
    expect(/\.rupee-reel \{[^}]*\}/.exec(block)?.[0]).toContain('bottom: 0');
    expect(/\.rupee-reel \{[^}]*\}/.exec(block)?.[0]).not.toContain('transform');
  });
});
