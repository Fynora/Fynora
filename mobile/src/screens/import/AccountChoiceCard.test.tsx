import { render, screen, fireEvent } from '@testing-library/react-native';
import { AccountChoiceCard } from './AccountChoiceCard';
import type { NewAccountForm } from '../../lib/importPayload';
import type { Account } from '../../types';

const BANK = {
  id: 'bank-hdfc', officialName: 'HDFC Bank', shortName: 'HDFC', colorHex: '#004C8F',
  initials: 'H', logoPath: '', category: 'PRIVATE' as const, websiteUrl: null, ifscPrefix: 'HDFC',
  supportedAccountTypes: ['SAVINGS'],
};

function account(over: Partial<Account> = {}): Account {
  return {
    id: 'acc-1', name: 'HDFC Savings', accountType: 'SAVINGS', balance: 1000, bank: BANK,
    accountNumberMasked: null, lastImportedAt: null, lastStatementPeriodStart: null,
    lastStatementPeriodEnd: null, statementsCount: 0, transactionsCount: 0, status: 'ACTIVE',
    ...over,
  } as Account;
}

function form(over: Partial<NewAccountForm> = {}): NewAccountForm {
  return { name: '', accountType: 'SAVINGS', openingBalance: '', creditLimit: '', dueDate: '', ...over };
}

describe('AccountChoiceCard', () => {
  it('lets an existing account be picked and reports its id', () => {
    const onSelectAccountId = jest.fn();
    render(
      <AccountChoiceCard
        existingAccounts={[account({ id: 'acc-9', name: 'Kotak Salary' })]}
        accountsUnavailable={false}
        accountChoice="existing"
        onChooseAccountChoice={jest.fn()}
        selectedAccountId=""
        onSelectAccountId={onSelectAccountId}
        accountForm={form()}
        onChangeAccountForm={jest.fn()}
      />
    );

    fireEvent.press(screen.getByText('Kotak Salary'));
    expect(onSelectAccountId).toHaveBeenCalledWith('acc-9');
  });

  it('shows the new-account fields, not the existing-account list, when accountChoice is "new"', () => {
    render(
      <AccountChoiceCard
        existingAccounts={[account()]}
        accountsUnavailable={false}
        accountChoice="new"
        onChooseAccountChoice={jest.fn()}
        selectedAccountId=""
        onSelectAccountId={jest.fn()}
        accountForm={form()}
        onChangeAccountForm={jest.fn()}
      />
    );

    expect(screen.getByLabelText('Account name')).toBeTruthy();
    expect(screen.queryByText('HDFC Savings')).toBeNull();
  });

  it('disables "an existing account" when there are none to choose from', () => {
    render(
      <AccountChoiceCard
        existingAccounts={[]}
        accountsUnavailable={false}
        accountChoice="new"
        onChooseAccountChoice={jest.fn()}
        selectedAccountId=""
        onSelectAccountId={jest.fn()}
        accountForm={form()}
        onChangeAccountForm={jest.fn()}
      />
    );

    expect(
      screen.getByRole('button', { name: 'An existing account' }).props.accessibilityState.disabled
    ).toBe(true);
  });

  it('surfaces the accountsUnavailable warning so a silent wrong default is a visible decision', () => {
    render(
      <AccountChoiceCard
        existingAccounts={[]}
        accountsUnavailable
        accountChoice="new"
        onChooseAccountChoice={jest.fn()}
        selectedAccountId=""
        onSelectAccountId={jest.fn()}
        accountForm={form()}
        onChangeAccountForm={jest.fn()}
      />
    );

    expect(screen.getByText(/couldn.t load your existing accounts/i)).toBeTruthy();
  });

  it('reports a patch, not a whole new form, when the account type chip changes', () => {
    const onChangeAccountForm = jest.fn();
    render(
      <AccountChoiceCard
        existingAccounts={[]}
        accountsUnavailable={false}
        accountChoice="new"
        onChooseAccountChoice={jest.fn()}
        selectedAccountId=""
        onSelectAccountId={jest.fn()}
        accountForm={form({ name: 'My Card' })}
        onChangeAccountForm={onChangeAccountForm}
      />
    );

    fireEvent.press(screen.getByText('Credit Card'));
    expect(onChangeAccountForm).toHaveBeenCalledWith({ accountType: 'CREDIT_CARD' });
  });
});
