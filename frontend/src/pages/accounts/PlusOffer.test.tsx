import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import axe from 'axe-core';
import { billingApi, type BillingOffer } from '../../api/endpoints';
import { anAccount } from '../../test/accountData';
import { resetBillingOffersCache } from '../landing/offers';
import { PLANS } from '../landing/plans';
import { PlusOffer, PlusWindow } from './PlusOffer';

vi.mock('../../api/endpoints', () => ({ billingApi: { offers: vi.fn() } }));
const some = (n: number) => Array.from({ length: n }, (_, i) => anAccount(`a${i}`, `Account ${i}`));
const onPlans = vi.fn(), onClose = vi.fn();
const plus = PLANS.find((p) => p.id === 'plus')!;
const offer = (billingCycle: 'MONTHLY' | 'YEARLY', firstPeriodPrice: number, regularPrice: number): BillingOffer => (
  { planCode: 'PLUS', billingCycle, code: 'SAMPLE', label: 'Sample offer', firstPeriodPrice, regularPrice, endsAt: '2099-01-07T18:30:00Z' });

beforeEach(() => { vi.clearAllMocks(); resetBillingOffersCache(); vi.mocked(billingApi.offers).mockResolvedValue([]); });

describe('the card under the accounts', () => {
  it('says both places are in use, and what Plus costs', async () => {
    const { container } = render(<PlusOffer accounts={some(2)} onPlans={onPlans} />);
    const card = screen.getByRole('region', { name: 'Bring in the rest of your accounts' });
    expect(card).toHaveTextContent('Both of your Free places are in use. Plus has no limit, so your net worth can count everything.');
    expect(card).toHaveTextContent(`${plus.price} a month, or ₹1,999 a year. GST included.`);
    expect((await axe.run(container)).violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'See Plus' }));
    expect(onPlans).toHaveBeenCalledOnce();
  });
  it('says something else to someone who has more than Free adds', () => {
    render(<PlusOffer accounts={some(5)} onPlans={onPlans} />);
    expect(screen.getByRole('region')).toHaveTextContent('5 accounts. Free adds up to 2.');
    expect(screen.getByRole('region')).not.toHaveTextContent('Both of your Free places');
  });
  it('draws no more logos than fit in one row on a phone', () => {
    const { container } = render(<PlusOffer accounts={some(9)} onPlans={onPlans} />);
    expect(container.querySelector('.acct-places')!.children).toHaveLength(7);
  });
  it('claims only what the plans list', () => {
    render(<PlusOffer accounts={some(2)} onPlans={onPlans} />);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    for (const listed of ['Unlimited accounts', 'Statements longer than one month']) expect(plus.features).toContain(listed);
    expect(plus.features.some((f) => f.startsWith('Advanced reports'))).toBe(true);
  });
  it('a running offer takes the place of the price', async () => {
    vi.mocked(billingApi.offers).mockResolvedValue([offer('MONTHLY', 125, 249), offer('YEARLY', 999, 1999)]);
    render(<PlusOffer accounts={some(2)} onPlans={onPlans} />);
    expect(await screen.findByText(/Sample offer, until 7 Jan/)).toBeInTheDocument();
    expect(screen.getByRole('region')).toHaveTextContent('Plus at ₹125 for your first month (then ₹249/month), or ₹999 for your first year. GST included.');
    expect(screen.getByRole('region')).not.toHaveTextContent('a month, or');
  });
});

describe('the window', () => {
  it('opens in place of adding a third', () => {
    render(<PlusWindow accounts={some(2)} onPlans={onPlans} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Add a third account with Plus' });
    expect(dialog).toHaveTextContent("Free holds two bank accounts, cards or wallets. You have two. Investments don't count.");
    expect(dialog).toHaveTextContent('On Free you can still import statements into the two you have.');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onClose).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'See Plus' }));
    expect(onPlans).toHaveBeenCalledOnce();
  });
  it('has its own words for more than two', () => {
    render(<PlusWindow accounts={some(5)} onPlans={onPlans} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Add another account with Plus' });
    expect(dialog).toHaveTextContent('5 accounts. Free adds up to 2.');
    expect(dialog).toHaveTextContent('On Free you can still import statements into the ones you have.');
    expect(dialog).not.toHaveTextContent('You have two');
  });
});
