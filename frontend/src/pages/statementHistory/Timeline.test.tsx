import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { aCoverage, aGroup, aStatement } from '../../test/statementData';
import { mockMatchMedia } from '../../test/mockMatchMedia';
import { timelineRow } from '../../lib/statementTimeline';
import type { AccountCoverage } from '../../api/endpoints';
import type { AccountStatementGroup } from '../../types';
import { Timeline } from './Timeline';
import type { Chosen } from './useStatementPage';

const SMALL = '(max-width: 767.98px)';
const month = (id: string, y: number, m: number, over = {}) => {
  const mm = String(m).padStart(2, '0');
  return aStatement(id, `${y}-${mm}-01`, `${y}-${mm}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`, over);
};
const sbi = aGroup('sbi', 'SBI Savings', [month('aug', 2026, 8), month('oct', 2026, 10), month('nov', 2026, 11), month('old', 2024, 3)]);
const withGap = aCoverage(sbi, [['2026-09-01', '2026-09-30', 1, 2]]);
const onChoose = vi.fn();
const onChooseGap = vi.fn();
let restore = () => {};

function draw(list: [AccountStatementGroup, AccountCoverage | undefined][], over: { chosen?: Chosen; checking?: boolean } = {}) {
  const groups = list.map(([g]) => g);
  const rows = list.map(([g, c]) => timelineRow(g, c));
  const ui = (chosen: Chosen) => <Timeline rows={rows} groups={groups} chosen={chosen} checking={over.checking ?? false} onChoose={onChoose} onChooseGap={onChooseGap} />;
  const view = render(ui(over.chosen ?? null));
  return { rows, again: (chosen: Chosen) => view.rerender(ui(chosen)) };
}

beforeEach(() => { onChoose.mockReset(); onChooseGap.mockReset(); });
afterEach(() => { restore(); restore = () => {}; });

describe('bars and gaps', () => {
  it('are buttons named with account, dates and state', async () => {
    const user = userEvent.setup();
    draw([[sbi, withGap]]);
    await user.click(screen.getByRole('button', { name: 'SBI Savings, Oct, 1 to 31 October 2026' }));
    expect(onChoose).toHaveBeenCalledWith('oct');
    await user.click(screen.getByRole('button', { name: 'SBI Savings, Gap, 1 to 30 September 2026, no statement' }));
    expect(onChooseGap).toHaveBeenCalledWith(expect.objectContaining({ start: '2026-09-01', accountId: 'sbi' }));
    expect(screen.getByRole('heading', { name: '3 statements in 2026' })).toBeInTheDocument();
    expect(screen.getByText(/One stretch isn't covered: SBI Savings, 1 to 30 September\./)).toBeInTheDocument();
  });

  it('joins statements for the same days, opens the newest, then the next on another press', async () => {
    const user = userEvent.setup();
    const twice = aGroup('a', 'Twice', [month('one', 2026, 1), month('two', 2026, 1, { importedAt: '2026-12-09T00:00:00Z' }), month('x', 2026, 2), month('y', 2026, 3)]);
    const { again } = draw([[twice, aCoverage(twice)]]);
    const bar = () => screen.getByRole('button', { name: 'Twice, Jan ×2, 1 to 31 January 2026, 2 statements' });
    expect(bar()).toHaveTextContent('Jan');
    await user.click(bar());
    expect(onChoose).toHaveBeenLastCalledWith('two');
    again({ kind: 'statement', statement: twice.statements[1], group: twice });
    expect(bar()).toHaveAttribute('aria-pressed', 'true');
    await user.click(bar());
    expect(onChoose).toHaveBeenLastCalledWith('one');
  });

  it.each([2024, 2026])('starts 1 March at the March line in %s', (y) => {
    const g = aGroup('a', 'Line', [month('m', y, 3), month('b', y, 4), month('c', y, 5), month('d', y, 6)]);
    draw([[g, aCoverage(g)]]);
    const line = screen.getByText('Mar', { selector: 'span' });
    expect(screen.getByRole('button', { name: new RegExp(`1 to 31 March ${y}`) }).style.left).toBe(line.style.left);
  });

  it('says dates worked out from transactions are about right', () => {
    const csv = aGroup('c', 'Csv', [aStatement('f', null, null), month('b', 2026, 4), month('c', 2026, 5), month('d', 2026, 6)]);
    draw([[csv, aCoverage(csv, [], { f: ['2026-03-04', '2026-03-28'] })]]);
    expect(screen.getByRole('button', { name: 'Csv, Mar, about 4 to 28 March 2026' })).toBeInTheDocument();
  });
});

describe('years', () => {
  it('starts at the newest and stops at both ends, over a year with none', async () => {
    const user = userEvent.setup();
    draw([[sbi, withGap]]);
    expect(screen.getByRole('button', { name: 'Year after' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Year before' }));
    expect(screen.getByRole('heading', { name: 'No statements in 2025' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Year before' }));
    expect(screen.getByRole('heading', { name: '1 statement in 2024' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Year before' })).toBeDisabled();
  });

  it('follows a statement opened from another year', () => {
    const { again } = draw([[sbi, withGap]]);
    again({ kind: 'statement', statement: sbi.statements[3], group: sbi });
    expect(screen.getByRole('button', { name: 'SBI Savings, Mar, 1 to 31 March 2024' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('can be changed while a statement is open', async () => {
    const user = userEvent.setup();
    draw([[sbi, withGap]], { chosen: { kind: 'statement', statement: sbi.statements[2], group: sbi } });
    await user.click(screen.getByRole('button', { name: 'Year before' }));
    expect(screen.getByRole('heading', { name: 'No statements in 2025' })).toBeInTheDocument();
  });

  it('has no arrows when there is one year', () => {
    const g = aGroup('a', 'One', [1, 2, 3, 4].map((m) => month(`m${m}`, 2026, m)));
    draw([[g, aCoverage(g)]]);
    expect(screen.queryByRole('group', { name: 'Year' })).not.toBeInTheDocument();
    expect(screen.getByText(/No gaps between them\./)).toBeInTheDocument();
  });
});

it('never says there are no gaps while checking, or when it could not check', () => {
  const { unmount } = render(<Timeline rows={[timelineRow(sbi, undefined)]} groups={[sbi]} chosen={null} checking onChoose={onChoose} onChooseGap={onChooseGap} />);
  expect(screen.getByText(/Checking for gaps…/)).toBeInTheDocument();
  unmount();
  draw([[sbi, undefined]]);
  expect(screen.getByText(/We couldn't check SBI Savings for gaps\./)).toBeInTheDocument();
  expect(screen.queryByText(/No gaps/)).not.toBeInTheDocument();
});

it('gives a short history a sentence, not a chart', () => {
  const g = aGroup('h', 'HDFC Savings', [month('a', 2026, 10), month('b', 2026, 11)]);
  draw([[g, aCoverage(g)]]);
  expect(screen.getByRole('heading', { name: 'HDFC Savings is covered from 1 Oct to 30 Nov 2026' })).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('is closed on a phone until it is asked for', async () => {
  restore = mockMatchMedia({ [SMALL]: true });
  const user = userEvent.setup();
  draw([[sbi, withGap]]);
  const region = screen.getByRole('region', { name: 'Timeline' });
  expect(within(region).getByRole('heading', { name: '3 statements in 2026' })).toBeInTheDocument();
  expect(within(region).getByText(/One stretch isn't covered/)).toBeInTheDocument();
  expect(within(region).getAllByRole('button')).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Show timeline', expanded: false }));
  expect(screen.getByRole('button', { name: 'Hide timeline', expanded: true })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'SBI Savings, Nov, 1 to 30 November 2026' })).toBeInTheDocument();
});
