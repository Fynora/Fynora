import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CategoryPickerModal } from '../components/CategoryPickerModal';
import { EditTransactionSheet } from './EditTransactionSheet';
import { categoriesApi, transactionsApi, peopleApi } from '../api/endpoints';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { AppAlert } from '../lib/appAlert';
import type { Transaction } from '../types';
import { expectHaptics } from '../test/haptics';

jest.mock('../api/endpoints', () => ({
  transactionsApi: { update: jest.fn(), similar: jest.fn(), search: jest.fn() },
  categoriesApi: { list: jest.fn(), options: jest.fn() },
  // The tag question (relationships spec §5.6): no one person unless a test says so.
  peopleApi: {
    personOf: jest.fn().mockRejectedValue(new Error('not one payee')), person: jest.fn(),
    setRelationship: jest.fn().mockResolvedValue({ filed: 0, undoId: null }),
  },
}));

jest.mock('../lib/invalidateFinancialData', () => ({
  invalidateFinancialData: jest.fn(),
}));

const transactions = transactionsApi as jest.Mocked<typeof transactionsApi>;
const categories = categoriesApi as jest.Mocked<typeof categoriesApi>;

const TXN: Transaction = {
  id: 't-1',
  accountId: 'a-1',
  categoryId: 'c-1',
  categoryName: 'Food',
  date: '2026-07-14',
  description: 'Grocery run',
  merchant: 'Big Bazaar',
  paymentMethod: 'CARD',
  // Signed, matching the real read model (negative for an EXPENSE) -- see LedgerScreen's own
  // Math.abs()+sign-prefix rendering. Deliberately NOT a positive number here: that would hide
  // exactly the bug this fixture exists to catch (the Amount field must show and submit the
  // positive 1250 a human -- and the backend's requireAmountWithinBounds -- both expect).
  amount: -1250,
  type: 'EXPENSE',
  tags: ['shared'],
  notes: 'Split with roommate',
  reconciliationStatus: 'OK',
  recurring: false,
  needsCategoryReview: false,
  categoryManuallySet: false,
} as Transaction;

const onClose = jest.fn();
const onSaved = jest.fn();

function renderSheet(transaction: Transaction = TXN) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <EditTransactionSheet transaction={transaction} onClose={onClose} onSaved={onSaved} />
    </QueryClientProvider>
  );
}

async function settle() {
  await act(async () => {});
}

beforeEach(() => {
  onClose.mockReset();
  onSaved.mockReset();
  transactions.update.mockReset();
  transactions.search.mockReset();
  // No other row from the payee unless a test says so: then a category change asks nothing.
  transactions.similar.mockReset().mockResolvedValue({ similar: 0, keptByUser: 0 });
  categories.list.mockReset().mockResolvedValue([
    { id: 'c-1', name: 'Food', isSystem: true, icon: 'utensils', color: 'orange' },
    { id: 'c-2', name: 'Travel', isSystem: false, icon: 'plane', color: 'blue' },
  ]);
  categories.options.mockReset().mockResolvedValue({ icons: [], colors: [] });
  (invalidateFinancialData as jest.Mock).mockReset();
});

describe('EditTransactionSheet', () => {
  it('ticks only when the type changes', async () => {
    renderSheet();
    await settle();
    fireEvent.press(screen.getByRole('button', { name: /^Expense$/ }));
    expectHaptics({});
    fireEvent.press(screen.getByRole('button', { name: /^Income$/ }));
    expectHaptics({ selection: 1 });
  });

  it('seeds every field from the transaction', () => {
    renderSheet();

    expect(screen.getByLabelText('Description').props.value).toBe('Grocery run');
    expect(screen.getByLabelText('Merchant').props.value).toBe('Big Bazaar');
    // Positive, even though TXN.amount is -1250 -- the field shows what a human means by
    // "amount"; the sign is carried by the Type toggle instead, not this field.
    expect(screen.getByLabelText('Amount').props.value).toBe('1250');
    expect(screen.getByLabelText('Notes').props.value).toBe('Split with roommate');
    expect(screen.getByLabelText('Tags (comma-separated)').props.value).toBe('shared');
    expect(screen.getByText('Food')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Expense/ }).props.accessibilityState.selected
    ).toBe(true);
  });

  it('saves every field, including notes and tags at their literal current value', async () => {
    transactions.update.mockResolvedValue({ ...TXN, description: 'Grocery run (updated)' });
    renderSheet();

    fireEvent.changeText(screen.getByLabelText('Description'), 'Grocery run (updated)');
    fireEvent.changeText(screen.getByLabelText('Tags (comma-separated)'), 'shared, recurring');
    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await settle();

    await waitFor(() => expect(transactions.update).toHaveBeenCalledWith('t-1', {
      date: '2026-07-14',
      description: 'Grocery run (updated)',
      merchant: 'Big Bazaar',
      // Positive, even though TXN.amount above is -1250 -- this is the fix under test: the
      // backend's requireAmountWithinBounds rejects anything <= 0 regardless of type.
      amount: 1250,
      type: 'EXPENSE',
      categoryName: 'Food',
      notes: 'Split with roommate',
      tags: ['shared', 'recurring'],
    }));
    expect(invalidateFinancialData).toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalled();
    expectHaptics({ success: 1 });
  });

  it('sends an explicit empty string for notes, not omitting the field, when cleared', async () => {
    transactions.update.mockResolvedValue(TXN);
    renderSheet();

    fireEvent.changeText(screen.getByLabelText('Notes'), '');
    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await settle();

    await waitFor(() => expect(transactions.update).toHaveBeenCalledWith('t-1', expect.objectContaining({ notes: '' })));
  });

  it('switches type between Expense and Income', () => {
    renderSheet();

    fireEvent.press(screen.getByRole('button', { name: /^Income$/ }));

    expect(screen.getByRole('button', { name: /^Income$/ }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByRole('button', { name: /^Expense$/ }).props.accessibilityState.selected).toBe(false);
  });

  it('disables Save when the amount is zero or blank', () => {
    renderSheet();

    fireEvent.changeText(screen.getByLabelText('Amount'), '0');
    expect(screen.getByRole('button', { name: /^Save Changes$/ }).props.accessibilityState.disabled).toBe(true);
    expect(screen.getByText('Amount must be greater than zero.')).toBeTruthy();

    fireEvent.changeText(screen.getByLabelText('Amount'), '');
    expect(screen.getByRole('button', { name: /^Save Changes$/ }).props.accessibilityState.disabled).toBe(true);
  });

  it('disables Save when the description is blank', () => {
    renderSheet();

    fireEvent.changeText(screen.getByLabelText('Description'), '   ');

    expect(screen.getByRole('button', { name: /^Save Changes$/ }).props.accessibilityState.disabled).toBe(true);
  });

  it('shows an error and does not close when the update request fails', async () => {
    transactions.update.mockRejectedValue(
      Object.assign(new Error('bad'), { isAxiosError: true, response: { status: 400, data: { message: 'Amount must be a valid money value.' } } })
    );
    renderSheet();

    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await settle();

    expect(await screen.findByText('Amount must be a valid money value.')).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expectHaptics({ error: 1 });
  });

  async function pickTravel() {
    fireEvent.press(screen.getByLabelText('Category'));
    await settle();
    fireEvent.press(await screen.findByTestId('category-Travel'));
    await settle();
  }

  it('asks whether to change the payee\'s other transactions when only the category changed', async () => {
    const alertSpy = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    transactions.similar.mockResolvedValue({ similar: 1, keptByUser: 0 });
    transactions.update.mockResolvedValue({ ...TXN, categoryName: 'Travel' });
    renderSheet();

    await pickTravel();
    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    const buttons = alertSpy.mock.calls[0][2]!;
    await act(async () => { buttons.find((b) => b.text === 'All 2')!.onPress!(); });

    await waitFor(() => expect(transactions.update).toHaveBeenCalledWith('t-1',
      expect.objectContaining({ categoryName: 'Travel', applyTo: 'SIMILAR' })));
    alertSpy.mockRestore();
  });

  it('asks whether a tagged person still is what the tag says; Yes changes only this payment', async () => {
    const alertSpy = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    transactions.similar.mockResolvedValue({ similar: 1, keptByUser: 0 });
    transactions.update.mockResolvedValue({ ...TXN, categoryName: 'Travel' });
    taggedCook();
    renderSheet();

    await pickTravel();
    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await waitFor(() => expect(alertSpy).toHaveBeenCalledWith(
      'Is Sample Cook still your Cook?', expect.anything(), expect.anything(), expect.anything()));
    const buttons = alertSpy.mock.calls[0][2]!;
    await act(async () => { buttons.find((b) => b.text === 'Yes')!.onPress!(); });

    await waitFor(() => expect(transactions.update).toHaveBeenCalledWith('t-1',
      expect.objectContaining({ categoryName: 'Travel', applyTo: 'ONLY_THIS' })));
    expect(peopleApi.setRelationship).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('keeps the sheet open and saves nothing when the payee question is cancelled', async () => {
    const alertSpy = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
    transactions.similar.mockResolvedValue({ similar: 1, keptByUser: 0 });
    renderSheet();

    await pickTravel();
    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await waitFor(() => expect(alertSpy).toHaveBeenCalled());
    const buttons = alertSpy.mock.calls[0][2]!;
    await act(async () => { buttons.find((b) => b.text === 'Cancel')!.onPress!(); });

    expect(transactions.update).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /^Save Changes$/ })).toBeEnabled();
    // The category pick ticked; cancelling the question adds nothing.
    expectHaptics({ selection: 1 });
    alertSpy.mockRestore();
  });

  it('asks nothing when the description changes too, and sends no scope', async () => {
    transactions.similar.mockResolvedValue({ similar: 3, keptByUser: 0 });
    transactions.update.mockResolvedValue({ ...TXN, categoryName: 'Travel' });
    renderSheet();

    await pickTravel();
    fireEvent.changeText(screen.getByLabelText('Description'), 'Grocery run (updated)');
    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await settle();

    await waitFor(() => expect(transactions.update).toHaveBeenCalled());
    expect(transactions.similar).not.toHaveBeenCalled();
    expect(transactions.update.mock.calls[0][1]).not.toHaveProperty('applyTo');
  });

  it('updates the category once one is picked from the category picker', async () => {
    renderSheet();

    fireEvent.press(screen.getByLabelText('Category'));
    await settle();
    fireEvent.press(await screen.findByTestId('category-Travel'));
    await settle();

    expect(screen.getByText('Travel')).toBeTruthy();
  });
});

describe('a payment that changed while it was open', () => {
  const CHANGED = 'This payment changed since you opened it. What you typed is kept. Save again to use it.';
  const REOPEN = 'This payment changed since you opened it. Close it and open it again to change it.';
  const refusedWith = (errorCode: string) => ({ response: { status: 409, data: { errorCode, message: 'server words' } } });
  const dayHolds = (...content: Transaction[]) =>
    transactions.search.mockResolvedValue({ content, page: 0, size: 100, totalElements: content.length, totalPages: 1 });
  const save = async () => {
    fireEvent.press(screen.getByRole('button', { name: /^Save Changes$/ }));
    await settle();
  };

  it('sends the version that was opened', async () => {
    transactions.update.mockResolvedValue(TXN);
    renderSheet({ ...TXN, version: 0 });
    await save();
    expect(transactions.update.mock.calls[0][1]).toHaveProperty('version', 0);
  });

  it('sends none when the payment has none', async () => {
    transactions.update.mockResolvedValue(TXN);
    renderSheet();
    await save();
    expect(transactions.update.mock.calls[0][1]).not.toHaveProperty('version');
  });

  it.each(['TXN_037', 'CONFLICT'])('keeps what was typed and brings in the rest, on %s', async (code) => {
    transactions.update.mockRejectedValueOnce(refusedWith(code)).mockResolvedValueOnce(TXN);
    dayHolds({ ...TXN, version: 5, notes: 'Newer note', amount: -900 });
    renderSheet({ ...TXN, version: 4 });
    fireEvent.changeText(screen.getByLabelText('Merchant'), 'Sample Shop');
    await save();

    expect(screen.getByText(CHANGED)).toBeTruthy();
    expect(onSaved).not.toHaveBeenCalled();
    expect(transactions.search.mock.calls[0][0]).toMatchObject({ dateFrom: '2026-07-14', dateTo: '2026-07-14' });
    expect(screen.getByLabelText('Merchant').props.value).toBe('Sample Shop');
    expect(screen.getByLabelText('Notes').props.value).toBe('Newer note');
    expect(screen.getByLabelText('Amount').props.value).toBe('900');

    await save();
    expect(transactions.update.mock.calls[1][1]).toMatchObject({ merchant: 'Sample Shop', notes: 'Newer note', amount: 900, version: 5 });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it('keeps a field that was emptied, and a category that was picked', async () => {
    transactions.update.mockRejectedValueOnce(refusedWith('TXN_037')).mockResolvedValueOnce(TXN);
    dayHolds({ ...TXN, version: 5, notes: 'Newer note', categoryName: 'Bills' });
    renderSheet({ ...TXN, version: 4 });
    fireEvent.changeText(screen.getByLabelText('Notes'), '');
    fireEvent.press(screen.getByLabelText('Category'));
    fireEvent.press(await screen.findByTestId('category-Travel'));
    await settle();
    await save();

    expect(screen.getByLabelText('Notes').props.value).toBe('');
    expect(screen.getByText('Travel')).toBeTruthy();
    await save();
    expect(transactions.update.mock.calls[1][1]).toMatchObject({ notes: '', categoryName: 'Travel', version: 5 });
  });

  it.each([
    ['is not in its day any more', () => dayHolds()],
    ['cannot be read', () => transactions.search.mockRejectedValue(new Error('offline'))],
  ])('says to open it again when it %s', async (_, set) => {
    set();
    transactions.update.mockRejectedValueOnce(refusedWith('TXN_037'));
    renderSheet({ ...TXN, version: 4 });
    fireEvent.changeText(screen.getByLabelText('Merchant'), 'Sample Shop');
    await save();
    expect(screen.getByText(REOPEN)).toBeTruthy();
    expect(screen.getByLabelText('Merchant').props.value).toBe('Sample Shop');
  });

  it('reads the lists again, so that opening it again shows the newer one', async () => {
    transactions.update.mockRejectedValueOnce(refusedWith('TXN_037'));
    dayHolds();
    renderSheet({ ...TXN, version: 4 });
    await save();
    expect(invalidateFinancialData).toHaveBeenCalledTimes(1);
  });

  // Deleting the category moves its payments to another one, which is a newer version of this payment too.
  it('is not taken for changed after its own category is deleted from here', async () => {
    transactions.update.mockResolvedValue(TXN);
    dayHolds({ ...TXN, version: 5, categoryName: 'Travel' });
    renderSheet({ ...TXN, version: 4 });
    fireEvent.changeText(screen.getByLabelText('Merchant'), 'Sample Shop');
    await act(async () => { screen.UNSAFE_getByType(CategoryPickerModal).props.onSelectedCategoryDeleted(); });

    expect(screen.getByText('Travel')).toBeTruthy();
    await save();
    expect(transactions.update.mock.calls[0][1]).toMatchObject({ merchant: 'Sample Shop', categoryName: 'Travel', version: 5 });
    expect(transactions.similar).not.toHaveBeenCalled();
  });

  it('keeps the category as it is when the payment cannot be read after that', async () => {
    transactions.update.mockResolvedValue(TXN);
    transactions.search.mockRejectedValue(new Error('offline'));
    renderSheet({ ...TXN, version: 4 });
    await act(async () => { screen.UNSAFE_getByType(CategoryPickerModal).props.onSelectedCategoryDeleted(); });
    await save();
    expect(transactions.update.mock.calls[0][1]).toMatchObject({ categoryName: null, version: 4 });
  });

  it('leaves any other refusal as it was', async () => {
    transactions.update.mockRejectedValueOnce(refusedWith('TXN_001'));
    renderSheet({ ...TXN, version: 4 });
    await save();
    expect(transactions.search).not.toHaveBeenCalled();
    expect(invalidateFinancialData).not.toHaveBeenCalled();
    expect(screen.queryByText(CHANGED)).toBeNull();
  });
});

/** Their person, tagged Cook: a tag that files their payments into Household help. Invented names. */
function taggedCook() {
  (peopleApi.personOf as jest.Mock).mockResolvedValueOnce({ personKey: 'vpa:sample.cook', label: 'Sample Cook' });
  (peopleApi.person as jest.Mock).mockResolvedValueOnce({
    personKey: 'vpa:sample.cook', label: 'Sample Cook', owedToUser: 0, since: null, family: false, timeline: [], rules: [],
    relationship: 'COOK',
  });
}
