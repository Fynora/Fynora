import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SettingsSecurityScreen } from './SettingsSecurityScreen';
import { userApi } from '../api/endpoints';
import { ThemeProvider } from '../theme';
import { expectSkeletonNotSpinner, never } from '../test/loadingStates';

jest.mock('../api/endpoints', () => ({ userApi: { get: jest.fn(), resendEmailVerification: jest.fn() } }));
jest.mock('./settings/AppLockSection', () => ({ AppLockSection: () => null }));
jest.mock('./settings/DeviceSessionsSection', () => ({ DeviceSessionsSection: () => null }));
// ChangeEmailSheet (rendered by this screen) now imports useAuth for its "Sign in instead" nudge
// (#1645), which pulls in AuthContext -> revenueCat.ts -> the real react-native-purchases native
// module -- an ESM-only package Jest's CommonJS transform can't require, crashing this whole
// suite at import time with no test in it ever exercising the sheet. Same mock shape
// ChangeEmailSheet.test.tsx itself already uses.
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ logout: jest.fn() }) }));

const PHONE = '+919876543210'; // synthetic-ok: invented test number
const MASKED_PHONE = '+•••••••••210';

function renderScreen() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider><SettingsSecurityScreen /></ThemeProvider>
    </QueryClientProvider>
  );
  return { ...utils, queryClient };
}

test('shows the masked phone number once loaded', async () => {
  (userApi.get as jest.Mock).mockResolvedValue({
    email: 'a@example.com', fullName: 'Amy', phoneNumber: PHONE, phoneVerified: true,
    passwordChangedAt: null, signInMethod: 'PASSWORD', lowBalanceThreshold: 2000, theme: 'system',
    timezone: 'Asia/Kolkata', createdAt: '2026-01-01T00:00:00Z',
  });
  renderScreen();
  expect(await screen.findByText(MASKED_PHONE)).toBeTruthy();
});

test('shows an error message, not an infinite spinner, when the account fails to load', async () => {
  (userApi.get as jest.Mock).mockRejectedValue(new Error('network down'));
  renderScreen();
  expect(await screen.findByText("Couldn't load your settings — please try again later.")).toBeTruthy();
});

describe('SettingsSecurityScreen first load', () => {
  beforeEach(() => jest.mocked(userApi.get).mockReset());

  it('shows the security skeleton, not a spinner, on first load', () => {
    jest.mocked(userApi.get).mockReturnValue(never());
    renderScreen();
    expectSkeletonNotSpinner();
    expect(screen.getByTestId('settings-security-skeleton')).toBeTruthy();
  });

  it('after a failed first load, Try again refetches', async () => {
    jest.mocked(userApi.get).mockRejectedValueOnce(new Error('down'));
    renderScreen();
    expect(await screen.findByText(/Couldn.t load your settings/)).toBeTruthy();

    jest.mocked(userApi.get).mockReturnValueOnce(never());
    fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('settings-security-skeleton')).toBeTruthy();
  });
});

test('a failed refetch keeps showing the security settings already loaded', async () => {
  jest.mocked(userApi.get).mockReset()
    .mockResolvedValueOnce({
      email: 'a@example.com', fullName: 'Amy', phoneNumber: PHONE, phoneVerified: true,
      passwordChangedAt: null, signInMethod: 'PASSWORD', lowBalanceThreshold: 2000, theme: 'system',
      timezone: 'Asia/Kolkata', createdAt: '2026-01-01T00:00:00Z',
    } as never)
    .mockRejectedValueOnce(new Error('down'));
  const { queryClient } = renderScreen();
  await screen.findByText(MASKED_PHONE);
  await act(() => queryClient.refetchQueries({ queryKey: ['user-settings'] }));
  // React Query delivers the result on a setTimeout(0) batch; let it land before asserting.
  await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(queryClient.getQueryState(['user-settings'])?.status).toBe('error');
  expect(screen.getByText(MASKED_PHONE)).toBeTruthy();
  expect(screen.queryByText(/Couldn.t load your settings/)).toBeNull();
});

// FYN-17: the sign-up email was the only verification link; Security can send a new one.
describe('email verification', () => {
  const base = {
    email: 'a@example.com', fullName: 'Amy', phoneNumber: PHONE, phoneVerified: true,
    passwordChangedAt: null, signInMethod: 'PASSWORD', lowBalanceThreshold: 2000, theme: 'system',
    timezone: 'Asia/Kolkata', createdAt: '2026-01-01T00:00:00Z',
  };
  beforeEach(() => {
    jest.mocked(userApi.get).mockReset();
    jest.mocked(userApi.resendEmailVerification).mockReset();
  });

  it('offers to send the verification email when the email is not verified', async () => {
    jest.mocked(userApi.get).mockResolvedValue({ ...base, emailVerified: false } as never);
    jest.mocked(userApi.resendEmailVerification).mockResolvedValue({
      alreadyVerified: false, message: 'We have sent a new verification email.',
    });
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Send verification email' }));
    expect(await screen.findByText('We have sent a new verification email.')).toBeTruthy();
    expect(userApi.resendEmailVerification).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy();
  });

  // Customers cannot turn two-step sign-in on yet (CUSTOMER_MFA_ENROLLMENT_ENABLED is off).
  it('gives security alerts as the only reason to verify', async () => {
    jest.mocked(userApi.get).mockResolvedValue({ ...base, emailVerified: false } as never);
    renderScreen();
    expect(await screen.findByText('Verify your email to get security alerts by email.')).toBeTruthy();
    expect(screen.queryByText(/two-step/i)).toBeNull();
  });

  it('offers nothing when the email is verified', async () => {
    jest.mocked(userApi.get).mockResolvedValue({ ...base, emailVerified: true } as never);
    renderScreen();
    await screen.findByText(MASKED_PHONE);
    expect(screen.queryByRole('button', { name: 'Send verification email' })).toBeNull();
    expect(screen.queryByText('Not verified')).toBeNull();
  });

  it('offers nothing when an older backend does not say whether the email is verified', async () => {
    jest.mocked(userApi.get).mockResolvedValue(base as never);
    renderScreen();
    await screen.findByText(MASKED_PHONE);
    expect(screen.queryByRole('button', { name: 'Send verification email' })).toBeNull();
  });

  it('shows the server message when the hourly limit is reached', async () => {
    jest.mocked(userApi.get).mockResolvedValue({ ...base, emailVerified: false } as never);
    const limited = Object.assign(new Error('429'), {
      isAxiosError: true,
      response: { status: 429, data: { errorCode: 'AUTH_023', message: 'We have sent several verification emails already.' } },
    });
    jest.mocked(userApi.resendEmailVerification).mockRejectedValue(limited);
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Send verification email' }));
    expect(await screen.findByText('We have sent several verification emails already.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send verification email' })).toBeTruthy();
  });

  it('reloads the account when the server says the email is already verified', async () => {
    jest.mocked(userApi.get)
      .mockResolvedValueOnce({ ...base, emailVerified: false } as never)
      .mockResolvedValue({ ...base, emailVerified: true } as never);
    jest.mocked(userApi.resendEmailVerification).mockResolvedValue({
      alreadyVerified: true, message: 'Your email is already verified.',
    });
    renderScreen();
    fireEvent.press(await screen.findByRole('button', { name: 'Send verification email' }));
    expect(await screen.findByText('Your email is already verified.')).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
    expect(screen.queryByRole('button', { name: 'Send verification email' })).toBeNull();
  });
});
