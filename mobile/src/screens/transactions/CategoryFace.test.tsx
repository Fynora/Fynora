import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as endpoints from '../../api/endpoints';
import { aPage, aPayment } from '../../test/ledgerData';
import { answerPlainly, button, isClosed, openRow, openTile, press, refused, showRows, theCategories, unmountAll } from '../../test/paymentSheet';
import { expectHaptics } from '../../test/haptics';
import type { Transaction } from '../../types';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../api/endpoints', () => jest.requireActual('../../test/mockPaymentApi').mockPaymentApi());
let mockLarge = false;
jest.mock('../../lib/useLargeFontScale', () => ({ ...jest.requireActual('../../lib/useLargeFontScale'), useLargeFontScale: () => mockLarge }));

const api = jest.mocked(endpoints.transactionsApi);
const cats = jest.mocked(endpoints.categoriesApi);
const people = jest.mocked(endpoints.peopleApi);

const a = aPayment({ id: 'a', version: 1 });
const b = aPayment({ id: 'b', merchant: 'other shop', description: 'Other Shop', version: 1 });

beforeEach(() => {
  jest.clearAllMocks();
  mockLarge = false;
  answerPlainly(endpoints);
  cats.options.mockResolvedValue({
    icons: [{ token: 'tag', label: 'Tag' }, { token: 'plane', label: 'Plane' }, { token: 'dumbbell', label: 'Gym' }],
    colors: [{ token: 'gray', label: '#808080' }, { token: 'red', label: '#C03030' }, { token: 'blue', label: '#3050C0' }],
  } as never);
  api.updateCategory.mockImplementation(async (id, categoryName) => ({ ...(id === 'a' ? a : b), categoryName, categoryId: 'c-new', version: 2 }) as Transaction);
});
afterEach(unmountAll);

const choose = async (name: string) => { fireEvent.press(await screen.findByTestId(`category-${name}`)); };
const fromTile = async (rows: Transaction[] = [a, b]) => { const shown = showRows(rows); openTile(rows[0].id); await screen.findByTestId('category-Travel'); return shown; };

describe('opening and leaving', () => {
  it("opens on the categories from the row's tile, and there is nothing to go back to", async () => {
    await fromTile();
    expect(button('Back')).toBeNull();
    press('Close');
    await isClosed();
    expect(api.updateCategory).not.toHaveBeenCalled();
  });

  it('goes back to the details when it was opened from them', async () => {
    showRows([a]);
    openRow('a');
    press('Change category');
    expect(await screen.findByLabelText('Search categories')).toBeTruthy();
    press('Back');
    expect(screen.getByTestId('payment-card')).toBeTruthy();
  });
});

describe('which payments it is for', () => {
  it('asks when others would change too, saying which stay, and saves nothing before that', async () => {
    api.similar.mockResolvedValue({ similar: 7, keptByUser: 2 });
    await fromTile();
    await choose('Travel');
    expect(await screen.findByText('Travel for which payments?')).toBeTruthy();
    expect(screen.getByText('7 other payments with the same person or business can change too.')).toBeTruthy();
    expect(screen.getByText('2 you sorted yourself will stay as they are.')).toBeTruthy();
    expect(button('Only this one')).toBeTruthy();
    expect(button('All 8, and future ones')).toBeTruthy();
    press('Close');
    await isClosed();
    expect(api.updateCategory).not.toHaveBeenCalled();
  });

  it('says it in the singular', async () => {
    api.similar.mockResolvedValue({ similar: 1, keptByUser: 1 });
    await fromTile();
    await choose('Travel');
    expect(await screen.findByText('1 other payment with the same person or business can change too.')).toBeTruthy();
    expect(screen.getByText('1 you sorted yourself will stay as it is.')).toBeTruthy();
  });

  it('saves this one only, and offers Undo', async () => {
    api.similar.mockResolvedValue({ similar: 7, keptByUser: 0 });
    await fromTile();
    await choose('Travel');
    fireEvent.press(await screen.findByRole('button', { name: 'Only this one' }));
    await isClosed();
    expect(api.updateCategory).toHaveBeenCalledWith('a', 'Travel', 'ONLY_THIS');
    expect(screen.getByText('Saved. Only this payment is now Travel.')).toBeTruthy();
    expect(button('Undo')).toBeTruthy();
    expectHaptics({ success: 1 });
  });

  it('saves them all, with no Undo', async () => {
    api.similar.mockResolvedValue({ similar: 7, keptByUser: 0 });
    await fromTile();
    await choose('Travel');
    fireEvent.press(await screen.findByRole('button', { name: 'All 8, and future ones' }));
    await isClosed();
    expect(api.updateCategory).toHaveBeenCalledWith('a', 'Travel', 'SIMILAR');
    expect(screen.getByText('Saved for 8 payments. Future payments to Sample Shop will be Travel.')).toBeTruthy();
    expect(button('Undo')).toBeNull();
  });

  it('asks nothing when there are no others', async () => {
    await fromTile();
    await choose('Travel');
    await isClosed();
    expect(api.updateCategory).toHaveBeenCalledWith('a', 'Travel', 'SIMILAR');
    expect(screen.getByText('Saved. Future payments to Sample Shop will be Travel.')).toBeTruthy();
  });

  it('sends no scope when the others could not be counted', async () => {
    api.similar.mockRejectedValue(new Error('down'));
    await fromTile();
    await choose('Travel');
    await isClosed();
    expect(api.updateCategory).toHaveBeenCalledWith('a', 'Travel', undefined);
    expect(screen.getByText('Saved. This payment is now Travel.')).toBeTruthy();
  });

  it('drops an answer that comes after the sheet was closed', async () => {
    let answer: (v: { similar: number; keptByUser: number }) => void = () => {};
    api.similar.mockReturnValue(new Promise((r) => { answer = r; }));
    await fromTile();
    await choose('Travel');
    expect(screen.getByText('One moment…')).toBeTruthy();
    press('Close');
    await act(async () => answer({ similar: 0, keptByUser: 0 }));
    expect(api.updateCategory).not.toHaveBeenCalled();
  });

  it('goes back from the question to the categories', async () => {
    api.similar.mockResolvedValue({ similar: 7, keptByUser: 0 });
    await fromTile();
    await choose('Travel');
    await screen.findByText('Travel for which payments?');
    press('Back');
    expect(screen.getByLabelText('Search categories')).toBeTruthy();
  });
});

describe('a person with a tag', () => {
  beforeEach(() => {
    people.personOf.mockResolvedValue({ personKey: 'k', label: 'Asha' });
    people.person.mockResolvedValue({ relationship: 'COOK' } as never);
  });
  const ask = async () => { await fromTile(); await choose('Travel'); await screen.findByText('Is Asha still your Cook?'); };

  it('Yes changes this payment alone', async () => {
    await ask();
    press('Yes');
    await isClosed();
    expect(people.setRelationship).not.toHaveBeenCalled();
    expect(api.updateCategory).toHaveBeenCalledWith('a', 'Travel', 'ONLY_THIS');
  });

  it('No takes the tag off, then changes them all', async () => {
    people.setRelationship.mockResolvedValue({} as never);
    await ask();
    press('No');
    await isClosed();
    expect(people.setRelationship).toHaveBeenCalledWith('k', null);
    expect(api.updateCategory).toHaveBeenCalledWith('a', 'Travel', 'SIMILAR');
  });

  it.each([['there was no reply', new Error('down')], ['the person was not found', refused(404, 'NOT_FOUND')]])('asks again when the tag could not be taken off: %s', async (_, failure) => {
    people.setRelationship.mockRejectedValue(failure);
    await ask();
    press('No');
    expect(await screen.findByText("We couldn't save that. Please try again.")).toBeTruthy();
    expect(button('No')).toBeEnabled();
    expect(api.updateCategory).not.toHaveBeenCalled();
  });
});

describe('saving', () => {
  it('cannot be left while it runs', async () => {
    api.updateCategory.mockReturnValue(new Promise(() => {}));
    await fromTile();
    await choose('Travel');
    expect(await screen.findByText('Saving…')).toBeTruthy();
    expect(button('Close')).toBeDisabled();
  });

  it('says so when it failed, and keeps the category it had', async () => {
    api.updateCategory.mockRejectedValue(new Error('down'));
    await fromTile();
    await choose('Travel');
    expect(await screen.findByText("Couldn't save. The category is still Dining.")).toBeTruthy();
    expect(screen.getByLabelText('Search categories')).toBeTruthy();
    expectHaptics({ error: 1 });
  });

  it('saves two rows one after the other, each in its own words', async () => {
    await fromTile();
    await choose('Travel');
    await screen.findByText('Saved. Future payments to Sample Shop will be Travel.');
    openTile('b');
    await choose('Travel');
    expect(await screen.findByText('Saved. Future payments to Other Shop will be Travel.')).toBeTruthy();
    expect(api.updateCategory.mock.calls.map(([id]) => id)).toEqual(['a', 'b']);
  });

  it('only closes for the category it already has', async () => {
    await fromTile();
    await choose('Dining');
    await isClosed();
    expect(api.updateCategory).not.toHaveBeenCalled();
  });

  it('confirms the category it has while that waits for an answer', async () => {
    api.similar.mockResolvedValue({ similar: 3, keptByUser: 0 });
    await fromTile([{ ...a, needsCategoryReview: true }]);
    await choose('Dining');
    fireEvent.press(await screen.findByRole('button', { name: 'Only this one' }));
    expect(await screen.findByText('Dining is confirmed for this payment.')).toBeTruthy();
  });

  it('Yes asks for which payments, then goes back to the details', async () => {
    api.similar.mockResolvedValue({ similar: 3, keptByUser: 0 });
    api.updateCategory.mockResolvedValue({ ...a, version: 2, needsCategoryReview: false });
    showRows([{ ...a, needsCategoryReview: true }]);
    openRow('a');
    press('Yes');
    fireEvent.press(await screen.findByRole('button', { name: 'Only this one' }));
    expect(await screen.findByText('Dining is confirmed for this payment.')).toBeTruthy();
    expect(screen.getByTestId('payment-card')).toBeTruthy();
    expect(button('Yes')).toBeNull();
  });
});

describe('a new category', () => {
  const create = async (name: string) => {
    await fromTile();
    press('Create a new category');
    fireEvent.changeText(await screen.findByTestId('category-name-input'), name);
  };

  it('suggests a look from its name, and is used at once', async () => {
    cats.create.mockResolvedValue({ id: 'c-gym', name: 'Gym', isSystem: false, icon: 'dumbbell', color: 'red' });
    await create('Gym');
    press('Save');
    await isClosed();
    expect(cats.create).toHaveBeenCalledWith('Gym', 'dumbbell', 'red');
    expect(api.updateCategory).toHaveBeenCalledWith('a', 'Gym', 'SIMILAR');
  });

  it('leaves what was chosen alone when the name goes on changing', async () => {
    cats.create.mockResolvedValue({ id: 'c-gym', name: 'Gym', isSystem: false, icon: 'plane', color: 'blue' });
    await create('Fl');
    fireEvent.press(await screen.findByRole('button', { name: 'Plane' }));
    fireEvent.press(screen.getByRole('button', { name: 'blue' }));
    fireEvent.changeText(screen.getByTestId('category-name-input'), 'Gym');
    press('Save');
    await waitFor(() => expect(cats.create).toHaveBeenCalledWith('Gym', 'plane', 'blue'));
  });

  it('refuses a name that is taken', async () => {
    await create(' travel ');
    press('Save');
    expect(await screen.findByText('You already have Travel.')).toBeTruthy();
    expect(cats.create).not.toHaveBeenCalled();
  });

  it('starts with what was searched for', async () => {
    await fromTile();
    fireEvent.changeText(screen.getByLabelText('Search categories'), 'Books');
    press('Create category "Books"');
    expect((await screen.findByTestId('category-name-input')).props.value).toBe('Books');
    press('Back');
    expect(screen.getByLabelText('Search categories').props.value).toBe('Books');
  });
});

describe('the ones you made', () => {
  it('can be edited, and the list comes back', async () => {
    cats.update.mockResolvedValue({ ...theCategories[2], name: 'Chess' });
    await fromTile();
    press('Edit your categories');
    press('Edit Chess club');
    fireEvent.changeText(await screen.findByTestId('category-name-input'), 'Chess');
    press('Save');
    await waitFor(() => expect(cats.update).toHaveBeenCalledWith('c-own', { name: 'Chess', icon: 'trophy', color: 'pink' }));
    expect(await screen.findByLabelText('Search categories')).toBeTruthy();
    expect(api.updateCategory).not.toHaveBeenCalled();
  });

  it('can be deleted, with its payments moved to one chosen here', async () => {
    cats.usage.mockResolvedValue({ transactionCount: 2, hasBudget: false, ruleCount: 0, learningRowCount: 0 } as never);
    cats.delete.mockResolvedValue(undefined as never);
    api.search.mockResolvedValue(aPage([{ ...a, categoryName: 'Travel', version: 3 }]) as never);
    await fromTile();
    press('Edit your categories');
    press('Delete Chess club');
    fireEvent.press(await screen.findByText('Choose a category…'));
    expect(screen.queryByTestId('category-Chess club')).toBeNull();
    await choose('Travel');
    await waitFor(() => expect(button('Delete')).toBeEnabled());
    press('Delete');
    await waitFor(() => expect(cats.delete).toHaveBeenCalledWith('c-own', 'c-travel'));
    expect(await screen.findByLabelText('Search categories')).toBeTruthy();
  });

  it('does not offer that with none of your own', async () => {
    cats.list.mockResolvedValue(theCategories.slice(0, 2));
    await fromTile();
    expect(button('Edit your categories')).toBeNull();
  });
});

it('is a list at large text, and tiles otherwise', async () => {
  await fromTile();
  expect(screen.getByTestId('category-tiles')).toBeTruthy();
  unmountAll();
  mockLarge = true;
  await fromTile();
  expect(screen.queryByTestId('category-tiles')).toBeNull();
  expect(button('Edit Chess club')).toBeTruthy();
  // The name alone: an iPhone read the icon's own character before it.
  expect(screen.getByTestId('category-Travel').props.accessibilityLabel).toBe('Travel');
});

it('undoes from the screen', async () => {
  api.similar.mockResolvedValue({ similar: 7, keptByUser: 0 });
  api.undoCategory.mockResolvedValue({ ...a, version: 3 });
  await fromTile();
  await choose('Travel');
  fireEvent.press(await screen.findByRole('button', { name: 'Only this one' }));
  fireEvent.press(await screen.findByRole('button', { name: 'Undo' }));
  expect(await screen.findByText('Undone.')).toBeTruthy();
});
