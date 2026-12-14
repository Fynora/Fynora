import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { WithPeopleCard } from './WithPeopleCard';
import type { WithPeople } from '../../api/endpoints';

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

function show(section: WithPeople | null | undefined) {
  return render(<MemoryRouter><WithPeopleCard section={section} /></MemoryRouter>);
}

describe('WithPeopleCard', () => {
  it('is hidden in a month with nothing with people, and on an older server', () => {
    const { container, rerender } = show(null);
    expect(container).toBeEmptyDOMElement();
    rerender(<MemoryRouter><WithPeopleCard section={undefined} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows both groups with their totals and every line', () => {
    show(SECTION);
    expect(screen.getByRole('heading', { name: 'With people' })).toBeInTheDocument();
    const notSpending = screen.getByRole('region', { name: 'Not your spending' });
    expect(notSpending.textContent).toContain('₹1,700');
    expect(within(notSpending).getByRole('button', { name: /Lent, ₹400/ })).toBeInTheDocument();
    expect(within(notSpending).getByRole('button', { name: /Split parts still owed, ₹1,300/ })).toBeInTheDocument();
    const cameBack = screen.getByRole('region', { name: 'Came back from people' });
    expect(cameBack.textContent).toContain('₹400');
    expect(within(cameBack).getByRole('button', { name: /Paid back to you, ₹400/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Let go \(counted in your spending\), ₹600/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Settled in cash \(not bank money\), ₹500/ })).toBeInTheDocument();
  });

  it('opens a line to the payments behind it, each linked to the payments list on its day', async () => {
    show(SECTION);
    const line = screen.getByRole('button', { name: /Split parts still owed, ₹1,300/ });
    expect(line).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: /Sample Cafe/ })).toBeNull();
    await userEvent.click(line);
    expect(line).toHaveAttribute('aria-expanded', 'true');
    const link = screen.getByRole('link', { name: /Sample Cafe, ₹1,300 on Nov 2/ });
    expect(link).toHaveAttribute('href', '/app/transactions?q=Sample+Cafe&from=2026-11-02&to=2026-11-02');
    await userEvent.click(line);
    expect(screen.queryByRole('link', { name: /Sample Cafe/ })).toBeNull();
  });

  it('lists cash with who paid, and nothing to open', async () => {
    show(SECTION);
    await userEvent.click(screen.getByRole('button', { name: /Settled in cash/ }));
    const item = screen.getByText('Meera Test').closest('li')!;
    expect(item.textContent).toContain('You paid them');
    expect(item.textContent).toContain('₹500');
    expect(within(item).queryByRole('link')).toBeNull();
  });

  it('opens a payment the bank gave no name by its day alone', async () => {
    show({ ...SECTION, cameBack: [{ kind: 'NOT_ANSWERED', amount: 300,
      items: [{ txnId: 't-x', date: '2026-11-09', label: 'Unknown', amount: 300, fromUser: null }] }] });
    await userEvent.click(screen.getByRole('button', { name: /Not answered yet, ₹300/ }));
    expect(screen.getByRole('link', { name: /Unknown, ₹300/ })).toHaveAttribute('href', '/app/transactions?from=2026-11-09&to=2026-11-09');
  });

  it('names a line kind it does not know Other', () => {
    show({ ...SECTION, cameBack: [{ kind: 'SOMETHING_NEW', amount: 50, items: [] }] });
    expect(screen.getByRole('button', { name: /Other, ₹50/ })).toBeInTheDocument();
  });

  it('withPeopleShowsFriendBills: its own group, explained, each item with no payment to open', () => {
    show({
      ...SECTION,
      friendBills: { kind: 'FRIEND_BILL', amount: 1500, items: [
        { txnId: null, date: '2026-11-08', label: 'Sample Priya: Sample dinner', amount: 1000, fromUser: null, categoryId: 'c-food' },
        { txnId: null, date: '2026-11-20', label: 'Sample Rahul: Sample cab', amount: 500, fromUser: null, categoryId: null },
      ] },
    });
    const group = screen.getByRole('region', { name: 'Your part of bills friends paid' });
    expect(group.textContent).toContain('₹1,500');
    expect(group.textContent).toContain('Counted as spending this month, though no bank payment was made this month.');
    expect(within(group).getByText('Sample Priya: Sample dinner')).toBeInTheDocument();
    expect(within(group).getByText('Sample Rahul: Sample cab')).toBeInTheDocument();
    expect(within(group).queryByRole('link')).toBeNull();
    expect(group.textContent).not.toMatch(/paid you|paid them/);
  });

  it('friendBillsOnlyMonth: a month with only a friend\'s bill still shows the card', () => {
    show({ notSpending: [], cameBack: [], letGo: null, settledInCash: null,
      friendBills: { kind: 'FRIEND_BILL', amount: 1000, items: [{ txnId: null, date: '2026-11-08', label: 'Sample Priya: Sample dinner', amount: 1000, fromUser: null }] } });
    expect(screen.getByRole('region', { name: 'Your part of bills friends paid' })).toBeInTheDocument();
  });
});
