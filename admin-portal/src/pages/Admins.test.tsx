import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Admins from './Admins';
import { useAdminAuth } from '../context/AdminAuthContext';
import { mockAdminAuthState } from '../test/mockAdminAuth';
import { adminRolesApi, adminTeamApi } from '../api/endpoints';
import type { AdminMemberDto, RoleDto } from '../types';

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'system', resolvedTheme: 'light', setTheme: vi.fn() }),
}));
vi.mock('../context/AdminAuthContext', () => ({
  useAdminAuth: vi.fn(),
}));
const notifySuccess = vi.fn();
const notifyError = vi.fn();
vi.mock('../context/NotificationContext', () => ({
  useNotify: () => ({ success: notifySuccess, error: notifyError }),
}));
vi.mock('../api/endpoints', () => ({
  adminTeamApi: { list: vi.fn(), add: vi.fn(), retire: vi.fn() },
  adminRolesApi: { listRoles: vi.fn() },
}));

function member(overrides: Partial<AdminMemberDto>): AdminMemberDto {
  return {
    id: 'id-' + Math.random().toString(36).slice(2),
    fullName: 'Sample Admin',
    email: 'sample.admin@example.com',
    roleNames: ['SUPER_ADMIN'],
    status: 'ACTIVE',
    phoneVerified: true,
    hasPhone: true,
    emailVerified: true,
    twoStepEnabled: true,
    hasSignedIn: true,
    createdAt: '2026-08-05T10:00:00Z',
    retiredAt: null,
    you: false,
    ...overrides,
  };
}

const ROLES: RoleDto[] = [
  { id: 'r1', name: 'USER', description: 'Standard user', permissions: [] },
  { id: 'r2', name: 'SUPER_ADMIN', description: 'Everything', permissions: [{ id: 'p1', name: 'USER_VIEW', description: '' }] },
  { id: 'r3', name: 'SUPPORT', description: 'Support', permissions: [{ id: 'p2', name: 'SUPPORT_MANAGE', description: '' }] },
];

function renderPage(roles: string[], logout = vi.fn()) {
  vi.mocked(useAdminAuth).mockReturnValue(mockAdminAuthState({
    roles,
    permissions: ['USER_VIEW'],
    hasPermission: (p: string) => p === 'USER_VIEW',
    logout,
  }));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/admins']}>
        <Admins />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Admins page', () => {
  beforeEach(() => {
    vi.mocked(adminTeamApi.list).mockReset();
    vi.mocked(adminTeamApi.add).mockReset();
    vi.mocked(adminTeamApi.retire).mockReset();
    vi.mocked(adminRolesApi.listRoles).mockReset().mockResolvedValue(ROLES);
    notifySuccess.mockReset();
    notifyError.mockReset();
  });

  it('lists admin accounts, marks your own, and shows how far each has set up', async () => {
    vi.mocked(adminTeamApi.list).mockResolvedValue([
      member({ fullName: 'Old Admin', you: true }),
      member({ fullName: 'New Admin', email: 'new.admin@example.com', emailVerified: false, hasSignedIn: false, hasPhone: false, phoneVerified: false, twoStepEnabled: false }),
    ]);
    renderPage(['SUPER_ADMIN']);

    const newRow = (await screen.findByText('New Admin')).closest('tr') as HTMLElement;
    expect(within(newRow).getByText(/No phone yet/)).toBeInTheDocument();
    expect(within(newRow).getByText(/Email not verified/)).toBeInTheDocument();
    const oldRow = screen.getByText('Old Admin').closest('tr') as HTMLElement;
    expect(within(oldRow).getByText('You')).toBeInTheDocument();
    expect(within(oldRow).getByRole('button', { name: /Retire my account/ })).toBeInTheDocument();
  });

  it("opens an admin's own page from their name, where roles and suspension are changed", async () => {
    vi.mocked(adminTeamApi.list).mockResolvedValue([
      member({ id: 'admin-1', fullName: 'Second Admin' }),
      member({ id: 'admin-2', fullName: 'Gone Admin', status: 'RETIRED', roleNames: [] }),
    ]);
    renderPage(['SUPER_ADMIN']);

    expect(await screen.findByRole('link', { name: 'Second Admin' })).toHaveAttribute('href', '/users/admin-1');
    expect(screen.queryByRole('link', { name: 'Gone Admin' })).not.toBeInTheDocument();
  });

  it('shows a retired account with its email released and no retire button', async () => {
    vi.mocked(adminTeamApi.list).mockResolvedValue([
      member({ fullName: 'Gone Admin', email: 'retired-sample@example.com', status: 'RETIRED', roleNames: [] }),
    ]);
    renderPage(['SUPER_ADMIN']);

    const row = (await screen.findByText('Gone Admin')).closest('tr') as HTMLElement;
    expect(within(row).getByText('Retired')).toBeInTheDocument();
    expect(within(row).getByText('Released')).toBeInTheDocument();
    expect(within(row).queryByRole('button')).not.toBeInTheDocument();
  });

  it('offers no add or retire to an admin who is not a Super Admin', async () => {
    vi.mocked(adminTeamApi.list).mockResolvedValue([member({ fullName: 'Someone' })]);
    renderPage(['SUPPORT']);

    await screen.findByText('Someone');
    expect(screen.queryByRole('button', { name: /Add admin/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Retire/ })).not.toBeInTheDocument();
  });

  it('adds an admin with a role that opens the portal and a starting password', async () => {
    vi.mocked(adminTeamApi.list).mockResolvedValue([]);
    vi.mocked(adminTeamApi.add).mockResolvedValue(member({ fullName: 'New Admin' }));
    const user = userEvent.setup();
    renderPage(['SUPER_ADMIN']);

    await user.click(await screen.findByRole('button', { name: /Add admin/ }));
    // Only roles carrying permissions are offered: USER opens nothing in this portal.
    const roleSelect = screen.getByLabelText('Role');
    await waitFor(() => expect(within(roleSelect).getAllByRole('option').map((o) => o.textContent)).toEqual(['SUPER_ADMIN', 'SUPPORT']));

    await user.type(screen.getByLabelText('Full name'), 'New Admin');
    await user.type(screen.getByLabelText('Email'), 'new.admin@example.com');
    await user.type(screen.getByLabelText('Starting password'), 'Handover-check-7319');
    await user.click(screen.getByRole('button', { name: 'Add admin' }));

    await waitFor(() => expect(adminTeamApi.add).toHaveBeenCalledWith({
      fullName: 'New Admin', email: 'new.admin@example.com', roleName: 'SUPER_ADMIN', password: 'Handover-check-7319',
    }));
    expect(notifySuccess).toHaveBeenCalled();
  });

  it('shows the server refusal inside the form', async () => {
    vi.mocked(adminTeamApi.list).mockResolvedValue([]);
    vi.mocked(adminTeamApi.add).mockRejectedValue({ response: { data: { message: 'This email is already registered' } } });
    const user = userEvent.setup();
    renderPage(['SUPER_ADMIN']);

    await user.click(await screen.findByRole('button', { name: /Add admin/ }));
    await user.type(screen.getByLabelText('Full name'), 'New Admin');
    await user.type(screen.getByLabelText('Email'), 'taken@example.com');
    await user.type(screen.getByLabelText('Starting password'), 'Handover-check-7319');
    await user.click(screen.getByRole('button', { name: 'Add admin' }));

    expect(await screen.findByText(/already registered/)).toBeInTheDocument();
  });

  it('retiring your own account asks first, then signs you out', async () => {
    const own = member({ fullName: 'Old Admin', you: true });
    vi.mocked(adminTeamApi.list).mockResolvedValue([own]);
    vi.mocked(adminTeamApi.retire).mockResolvedValue({ ...own, status: 'RETIRED' });
    const logout = vi.fn();
    const user = userEvent.setup();
    renderPage(['SUPER_ADMIN'], logout);

    await user.click(await screen.findByRole('button', { name: /Retire my account/ }));
    expect(screen.getByText('Retire your own admin account?')).toBeInTheDocument();
    expect(adminTeamApi.retire).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Retire my account' }));

    await waitFor(() => expect(adminTeamApi.retire).toHaveBeenCalledWith(own.id));
    await waitFor(() => expect(logout).toHaveBeenCalled());
  });

  it('a refused retire is reported and nobody is signed out', async () => {
    const own = member({ fullName: 'Old Admin', you: true });
    vi.mocked(adminTeamApi.list).mockResolvedValue([own]);
    vi.mocked(adminTeamApi.retire).mockRejectedValue({
      response: { data: { message: 'Another Super Admin must sign in at least once before this account can be retired' } },
    });
    const logout = vi.fn();
    const user = userEvent.setup();
    renderPage(['SUPER_ADMIN'], logout);

    await user.click(await screen.findByRole('button', { name: /Retire my account/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Retire my account' }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.stringContaining('sign in at least once')));
    expect(logout).not.toHaveBeenCalled();
  });
});
