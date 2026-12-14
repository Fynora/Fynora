import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Profile from './Profile';
import { userApi } from '../api/endpoints';
import type { UserSettings } from '../api/endpoints';

// Profile/Settings split: this page owns identity facts (name/email/phone/member-since) and a
// read-only security summary. Settings.test.tsx covers the settings-behavior half (preferences,
// the real Change Password action, Active Sessions, AI, Data) -- not duplicated here.
vi.mock('../api/endpoints', () => ({
  userApi: { get: vi.fn(), update: vi.fn(), resendEmailVerification: vi.fn() },
}));

function userSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  return {
    email: 'amy@example.com',
    fullName: 'Amy Santiago',
    lowBalanceThreshold: 2000,
    theme: 'system',
    timezone: 'Asia/Kolkata',
    phoneNumber: '+919876543210',
    phoneVerified: true,
    createdAt: '2026-05-01T00:00:00Z',
    passwordChangedAt: null,
    signInMethod: 'PASSWORD',
    onboardingCompleted: true, termsAcceptanceRequired: false, currentTermsVersion: '2026-10', aiProcessingConsent: true,
    ...overrides,
  };
}

function renderProfile() {
  return render(
    <MemoryRouter>
      <Profile />
    </MemoryRouter>
  );
}

describe('Profile', () => {
  beforeEach(() => {
    vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings());
    vi.mocked(userApi.update).mockReset().mockResolvedValue(userSettings());
    vi.mocked(userApi.resendEmailVerification).mockReset();
  });

  it('renders the real identity facts once loaded, showing the phone number in full in Personal Information', async () => {
    renderProfile();

    // Appears twice: once in the header card, once in the Personal Information input.
    expect((await screen.findAllByText('Amy Santiago')).length + screen.getAllByDisplayValue('Amy Santiago').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByDisplayValue('amy@example.com')).toBeInTheDocument();
    // Personal Information shows the full number in a read-only input; Security Overview also
    // shows it, but masked (same PhoneMasking convention Settings' Security section uses) --
    // both are correct, in their own sections, so this only asserts the full-number copy exists.
    expect(screen.getByDisplayValue('+919876543210')).toBeInTheDocument();
    expect(screen.getByText('+•••••••••210')).toBeInTheDocument();
  });

  it('disables Save until the name actually changes, then saves via userApi.update', async () => {
    const user = userEvent.setup();
    renderProfile();

    const nameInput = await screen.findByDisplayValue('Amy Santiago');
    const saveButton = screen.getByRole('button', { name: /save changes/i });
    expect(saveButton).toBeDisabled();

    await user.clear(nameInput);
    await user.type(nameInput, 'Rosa Diaz');
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument();
    expect(saveButton).toBeEnabled();

    await user.click(saveButton);

    await waitFor(() => expect(userApi.update).toHaveBeenCalledWith({ fullName: 'Rosa Diaz' }));
  });

  it('shows "Never changed" in the Security Overview for an account with no recorded password change', async () => {
    vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings({ passwordChangedAt: null }));
    renderProfile();

    expect(await screen.findByText(/never changed/i)).toBeInTheDocument();
  });

  it('shows a relative "Last changed" date once the account has a recorded password change', async () => {
    vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings({ passwordChangedAt: '2026-06-02T00:00:00Z' }));
    renderProfile();

    expect(await screen.findByText(/last changed/i)).toBeInTheDocument();
  });

  it('links to Settings for actually managing security, rather than duplicating the action buttons', async () => {
    renderProfile();

    await screen.findByDisplayValue('Amy Santiago');
    const link = screen.getByRole('link', { name: /manage security/i });
    expect(link).toHaveAttribute('href', '/app/settings');
    // No Change Password button here -- that action lives on Settings now.
    expect(screen.queryByRole('button', { name: /change password/i })).not.toBeInTheDocument();
  });

  it('never hardcodes a subscription plan', async () => {
    renderProfile();

    await screen.findByDisplayValue('Amy Santiago');
    expect(screen.queryByText(/^free$/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/plan/i)).not.toBeInTheDocument();
  });

  // FYN-17: the sign-up email was the only verification link; Profile can send a new one.
  describe('email verification', () => {
    const sendButton = () => screen.queryByRole('button', { name: /send verification email|send again/i });

    it('offers to send the verification email when the email is not verified', async () => {
      vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings({ emailVerified: false }));
      vi.mocked(userApi.resendEmailVerification).mockResolvedValue({
        alreadyVerified: false, message: 'We have sent a new verification email.',
      });
      const user = userEvent.setup();
      renderProfile();

      expect(await screen.findByText(/not verified\. verify it/i)).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /send verification email/i }));

      expect(userApi.resendEmailVerification).toHaveBeenCalledTimes(1);
      expect(await screen.findByRole('status')).toHaveTextContent('We have sent a new verification email.');
      expect(screen.getByRole('button', { name: /send again/i })).toBeEnabled();
    });

    // Customers cannot turn two-step sign-in on yet (CUSTOMER_MFA_ENROLLMENT_ENABLED is off).
    it('gives security alerts as the only reason to verify', async () => {
      vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings({ emailVerified: false }));
      renderProfile();
      expect(await screen.findByText('Not verified. Verify it to get security alerts.')).toBeInTheDocument();
      expect(screen.queryByText(/two-step/i)).not.toBeInTheDocument();
    });

    it('offers nothing when the email is verified', async () => {
      vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings({ emailVerified: true }));
      renderProfile();
      await screen.findByDisplayValue('amy@example.com');
      expect(sendButton()).not.toBeInTheDocument();
    });

    it('offers nothing when an older backend does not say whether the email is verified', async () => {
      renderProfile();
      await screen.findByDisplayValue('amy@example.com');
      expect(sendButton()).not.toBeInTheDocument();
    });

    it('shows the server message when the hourly limit is reached', async () => {
      vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings({ emailVerified: false }));
      vi.mocked(userApi.resendEmailVerification).mockRejectedValue({
        response: { status: 429, data: { errorCode: 'AUTH_023', message: 'We have sent several verification emails already.' } },
      });
      const user = userEvent.setup();
      renderProfile();
      await user.click(await screen.findByRole('button', { name: /send verification email/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent('We have sent several verification emails already.');
      expect(screen.getByRole('button', { name: /send verification email/i })).toBeEnabled();
    });

    it('hides the offer when the server says the email is already verified', async () => {
      vi.mocked(userApi.get).mockReset().mockResolvedValue(userSettings({ emailVerified: false }));
      vi.mocked(userApi.resendEmailVerification).mockResolvedValue({
        alreadyVerified: true, message: 'Your email is already verified.',
      });
      const user = userEvent.setup();
      renderProfile();
      await user.click(await screen.findByRole('button', { name: /send verification email/i }));

      expect(await screen.findByRole('status')).toHaveTextContent('Your email is already verified.');
      expect(sendButton()).not.toBeInTheDocument();
    });
  });
});
