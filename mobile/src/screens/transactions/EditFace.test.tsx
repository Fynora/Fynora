import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import * as endpoints from '../../api/endpoints';
import { AppAlert } from '../../lib/appAlert';
import { expectHaptics } from '../../test/haptics';
import { aPage, aPayment } from '../../test/ledgerData';
import { answerAlert, answerPlainly, button, isClosed, openRow, press, refused, showRows, unmountAll } from '../../test/paymentSheet';
import type { Transaction } from '../../types';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../api/endpoints', () => jest.requireActual('../../test/mockPaymentApi').mockPaymentApi());
jest.mock('../../lib/useLargeFontScale', () => ({ ...jest.requireActual('../../lib/useLargeFontScale'), useLargeFontScale: () => false }));

const api = jest.mocked(endpoints.transactionsApi);
const alert = jest.spyOn(AppAlert, 'alert').mockImplementation(() => {});
const saved = { ...aPayment({ id: 'p' }), version: 4 };

beforeEach(() => { jest.clearAllMocks(); answerPlainly(endpoints); api.update.mockResolvedValue(saved); });
afterEach(unmountAll);

const edit = (over: Partial<Transaction> = {}) => {
  const t = aPayment({ id: 'p', description: 'UPI-SAMPLE SHOP', version: 3, notes: 'lunch', tags: ['work'], ...over });
  const shown = showRows([t]);
  openRow('p');
  press('Edit');
  return { t, ...shown };
};
const type = (label: string, text: string) => fireEvent.changeText(screen.getByLabelText(label), text);
const save = () => act(async () => { press('Save'); });
const sent = () => api.update.mock.calls[0][1];
const noReply = () => Object.assign(new Error('Network Error'), { isAxiosError: true });

it('shows the payment as it is, in the order of the design', () => {
  edit();
  const value = (label: string) => screen.getByLabelText(label).props.value;
  expect([value('Amount'), value('Name'), value('Note'), value('Tags'), value('What the bank wrote')]).toEqual(['450', 'sample shop', 'lunch', 'work', 'UPI-SAMPLE SHOP']);
  expect(button('Money out')).toBeSelected();
  expect(screen.getByText('Changing this can change who the payment is matched to.')).toBeTruthy();
  const drawn = JSON.stringify(screen.toJSON());
  const at = ['"Amount"', '"Money out"', '"Name"', '"Date"', '"Category', '"Note"', '"Tags"', '"What the bank wrote"'].map((w) => drawn.indexOf(w));
  expect(at).not.toContain(-1);
  expect([...at].sort((x, y) => x - y)).toEqual(at);
});

it('keeps Save in sight, below what scrolls', () => {
  edit();
  const scrolls = within(screen.getByTestId('face-scroll'));
  expect(scrolls.getByLabelText('What the bank wrote')).toBeTruthy();
  expect(scrolls.queryByLabelText('Save')).toBeNull();
  expect(button('Save')).toBeTruthy();
});

it('can be saved only once something changed and everything is valid', () => {
  edit();
  expect(button('Save')).toBeDisabled();
  type('Note', 'dinner');
  expect(button('Save')).toBeEnabled();
  type('Note', 'lunch');
  expect(button('Save')).toBeDisabled();
  for (const wrong of ['', '0', '12,50', 'abc', '-5']) {
    type('Amount', wrong);
    expect(button('Save')).toBeDisabled();
  }
  expect(screen.getByText('Enter an amount, like 500.')).toBeTruthy();
  type('Amount', '1,250.50');
  expect(button('Save')).toBeEnabled();
  type('What the bank wrote', '  ');
  expect(button('Save')).toBeDisabled();
});

it('sends what was changed with the rest as it was, and goes back to the details', async () => {
  edit();
  type('Amount', '1,250.50');
  press('Money in');
  await save();
  expect(api.update).toHaveBeenCalledWith('p', {
    date: '2026-12-25', description: 'UPI-SAMPLE SHOP', merchant: 'sample shop', amount: 1250.5, type: 'INCOME', categoryName: null, notes: 'lunch', tags: ['work'], version: 3,
  });
  expect(screen.getByTestId('payment-card')).toBeTruthy();
  expectHaptics({ selection: 1, success: 1 });
});

it('names the payment without touching what the bank wrote', async () => {
  edit();
  type('Name', 'Canteen');
  await save();
  expect(sent()).toMatchObject({ merchant: 'Canteen', description: 'UPI-SAMPLE SHOP' });
});

it('sends an emptied note as empty, and tags apart', async () => {
  edit();
  type('Note', ' ');
  type('Tags', ' work, , shared ');
  await save();
  expect(sent()).toMatchObject({ notes: '', tags: ['work', 'shared'] });
});

it('leaves out a category that was not chosen: it can have been renamed or deleted since', async () => {
  edit();
  type('Note', 'x');
  await save();
  expect(sent().categoryName).toBeNull();
});

it('sends no version when the payment has none', async () => {
  edit({ version: undefined });
  type('Note', 'x');
  await save();
  expect(sent()).not.toHaveProperty('version');
});

it("does not let a person's name be typed, and leads to that person", async () => {
  jest.mocked(endpoints.peopleApi.personOf).mockResolvedValue({ personKey: 'k', label: 'Asha' });
  edit({ personName: 'Asha', counterpartyType: 'PERSON' });
  expect(screen.queryByLabelText('Name')).toBeNull();
  expect(screen.getByText('Asha')).toBeTruthy();
  press('Change it in People');
  await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('More', { screen: 'Person', params: { personKey: 'k' }, initial: false }));
});

// The server answers "not found" for a payment that is with no one person: the payment itself is still there.
it('stays when the person cannot be found', async () => {
  jest.mocked(endpoints.peopleApi.personOf).mockRejectedValue(refused(404, 'NOT_FOUND'));
  edit({ personName: 'Asha', counterpartyType: 'PERSON' });
  press('Change it in People');
  expect(await screen.findByText("Couldn't open this person. Try again.")).toBeTruthy();
  expect(screen.queryByText('This payment is no longer here.')).toBeNull();
});

describe('leaving', () => {
  const leave = { cross: () => press('Close'), outside: () => fireEvent.press(screen.getByTestId('sheet-backdrop', { includeHiddenElements: true })), back: () => press('Back') };

  it.each(Object.entries(leave))('asks first when something was typed: %s', async (_, go) => {
    edit();
    type('Note', 'dinner');
    go();
    expect(alert.mock.calls[0][0]).toBe('Leave without saving?');
    expect(screen.getByLabelText('Note').props.value).toBe('dinner');
    await act(async () => answerAlert(alert, 'Leave'));
    expect(screen.queryByLabelText('Note')).toBeNull();
  });

  it('does not ask with nothing changed', async () => {
    edit();
    press('Back');
    expect(screen.getByTestId('payment-card')).toBeTruthy();
    press('Edit');
    press('Close');
    await isClosed();
    expect(alert).not.toHaveBeenCalled();
  });

  it('forgets what was typed once it was left', async () => {
    edit();
    type('Note', 'dinner');
    press('Back');
    await act(async () => answerAlert(alert, 'Leave'));
    press('Edit');
    expect(screen.getByLabelText('Note').props.value).toBe('lunch');
  });

  it('asks on the way out of the categories too, but not back to the form', async () => {
    edit();
    type('Note', 'dinner');
    press(/^Category, Dining/);
    await screen.findByTestId('category-Travel');
    press('Back');
    expect(screen.getByLabelText('Note').props.value).toBe('dinner');
    expect(alert).not.toHaveBeenCalled();
    press(/^Category, Dining/);
    press('Close');
    expect(alert).toHaveBeenCalledTimes(1);
  });
});

describe('its category', () => {
  const pick = async (name: string) => { press(/^Category, /); fireEvent.press(await screen.findByTestId(`category-${name}`)); };

  it('is chosen in the same sheet, and nothing is saved by that', async () => {
    edit();
    await pick('Travel');
    expect(button('Category, Travel')).toBeTruthy();
    expect(api.updateCategory).not.toHaveBeenCalled();
  });

  it('asks which payments when it alone changed', async () => {
    api.similar.mockResolvedValue({ similar: 2, keptByUser: 0 });
    edit();
    await pick('Travel');
    await save();
    fireEvent.press(await screen.findByRole('button', { name: 'All 3, and future ones' }));
    await waitFor(() => expect(api.update).toHaveBeenCalled());
    expect(sent()).toMatchObject({ categoryName: 'Travel', applyTo: 'SIMILAR' });
    expect(await screen.findByText('Fynora will use this for future transactions like this one.')).toBeTruthy();
  });

  it('says nothing of the future for only this one', async () => {
    api.similar.mockResolvedValue({ similar: 2, keptByUser: 0 });
    edit();
    await pick('Travel');
    await save();
    fireEvent.press(await screen.findByRole('button', { name: 'Only this one' }));
    await screen.findByTestId('payment-card');
    expect(sent().applyTo).toBe('ONLY_THIS');
    expect(screen.queryByText(/future/)).toBeNull();
  });

  it('goes back to the form from the question, with everything typed', async () => {
    api.similar.mockResolvedValue({ similar: 2, keptByUser: 0 });
    edit();
    type('Note', 'dinner');
    await pick('Travel');
    await save();
    await screen.findByText('Travel for which payments?');
    press('Back');
    expect(screen.getByLabelText('Note').props.value).toBe('dinner');
    expect(api.update).not.toHaveBeenCalled();
  });

  it("does not ask when the bank's text or the direction changed with it", async () => {
    api.similar.mockResolvedValue({ similar: 2, keptByUser: 0 });
    edit();
    await pick('Travel');
    type('What the bank wrote', 'OTHER');
    await save();
    expect(sent()).not.toHaveProperty('applyTo');
  });
});

describe('when it changed elsewhere', () => {
  it('keeps what was typed over the latest, and saves that on the next press', async () => {
    api.update.mockRejectedValueOnce(refused(409, 'TXN_037'));
    api.search.mockResolvedValue(aPage([aPayment({ id: 'p', description: 'UPI-SAMPLE SHOP', notes: 'lunch', tags: ['new'], version: 9 })]) as never);
    edit();
    type('Note', 'dinner');
    await save();
    expect(await screen.findByText('This payment changed since you opened it. What you typed is kept. Save again to use it.')).toBeTruthy();
    expect(screen.getByLabelText('Note').props.value).toBe('dinner');
    expect(screen.getByLabelText('Tags').props.value).toBe('new');
    await save();
    expect(api.update.mock.calls[1][1]).toMatchObject({ notes: 'dinner', tags: ['new'], version: 9 });
  });

  it('says so when the latest could not be read', async () => {
    api.update.mockRejectedValue(refused(409, 'CONFLICT'));
    edit();
    type('Note', 'dinner');
    await save();
    expect(await screen.findByText('This payment changed since you opened it. Close it and open it again to change it.')).toBeTruthy();
  });

  it('closes when the payment is gone', async () => {
    api.update.mockRejectedValue(refused(404, 'NOT_FOUND'));
    edit();
    type('Note', 'dinner');
    await save();
    expect(await screen.findByText('This payment is no longer here.')).toBeTruthy();
    await isClosed();
  });
});

describe('a save that failed', () => {
  it("says the server's reason and keeps what was typed", async () => {
    api.update.mockRejectedValue(refused(400, 'X'));
    edit();
    type('Note', 'dinner');
    await save();
    expect(await screen.findByText('server words')).toBeTruthy();
    expect(screen.getByLabelText('Note').props.value).toBe('dinner');
  });

  it('with no reply, looks whether it was saved after all', async () => {
    api.update.mockRejectedValue(noReply());
    api.search.mockResolvedValue(aPage([aPayment({ id: 'p', description: 'UPI-SAMPLE SHOP', notes: 'dinner', tags: ['work'], version: 4 })]) as never);
    edit();
    type('Note', 'dinner');
    await save();
    expect(await screen.findByTestId('payment-card')).toBeTruthy();
    expect(screen.getByText('dinner')).toBeTruthy();
  });

  it('with no reply and not saved, says so', async () => {
    api.update.mockRejectedValue(noReply());
    const { t } = edit();
    api.search.mockResolvedValue(aPage([t]) as never);
    type('Note', 'dinner');
    await save();
    expect(screen.getByLabelText('Note').props.value).toBe('dinner');
    expect(screen.getByText(/connect|internet|offline/i)).toBeTruthy();
  });
});

it('saves once for two presses', async () => {
  api.update.mockReturnValue(new Promise(() => {}));
  edit();
  type('Note', 'dinner');
  const pressed = button('Save')!;
  await act(async () => { fireEvent.press(pressed); fireEvent.press(pressed); });
  expect(api.update).toHaveBeenCalledTimes(1);
  expect(button('Close')).toBeDisabled();
});
