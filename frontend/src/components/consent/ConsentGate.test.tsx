import { useEffect, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ConsentGate } from './ConsentGate';
import { AiFeaturesSection } from '../../pages/settings/AiFeaturesSection';
import { userApi, type UserSettings } from '../../api/endpoints';

vi.mock('../../api/endpoints', () => ({
  userApi: { get: vi.fn(), consent: vi.fn() },
  authApi: { logout: vi.fn() },
}));
// Its own file covers it; here it only has to open.
vi.mock('../DeleteAccountModal', () => ({
  DeleteAccountModal: () => <div data-testid="delete-account-modal" />,
}));
const { logout, auth } = vi.hoisted(() => ({ logout: vi.fn(), auth: { email: 'consent-gate@example.com' } }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => ({ email: auth.email, logout }) }));

function profile(overrides: Partial<UserSettings> = {}): UserSettings {
  return {
    email: 'consent-gate@example.com', fullName: 'Consent Gate', lowBalanceThreshold: 0, theme: 'system',
    timezone: 'Asia/Kolkata', phoneNumber: null, phoneVerified: true, createdAt: '2026-10-01T00:00:00Z',
    passwordChangedAt: null, signInMethod: 'GOOGLE', onboardingCompleted: true,
    termsAcceptanceRequired: false, currentTermsVersion: '2026-10', aiProcessingConsent: false,
    ...overrides,
  };
}

function renderGate() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <ConsentGate><p>The app</p></ConsentGate>
      </QueryClientProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.mocked(userApi.get).mockReset();
  vi.mocked(userApi.consent).mockReset();
  logout.mockReset();
  auth.email = 'consent-gate@example.com';
});

describe('ConsentGate', () => {
  it('shows the app once the Terms are accepted and the AI question answered', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile());
    renderGate();

    expect(await screen.findByText('The app')).toBeInTheDocument();
    expect(screen.queryByTestId('consent-notice')).not.toBeInTheDocument();
  });

  it('holds the app back while the profile loads', () => {
    vi.mocked(userApi.get).mockReturnValue(new Promise(() => {}));
    renderGate();

    expect(screen.queryByText('The app')).not.toBeInTheDocument();
  });

  /** A network failure never locks anyone out; AI stays off on the server regardless. */
  it('shows the app when the profile cannot be loaded', async () => {
    vi.mocked(userApi.get).mockRejectedValue(new Error('network down'));
    renderGate();

    expect(await screen.findByText('The app')).toBeInTheDocument();
  });

  it('asks an account with no acceptance for both, and cannot be passed without the required box', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile({ termsAcceptanceRequired: true, aiProcessingConsent: null }));
    renderGate();

    expect(await screen.findByTestId('consent-notice')).toBeInTheDocument();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/I am 18 or older and agree/)).not.toBeChecked();
    expect(screen.getByLabelText(/Use AI features/)).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /skip/i })).not.toBeInTheDocument();
  });

  it('records the acceptance of the current version and the AI answer, then lets the user through', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile({ termsAcceptanceRequired: true, aiProcessingConsent: null }));
    vi.mocked(userApi.consent).mockResolvedValue(profile({ aiProcessingConsent: true }));
    renderGate();

    fireEvent.click(await screen.findByLabelText(/I am 18 or older and agree/));
    fireEvent.click(screen.getByLabelText(/Use AI features/));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('The app')).toBeInTheDocument();
    expect(userApi.consent).toHaveBeenCalledWith({ acceptTermsVersion: '2026-10', aiProcessing: true });
  });

  /** Accepted by the old notice, never asked about AI: the AI question only, and no is an answer. */
  it('asks only the AI question when the current Terms are already accepted', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile({ termsAcceptanceRequired: false, aiProcessingConsent: null }));
    vi.mocked(userApi.consent).mockResolvedValue(profile({ aiProcessingConsent: false }));
    renderGate();

    expect(await screen.findByText('One choice about AI features')).toBeInTheDocument();
    expect(screen.queryByLabelText(/I am 18 or older and agree/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByText('The app')).toBeInTheDocument();
    expect(userApi.consent).toHaveBeenCalledWith({ aiProcessing: false });
  });

  it('asks again when the Terms version moved on', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile({ termsAcceptanceRequired: true, aiProcessingConsent: true }));
    renderGate();

    expect(await screen.findByLabelText(/I am 18 or older and agree/)).toBeInTheDocument();
    // The earlier yes to AI is kept as the starting point.
    expect(screen.getByLabelText(/Use AI features/)).toBeChecked();
  });

  it('reloads and asks again when the documents changed while the step was open', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile({ termsAcceptanceRequired: true, aiProcessingConsent: null }));
    vi.mocked(userApi.consent).mockRejectedValue({ response: { status: 409, data: { errorCode: 'PRIVACY_002' } } });
    renderGate();

    fireEvent.click(await screen.findByLabelText(/I am 18 or older and agree/));
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/has just been updated/);
    await waitFor(() => expect(userApi.get).toHaveBeenCalledTimes(2));
    expect(screen.getByLabelText(/I am 18 or older and agree/)).not.toBeChecked();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
  });

  it('keeps the step up with a retry message when saving fails', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile({ aiProcessingConsent: null }));
    vi.mocked(userApi.consent).mockRejectedValue(new Error('network down'));
    renderGate();

    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/couldn't save your choices/);
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
  });

  it('offers sign out and account deletion as the ways out', async () => {
    vi.mocked(userApi.get).mockResolvedValue(profile({ termsAcceptanceRequired: true, aiProcessingConsent: null }));
    renderGate();

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    expect(screen.getByTestId('delete-account-modal')).toBeInTheDocument();
  });
});

/**
 * The Settings switch reads the same profile query as the gate, so opening it after a failed lookup
 * asks again while the gate is watching.
 */
describe('ConsentGate once the profile could not be loaded', () => {
  const pageOpened = vi.fn();

  /** Stands for the signed-in app: the real AI features section is on it once Settings is opened. */
  function AppPage() {
    const [settings, setSettings] = useState(() => window.location.hash === '#settings');
    useEffect(() => { pageOpened(); }, []);
    return (
      <>
        <p>The app</p>
        {/* In the address, as the real page is: a page taken away and shown again is still on Settings. */}
        <button type="button" onClick={() => { window.location.hash = 'settings'; setSettings(true); }}>Open settings</button>
        {settings && <AiFeaturesSection />}
      </>
    );
  }

  interface Lookup { answer: (p: UserSettings) => Promise<void>; fail: () => Promise<void> }
  let lookups: Lookup[];

  beforeEach(() => {
    window.location.hash = '';
    pageOpened.mockReset();
    lookups = [];
    vi.mocked(userApi.get).mockImplementation(() => new Promise((resolve, reject) => {
      lookups.push({
        answer: (p) => act(async () => resolve(p)),
        fail: () => act(async () => reject(new Error('network down'))),
      });
    }));
  });

  function renderApp() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const tree = () => (
      <MemoryRouter>
        <QueryClientProvider client={client}>
          <ConsentGate><AppPage /></ConsentGate>
        </QueryClientProvider>
      </MemoryRouter>
    );
    const view = render(tree());
    return { rerender: () => view.rerender(tree()) };
  }

  async function openSettingsAfterFailedLookup() {
    renderApp();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
    await lookups[0].fail();
    fireEvent.click(await screen.findByRole('button', { name: 'Open settings' }));
    await waitFor(() => expect(lookups).toHaveLength(2));
  }

  it('keeps the app on screen while Settings asks again, and asks only once more', async () => {
    await openSettingsAfterFailedLookup();

    expect(screen.getByText('The app')).toBeInTheDocument();
    await lookups[1].fail();

    expect(await screen.findByText(/couldn't load this setting/)).toBeInTheDocument();
    expect(lookups).toHaveLength(2);
    expect(pageOpened).toHaveBeenCalledTimes(1);
  });

  it('shows the consent step when the later answer says it is needed', async () => {
    await openSettingsAfterFailedLookup();
    await lookups[1].answer(profile({ termsAcceptanceRequired: true, aiProcessingConsent: null }));

    expect(await screen.findByTestId('consent-notice')).toBeInTheDocument();
    expect(screen.queryByText('The app')).not.toBeInTheDocument();
  });

  it('holds the page again for another account', async () => {
    const { rerender } = renderApp();
    await lookups[0].fail();
    expect(await screen.findByText('The app')).toBeInTheDocument();

    auth.email = 'someone-else@example.com';
    rerender();

    expect(screen.queryByText('The app')).not.toBeInTheDocument();
    await waitFor(() => expect(lookups).toHaveLength(2));
    await lookups[1].answer(profile({ email: 'someone-else@example.com' }));
    expect(await screen.findByText('The app')).toBeInTheDocument();
  });
});
