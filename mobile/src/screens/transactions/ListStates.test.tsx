import { fireEvent, render, screen as view } from '@testing-library/react-native';
import type { LedgerView } from '../../lib/ledgerView';
import { theAccounts } from '../../test/ledgerData';
import { ListFailed, MoreFailed, Nothing } from './ListStates';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: () => false }));

const shown = (over: Partial<LedgerView> = {}): LedgerView => ({ period: { kind: 'all' }, sortOpen: false, ...over });
const ending = (date: string) => theAccounts.map((a) => ({ ...a, lastStatementPeriodEnd: date }));

function show(over: Partial<Parameters<typeof Nothing>[0]> = {}) {
  const props = { view: shown(), accounts: theAccounts, everyPayment: 12 as number | undefined, onImport: jest.fn(), onClearSearch: jest.fn(), onShowEverything: jest.fn(), ...over };
  render(<Nothing {...props} />);
  return props;
}
const press = (name: string) => fireEvent.press(view.getByRole('button', { name }));

it('says there are no payments yet only when there are none at all', () => {
  const { onImport } = show({ everyPayment: 0, view: shown({ q: 'tea' }) });
  expect(view.getByText('No payments yet')).toBeOnTheScreen();
  expect(view.getByText('Import a bank or card statement and your payments appear here.')).toBeOnTheScreen();
  press('Import a statement');
  expect(onImport).toHaveBeenCalled();
});

it('knows it from the list as well, when nothing narrows it', () => {
  show({ everyPayment: undefined });
  expect(view.getByText('No payments yet')).toBeOnTheScreen();
  view.unmount();
  show({ everyPayment: undefined, view: shown({ type: 'INCOME' }) });
  expect(view.queryByText('No payments yet')).toBeNull();
});

it('names what was searched, and where', () => {
  const { onClearSearch } = show({ view: shown({ q: 'tea', period: { kind: 'month', month: '2026-12' } }) });
  expect(view.getByText('Nothing found for “tea”')).toBeOnTheScreen();
  expect(view.getByText('Looked at December 2026. Try a shorter word, the amount, or the bank reference.')).toBeOnTheScreen();
  press('Clear search');
  expect(onClearSearch).toHaveBeenCalled();
  view.unmount();
  show({ view: shown({ q: 'tea' }) });
  expect(view.getByText(/^Looked at all dates\./)).toBeOnTheScreen();
});

it('says when no statement reaches these dates', () => {
  show({ view: shown({ period: { kind: 'month', month: '2026-12' } }), accounts: ending('2026-10-28') });
  expect(view.getByText('No statement for December 2026')).toBeOnTheScreen();
  expect(view.getByText('The last one stops at 28 Oct 2026. Import a newer one to see later payments.')).toBeOnTheScreen();
  expect(view.getByRole('button', { name: 'Import a statement' })).toBeOnTheScreen();
});

it('says when the filters match nothing, and when the dates hold nothing', () => {
  const december = { kind: 'month', month: '2026-12' } as const;
  const { onShowEverything } = show({ view: shown({ period: december, type: 'INCOME' }), accounts: ending('2026-12-31') });
  expect(view.getByText('No payments match these filters')).toBeOnTheScreen();
  expect(view.getByText('They may be outside December 2026.')).toBeOnTheScreen();
  press('Show everything');
  expect(onShowEverything).toHaveBeenCalled();
  view.unmount();
  show({ view: shown({ period: december }), accounts: ending('2026-12-31') });
  expect(view.getByText('No payments in December 2026')).toBeOnTheScreen();
});

it('says when the list, or more of it, did not load', () => {
  const retry = jest.fn();
  render(<ListFailed onRetry={retry} />);
  expect(view.getByText("We couldn't load your transactions")).toBeOnTheScreen();
  expect(view.getByText("Your saved data isn't affected.")).toBeOnTheScreen();
  press('Try again');
  view.unmount();
  render(<MoreFailed onRetry={retry} />);
  expect(view.getByText("Couldn't load more payments.")).toBeOnTheScreen();
  press('Try again');
  expect(retry).toHaveBeenCalledTimes(2);
});
