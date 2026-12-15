import { askCategoryScope } from './askCategoryScope';
import { dismissCurrentAppAlert, dismissCurrentAppAlertByUser, getCurrentAppAlert } from './appAlert';
import { peopleApi, transactionsApi, type PersonDetail } from '../api/endpoints';
import { invalidateFinancialData } from './invalidateFinancialData';
import { QueryClient } from '@tanstack/react-query';

jest.mock('../api/endpoints', () => ({
  transactionsApi: { similar: jest.fn() },
  peopleApi: { personOf: jest.fn(), person: jest.fn(), setRelationship: jest.fn() },
}));
jest.mock('./invalidateFinancialData', () => ({ invalidateFinancialData: jest.fn() }));

const similar = transactionsApi.similar as jest.Mock;

/** Waits for the alert askCategoryScope queues once its lookup has resolved. */
async function shownAlert() {
  for (let i = 0; i < 100 && !getCurrentAppAlert(); i++) await Promise.resolve();
  const alert = getCurrentAppAlert();
  if (!alert) throw new Error('no alert was shown');
  return alert;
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

describe('askCategoryScope', () => {
  it('asks nothing when no other transaction is from the payee', async () => {
    similar.mockResolvedValue({ similar: 0, keptByUser: 3 });

    await expect(askCategoryScope('t-1')).resolves.toBe('SIMILAR');
    expect(getCurrentAppAlert()).toBeUndefined();
  });

  it('offers all of them, and says which keep their category', async () => {
    similar.mockResolvedValue({ similar: 4, keptByUser: 1 });

    const answer = askCategoryScope('t-1');
    const alert = await shownAlert();
    expect(alert.message).toContain('4 other transactions from the same payee');
    expect(alert.message).toContain('1 transaction you categorised yourself will keep its category');
    expect(alert.buttons.map((b) => b.text)).toEqual(['Cancel', 'Only this one', 'All 5']);
    press('All 5');

    await expect(answer).resolves.toBe('SIMILAR');
  });

  it('returns ONLY_THIS for "Only this one"', async () => {
    similar.mockResolvedValue({ similar: 1, keptByUser: 0 });

    const answer = askCategoryScope('t-1');
    await shownAlert();
    press('Only this one');

    await expect(answer).resolves.toBe('ONLY_THIS');
  });

  it('saves nothing when cancelled, or dismissed', async () => {
    similar.mockResolvedValue({ similar: 2, keptByUser: 0 });

    const cancelled = askCategoryScope('t-1');
    await shownAlert();
    press('Cancel');
    await expect(cancelled).resolves.toBeNull();

    const dismissed = askCategoryScope('t-1');
    await shownAlert();
    dismissCurrentAppAlertByUser();
    await expect(dismissed).resolves.toBeNull();
  });

  it('sends no scope when the lookup fails, so the server keeps its old behaviour', async () => {
    similar.mockImplementation(async () => { throw new Error('network'); });

    await expect(askCategoryScope('t-1')).resolves.toBeUndefined();
    expect(getCurrentAppAlert()).toBeUndefined();
  });
});

describe('askCategoryScope, a payment its person\'s tag filed', () => {
  const cook = { personKey: 'vpa:sample.cook', label: 'Sample Cook' };
  const personOf = peopleApi.personOf as jest.Mock;
  const person = peopleApi.person as jest.Mock;
  const setRelationship = peopleApi.setRelationship as jest.Mock;
  const queryClient = new QueryClient();
  function tagged(relationship: PersonDetail['relationship']) {
    personOf.mockReset().mockResolvedValue(cook);
    person.mockReset().mockResolvedValue({
      personKey: cook.personKey, label: cook.label, owedToUser: 0, since: null, family: false, timeline: [], rules: [], relationship,
    });
    setRelationship.mockReset().mockResolvedValue({ filed: 0, undoId: null });
    similar.mockReset().mockResolvedValue({ similar: 4, keptByUser: 0 });
    (invalidateFinancialData as jest.Mock).mockReset();
  }
  const toGroceries = { category: 'Groceries', type: 'EXPENSE' as const, queryClient };

  it('asks whether they still are what the tag says, instead of which rows', async () => {
    tagged('COOK');
    void askCategoryScope('t1', toGroceries);
    const alert = await shownAlert();
    expect(alert.title).toBe('Is Sample Cook still your Cook?');
    expect(alert.message).toBe('Yes: only this payment changes. Payments to Sample Cook keep filing as Household help.\n\n'
      + "No: the Cook tag comes off, and all of Sample Cook's payments take this category.");
    expect(alert.buttons.map((b) => b.text)).toEqual(['Cancel', 'Yes', 'No']);
    expect(personOf).toHaveBeenCalledWith('t1');
  });

  it('Yes keeps the tag and changes only this payment', async () => {
    tagged('COOK');
    const answer = askCategoryScope('t1', toGroceries);
    await shownAlert();
    press('Yes');
    await expect(answer).resolves.toBe('ONLY_THIS');
    expect(setRelationship).not.toHaveBeenCalled();
  });

  it('No takes the tag off, refreshes what the app knows, and changes all their payments', async () => {
    tagged('COOK');
    const answer = askCategoryScope('t1', toGroceries);
    await shownAlert();
    press('No');
    await expect(answer).resolves.toBe('SIMILAR');
    expect(setRelationship).toHaveBeenCalledWith('vpa:sample.cook', null);
    expect(invalidateFinancialData).toHaveBeenCalledWith(queryClient);
  });

  it('asks again, saying so, when the tag cannot be taken off', async () => {
    tagged('COOK');
    setRelationship.mockRejectedValue(new Error('offline'));
    const answer = askCategoryScope('t1', toGroceries);
    await shownAlert();
    press('No');
    const again = await shownAlert();
    expect(again.title).toBe('Is Sample Cook still your Cook?');
    expect(again.message).toMatch(/^We couldn't save that. Please try again./);
    press('Cancel');
    await expect(answer).resolves.toBeNull();
    expect(invalidateFinancialData).not.toHaveBeenCalled();
  });

  it('saves nothing when the tag question is cancelled', async () => {
    tagged('COOK');
    const answer = askCategoryScope('t1', toGroceries);
    await shownAlert();
    press('Cancel');
    await expect(answer).resolves.toBeNull();
  });

  it('asks the usual question when the new category is the tag\'s own', async () => {
    tagged('COOK');
    void askCategoryScope('t1', { ...toGroceries, category: 'household help' });
    expect((await shownAlert()).title).toBe('Change the others from this person or business too?');
  });

  it('does not ask about a tag that files nothing', async () => {
    tagged('SPOUSE');
    void askCategoryScope('t1', toGroceries);
    expect((await shownAlert()).title).toBe('Change the others from this person or business too?');
  });

  it('does not ask about money in, which a tag never files', async () => {
    tagged('COOK');
    void askCategoryScope('t1', { ...toGroceries, type: 'INCOME' });
    expect((await shownAlert()).title).toBe('Change the others from this person or business too?');
    expect(personOf).not.toHaveBeenCalled();
  });

  it('asks the usual question when the payment has no one person', async () => {
    tagged('COOK');
    personOf.mockRejectedValue(new Error('not one payee'));
    void askCategoryScope('t1', toGroceries);
    expect((await shownAlert()).title).toBe('Change the others from this person or business too?');
  });
});
