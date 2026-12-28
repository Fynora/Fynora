import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Account } from '../../types';
import { BankSteps } from './BankSteps';

const account = (officialName: string | null, accountType: Account['accountType'] = 'SAVINGS', id = officialName ?? 'x') =>
  ({ id, accountType, bank: { id: officialName ? 'B' : 'OTHER', officialName } }) as unknown as Account;
const banks = () => screen.getAllByRole('button').map((b) => b.textContent);

describe('BankSteps', () => {
  it('offers the banks the person has, then another bank, and opens on the first', () => {
    render(<BankSteps accounts={[account('ICICI Bank', 'CREDIT_CARD'), account('State Bank of India'), account('State Bank of India', 'SAVINGS', 'second'), account(null)]} />);
    expect(banks()).toEqual(['ICICI Bank', 'State Bank of India', 'Another bank']);
    expect(screen.getByRole('button', { name: 'ICICI Bank' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Go to Credit Cards, then View Statement.')).toBeInTheDocument();
    expect(screen.queryByText(/Go to Bank Accounts, then e-Statements/)).not.toBeInTheDocument();
  });

  it('gives the general steps for another bank', async () => {
    render(<BankSteps accounts={[account('HDFC Bank')]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Another bank' }));
    expect(screen.getByText('Choose last month, from the first day to the last.')).toBeInTheDocument();
  });

  it('with an account and a card at one bank, gives the steps for each under its name', () => {
    render(<BankSteps accounts={[account('ICICI Bank'), account('ICICI Bank', 'CREDIT_CARD', 'card')]} />);
    expect(screen.getByRole('heading', { name: 'Bank account' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Credit card' })).toBeInTheDocument();
  });

  it('with no accounts yet, offers every bank it has steps for', async () => {
    render(<BankSteps accounts={[]} />);
    expect(banks()).toEqual(['HDFC Bank', 'State Bank of India', 'Bank of Baroda', 'ICICI Bank', 'Kotak Mahindra Bank',
      'Punjab National Bank', 'Axis Bank', 'IndusInd Bank', 'Another bank']);
    await userEvent.click(screen.getByRole('button', { name: 'Axis Bank' }));
    expect(screen.getByText('From the home page, go to Credit Cards, then Get Statement.')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Credit card' })).toBeInTheDocument();
  });

  it('opens on the account it is asked for', () => {
    const sbi = account('State Bank of India');
    render(<BankSteps accounts={[account('HDFC Bank'), sbi]} forAccount={sbi} />);
    expect(screen.getByRole('button', { name: 'State Bank of India' })).toHaveAttribute('aria-pressed', 'true');
  });
});
