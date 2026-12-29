import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState, type ComponentProps } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import { headline } from '../../lib/moneyFlow';
import { FynOn, fynAsk } from '../../test/FynOn';
import { mockMatchMedia } from '../../test/mockMatchMedia';
import { categoryId, categoryOf, FLOW_CASES, flowFromCase, flowOf, november, october, reachOf } from '../../test/moneyFlowData';
import { MoneyFlowHero } from './MoneyFlowHero';

const WIDE = '(min-width: 760px)';
const STILL = '(prefers-reduced-motion: reduce)';
type Props = ComponentProps<typeof MoneyFlowHero>;

let restore = () => {};
const screenOf = (over: Record<string, boolean> = {}) => { restore(); restore = mockMatchMedia({ [WIDE]: true, [STILL]: true, ...over }); };
beforeEach(() => screenOf());
afterEach(() => { restore(); restore = () => {}; });

const opened = vi.fn();
function Held(props: Partial<Props>) {
  const [key, setKey] = useState<string | null>(props.selectedKey ?? null);
  return (
    <MemoryRouter>
      <MoneyFlowHero
        month="2026-11" flow={november} plain={null} status="ready" firstLoad={false} toSort={0} onRetry={vi.fn()}
        onOpenCategory={opened} {...props} selectedKey={key} onSelect={(k) => { setKey(k); props.onSelect?.(k); }}
      />
      <button>Below</button>
    </MemoryRouter>
  );
}
const show = (props: Partial<Props> = {}) => { opened.mockClear(); return render(<Held {...props} />); };

const bar = () => screen.getByRole('group', { name: 'Where the money went' });
const partsShown = () => within(bar()).getAllByRole('button');
const part = (name: RegExp) => within(bar()).getByRole('button', { name });
const detail = () => screen.getByTestId('flow-detail');

describe('MoneyFlowHero', () => {
  it.each(FLOW_CASES.map((c) => [c.name, c] as const))('%s: says the sentence, and draws parts that add up', (_, c) => {
    const flow = flowFromCase(c);
    show({ flow, month: c.month });
    expect(screen.getByRole('status')).toHaveTextContent(c.headline);
    if (c.result === 'NOTHING' || c.result === 'INVESTED_ONLY') return expect(screen.queryByRole('group', { name: 'Where the money went' })).toBeNull();
    const total = flow.result.startsWith('KEPT') ? c.shown.income : c.shown.expense;
    if (total === 0) return expect(screen.queryByRole('group', { name: 'Where the money went' })).toBeNull();
    expect(partsShown().reduce((n, b) => n + Number(b.dataset.amount), 0)).toBe(total);
  });

  it('names each part of the bar for a screen reader', () => {
    show();
    expect(partsShown().map((b) => b.getAttribute('aria-label'))).toEqual([
      'Rent, ₹32,000, 22% of what came in', 'Groceries, ₹14,820, 10% of what came in', 'Dining, ₹9,640, 7% of what came in',
      'Shopping, ₹8,215, 6% of what came in', 'Fuel, ₹6,400, 4% of what came in', 'The rest, ₹7,479, 5% of what came in',
      'Invested, ₹20,000, 14% of what came in', 'Left over, ₹46,446, 32% of what came in',
    ]);
  });

  it('names three categories in a list below 760px, and all of them on request', async () => {
    screenOf({ [WIDE]: false });
    show();
    const list = screen.getByRole('group', { name: 'Where the money went' });
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(
      ['Rent₹32,000', 'Groceries₹14,820', 'Dining₹9,640', 'The rest₹22,094', 'Invested₹20,000', 'Left over₹46,446']);
    await userEvent.click(screen.getByRole('button', { name: 'All categories' }));
    const all = screen.getByRole('list', { name: 'All categories' });
    expect(within(all).getAllByRole('listitem')).toHaveLength(7);
    expect(within(all).getByText('Travel')).toBeInTheDocument();
  });

  it('marks where income ends and says how far over it went', () => {
    show({ flow: flowOf({ ...november, result: 'OVERSPENT', shown: { income: 60000, expense: 78554, kept: -18554, leftOver: -18554 } }) });
    expect(screen.getByTestId('income-line')).toHaveTextContent('Income ₹60,000');
    expect(screen.getByTestId('income-line').style.getPropertyValue('--at')).toBe(`${(60000 / 78554) * 100}%`);
    expect(screen.getByTestId('over-line')).toHaveTextContent('₹18,554 over');
    expect(screen.getByTestId('over-line').style.getPropertyValue('--at')).toBe(`${(60000 / 78554) * 100}%`);
  });

  it('starts the red after the money still to be counted', () => {
    show({ flow: flowOf({ ...november, result: 'OVERSPENT_AT_LEAST', shown: { income: 50000, expense: 78554, uncounted: 10000, kept: -28554, leftOver: -28554 } }) });
    expect(screen.getByTestId('over-line')).toHaveTextContent('At least ₹18,554 over');
    expect(screen.getByTestId('over-line').style.getPropertyValue('--at')).toBe(`${(60000 / 78554) * 100}%`);
    expect(screen.getByTestId('income-line').style.getPropertyValue('--at')).toBe(`${(50000 / 78554) * 100}%`);
  });

  it('puts what was kept over its two parts, and says at least when money is waiting', () => {
    const { unmount } = show();
    expect(screen.getByTestId('kept-line')).toHaveTextContent('Kept ₹66,446');
    unmount();
    show({ flow: flowOf({ ...november, result: 'KEPT_AT_LEAST', shown: { ...november.shown, uncounted: 5000 } }) });
    expect(screen.getByTestId('kept-line')).toHaveTextContent('At least ₹66,446 kept');
    expect(screen.queryByText(/% of what came in/)).toBeNull();
  });

  it('reads a chosen part, with its payments one step away', async () => {
    show();
    await userEvent.click(part(/^Groceries/));
    expect(detail()).toHaveTextContent('Groceries ₹14,820, 10% of what came in, after ₹380 back.');
    expect(part(/^Groceries/)).toHaveAttribute('aria-pressed', 'true');
    const link = within(detail()).getByRole('link', { name: 'See payments' });
    expect(link).toHaveAttribute('href', `/app/transactions?categoryId=${categoryId(2)}&from=2026-11-01&to=2026-11-30`);
    await userEvent.click(link);
    expect(opened).toHaveBeenCalledExactlyOnceWith(categoryId(2));
    await userEvent.click(part(/^Groceries/));
    expect(detail()).not.toHaveTextContent('Groceries');
  });

  it('shows a part while the pointer is on it and goes back to the kept one after', async () => {
    show();
    await userEvent.click(part(/^Rent/));
    await userEvent.hover(part(/^Dining/));
    expect(detail()).toHaveTextContent('Dining ₹9,640');
    await userEvent.unhover(part(/^Dining/));
    expect(detail()).toHaveTextContent('Rent ₹32,000');
  });

  it('says what is not a category: Left over, Invested and The rest open no list', async () => {
    show();
    await userEvent.click(part(/^Left over/));
    expect(detail()).toHaveTextContent('Left over ₹46,446, 32% of what came in. Not your bank balance.');
    expect(within(detail()).queryByRole('link')).toBeNull();
    await userEvent.click(part(/^Invested/));
    expect(detail()).toHaveTextContent('Moved into investments this month.');
    expect(within(detail()).queryByRole('link')).toBeNull();
    await userEvent.click(part(/^The rest/));
    expect(within(detail()).queryByRole('link')).toBeNull();
    await userEvent.click(within(detail()).getByRole('button', { name: "See what's in it" }));
    expect(screen.getByRole('list', { name: 'All categories' })).toHaveTextContent('Medical');
  });

  it('moves along the bar with arrow keys, Tab reaches See payments, Escape clears', async () => {
    show();
    await userEvent.tab();
    expect(part(/^Rent/)).toHaveFocus();
    expect(detail()).toHaveTextContent('Rent ₹32,000');
    await userEvent.keyboard('{ArrowRight}');
    expect(part(/^Groceries/)).toHaveFocus();
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(part(/^Left over/)).toHaveFocus();
    await userEvent.keyboard('{Home}{ArrowRight}');
    await userEvent.tab();
    expect(within(detail()).getByRole('link', { name: 'See payments' })).toHaveFocus();
    expect(detail()).toHaveTextContent('Groceries');
    await userEvent.keyboard('{Escape}');
    expect(detail()).not.toHaveTextContent('Groceries');
  });

  it('leaves the bar as one stop for the Tab key', async () => {
    show();
    expect(partsShown().filter((b) => b.tabIndex === 0)).toHaveLength(1);
  });

  it('sends Uncategorized to Sort them only when something is waiting', async () => {
    const flow = flowOf({ result: 'NO_INCOME', shown: { expense: 5000 }, categories: [categoryOf(1, 'Rent', 3000), { ...categoryOf(2, 'Uncategorized', 2000), id: null }] });
    const { unmount } = show({ flow, toSort: 2 });
    await userEvent.click(part(/^Uncategorized/));
    expect(within(detail()).getByRole('link', { name: 'Sort them' })).toHaveAttribute('href', '/app/transactions?sort=1');
    unmount();
    show({ flow, toSort: 0 });
    await userEvent.click(part(/^Uncategorized/));
    expect(within(detail()).queryByRole('link')).toBeNull();
  });

  it('keeps ₹12,34,56,789 whole beside a 40-letter category name', () => {
    const name = 'Everything for the new house and garden!';
    expect(name).toHaveLength(40);
    for (const wide of [true, false]) {
      screenOf({ [WIDE]: wide });
      const { unmount } = show({ flow: flowOf({ result: 'NO_INCOME', shown: { expense: 123456789 }, categories: [categoryOf(1, name, 123456789)] }) });
      const amount = screen.getAllByText('₹12,34,56,789').filter((el) => el.closest('[data-part-label]'));
      expect(amount).toHaveLength(1);
      expect(amount[0]).toHaveClass('whitespace-nowrap');
      expect(amount[0]).not.toHaveClass('truncate');
      expect(screen.getByText(name, { selector: '[data-part-label] *' })).toHaveClass('truncate');
      unmount();
    }
  });

  it('counts the amounts up without telling a screen reader, and only on the first load', async () => {
    screenOf({ [STILL]: false });
    const { unmount } = show({ firstLoad: true });
    const spoken: string[] = [];
    const status = screen.getByRole('status');
    const seen = new MutationObserver(() => spoken.push(status.textContent ?? ''));
    seen.observe(status, { childList: true, characterData: true, subtree: true });
    const sentence = screen.getByTestId('flow-sentence');
    expect(sentence).toHaveAttribute('aria-hidden', 'true');
    expect(sentence).not.toHaveTextContent('₹66,446');
    await waitFor(() => expect(sentence).toHaveTextContent('You kept ₹66,446 of the ₹1,45,000 that came in.'));
    expect(status).toHaveTextContent(headline(november));
    expect(spoken).toEqual([]);
    seen.disconnect();
    unmount();
    show({ firstLoad: false });
    expect(screen.getByTestId('flow-sentence')).toHaveTextContent('₹66,446');
  });

  it('shows finished figures at once when less movement is asked for', () => {
    show({ firstLoad: true });
    expect(screen.getByTestId('flow-sentence')).toHaveTextContent('You kept ₹66,446');
  });

  it('reshapes the bar for a change of month, and not for finding out how much room there is', () => {
    const base: Props = { month: '2026-11', flow: november, plain: null, status: 'ready', firstLoad: true, toSort: 0, selectedKey: null, onSelect: () => {}, onOpenCategory: () => {}, onRetry: () => {} };
    const page = (p: Props) => <MemoryRouter><MoneyFlowHero {...p} /></MemoryRouter>;
    const { rerender } = render(page(base));
    expect(bar()).not.toHaveClass('is-reshaping');
    rerender(page({ ...base, month: '2026-10', flow: october }));
    expect(bar()).toHaveClass('is-reshaping');
    rerender(page(base));
    expect(bar()).toHaveClass('is-reshaping');
  });

  it('keeps the same bar when the month changes, so it reshapes', () => {
    const base: Props = { month: '2026-11', flow: november, plain: null, status: 'ready', firstLoad: false, toSort: 0, selectedKey: null, onSelect: () => {}, onOpenCategory: () => {}, onRetry: () => {} };
    const page = (p: Props) => <MemoryRouter><MoneyFlowHero {...p} /></MemoryRouter>;
    const { rerender } = render(page(base));
    const rent = part(/^Rent/);
    rerender(page({ ...base, month: '2026-10', flow: october }));
    expect(part(/^Rent/)).toBe(rent);
    expect(screen.getByRole('status')).toHaveTextContent(headline(october));
  });

  it('says what the sentence leaves out, with somewhere to go', () => {
    show({
      flow: flowOf({
        ...november, result: 'KEPT_AT_LEAST', uncountedReason: 'PERSON_INFLOW', shown: { ...november.shown, uncounted: 80000 },
        reach: reachOf({ code: 'STATEMENTS_MISSING', behind: [{ accountId: 'a', name: 'HDFC Card', through: '2026-11-10' }] }),
      }),
    });
    expect(screen.getByText("₹80,000 more came in and isn't counted yet. Mostly money received from people.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tell us what it is' })).toHaveAttribute('href', '/app/money-review?start=2026-11-01&end=2026-11-30');
    expect(screen.getByText("HDFC Card's statements stop on 10 Nov. These figures may change.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Import it' })).toHaveAttribute('href', '/app/import');
  });

  it('shows Why? only when it is given what changed', async () => {
    const { unmount } = show({ movers: [
      { category: 'Medical', currentAmount: 4300, priorAmount: 25800, pctChange: -83 },
      { category: 'Shopping', currentAmount: 8215, priorAmount: 6200, pctChange: 33 },
      { category: 'Rent', currentAmount: 32000, priorAmount: 32000.2, pctChange: 0 },
    ] });
    const why = screen.getByRole('button', { name: 'Why expenses changed' });
    expect(why).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(why);
    expect(screen.getByText('Compared with October: Medical ₹21,500 less, Shopping ₹2,015 more.')).toBeInTheDocument();
    unmount();
    show();
    expect(screen.queryByRole('button', { name: 'Why expenses changed' })).toBeNull();
  });

  it('explains how it is worked out', async () => {
    show();
    const how = screen.getByRole('button', { name: 'How this is worked out' });
    await userEvent.click(how);
    expect(how).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText("We compare totals for the month. We don't trace whether this month's income paid for an investment.")).toBeInTheDocument();
    expect(screen.getByText("Left over isn't your bank balance. Some may have paid an earlier card bill or moved to another account.")).toBeInTheDocument();
  });

  it('holds no figures while a month loads', () => {
    show({ status: 'loading', flow: null });
    const hero = screen.getByRole('region', { name: 'Money flow' });
    expect(hero).toHaveAttribute('aria-busy', 'true');
    expect(hero.textContent).not.toContain('₹');
    expect(screen.getByRole('status')).toHaveTextContent('Loading November 2026');
  });

  it('says so when nothing could be loaded, and tries again', async () => {
    const onRetry = vi.fn();
    show({ status: 'failed', flow: null, onRetry });
    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your money flow. Your saved data isn't affected. Check your connection and try again.");
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('gives income and expenses plainly when there is no money flow, or one it does not know', () => {
    const { unmount } = show({ flow: null, plain: { income: 145000.4, expense: 78554 } });
    expect(screen.getByRole('region', { name: 'Money flow' })).toHaveTextContent('Income₹1,45,000Expenses₹78,554');
    expect(screen.queryByTestId('flow-sentence')).toBeNull();
    expect(screen.queryByRole('group')).toBeNull();
    unmount();
    show({ flow: flowOf({ ...november, result: 'ADDED_LATER' as never }) });
    expect(screen.getByRole('region', { name: 'Money flow' })).toHaveTextContent('Income₹1,45,000Expenses₹78,554');
    expect(screen.queryByRole('group')).toBeNull();
  });

  it.each([true, false])('has no accessibility faults (wide: %s)', async (wide) => {
    screenOf({ [WIDE]: wide });
    const { container } = show({ selectedKey: categoryId(2) });
    await act(async () => {});
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' ')}`)).toEqual([]);
  });
});

describe('asking Fyn from the money flow', () => {
  it('asks about the month, and about the category being read', async () => {
    render(<FynOn><Held /></FynOn>);
    await userEvent.click(screen.getByRole('button', { name: 'Ask Fyn about November' }));
    expect(fynAsk).toHaveBeenLastCalledWith({ text: 'How much did I spend in November 2026?', lookup: 'SPENDING', categories: [], from: '2026-11', to: '2026-11' });
    expect(within(detail()).queryByRole('button', { name: /Ask Fyn/ })).toBeNull();
    await userEvent.click(part(/^Rent/));
    await userEvent.click(within(detail()).getByRole('button', { name: 'Ask Fyn about Rent' }));
    expect(fynAsk).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'How much went to Rent in November 2026?', categories: ['Rent'] }));
    await userEvent.click(part(/^Left over/));
    expect(within(detail()).queryByRole('button', { name: /Ask Fyn/ })).toBeNull();
  });
  it('offers nothing while Fyn is as before', () => {
    show();
    expect(screen.queryByRole('button', { name: /Ask Fyn/ })).toBeNull();
  });
});
