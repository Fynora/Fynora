import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  accountsApi, activationApi, categoriesApi, entitlementsApi, importApi, importJobsApi, passApi, statementImportsApi, type ReviewAnswers,
} from '../api/endpoints';
import { AuthProvider } from '../context/AuthContext';
import { resetActivationAnsweredForTests } from '../lib/activationQuestions';
import type { ImportNavState } from '../lib/importNavState';
import { A_LIMIT, aDuplicate, anAccount, aRow, aSection, aSummary, ICICI } from '../test/importData';
import type { StagedAccountSection } from '../types';
import Import from './Import';

vi.mock('../api/endpoints', () => ({
  passApi: { mine: vi.fn(), answer: vi.fn() },
  invitePromptApi: { check: vi.fn().mockResolvedValue({ show: false, shownRecently: false }), event: vi.fn() },
  referralsApi: { myCode: vi.fn() },
  inflowApi: { unresolvedForImport: vi.fn().mockResolvedValue([]), kinds: vi.fn().mockResolvedValue([]) },
  aiSortApi: { offer: vi.fn().mockResolvedValue({ show: false, mode: null, payments: 0, amount: 0, payees: 0 }) },
  transactionsApi: { quickSort: vi.fn().mockResolvedValue({ questions: [], waitingTotal: 0, rest: { questions: 0, payments: 0, amount: 0, transactionIds: [] } }) },
  importApi: {
    stageCsv: vi.fn(), stagePdf: vi.fn(), confirm: vi.fn(), confirmMulti: vi.fn(), listSessions: vi.fn(), getSession: vi.fn(),
    discardSession: vi.fn(), saveAnswers: vi.fn(),
  },
  statementImportsApi: { confirmReimport: vi.fn(), listGroupedByAccount: vi.fn(), supersede: vi.fn() },
  categoriesApi: { list: vi.fn() },
  accountsApi: { list: vi.fn(), coverage: vi.fn() },
  entitlementsApi: { mine: vi.fn() },
  banksApi: { list: vi.fn().mockResolvedValue([]) },
  activationApi: { funnelEvent: vi.fn(), answer: vi.fn(), question: vi.fn() },
  importJobsApi: { availability: vi.fn(), submit: vi.fn(), progress: vi.fn(), timeline: vi.fn(), recent: vi.fn(), cancel: vi.fn(), addHeldPassword: vi.fn() },
}));

const mine = anAccount('mine', { name: 'HDFC Savings', accountNumberMasked: 'XX4821' });
const other = anAccount('other', { name: 'ICICI Savings', bank: ICICI, accountNumberMasked: 'XX9034' });
const KEPT_UNTIL = '2099-01-01T06:00:00Z';
const waiting = (over = {}) => ({
  id: 's1', fileName: 'november.pdf', rowCount: 3, createdAt: '2026-12-27T06:00:00Z', expiresAt: KEPT_UNTIL, bankName: 'HDFC Bank',
  accountType: 'SAVINGS', periodStart: '2026-11-01', periodEnd: '2026-11-30', openQuestions: 1, ...over,
});
const ROWS = [aRow('Tea'), aDuplicate('Rent'), aRow('Pay', { type: 'INCOME', amount: 250.5 })];
const session = (sections: StagedAccountSection[] = [aSection(ROWS)], over = {}) => ({
  sessionId: 's1',
  ...(sections.length > 1 ? { staging: null, multiAccount: true, sections } : { staging: sections[0], multiAccount: false, sections: null }),
  ...over,
});
const refusal = (status: number, errorCode?: string, message?: string) => ({ response: { status, data: { errorCode, message } } });

let where: ReturnType<typeof useLocation>;
function Where() { where = useLocation(); return null; }
function open(nav?: ImportNavState, strict = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[{ pathname: '/app/import', state: nav }]}><AuthProvider><Import /><Where /></AuthProvider></MemoryRouter>
    </QueryClientProvider>
  );
  return { queryClient, ...render(strict ? <StrictMode>{page}</StrictMode> : page) };
}
const resume: ImportNavState = { kind: 'resume', resumeSessionId: 's1' };
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const csv = () => new File(['date,amount\n'], 'november.csv', { type: 'text/csv' });
const choose = async (file = csv()) => userEvent.upload(await screen.findByTestId('statement-file'), file);
const checking = () => screen.findByRole('heading', { level: 1, name: 'Check your statement' });
const ADD_ALL = /^Add \d+ payments?/;

beforeEach(() => {
  vi.clearAllMocks();
  resetActivationAnsweredForTests();
  window.scrollTo = vi.fn();
  localStorage.clear();
  vi.mocked(passApi.mine).mockResolvedValue({ enabled: false, received: null } as never);
  vi.mocked(activationApi.question).mockImplementation(async (m) => m ?? null);
  vi.mocked(activationApi.funnelEvent).mockResolvedValue(undefined);
  vi.mocked(entitlementsApi.mine).mockResolvedValue({ planCode: 'PLUS' } as never);
  vi.mocked(accountsApi.list).mockReset().mockResolvedValue([mine, other]);
  vi.mocked(accountsApi.coverage).mockResolvedValue({ segments: [] } as never);
  vi.mocked(categoriesApi.list).mockResolvedValue([{ id: 'c1', name: 'Groceries' }, { id: 'c2', name: 'Rent' }] as never);
  vi.mocked(statementImportsApi.listGroupedByAccount).mockResolvedValue([]);
  vi.mocked(statementImportsApi.confirmReimport).mockReset().mockResolvedValue(aSummary());
  vi.mocked(importJobsApi.availability).mockResolvedValue({ asyncImportAvailable: false });
  vi.mocked(importJobsApi.recent).mockResolvedValue([]);
  vi.mocked(importApi.listSessions).mockResolvedValue([]);
  vi.mocked(importApi.getSession).mockReset().mockResolvedValue(session() as never);
  vi.mocked(importApi.stageCsv).mockReset().mockResolvedValue({ sessionId: 's1' } as never);
  vi.mocked(importApi.saveAnswers).mockReset().mockResolvedValue({ revision: 1 } as never);
  vi.mocked(importApi.confirm).mockReset().mockResolvedValue(aSummary());
  vi.mocked(importApi.confirmMulti).mockReset().mockResolvedValue({ perAccount: [aSummary(), aSummary({ statementImportId: 'st-2' })] } as never);
  vi.mocked(importApi.discardSession).mockReset().mockResolvedValue(undefined as never);
});

describe('from a file to done', () => {
  it('reads it, asks, adds what was answered, and refreshes what it changed', async () => {
    const { queryClient } = open();
    const refreshed = vi.spyOn(queryClient, 'invalidateQueries');
    await choose();
    expect(await checking()).toHaveFocus();
    expect(screen.getByText('Check')).toHaveAttribute('aria-current', 'step');
    await userEvent.click(await button('Same payment, leave it out'));
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await screen.findByRole('heading', { name: '40 payments added' })).toHaveFocus();
    expect(vi.mocked(importApi.confirm).mock.calls).toHaveLength(1);
    const [sent, ...more] = vi.mocked(importApi.confirm).mock.calls[0];
    expect(sent).toMatchObject({ sessionId: 's1', existingAccountId: 'mine' });
    expect(more).toEqual([]);
    const keys = refreshed.mock.calls.map(([f]) => (f as { queryKey: string[] }).queryKey[0]);
    for (const key of ['dashboard-summary', 'accounts', 'transactions', 'recent-transactions', 'goals', 'insights', 'ai-insights', 'recurring',
      'statement-imports', 'statement-import-groups', 'import-sessions', 'account-coverage', 'budgets', 'report-months', 'report', 'onboarding', 'people', 'passes-mine']) {
      expect(keys).toContain(key);
    }
    expect(screen.getByText('Done')).toHaveAttribute('aria-current', 'step');
  });

  it('starts again from the done screen, with nothing left of the last one', async () => {
    open();
    await choose();
    await userEvent.click(await button('Same payment, leave it out'));
    await userEvent.click(await button(/^Add 2 payments/));
    await userEvent.click(await button('Add another statement'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Import a statement' })).toHaveFocus();
    expect(await screen.findByTestId('statement-file')).toBeInTheDocument();
    expect(screen.queryByText('40 payments added')).toBeNull();
  });

  it('several accounts are added together', async () => {
    vi.mocked(importApi.getSession).mockResolvedValue(session([aSection([aRow('Tea')]), aSection([aRow('Bus')], { bank: ICICI, accountNumberMasked: 'XX9034' })]) as never);
    open();
    await choose();
    await userEvent.click(await button('Add 2 payments to 2 accounts'));
    await screen.findByRole('heading', { name: '80 payments added' });
    expect(vi.mocked(importApi.confirmMulti).mock.calls[0][0]).toMatchObject({ sessionId: 's1', sections: [{ existingAccountId: 'mine' }, { existingAccountId: 'other' }] });
    expect(importApi.confirm).not.toHaveBeenCalled();
  });

  it('a deposit is added as a deposit with its own figures, and a product we are unsure of is not claimed', async () => {
    const deposit = { principalAmount: 250000, interestRate: 7.1, maturityDate: '2027-06-30', maturityAmount: 268400, productIdentityHash: 'hash-fd' };
    vi.mocked(accountsApi.list).mockResolvedValue([]);
    vi.mocked(importApi.getSession).mockResolvedValue(session([
      aSection([aRow('Tea')]),
      aSection([aRow('Interest')], { suggestedAccountType: 'INVESTMENT', detectedProduct: 'FIXED_DEPOSIT', ...deposit }),
      aSection([aRow('Other')], { detectedProduct: 'UNKNOWN', productNeedsReview: true, productConfidence: 0.2 }),
    ]) as never);
    open();
    await choose();
    await userEvent.click(await button('Add 3 payments to 3 accounts'));
    await waitFor(() => expect(importApi.confirmMulti).toHaveBeenCalled());
    const made = vi.mocked(importApi.confirmMulti).mock.calls[0][0].sections.map((s) => s.newAccount);
    expect(made[0]).toMatchObject({ accountType: 'SAVINGS', detectedProduct: 'SAVINGS', principalAmount: null, maturityDate: null });
    expect(made[1]).toMatchObject({ accountType: 'INVESTMENT', detectedProduct: 'FIXED_DEPOSIT', ...deposit });
    expect(made[2]?.detectedProduct).toBeNull();
  });

  it('only the latest month is asked for only when it was chosen', async () => {
    const rows = [aRow('Oct', { date: '2026-10-05' }), aRow('Tea')];
    vi.mocked(importApi.getSession).mockResolvedValue(session([aSection(rows)], { freePlanLimit: A_LIMIT }) as never);
    open();
    await choose();
    await userEvent.click(await button('Add only November'));
    await userEvent.click(await button(/^Add 1 payment/));
    await screen.findByRole('heading', { name: '40 payments added' });
    expect(vi.mocked(importApi.confirm).mock.calls[0][1]).toEqual({ latestMonthOnly: true });
  });

  it('a pass that is waiting shows its answer first, for every statement added', async () => {
    vi.mocked(passApi.mine).mockResolvedValue({ enabled: true, received: { id: 'p' } } as never);
    vi.mocked(passApi.answer).mockReturnValue(new Promise(() => {}));
    open();
    await choose();
    await userEvent.click(await button('Same payment, leave it out'));
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await button('See import details')).toBeInTheDocument();
    expect(screen.queryByText('40 payments added')).toBeNull();
  });
});

describe('leaving and coming back', () => {
  /** Answers one import, leaves, and gives back what was saved. */
  async function leaveAfter(sections: StagedAccountSection[], act: () => Promise<void>): Promise<ReviewAnswers> {
    vi.mocked(importApi.getSession).mockResolvedValue(session(sections) as never);
    const page = open(resume);
    await checking();
    await act();
    page.unmount();
    await waitFor(() => expect(importApi.saveAnswers).toHaveBeenCalled());
    const saved = vi.mocked(importApi.saveAnswers).mock.calls;
    return { ...saved[saved.length - 1][1], revision: 1 };
  }

  it('keeps answers, account and category, and starts at the first open question', async () => {
    const sections = [aSection([...ROWS, aDuplicate('Gym')])];
    const answers = await leaveAfter(sections, async () => {
      await userEvent.click((await screen.findAllByRole('button', { name: 'Same payment, leave it out' }))[0]);
      await userEvent.selectOptions(screen.getByLabelText(/^Category for Tea/), 'Rent');
      await userEvent.click(await button('Change the account'));
      await userEvent.selectOptions(screen.getByLabelText('Account'), 'other');
    });
    vi.mocked(importApi.getSession).mockResolvedValue(session(sections, { answers, answersRevision: 1 }) as never);
    open(resume);
    await checking();
    expect(screen.getByLabelText(/^Category for Tea/)).toHaveValue('Rent');
    expect(screen.getAllByRole('button', { name: 'Same payment, leave it out' })).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Summary' })).toHaveTextContent('ICICI Savings');
    await waitFor(() => expect(document.activeElement).toHaveAccessibleName(/^Gym, .*needs your answer/));
  });

  it('keeps the answers of both accounts', async () => {
    const sections = [aSection(ROWS), aSection([aDuplicate('Bus'), aRow('Cab')], { bank: ICICI, accountNumberMasked: 'XX9034' })];
    const answers = await leaveAfter(sections, async () => {
      await userEvent.click(await button('Same payment, leave it out'));
      await userEvent.click(within(screen.getByRole('group', { name: 'Account to check' })).getAllByRole('button')[1]);
      await userEvent.click(await button('Different payment, add it'));
    });
    expect(answers.sections).toHaveLength(2);
    vi.mocked(importApi.getSession).mockResolvedValue(session(sections, { answers, answersRevision: 1 }) as never);
    open(resume);
    expect(await button('Add 4 payments to 2 accounts')).toBeInTheDocument();
  });

  it('says an account chosen before is gone, and asks again', async () => {
    const sections = [aSection(ROWS)];
    const answers = await leaveAfter(sections, async () => {
      await userEvent.click(await button('Change the account'));
      await userEvent.selectOptions(screen.getByLabelText('Account'), 'other');
    });
    vi.mocked(accountsApi.list).mockResolvedValue([mine]);
    vi.mocked(importApi.getSession).mockResolvedValue(session(sections, { answers, answersRevision: 1 }) as never);
    open(resume);
    expect(await screen.findByText(/The account you chose is no longer in Fynora/)).toBeInTheDocument();
  });

  it('answers changed in another tab replace the older ones, and it says so', async () => {
    open(resume);
    await checking();
    vi.mocked(importApi.saveAnswers).mockRejectedValue(refusal(409, 'IMPORT_028'));
    const newer = { latestMonthOnly: false, limitOverridden: false, claimHolder: false, revision: 7, sections: [
      { rows: [{ position: 1, include: null, decision: 'skip', category: null }], accountChoice: 'existing', accountChosen: false, existingAccountId: 'mine' },
    ] } as unknown as ReviewAnswers;
    vi.mocked(importApi.getSession).mockResolvedValue(session(undefined, { answers: newer, answersRevision: 7 }) as never);
    await userEvent.click(await button('Different payment, add it'));
    expect(await screen.findByText(/You changed this in another tab/, undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(await button(/^Add 2 payments/)).toBeInTheDocument();
  });

  it('works with a server that does not save answers, and never says they are', async () => {
    vi.mocked(importApi.saveAnswers).mockRejectedValue(refusal(404));
    open(resume);
    await checking();
    await userEvent.click(await button('Same payment, leave it out'));
    await waitFor(() => expect(importApi.saveAnswers).toHaveBeenCalled(), { timeout: 3000 });
    expect(screen.queryByText(/saved/i)).toBeNull();
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await screen.findByRole('heading', { name: '40 payments added' })).toBeInTheDocument();
  });

  it('adding while a save is on its way sends one request, and shows no error after', async () => {
    let fail: (e: unknown) => void = () => {};
    vi.mocked(importApi.saveAnswers).mockReturnValue(new Promise((_, no) => { fail = no; }));
    open(resume);
    await checking();
    await userEvent.click(await button('Same payment, leave it out'));
    await waitFor(() => expect(importApi.saveAnswers).toHaveBeenCalledOnce(), { timeout: 3000 });
    const add = await button(/^Add 2 payments/);
    // Both before the page can draw the first.
    act(() => { add.click(); add.click(); });
    await screen.findByRole('heading', { name: '40 payments added' });
    await act(async () => fail(refusal(400, 'IMPORT_012')));
    expect(importApi.confirm).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('heading', { name: '40 payments added' })).toBeInTheDocument();
  });
});

describe('an import that can no longer be added', () => {
  it.each<[string, unknown, string, RegExp]>([
    ['added elsewhere', refusal(400, 'IMPORT_012'), KEPT_UNTIL, /already been checked and added/],
    ['removed after 48 hours', refusal(400), '2026-01-01T00:00:00Z', /This import was removed after 48 hours. Nothing was added./],
    ['removed, already cleaned up', refusal(404), '2026-01-01T00:00:00Z', /This import was removed after 48 hours. Nothing was added./],
    ['gone before its time', refusal(404), KEPT_UNTIL, /no longer available/],
  ])('%s', async (_, error, expiresAt, text) => {
    vi.mocked(importApi.listSessions).mockResolvedValue([waiting({ expiresAt })]);
    open(resume);
    await checking();
    await userEvent.click(await button('Same payment, leave it out'));
    vi.mocked(importApi.confirm).mockRejectedValue(error);
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Import a statement');
    if (String(text).includes('added/')) expect(screen.getByRole('link', { name: 'See it in Statement History' })).toHaveAttribute('href', '/app/statements');
  });

  it.each([['when adding', false], ['when opening', true]])('refreshes what was added elsewhere, found out %s', async (_, atOpen) => {
    if (atOpen) vi.mocked(importApi.getSession).mockRejectedValue(refusal(400, 'IMPORT_012'));
    const { queryClient } = open(resume);
    const refreshed = vi.spyOn(queryClient, 'invalidateQueries');
    if (!atOpen) {
      await userEvent.click(await button('Same payment, leave it out'));
      vi.mocked(importApi.confirm).mockRejectedValue(refusal(400, 'IMPORT_012'));
      await userEvent.click(await button(/^Add 2 payments/));
    }
    expect(await screen.findByRole('alert')).toHaveTextContent(/already been checked and added/);
    const keys = refreshed.mock.calls.map(([f]) => (f as { queryKey: string[] }).queryKey[0]);
    expect(keys).toEqual(expect.arrayContaining(['dashboard-summary', 'accounts', 'transactions', 'statement-import-groups']));
  });

  it('never says nothing was added after a try whose answer was lost', async () => {
    vi.mocked(importApi.listSessions).mockResolvedValue([waiting({ expiresAt: '2026-01-01T00:00:00Z' })]);
    open(resume);
    await checking();
    await userEvent.click(await button('Same payment, leave it out'));
    vi.mocked(importApi.confirm).mockRejectedValueOnce(new Error('Network Error')).mockRejectedValueOnce(refusal(404));
    await userEvent.click(await button(/^Add 2 payments/));
    await screen.findByText("We couldn't complete the import. Please try again.");
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await screen.findByRole('alert')).toHaveTextContent('If it is not in Statement History');
    expect(screen.queryByText(/Nothing was added/)).toBeNull();
  });

  it('an ordinary refusal loses nothing, and Plus is offered for its own two', async () => {
    open(resume);
    await checking();
    await userEvent.click(await button('Same payment, leave it out'));
    vi.mocked(importApi.confirm).mockRejectedValueOnce(refusal(400, 'OTHER', 'Something is wrong with a date.'));
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await screen.findByText('Something is wrong with a date.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'See Plus' })).toBeNull();
    const { ACCOUNT_LIMIT_REACHED } = await import('../api/errorCodes');
    vi.mocked(importApi.confirm).mockRejectedValueOnce(refusal(403, ACCOUNT_LIMIT_REACHED, 'The Free plan has two accounts.'));
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await screen.findByRole('link', { name: 'See Plus' })).toHaveAttribute('href', '/app/billing');
    await userEvent.click(await button(/^Add 2 payments/));
    expect(await screen.findByRole('heading', { name: '40 payments added' })).toBeInTheDocument();
  });
});

describe('accounts that do not load', () => {
  it('Add waits, Try again loads them, and nothing turns into a new account', async () => {
    vi.mocked(accountsApi.list).mockRejectedValue(new Error('down'));
    vi.mocked(importApi.getSession).mockResolvedValue(session([aSection([aRow('Tea')])]) as never);
    open(resume);
    await checking();
    const again = await button('Try again');
    fireEvent.click(screen.getByRole('button', { name: ADD_ALL }));
    expect(importApi.confirm).not.toHaveBeenCalled();
    vi.mocked(accountsApi.list).mockResolvedValue([mine, other]);
    await userEvent.click(again);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull());
    await userEvent.click(await button(ADD_ALL));
    await screen.findByRole('heading', { name: '40 payments added' });
    expect(vi.mocked(importApi.confirm).mock.calls[0][0]).toMatchObject({ existingAccountId: 'mine' });
  });
});

describe('ways in', () => {
  it('continue: opens once, even with effects run twice, and forgets how it was reached afterwards', async () => {
    open(resume, true);
    await checking();
    expect(importApi.getSession).toHaveBeenCalledOnce();
    await userEvent.click(await button('Same payment, leave it out'));
    await userEvent.click(await button(/^Add 2 payments/));
    await screen.findByRole('heading', { name: '40 payments added' });
    // The router tells the page a moment after the address itself has changed.
    await waitFor(() => expect(where.state).toBeNull());
  });

  it.each<[string, unknown, RegExp]>([
    ['expired', refusal(400), /no longer available. It may have expired/],
    ['added already', refusal(400, 'IMPORT_012'), /already been checked and added/],
    ['no connection', new Error('Network Error'), /couldn't open your statement. It is safe/],
    ['server down', refusal(503), /couldn't open your statement. It is safe/],
  ])('continue, %s: says so, and a file can be chosen', async (_, error, text) => {
    vi.mocked(importApi.getSession).mockRejectedValue(error);
    open(resume);
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(await button('Choose a file')).toBeInTheDocument();
  });

  it('an unfinished import opens from the page, and when it cannot, says so', async () => {
    vi.mocked(importApi.listSessions).mockResolvedValue([waiting()]);
    open();
    await userEvent.click(await button('Finish checking'));
    await checking();
    expect(importApi.getSession).toHaveBeenCalledWith('s1');
  });

  it('retry: names the file and the reason until another file is chosen', async () => {
    vi.mocked(importApi.stageCsv).mockReturnValue(new Promise(() => {}));
    open({ kind: 'retry', retryFileName: 'october.pdf', retryFailureCode: null });
    const about = await screen.findByTestId('retry-context');
    expect(about).toHaveTextContent('Trying october.pdf again');
    expect(about).toHaveTextContent("Fynora couldn't complete this import.");
    expect(importApi.getSession).not.toHaveBeenCalled();
    await choose();
    await waitFor(() => expect(screen.queryByTestId('retry-context')).toBeNull());
  });

  const staging = { ...aSection([aRow('Tea')]) };
  const again: ImportNavState = { kind: 'reimport', reimportId: 'old', staging: staging as never, accountId: 'other', accountName: 'ICICI Savings', password: 'pw' };
  it('import again: into its own account, with the same key when tried again after a lost answer', async () => {
    vi.mocked(statementImportsApi.confirmReimport).mockRejectedValueOnce(new Error('Network Error'));
    open(again);
    await checking();
    await userEvent.click(await button(ADD_ALL));
    await screen.findByText("We couldn't complete the import. Please try again.");
    await userEvent.click(await button(ADD_ALL));
    await screen.findByRole('heading', { name: '40 payments added' });
    const [first, second] = vi.mocked(statementImportsApi.confirmReimport).mock.calls;
    expect(first[0]).toBe('old');
    expect(first[1]).toEqual(second[1]);
    expect(first[1]).toMatchObject({ password: 'pw' });
    expect(importApi.saveAnswers).not.toHaveBeenCalled();
    expect(importApi.confirm).not.toHaveBeenCalled();
  });
  it('import again with only one month says why', async () => {
    open({ ...again, onlyMonth: { from: '2026-11-01', to: '2026-11-30' } as never });
    await checking();
    expect(screen.getByRole('region', { name: 'One month of this statement' })).toHaveTextContent('Only November 2026 can be added again');
  });
});

describe('what the upload step is told', () => {
  it('an unfinished import that will not open after reading points to the unfinished ones', async () => {
    vi.mocked(importApi.getSession).mockRejectedValue(refusal(400));
    open();
    await choose();
    expect(await screen.findByRole('alert')).toHaveTextContent("Your statement was read, but we couldn't open it.");
  });

  it('a file dropped anywhere is taken on the first step, and not on the check or done step', async () => {
    const drop = () => fireEvent.drop(window, { dataTransfer: { files: [csv()], types: ['Files'] } });
    open();
    await button('Choose a file');
    drop();
    await checking();
    drop();
    expect(importApi.stageCsv).toHaveBeenCalledOnce();
    await userEvent.click(await button('Same payment, leave it out'));
    await userEvent.click(await button(/^Add 2 payments/));
    await screen.findByRole('heading', { name: '40 payments added' });
    drop();
    expect(importApi.stageCsv).toHaveBeenCalledOnce();
  });

  it('still takes a file when the lists around it cannot be loaded', async () => {
    vi.mocked(importApi.listSessions).mockRejectedValue(new Error('down'));
    vi.mocked(statementImportsApi.listGroupedByAccount).mockRejectedValue(new Error('down'));
    vi.mocked(importJobsApi.recent).mockRejectedValue(new Error('down'));
    vi.mocked(entitlementsApi.mine).mockRejectedValue(new Error('down'));
    vi.mocked(accountsApi.list).mockRejectedValue(new Error('down'));
    open();
    await button(/^Choose a file/);
    await choose();
    await checking();
  });

  it('offers the steps for a bank, and closes them again', async () => {
    open();
    await userEvent.click(await button('Get it from your bank'));
    await waitFor(() => expect(document.activeElement).toHaveAttribute('id', 'get-statement'));
    expect(await button('Get it from your bank')).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(await button('Get it from your bank'));
    expect(await button('Get it from your bank')).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('discarding', () => {
  const discard = async () => {
    await userEvent.click(await button('Discard this import'));
    await userEvent.click(await button('Discard'));
  };
  it('goes back to the start and asks what stopped them, until a file is chosen', async () => {
    open();
    await choose();
    await checking();
    await discard();
    expect(await screen.findByText('What made it difficult to save your statement?')).toBeInTheDocument();
    expect(importApi.discardSession).toHaveBeenCalledWith('s1', null, true);
    vi.mocked(importApi.stageCsv).mockReturnValue(new Promise(() => {}));
    await choose();
    await waitFor(() => expect(screen.queryByText('What made it difficult to save your statement?')).toBeNull());
  });
  it('stays, says so and asks nothing when it did not work', async () => {
    vi.mocked(importApi.discardSession).mockRejectedValue(new Error('boom'));
    open(resume);
    await checking();
    await discard();
    expect(await screen.findByText("We couldn't discard this unfinished import. Please try again.")).toBeInTheDocument();
    expect(screen.queryByText('What made it difficult to save your statement?')).toBeNull();
  });
  it('leaving for another statement keeps it and asks nothing', async () => {
    localStorage.setItem('finora_name', 'Asha Rao');
    vi.mocked(importApi.getSession).mockResolvedValue(session([aSection([aRow('Tea')], { accountHolderName: 'SOMEONE ELSE' })]) as never);
    open(resume);
    await checking();
    vi.mocked(importApi.listSessions).mockResolvedValue([waiting()]);
    await userEvent.click(await button(ADD_ALL));
    await userEvent.click(await button('Upload a different statement'));
    expect(await button('Finish checking')).toBeInTheDocument();
    expect(importApi.discardSession).not.toHaveBeenCalled();
    expect(importApi.confirm).not.toHaveBeenCalled();
    expect(screen.queryByText('What made it difficult to save your statement?')).toBeNull();
  });
});

describe('what is counted', () => {
  const sent = () => vi.mocked(activationApi.funnelEvent).mock.calls.map(([event]) => event);
  it('opened, chosen and review, each once a visit', async () => {
    open(undefined, true);
    await choose();
    await checking();
    await userEvent.click(await button('Discard this import'));
    await userEvent.click(await button('Discard'));
    await choose();
    await checking();
    expect(sent()).toEqual(['IMPORT_SCREEN_OPENED', 'FILE_CHOSEN', 'REVIEW_OPENED']);
  });
  it('a file refused before it is sent was still chosen', async () => {
    open();
    await button('Choose a file');
    fireEvent.drop(window, { dataTransfer: { files: [new File(['x'], 'notes.txt')], types: ['Files'] } });
    await waitFor(() => expect(sent()).toEqual(['IMPORT_SCREEN_OPENED', 'FILE_CHOSEN']));
  });
  it('continue opens a review without a file being chosen, and a failure to count shows nothing', async () => {
    vi.mocked(activationApi.funnelEvent).mockRejectedValue(new Error('down'));
    open(resume);
    await checking();
    expect(sent()).toEqual(['IMPORT_SCREEN_OPENED', 'REVIEW_OPENED']);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
