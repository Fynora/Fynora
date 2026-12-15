import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { NotificationsPane } from './NotificationsPane';
import { notificationPreferencesApi } from '../../api/endpoints';

vi.mock('../../api/endpoints', () => ({
  notificationPreferencesApi: { list: vi.fn(), set: vi.fn() },
}));

const both = (email: boolean, push: boolean) => [
  { category: 'FINANCIAL' as const, channel: 'EMAIL' as const, enabled: email },
  { category: 'FINANCIAL' as const, channel: 'PUSH' as const, enabled: push },
];

describe('NotificationsPane', () => {
  beforeEach(() => {
    vi.mocked(notificationPreferencesApi.list).mockReset();
    vi.mocked(notificationPreferencesApi.set).mockReset();
  });

  it('shows each channel as a switch reflecting the saved state', async () => {
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue(both(true, false));
    render(<NotificationsPane />);

    expect(await screen.findByRole('switch', { name: 'Email' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Push notifications' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText(/security messages/i)).toBeInTheDocument();
  });

  it('turning email off saves it and shows what the server returned', async () => {
    const user = userEvent.setup();
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue(both(true, true));
    vi.mocked(notificationPreferencesApi.set).mockResolvedValue(both(false, true));
    render(<NotificationsPane />);

    await user.click(await screen.findByRole('switch', { name: 'Email' }));

    expect(notificationPreferencesApi.set).toHaveBeenCalledWith('FINANCIAL', 'EMAIL', false, undefined);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Email' })).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByRole('switch', { name: 'Push notifications' })).toHaveAttribute('aria-checked', 'true');
  });

  // Gate 2b PR 5 (spec §6): a separate switch for statement reminders, push only.
  it('togglesStatementReminders', async () => {
    const user = userEvent.setup();
    const withReminders = (reminders: boolean) => [
      ...both(true, true), { category: 'REMINDERS' as const, channel: 'PUSH' as const, enabled: reminders },
    ];
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue(withReminders(true));
    vi.mocked(notificationPreferencesApi.set).mockResolvedValue(withReminders(false));
    render(<NotificationsPane />);

    const reminders = await screen.findByRole('switch', { name: 'Statement reminders' });
    expect(reminders).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('A push at the start of the month when a new statement has probably arrived.')).toBeInTheDocument();
    await user.click(reminders);

    expect(notificationPreferencesApi.set).toHaveBeenCalledWith('REMINDERS', 'PUSH', false, undefined);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Statement reminders' })).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByRole('switch', { name: 'Push notifications' })).toHaveAttribute('aria-checked', 'true');
  });

  // People Part 17 (Sid, 2026-12-10): "Money with people", its own push switch, on by default.
  it('togglesMoneyWithPeople', async () => {
    const user = userEvent.setup();
    const withPeople = (on: boolean) => [
      ...both(true, true), { category: 'PEOPLE' as const, channel: 'PUSH' as const, enabled: on },
    ];
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue(withPeople(true));
    vi.mocked(notificationPreferencesApi.set).mockResolvedValue(withPeople(false));
    render(<NotificationsPane />);

    const people = await screen.findByRole('switch', { name: 'Money with people' });
    expect(people).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Shares that came in, payments still to come, and reminders. These notifications never include names or amounts.')).toBeInTheDocument();
    await user.click(people);

    expect(notificationPreferencesApi.set).toHaveBeenCalledWith('PEOPLE', 'PUSH', false, undefined);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Money with people' })).toHaveAttribute('aria-checked', 'false'));
    expect(screen.getByRole('switch', { name: 'Push notifications' })).toHaveAttribute('aria-checked', 'true');
  });

  // People Part 17 PR 3 (Sid, 2026-12-11): the monthly email, off until turned on.
  it('turnsOnTheMonthlyEmail', async () => {
    const user = userEvent.setup();
    const withEmail = (on: boolean) => [
      ...both(true, true), { category: 'PEOPLE' as const, channel: 'EMAIL' as const, enabled: on },
    ];
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue(withEmail(false));
    vi.mocked(notificationPreferencesApi.set).mockResolvedValue(withEmail(true));
    render(<NotificationsPane />);

    const monthly = await screen.findByRole('switch', { name: 'Monthly email' });
    expect(monthly).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('A summary of money with people at the start of each month, with names and amounts, sent to your email address. Off unless you turn it on.')).toBeInTheDocument();
    await user.click(monthly);

    expect(notificationPreferencesApi.set).toHaveBeenCalledWith('PEOPLE', 'EMAIL', true, undefined);
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Monthly email' })).toHaveAttribute('aria-checked', 'true'));
  });

  // V305: "Offers and news" is opt-in. Promotional push campaigns reach only people who turned it on.
  // V306: the save carries the wording's version, the record of what the user agreed to.
  it('shows offers and news off until turned on, and turning it on saves MARKETING push with its wording version', async () => {
    const user = userEvent.setup();
    const withOffers = (offers: boolean) => [
      ...both(true, true), { category: 'MARKETING' as const, channel: 'PUSH' as const, enabled: offers },
    ];
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue(withOffers(false));
    vi.mocked(notificationPreferencesApi.set).mockResolvedValue(withOffers(true));
    render(<MemoryRouter><NotificationsPane /></MemoryRouter>);

    const offers = await screen.findByRole('switch', { name: 'Offers and news' });
    expect(offers).toHaveAttribute('aria-checked', 'false');
    await user.click(offers);

    expect(notificationPreferencesApi.set).toHaveBeenCalledWith('MARKETING', 'PUSH', true, 'offers-news-2026-11');
    await waitFor(() => expect(screen.getByRole('switch', { name: 'Offers and news' })).toHaveAttribute('aria-checked', 'true'));
    expect(screen.getByRole('switch', { name: 'Push notifications' })).toHaveAttribute('aria-checked', 'true');
  });

  // Rule 3 notice: the switch links to the policy section that explains it. Only that switch does.
  it('links offers and news to its privacy policy section', async () => {
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue([
      ...both(true, true), { category: 'MARKETING' as const, channel: 'PUSH' as const, enabled: false },
    ]);
    render(<MemoryRouter><NotificationsPane /></MemoryRouter>);

    const links = await screen.findAllByRole('link', { name: 'How Fynora uses this' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/privacy#offers-and-news');
  });

  it('keeps the old state and says so when saving fails', async () => {
    const user = userEvent.setup();
    vi.mocked(notificationPreferencesApi.list).mockResolvedValue(both(true, true));
    vi.mocked(notificationPreferencesApi.set).mockRejectedValue(new Error('network'));
    render(<NotificationsPane />);

    await user.click(await screen.findByRole('switch', { name: 'Email' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't save/i);
    expect(screen.getByRole('switch', { name: 'Email' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Email' })).not.toBeDisabled();
  });

  it('shows a load error instead of switches when the settings cannot be fetched', async () => {
    vi.mocked(notificationPreferencesApi.list).mockRejectedValue(new Error('network'));
    render(<NotificationsPane />);

    expect(await screen.findByText(/couldn't load your notification settings/i)).toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});
