import { useReducer, type ComponentProps } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FreePlanLimitNotice } from '../../api/endpoints';
import type { ReimportNavState } from '../../lib/importNavState';
import { A_LIMIT, aDuplicate, anAccount, aRow, aSection, ICICI, OTHER } from '../../test/importData';
import type { StagedAccountSection } from '../../types';
import { CheckStep, type CheckedImport } from './CheckStep';
import { checkReducer, startCheck, type CheckState } from './importState';

vi.mock('../../api/endpoints', () => ({ banksApi: { list: vi.fn().mockResolvedValue([]) } }));

const mine = anAccount('mine', { name: 'HDFC Savings', accountNumberMasked: 'XX4821' });
const other = anAccount('other', { name: 'ICICI Savings', bank: ICICI, accountNumberMasked: 'XX9034' });
const checked: CheckedImport = { sessionId: 's1', previousImport: null, approvedAfterReview: false, unreadLines: [null, null], keptUntil: null };
const actions = { onAdd: vi.fn(), onLeave: vi.fn(), onDiscard: vi.fn(), onRetryAccounts: vi.fn() };

type Props = ComponentProps<typeof CheckStep>;
let state: CheckState;
function Harness({ sections, limit, reimport, ...over }: Partial<Props> & {
  sections: StagedAccountSection[]; limit?: FreePlanLimitNotice; reimport?: ReimportNavState;
}) {
  const accounts = over.accounts === undefined ? [mine, other] : over.accounts;
  const [s, dispatch] = useReducer(checkReducer, null, () => startCheck({ sections, accounts: accounts ?? [], limit, reimport }));
  state = s;
  return (
    <CheckStep
      state={s} dispatch={dispatch} categories={[]} checked={checked} fullName="Asha Rao" saveStatus="idle" adding={false} error={null}
      {...actions} {...over} accounts={accounts}
    />
  );
}
type HarnessProps = ComponentProps<typeof Harness>;
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
function draw(props: HarnessProps) {
  const queries = client();
  const ui = (p: HarnessProps) => <QueryClientProvider client={queries}><MemoryRouter><Harness {...p} /></MemoryRouter></QueryClientProvider>;
  const view = render(ui(props));
  return { again: (over: Partial<HarnessProps>) => view.rerender(ui({ ...props, ...over })) };
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const summary = () => within(screen.getByRole('region', { name: 'Summary' }));
const two = [aRow('Tea'), aRow('Pay', { type: 'INCOME', amount: 250.5 })];

beforeEach(() => vi.clearAllMocks());

describe('the summary', () => {
  it('changes only what is being added when a payment is unticked', async () => {
    draw({ sections: [aSection(two)] });
    expect(summary().getByText('HDFC Savings')).toBeInTheDocument();
    expect(summary().getByText('1 to 30 November 2026')).toBeInTheDocument();
    expect(screen.getByTestId('adding')).toHaveTextContent("You're adding 2 payments: ₹100.00 out, ₹250.50 in.");
    await userEvent.click(screen.getByRole('checkbox', { name: 'Add Tea, ₹100.00' }));
    expect(screen.getByTestId('adding')).toHaveTextContent("You're adding 1 payment of 2: ₹250.50 in.");
    expect(summary().getByText('− ₹100.00')).toBeInTheDocument();
  });

  it('opens the account by itself when the bank is needed, and the reason goes there', async () => {
    draw({ accounts: [], sections: [aSection(two, { bank: OTHER, bankSource: 'NONE' })] });
    expect(screen.queryByRole('button', { name: /the account/ })).not.toBeInTheDocument();
    await userEvent.click(button('Choose the bank first'));
    expect(screen.getByLabelText('Bank')).toHaveFocus();
    await userEvent.selectOptions(screen.getByLabelText('Bank'), 'OTHER');
    expect(screen.getByLabelText('Account name')).toBeInTheDocument();
    expect(button('Close the account details')).toBeInTheDocument();
    expect(button('Add 2 payments')).toHaveAttribute('aria-disabled', 'false');
  });

  it.each([
    ['the type was not certain', { productNeedsReview: true }, /but we couldn't confirm it from the statement/],
    ['the type was not read', { detectedProduct: 'UNKNOWN' }, /We couldn't tell the account type/],
    ['the opening balance is only worked out', { suggestedAccountType: 'CREDIT_CARD', detectedProduct: 'CREDIT_CARD', openingBalance: null, totalAmountDue: 500 }, /Check it against your statement/],
  ])('opens a new account by itself when %s, and lets it be closed', async (_, detected, text) => {
    draw({ accounts: [], sections: [aSection(two, detected as never)] });
    expect(summary().getByText(text)).toBeInTheDocument();
    expect(button('Add 2 payments')).toHaveAttribute('aria-disabled', 'false');
    await userEvent.click(button('Close the account details'));
    expect(summary().queryByText(text)).not.toBeInTheDocument();
  });
  it('opens it too when the accounts come later', () => {
    const { again } = draw({ accounts: null, sections: [aSection(two, { productNeedsReview: true } as never)] });
    again({ accounts: [] });
    expect(summary().getByText(/but we couldn't confirm it/)).toBeInTheDocument();
  });
  it('stays closed when everything about a new account was read', () => {
    draw({ accounts: [], sections: [aSection(two)] });
    expect(button('Change the account')).toBeInTheDocument();
  });
  it('offers to save the name without anything being opened', async () => {
    draw({ accounts: [], sections: [aSection(two, { accountHolderName: null })] });
    expect(button('Change the account')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: /This is my account/ }));
    expect(state.claimHolder).toBe(true);
  });

  it('asks before adding to an account the statement is not from', async () => {
    draw({ sections: [aSection(two)] });
    await userEvent.click(button('Change the account'));
    await userEvent.selectOptions(screen.getByLabelText('Account'), 'other');
    expect(screen.getByRole('alert')).toHaveTextContent('This statement is from HDFC Bank ending 4821. You chose ICICI Bank ending 9034.');
    await userEvent.click(button('Check the account first'));
    const accept = screen.getByRole('checkbox', { name: 'Add it to ICICI Savings anyway' });
    expect(accept).toHaveFocus();
    await userEvent.click(accept);
    expect(button('Add 2 payments')).toHaveAttribute('aria-disabled', 'false');
    await userEvent.click(button('Use HDFC Savings'));
    expect(state.sections[0].selectedAccountId).toBe('mine');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('names no other account when none matches', async () => {
    draw({ accounts: [other], sections: [aSection(two)] });
    await userEvent.click(button('Change the account'));
    await userEvent.click(button('One I have'));
    expect(screen.queryByRole('button', { name: /^Use / })).not.toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Account'), 'other');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Use / })).not.toBeInTheDocument();
  });

  it('says when a new account is chosen although one matches, and lets it be', async () => {
    draw({ sections: [aSection(two)] });
    await userEvent.click(button('Change the account'));
    await userEvent.click(button('New account'));
    expect(screen.getByText('You already have HDFC Savings ending 4821, which this statement matches.')).toBeInTheDocument();
    expect(button('Add 2 payments')).toHaveAttribute('aria-disabled', 'false');
  });

  it('keeps every field of a new card, and what the statement says about it', () => {
    draw({ accounts: [], sections: [aSection(two, {
      bank: OTHER, bankSource: 'NONE', suggestedAccountType: 'CREDIT_CARD', detectedProduct: 'CREDIT_CARD', productNeedsReview: true, productEvidence: ['Says card'],
      openingBalance: null, totalAmountDue: 500, accountHolderName: 'Asha Rao', branchName: 'Main', ifscCode: 'SBIN0XXXXXX',
    })] });
    for (const label of ['Bank', 'Account name', 'Account type', /Opening balance \(worked out/, 'Credit limit', 'Payment due date']) {
      expect(screen.getByLabelText(label)).toBeInTheDocument();
    }
    expect(screen.getByText(/but we couldn't confirm it/)).toBeInTheDocument();
    for (const words of ['Asha Rao', 'Main', 'SBIN0XXXXXX']) expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('offers an account at the same bank', async () => {
    const same = anAccount('same', { name: 'Old HDFC' });
    const second = anAccount('second', { name: 'Older HDFC' });
    draw({ accounts: [same, second], sections: [aSection(two, { accountNumberMasked: null })] });
    await userEvent.click(button('Change the account'));
    await userEvent.click(button('Choose one instead'));
    expect(screen.getByLabelText('Account')).toHaveValue('');
    expect(button('Check the account first')).toBeInTheDocument();
  });

  it("shows the month's own balance when only that month is added", async () => {
    draw({ accounts: [], limit: A_LIMIT, sections: [aSection(two)] });
    await userEvent.click(button('Add only November'));
    await userEvent.click(button('Change the account'));
    expect(screen.getByLabelText(/Opening balance on/)).toHaveValue('₹950.00');
    expect(screen.getByText('₹900.00', { selector: 'dl.space-y-1\\.5 dd' })).toBeInTheDocument();
  });

  it('asks what is owed on a card with no balance, and holds on an answer it cannot read', async () => {
    const card = anAccount('card', { name: 'HDFC Card', accountType: 'CREDIT_CARD', accountNumberMasked: 'XX4821', balanceStated: false });
    draw({ accounts: [card], sections: [aSection(two, { suggestedAccountType: 'CREDIT_CARD', closingBalance: null })] });
    const owed = screen.getByLabelText(/Amount owed today/);
    await userEvent.type(owed, 'abc');
    await userEvent.click(button('Check the amount you owe first'));
    expect(owed).toHaveFocus();
  });

  it.each([
    ['once an opening balance is entered', { suggestedAccountType: 'CREDIT_CARD', closingBalance: null, openingBalance: 4000 }],
    ['when the statement prints what is owed', { suggestedAccountType: 'CREDIT_CARD', closingBalance: 900, openingBalance: null }],
    ['for a savings account', { closingBalance: null, openingBalance: null }],
  ] as const)('does not ask what is owed %s', (_, detected) => {
    draw({ accounts: [], sections: [aSection(two, detected)] });
    expect(screen.queryByLabelText(/Amount owed today/)).toBeNull();
  });

  it('asks what is owed for a new card, and lets it be skipped', async () => {
    draw({ accounts: [], sections: [aSection(two, { suggestedAccountType: 'CREDIT_CARD', closingBalance: null, openingBalance: null })] });
    expect(screen.getByLabelText(/Amount owed today/)).toBeInTheDocument();
    expect(state.sections[0].amountOwedSkipped).toBe(false);
    await userEvent.click(button(/skip|not now|don't know/i));
    expect(state.sections[0].amountOwedSkipped).toBe(true);
    expect(button('Add 2 payments')).toHaveAttribute('aria-disabled', 'false');
  });

  it('an account kept up to date by its bank can be chosen only while that is delayed', async () => {
    const synced = { primarySource: 'ACCOUNT_AGGREGATOR' } as const;
    draw({ accounts: [mine, anAccount('a', { name: 'Fresh', ...synced }), anAccount('b', { name: 'Late', ...synced, aaSyncStale: true })], sections: [aSection(two)] });
    await userEvent.click(button('Change the account'));
    expect(screen.getByRole('option', { name: /Fresh.*Bank Sync active/ })).toBeDisabled();
    expect(screen.getByRole('option', { name: /Late.*Bank Sync delayed/ })).toBeEnabled();
    expect(screen.getByRole('option', { name: /HDFC Savings/ })).toBeEnabled();
  });

  it('says where a filled-in bank came from, until another is picked', async () => {
    draw({ accounts: [], sections: [aSection(two)] });
    await userEvent.click(button('Change the account'));
    const bank = screen.getByLabelText('Bank');
    const note = () => bank.getAttribute('aria-describedby');
    expect(document.getElementById(note()!)).not.toBeEmptyDOMElement();
    await userEvent.selectOptions(bank, 'OTHER');
    expect(note()).toBeNull();
    expect(state.sections[0].newBankId).toBe('OTHER');
    expect(button('Add 2 payments')).toHaveAttribute('aria-disabled', 'false');
  });

  it('offers no account for "Other bank"', async () => {
    draw({ accounts: [anAccount('x', { name: 'Some other', bank: OTHER })], sections: [aSection(two, { bank: OTHER, bankSource: 'NONE', accountNumberMasked: null })] });
    await userEvent.selectOptions(screen.getByLabelText('Bank'), 'OTHER');
    expect(screen.queryByText(/You already have/)).toBeNull();
  });

  it('cannot place a statement while the accounts are not known', async () => {
    draw({ accounts: null, sections: [aSection(two)] });
    expect(screen.getByRole('alert')).toHaveTextContent("We couldn't load your accounts");
    await userEvent.click(button('Check the account first'));
    expect(button('Try again')).toHaveFocus();
    await userEvent.click(button('Try again'));
    expect(actions.onRetryAccounts).toHaveBeenCalled();
    expect(actions.onAdd).not.toHaveBeenCalled();
  });
});

describe('the Add button', () => {
  it('adds what is ticked', async () => {
    draw({ sections: [aSection(two)] });
    await userEvent.click(button('Add 2 payments'));
    expect(actions.onAdd).toHaveBeenCalledWith({ ownershipAcknowledged: false, holderIsMine: false });
  });

  it('goes to the first question and adds nothing while one is open', async () => {
    draw({ sections: [aSection([aDuplicate('Rent'), aDuplicate('Milk'), aRow('Tea')])] });
    await userEvent.click(button('Answer 2 questions first'));
    expect(screen.getByRole('heading', { name: /Already added/ })).toHaveFocus();
    await userEvent.click(button('Add 1 payment'));
    expect(actions.onAdd).not.toHaveBeenCalled();
  });

  it('waits until something is ticked', async () => {
    draw({ sections: [aSection([aRow('Tea')])] });
    await userEvent.click(screen.getByRole('checkbox', { name: /Add Tea/ }));
    await userEvent.click(button('Tick at least one payment to add'));
    expect(screen.getByRole('heading', { name: '1 payment read' })).toHaveFocus();
    expect(button('Add payments')).toHaveAttribute('aria-disabled', 'true');
  });

  it('adds several accounts together, and goes to the one that is not ready', async () => {
    draw({ sections: [aSection(two), aSection([aRow('Fuel'), aDuplicate('Rent')], { bank: ICICI, accountNumberMasked: 'XX9034' })] });
    expect(button('Add 3 payments to 2 accounts')).toHaveAttribute('aria-disabled', 'true');
    expect(button('ICICI Savings, 2 (1 to answer)')).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(button('Answer 1 question first, in ICICI Savings'));
    expect(button('ICICI Savings, 2 (1 to answer)')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: /Already added/ })).toHaveFocus();
    await userEvent.click(button('Different payment, add it'));
    await userEvent.click(button('Add 4 payments to 2 accounts'));
    expect(actions.onAdd).toHaveBeenCalledTimes(1);
  });

  it('tells two new accounts of one name apart', () => {
    draw({ accounts: [], sections: [aSection(two), aSection(two)] });
    expect(button('HDFC Bank (1), 2')).toBeInTheDocument();
    expect(button('HDFC Bank (2), 2')).toBeInTheDocument();
  });

  it('tells them apart by their last digits when both print one', () => {
    draw({ accounts: [], sections: [aSection(two), aSection(two, { accountNumberMasked: 'XX9034' })] });
    expect(button('HDFC Bank ending 4821, 2')).toBeInTheDocument();
    expect(button('HDFC Bank ending 9034, 2')).toBeInTheDocument();
  });

  it('does nothing twice while adding', async () => {
    draw({ sections: [aSection(two)], adding: true });
    await userEvent.click(button('Adding…'));
    expect(actions.onAdd).not.toHaveBeenCalled();
    expect(button('Discard this import')).toBeDisabled();
  });

  it('says what went wrong beside it, with Plus when that is the way on', () => {
    draw({ sections: [aSection(two)], error: { message: 'The Free plan has 2 accounts.', plus: true } });
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('The Free plan has 2 accounts. See Plus');
    expect(within(alert).getByRole('link')).toHaveAttribute('href', '/app/billing');
  });
});

describe('a name that is not the person’s', () => {
  const sections = [aSection(two, { accountHolderName: 'Vikram Shah' })];
  it.each([
    ['This is my account', { ownershipAcknowledged: true, holderIsMine: true }],
    ["Keep the statement's name", { ownershipAcknowledged: true, holderIsMine: false }],
  ])('%s', async (answer, sent) => {
    const { again } = draw({ sections });
    await userEvent.click(button('Add 2 payments'));
    expect(actions.onAdd).not.toHaveBeenCalled();
    await userEvent.click(button(answer));
    expect(actions.onAdd).toHaveBeenLastCalledWith(sent);
    again({ error: { message: 'Try again.', plus: false } });
    await userEvent.click(button('Add 2 payments'));
    expect(actions.onAdd).toHaveBeenCalledTimes(2);
    expect(actions.onAdd).toHaveBeenLastCalledWith(sent);
  });

  it.each([
    ['the names match', 'ASHA RAO', 'Asha Rao'],
    ['the statement prints none', null, 'Asha Rao'],
    ['the profile has none', 'Vikram Shah', null],
  ])('is not asked about when %s', async (_, accountHolderName, fullName) => {
    draw({ sections: [aSection(two, { accountHolderName })], fullName });
    await userEvent.click(button('Add 2 payments'));
    expect(actions.onAdd).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('leaves without adding when another statement is wanted', async () => {
    draw({ sections });
    await userEvent.click(button('Add 2 payments'));
    await userEvent.click(button('Upload a different statement'));
    expect(actions.onLeave).toHaveBeenCalled();
    expect(actions.onAdd).not.toHaveBeenCalled();
  });

  it('saves the person’s own name when they say so and the statement has none', async () => {
    draw({ sections: [aSection(two)] });
    await userEvent.click(button('Change the account'));
    await userEvent.click(screen.getByRole('checkbox', { name: /This is my account. Save my name \(Asha Rao\)/ }));
    await userEvent.click(button('Add 2 payments'));
    expect(actions.onAdd).toHaveBeenCalledWith({ ownershipAcknowledged: false, holderIsMine: true });
  });
});

describe('the notices', () => {
  const october = [aRow('Old', { date: '2026-10-04' }), ...two];

  it('offers the one month the Free plan adds, and brings the rest back on Undo', async () => {
    draw({ limit: A_LIMIT, sections: [aSection(october)] });
    expect(screen.getByRole('heading', { name: 'This file covers two months' })).toBeInTheDocument();
    expect(screen.getByText(/1 Oct to 30 Nov 2026/)).toBeInTheDocument();
    await userEvent.click(button('Choose what to add first'));
    expect(screen.getByRole('heading', { name: 'This file covers two months' })).toHaveFocus();
    await userEvent.click(button('Add only November'));
    expect(screen.getByText(/The other 1 payment is left out/)).toBeInTheDocument();
    expect(button('Add 2 payments')).toHaveAttribute('aria-disabled', 'false');
    await userEvent.click(button('Undo'));
    expect(screen.getByRole('heading', { name: '3 payments read' })).toBeInTheDocument();
  });

  it('lets someone who has upgraded go on', async () => {
    draw({ limit: { ...A_LIMIT, coveredFrom: '2026-10-05' }, sections: [aSection(october)] });
    expect(screen.getByRole('heading', { name: 'This file covers more than one month' })).toBeInTheDocument();
    await userEvent.click(button("I've already upgraded"));
    expect(button('Add 3 payments')).toHaveAttribute('aria-disabled', 'false');
  });

  it('offers no single month for several accounts', () => {
    draw({ limit: A_LIMIT, sections: [aSection(two), aSection(two)] });
    expect(screen.queryByRole('button', { name: /Add only/ })).not.toBeInTheDocument();
    expect(screen.getByText(/Use a shorter statement, or Plus/)).toBeInTheDocument();
    expect(button('This file is longer than the Free plan adds')).toBeInTheDocument();
  });

  it('says a file was added before, and that our team checked it', () => {
    draw({ sections: [aSection(two)], checked: { ...checked, approvedAfterReview: true, previousImport: {
      statementImportId: 'x', importedAt: '2026-11-12T09:00:00Z', accountName: 'HDFC Savings', transactionsImported: 2,
    } } });
    expect(screen.getByTestId('previous-import')).toHaveTextContent(/You already added this file on .* to HDFC Savings/);
    expect(screen.getByTestId('checked-by-team')).toBeInTheDocument();
  });

  it('talks about saving only once a save has worked', () => {
    const { again } = draw({ sections: [aSection(two)], checked: { ...checked, keptUntil: '2026-12-29T13:10:00Z' } });
    expect(screen.getByText(/^Kept until 29 Dec/)).toBeInTheDocument();
    again({ saveStatus: 'saving' });
    expect(screen.queryByText(/saved as you go/)).not.toBeInTheDocument();
    again({ saveStatus: 'saved' });
    expect(screen.getByText('Saved. Your answers are saved as you go.')).toBeInTheDocument();
    again({ saveStatus: 'failed' });
    expect(screen.getByText("Not saved yet. We'll keep trying.")).toBeInTheDocument();
    expect(screen.queryByText(/saved as you go/)).not.toBeInTheDocument();
  });

  it('keeps a statement added again in its own account, with nothing to save or discard', async () => {
    const reimport = {
      kind: 'reimport', reimportId: 'r1', accountId: 'other', accountName: 'ICICI Savings', staging: {}, onlyMonth: { from: '2026-11-01', to: '2026-11-30' },
    } as unknown as ReimportNavState;
    draw({ reimport, sections: [aSection(two)], checked: { ...checked, sessionId: null } });
    expect(summary().getByText('ICICI Savings')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Change the account' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Discard this import' })).not.toBeInTheDocument();
    expect(screen.getByText('Only November 2026 can be added again')).toBeInTheDocument();
    expect(screen.getByText(/Your answers aren't saved/)).toBeInTheDocument();
    await userEvent.click(button('Add 2 payments'));
    expect(actions.onAdd).toHaveBeenCalled();
  });

  it('asks before discarding, with a reason that need not be given', async () => {
    draw({ sections: [aSection(two)] });
    await userEvent.click(button('Discard this import'));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(actions.onDiscard).toHaveBeenCalledWith(null));
  });
});


it('starts at the first open question when opened with answers given before, in whichever account it is', () => {
  draw({ resumed: true, sections: [aSection(two), aSection([aRow('Bus'), aDuplicate('Rent')], { bank: ICICI, accountNumberMasked: 'XX9034' })] });
  expect(document.activeElement).toHaveAccessibleName(/^Rent, .*needs your answer/);
});
