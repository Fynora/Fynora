import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { accountsApi, entitlementsApi, importJobsApi, statementImportsApi, statementRefreshApi } from '../api/endpoints';
import {
  ENTITLEMENT_REQUIRED, NOT_FOUND, PDF_PASSWORD_INVALID, PDF_PASSWORD_REQUIRED, RATE_LIMITED, STATEMENT_SUMMARY_TOO_LARGE,
} from '../api/errorCodes';
import { ThemeProvider } from '../context/ThemeContext';
import { axeViolations } from '../test/a11y.measure';
import { mockMatchMedia } from '../test/mockMatchMedia';
import { aCoverage, aGroup, aStatement, aTransaction } from '../test/statementData';
import type { AccountStatementGroup } from '../types';
import StatementHistory from './StatementHistory';

vi.mock('../api/endpoints', () => ({
  statementImportsApi: {
    listGroupedByAccount: vi.fn(), transactions: vi.fn(), reimport: vi.fn(), remove: vi.fn(), downloadFile: vi.fn(), downloadSummary: vi.fn(),
  },
  accountsApi: { coverage: vi.fn() },
  categoriesApi: { list: vi.fn().mockResolvedValue([]) },
  entitlementsApi: { mine: vi.fn() },
  importJobsApi: { recent: vi.fn(), dismiss: vi.fn() },
  statementRefreshApi: { overview: vi.fn() },
}));

const WIDE = '(min-width: 1240px)';
const LOCKED = 'AAAA1234';
const nov = aStatement('nov', '2026-11-01', '2026-11-30', {
  fileName: 'Card%20Statement.pdf', displayTitle: 'Axis Savings \u2022\u20221234', displaySubtitle: 'Nov 2026 statement',
  downloadFileName: 'Fynora_Axis_S_1234_Nov2026.pdf', summaryFileName: 'Fynora_Axis_S_1234_Nov2026_Summary.pdf',
});
const oct = aStatement('oct', '2026-10-01', '2026-10-31');
const axis = aGroup('axis', 'Axis Savings', [nov, oct]);
const free = { planCode: 'FREE', planName: 'Free', features: {} };
const plus = { planCode: 'PLUS', planName: 'Plus', features: { STATEMENT_SUMMARY_PDF: true, EXTENDED_HISTORY: true } };
const staged = { staging: { rows: [], totalParsed: 0 }, accountId: 'axis', accountName: 'Axis Savings' } as never;
const refuse = (errorCode: string, status = 400) => ({ response: { status, data: { errorCode, message: 'server copy' } } });
const serve = (...groups: AccountStatementGroup[]) => {
  vi.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue(groups);
  vi.mocked(accountsApi.coverage).mockImplementation((id) => Promise.resolve(aCoverage(groups.find((g) => g.accountId === id)!)));
};

let restore = () => {};
let at: ReturnType<typeof useLocation>;
const Where = () => { at = useLocation(); return null; };

function draw(path = '/app/statements', client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <ThemeProvider><QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}><StatementHistory /><Where /></MemoryRouter>
    </QueryClientProvider></ThemeProvider>,
  );
}
const details = () => screen.findByRole('dialog', { name: 'Statement details' });

/** Opens November's details, then presses one of its buttons. */
async function inDetails(user: ReturnType<typeof userEvent.setup>, button: RegExp | string) {
  draw('/app/statements?statement=nov');
  await user.click(within(await details()).getByRole('button', { name: button }));
}

beforeEach(() => {
  for (const f of [...Object.values(statementImportsApi), accountsApi.coverage]) vi.mocked(f as () => unknown).mockReset();
  serve(axis);
  vi.mocked(statementImportsApi.transactions).mockResolvedValue([aTransaction('1', '2026-11-02', 10), aTransaction('2', '2026-11-03', 20)]);
  vi.mocked(importJobsApi.recent).mockReset().mockResolvedValue([]);
  vi.mocked(entitlementsApi.mine).mockReset().mockResolvedValue(plus as never);
  vi.mocked(statementRefreshApi.overview).mockReset().mockResolvedValue({ enabled: false, savePasswordAvailable: false, updatable: [], needsPassword: [] } as never);
});
afterEach(() => { restore(); restore = () => {}; });

describe('the page', () => {
  it('shows its shape while loading', () => {
    vi.mocked(statementImportsApi.listGroupedByAccount).mockReturnValue(new Promise(() => {}));
    draw();
    expect(screen.getByText('Loading statement history')).toBeInTheDocument();
    expect(screen.queryByText(/No statements|kept here/)).not.toBeInTheDocument();
  });

  it('says the list could not be loaded, never that there are none, and loads on a retry', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.listGroupedByAccount).mockRejectedValueOnce(new Error('offline'));
    draw();
    expect(await screen.findByRole('heading', { name: "We couldn't load your statements." })).toBeInTheDocument();
    expect(screen.queryByText(/No statements|kept here/)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Axis Savings' })).toBeInTheDocument();
  });

  it('says a refresh failed, keeps what it had, and drops the message once a retry works', async () => {
    const user = userEvent.setup();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    draw('/app/statements', client);
    await screen.findByRole('heading', { name: 'Axis Savings' });
    const note = "We couldn't refresh. Showing what was last loaded.";
    expect(screen.queryByText(note)).not.toBeInTheDocument();
    vi.mocked(statementImportsApi.listGroupedByAccount).mockRejectedValueOnce(new Error('offline'));
    await act(() => client.invalidateQueries({ queryKey: ['statement-imports'] }));
    expect(await screen.findByText(note)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Axis Savings' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByText(note)).not.toBeInTheDocument());
    expect(screen.getByRole('heading', { name: 'Axis Savings' })).toBeInTheDocument();
  });

  it('invites a first import when there is nothing yet', async () => {
    const user = userEvent.setup();
    serve();
    draw();
    expect(await screen.findByRole('heading', { name: 'Every statement you import is kept here' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Timeline' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Import your first statement' }));
    expect(at.pathname).toBe('/app/import');
  });

  it('keeps "can read better now" above the timeline', async () => {
    vi.mocked(statementRefreshApi.overview).mockResolvedValue({ enabled: true, savePasswordAvailable: false, updatable: [{ statementImportId: 'nov', fileName: 'x.pdf', differences: 1 }], needsPassword: [] } as never);
    draw();
    const timeline = await screen.findByRole('region', { name: 'Timeline' });
    const update = await screen.findByRole('button', { name: /update/i });
    expect(update.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('works with a server that sends none of the new facts', async () => {
    const { supersededBy: _a, sameFileAs: _b, ...plain } = { ...nov, supersededBy: null, sameFileAs: null };
    vi.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue([{ ...axis, statements: [plain, oct] }]);
    const cover = aCoverage(axis, [['2026-09-01', '2026-09-30']]);
    vi.mocked(accountsApi.coverage).mockResolvedValue({ ...cover, gaps: cover.gaps.map(({ gapStart, gapEnd, daysMissing, delta }) => ({ gapStart, gapEnd, daysMissing, delta })) });
    draw('/app/statements?statement=nov');
    expect(within(await details()).getByRole('heading', { name: 'Nov 2026 statement' })).toBeInTheDocument();
  });

  it('opens the newest beside the list on a wide screen, and nothing on a small one', async () => {
    const { unmount } = draw();
    await screen.findByRole('heading', { name: 'Axis Savings' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    unmount();
    restore = mockMatchMedia({ [WIDE]: true });
    draw();
    const beside = await screen.findByRole('region', { name: 'Statement details' });
    expect(within(beside).getByRole('heading', { name: 'Nov 2026 statement' })).toBeInTheDocument();
    expect(within(beside).queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();
  });

  it('opens a row, and gives focus back to it', async () => {
    const user = userEvent.setup();
    draw();
    await user.click(await screen.findByRole('button', { name: /^oct\.pdf/ }));
    expect(at.search).toBe('?statement=oct');
    await user.click(within(await details()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /^oct\.pdf/ })).toHaveFocus();
  });

  it.each([true, false])('has nothing axe can fault (wide: %s)', async (wide) => {
    restore = mockMatchMedia({ [WIDE]: wide });
    const { container } = draw('/app/statements?statement=nov');
    await screen.findByText('2 transactions from this statement');
    expect((await axeViolations(container)).map((v) => v.id)).toEqual([]);
  });
});

describe('import again', () => {
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    await inDetails(user, 'Import this file again');
    return screen.findByRole('alertdialog', { name: 'Import Axis Savings, Nov 2026 statement again?' });
  };

  it('says what will happen, then tries without a password and hands over to Import', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.reimport).mockResolvedValue(staged);
    const box = await open(user);
    expect(box).toHaveTextContent('Fynora reads the stored file again and shows you what it found. Nothing changes until you confirm.');
    expect(box).toHaveTextContent('The statement you have stays, and the new one is added beside it.');
    expect(within(box).queryByLabelText('Statement password')).not.toBeInTheDocument();
    expect(statementImportsApi.reimport).not.toHaveBeenCalled();
    await user.click(within(box).getByRole('button', { name: 'Read it again' }));
    await waitFor(() => expect(at.pathname).toBe('/app/import'));
    expect(statementImportsApi.reimport).toHaveBeenCalledExactlyOnceWith('nov', undefined);
    expect(at.state).toEqual({ kind: 'reimport', reimportId: 'nov', staging: { rows: [], totalParsed: 0 }, accountId: 'axis', accountName: 'Axis Savings', password: undefined });
  });

  it('passes on the one month a statement cut to its latest month may import again', async () => {
    const user = userEvent.setup();
    const onlyMonth = { from: '2026-11-01', to: '2026-11-30' };
    vi.mocked(statementImportsApi.reimport).mockResolvedValue({ ...(staged as object), onlyMonth } as never);
    await user.click(within(await open(user)).getByRole('button', { name: 'Read it again' }));
    await waitFor(() => expect(at.pathname).toBe('/app/import'));
    expect(at.state).toMatchObject({ kind: 'reimport', onlyMonth });
  });

  it('asks for a password when the file needs one, lets a wrong one be corrected, and passes the right one on', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.reimport)
      .mockRejectedValueOnce(refuse(PDF_PASSWORD_REQUIRED)).mockRejectedValueOnce(refuse(PDF_PASSWORD_INVALID)).mockResolvedValueOnce(staged);
    const box = await open(user);
    await user.click(within(box).getByRole('button', { name: 'Read it again' }));
    const field = await within(box).findByLabelText('Statement password');
    // The bank's password for one document must not be offered to a password manager.
    expect(field).toHaveAttribute('autocomplete', 'off');
    await waitFor(() => expect(field).toHaveFocus());
    expect(within(box).queryByRole('alert')).not.toBeInTheDocument();

    await user.click(within(box).getByRole('button', { name: 'Read it again' }));
    expect(statementImportsApi.reimport).toHaveBeenCalledTimes(1);

    await user.type(field, 'AAAA123{Enter}');
    expect(await within(box).findByRole('alert')).toHaveTextContent("That password didn't open this statement. Check it and try again.");
    expect(field).toHaveValue('AAAA123');
    await waitFor(() => expect(field).toHaveFocus());
    await user.type(field, '4{Enter}');
    await waitFor(() => expect(at.pathname).toBe('/app/import'));
    expect(statementImportsApi.reimport).toHaveBeenLastCalledWith('nov', LOCKED);
    // Import confirms by reading the same locked file again, so it needs the password too.
    expect(at.state.password).toBe(LOCKED);
    expect(at.search).toBe('');
  });

  it('keeps any other refusal inside the window', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.reimport).mockRejectedValue(refuse('GEN_002'));
    const box = await open(user);
    await user.click(within(box).getByRole('button', { name: 'Read it again' }));
    expect(await within(box).findByRole('alert')).toHaveTextContent('server copy');
    expect(within(box).queryByLabelText('Statement password')).not.toBeInTheDocument();
    expect(at.pathname).toBe('/app/statements');
  });

  it.each([
    [{ primarySource: 'ACCOUNT_AGGREGATOR' }, "You can't import into an account that uses Bank Sync."],
    [{ deleted: true, deletedAt: new Date().toISOString() }, "You can't import this again because its account was deleted."],
  ])('is off with its reason: %o', async (over, why) => {
    serve({ ...axis, ...over } as AccountStatementGroup);
    draw('/app/statements?statement=nov');
    const button = within(await details()).getByRole('button', { name: 'Import this file again' });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription(why);
  });
});

describe('delete', () => {
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    await inDetails(user, 'Delete statement');
    return screen.findByRole('alertdialog', { name: 'Delete Axis Savings, Nov 2026 statement?' });
  };

  it('says what goes, starts on "Keep it", and keeps it', async () => {
    const user = userEvent.setup();
    const box = await open(user);
    await waitFor(() => expect(box).toHaveTextContent('This deletes the statement and the 2 transactions it added. Your account balance may change. Your other transactions stay.'));
    expect(within(box).getByRole('button', { name: 'Keep it' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(statementImportsApi.remove).not.toHaveBeenCalled();
  });

  it('says the earlier copy comes back with its own count', async () => {
    const user = userEvent.setup();
    serve({ ...axis, statements: [nov, aStatement('old', '2026-11-01', '2026-11-30', { supersededBy: 'nov' })] });
    vi.mocked(statementImportsApi.transactions).mockImplementation((id) => Promise.resolve(id === 'old' ? [aTransaction('o', '2026-11-01', 5)] : []));
    const box = await open(user);
    await waitFor(() => expect(box).toHaveTextContent('The earlier copy comes back. Its 1 transaction will count again.'));
    expect(box).toHaveTextContent('This deletes the statement. It has no transactions now. Your account balance may change.');
  });

  it('deletes once however often it is pressed, opens the next one, and refreshes everything it fed', async () => {
    const user = userEvent.setup();
    let done = () => {};
    vi.mocked(statementImportsApi.remove).mockReturnValue(new Promise((r) => { done = () => r(undefined as never); }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const refreshed = vi.spyOn(client, 'invalidateQueries');
    draw('/app/statements?statement=nov', client);
    await user.click(within(await details()).getByRole('button', { name: 'Delete statement' }));
    await user.dblClick(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete statement' }));
    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    serve({ ...axis, statements: [oct] });
    done();
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(statementImportsApi.remove).toHaveBeenCalledExactlyOnceWith('nov');
    expect(within(await details()).getByRole('heading', { name: 'oct.pdf' })).toBeInTheDocument();
    const keys = refreshed.mock.calls.map(([q]) => q?.queryKey?.[0]);
    expect(keys).toEqual(expect.arrayContaining(['statement-imports', 'account-coverage', 'dashboard-summary', 'accounts', 'transactions', 'recent-transactions',
      'goals', 'insights', 'ai-insights', 'recurring', 'budgets', 'report-months', 'report', 'people']));
  });

  it('sends one request for two presses in the same instant', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.remove).mockReturnValue(new Promise(() => {}));
    const button = within(await open(user)).getByRole('button', { name: 'Delete statement' });
    act(() => { button.click(); button.click(); });
    expect(statementImportsApi.remove).toHaveBeenCalledTimes(1);
  });

  it('keeps a failure inside the window', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.remove).mockRejectedValue(new Error('offline'));
    const box = await open(user);
    await user.click(within(box).getByRole('button', { name: 'Delete statement' }));
    expect(await within(box).findByRole('alert')).toHaveTextContent("We couldn't delete this statement. Please try again.");
  });

  it('says it is gone when another tab deleted it, and reads the list again', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.remove).mockRejectedValue(refuse(NOT_FOUND, 404));
    const box = await open(user);
    serve({ ...axis, statements: [oct] });
    await user.click(within(box).getByRole('button', { name: 'Delete statement' }));
    expect(await screen.findByText('This statement is no longer here. It may have been deleted in another tab.')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await waitFor(() => expect(statementImportsApi.listGroupedByAccount).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: /^Nov 2026 statement/ })).not.toBeInTheDocument();
    // The next statement would open over the message on a small screen, and hide it.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText(/no longer here/)).toHaveFocus();
  });
});

describe('downloads', () => {
  it('saves the original under its Fynora name, also on Free', async () => {
    const user = userEvent.setup();
    vi.mocked(entitlementsApi.mine).mockResolvedValue(free as never);
    await inDetails(user, /Download original/);
    expect(statementImportsApi.downloadFile).toHaveBeenCalledWith('nov', 'Fynora_Axis_S_1234_Nov2026.pdf');
  });

  it('saves the summary under its name, or a safe one', async () => {
    const user = userEvent.setup();
    await inDetails(user, /Fynora summary/);
    await waitFor(() => expect(statementImportsApi.downloadSummary).toHaveBeenCalledWith('nov', 'Fynora_Axis_S_1234_Nov2026_Summary.pdf'));
    await user.click(screen.getByRole('button', { name: 'Statement before' }));
    await user.click(within(await details()).getByRole('button', { name: /Fynora summary/ }));
    await waitFor(() => expect(statementImportsApi.downloadSummary).toHaveBeenLastCalledWith('oct', 'Fynora_Summary.pdf'));
  });

  it('says only the latest month was added, with what this plan can do about it', async () => {
    const user = userEvent.setup();
    serve({ ...axis, statements: [{ ...nov, latestMonthOnly: true }, oct] });
    const { unmount } = draw('/app/statements?statement=nov');
    expect(await within(await details()).findByText(/Import it again to add the rest/)).toBeInTheDocument();
    unmount();
    vi.mocked(entitlementsApi.mine).mockResolvedValue(free as never);
    draw('/app/statements?statement=nov');
    expect(await within(await details()).findByText(/Plus can add the rest/)).toBeInTheDocument();
    await user.click(within(await details()).getByRole('button', { name: 'See Plus' }));
    expect(at.pathname).toBe('/app/billing');
  });

  it('explains Plus on Free, and only then goes to the plans', async () => {
    const user = userEvent.setup();
    vi.mocked(entitlementsApi.mine).mockResolvedValue(free as never);
    draw('/app/statements?statement=nov');
    const button = within(await details()).getByRole('button', { name: /Fynora summary/ });
    await waitFor(() => expect(button).toHaveTextContent('Plus'));
    await user.click(button);
    const box = screen.getByRole('alertdialog', { name: 'Fynora summary is part of Plus' });
    expect(box).toHaveTextContent('Your original file is always free to download.');
    await user.click(within(box).getByRole('button', { name: 'Not now' }));
    expect(at.pathname).toBe('/app/statements');
    await user.click(button);
    await user.click(screen.getByRole('button', { name: 'See Plus' }));
    expect(at.pathname).toBe('/app/billing');
    expect(statementImportsApi.downloadSummary).not.toHaveBeenCalled();
  });

  it('asks the server while the plan is unknown, and explains Plus when it refuses', async () => {
    const user = userEvent.setup();
    vi.mocked(entitlementsApi.mine).mockRejectedValue(new Error('offline'));
    vi.mocked(statementImportsApi.downloadSummary).mockRejectedValue(refuse(ENTITLEMENT_REQUIRED, 403));
    await inDetails(user, /Fynora summary/);
    expect(await screen.findByRole('alertdialog', { name: 'Fynora summary is part of Plus' })).toBeInTheDocument();
  });

  it.each([STATEMENT_SUMMARY_TOO_LARGE, RATE_LIMITED])('says why for %s', async (code) => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.downloadSummary).mockRejectedValue(refuse(code));
    await inDetails(user, /Fynora summary/);
    expect(await within(await details()).findByRole('alert')).toHaveTextContent('server copy');
  });

  it('has a general message for anything else, cleared by the next try', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.downloadSummary).mockRejectedValueOnce(new Error('network')).mockResolvedValue(undefined);
    await inDetails(user, /Fynora summary/);
    expect(await within(await details()).findByRole('alert')).toHaveTextContent("We couldn't make the summary PDF. Please try again.");
    await user.click(screen.getByRole('button', { name: /Fynora summary/ }));
    await waitFor(() => expect(within(screen.getByRole('dialog')).queryByRole('alert')).not.toBeInTheDocument());
  });

  it('makes one summary at a time', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.downloadSummary).mockReturnValue(new Promise(() => {}));
    await inDetails(user, /Fynora summary/);
    const busy = await screen.findByRole('button', { name: /Making the summary…/ });
    expect(busy).toBeDisabled();
    await user.click(busy);
    expect(statementImportsApi.downloadSummary).toHaveBeenCalledTimes(1);
  });

  it('says the original could not be downloaded', async () => {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi.downloadFile).mockRejectedValue(new Error('network'));
    await inDetails(user, /Download original/);
    expect(await within(await details()).findByRole('alert')).toHaveTextContent("We couldn't download the original file. Please try again.");
  });
});

describe('a 404', () => {
  const GONE = 'This statement is no longer here. It may have been deleted in another tab.';
  const actions = [
    { name: 'import again', call: 'reimport', open: 'Import this file again', confirm: 'Read it again', failed: "We couldn't re-import this statement. Please try again." },
    { name: 'delete', call: 'remove', open: 'Delete statement', confirm: 'Delete statement', failed: "We couldn't delete this statement. Please try again." },
    { name: 'original', call: 'downloadFile', open: /Download original/, confirm: null, failed: "We couldn't download the original file. Please try again." },
    { name: 'summary', call: 'downloadSummary', open: /Fynora summary/, confirm: null, failed: "We couldn't make the summary PDF. Please try again." },
  ] as const;
  async function press({ call, open, confirm }: (typeof actions)[number], refusal: unknown) {
    const user = userEvent.setup();
    vi.mocked(statementImportsApi[call]).mockRejectedValue(refusal);
    await inDetails(user, open);
    if (confirm) await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: confirm }));
  }

  // While Fynora restarts, its host can answer 404 for every address, in its own words.
  it.each(actions)('from the host is an ordinary failure, and the statement stays: $name', async (action) => {
    await press(action, { response: { status: 404, data: { message: 'Application not found' } } });
    // A download's failure is on the statement's row as well as in its open details.
    const box = action.confirm ? screen.getByRole('alertdialog') : await details();
    expect(await within(box).findByText(action.failed)).toBeInTheDocument();
    expect(screen.queryByText(GONE)).not.toBeInTheDocument();
    expect(screen.queryByText('Application not found')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Nov 2026 statement/, hidden: true })).toBeInTheDocument();
    expect(statementImportsApi.listGroupedByAccount).toHaveBeenCalledTimes(1);
  });

  it.each(actions)('from Fynora takes the statement off the list: $name', async (action) => {
    await press(action, refuse(NOT_FOUND, 404));
    expect(await screen.findByText(GONE)).toBeInTheDocument();
  });
});

describe('opened for one account', () => {
  const sbi = aGroup('sbi', 'SBI Savings', [aStatement('s-nov', '2026-11-01', '2026-11-30')]);

  it.each([[false], [true]])('shows that account only (wide: %s)', async (wide) => {
    restore = mockMatchMedia({ [WIDE]: wide });
    serve(axis, sbi);
    draw('/app/statements?account=sbi');
    expect(await screen.findByRole('combobox', { name: 'Account' })).toHaveValue('sbi');
    expect(screen.getByRole('button', { name: /^s-nov\.pdf/ })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Axis Savings' })).not.toBeInTheDocument();
  });

  it('shows every account when it has no statements of that one', async () => {
    serve(axis, sbi);
    draw('/app/statements?account=nope');
    expect(await screen.findByRole('combobox', { name: 'Account' })).toHaveValue('');
    expect(screen.getByRole('region', { name: 'Axis Savings' })).toBeInTheDocument();
  });
});
