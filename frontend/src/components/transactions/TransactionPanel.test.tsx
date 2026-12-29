import { useState } from 'react';
import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { categoriesApi, inflowApi, peopleApi, transactionsApi, type CategoryOption, type RefundView, type TransactionExplanation } from '../../api/endpoints';
import { trackNavigation } from '../../lib/trackNavigation';
import { FynOn, fynAsk } from '../../test/FynOn';
import type { Account, Transaction } from '../../types';
import { ChangeNote, type Change } from './ChangeNote';
import { Popover } from './Popover';
import { TransactionPanel } from './TransactionPanel';
import { useOpenPayment } from './useOpenPayment';

vi.mock('../../api/endpoints', () => ({
  transactionsApi: {
    search: vi.fn(), explanation: vi.fn(), source: vi.fn(), update: vi.fn(), remove: vi.fn(), similar: vi.fn(), markTransfer: vi.fn(), unmarkTransfer: vi.fn(),
    acknowledgeBankCorrection: vi.fn(), correctionHistory: vi.fn(), linkRefund: vi.fn(), unlinkRefund: vi.fn(),
  },
  categoriesApi: { list: vi.fn(), options: vi.fn(), create: vi.fn() },
  inflowApi: { countsAs: vi.fn(), kinds: vi.fn(), setChoice: vi.fn(), clearChoice: vi.fn(), createKind: vi.fn() },
  peopleApi: { billShares: vi.fn(), paymentPeople: vi.fn(), personOf: vi.fn(), person: vi.fn(), suggestions: vi.fn(), link: vi.fn(), addEntry: vi.fn() },
  insightsApi: { acknowledge: vi.fn() },
}));
vi.mock('../../lib/trackNavigation', () => ({ trackNavigation: vi.fn() }));

const txn = (more: Partial<Transaction> = {}) => ({
  id: 't1', accountId: 'a1', categoryId: 'c1', categoryName: 'Food', date: '2026-08-15', description: 'UPI/SAMPLE SHOP/TEA AND SNACKS', merchant: 'sample shop',
  amount: 1299.5, type: 'EXPENSE', reconciliationStatus: 'OK', needsCategoryReview: false, pendingBankCorrection: false, recurring: false, counterpartyType: 'UNKNOWN',
  international: false, foreignCurrency: null, foreignAmount: null, logoDomain: null, tags: [], notes: null, version: 3, ...more,
}) as Transaction;
const accounts = [{ id: 'a1', name: 'Sample Savings', accountNumberMasked: 'XX12', bank: { shortName: 'Bank' } }] as unknown as Account[];
const categories = [{ id: 'c1', name: 'Food', icon: 'utensils', color: 'orange', isSystem: true }, { id: 'c2', name: 'Travel', icon: 'plane', color: 'blue', isSystem: true }] as CategoryOption[];
const why: TransactionExplanation = { decisionSource: 'RULE', summary: 'Matched your rule for this shop.', evidence: ['Rule: sample shop'], confidence: 92 };
const noRefund = { purchase: null, refunds: [], youPaid: null, splitBill: false, reason: null, unlinkedByYou: false, lowersSpending: false } as RefundView;
const onCategory = vi.fn();
const changed = vi.fn();

function Where() { return <p data-testid="where">{useLocation().pathname + useLocation().search}</p>; }

function Page({ rows, wide, share }: { rows: Transaction[]; wide: boolean; share?: number }) {
  const { payment, open, close, step, canStep, update, removed } = useOpenPayment(rows);
  const [said, setSaid] = useState<Change | null>(null);
  return (
    <>
      <input aria-label="Search" />
      <Popover name="Dates" trigger="Dates">{() => <p>Box</p>}</Popover>
      <ul>{rows.map((t) => <li key={t.id}><button type="button" data-payment={t.id} onClick={(e) => open(t, e.detail === 0)}>Row {t.id}</button></li>)}</ul>
      <TransactionPanel
        transaction={payment} wide={wide} accounts={accounts} categories={categories} share={share} onClose={close} onStep={step} canStep={canStep} onOpen={open} onCategory={onCategory}
        onChanged={(latest, change) => { changed(latest); if (latest) update(latest); if (change) setSaid(change); }} onDeleted={(t) => { changed(); removed(t.id); }}
      />
      <ChangeNote change={said} onUndone={changed} onClose={() => setSaid(null)} />
      <Where />
    </>
  );
}

async function show(rows: Transaction[] = [txn()], { wide = true, fyn = false, share }: { wide?: boolean; fyn?: boolean; share?: number } = {}) {
  const user = userEvent.setup();
  const page = <Page rows={rows} wide={wide} share={share} />;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/app/transactions']}>{fyn ? <FynOn>{page}</FynOn> : page}</MemoryRouter></QueryClientProvider>);
  await user.click(screen.getByRole('button', { name: `Row ${rows[0].id}` }));
  return user;
}
const beside = () => screen.getByRole('region', { name: 'Payment details' });
const rowButton = (id: string) => screen.getByRole('button', { name: `Row ${id}` });

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(transactionsApi.explanation).mockResolvedValue(why);
  vi.mocked(transactionsApi.source).mockResolvedValue({ available: false, statementDeleted: false, sourceLabel: 'MANUAL' });
  vi.mocked(transactionsApi.similar).mockResolvedValue({ similar: 0, keptByUser: 0 });
  vi.mocked(transactionsApi.search).mockResolvedValue({ content: [], page: 0, size: 100, totalElements: 0, totalPages: 0 });
  vi.mocked(categoriesApi.list).mockResolvedValue(categories);
  vi.mocked(categoriesApi.options).mockResolvedValue({ icons: [], colors: [] });
  vi.mocked(inflowApi.kinds).mockResolvedValue([]);
  vi.mocked(inflowApi.countsAs).mockResolvedValue({
    flowClass: 'UNRESOLVED', flowReason: 'PERSON_INFLOW', kind: null, appliedBy: null, choosable: true, notChoosableReason: null, senderAvailable: false,
    senderLabel: null, senderRowCount: 0, summary: 'Not counted yet',
  } as never);
  vi.mocked(peopleApi.billShares).mockResolvedValue([]);
  vi.mocked(peopleApi.paymentPeople).mockRejectedValue(new Error('404'));
  vi.mocked(peopleApi.personOf).mockRejectedValue(new Error('404'));
  vi.mocked(peopleApi.suggestions).mockResolvedValue({ items: [], expected: [] } as never);
});

describe('what it shows', () => {
  it('goes from what needs an answer to the actions, with paise', async () => {
    await show([txn({
      needsCategoryReview: true, foreignCurrency: 'USD', foreignAmount: 12.5, international: true, referenceNumber: 'SAMPLE-REF', balanceAfter: -250.75, recurring: true,
      cardInstalment: true, tags: ['trip', 'work'], notes: 'Paid at the counter',
    })], { share: 500.25 });
    const panel = beside();
    expect(within(panel).getByRole('heading', { level: 2, name: 'Sample Shop' })).toBeInTheDocument();
    expect(within(panel).getByText('-₹1,299.50')).toHaveClass('text-danger');
    expect(within(panel).getByText('Saturday, 15 August 2026')).toBeInTheDocument();
    expect(within(panel).getByText('USD 12.50')).toBeInTheDocument();
    expect(await within(panel).findByText('Matched your rule for this shop.')).toBeInTheDocument();
    for (const text of ['₹500.25', '-₹250.75', 'SAMPLE-REF', 'Every month', 'trip, work', 'Paid at the counter', 'Sample Savings (XX12)', 'EMI instalment', 'UPI/SAMPLE SHOP/TEA AND SNACKS']) {
      expect(within(panel).getByText(text)).toBeInTheDocument();
    }
    const at = (text: string | RegExp) => Array.from(panel.querySelectorAll('*')).indexOf(within(panel).getByText(text));
    const order = ['Is Food right for this payment?', 'Matched your rule for this shop.', 'Bank reference', 'What the bank wrote', 'Edit'].map(at);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('asks for a category when there is none, and never whether "Uncategorized" is right', async () => {
    const t = txn({ needsCategoryReview: true, categoryId: null as never, categoryName: 'Uncategorized' });
    const user = await show([t]);
    expect(screen.getByText('Which category is this payment?')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Yes' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Choose a category' }));
    expect(onCategory).toHaveBeenCalledExactlyOnceWith(t, screen.getByRole('button', { name: 'Choose a category' }));
  });

  it('leaves out the facts a payment does not have', async () => {
    await show();
    const panel = beside();
    for (const name of ['Your share', 'Balance after', 'Bank reference', 'Repeats', 'Tags', 'Notes']) expect(within(panel).queryByText(name)).not.toBeInTheDocument();
    expect(within(panel).queryByText(/right for this payment/)).not.toBeInTheDocument();
  });

  it('copies the bank reference and says so', async () => {
    const user = await show([txn({ referenceNumber: 'SAMPLE-REF' })]);
    await user.click(screen.getByRole('button', { name: 'Copy bank reference' }));
    expect(await screen.findByText('Copied')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('SAMPLE-REF');
  });

  it('keeps the evidence behind More about this', async () => {
    const user = await show();
    await user.click(await screen.findByText('More about this'));
    expect(screen.getByText('Rule: sample shop')).toBeVisible();
    expect(screen.getByText('92% confidence')).toBeInTheDocument();
  });

  it('says so when the reason cannot be loaded, and still offers the actions', async () => {
    vi.mocked(transactionsApi.explanation).mockRejectedValue(new Error('offline'));
    await show([txn({ cardInstalment: true })]);
    expect(await screen.findByText("Couldn't load why.")).toBeInTheDocument();
    expect(screen.getByText('EMI instalment')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeEnabled();
  });

  it('says why a payment is not counted', async () => {
    vi.mocked(transactionsApi.explanation).mockResolvedValue({
      ...why, reconciliation: { status: 'DUPLICATE', matchedTransactionId: null, summary: 'It matches another payment.', evidence: ['Same amount'] },
    });
    await show([txn({ reconciliationStatus: 'DUPLICATE' })]);
    expect(await screen.findByText('It matches another payment.')).toBeInTheDocument();
    expect(screen.getByText('Same amount')).toBeInTheDocument();
  });

  it('shows what money in counts as, and nothing of the kind for money out', async () => {
    await show([txn({ type: 'INCOME' }), txn({ id: 't2' })]);
    expect(await screen.findByText('Counts as')).toBeInTheDocument();
    expect(within(beside()).getByText('+₹1,299.50')).toHaveClass('text-success');
    await userEvent.click(rowButton('t2'));
    await waitFor(() => expect(screen.queryByText('Counts as')).not.toBeInTheDocument());
  });

  it('asks about the category with Yes and Choose another, and has Change', async () => {
    const t = txn({ needsCategoryReview: true });
    const user = await show([t]);
    await user.click(screen.getByRole('button', { name: 'Yes' }));
    expect(onCategory).toHaveBeenLastCalledWith(t, expect.any(HTMLElement), true);
    await user.click(screen.getByRole('button', { name: 'Choose another' }));
    expect(onCategory).toHaveBeenLastCalledWith(t, expect.any(HTMLElement));
    await user.click(screen.getByRole('button', { name: 'Change category' }));
    expect(onCategory).toHaveBeenCalledTimes(3);
  });
});

describe('where it came from', () => {
  it('links to the statement', async () => {
    vi.mocked(transactionsApi.source).mockResolvedValue({ available: true, statementDeleted: false, statementImportId: 's1', fileName: 'x.pdf', displayTitle: 'Sample Savings, August 2026' });
    const user = await show();
    expect(await screen.findByText('Sample Savings, August 2026')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Open statement' });
    expect(link).toHaveAttribute('href', '/app/statements?statement=s1');
    await user.click(link);
    expect(trackNavigation).toHaveBeenCalledExactlyOnceWith('statement-history', 'contextual');
  });
  it.each([
    [{ statementDeleted: true, sourceLabel: 'CSV_IMPORT' }, 'The statement this came from was deleted.'],
    [{ statementDeleted: false, sourceLabel: 'MANUAL' }, 'Not from a statement.'],
    [{ statementDeleted: false, sourceLabel: 'CSV_IMPORT' }, 'Fynora has no record of which statement this came from.'],
  ])('%o', async (source, words) => {
    vi.mocked(transactionsApi.source).mockResolvedValue({ available: false, ...source });
    await show();
    expect(await screen.findByText(words)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open statement' })).not.toBeInTheDocument();
  });
});

it('does not go back to an older answer about the open payment', async () => {
  const hook = renderHook(() => useOpenPayment([]));
  act(() => hook.result.current.open(txn({ version: 3 })));
  act(() => hook.result.current.update(txn({ version: 5, merchant: 'new' })));
  act(() => hook.result.current.update(txn({ version: 4, merchant: 'late' })));
  expect(hook.result.current.payment?.merchant).toBe('new');
  // Nor to a late answer about the one that was open before it.
  act(() => hook.result.current.update(txn({ id: 'other', version: 9 })));
  expect(hook.result.current.payment?.id).toBe('t1');
});

describe('actions', () => {
  it.each([
    ['an ordinary payment', {}, ['Edit', 'Mark as transfer', 'Money with people', 'Delete'], ['Not a transfer']],
    ['a transfer', { reconciliationStatus: 'TRANSFER' }, ['Edit', 'Not a transfer', 'Delete'], ['Mark as transfer', 'Money with people']],
    ['a duplicate', { reconciliationStatus: 'DUPLICATE' }, ['Edit', 'Delete'], ['Mark as transfer', 'Not a transfer', 'Money with people']],
    ['money in from a business', { type: 'INCOME', counterpartyType: 'BUSINESS' }, ['Mark as transfer'], ['Money with people']],
  ] as [string, Partial<Transaction>, string[], string[]][])('%s', async (_name, part, has, hasNot) => {
    await show([txn(part)]);
    for (const name of has) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    for (const name of hasNot) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All payments with Sample Shop' })).toHaveAttribute('href', '/app/transactions?payee=t1');
  });

  it('asks Fyn about the category in the month of the payment, only while Fyn is on and the payment counts', async () => {
    const user = await show([txn(), txn({ id: 't2', reconciliationStatus: 'TRANSFER' }), txn({ id: 't3', type: 'INCOME' }), txn({ id: 't4', categoryId: null as never, categoryName: 'Uncategorized' })], { fyn: true });
    await user.click(screen.getByRole('button', { name: 'Ask Fyn about Food in August' }));
    expect(fynAsk).toHaveBeenCalledExactlyOnceWith(
      { text: 'How much went to Food in August 2026?', lookup: 'SPENDING', categories: ['Food'], from: '2026-08', to: '2026-08' });
    expect(screen.queryByRole('region', { name: 'Payment details' })).not.toBeInTheDocument();
    for (const id of ['t2', 't3', 't4']) {
      await user.click(rowButton(id));
      expect(screen.queryByRole('button', { name: /^Ask Fyn/ })).not.toBeInTheDocument();
    }
  });

  it('is without Ask Fyn when Fyn is off', async () => {
    await show();
    expect(screen.queryByRole('button', { name: /^Ask Fyn/ })).not.toBeInTheDocument();
  });

  it('deletes only after its own question', async () => {
    vi.mocked(transactionsApi.remove).mockResolvedValue({} as never);
    const user = await show([txn(), txn({ id: 't2' })]);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    const ask = screen.getByRole('alertdialog');
    expect(ask).toHaveTextContent('Delete this payment from Fynora?');
    expect(ask).toHaveTextContent("Your Sample Savings balance in Fynora may change. Nothing changes at your bank. This can't be undone.");
    await user.click(within(ask).getByRole('button', { name: 'Cancel' }));
    expect(transactionsApi.remove).not.toHaveBeenCalled();
    expect(beside()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Payment details' })).not.toBeInTheDocument());
    expect(transactionsApi.remove).toHaveBeenCalledExactlyOnceWith('t1');
    expect(rowButton('t2')).toHaveFocus();
  });

  it('stays open and says so when it could not be deleted', async () => {
    vi.mocked(transactionsApi.remove).mockRejectedValue(new Error('offline'));
    const user = await show();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't delete this payment. Try again.");
    expect(changed).not.toHaveBeenCalled();
  });

  it('takes a transfer apart', async () => {
    const after = txn({ reconciliationStatus: 'OK', version: 4 });
    vi.mocked(transactionsApi.unmarkTransfer).mockResolvedValue(after);
    const user = await show([txn({ reconciliationStatus: 'TRANSFER' })]);
    await user.click(screen.getByRole('button', { name: 'Not a transfer' }));
    expect(await screen.findByRole('button', { name: 'Mark as transfer' })).toBeInTheDocument();
    expect(changed).toHaveBeenCalledWith(after);
  });

  it('takes one that was already deleted elsewhere off the list as well', async () => {
    vi.mocked(transactionsApi.remove).mockRejectedValue({ response: { status: 404 } });
    const user = await show();
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Payment details' })).not.toBeInTheDocument());
    expect(changed).toHaveBeenCalledOnce();
  });

  it('does not say under the next payment that the last one was not deleted', async () => {
    let fail!: (e: Error) => void;
    vi.mocked(transactionsApi.remove).mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const user = await show([txn(), txn({ id: 't2', merchant: 'next shop' })]);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Next payment' }));
    await act(async () => fail(new Error('offline')));
    expect(within(beside()).getByRole('heading', { name: 'Next Shop' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Previous payment' }));
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't delete this payment. Try again.");
  });

  it('leaves the next payment open when the last one is deleted meanwhile', async () => {
    let done!: (v: never) => void;
    vi.mocked(transactionsApi.remove).mockReturnValue(new Promise((resolve) => { done = resolve; }));
    const user = await show([txn(), txn({ id: 't2', merchant: 'next shop' })]);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Next payment' }));
    await act(async () => done({} as never));
    expect(changed).toHaveBeenCalled();
    expect(within(beside()).getByRole('heading', { name: 'Next Shop' })).toBeInTheDocument();
  });

  it('shows a correction of a few paise as two different amounts', async () => {
    vi.mocked(transactionsApi.correctionHistory).mockResolvedValue([
      { action: 'ACCOUNT_AGGREGATOR_TRANSACTION_CORRECTED', metadata: { previousAmount: 500.1, newAmount: 500.4 }, createdAt: '2026-09-14T00:00:00Z' }]);
    const user = await show([txn({ pendingBankCorrection: true })]);
    await user.click(screen.getByRole('button', { name: 'See what changed' }));
    expect(await screen.findByText('₹500.10 → ₹500.40')).toBeInTheDocument();
    expect(screen.getByText(/currently ₹1,299\.50 in Fynora/)).toBeInTheDocument();
  });

  it('opens the transfer picker, the correction and the people window', async () => {
    vi.mocked(transactionsApi.correctionHistory).mockResolvedValue([
      { action: 'ACCOUNT_AGGREGATOR_TRANSACTION_CORRECTED', metadata: { previousAmount: 500, newAmount: 700 }, createdAt: '2026-09-14T00:00:00Z' }]);
    vi.mocked(transactionsApi.acknowledgeBankCorrection).mockResolvedValue(txn({ version: 4 }));
    vi.mocked(transactionsApi.markTransfer).mockResolvedValue(txn({ reconciliationStatus: 'TRANSFER', version: 5 }));
    vi.mocked(transactionsApi.search).mockResolvedValue({
      content: [txn({ id: 'x', accountId: 'a2', type: 'INCOME', merchant: 'other side', description: 'OTHER SIDE' })], page: 0, size: 10, totalElements: 1, totalPages: 1 });
    const user = await show([txn({ pendingBankCorrection: true })]);
    await user.click(screen.getByRole('button', { name: 'See what changed' }));
    expect(await screen.findByText(/500.*700/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'See what changed' })).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Money with people' }));
    expect(await screen.findByRole('heading', { name: 'With people' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(beside()).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Mark as transfer' }));
    await user.type(screen.getByPlaceholderText(/search by description/i), 'other');
    await user.click(await screen.findByText('Other Side'));
    expect(await screen.findByRole('button', { name: 'Not a transfer' })).toBeInTheDocument();
    expect(transactionsApi.markTransfer).toHaveBeenCalledWith('t1', 'x');
  });
});

describe('money with people', () => {
  const credit = () => txn({ id: 'c1', merchant: 'Flatmate share', type: 'INCOME', amount: 9000, date: '2026-10-04', counterpartyType: 'PERSON' });
  it('"Share of a bill" closes the window and opens the bill picker on the bills around the money', async () => {
    const user = await show([credit()]);
    await user.click(screen.getByRole('button', { name: 'Money with people' }));
    await user.click(await screen.findByRole('button', { name: 'Share of a bill' }));
    expect(await screen.findByRole('heading', { name: 'Share of which bill?' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'With people' })).not.toBeInTheDocument();
    await waitFor(() => expect(transactionsApi.search).toHaveBeenCalledWith(expect.objectContaining({ type: 'EXPENSE', dateFrom: '2026-09-20', dateTo: '2026-10-18' })));
  });
  it('"See <person>" opens their page', async () => {
    vi.mocked(peopleApi.paymentPeople).mockResolvedValue({ trackable: true, person: { personKey: 'vpa:flatmate.a', label: 'Flatmate A' }, answer: null });
    const user = await show([credit()]);
    await user.click(screen.getByRole('button', { name: 'Money with people' }));
    await user.click(await screen.findByRole('button', { name: 'See Flatmate A' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/app/people/vpa%3Aflatmate.a');
  });
});

describe('refunds', () => {
  const refund = txn({ id: 'r1', type: 'INCOME', reconciliationStatus: 'REFUND', date: '2026-10-20', amount: 1205 });
  const purchase = txn({ id: 'p1', merchant: 'exampletrip', description: 'EXAMPLETRIP', date: '2026-10-11', amount: 1346 });
  const linked = {
    ...why, reconciliation: { status: 'REFUND' as const, matchedTransactionId: 'p1', summary: 'Matched as a refund of an earlier purchase.', evidence: ['Refund word'] },
    refund: { ...noRefund, purchase: { id: 'p1', label: 'Exampletrip', date: '2026-10-11', amount: 1346 }, reason: 'It came from the same shop.' },
  };

  it('opens the purchase, though it is not in the list', async () => {
    vi.mocked(transactionsApi.explanation).mockImplementation(async (id) => (id === 'p1' ? { ...why, refund: { ...noRefund, refunds: [{ id: 'r1', date: '2026-10-20', amount: 1205 }], youPaid: 141 } } : linked));
    vi.mocked(transactionsApi.search).mockResolvedValue({ content: [txn({ id: 'other' }), purchase], page: 0, size: 100, totalElements: 2, totalPages: 1 });
    const user = await show([refund]);
    await user.click(await screen.findByRole('button', { name: 'Refund for Exampletrip, 11 Oct' }));
    expect(await screen.findByText('You paid: ₹141')).toBeInTheDocument();
    expect(within(beside()).getByRole('heading', { level: 2, name: 'Exampletrip' })).toHaveFocus();
    expect(transactionsApi.search).toHaveBeenCalledWith(expect.objectContaining({ dateFrom: '2026-10-11', dateTo: '2026-10-11' }));
    expect(screen.queryByText('Refund word')).not.toBeInTheDocument();
  });

  it('does not open the purchase once the details are closed', async () => {
    vi.mocked(transactionsApi.explanation).mockResolvedValue(linked);
    let arrive!: (v: never) => void;
    vi.mocked(transactionsApi.search).mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    const user = await show([refund]);
    await user.click(await screen.findByRole('button', { name: 'Refund for Exampletrip, 11 Oct' }));
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await act(async () => arrive({ content: [purchase], page: 0, size: 100, totalElements: 1, totalPages: 1 } as never));
    expect(screen.queryByRole('region', { name: 'Payment details' })).not.toBeInTheDocument();
  });

  it('says so when the purchase cannot be opened', async () => {
    vi.mocked(transactionsApi.explanation).mockResolvedValue(linked);
    const user = await show([refund]);
    await user.click(await screen.findByRole('button', { name: 'Refund for Exampletrip, 11 Oct' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't open that payment.");
  });

  it('reads everything again after "Not this purchase", and More choices opens the picker below', async () => {
    vi.mocked(transactionsApi.explanation).mockResolvedValueOnce(linked).mockResolvedValue({ ...why, refund: { ...noRefund, unlinkedByYou: true } });
    vi.mocked(transactionsApi.unlinkRefund).mockResolvedValue({ ...refund, reconciliationStatus: 'OK', version: 4 });
    const user = await show([refund]);
    await user.click(await screen.findByRole('button', { name: 'Not this purchase' }));
    expect(await screen.findByText('Not linked to a purchase')).toBeInTheDocument();
    expect(changed).toHaveBeenCalled();
    await user.click(await screen.findByRole('button', { name: 'More choices' }));
    expect(await screen.findByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('keeps the plain line when the purchase is not known', async () => {
    vi.mocked(transactionsApi.explanation).mockResolvedValue({ ...linked, refund: undefined });
    await show([refund]);
    expect(await screen.findByText('Matched as a refund of an earlier purchase.')).toBeInTheDocument();
  });
});

describe('the keyboard', () => {
  const rows = ['t1', 't2', 't3'].map((id) => txn({ id, merchant: `shop ${id}`, description: `Shop ${id}` }));
  const shown = () => within(screen.getByLabelText('Payment details')).getByRole('heading', { level: 2 }).textContent;

  it('steps with Up and Down, the focus with it, and stops at the ends', async () => {
    const user = await show(rows);
    await user.keyboard('{ArrowDown}');
    expect(shown()).toBe('Shop t2');
    expect(rowButton('t2')).toHaveFocus();
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(shown()).toBe('Shop t3');
    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowUp}');
    expect(shown()).toBe('Shop t1');
    expect(screen.getByRole('button', { name: 'Previous payment' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Next payment' }));
    expect(shown()).toBe('Shop t2');
  });

  it('leaves the arrows and Escape to a text box, an open box and a window', async () => {
    const user = await show(rows);
    await user.click(screen.getByRole('textbox', { name: 'Search' }));
    await user.keyboard('{ArrowDown}');
    expect(shown()).toBe('Shop t1');
    await user.click(screen.getByRole('button', { name: 'Dates' }));
    await user.keyboard('{ArrowDown}');
    expect(shown()).toBe('Shop t1');
    await user.keyboard('{Escape}');
    expect(screen.queryByText('Box')).not.toBeInTheDocument();
    expect(shown()).toBe('Shop t1');
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.keyboard('{ArrowDown}{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(shown()).toBe('Shop t1');
  });

  it('closes with Escape and gives focus back to the row, beside the list and over it', async () => {
    for (const wide of [true, false]) {
      const user = await show(rows, { wide });
      expect(screen.queryByRole('dialog') !== null).toBe(!wide);
      await user.keyboard('{ArrowDown}{Escape}');
      expect(screen.queryByLabelText('Payment details')).not.toBeInTheDocument();
      expect(rowButton('t2')).toHaveFocus();
      document.body.innerHTML = '';
    }
  });

  it('goes into the details when opened with the keyboard, and steps from there', async () => {
    const user = await show(rows);
    rowButton('t2').focus();
    await user.keyboard('{Enter}');
    expect(within(beside()).getByRole('heading', { level: 2, name: 'Shop t2' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(within(beside()).getByRole('heading', { level: 2, name: 'Shop t3' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(rowButton('t3')).toHaveFocus();
  });

  it('keeps focus inside over the list, and lets it go beside it', async () => {
    const user = await show(rows, { wide: false });
    const dialog = screen.getByRole('dialog', { name: 'Payment details' });
    for (let i = 0; i < 25; i++) await user.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });
});

describe('editing', () => {
  const edit = async (user: ReturnType<typeof userEvent.setup>) => user.click(screen.getByRole('button', { name: 'Edit' }));
  const save = () => screen.getByRole('button', { name: 'Save changes' });

  it('sends the version that was open, and shows the saved payment', async () => {
    const after = txn({ description: 'New words', merchant: '', version: 4 });
    vi.mocked(transactionsApi.update).mockResolvedValue(after);
    const user = await show();
    await edit(user);
    await user.clear(screen.getByLabelText('Description'));
    await user.type(screen.getByLabelText('Description'), 'New words');
    await user.click(save());
    await waitFor(() => expect(within(beside()).getByRole('heading', { level: 2 })).toHaveTextContent('New words'));
    expect(transactionsApi.update).toHaveBeenCalledWith('t1', expect.objectContaining({ description: 'New words', version: 3, amount: 1299.5, notes: '', tags: [] }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  // CONFLICT: two saves at the same moment, which only the database can tell apart.
  it.each(['TXN_037', 'CONFLICT'])('keeps what was typed when the payment changed meanwhile, and Save then works (%s)', async (errorCode) => {
    vi.mocked(transactionsApi.update).mockRejectedValueOnce({ response: { status: 409, data: { errorCode, message: 'This payment changed since you opened it.' } } }).mockResolvedValue(txn({ version: 9 }));
    vi.mocked(transactionsApi.search).mockResolvedValue({ content: [txn({ merchant: 'renamed shop', categoryName: 'Travel', version: 8 })], page: 0, size: 100, totalElements: 1, totalPages: 1 });
    const user = await show();
    await edit(user);
    await user.type(screen.getByLabelText('Notes'), 'My note');
    await user.click(save());
    expect(await screen.findByRole('alert')).toHaveTextContent('This payment changed since you opened it. What you typed is kept. Save again to use it.');
    expect(screen.getByLabelText('Notes')).toHaveValue('My note');
    expect(screen.getByLabelText('Merchant')).toHaveValue('renamed shop');
    await user.click(save());
    await waitFor(() => expect(transactionsApi.update).toHaveBeenCalledTimes(2));
    expect(vi.mocked(transactionsApi.update).mock.lastCall).toEqual(['t1', expect.objectContaining({ notes: 'My note', merchant: 'renamed shop', categoryName: 'Travel', version: 8 })]);
    // The category was changed elsewhere, not here: there is nothing to ask about it.
    expect(transactionsApi.similar).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('says a new category will be used again', async () => {
    vi.mocked(transactionsApi.update).mockResolvedValue(txn({ categoryId: 'c2', categoryName: 'Travel', version: 4 }));
    const user = await show();
    await edit(user);
    await user.click(screen.getByRole('combobox', { name: 'Category' }));
    await user.click(await screen.findByRole('option', { name: 'Travel' }));
    await act(async () => { save().click(); });
    expect(await screen.findByText('Fynora will use this for future transactions like this one.')).toBeInTheDocument();
  });
});
