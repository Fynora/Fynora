import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PasskeySection } from './PasskeySection';
import { adminMfaApi, passkeyApi } from '../api/endpoints';
import { addPasskey, PasskeyCancelled, passkeysSupported } from '../lib/passkeys';

vi.mock('../api/endpoints', () => ({
  adminMfaApi: { status: vi.fn() },
  passkeyApi: { list: vi.fn(), remove: vi.fn() },
}));

vi.mock('../lib/passkeys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/passkeys')>()),
  passkeysSupported: vi.fn(() => true),
  addPasskey: vi.fn(),
  suggestedPasskeyName: () => 'Chrome on Mac',
}));

const notifySuccess = vi.fn();
const notifyError = vi.fn();
vi.mock('../context/NotificationContext', () => ({
  useNotify: () => ({ success: notifySuccess, error: notifyError }),
}));

const LAPTOP = { id: 'p-1', name: 'Work laptop', createdAt: '2026-09-30T10:00:00Z', lastUsedAt: null, synced: true };
const PHONE = { id: 'p-2', name: 'Phone', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: '2026-12-20T10:00:00Z', synced: false };

function renderSection() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <PasskeySection />
    </QueryClientProvider>,
  );
}

describe('PasskeySection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(passkeysSupported).mockReturnValue(true);
    vi.mocked(adminMfaApi.status).mockResolvedValue({ enabled: true });
    vi.mocked(passkeyApi.list).mockResolvedValue([LAPTOP, PHONE]);
  });

  it('lists the passkeys with when each was added and last used', async () => {
    renderSection();
    expect(await screen.findByText('Work laptop')).toBeInTheDocument();
    expect(screen.getByText(/Added 30 Sep 2026 · Not used yet/)).toBeInTheDocument();
    expect(screen.getByText(/Added 01 Dec 2026 · Last used 20 Dec 2026/)).toBeInTheDocument();
    expect(screen.getByText('Synced')).toBeInTheDocument();
  });

  it('says so when there are none yet', async () => {
    vi.mocked(passkeyApi.list).mockResolvedValue([]);
    renderSection();
    expect(await screen.findByText('No passkeys yet.')).toBeInTheDocument();
  });

  it('adds a passkey with the password and, with two-step on, the code', async () => {
    const user = userEvent.setup();
    vi.mocked(addPasskey).mockResolvedValue({ ...PHONE, id: 'p-3' });
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add a passkey/ }));
    expect(screen.getByLabelText('Passkey name')).toHaveValue('Chrome on Mac');
    const continueButton = screen.getByRole('button', { name: 'Continue' });
    expect(continueButton).toBeDisabled();

    await user.type(screen.getByLabelText('Current password'), 'pw-fixture');
    expect(continueButton).toBeDisabled(); // the code is still missing
    await user.type(await screen.findByLabelText('Authenticator code or recovery code'), '123456');
    await user.click(continueButton);

    await waitFor(() => expect(addPasskey).toHaveBeenCalledWith('pw-fixture', '123456', 'Chrome on Mac'));
    expect(notifySuccess).toHaveBeenCalled();
    await waitFor(() => expect(passkeyApi.list).toHaveBeenCalledTimes(2));
  });

  it('asks for no code when two-step is off', async () => {
    const user = userEvent.setup();
    vi.mocked(adminMfaApi.status).mockResolvedValue({ enabled: false });
    vi.mocked(addPasskey).mockResolvedValue(PHONE);
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add a passkey/ }));
    expect(screen.queryByLabelText('Authenticator code or recovery code')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Current password'), 'pw-fixture');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(addPasskey).toHaveBeenCalledWith('pw-fixture', null, 'Chrome on Mac'));
  });

  it('tells the admin nothing was added when the browser prompt is closed', async () => {
    const user = userEvent.setup();
    vi.mocked(adminMfaApi.status).mockResolvedValue({ enabled: false });
    vi.mocked(addPasskey).mockRejectedValue(new PasskeyCancelled());
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add a passkey/ }));
    await user.type(screen.getByLabelText('Current password'), 'pw-fixture');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was added');
    expect(notifySuccess).not.toHaveBeenCalled();
  });

  it('shows the code box when the server asks for a code the status had not shown', async () => {
    const user = userEvent.setup();
    vi.mocked(adminMfaApi.status).mockResolvedValue({ enabled: false });
    vi.mocked(addPasskey)
      .mockRejectedValueOnce({ response: { data: { errorCode: 'AUTH_021', message: 'Code needed' } } })
      .mockResolvedValueOnce(PHONE);
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add a passkey/ }));
    await user.type(screen.getByLabelText('Current password'), 'pw-fixture');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('authenticator app');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await user.type(screen.getByLabelText('Authenticator code or recovery code'), '123456');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(addPasskey).toHaveBeenLastCalledWith('pw-fixture', '123456', 'Chrome on Mac'));
  });

  it("shows the server's reason when the password is wrong", async () => {
    const user = userEvent.setup();
    vi.mocked(adminMfaApi.status).mockResolvedValue({ enabled: false });
    vi.mocked(addPasskey).mockRejectedValue({ response: { data: { message: "That password isn't right." } } });
    renderSection();

    await user.click(await screen.findByRole('button', { name: /Add a passkey/ }));
    await user.type(screen.getByLabelText('Current password'), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent("That password isn't right.");
  });

  it('removes a passkey after the admin confirms', async () => {
    const user = userEvent.setup();
    vi.mocked(passkeyApi.remove).mockResolvedValue(undefined);
    renderSection();

    await user.click(await screen.findByRole('button', { name: 'Remove Work laptop' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/"Work laptop" will no longer sign in/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(passkeyApi.remove).toHaveBeenCalledWith('p-1'));
    expect(notifySuccess).toHaveBeenCalledWith('Passkey removed.');
  });

  it("says the browser can't make passkeys instead of offering the button", async () => {
    vi.mocked(passkeysSupported).mockReturnValue(false);
    renderSection();
    expect(await screen.findByText(/This browser can't make passkeys/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add a passkey/ })).not.toBeInTheDocument();
  });
});
