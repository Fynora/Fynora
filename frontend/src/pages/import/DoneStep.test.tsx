import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accountsApi, aiSortApi, inflowApi, invitePromptApi, statementImportsApi, transactionsApi } from '../../api/endpoints';
import { aDuplicate, anAccount, aRow, aSection, aSummary, A_LIMIT, ICICI } from '../../test/importData';
import type { Account, ImportSummary } from '../../types';
import { DoneStep } from './DoneStep';
import { checkReducer, startCheck, type CheckAction, type CheckState } from './importState';
import { leftOut, leftOutText, type LeftOut } from './whatWasAdded';

vi.mock('../../api/endpoints', () => ({
  accountsApi: { coverage: vi.fn() },
  passApi: { mine: vi.fn().mockResolvedValue({ enabled: false, received: null }) },
  inflowApi: { unresolvedForImport: vi.fn(), kinds: vi.fn().mockResolvedValue([]), setChoice: vi.fn(), clearChoice: vi.fn(), createKind: vi.fn() },
  aiSortApi: { offer: vi.fn(), start: vi.fn(), run: vi.fn() },
  transactionsApi: { quickSort: vi.fn() },
  invitePromptApi: { check: vi.fn(), event: vi.fn().mockResolvedValue(undefined) },
  referralsApi: { myCode: vi.fn().mockResolvedValue({ code: 'AB12CD34' }) },
  statementImportsApi: { supersede: vi.fn() },
}));

const rest = { questions: 0, payments: 0, amount: 0, transactionIds: [] };
const question = {
  id: 'q', anchorTransactionId: 'q', kind: 'SHOP' as const, payee: 'q', payments: 1, total: 10, latestDate: '2026-11-01',
  largeOneOff: false, currentCategory: 'Other', answers: [], samples: [],
};
const NOBODY: LeftOut = { alreadyThere: 0, byYou: 0, otherMonths: 0 };
const filled = anAccount('sbi', { name: 'SBI Savings', statementsCount: 2 });
const actions = { onAddAnother: vi.fn(), onAddMonth: vi.fn() };

function draw(summaries: ImportSummary[] = [aSummary()], left = NOBODY, accounts: Account[] = []) {
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queries}><MemoryRouter>
      <DoneStep summaries={summaries} left={left} accounts={accounts} {...actions} />
    </MemoryRouter></QueryClientProvider>,
  );
}
const hero = () => screen.getByRole('region', { name: 'Import finished' });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(accountsApi.coverage).mockResolvedValue({ segments: [] } as never);
  vi.mocked(inflowApi.unresolvedForImport).mockResolvedValue([]);
  vi.mocked(aiSortApi.offer).mockResolvedValue({ show: false, mode: null, payments: 0, amount: 0, payees: 0 });
  vi.mocked(transactionsApi.quickSort).mockResolvedValue({ questions: [], waitingTotal: 0, rest });
  vi.mocked(invitePromptApi.check).mockResolvedValue({ show: false, shownRecently: false });
});

describe('what was left out', () => {
  it.each<[string, Partial<LeftOut>, number, string]>([
    ['both', { alreadyThere: 2, byYou: 1 }, 3, '2 left out because they were already there. 1 left out by you.'],
    ['one already there', { alreadyThere: 1 }, 1, '1 left out because it was already there.'],
    ['by the person', { byYou: 3 }, 3, '3 left out by you.'],
    ['another month', { otherMonths: 12 }, 12, '12 from other months left out.'],
    ['nothing', {}, 0, ''],
    ['reasons that do not add up to the server’s number', { alreadyThere: 1, byYou: 1 }, 3, '3 left out.'],
  ])('%s', (_, left, skipped, text) => expect(leftOutText({ ...NOBODY, ...left }, skipped)).toBe(text));

  const after = (state: CheckState, ...actions: CheckAction[]) => actions.reduce(checkReducer, state);
  it('counts each payment once, by the answer given', () => {
    const rows = [aDuplicate('a'), aDuplicate('b'), aRow('c'), aRow('d')];
    const state = after(startCheck({ sections: [aSection(rows)], accounts: [] }),
      { type: 'decide', section: 0, index: 0, decision: 'skip' }, { type: 'decide', section: 0, index: 1, decision: 'import' },
      { type: 'tick', section: 0, index: 2, include: false });
    expect(leftOut(state)).toEqual({ alreadyThere: 1, byYou: 1, otherMonths: 0 });
  });
  it('a payment of another month is neither already there nor left out by the person', () => {
    const rows = [aDuplicate('oct', { date: '2026-10-05' }), aRow('oct 2', { date: '2026-10-06' }), aRow('nov')];
    const state = after(startCheck({ sections: [aSection(rows)], accounts: [], limit: A_LIMIT }),
      { type: 'decide', section: 0, index: 0, decision: 'skip' }, { type: 'latest-month', on: true });
    expect(leftOut(state)).toEqual({ alreadyThere: 0, byYou: 0, otherMonths: 2 });
  });
});

describe('the card', () => {
  it('says what the server added, takes focus, and leads to that month', () => {
    draw([aSummary({ skipped: 3 })], { alreadyThere: 2, byYou: 1, otherMonths: 0 });
    expect(screen.getByRole('heading', { name: '40 payments added' })).toHaveFocus();
    expect(hero()).toHaveTextContent('HDFC Savings, ');
    expect(hero()).toHaveTextContent('2 left out because they were already there. 1 left out by you.');
    expect(hero()).toHaveTextContent('Money out added₹53,083.05');
    expect(hero()).toHaveTextContent('Money in added₹93,500.00');
    expect(screen.getByRole('link', { name: 'See November' })).toHaveAttribute('href', '/app/transactions?from=2026-11-01&to=2026-11-30');
    expect(document.body).not.toHaveTextContent('1234');
  });
  it('one payment', () => {
    draw([aSummary({ imported: 1 })]);
    expect(screen.getByRole('heading', { name: '1 payment added' })).toBeInTheDocument();
  });
  it('names no month when the statement covers two, or prints no dates', () => {
    draw([aSummary({ statementPeriodStart: '2026-10-15' })]);
    expect(screen.getByRole('link', { name: 'See your payments' })).toHaveAttribute('href', '/app/transactions?from=2026-10-15&to=2026-11-30');
  });
  it('without dates opens every transaction', () => {
    draw([aSummary({ statementPeriodStart: null, statementPeriodEnd: null })]);
    expect(screen.getByRole('link', { name: 'See your payments' })).toHaveAttribute('href', '/app/transactions');
  });
  it('adds up several accounts exactly, and names each', () => {
    draw([aSummary({ totalDebits: 0.1 }), aSummary({ statementImportId: 'st-2', imported: 22, totalDebits: 0.2, account: anAccount('b', { name: 'ICICI Card', bank: ICICI }) })]);
    expect(screen.getByRole('heading', { name: '62 payments added' })).toBeInTheDocument();
    expect(hero()).toHaveTextContent('HDFC Savings and ICICI Card');
    expect(hero()).toHaveTextContent('Money out added₹0.30');
    expect(screen.getAllByTestId('added-account')).toHaveLength(2);
  });
  it('adds another', async () => {
    draw();
    await userEvent.click(screen.getByRole('button', { name: 'Add another statement' }));
    expect(actions.onAddAnother).toHaveBeenCalledOnce();
  });
});

describe('worth doing now', () => {
  const everything = () => {
    vi.mocked(inflowApi.unresolvedForImport).mockImplementation(async (id) => (id === 'st-1' ? [{
      sampleTransactionId: 't1', label: 'NEHA RAO', senderKnown: true, count: 1, senderPaymentCount: 1, total: 6000, latestDate: '2026-11-10',
      accountName: 'HDFC Savings', rows: [{ id: 't1', date: '2026-11-10', amount: 6000, description: 'UPI', accountName: 'HDFC Savings' }],
    }] : []));
    vi.mocked(aiSortApi.offer).mockResolvedValue({ show: true, mode: 'SORT', payments: 4, amount: 1200, payees: 2 });
    vi.mocked(transactionsApi.quickSort).mockResolvedValue({ questions: [question, { ...question, id: 'r' }], waitingTotal: 2, rest });
    vi.mocked(invitePromptApi.check).mockResolvedValue({ show: true, shownRecently: false });
    vi.mocked(accountsApi.coverage).mockResolvedValue({ segments: [
      { periodStart: '2026-08-01', periodEnd: '2026-08-31' }, { periodStart: '2026-10-01', periodEnd: '2026-10-31' },
    ] } as never);
  };
  const place = (text: string | RegExp) => screen.getByText(text);
  const inOrder = (...els: HTMLElement[]) => els.slice(1).every((el, i) => els[i].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('warnings, money in, AI, Quick sort, then the missing month', async () => {
    everything();
    draw([aSummary({ warnings: ['There is a gap before this statement.'] })], NOBODY, [filled]);
    await screen.findByText("1 payment you received isn't counted as income");
    await screen.findByText(/AI can help sort/);
    await screen.findByRole('button', { name: 'Sort 2 questions' });
    await screen.findByText(/^Add SBI Savings, September/);
    expect(inOrder(place('There is a gap before this statement.'), place("1 payment you received isn't counted as income"),
      place(/AI can help sort/), screen.getByRole('button', { name: 'Sort 2 questions' }), place(/^Add SBI Savings, September/))).toBe(true);
    // Never beside a warning.
    expect(invitePromptApi.check).not.toHaveBeenCalled();
  });
  it('the invite last, when nothing was warned about', async () => {
    everything();
    draw(undefined, NOBODY, [filled]);
    await screen.findByText('Fynora sorted your statement.');
    expect(inOrder(await screen.findByText(/^Add SBI Savings, September/), place('Fynora sorted your statement.'))).toBe(true);
  });
  it('asks each question once, for every account just added', async () => {
    draw([aSummary(), aSummary({ statementImportId: 'st-2' })]);
    await waitFor(() => expect(invitePromptApi.check).toHaveBeenCalledWith(['st-1', 'st-2']));
    expect(aiSortApi.offer).toHaveBeenCalledWith(['st-1', 'st-2']);
    expect(inflowApi.unresolvedForImport).toHaveBeenCalledWith('st-1');
    expect(inflowApi.unresolvedForImport).toHaveBeenCalledWith('st-2');
  });
  it('says how many AI has sorted since, with what was added', async () => {
    vi.mocked(aiSortApi.offer).mockResolvedValue({ show: true, mode: 'SORT', payments: 4, amount: 1200, payees: 2 });
    vi.mocked(aiSortApi.start).mockResolvedValue({ id: 'run-1', status: 'DONE', paymentsTotal: 4, paymentsDone: 4, paymentsSorted: 3, paymentsLeft: 1 });
    draw();
    expect(screen.queryByTestId('ai-sorted-since')).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /^Sort/ }));
    expect(await screen.findByTestId('ai-sorted-since')).toHaveTextContent('AI has since sorted 3 of these.');
  });
  it('is only a heading, which the page hides, when nothing applies', async () => {
    draw();
    await waitFor(() => expect(invitePromptApi.check).toHaveBeenCalled());
    await waitFor(() => expect(transactionsApi.quickSort).toHaveBeenCalled());
    expect(screen.getByRole('heading', { name: 'Worth doing now' }).parentElement!.children).toHaveLength(1);
  });
  it('the missing month opens that bank’s steps', async () => {
    everything();
    draw(undefined, NOBODY, [filled]);
    await userEvent.click(await screen.findByRole('button', { name: 'Add it' }));
    expect(actions.onAddMonth).toHaveBeenCalledWith(filled);
  });
  it('no month is called missing when the months cannot be loaded', async () => {
    vi.mocked(accountsApi.coverage).mockRejectedValue(new Error('down'));
    draw(undefined, NOBODY, [filled]);
    await waitFor(() => expect(accountsApi.coverage).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Add it' })).toBeNull();
  });
});

describe('a statement of a period already here', () => {
  const two = () => [
    aSummary({ warnings: ['This period was already added.'], duplicateOfStatementId: 'old-1' }),
    aSummary({ statementImportId: 'st-2', warnings: ['This period was already added.'], duplicateOfStatementId: 'old-2', account: anAccount('b', { name: 'ICICI Card' }) }),
  ];
  const about = (name: string) => within(screen.getByRole('region', { name: `Look at this, ${name}` }));
  const replace = { name: 'Import this one as a replacement?' };

  it('replaces only the one asked for', async () => {
    vi.mocked(statementImportsApi.supersede).mockResolvedValue({ warning: null } as never);
    draw(two());
    await userEvent.click(about('HDFC Savings').getByRole('button', replace));
    await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
    expect(await about('HDFC Savings').findByText(/has been replaced/)).toBeInTheDocument();
    expect(vi.mocked(statementImportsApi.supersede).mock.calls).toEqual([['old-1', 'st-1']]);
    expect(about('ICICI Card').getByRole('button', replace)).toBeInTheDocument();
  });
  it('refreshes what replacing changed', async () => {
    vi.mocked(statementImportsApi.supersede).mockResolvedValue({ warning: null } as never);
    const refreshed = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    draw(two());
    await userEvent.click(about('HDFC Savings').getByRole('button', replace));
    expect(refreshed).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Replace' }));
    await about('HDFC Savings').findByText(/has been replaced/);
    const keys = refreshed.mock.calls.map(([f]) => f?.queryKey?.[0]);
    expect(keys).toEqual(expect.arrayContaining(['dashboard-summary', 'accounts', 'account-coverage', 'statement-import-groups']));
    refreshed.mockRestore();
  });
  it('offers it only for a period that is the same', () => {
    const [a, b] = two();
    draw([a, { ...b, duplicateOfStatementId: null }]);
    expect(about('HDFC Savings').getByRole('button', replace)).toBeInTheDocument();
    expect(about('ICICI Card').queryByRole('button', replace)).toBeNull();
  });
  it('shows no warnings for an account that has none', () => {
    const [a, b] = two();
    draw([a, { ...b, warnings: [] }]);
    expect(screen.queryByRole('region', { name: 'Look at this, ICICI Card' })).toBeNull();
  });
});

it('keeps the details closed, with everything that was counted', async () => {
  vi.mocked(aiSortApi.offer).mockResolvedValue({ show: false, mode: null, payments: 0, amount: 0, payees: 0 });
  draw([aSummary({ categoriesAssigned: { Food: 3, Rent: 9 }, transfersIdentified: 5, newMerchantsLearned: 7, accountsCreated: ['HDFC Savings', 'Deposit'],
    productsCreated: { SAVINGS: 1, FIXED_DEPOSIT: 2 } })]);
  const details = screen.getByText('What was added').closest('details')!;
  expect(details.open).toBe(false);
  expect(details).toHaveTextContent('Opening balance₹1,000.00');
  expect(details).toHaveTextContent('Transfers found5');
  expect(details).toHaveTextContent('New shops7');
  expect(details).toHaveTextContent(/Created1 Savings.*, 2 Fixed Deposit/);
  expect(details.textContent!.indexOf('Rent9')).toBeLessThan(details.textContent!.indexOf('Food3'));
});
