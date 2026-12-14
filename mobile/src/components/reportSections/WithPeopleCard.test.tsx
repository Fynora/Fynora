import { fireEvent, render, screen } from '@testing-library/react-native';
import { WithPeopleCard } from './WithPeopleCard';
import { ThemeProvider } from '../../theme';
import type { WithPeople } from '../../api/endpoints';

jest.mock('../../lib/useReduceTransparency', () => ({ useReduceTransparency: jest.fn(() => false) }));

const SECTION: WithPeople = {
  notSpending: [
    { kind: 'LENT', amount: 400, items: [{ txnId: 't-lent', date: '2026-11-03', label: 'Kabir Test', amount: 400, fromUser: null }] },
    { kind: 'SPLIT_OWED', amount: 1300, items: [{ txnId: 't-dinner', date: '2026-11-02', label: 'Sample Cafe', amount: 1300, fromUser: null }] },
  ],
  cameBack: [
    { kind: 'PAID_BACK', amount: 400, items: [{ txnId: 't-back', date: '2026-11-10', label: 'Kabir Test', amount: 400, fromUser: null }] },
  ],
  letGo: { kind: 'LET_GO', amount: 600, items: [{ txnId: 't-lent', date: '2026-11-03', label: 'Kabir Test', amount: 600, fromUser: null }] },
  settledInCash: { kind: 'CASH', amount: 500, items: [{ txnId: null, date: '2026-11-15', label: 'Meera Test', amount: 500, fromUser: true }] },
};

function renderCard(section: WithPeople | null | undefined, onOpen = jest.fn()) {
  render(<ThemeProvider><WithPeopleCard section={section} onOpen={onOpen} /></ThemeProvider>);
  return onOpen;
}

describe('WithPeopleCard (phone)', () => {
  it('is hidden in a month with nothing with people, and on an older server', () => {
    renderCard(null);
    expect(screen.queryByText('With people')).not.toBeOnTheScreen();
    renderCard(undefined);
    expect(screen.queryByText('With people')).not.toBeOnTheScreen();
  });

  it('shows both groups with their totals and every line', () => {
    renderCard(SECTION);
    expect(screen.getByText('With people')).toBeOnTheScreen();
    expect(screen.getByLabelText('Not your spending, ₹1,700')).toBeOnTheScreen();
    expect(screen.getByLabelText('Came back from people, ₹400')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Lent, ₹400' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Split parts still owed, ₹1,300' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Paid back to you, ₹400' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Let go (counted in your spending), ₹600' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Settled in cash (not bank money), ₹500' })).toBeOnTheScreen();
  });

  it('opens a line to the payments behind it, and a payment into Transactions', () => {
    const onOpen = renderCard(SECTION);
    const line = screen.getByRole('button', { name: 'Split parts still owed, ₹1,300' });
    expect(line).toBeCollapsed();
    expect(screen.queryByText('Sample Cafe')).not.toBeOnTheScreen();
    fireEvent.press(line);
    expect(screen.getByRole('button', { name: 'Split parts still owed, ₹1,300' })).toBeExpanded();
    fireEvent.press(screen.getByRole('button', { name: /Sample Cafe, ₹1,300 on/ }));
    expect(onOpen).toHaveBeenCalledWith(SECTION.notSpending[1].items[0]);
    fireEvent.press(screen.getByRole('button', { name: 'Split parts still owed, ₹1,300' }));
    expect(screen.queryByText('Sample Cafe')).not.toBeOnTheScreen();
  });

  it('lists cash with who paid, and nothing to open', () => {
    const onOpen = renderCard(SECTION);
    fireEvent.press(screen.getByRole('button', { name: 'Settled in cash (not bank money), ₹500' }));
    expect(screen.getByText('Meera Test')).toBeOnTheScreen();
    expect(screen.getByText(/You paid them/)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /Meera Test/ })).not.toBeOnTheScreen();
    fireEvent.press(screen.getByText('Meera Test'));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('names a line kind it does not know Other', () => {
    renderCard({ ...SECTION, cameBack: [{ kind: 'SOMETHING_NEW', amount: 50, items: [] }] });
    expect(screen.getByRole('button', { name: 'Other, ₹50' })).toBeOnTheScreen();
  });

  it('withPeopleShowsFriendBills: its own group, explained, each item with nothing to open', () => {
    const onOpen = renderCard({ ...SECTION, friendBills: { kind: 'FRIEND_BILL', amount: 1500, items: [
      { txnId: null, date: '2026-11-08', label: 'Sample Priya: Sample dinner', amount: 1000, fromUser: null, categoryId: 'c-food' },
      { txnId: null, date: '2026-11-20', label: 'Sample Rahul: Sample cab', amount: 500, fromUser: null, categoryId: null },
    ] } });
    expect(screen.getByLabelText('Your part of bills friends paid, ₹1,500')).toBeOnTheScreen();
    expect(screen.getByText('Counted as spending this month, though no bank payment was made this month.')).toBeOnTheScreen();
    expect(screen.getByText('Sample Priya: Sample dinner')).toBeOnTheScreen();
    expect(screen.getByText('Sample Rahul: Sample cab')).toBeOnTheScreen();
    expect(screen.queryByText(/paid you|paid them/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Sample Priya: Sample dinner/ })).toBeNull();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('friendBillsOnlyMonth: a month with only a friend\'s bill still shows the card', () => {
    renderCard({ notSpending: [], cameBack: [], letGo: null, settledInCash: null,
      friendBills: { kind: 'FRIEND_BILL', amount: 1000, items: [{ txnId: null, date: '2026-11-08', label: 'Sample Priya: Sample dinner', amount: 1000, fromUser: null }] } });
    expect(screen.getByLabelText('Your part of bills friends paid, ₹1,000')).toBeOnTheScreen();
  });
});
