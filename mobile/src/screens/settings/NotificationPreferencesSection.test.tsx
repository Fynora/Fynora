import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { NotificationPreferencesSection } from './NotificationPreferencesSection';
import { notificationPreferencesApi } from '../../api/endpoints';
import { openWebUrl } from '../../lib/webUrl';
import { ThemeProvider } from '../../theme';
import { expectSkeletonNotSpinner, never } from '../../test/loadingStates';

jest.mock('../../api/endpoints', () => ({
  notificationPreferencesApi: { list: jest.fn(), set: jest.fn() },
}));
jest.mock('../../lib/webUrl', () => ({ openWebUrl: jest.fn() }));

const api = notificationPreferencesApi as jest.Mocked<typeof notificationPreferencesApi>;

const both = (email: boolean, push: boolean) => [
  { category: 'FINANCIAL' as const, channel: 'EMAIL' as const, enabled: email },
  { category: 'FINANCIAL' as const, channel: 'PUSH' as const, enabled: push },
];

function renderSection() {
  return render(<ThemeProvider><NotificationPreferencesSection /></ThemeProvider>);
}

describe('NotificationPreferencesSection', () => {
  beforeEach(() => {
    api.list.mockReset();
    api.set.mockReset();
  });

  it('shows a switch per channel reflecting the saved state', async () => {
    api.list.mockResolvedValue(both(true, false));
    renderSection();

    expect(await screen.findByLabelText('Email')).toHaveProp('value', true);
    expect(screen.getByLabelText('Push notifications')).toHaveProp('value', false);
    expect(screen.getByText(/security messages/i)).toBeTruthy();
  });

  it('turning email off saves it and shows what the server returned', async () => {
    api.list.mockResolvedValue(both(true, true));
    api.set.mockResolvedValue(both(false, true));
    renderSection();

    fireEvent(await screen.findByLabelText('Email'), 'valueChange', false);

    await waitFor(() => expect(screen.getByLabelText('Email')).toHaveProp('value', false));
    expect(api.set).toHaveBeenCalledWith('FINANCIAL', 'EMAIL', false, undefined);
    expect(screen.getByLabelText('Push notifications')).toHaveProp('value', true);
  });

  // Gate 2b PR 5 (spec §6): a separate switch for statement reminders, push only.
  it('togglesStatementReminders', async () => {
    const withReminders = (reminders: boolean) => [
      ...both(true, true), { category: 'REMINDERS' as const, channel: 'PUSH' as const, enabled: reminders },
    ];
    api.list.mockResolvedValue(withReminders(true));
    api.set.mockResolvedValue(withReminders(false));
    renderSection();

    expect(await screen.findByLabelText('Statement reminders')).toHaveProp('value', true);
    expect(screen.getByText('A push at the start of the month when a new statement has probably arrived.')).toBeTruthy();
    fireEvent(screen.getByLabelText('Statement reminders'), 'valueChange', false);

    await waitFor(() => expect(screen.getByLabelText('Statement reminders')).toHaveProp('value', false));
    expect(api.set).toHaveBeenCalledWith('REMINDERS', 'PUSH', false, undefined);
    expect(screen.getByLabelText('Push notifications')).toHaveProp('value', true);
  });

  // People Part 17 (Sid, 2026-12-10): "Money with people", its own push switch, on by default.
  it('togglesMoneyWithPeople', async () => {
    const withPeople = (on: boolean) => [
      ...both(true, true), { category: 'PEOPLE' as const, channel: 'PUSH' as const, enabled: on },
    ];
    api.list.mockResolvedValue(withPeople(true));
    api.set.mockResolvedValue(withPeople(false));
    renderSection();

    expect(await screen.findByLabelText('Money with people')).toHaveProp('value', true);
    expect(screen.getByText('Shares that came in, payments still to come, and reminders. These notifications never include names or amounts.')).toBeTruthy();
    fireEvent(screen.getByLabelText('Money with people'), 'valueChange', false);

    await waitFor(() => expect(screen.getByLabelText('Money with people')).toHaveProp('value', false));
    expect(api.set).toHaveBeenCalledWith('PEOPLE', 'PUSH', false, undefined);
    expect(screen.getByLabelText('Push notifications')).toHaveProp('value', true);
  });

  // People Part 17 PR 3 (Sid, 2026-12-11): the monthly email, off until turned on.
  it('turnsOnTheMonthlyEmail', async () => {
    const withEmail = (on: boolean) => [
      ...both(true, true), { category: 'PEOPLE' as const, channel: 'EMAIL' as const, enabled: on },
    ];
    api.list.mockResolvedValue(withEmail(false));
    api.set.mockResolvedValue(withEmail(true));
    renderSection();

    expect(await screen.findByLabelText('Monthly email')).toHaveProp('value', false);
    expect(screen.getByText('A summary of money with people at the start of each month, with names and amounts, sent to your email address. Off unless you turn it on.')).toBeTruthy();
    fireEvent(screen.getByLabelText('Monthly email'), 'valueChange', true);

    await waitFor(() => expect(screen.getByLabelText('Monthly email')).toHaveProp('value', true));
    expect(api.set).toHaveBeenCalledWith('PEOPLE', 'EMAIL', true, undefined);
  });

  // V305: "Offers and news" is opt-in. Promotional push campaigns reach only people who turned it on.
  // V306: the save carries the wording's version, the record of what the user agreed to.
  it('shows offers and news off until turned on, and turning it on saves MARKETING push with its wording version', async () => {
    const withOffers = (offers: boolean) => [
      ...both(true, true), { category: 'MARKETING' as const, channel: 'PUSH' as const, enabled: offers },
    ];
    api.list.mockResolvedValue(withOffers(false));
    api.set.mockResolvedValue(withOffers(true));
    renderSection();

    expect(await screen.findByLabelText('Offers and news')).toHaveProp('value', false);
    fireEvent(screen.getByLabelText('Offers and news'), 'valueChange', true);

    await waitFor(() => expect(screen.getByLabelText('Offers and news')).toHaveProp('value', true));
    expect(api.set).toHaveBeenCalledWith('MARKETING', 'PUSH', true, 'offers-news-2026-11');
    expect(screen.getByLabelText('Push notifications')).toHaveProp('value', true);
  });

  // Rule 3 notice: the switch links to the policy section that explains it. Only that switch does.
  it('links offers and news to its privacy policy section', async () => {
    jest.mocked(openWebUrl).mockClear();
    api.list.mockResolvedValue([
      ...both(true, true), { category: 'MARKETING' as const, channel: 'PUSH' as const, enabled: false },
    ]);
    renderSection();

    const links = await screen.findAllByRole('link', { name: 'How Fynora uses this' });
    expect(links).toHaveLength(1);
    fireEvent.press(links[0]);
    expect(openWebUrl).toHaveBeenCalledWith('/privacy#offers-and-news');
  });

  it('keeps the old state and says so when saving fails', async () => {
    api.list.mockResolvedValue(both(true, true));
    api.set.mockRejectedValue(new Error('network'));
    renderSection();

    fireEvent(await screen.findByLabelText('Email'), 'valueChange', false);

    expect(await screen.findByText(/couldn't save/i)).toBeTruthy();
    expect(screen.getByLabelText('Email')).toHaveProp('value', true);
  });

  it('shows a load error instead of switches when the settings cannot be fetched', async () => {
    api.list.mockRejectedValue(new Error('network'));
    renderSection();

    expect(await screen.findByText(/couldn't load your notification settings/i)).toBeTruthy();
    expect(screen.queryByLabelText('Email')).not.toBeOnTheScreen();
  });
});

describe('NotificationPreferencesSection loading states', () => {
  beforeEach(() => api.list.mockReset());

  it('shows a skeleton, not a spinner, while the preferences load', () => {
    api.list.mockReturnValue(never());
    renderSection();
    expectSkeletonNotSpinner();
  });

  it('the skeleton has the rows the loaded section has: wrapped descriptions and the footnote', () => {
    api.list.mockReturnValue(never());
    renderSection();
    // email (title, 3 description lines, switch) + push (title, 2 lines, switch) + footnote 2 lines
    expect(screen.getAllByTestId('shimmer-block', { hidden: true })).toHaveLength(5 + 4 + 2);
  });

  it('after a failed load, Try again loads them again', async () => {
    api.list.mockRejectedValueOnce(new Error('down'));
    renderSection();
    expect(await screen.findByText("We couldn't load your notification settings. Please try again.")).toBeTruthy();

    api.list.mockResolvedValueOnce(both(true, true));
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByRole('switch')).not.toHaveLength(0);
    expect(api.list).toHaveBeenCalledTimes(2);
  });
});
