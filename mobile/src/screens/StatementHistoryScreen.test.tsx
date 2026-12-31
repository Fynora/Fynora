import type { ReactElement } from 'react';
import { AccessibilityInfo, Keyboard, ScrollView, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, importJobsApi, statementImportsApi, statementRefreshApi, type ImportJobProgress } from '../api/endpoints';
import { AppAlert } from '../lib/appAlert';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { primeReduceTransparency } from '../lib/useReduceTransparency';
import { expectSkeletonNotSpinner, never } from '../test/loadingStates';
import { aCoverage, aGroup, aStatement } from '../test/statementData';
import type { AccountStatementGroup } from '../types';
import { SHEET_CLOSE_MS } from '../components/sheet/FaceSheet';
import { StatementHistoryScreen } from './StatementHistoryScreen';

jest.mock('../api/endpoints', () => ({
  accountsApi: { coverage: jest.fn() },
  entitlementsApi: { mine: jest.fn().mockResolvedValue({ planCode: 'FREE', planName: 'Free', features: {} }) },
  importJobsApi: { recent: jest.fn(), dismiss: jest.fn(), progress: jest.fn(), addHeldPassword: jest.fn() },
  statementImportsApi: { listGroupedByAccount: jest.fn(), reimport: jest.fn(), remove: jest.fn(), downloadFile: jest.fn(), downloadSummary: jest.fn(), transactions: jest.fn() },
  statementRefreshApi: { overview: jest.fn() },
}));
jest.mock('../lib/screenCapture', () => ({ usePreventScreenCapture: jest.fn() }));
const mockTabs = jest.fn();
const mockNavigation = { getParent: () => ({ navigate: mockTabs }), navigate: jest.fn(), setOptions: jest.fn(), isFocused: () => true, addListener: jest.fn() };
let mockParams: { openUploads?: number; accountId?: string; nonce?: number } | undefined;
jest.mock('@react-navigation/native', () => ({ useNavigation: () => mockNavigation, useRoute: () => ({ params: mockParams }) }));

const api = jest.mocked(statementImportsApi);
const coverage = jest.mocked(accountsApi.coverage);
const jobs = jest.mocked(importJobsApi);

const month = (key: string, over = {}) => aStatement(key, `${key}-01`, `${key}-28`, over);
const sbi = aGroup('sbi', 'SBI Savings', [month('2026-01'), month('2026-02'), month('2026-03'), month('2026-05'), month('2026-06')]);
const hdfc = aGroup('hdfc', 'HDFC Savings', [month('2024-05'), month('2025-06', { fileName: 'june-hdfc.pdf' })]);
const held: ImportJobProgress = {
  jobId: 'job-held', fileName: 'held.pdf', status: 'HELD_FOR_TRUST_REVIEW', userStatus: 'HELD_FOR_REVIEW', rowsTotal: null, rowsProcessed: 0,
  createdAt: '2026-12-15T00:00:00Z', startedAt: null, finishedAt: null, importSessionId: null, error: null, correlationId: null,
};

let tree: () => ReactElement;
function show(groups?: AccountStatementGroup[], gaps: Record<string, [string, string][]> = {}) {
  if (groups) {
    api.listGroupedByAccount.mockResolvedValue(groups);
    coverage.mockImplementation((id) => Promise.resolve(aCoverage(groups.find((g) => g.accountId === id)!, gaps[id])));
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  tree = () => <QueryClientProvider client={client}><StatementHistoryScreen /></QueryClientProvider>;
  return render(tree());
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const cards = () => screen.queryAllByTestId(/^account-/).map((x) => x.props.testID);
const typeIn = (text: string) => fireEvent.changeText(screen.getByLabelText('Search statements'), text);

// The app asks this once at launch. Answered mid-test, it swaps every panel for glass, and an element already found is gone.
beforeAll(() => act(async () => primeReduceTransparency()));
beforeEach(() => {
  jest.clearAllMocks();
  mockParams = undefined;
  mockNavigation.addListener.mockReturnValue(() => {});
  jobs.recent.mockResolvedValue([]);
  jest.mocked(statementRefreshApi.overview).mockResolvedValue({ enabled: false, savePasswordAvailable: false, updatable: [], needsPassword: [] });
  api.transactions.mockResolvedValue([]);
  api.listGroupedByAccount.mockReset();
  coverage.mockReset();
});

it('blocks screenshots', async () => {
  show([sbi]);
  await screen.findByText('5 statements in 2026');
  expect(usePreventScreenCapture).toHaveBeenCalled();
});

it('has its parts in order: title, better readings, band, uploads, search, accounts, statements', async () => {
  jest.mocked(statementRefreshApi.overview).mockResolvedValue({ enabled: true, savePasswordAvailable: false, updatable: [{ statementImportId: 's' } as never], needsPassword: [] });
  jobs.recent.mockResolvedValue([held]);
  show([sbi, hdfc], { sbi: [['2026-04-01', '2026-04-30']] });
  await screen.findByText('SBI Savings has no statement for 1 to 30 April.');
  await screen.findByText("1 upload isn't finished");
  await screen.findByText(/An updated reading is ready/);
  const parts = ['Statement History', 'An updated reading is ready', '5 statements in 2026', "1 upload isn't finished", 'Search statements', 'All accounts', 'account-sbi'];
  const found = screen.root.findAll((n) => typeof n.type === 'string').flatMap((n) => {
    const own = [n.props.testID, n.props.accessibilityLabel, [n.props.children].flat().join('')].map(String);
    return parts.filter((part) => own.some((x) => x.startsWith(part)));
  });
  expect([...new Set(found)]).toEqual(parts);
});

describe('loading', () => {
  it('shows the shape of the screen, not a spinner', () => {
    api.listGroupedByAccount.mockReturnValue(never());
    show();
    expectSkeletonNotSpinner();
  });
  it('never calls a failed list empty, keeps the uploads, and tries again', async () => {
    api.listGroupedByAccount.mockRejectedValue(new Error('down'));
    jobs.recent.mockResolvedValue([held]);
    show();
    expect(await screen.findByText("We couldn't load your statements.")).toBeOnTheScreen();
    expect(await screen.findByText("1 upload isn't finished")).toBeOnTheScreen();
    expect(screen.queryByText('Every statement you import is kept here')).toBeNull();
    api.listGroupedByAccount.mockResolvedValue([sbi]);
    coverage.mockResolvedValue(aCoverage(sbi));
    fireEvent.press(button('Try again'));
    expect(await screen.findByText('5 statements in 2026')).toBeOnTheScreen();
  });
  it('reads the list, what it covers and the uploads again on a pull', async () => {
    show([sbi]);
    await screen.findByText('5 statements in 2026');
    const before = [api.listGroupedByAccount, coverage, jobs.recent].map((f) => f.mock.calls.length);
    const control = screen.getByTestId('statement-history-scroll').props.refreshControl as ReactElement<{ onRefresh: () => void }>;
    await act(async () => control.props.onRefresh());
    await waitFor(() => [api.listGroupedByAccount, coverage, jobs.recent].forEach((f, i) => expect(f.mock.calls.length).toBeGreaterThan(before[i])));
  });
  it('says so when a refresh fails, and keeps what it had', async () => {
    show([sbi]);
    await screen.findByText('5 statements in 2026');
    const note = "We couldn't refresh. Showing what was last loaded.";
    expect(screen.queryByText(note)).toBeNull();
    api.listGroupedByAccount.mockRejectedValue(new Error('down'));
    const pull = () => act(async () => (screen.getByTestId('statement-history-scroll').props.refreshControl as ReactElement<{ onRefresh: () => void }>).props.onRefresh());
    await pull();
    expect(await screen.findByText(note)).toBeOnTheScreen();
    expect(screen.getByText('5 statements in 2026')).toBeOnTheScreen();
    api.listGroupedByAccount.mockResolvedValue([sbi]);
    await pull();
    await waitFor(() => expect(screen.queryByText(note)).toBeNull());
  });
  it('explains itself with no statements, and keeps an upload being checked', async () => {
    jobs.recent.mockResolvedValue([held]);
    show([]);
    expect(await screen.findByText('Every statement you import is kept here')).toBeOnTheScreen();
    expect(await screen.findByText("1 upload isn't finished")).toBeOnTheScreen();
    expect(screen.queryByLabelText('Search statements')).toBeNull();
    fireEvent.press(button('Import a statement'));
    expect(mockTabs).toHaveBeenCalledWith('Import');
  });
});

describe('what is listed', () => {
  it('is the newest year, then the year the arrows go to', async () => {
    show([sbi, hdfc]);
    await screen.findByText('5 statements in 2026');
    expect(cards()).toEqual(['account-sbi']);
    fireEvent.press(button('Year 2025'));
    expect(screen.getByText('1 statement in 2025')).toBeOnTheScreen();
    expect(cards()).toEqual(['account-hdfc']);
  });
  it('is every match of a search, in every year, and says when there is none', async () => {
    show([sbi, hdfc], { sbi: [['2026-04-01', '2026-04-30']] });
    await screen.findByText('5 statements in 2026');
    typeIn('may');
    await waitFor(() => expect(cards()).toEqual(['account-sbi', 'account-hdfc']));
    expect(screen.queryByTestId('year-strip')).toBeNull();
    typeIn('june-hdfc');
    await waitFor(() => expect(screen.getAllByTestId(/^statement-2/)).toHaveLength(1));
    typeIn('zzz');
    expect(await screen.findByText('Nothing matches "zzz"')).toBeOnTheScreen();
    fireEvent.press(button('Clear search'));
    await waitFor(() => expect(cards()).toEqual(['account-sbi']));
    expect(screen.getByLabelText('Search statements').props.value).toBe('');
  });
  it('says a search with no match looked in the chosen account only', async () => {
    show([sbi, hdfc]);
    await screen.findByText('5 statements in 2026');
    fireEvent.press(button('SBI Savings'));
    typeIn('june-hdfc');
    expect(await screen.findByText('Nothing in SBI Savings matches "june-hdfc"')).toBeOnTheScreen();
    fireEvent.press(button('Search every account'));
    await waitFor(() => expect(cards()).toEqual(['account-hdfc']));
    expect(screen.getByLabelText('Search statements').props.value).toBe('june-hdfc');
  });
  it('is one account once it is chosen, and says so when that has nothing in the year', async () => {
    show([sbi, hdfc]);
    await screen.findByText('5 statements in 2026');
    fireEvent.press(button('HDFC Savings'));
    expect(button('HDFC Savings')).toBeSelected();
    // It has nothing in 2026, so it moves to its own newest year.
    expect(cards()).toEqual(['account-hdfc']);
    fireEvent.press(button('Year 2026'));
    expect(screen.getByText('HDFC Savings has no statements in 2026')).toBeOnTheScreen();
    fireEvent.press(button('All accounts'));
    expect(cards()).toEqual(['account-sbi']);
  });
  it('is never blank in a year no account has', async () => {
    show([aGroup('a', 'A', [month('2023-01'), month('2025-01')]), aGroup('b', 'B', [month('2025-02')])]);
    await screen.findByText('2 statements in 2025');
    fireEvent.press(button('Year 2024'));
    expect(screen.getByText('Nothing to show for 2024')).toBeOnTheScreen();
  });
  it('is everything for one account with a few statements, with no account buttons', async () => {
    show([hdfc]);
    expect(await screen.findByText(/^HDFC Savings (has|is)/)).toBeOnTheScreen();
    expect(screen.getAllByTestId(/^statement-2/)).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'All accounts' })).toBeNull();
    expect(screen.queryByTestId('year-strip')).toBeNull();
  });
});

// iOS hands out a used text field that keeps the last line height it was given, 32 points after a big
// animated number, which drops the placeholder to the bottom of the box unless the box clears it. 0 does.
it('clears the line height of the search box on iOS', async () => {
  show([sbi]);
  expect(StyleSheet.flatten((await screen.findByLabelText('Search statements')).props.style)).toMatchObject({ fontSize: 14, lineHeight: 0 });
});

it('moves the search box to the top once the keyboard is up, so its results are in sight', async () => {
  const listeners: Record<string, () => void> = {};
  const add = jest.spyOn(Keyboard, 'addListener').mockImplementation((name, fn) => { listeners[name] = fn as () => void; return { remove: jest.fn() } as never; });
  const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: (to: unknown) => void }, 'scrollTo').mockImplementation(() => {});
  try {
    show([sbi]);
    const box = await screen.findByLabelText('Search statements');
    fireEvent(screen.getByTestId('search-box'), 'layout', { nativeEvent: { layout: { x: 0, y: 340, width: 300, height: 44 } } });
    act(() => listeners.keyboardDidShow());
    expect(scrollTo).not.toHaveBeenCalled();
    fireEvent(box, 'focus');
    act(() => listeners.keyboardDidShow());
    expect(scrollTo).toHaveBeenCalledWith({ y: 332, animated: true });
  } finally { add.mockRestore(); scrollTo.mockRestore(); }
});

describe('opening and closing', () => {
  it('opens a gap from the band and from its row', async () => {
    show([sbi], { sbi: [['2026-04-01', '2026-04-30']] });
    fireEvent.press(await screen.findByText("See what's not covered"));
    expect(screen.getByText('No statement here')).toBeOnTheScreen();
    fireEvent.press(button('Close'));
    fireEvent.press(screen.getByTestId('gap-row', { includeHiddenElements: true }));
    expect(screen.getByText('No statement here')).toBeOnTheScreen();
  });
  it('gives a screen reader its row back', async () => {
    const find = jest.spyOn(jest.requireActual<typeof import('react-native')>('react-native'), 'findNodeHandle').mockReturnValue(7);
    const focus = jest.spyOn(AccessibilityInfo, 'setAccessibilityFocus').mockImplementation(() => {});
    show([sbi]);
    fireEvent.press(await screen.findByTestId('statement-2026-03'));
    await act(async () => {});
    focus.mockClear();
    jest.useFakeTimers();
    try {
      fireEvent.press(button('Close'));
      act(() => { jest.advanceTimersByTime(SHEET_CLOSE_MS); });
    } finally { jest.useRealTimers(); }
    expect(focus).toHaveBeenCalledWith(7);
    expect((find.mock.calls.at(-1)![0] as unknown as { props: { testID: string } }).props.testID).toBe('statement-2026-03');
    focus.mockRestore();
    find.mockRestore();
  });
  it('closes and says so when the statement is deleted somewhere else', async () => {
    show([sbi]);
    fireEvent.press(await screen.findByTestId('statement-2026-03'));
    api.listGroupedByAccount.mockResolvedValue([{ ...sbi, statements: sbi.statements.filter((s) => s.id !== '2026-03') }]);
    const control = screen.getByTestId('statement-history-scroll', { includeHiddenElements: true }).props.refreshControl as ReactElement<{ onRefresh: () => void }>;
    await act(async () => control.props.onRefresh());
    expect(await screen.findByText('That statement is no longer here.')).toBeOnTheScreen();
    expect(screen.getByText('4 statements in 2026')).toBeOnTheScreen();
  });
  it('deletes a statement, closes, and does not call it gone', async () => {
    const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    api.remove.mockResolvedValue(undefined as never);
    show([sbi]);
    fireEvent.press(await screen.findByTestId('statement-2026-03'));
    fireEvent.press(button('Delete statement'));
    api.listGroupedByAccount.mockResolvedValue([{ ...sbi, statements: sbi.statements.filter((s) => s.id !== '2026-03') }]);
    await act(async () => { alert.mock.calls[0][2]![1].onPress!(); });
    expect(await screen.findByText('4 statements in 2026')).toBeOnTheScreen();
    expect(screen.queryByText('That statement is no longer here.')).toBeNull();
    alert.mockRestore();
  });
  it('says a download failed when its statement was closed meanwhile', async () => {
    let fail: (e: unknown) => void = () => {};
    api.downloadFile.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    show([sbi]);
    fireEvent.press(await screen.findByTestId('statement-2026-03'));
    fireEvent.press(button('Save or share original'));
    fireEvent.press(button('Close'));
    await act(async () => fail(new Error('down')));
    expect(await screen.findByText("We couldn't open the original file. Please try again.")).toBeOnTheScreen();
  });
});

describe('getting here', () => {
  it('opens the uploads for a push about one', async () => {
    mockParams = { openUploads: 5 };
    jobs.recent.mockResolvedValue([held]);
    show([sbi]);
    expect(await screen.findByText('held.pdf')).toBeOnTheScreen();
  });
  it('closes an open statement and goes to the top for a push that arrives over it', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo').mockImplementation(() => {});
    jobs.recent.mockResolvedValue([held]);
    const { rerender } = show([sbi]);
    fireEvent.press(await screen.findByTestId('statement-2026-03'));
    expect(screen.getByTestId('statement-sheet')).toBeOnTheScreen();
    mockParams = { openUploads: 5 };
    rerender(tree());
    expect(await screen.findByText('held.pdf')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    scrollTo.mockRestore();
  });
  it('closes an open statement when the app goes to another screen, which it would cover', async () => {
    show([sbi]);
    fireEvent.press(await screen.findByTestId('statement-2026-03'));
    expect(button('Close')).toBeOnTheScreen();
    act(() => mockNavigation.addListener.mock.calls.filter(([name]) => name === 'blur').forEach(([, leave]) => leave()));
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  });
  it('opens on the account it was asked for, at its newest year', async () => {
    mockParams = { accountId: 'hdfc', nonce: 1 };
    show([sbi, hdfc]);
    await waitFor(() => expect(cards()).toEqual(['account-hdfc']));
    expect(button('HDFC Savings')).toBeSelected();
    expect(screen.getByTestId('statement-2025-06')).toBeOnTheScreen();
  });
  it('shows everything when it does not have that account', async () => {
    mockParams = { accountId: 'other', nonce: 1 };
    show([sbi, hdfc]);
    await waitFor(() => expect(cards()).toContain('account-sbi'));
    expect(button('All accounts')).toBeSelected();
  });
  it('goes to it again when asked again, over a search, another account and an open statement', async () => {
    const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo').mockImplementation(() => {});
    mockParams = { accountId: 'hdfc', nonce: 1 };
    const { rerender } = show([sbi, hdfc]);
    await screen.findByTestId('statement-2025-06');
    fireEvent.press(button('SBI Savings'));
    typeIn('march');
    fireEvent.press(await screen.findByTestId('statement-2026-03'));
    scrollTo.mockClear();
    mockParams = { accountId: 'hdfc', nonce: 2 };
    rerender(tree());
    await waitFor(() => expect(cards()).toEqual(['account-hdfc']));
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
    expect(screen.getByLabelText('Search statements').props.value).toBe('');
    expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false });
    scrollTo.mockRestore();
  });
  it('has Import in the header', async () => {
    show([sbi]);
    await screen.findByText('5 statements in 2026');
    const { headerRight } = mockNavigation.setOptions.mock.calls[0][0];
    const header = render(headerRight());
    fireEvent.press(within(header.root).getByText('Import'));
    expect(mockTabs).toHaveBeenCalledWith('Import');
  });
  it('lets "Add password" take the first tap with the keyboard open, and keeps the field above it', async () => {
    show([sbi]);
    await screen.findByText('5 statements in 2026');
    expect(screen.getByTestId('statement-history-scroll').props).toMatchObject({ keyboardShouldPersistTaps: 'handled', automaticallyAdjustKeyboardInsets: true });
  });
});
