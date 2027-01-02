import { AccessibilityInfo, Platform, ScrollView, Share } from 'react-native';
import { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { light } from '../theme/palette';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { payeeJoinsApi, peopleApi, type PersonDetail } from '../api/endpoints';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { dismissCurrentAppAlert, getCurrentAppAlert } from '../lib/appAlert';
import { PersonScreen } from './PersonScreen';

// Hoisted above the imports by babel-jest. Every name and amount here is invented.
const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}));
jest.mock('../api/endpoints', () => ({
  peopleApi: {
    person: jest.fn(), setRelationship: jest.fn(), relationshipPreview: jest.fn(), undoRelationship: jest.fn(), removeSplitRule: jest.fn(), deleteEntry: jest.fn(), settle: jest.fn(), payCash: jest.fn(), renamePerson: jest.fn(),
    setEntryDueDate: jest.fn(), setPartDueDate: jest.fn(),
    preferences: jest.fn(), setOwnUpiId: jest.fn(),
  },
  // Payee joins (2026-12-01): not offered here; PayeeJoinPicker.test.tsx covers it.
  payeeJoinsApi: { view: jest.fn().mockResolvedValue({ joinsOffered: false, canJoin: false, joined: [] }) },
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ fullName: 'Sample User' }) }));
jest.mock('../lib/invalidateFinancialData', () => ({
  ...jest.requireActual('../lib/invalidateFinancialData'),
  invalidateFinancialData: jest.fn(),
}));
// Capturing a view and the share sheet are native; shareCard.test.ts covers them.
jest.mock('../lib/shareCard', () => ({ shareCard: jest.fn() }));
jest.mock('../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => null) }));

const person = peopleApi.person as jest.Mock;
const setRelationship = peopleApi.setRelationship as jest.Mock;
const relationshipPreview = peopleApi.relationshipPreview as jest.Mock;
const undoRelationship = peopleApi.undoRelationship as jest.Mock;
const removeSplitRule = peopleApi.removeSplitRule as jest.Mock;
const deleteEntry = peopleApi.deleteEntry as jest.Mock;
const settle = peopleApi.settle as jest.Mock;
const payCash = peopleApi.payCash as jest.Mock;
const renamePerson = peopleApi.renamePerson as jest.Mock;
const preferences = peopleApi.preferences as jest.Mock;

function detail(overrides: Partial<PersonDetail> = {}): PersonDetail {
  return {
    personKey: 'vpa:friend.k', label: 'Friend K', owedToUser: 500, since: '2026-09-03', family: false,
    timeline: [
      { date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1' },
      { date: '2026-09-20', kind: 'PAID_BACK', amount: 1500, txnId: 't2' },
    ],
    rules: [],
    ...overrides,
  };
}

function show(personKey = 'vpa:friend.k') {
  const route = { key: 'Person-1', name: 'Person' as const, params: { personKey } };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <PersonScreen route={route} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  person.mockReset().mockResolvedValue(detail());
  setRelationship.mockReset().mockResolvedValue({ filed: 0, undoId: null });
  relationshipPreview.mockReset().mockResolvedValue({ categoryName: 'Household help', willFile: 7, keptAsSet: 2 });
  undoRelationship.mockReset().mockResolvedValue({ restored: 1 });
  removeSplitRule.mockReset().mockResolvedValue(undefined);
  deleteEntry.mockReset().mockResolvedValue(undefined);
  settle.mockReset().mockResolvedValue(undefined);
  payCash.mockReset().mockResolvedValue(undefined);
  renamePerson.mockReset().mockResolvedValue({ personKey: 'vpa:friend.k', label: 'Kiran' });
  (invalidateFinancialData as jest.Mock).mockReset();
  preferences.mockReset().mockResolvedValue({ ownUpiId: null });
});

describe('PersonScreen', () => {
  it('shows what they owe, since when, and the history oldest first', async () => {
    show();
    expect(await screen.findByText('Friend K')).toBeTruthy();
    expect(person).toHaveBeenCalledWith('vpa:friend.k');
    expect(screen.getByText('Owes you ₹500')).toBeTruthy();
    expect(screen.getByText('Open since 3 Sep')).toBeTruthy();
    expect(screen.getByText('You lent ₹2,000')).toBeTruthy();
    expect(screen.getByText('Paid back ₹1,500')).toBeTruthy();
  });

  it('says when the user owes them, and when nothing is open', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: -800, timeline: [{ date: '2026-09-12', kind: 'BORROWED', amount: 800, txnId: 't3' }] }));
    show();
    expect(await screen.findByText('You owe ₹800')).toBeTruthy();
    expect(screen.getByText('You borrowed ₹800')).toBeTruthy();
  });

  it('says "All settled" with nothing open', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: 0, since: null }));
    show();
    expect(await screen.findByText('All settled')).toBeTruthy();
    expect(screen.queryByText(/Open since/)).toBeNull();
  });

  it('friendBillTimelineText: their bill reads as your part of it, with no due date or Undo', async () => {
    person.mockResolvedValue(detail({
      owedToUser: -1000,
      timeline: [{ date: '2026-12-05', kind: 'BORROWED', amount: 1000, txnId: null, entryId: null, open: true, otherBillId: 'ob-1' }],
    }));
    show();
    expect(await screen.findByText('Your part of a bill they paid ₹1,000')).toBeTruthy();
    expect(screen.queryByText(/You borrowed/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Due date for|^Add a due date|^Change the due date/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Undo / })).toBeNull();
  });

  it('names every kind of entry in the history', async () => {
    person.mockResolvedValueOnce(detail({
      owedToUser: 0,
      timeline: [
        { date: '2026-09-01', kind: 'SHARE', amount: 9000, txnId: 'a' },
        { date: '2026-09-02', kind: 'REPAID', amount: 300, txnId: 'b' },
        { date: '2026-09-03', kind: 'CASH_SETTLED', amount: 200, txnId: null },
        { date: '2026-09-04', kind: 'LET_GO', amount: 100, txnId: null },
        { date: '2026-09-05', kind: 'LENT', amount: 400, txnId: 'c', splitBillId: 'c' },
        { date: '2026-09-06', kind: 'LENT', amount: 700, txnId: 'd' },
      ],
    }));
    show();
    expect(await screen.findByText('Their share of a bill ₹9,000')).toBeTruthy();
    expect(screen.getByText('Their part of a split bill ₹400')).toBeTruthy();
    expect(screen.getByText('You lent ₹700')).toBeTruthy();
    expect(screen.getByText('You paid back ₹300')).toBeTruthy();
    expect(screen.getByText('Settled in cash ₹200')).toBeTruthy();
    expect(screen.getByText('Let go ₹100')).toBeTruthy();
  });

  it('removes a rule, and every figure refreshes', async () => {
    person.mockResolvedValue(detail({
      rules: [{ id: 'r1', senderKey: 'vpa:friend.k', billCategoryId: 'c', billCategory: 'Rent', billPayeeKey: 'vpa:owner.b', billMerchant: 'Sample Owner' }],
    }));
    show();
    expect(await screen.findByText('Rent shares, every month')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: 'Remove the Rent rule' }));
    await waitFor(() => expect(removeSplitRule).toHaveBeenCalledWith('r1'));
    await waitFor(() => expect(invalidateFinancialData).toHaveBeenCalled());
  });

  it('says so when the page cannot be loaded', async () => {
    person.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByText("We couldn't load this. Pull down to try again.")).toBeTruthy();
  });
});

describe('PersonScreen: undoing a history line', () => {
  const withIds = detail({
    timeline: [
      { date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1', entryId: 'e1' },
      { date: '2026-09-10', kind: 'SHARE', amount: 300, txnId: 'c1', entryId: null },
      { date: '2026-09-20', kind: 'CASH_SETTLED', amount: 2000, txnId: null, entryId: 'e2' },
      { date: '2026-09-21', kind: 'LET_GO', amount: 700, txnId: 't3', entryId: 'e3' },
    ],
  });

  it('every entry line has Undo, and a share line has none', async () => {
    person.mockResolvedValue(withIds);
    show();
    expect(await screen.findByRole('button', { name: 'Undo you lent ₹2,000' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo settled in cash ₹2,000' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Undo let go ₹700' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Undo / })).toHaveLength(3);
  });

  it('Undo calls deleteEntry, refreshes, and says Undone', async () => {
    person.mockResolvedValue(withIds);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Undo you lent ₹2,000' }));
    await waitFor(() => expect(deleteEntry).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText('Undone.')).toBeTruthy();
    expect(invalidateFinancialData).toHaveBeenCalled();
  });

  it('says Undone out loud to a screen reader, since the line it undid goes away', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    person.mockResolvedValue(withIds);
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Undo you lent ₹2,000' }));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Undone.'));
    announce.mockRestore();
  });

  it('a second Undo tap while saving does nothing', async () => {
    person.mockResolvedValue(withIds);
    deleteEntry.mockReturnValue(new Promise(() => {}));
    show();
    const undo = await screen.findByRole('button', { name: 'Undo you lent ₹2,000' });
    fireEvent.press(undo);
    fireEvent.press(screen.getByRole('button', { name: 'Undo let go ₹700' }));
    expect(deleteEntry).toHaveBeenCalledTimes(1);
  });

  it('no Undo without an entry id (an older server)', async () => {
    show();
    expect(await screen.findByText('You lent ₹2,000')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Undo / })).not.toBeOnTheScreen();
  });

  it('a failed Undo shows the error and says nothing was undone', async () => {
    person.mockResolvedValue(withIds);
    deleteEntry.mockRejectedValueOnce(Object.assign(new Error('x'), {
      isAxiosError: true, response: { status: 500, data: { message: 'That could not be undone.' } },
    }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Undo you lent ₹2,000' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Undone.')).not.toBeOnTheScreen();
  });
});

describe('PersonScreen: settling up here, without waiting for Insights', () => {
  it('when they owe the user: paid in cash, or let it go', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    fireEvent.press(screen.getByRole('button', { name: 'All ₹500' }));
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 500, 500));
    expect(await screen.findByText('Settled in cash.')).toBeTruthy();
    expect(invalidateFinancialData).toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Let it go' }));
    await waitFor(() => expect(settle).toHaveBeenCalledWith('vpa:friend.k', 'LET_GO'));
  });

  it('when the user owes them: paid them in cash, and no let it go', async () => {
    person.mockResolvedValue(detail({ owedToUser: -800 }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid them in cash' }));
    fireEvent.changeText(screen.getByLabelText('How much did you give Friend K in cash?'), '300');
    fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 300, -800));
    expect(screen.queryByRole('button', { name: 'Let it go' })).not.toBeOnTheScreen();
  });

  it('cash for part of it: starts empty, takes an amount, and leaves the rest open', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    expect(screen.getByLabelText('How much did Friend K give you in cash?').props.value).toBe('');
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(payCash).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByLabelText('How much did Friend K give you in cash?'), '150.50');
    fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(payCash).toHaveBeenCalledWith('vpa:friend.k', 150.5, 500));
    expect(await screen.findByText('₹150.50 saved as cash.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('cash for more than is owed, or nothing, is not sent', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    fireEvent.changeText(screen.getByLabelText('How much did Friend K give you in cash?'), '500.01');
    fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Only ₹500 is owed.')).toBeOnTheScreen();
    fireEvent.changeText(screen.getByLabelText('How much did Friend K give you in cash?'), '0');
    fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter an amount, like 500.')).toBeOnTheScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeOnTheScreen();
    expect(payCash).not.toHaveBeenCalled();
  });

  it('a balance that changed meanwhile: says so, reads it again and closes the form', async () => {
    payCash.mockRejectedValueOnce(Object.assign(new Error('x'), { isAxiosError: true, response: { status: 409, data: { message: "What's owed has changed since you opened this. Check it before you save this.", errorCode: 'TXN_039' } } }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    fireEvent.changeText(screen.getByLabelText('How much did Friend K give you in cash?'), '500');
    fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText("What's owed has changed since you opened this. Check it before you save this.")).toBeOnTheScreen();
    expect(invalidateFinancialData).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('no answer from the server: says it may be saved, reads it again and closes the form', async () => {
    payCash.mockRejectedValueOnce(new Error('Network Error'));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Paid in cash' }));
    fireEvent.changeText(screen.getByLabelText('How much did Friend K give you in cash?'), '500');
    fireEvent.press(await screen.findByRole('button', { name: 'Save' }));
    expect(await screen.findByText("We couldn't tell if that was saved. Check what's owed before you try again.")).toBeOnTheScreen();
    expect(invalidateFinancialData).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: 'Paid in cash' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    // Said beside the cash, not at the foot of the page where it can be off the screen.
    const drawn = screen.getAllByText(/^(We couldn't tell if that was saved\.|History$)/).map((t) => t.props.children);
    expect(drawn).toEqual(["We couldn't tell if that was saved. Check what's owed before you try again.", 'History']);
  });

  it('offers nothing to settle when all is settled', async () => {
    person.mockResolvedValue(detail({ owedToUser: 0, timeline: [] }));
    show();
    expect(await screen.findByText('All settled')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /cash|let it go/i })).not.toBeOnTheScreen();
  });
});


describe('PersonScreen: rename (people spec Part 8)', () => {
  it('Rename opens a Name field with the current label, and Save stores what was typed and says so', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Rename' }));
    const field = screen.getByLabelText('Name');
    expect(field.props.value).toBe('Friend K');
    expect(field.props.maxLength).toBe(60);
    fireEvent.changeText(field, 'Kiran');
    fireEvent.press(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(renamePerson).toHaveBeenCalledWith('vpa:friend.k', 'Kiran'));
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Name saved.'));
    expect(invalidateFinancialData).toHaveBeenCalled();
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('Cancel closes the field without saving', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Rename' }));
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(renamePerson).not.toHaveBeenCalled();
  });

  it("while renamed, it shows the bank's name and offers to go back to it", async () => {
    person.mockResolvedValue(detail({ label: 'Kiran', bankLabel: 'FRIEND K SAMPLE' }));
    show();
    expect(await screen.findByText('Kiran')).toBeTruthy();
    expect(screen.getByText('Bank name: FRIEND K SAMPLE')).toBeTruthy();
    fireEvent.press(screen.getByRole('button', { name: "Use the bank's name" }));
    await waitFor(() => expect(renamePerson).toHaveBeenCalledWith('vpa:friend.k', null));
  });

  it('with no name given, there is no bank-name line', async () => {
    show();
    await screen.findByText('Friend K');
    expect(screen.queryByText(/Bank name:/)).toBeNull();
  });

  it("a refused name shows the server's sentence and keeps the field open", async () => {
    renamePerson.mockRejectedValue(Object.assign(new Error('refused'), {
      isAxiosError: true, response: { status: 400, data: { message: 'Use up to 60 characters, all of them ones you can see.', errorCode: 'TXN_020' } },
    }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Rename' }));
    fireEvent.changeText(screen.getByLabelText('Name'), 'Friend K bad');
    fireEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText('Use up to 60 characters, all of them ones you can see.')).toBeTruthy();
    expect(screen.getByLabelText('Name')).toBeTruthy();
  });

  it('a name being typed for one person never carries to the next', async () => {
    person.mockImplementation(async (key: string) => detail({ personKey: key, label: key === 'vpa:two' ? 'Second P' : 'First P' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
    const at = (personKey: string) => (
      <QueryClientProvider client={client}>
        <PersonScreen route={{ key: 'Person-1', name: 'Person' as const, params: { personKey } }} />
      </QueryClientProvider>
    );
    const view = render(at('vpa:one'));
    fireEvent.press(await screen.findByRole('button', { name: 'Rename' }));
    fireEvent.changeText(screen.getByLabelText('Name'), 'Typed for one');
    view.rerender(at('vpa:two'));
    expect(await screen.findByText('Second P')).toBeTruthy();
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('saving without a change sends nothing and says nothing', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Rename' }));
    fireEvent.changeText(screen.getByLabelText('Name'), ' Friend K ');
    fireEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(renamePerson).not.toHaveBeenCalled();
  });

  it("says it went back when the server kept the bank's name", async () => {
    renamePerson.mockResolvedValue({ personKey: 'vpa:friend.k', label: 'Friend K' });
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Rename' }));
    fireEvent.changeText(screen.getByLabelText('Name'), '\u200B');
    fireEvent.press(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByText("Back to the bank's name.")).toBeTruthy();
  });

  it('lets one tap reach Save and Cancel while the keyboard is open', async () => {
    show();
    await screen.findByRole('button', { name: 'Rename' });
    expect(screen.UNSAFE_getByType(ScrollView).props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('never lets the keyboard correct a name', async () => {
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Rename' }));
    expect(screen.getByLabelText('Name').props).toMatchObject({ autoCorrect: false, spellCheck: false, autoCapitalize: 'words' });
  });
});

describe('PersonScreen: show all payments (people spec Part 9)', () => {
  it('opens Transactions on everything with this person', async () => {
    person.mockResolvedValue(detail({ paymentTxnId: 'txn-9' }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Show all payments' }));

    expect(mockNavigate).toHaveBeenCalledWith('Transactions', {
      filters: { personOf: 'txn-9', payeeKey: 'vpa:friend.k', label: 'Payments with Friend K', nonce: expect.any(Number) },
    });
  });

  it.each([null, undefined])('is not offered with no payment to show or by an older server (%s)', async (paymentTxnId) => {
    person.mockResolvedValue(detail({ paymentTxnId }));
    show();
    expect(await screen.findByText('Friend K')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Show all payments' })).toBeNull();
  });
});

describe('PersonScreen: share a summary (people spec Part 10)', () => {
  const OPEN = [
    { date: '2026-11-02', left: 700, original: 1000, kind: 'LENT' as const, note: 'dinner' },
    { date: '2026-11-09', left: 500, original: 500, kind: 'LENT' as const, note: null },
  ];
  let share: jest.SpyInstance;
  beforeEach(() => {
    share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
  });
  afterEach(() => share.mockRestore());
  async function openAndShare() {
    fireEvent.press(await screen.findByRole('button', { name: 'Share summary' }));
    await screen.findByRole('header', { name: 'Share with Friend K' });
    fireEvent.press(screen.getByRole('button', { name: 'Share' }));
  }

  it('shows the exact text first, and shares nothing until Share is pressed', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Share summary' }));
    expect(await screen.findByRole('header', { name: 'Share with Friend K' })).toBeTruthy();
    expect(screen.getByText(/₹700 left of ₹1,000 dinner on 2 Nov/)).toBeTruthy();
    expect(screen.getByText('Your notes on these payments are in it. Check it before you send it.')).toBeTruthy();
    expect(share).not.toHaveBeenCalled();
    fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('header', { name: 'Share with Friend K' })).not.toBeOnTheScreen());
    expect(share).not.toHaveBeenCalled();
  });

  it('says nothing about notes when none are in it', async () => {
    person.mockResolvedValue(detail({ owedToUser: 500, openItems: [{ date: '2026-11-09', left: 500, original: 500, kind: 'LENT', note: null }] }));
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Share summary' }));
    await screen.findByRole('header', { name: 'Share with Friend K' });
    expect(screen.queryByText(/Your notes/)).toBeNull();
  });

  it('closes the preview once shared', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    show();
    await openAndShare();
    await waitFor(() => expect(screen.queryByRole('header', { name: 'Share with Friend K' })).not.toBeOnTheScreen());
  });

  it('leaves the amount out of the pay link above ₹1,00,000, as one UPI payment can be no more', async () => {
    person.mockResolvedValue(detail({ owedToUser: 150000, openItems: [{ date: '2026-11-09', left: 150000, original: 150000, kind: 'LENT', note: null }] }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledWith({
      message: expect.stringMatching(/\nPay here: upi:\/\/pay\?pa=user\.sample%40okbank&pn=Sample%20User&cu=INR$/),
    }));
  });

  it('shares what they owe, written to them, with the pay link to the saved UPI id', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledWith({
      message: "Hi Friend, here's what's open between us: ₹700 left of ₹1,000 dinner on 2 Nov, ₹500 on 9 Nov. ₹1,200 in all.\n"
        + 'Pay here: upi://pay?pa=user.sample%40okbank&pn=Sample%20User&am=1200.00&cu=INR',
    }));
  });

  it('with no UPI id saved, shares it without a link and never asks for one', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0].message).not.toContain('upi://');
    expect(screen.queryByLabelText('Your UPI ID')).toBeNull();
  });

  it('when the user owes them, says so and never adds a pay link', async () => {
    person.mockResolvedValue(detail({
      owedToUser: -800, openItems: [{ date: '2026-11-04', left: 800, original: 800, kind: 'BORROWED', note: null }],
    }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledWith({ message: "Hi Friend, here's what I owe you: ₹800 borrowed on 4 Nov." }));
  });

  it('still shares, without a link, when the saved UPI id cannot be read', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200, openItems: OPEN }));
    preferences.mockRejectedValue(new Error('offline'));
    show();
    await openAndShare();
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share.mock.calls[0][0].message).not.toContain('upi://');
  });

  it('is not offered when all is settled', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: 0, timeline: [], openItems: [] }));
    show();
    expect(await screen.findByText('All settled')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share summary' })).toBeNull();
  });

  it('is not offered by an older server that leaves the open items out', async () => {
    person.mockResolvedValueOnce(detail({ owedToUser: 500 }));
    show();
    expect(await screen.findByText('Owes you ₹500')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share summary' })).toBeNull();
  });

describe('PersonScreen, payee joins', () => {
  it('offers "Same person as…" for their newest payment while the server offers joining', async () => {
    (payeeJoinsApi.view as jest.Mock).mockResolvedValueOnce({ joinsOffered: true, canJoin: true, joined: [] });
    person.mockResolvedValueOnce(detail({ paymentTxnId: 't9' }));
    show();
    expect(await screen.findByText('Same person as…')).toBeOnTheScreen();
    expect(payeeJoinsApi.view).toHaveBeenCalledWith('t9');
  });
});
});


describe('PersonScreen, who they are to you', () => {
  const picker = () => screen.findByRole('button', { name: 'Who is Friend K to you?' });
  const shown = async () => (await picker()).props.accessibilityValue?.text;
  const undoButton = () => screen.findByRole('button', { name: /^Undo$/ });

  async function choose(label: string) {
    fireEvent.press(await picker());
    fireEvent.press(await screen.findByTestId(`option-${label}`));
  }

  /** The confirm "File them" asks, once the preview has come back. */
  async function confirmShown() {
    await waitFor(() => expect(getCurrentAppAlert()).toBeDefined());
    return getCurrentAppAlert()!;
  }

  function press(text: string) {
    const alert = getCurrentAppAlert()!;
    const button = alert.buttons.find((b) => b.text === text)!;
    dismissCurrentAppAlert();
    button.onPress?.();
  }

  afterEach(() => {
    while (getCurrentAppAlert()) dismissCurrentAppAlert();
  });

  it('shows the tag they have, and what it does', async () => {
    person.mockResolvedValue(detail({ relationship: 'COOK' }));
    show();
    expect(await shown()).toBe('Cook');
    expect(screen.getByText('Payments to Friend K file as Household help.')).toBeTruthy();
  });

  it('shows Relative for someone marked family before tags', async () => {
    person.mockResolvedValue(detail({ family: true }));
    show();
    expect(await shown()).toBe('Relative');
    expect(screen.getByText("Fynora doesn't ask whether money with family is a loan.")).toBeTruthy();
  });

  it('shows None for someone with no tag', async () => {
    show();
    expect(await shown()).toBe('None');
  });

  it('lists the tags in their groups', async () => {
    show();
    fireEvent.press(await picker());
    for (const group of ['Family', 'Shared money', 'Service', 'Other']) {
      expect(await screen.findByRole('header', { name: group })).toBeTruthy();
    }
    expect(screen.getByTestId('option-None')).toBeTruthy();
    expect(screen.getByTestId('option-Dhobi')).toBeTruthy();
  });

  it('asks before a service tag files their payments, then saves it and offers Undo', async () => {
    setRelationship.mockResolvedValue({ filed: 7, undoId: 'u1' });
    show();
    await choose('Cook');
    await waitFor(() => expect(relationshipPreview).toHaveBeenCalledWith('vpa:friend.k', 'COOK'));
    const confirm = await confirmShown();
    expect(confirm.title).toBe('File 7 payments to Friend K, and future ones, as Household help?');
    expect(confirm.message).toBe('2 you set yourself stay as they are.');
    expect(confirm.buttons.map((b) => b.text)).toEqual(['Cancel', 'File them']);
    expect(setRelationship).not.toHaveBeenCalled();

    press('File them');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'COOK'));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(invalidateFinancialData).toHaveBeenCalled();

    fireEvent.press(await undoButton());
    await waitFor(() => expect(undoRelationship).toHaveBeenCalledWith({
      personKey: 'vpa:friend.k', undoId: 'u1', relationship: 'COOK', previousRelationship: null,
    }));
    expect(await screen.findByText('Undone.')).toBeTruthy();
  });

  it('names one payment as one, and leaves out the line about payments set by hand when there are none', async () => {
    relationshipPreview.mockResolvedValue({ categoryName: 'Rent', willFile: 1, keptAsSet: 0 });
    show();
    await choose('Landlord');
    const confirm = await confirmShown();
    expect(confirm.title).toBe('File 1 payment to Friend K, and future ones, as Rent?');
    expect(confirm.message).toBeUndefined();
  });

  it('saves a service tag straight away when it has nothing to file', async () => {
    relationshipPreview.mockResolvedValue({ categoryName: 'Household help', willFile: 0, keptAsSet: 1 });
    show();
    await choose('Maid');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'MAID'));
    expect(getCurrentAppAlert()).toBeUndefined();
  });

  it('saves nothing when the confirm is cancelled, and shows the tag they had', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await choose('Cook');
    await confirmShown();
    press('Cancel');
    expect(setRelationship).not.toHaveBeenCalled();
    expect(await shown()).toBe('Friend');
  });

  it('saves a family tag without asking, and Undo puts back the tag they had', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await choose('Spouse');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'SPOUSE'));
    expect(relationshipPreview).not.toHaveBeenCalled();
    expect(getCurrentAppAlert()).toBeUndefined();
    expect(await shown()).toBe('Spouse');
    fireEvent.press(await undoButton());
    await waitFor(() => expect(undoRelationship).toHaveBeenCalledWith({
      personKey: 'vpa:friend.k', undoId: null, relationship: 'SPOUSE', previousRelationship: 'FRIEND',
    }));
  });

  it('clears the tag with None, and Undo saves the tag they had again', async () => {
    person.mockResolvedValue(detail({ relationship: 'COLLEAGUE' }));
    show();
    await choose('None');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', null));
    fireEvent.press(await undoButton());
    await waitFor(() => expect(setRelationship).toHaveBeenLastCalledWith('vpa:friend.k', 'COLLEAGUE'));
    expect(undoRelationship).not.toHaveBeenCalled();
  });

  it('does nothing when the tag they have is picked again', async () => {
    person.mockResolvedValue(detail({ relationship: 'COOK' }));
    show();
    await choose('Cook');
    expect(relationshipPreview).not.toHaveBeenCalled();
    expect(setRelationship).not.toHaveBeenCalled();
  });

  it('says so when Undo finds the tag changed since, instead of claiming it undid it', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await choose('Spouse');
    await waitFor(() => expect(setRelationship).toHaveBeenCalledWith('vpa:friend.k', 'SPOUSE'));
    // Changed on another device since: the server's Undo does nothing.
    undoRelationship.mockResolvedValue({ restored: 0 });
    person.mockResolvedValue(detail({ relationship: 'COLLEAGUE' }));
    fireEvent.press(await undoButton());
    expect(await screen.findByText("This can't be undone: who they are has changed since.")).toBeTruthy();
    expect(screen.queryByText('Undone.')).toBeNull();
  });

  it('keeps the Undo of a save when the next tag is cancelled', async () => {
    person.mockResolvedValue(detail({ relationship: 'FRIEND' }));
    show();
    await choose('Spouse');
    await undoButton();
    await choose('Cook');
    await confirmShown();
    press('Cancel');
    expect(await undoButton()).toBeTruthy();
  });

  it('says nothing more for a shared-money tag', async () => {
    person.mockResolvedValue(detail({ relationship: 'FLATMATE' }));
    show();
    expect(await shown()).toBe('Flatmate');
    expect(screen.queryByText(/file as|never asked about/)).toBeNull();
  });

  it('keeps the page and says so when saving fails', async () => {
    setRelationship.mockRejectedValue(new Error('offline'));
    show();
    await choose('Spouse');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save that. Please try again.");
    expect(screen.queryByRole('button', { name: /^Undo$/ })).toBeNull();
  });

  it('says so when the preview cannot be read, and saves nothing', async () => {
    relationshipPreview.mockRejectedValue(new Error('offline'));
    show();
    await choose('Cook');
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't save that. Please try again.");
    expect(setRelationship).not.toHaveBeenCalled();
  });
});

describe('PersonScreen: due dates (People Part 13)', () => {
  const setEntryDueDate = peopleApi.setEntryDueDate as jest.Mock;
  const setPartDueDate = peopleApi.setPartDueDate as jest.Mock;
  const originalOS = Platform.OS;
  // The Android picker is the one tests can answer (LedgerScreen.test.tsx's convention).
  const pick = (date: Date) => (DateTimePickerAndroid.open as jest.Mock).mockImplementation(({ onChange }) => {
    onChange?.({ type: 'set' }, date);
  });
  const timeline: PersonDetail['timeline'] = [
    { date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1', entryId: 'e1', open: true, dueDate: '2099-12-05' },
    { date: '2026-09-10', kind: 'LENT', amount: 300, txnId: 't3', entryId: 'e3', open: true, dueDate: '2020-01-05' },
    { date: '2026-09-12', kind: 'LENT', amount: 600, txnId: 'b1', entryId: null, splitBillId: 'b1', partId: 'p1', open: true, dueDate: null },
    { date: '2026-08-01', kind: 'LENT', amount: 900, txnId: 't4', entryId: 'e4', open: false, dueDate: null },
  ];

  beforeEach(() => {
    Platform.OS = 'android';
    (DateTimePickerAndroid.open as jest.Mock).mockReset();
    setEntryDueDate.mockReset().mockResolvedValue({});
    setPartDueDate.mockReset().mockResolvedValue({});
    person.mockResolvedValue(detail({ timeline }));
  });
  afterEach(() => { Platform.OS = originalOS; });

  it('says Due, and Was due in the warning ink once the day has passed; a closed loan says neither', async () => {
    show();
    expect(await screen.findByText('Due 5 Dec')).toBeTruthy();
    expect(screen.getByText('Was due 5 Jan')).toHaveStyle({ color: light.warningInk });
    expect(screen.queryByLabelText('Due date for you lent ₹900')).toBeNull();
  });

  it('sets a loan\'s date through its entry, and a split part\'s through the part', async () => {
    show();
    fireEvent.press(await screen.findByLabelText('Due date for you lent ₹2,000'));
    expect(await screen.findByText('When will they pay you back?')).toBeTruthy();
    pick(new Date(2030, 11, 20));
    fireEvent.press(screen.getByLabelText(/^Due date: /));
    fireEvent.press(screen.getByTestId('due-save'));
    await waitFor(() => expect(setEntryDueDate).toHaveBeenCalledWith('e1', '2030-12-20'));

    fireEvent.press(await screen.findByLabelText('Due date for their part of a split bill ₹600'));
    pick(new Date(2030, 10, 1));
    fireEvent.press(await screen.findByLabelText('Due date: not set. Choose a date'));
    fireEvent.press(screen.getByTestId('due-save'));
    await waitFor(() => expect(setPartDueDate).toHaveBeenCalledWith('p1', '2030-11-01'));
  });

  it('Remove clears it; with none set there is nothing to remove and Save waits for a date', async () => {
    show();
    fireEvent.press(await screen.findByLabelText('Due date for you lent ₹2,000'));
    fireEvent.press(await screen.findByTestId('due-remove'));
    await waitFor(() => expect(setEntryDueDate).toHaveBeenCalledWith('e1', null));

    fireEvent.press(await screen.findByLabelText('Due date for their part of a split bill ₹600'));
    await screen.findByText('When will they pay you back?');
    expect(screen.queryByTestId('due-remove')).toBeNull();
    fireEvent.press(screen.getByTestId('due-save'));
    expect(setPartDueDate).not.toHaveBeenCalled();
  });

  it('an older server sends no open flag: no due date offered', async () => {
    person.mockResolvedValue(detail({ timeline: [{ date: '2026-09-03', kind: 'LENT', amount: 2000, txnId: 't1', entryId: 'e1' }] }));
    show();
    expect(await screen.findByText('You lent ₹2,000')).toBeTruthy();
    expect(screen.queryByLabelText(/^Due date for/)).toBeNull();
  });
});

describe('PersonScreen: ask for what they owe with a QR', () => {
  it('offers Ask when they owe you, and opens it for them', async () => {
    person.mockResolvedValue(detail({ owedToUser: 1200 }));
    preferences.mockResolvedValue({ ownUpiId: 'user.sample@okbank' });
    show();
    fireEvent.press(await screen.findByRole('button', { name: 'Ask' }));
    expect(await screen.findByText('Ask Friend K')).toBeOnTheScreen();
    expect(screen.getByText('Owes you ₹1,200.00')).toBeOnTheScreen();
  });

  it('offers no Ask when they owe you nothing', async () => {
    person.mockResolvedValue(detail({ owedToUser: -300 }));
    show();
    await screen.findByText('Friend K');
    expect(screen.queryByRole('button', { name: 'Ask' })).not.toBeOnTheScreen();
  });
});
