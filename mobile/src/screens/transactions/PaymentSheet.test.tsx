import { act, fireEvent, screen } from '@testing-library/react-native';
import * as endpoints from '../../api/endpoints';
import { Modal } from 'react-native';
import { expectHaptics } from '../../test/haptics';
import { aPage, aPayment } from '../../test/ledgerData';
import { answerPlainly, button, openRow, press, showRows, unmountAll } from '../../test/paymentSheet';
import type { Transaction } from '../../types';

const mockNavigate = jest.fn();
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({ navigate: mockNavigate }) }));
jest.mock('../../api/endpoints', () => jest.requireActual('../../test/mockPaymentApi').mockPaymentApi());
jest.mock('../../lib/useLargeFontScale', () => ({ ...jest.requireActual('../../lib/useLargeFontScale'), useLargeFontScale: () => false }));

const api = jest.mocked(endpoints.transactionsApi);
const t = aPayment({ id: 't', version: 1, pendingBankCorrection: true });
const open = (over: Partial<Transaction> = {}) => { showRows([{ ...t, ...over }]); openRow('t'); };

beforeEach(() => {
  jest.clearAllMocks();
  answerPlainly(endpoints);
  api.correctionHistory.mockResolvedValue([
    { action: 'ACCOUNT_AGGREGATOR_TRANSACTION_CORRECTED', createdAt: '2026-12-26T10:00:00Z', metadata: { previousAmount: 450, newAmount: 455.5 } },
    { action: 'ACCOUNT_AGGREGATOR_TRANSACTION_MISSING', createdAt: '2026-12-27T10:00:00Z', metadata: { amount: 450, txnDate: '2026-12-25' } },
  ] as never);
});
afterEach(unmountAll);

describe('why this category', () => {
  it('gives the reason, what it rests on and how sure it is, and leads to changing it', async () => {
    api.explanation.mockResolvedValue({ decisionSource: 'RULE', summary: 'This payee is always Dining.', evidence: ['12 payments before'], confidence: 92 });
    open();
    press('Why this category?');
    expect(await screen.findByText('This payee is always Dining.')).toBeTruthy();
    expect(screen.getByText('12 payments before')).toBeTruthy();
    expect(screen.getByText('92% confidence')).toBeTruthy();
    press('Change category');
    expect(await screen.findByLabelText('Search categories')).toBeTruthy();
    press('Back');
    expect(screen.getByText('92% confidence')).toBeTruthy();
  });

  it('says no confidence when there is none', async () => {
    open();
    press('Why this category?');
    await screen.findByText('This payee is always Dining.');
    expect(screen.queryByText(/confidence/)).toBeNull();
  });

  it('says so when it could not be read, and asks again', async () => {
    api.explanation.mockRejectedValueOnce(new Error('down'));
    open();
    press('Why this category?');
    expect(await screen.findByText("Couldn't load why.")).toBeTruthy();
    press('Try again');
    expect(await screen.findByText('This payee is always Dining.')).toBeTruthy();
  });
});

describe('a bank correction', () => {
  it('shows what the bank said before and after, and when', async () => {
    open();
    press('See what changed');
    expect(await screen.findByText('Bank reported a different value')).toBeTruthy();
    expect(screen.getByText('₹450.00 before, ₹455.50 now')).toBeTruthy();
    expect(screen.getByText('No longer reported by the bank')).toBeTruthy();
    expect(screen.getByText('₹450.00 on 25 December 2026')).toBeTruthy();
    expect(screen.getByText('It is ₹450.00 in Fynora.')).toBeTruthy();
  });

  it('is gone from the details once it was seen', async () => {
    api.acknowledgeBankCorrection.mockResolvedValue({ ...t, pendingBankCorrection: false, version: 2 });
    open();
    press('See what changed');
    fireEvent.press(await screen.findByRole('button', { name: 'Acknowledge' }));
    expect(await screen.findByTestId('payment-card')).toBeTruthy();
    expect(button('See what changed')).toBeNull();
    expectHaptics({ success: 1 });
  });

  it('stays, and says so, when that failed', async () => {
    api.acknowledgeBankCorrection.mockRejectedValue(new Error('down'));
    open();
    press('See what changed');
    fireEvent.press(await screen.findByRole('button', { name: 'Acknowledge' }));
    expect(await screen.findByText("We couldn't mark this correction as seen. Please try again.")).toBeTruthy();
    expect(button('Acknowledge')).toBeEnabled();
  });

  it('says so when the history could not be read', async () => {
    api.correctionHistory.mockRejectedValue(new Error('down'));
    open();
    press('See what changed');
    expect(await screen.findByText("We couldn't load this correction's history.")).toBeTruthy();
    expect(button('Try again')).toBeTruthy();
  });
});

it('draws every face in one window', async () => {
  api.search.mockResolvedValue(aPage([]) as never);
  jest.mocked(endpoints.categoriesApi.options).mockResolvedValue({ icons: [], colors: [] } as never);
  jest.mocked(endpoints.categoriesApi.usage).mockResolvedValue({ transactionCount: 1, hasBudget: false, ruleCount: 0, learningRowCount: 0 } as never);
  api.similar.mockResolvedValue({ similar: 1, keptByUser: 0 });
  open();
  const windows = () => screen.UNSAFE_getAllByType(Modal).filter((m) => m.props.visible).length;
  const faces: [string | RegExp, string | RegExp][] = [
    ['Edit', 'Save'], ['Transfer', 'Close'], ['Why this category?', 'Change category'], ['See what changed', 'Acknowledge'], ['Change category', 'Create a new category'],
  ];
  for (const [into, there] of faces) {
    press(into);
    expect(await screen.findByRole('button', { name: there })).toBeTruthy();
    expect(windows()).toBe(1);
    press('Back');
  }
  press('Change category');
  press('Create a new category');
  await act(async () => {});
  expect(windows()).toBe(1);
  press('Back');
  fireEvent.press(await screen.findByRole('button', { name: 'Edit your categories' }));
  press('Delete Chess club');
  fireEvent.press(await screen.findByText('Choose a category…'));
  expect(windows()).toBe(1);
  press('Back');
  press('Back');
  fireEvent.press(await screen.findByTestId('category-Travel'));
  expect(await screen.findByText('Travel for which payments?')).toBeTruthy();
  expect(windows()).toBe(1);
});
