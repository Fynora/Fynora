import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GrowthFigures, RangeSwitch } from './GrowthFigures';
import { useAdminAuth } from '../../context/AdminAuthContext';
import { mockAdminAuthState } from '../../test/mockAdminAuth';
import { adminDashboardApi, adminSubscriptionsApi } from '../../api/endpoints';
import type { GrowthDto } from '../../types';

vi.mock('../../context/AdminAuthContext', () => ({ useAdminAuth: vi.fn() }));
vi.mock('../../api/endpoints', () => ({
  adminDashboardApi: { growth: vi.fn() },
  adminSubscriptionsApi: { health: vi.fn() },
}));

function mockAuth(permissions: string[]) {
  vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
    hasPermission: (p: string) => permissions.includes(p),
    permissions,
  }));
}

function growth(days: number, current: [number, number, number], previous: [number, number, number]): GrowthDto {
  const period = ([signups, firstImports, imports]: [number, number, number]) =>
    ({ from: '2026-11-16', to: '2026-11-22', signups, firstImports, imports });
  return { days, current: period(current), previous: period(previous) };
}

function Harness() {
  const [days, setDays] = useState<7 | 30>(7);
  return (
    <>
      <RangeSwitch days={days} onChange={setDays} />
      <GrowthFigures days={days} />
    </>
  );
}

function renderHarness() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}><Harness /></QueryClientProvider>);
}

/** The tile whose label is `label`, as one string: "New sign-ups12last week 8". */
function tile(label: string) {
  return screen.getByText(label).closest('[data-growth-tile]')?.textContent;
}

describe('GrowthFigures', () => {
  beforeEach(() => {
    vi.mocked(adminDashboardApi.growth).mockReset().mockImplementation(async (days = 7) =>
      days === 7 ? growth(7, [12, 5, 40], [8, 5, 30]) : growth(30, [50, 20, 160], [41, 18, 120]));
    vi.mocked(adminSubscriptionsApi.health).mockReset().mockResolvedValue({
      activeCount: 9, pastDueCount: 0, paymentFailedCount: 0, cancelledCount: 0, pendingOrderCount: 0, pausedCount: 0,
    });
  });

  it('shows this week against last week by default, with 7 days pressed', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderHarness();

    expect(await screen.findByText('New sign-ups')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'false');
    expect(tile('New sign-ups')).toBe('New sign-ups12last week 8');
    expect(tile('First imports')).toBe('First imports5last week 5');
    expect(tile('Imports')).toBe('Imports40last week 30');
    expect(adminDashboardApi.growth).toHaveBeenCalledWith(7);
  });

  it('switches to 30 days against the 30 before', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderHarness();
    await screen.findByText('New sign-ups');

    fireEvent.click(screen.getByRole('button', { name: '30 days' }));

    expect(await screen.findByText('50')).toBeInTheDocument();
    expect(adminDashboardApi.growth).toHaveBeenCalledWith(30);
    expect(tile('New sign-ups')).toBe('New sign-ups50previous 30 days 41');
    expect(screen.getByRole('button', { name: '30 days' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('shows how many are paying only to an admin who can see subscriptions, with no comparison', async () => {
    mockAuth(['PLATFORM_STATS_VIEW', 'SUBSCRIPTION_MANAGEMENT_VIEW']);
    renderHarness();

    expect(await screen.findByText('Paying')).toBeInTheDocument();
    expect(tile('Paying')).toBe('Paying9');
  });

  it('asks nothing about subscriptions without that permission', async () => {
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderHarness();
    await screen.findByText('New sign-ups');

    expect(screen.queryByText('Paying')).not.toBeInTheDocument();
    expect(adminSubscriptionsApi.health).not.toHaveBeenCalled();
  });

  it('says so when the figures cannot load', async () => {
    vi.mocked(adminDashboardApi.growth).mockRejectedValue(new Error('down'));
    mockAuth(['PLATFORM_STATS_VIEW']);
    renderHarness();

    expect(await screen.findByText("Couldn't load growth figures.")).toBeInTheDocument();
  });
});
