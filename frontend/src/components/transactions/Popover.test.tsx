import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { Popover } from './Popover';

afterEach(() => vi.restoreAllMocks());

const show = (side?: 'right') => render(
  <div tabIndex={-1}><Popover name="Dates" trigger="Dates" side={side}>{() => <p>Inside</p>}</Popover></div>,
);
const button = () => screen.getByRole('button', { name: 'Dates' });

/** Safari gives a pressed button no focus: it goes to the nearest thing around it that can take it. */
function pressInSafari(el: HTMLElement) {
  fireEvent.pointerDown(el);
  el.parentElement!.closest<HTMLElement>('[tabindex]')!.focus();
  fireEvent.click(el);
}

it('is closed by its own button in Safari, inside something that takes focus', () => {
  show();
  pressInSafari(button());
  expect(screen.getByRole('dialog', { name: 'Dates' })).toHaveFocus();
  pressInSafari(button());
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('still closes when focus moves on', async () => {
  render(<><Popover name="Dates" trigger="Dates">{() => <p>Inside</p>}</Popover><button type="button">Next</button></>);
  await userEvent.click(button());
  screen.getByRole('button', { name: 'Next' }).focus();
  await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it.each([
  ['past the right side', 270, 586, 'translateX(-212px)'],
  ['past the left side', -40, 276, 'translateX(56px)'],
  ['already inside', 20, 336, ''],
])('stays on a narrow screen: %s', async (_, left, right, transform) => {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(390);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left, right } as DOMRect);
  show();
  await userEvent.click(button());
  expect(screen.getByRole('dialog').style.transform).toBe(transform);
});

it('comes into view when it opens below the screen', async () => {
  const into = vi.fn();
  Element.prototype.scrollIntoView = into;
  show();
  await userEvent.click(button());
  expect(into).toHaveBeenCalledWith({ block: 'nearest' });
  expect(into.mock.contexts[0]).toBe(screen.getByRole('dialog'));
});
