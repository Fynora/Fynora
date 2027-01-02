import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import { VerifyPhoneScreen } from './VerifyPhoneScreen';
import { phoneApi, phoneChangeApi, userApi } from '../api/endpoints';
import {
  confirmPhoneVerificationCode, sendPhoneVerificationCode, watchForAutoVerification,
} from '../lib/phoneAuth';
import { reportHandledError } from '../lib/monitoring';
import { AUTH_PHONE_ALREADY_REGISTERED } from '../api/errorCodes';
import { ThemeProvider } from '../theme';

/**
 * Covers the real production crash this screen used to have: a Google/Apple sign-up reaches this
 * screen with `phoneNumber: null` (AuthService.createOAuthUserRecord leaves it null), and the
 * unconditional sendPhoneVerificationCode(settings.phoneNumber) call crashed Firebase's Android
 * SDK with a native NullPointerException -- caught live via Sentry on a real tester's device (see
 * this screen's own doc comment on startVerification). Also covers the ordinary verify path and
 * the sendError "Change number" escape hatch, both new to this screen (ported from
 * frontend/src/pages/VerifyPhone.tsx).
 */

jest.mock('../api/endpoints', () => ({
  userApi: { get: jest.fn() },
  phoneApi: { verify: jest.fn() },
  phoneChangeApi: { start: jest.fn(), verifyOtp: jest.fn(), complete: jest.fn() },
}));

const mockDiagnostics = { sendsThisSession: 2, lastSendOutcome: 'answered' };
jest.mock('../lib/phoneAuth', () => ({
  sendPhoneVerificationCode: jest.fn(),
  confirmPhoneVerificationCode: jest.fn(),
  phoneAuthDiagnostics: jest.fn(() => mockDiagnostics),
  // Registers and returns its stop function, as the real one does; a test that wants Firebase to
  // "read the text message" calls the callback it was given.
  watchForAutoVerification: jest.fn(() => () => {}),
}));

jest.mock('../lib/monitoring', () => ({
  reportHandledError: jest.fn(),
  reportTransportFailure: jest.fn(),
  requestStartedAt: jest.fn(() => 0),
}));

/**
 * AuthScreenLayout mounts AuthAmbientBackground, whose two decorative drifts are infinite
 * `withRepeat` animations. Under Jest, Reanimated schedules each animation frame as a
 * `setTimeout(0)`. Fake timers bump that to 1ms, so the Resend tests' 30s
 * `advanceTimersByTimeAsync` fired 60,000 frame timers (measured with a registration probe). The
 * async advance yields to the real event loop after every timer. That made each of those tests
 * take ~1s on an idle machine and 7-13s under heavy CPU load, close enough to the 15s test timeout
 * that a loaded full parallel run timed out. With this mock, the same 30s advance took 3-4ms under
 * the same load. The background is purely decorative and nothing here asserts on it.
 */
jest.mock('../components/AuthAmbientBackground', () => ({ AuthAmbientBackground: () => null }));

const mockSetPhoneVerified = jest.fn();
const mockLogout = jest.fn();
jest.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    setPhoneVerified: mockSetPhoneVerified,
    logout: mockLogout,
  }),
}));

const userApiMock = userApi as jest.Mocked<typeof userApi>;
const phoneApiMock = phoneApi as jest.Mocked<typeof phoneApi>;
const phoneChangeApiMock = phoneChangeApi as jest.Mocked<typeof phoneChangeApi>;
const sendCode = sendPhoneVerificationCode as jest.MockedFunction<typeof sendPhoneVerificationCode>;
const confirmCode = confirmPhoneVerificationCode as jest.MockedFunction<typeof confirmPhoneVerificationCode>;

const PHONE = '+919876543210'; // synthetic-ok: invented, same fake sequential test number this suite's siblings use
const MASKED_PHONE = '+•••••••••210';

/** Matches what apiErrorCode() reads -- same shape LoginScreen.test.tsx's own deactivatedError()
 *  helper uses for AUTH_ACCOUNT_DEACTIVATED. */
function phoneAlreadyRegisteredError() {
  return Object.assign(new Error('Request failed'), {
    isAxiosError: true,
    response: {
      status: 409,
      data: { errorCode: AUTH_PHONE_ALREADY_REGISTERED, message: 'An account with this mobile number already exists.' },
    },
  });
}

function renderScreen() {
  return render(
    <ThemeProvider>
      <VerifyPhoneScreen />
    </ThemeProvider>
  );
}

async function settle() {
  await act(async () => {});
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('VerifyPhoneScreen -- ordinary verify flow', () => {
  it('sends a code to the account phone number on mount and verifies it', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockResolvedValue({} as never);

    renderScreen();
    await settle();

    expect(sendCode).toHaveBeenCalledWith(PHONE);
    expect(screen.getByPlaceholderText('123456')).toBeTruthy();

    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();

    expect(phoneApiMock.verify).toHaveBeenCalledWith('id-token');
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  /** Bug fix (found live): a real tester's repeated "This code has expired" reports never once
   *  showed up in Sentry, because this catch block never reported -- only the send-step handlers
   *  did. This confirm-step failure (expired code, wrong code, backend rejection) was completely
   *  invisible to monitoring the whole time. */
  it('reports a failed confirm to monitoring, not just the failed send', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockResolvedValue({} as never);
    renderScreen();
    await settle();

    confirmCode.mockRejectedValue({ code: 'auth/code-expired' });

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();

    expect(reportHandledError).toHaveBeenCalledWith({ code: 'auth/code-expired' }, 'phone-verification-confirm', mockDiagnostics);
    expect(screen.getByText('This code has expired. Request a new one.')).toBeTruthy();
  });
});

// The number can be verified in the meantime on the website or another phone. Then there is
// nothing left to do here: no new text, and no password the screen has no field for.
describe('VerifyPhoneScreen -- number already verified elsewhere', () => {
  function reauthError() {
    return Object.assign(new Error('Request failed'), {
      isAxiosError: true,
      response: { status: 403, data: { errorCode: 'AUTH_019', message: 'Enter your current password to change your phone number.' } },
    });
  }

  it('goes on without sending a text when the number is already verified', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: true } as never);
    renderScreen();
    await settle();
    expect(sendCode).not.toHaveBeenCalled();
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('goes on instead of sending another text when Resend finds it verified', async () => {
    userApiMock.get.mockResolvedValueOnce({ phoneNumber: PHONE, phoneVerified: false } as never);
    sendCode.mockResolvedValue({} as never);
    renderScreen();
    await settle();
    expect(sendCode).toHaveBeenCalledTimes(1);

    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: true } as never);
    fireEvent.press(screen.getByText(/Resend/));
    await settle();
    expect(sendCode).toHaveBeenCalledTimes(1);
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('goes on when the server refuses the code because the number was verified meanwhile', async () => {
    userApiMock.get.mockResolvedValueOnce({ phoneNumber: PHONE, phoneVerified: false } as never);
    sendCode.mockResolvedValue({} as never);
    renderScreen();
    await settle();

    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockRejectedValue(Object.assign(new Error('Request failed'), {
      isAxiosError: true, response: { status: 400, data: { message: 'Phone number is already verified' } },
    }));
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: true } as never);
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('goes on when Change number is refused because the number was verified meanwhile', async () => {
    userApiMock.get.mockResolvedValueOnce({ phoneNumber: PHONE, phoneVerified: false } as never);
    // Change number shows once the first text fails to send.
    sendCode.mockRejectedValue({ code: 'auth/network-request-failed' });
    renderScreen();
    await settle();

    phoneChangeApiMock.start.mockRejectedValue(reauthError());
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: true } as never);
    fireEvent.press(screen.getByText('Change number'));
    await settle();
    fireEvent.changeText(screen.getByPlaceholderText('XXXXXXXXXX'), '9876543211'); // synthetic-ok
    fireEvent.press(screen.getByText('Send code'));
    await settle();
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('still shows the error when the code is wrong and the number is not verified', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);
    sendCode.mockResolvedValue({} as never);
    renderScreen();
    await settle();
    confirmCode.mockRejectedValue({ code: 'auth/invalid-verification-code' });
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '000000');
    await settle();
    expect(mockSetPhoneVerified).not.toHaveBeenCalled();
    expect(screen.getByText('That code is incorrect. Check it and try again.')).toBeTruthy();
  });
});

// The same two gaps the web page had (fixed there in #2900 and #2904).
describe('VerifyPhoneScreen -- ways out of the code screen', () => {
  it('offers Change number after a text was sent, for a number mistyped at sign-up', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);
    sendCode.mockResolvedValue({} as never);
    renderScreen();
    await settle();
    fireEvent.press(screen.getByText('Change number'));
    await settle();
    expect(screen.getByText('Change your number')).toBeTruthy();
  });

  // Half an hour after signing in, the server answers a change with "sign out and sign in again".
  it('offers Sign out beside Back on the change-number step', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);
    sendCode.mockResolvedValue({} as never);
    renderScreen();
    await settle();
    fireEvent.press(screen.getByText('Change number'));
    await settle();
    expect(screen.getByText('Back')).toBeTruthy();
    expect(screen.getByText('Sign out')).toBeTruthy();
  });
});

describe('VerifyPhoneScreen -- missing phone number (Google/Apple sign-up)', () => {
  it('never calls sendPhoneVerificationCode(null) and routes into the add-number form instead', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);

    renderScreen();
    await settle();

    // The actual regression: a null must never reach Firebase's native SDK.
    expect(sendCode).not.toHaveBeenCalled();
    expect(screen.getByText('Add your mobile number')).toBeTruthy();
    expect(
      screen.getByText("Your account doesn't have a mobile number on file yet. We'll send a code to confirm it's yours.")
    ).toBeTruthy();
    // No working `verify` state exists to go back to -- only Sign out, no "Back".
    expect(screen.queryByText('Back')).toBeNull();
  });

  it('lets the user set a number, then verify it, then lands as phoneVerified', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE } as never);
    sendCode.mockResolvedValue({} as never);

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await settle();

    expect(phoneChangeApiMock.start).toHaveBeenCalledWith(PHONE);
    expect(sendCode).toHaveBeenCalledWith(PHONE);
    expect(screen.getByText('Confirm your number')).toBeTruthy();
    // Bug fix (found live): a real tester's code kept expiring right after typing it in, then hit
    // Firebase's rate limit from retrying -- likely a resend invalidating a slow-arriving SMS's
    // code. This screen must warn about arrival delay the same way the main verify screen does,
    // so the user waits instead of resending early.
    expect(
      screen.getByText(
        `Enter the 6-digit code we sent to ${MASKED_PHONE}. This can take a minute or two to arrive — wait for it rather than resending, since a new code cancels the old one.`
      )
    ).toBeTruthy();

    confirmCode.mockResolvedValue('id-token-2');
    phoneChangeApiMock.verifyOtp.mockResolvedValue({ message: 'ok' } as never);
    phoneChangeApiMock.complete.mockResolvedValue({ message: 'ok', phoneNumber: PHONE } as never);

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
    await settle();

    expect(phoneChangeApiMock.verifyOtp).toHaveBeenCalledWith('sess-1', 'id-token-2');
    expect(phoneChangeApiMock.complete).toHaveBeenCalledWith('sess-1');
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  /** Same gap, same fix as the ordinary verify flow's identical test above -- this is the other
   *  confirm-step handler on this screen (the actual one the real tester's repeated "code
   *  expired" reports came through) and had the identical blind spot. */
  it('reports a failed confirm to monitoring, not just the failed send', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE } as never);
    sendCode.mockResolvedValue({} as never);

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await settle();

    confirmCode.mockRejectedValue({ code: 'auth/code-expired' });

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
    await settle();

    expect(reportHandledError).toHaveBeenCalledWith({ code: 'auth/code-expired' }, 'verify-phone-change-number-confirm-otp', mockDiagnostics);
    expect(screen.getByText('This code has expired. Request a new one.')).toBeTruthy();
  });

  it('reports a failed change-number send with the phone-auth diagnostics attached', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE } as never);
    const timeout = Object.assign(new Error('timeout'), { code: 'auth/phone-send-timeout' });
    sendCode.mockRejectedValue(timeout);

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await settle();

    expect(reportHandledError).toHaveBeenCalledWith(timeout, 'verify-phone-change-number-send-otp', mockDiagnostics);
  });

  /** FYNORA-MOBILE-6 (Sentry): a real tester hit "code expired" here with only one way out --
   *  "Didn't get a code? Change number", which discarded the number they'd already typed and
   *  forced re-entering all 10 digits just to get a fresh code for the SAME number. This is the
   *  new in-place Resend, matching the main verify flow's own low-friction recovery. */
  it('resends a fresh code for the same number without re-asking for it', async () => {
    // Resend shares changeResendCooldown with the initial "Send code" tap (by design -- see
    // Resend's own comment above the button), so it starts this test already mid-cooldown from
    // the send below. Fake timers fast-forward past the 30s instead of pretending it isn't there.
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });

    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE } as never);
    sendCode.mockResolvedValue({} as never);

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    confirmCode.mockRejectedValue({ code: 'auth/code-expired' });
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('This code has expired. Request a new one.')).toBeTruthy();
    expect(screen.getByText('Resend in 30s')).toBeTruthy();

    phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-2', maskedPhone: MASKED_PHONE } as never);

    await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
    fireEvent.press(screen.getByText("Didn't get a code? Resend"));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    jest.useRealTimers();

    // Same number resent, no detour through re-entering it -- still on this screen, not bounced
    // back to the number-entry form.
    expect(phoneChangeApiMock.start).toHaveBeenCalledTimes(2);
    expect(phoneChangeApiMock.start).toHaveBeenLastCalledWith(PHONE);
    expect(sendCode).toHaveBeenCalledTimes(2);
    expect(sendCode).toHaveBeenLastCalledWith(PHONE);
    expect(screen.queryByLabelText('New mobile number')).toBeNull();
    // The stale error and the stale (now-expired) typed code are both cleared for the fresh
    // attempt, not left showing against a confirmation object that's already been superseded.
    expect(screen.queryByText('This code has expired. Request a new one.')).toBeNull();
    expect(screen.getByPlaceholderText('123456').props.value).toBe('');

    confirmCode.mockResolvedValue('id-token-3');
    phoneChangeApiMock.verifyOtp.mockResolvedValue({ message: 'ok' } as never);
    phoneChangeApiMock.complete.mockResolvedValue({ message: 'ok', phoneNumber: PHONE } as never);

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '111222');
    await settle();

    // Confirms against the NEW session, not the expired one the resend replaced.
    expect(phoneChangeApiMock.verifyOtp).toHaveBeenCalledWith('sess-2', 'id-token-3');
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  /** Resend (above) calls the exact same handleStartPhoneChange as the initial "Send code" --
   *  so it can hit AUTH_PHONE_ALREADY_REGISTERED too (another account claims the number in the
   *  gap between the original start() and a resend). This screen must offer the same way out, not
   *  just the enterNewNumber form the tester already got past. */
  it('offers "Sign in instead" when a resend finds the number now taken', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });

    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE } as never);
    sendCode.mockResolvedValue({} as never);

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(screen.getByText('Confirm your number')).toBeTruthy();

    phoneChangeApiMock.start.mockRejectedValue(phoneAlreadyRegisteredError());

    await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
    fireEvent.press(screen.getByText("Didn't get a code? Resend"));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    jest.useRealTimers();

    expect(screen.getByText('An account with this mobile number already exists.')).toBeTruthy();
    fireEvent.press(screen.getByText('Sign in instead'));
    expect(mockLogout).toHaveBeenCalled();
  });

  /** Self-review gap (found before shipping): handleConfirmPhoneChange's own catch never touched
   *  changeErrorCode, so a stale AUTH_PHONE_ALREADY_REGISTERED left over from the resend race
   *  above would leave "Sign in instead" dangling under a completely unrelated confirm-step error
   *  -- a simple wrong code, not another taken number. */
  it('clears "Sign in instead" once a later confirm attempt fails for an unrelated reason', async () => {
    jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });

    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE } as never);
    sendCode.mockResolvedValue({} as never);

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    phoneChangeApiMock.start.mockRejectedValue(phoneAlreadyRegisteredError());
    await act(async () => { await jest.advanceTimersByTimeAsync(30000); });
    fireEvent.press(screen.getByText("Didn't get a code? Resend"));
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });

    jest.useRealTimers();
    expect(screen.getByText('Sign in instead')).toBeTruthy();

    // A later confirm attempt with a simply wrong code -- nothing to do with the number being
    // taken -- must not leave the earlier nudge attached to it.
    confirmCode.mockRejectedValue({ code: 'auth/invalid-verification-code' });
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '000000');
    await settle();

    expect(screen.getByText('That code is incorrect. Check it and try again.')).toBeTruthy();
    expect(screen.queryByText('Sign in instead')).toBeNull();
  });

  it('rejects an invalid local number without calling the backend', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '12345');
    fireEvent.press(screen.getByText('Send code'));
    await settle();

    expect(phoneChangeApiMock.start).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a 10-digit mobile number starting with 6, 7, 8 or 9.')).toBeTruthy();
  });

  it('does not double-submit when the keyboard "Go" fires again before the first request settles', async () => {
    // Regression: unlike a web <form>, RN's onSubmitEditing has no native protection from a
    // disabled submit button -- it fires unconditionally. Without handleStartPhoneChange's own
    // changeSubmitting guard, a second keyboard "Go" (or a fast double-tap racing the Button's
    // own disabled state) while the first request is still in flight would call
    // phoneChangeApi.start()/sendPhoneVerificationCode() a second time concurrently.
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    let resolveStart: (v: { sessionId: string; maskedPhone: string }) => void;
    phoneChangeApiMock.start.mockReturnValue(
      new Promise((resolve) => {
        resolveStart = resolve;
      }) as never
    );
    sendCode.mockResolvedValue({} as never);

    const field = screen.getByLabelText('New mobile number');
    fireEvent.changeText(field, '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent(field, 'submitEditing');
    fireEvent(field, 'submitEditing');
    await settle();

    expect(phoneChangeApiMock.start).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveStart({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE });
    });

    expect(sendCode).toHaveBeenCalledTimes(1);
  });

  it('applies the resend cooldown after a FAILED send too, not just a successful one', async () => {
    // Regression (found live): a real tester hit Firebase's own auth/too-many-requests here,
    // then kept tapping "Send code" again immediately -- because a failed attempt never applied
    // the cooldown, only a successful one did. Nothing slowed the retries down, which is exactly
    // how they re-triggered (and likely extended) Firebase's own rate limit.
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    phoneChangeApiMock.start.mockRejectedValue(new Error('auth/too-many-requests'));

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await settle();

    expect(screen.getByText('Send code in 30s')).toBeTruthy();
    expect(screen.queryByText('Send code')).toBeNull();
  });

  /** FYNORA-MOBILE-7 (Sentry): a real tester -- signed in with Google, no phone number on file
   *  yet -- typed a number that already belongs to a DIFFERENT account, almost certainly their
   *  own from before. The backend's rejection alone was a dead end for them; offer the actual
   *  fix directly instead of leaving them to retype numbers hoping one works. */
  it('offers "Sign in instead" when the number already belongs to another account', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    phoneChangeApiMock.start.mockRejectedValue(phoneAlreadyRegisteredError());

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await settle();

    expect(screen.getByText('An account with this mobile number already exists.')).toBeTruthy();
    fireEvent.press(screen.getByText('Sign in instead'));
    expect(mockLogout).toHaveBeenCalled();
  });

  /** The same offer must not appear for an ordinary rejection (e.g. an invalid number, or a
   *  genuine Firebase send failure) -- only this one specific, known-actionable cause. */
  it('does not offer "Sign in instead" for an unrelated send failure', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
    renderScreen();
    await settle();

    phoneChangeApiMock.start.mockRejectedValue(new Error('auth/too-many-requests'));

    fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
    fireEvent.press(screen.getByText('Send code'));
    await settle();

    expect(screen.queryByText('Sign in instead')).toBeNull();
  });
});

describe('VerifyPhoneScreen -- send failure escape hatch', () => {
  it('offers Change number / Sign out when the send itself fails, and reports it', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockRejectedValue(new Error('boom'));

    renderScreen();
    await settle();

    expect(reportHandledError).toHaveBeenCalledWith(expect.any(Error), 'phone-verification-send', mockDiagnostics);
    expect(screen.getByText('Change number')).toBeTruthy();

    fireEvent.press(screen.getByText('Change number'));
    await waitFor(() => expect(screen.getByText('Change your number')).toBeTruthy());
    // Reached via the escape hatch, not the missing-number path -- a working `verify` state
    // exists to return to.
    expect(screen.getByText('Back')).toBeTruthy();
  });

  /** A tester's Android phone sat on "Sending a verification code..." for over two minutes: the
   *  native send never answered and nothing bounded the wait. phoneAuth now rejects with this code
   *  after its own timeout; the screen must turn that into a message and a way out, not the
   *  generic fallback and not a stuck spinner. */
  it('shows a plain "taking too long" message when the send times out, and still offers a way out', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockRejectedValue(Object.assign(new Error('timeout'), { code: 'auth/phone-send-timeout' }));

    renderScreen();
    await settle();

    expect(screen.getByText('Sending the code is taking too long. Check your connection and try again.')).toBeTruthy();
    expect(screen.queryByText('Could not send a verification code right now.')).toBeNull();
    expect(reportHandledError).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'auth/phone-send-timeout' }),
      'phone-verification-send',
      mockDiagnostics
    );
    expect(screen.getByText('Change number')).toBeTruthy();
  });
});

/**
 * The person should not have to copy a code out of a text message. Three things make that true:
 * the keyboard is already open when the text arrives (an iPhone offers the code above the keyboard
 * and nowhere else), six digits in the field are verified without a Verify tap, and on Android,
 * where Firebase can read its own text message, the screen goes on with nothing typed at all.
 */
describe('VerifyPhoneScreen -- the code without typing it', () => {
  const watch = watchForAutoVerification as jest.MockedFunction<typeof watchForAutoVerification>;
  // React Native's Jest stand-in for TextInput shares one mock focus() across every field.
  const focus = (TextInput as unknown as { prototype: { focus: jest.Mock } }).prototype.focus;

  /** The screen with a code already sent, and the handle that send resolved with. `stop` is what
   *  the watcher for that send hands back, for tests that need to see it called. */
  async function renderWithCodeSent(stop: () => void = () => {}) {
    const confirmation = { confirm: jest.fn() };
    watch.mockReturnValueOnce(stop);
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockResolvedValue(confirmation as never);
    renderScreen();
    await settle();
    return confirmation;
  }

  /** Does what Firebase does when it has read the text message: tells the latest watcher. */
  async function firebaseReadsTheTextMessage() {
    const onVerified = watch.mock.calls[watch.mock.calls.length - 1][1];
    await act(async () => { onVerified(); });
  }

  it('opens the keyboard on the code field once a code has been sent, and not before', async () => {
    let resolveSend!: (v: unknown) => void;
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockReturnValue(new Promise((r) => { resolveSend = r; }) as never);
    renderScreen();
    await settle();
    expect(focus).not.toHaveBeenCalled();

    await act(async () => { resolveSend({}); });

    expect(focus).toHaveBeenCalledTimes(1);
  });

  it('does not open the keyboard when the send failed', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockRejectedValue(new Error('no'));
    renderScreen();
    await settle();

    expect(focus).not.toHaveBeenCalled();
  });

  it('verifies as soon as six digits are in the field, with no Verify tap', async () => {
    const confirmation = await renderWithCodeSent();
    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();

    expect(confirmCode).toHaveBeenCalledTimes(1);
    expect(confirmCode).toHaveBeenCalledWith(confirmation, '123456');
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('does nothing at five digits', async () => {
    await renderWithCodeSent();

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '12345');
    await settle();

    expect(confirmCode).not.toHaveBeenCalled();
  });

  it('does not send a half-typed code when the keyboard\'s Go key is pressed', async () => {
    await renderWithCodeSent();

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123');
    fireEvent(screen.getByPlaceholderText('123456'), 'submitEditing');
    await settle();

    expect(confirmCode).not.toHaveBeenCalled();
  });

  it('sends the same six digits again when the keyboard\'s Go key is pressed after a failure', async () => {
    await renderWithCodeSent();
    confirmCode.mockRejectedValueOnce(new Error('offline'));
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();

    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);
    fireEvent(screen.getByPlaceholderText('123456'), 'submitEditing');
    await settle();

    expect(confirmCode).toHaveBeenCalledTimes(2);
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('takes the code out of a whole pasted text message', async () => {
    const confirmation = await renderWithCodeSent();
    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321 is your verification code.');
    await settle();

    expect(confirmCode).toHaveBeenCalledWith(confirmation, '654321');
  });

  it('sends the code once when the keyboard reports the same six digits twice', async () => {
    await renderWithCodeSent();
    confirmCode.mockReturnValue(new Promise(() => {}) as never);

    // Both in one act, so no redraw happens in between: the second call sees the same state.
    await act(async () => {
      fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
      fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    });

    expect(confirmCode).toHaveBeenCalledTimes(1);
  });

  it('sends a corrected code after a wrong one was refused', async () => {
    const confirmation = await renderWithCodeSent();
    confirmCode.mockRejectedValueOnce(new Error('bad code'));
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '111111');
    await settle();
    expect(screen.getByText("We couldn't verify the code. Please try again.")).toBeTruthy();

    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '11111');
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '111112');
    await settle();

    expect(confirmCode).toHaveBeenCalledTimes(2);
    expect(confirmCode).toHaveBeenLastCalledWith(confirmation, '111112');
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('lets the same code be sent again after a resend', async () => {
    await renderWithCodeSent();
    confirmCode.mockRejectedValueOnce(new Error('expired'));
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();

    fireEvent.press(screen.getByText("Didn't get a code? Resend"));
    await settle();
    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();

    expect(confirmCode).toHaveBeenCalledTimes(2);
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('watches the send for Firebase reading the text message itself', async () => {
    const confirmation = await renderWithCodeSent();

    expect(watch).toHaveBeenCalledTimes(1);
    expect(watch.mock.calls[0][0]).toBe(confirmation);
  });

  it('does not watch before a code has been sent', async () => {
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockReturnValue(new Promise(() => {}) as never);
    renderScreen();
    await settle();

    expect(watch).not.toHaveBeenCalled();
  });

  it('goes on with nothing typed when Firebase has read the text message', async () => {
    const confirmation = await renderWithCodeSent();
    confirmCode.mockResolvedValue('auto-id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);

    await firebaseReadsTheTextMessage();

    expect(confirmCode).toHaveBeenCalledTimes(1);
    expect(confirmCode.mock.calls[0][0]).toBe(confirmation);
    expect(phoneApiMock.verify).toHaveBeenCalledWith('auto-id-token');
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('says the code was read, and offers another try, when the server cannot be reached', async () => {
    await renderWithCodeSent();
    confirmCode.mockResolvedValue('auto-id-token');
    phoneApiMock.verify.mockRejectedValueOnce(new Error('offline'));
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);

    await firebaseReadsTheTextMessage();

    expect(screen.getByText(`We confirmed ${MASKED_PHONE} automatically. Nothing to type.`)).toBeTruthy();
    expect(screen.getByText("We couldn't verify the code. Please try again.")).toBeTruthy();
    expect(mockSetPhoneVerified).not.toHaveBeenCalled();

    // The field is empty, and the Verify button must still work: there is no code to type.
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);
    fireEvent.press(screen.getByText('Verify'));
    await settle();

    expect(phoneApiMock.verify).toHaveBeenCalledTimes(2);
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('does not start a second check when Firebase reads the text while a typed code is being checked', async () => {
    await renderWithCodeSent();
    let resolveConfirm!: (v: string) => void;
    confirmCode.mockReturnValue(new Promise<string>((r) => { resolveConfirm = r; }));
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);
    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();

    await firebaseReadsTheTextMessage();
    expect(confirmCode).toHaveBeenCalledTimes(1);

    await act(async () => { resolveConfirm('id-token'); });
    expect(phoneApiMock.verify).toHaveBeenCalledTimes(1);
    expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
  });

  it('goes back to asking for a code after a resend', async () => {
    const stopFirst = jest.fn();
    await renderWithCodeSent(stopFirst);
    confirmCode.mockResolvedValue('auto-id-token');
    phoneApiMock.verify.mockRejectedValue(new Error('offline'));
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);
    await firebaseReadsTheTextMessage();

    const second = { confirm: jest.fn() };
    sendCode.mockResolvedValue(second as never);
    fireEvent.press(screen.getByText("Didn't get a code? Resend"));
    await settle();

    expect(
      screen.getByText(`Enter the 6-digit code we sent to ${MASKED_PHONE}. This can take a minute or two to arrive.`)
    ).toBeTruthy();
    // The new send gets its own watcher, and the old one was stopped.
    expect(watch).toHaveBeenCalledTimes(2);
    expect(watch.mock.calls[1][0]).toBe(second);
    expect(stopFirst).toHaveBeenCalledTimes(1);
  });

  it('does not carry "nothing to type" over to a later send', async () => {
    await renderWithCodeSent();
    confirmCode.mockResolvedValue('auto-id-token');
    phoneApiMock.verify.mockRejectedValue(new Error('offline'));
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE, phoneVerified: false } as never);
    await firebaseReadsTheTextMessage();
    const reportFromFirstSend = watch.mock.calls[0][1];

    sendCode.mockResolvedValue({ confirm: jest.fn() } as never);
    fireEvent.press(screen.getByText("Didn't get a code? Resend"));
    await settle();
    confirmCode.mockClear();

    // A late report about the first send must not mark the second one as confirmed, and must not
    // ask Firebase about an empty code on the second one.
    await act(async () => { reportFromFirstSend(); });

    expect(confirmCode).not.toHaveBeenCalled();
    expect(
      screen.getByText(`Enter the 6-digit code we sent to ${MASKED_PHONE}. This can take a minute or two to arrive.`)
    ).toBeTruthy();
    // With no code typed for the second send there is nothing for Verify to send.
    fireEvent.press(screen.getByText('Verify'));
    await settle();
    expect(confirmCode).not.toHaveBeenCalled();
  });

  it('does not check six digits by itself while another code is being sent', async () => {
    const first = await renderWithCodeSent();
    let resolveSend!: (v: unknown) => void;
    sendCode.mockReturnValue(new Promise((r) => { resolveSend = r; }) as never);
    fireEvent.press(screen.getByText("Didn't get a code? Resend"));
    await settle();

    fireEvent.changeText(screen.getByPlaceholderText('123456'), '123456');
    await settle();
    expect(confirmCode).not.toHaveBeenCalled();

    // The digits stay, and the person can still send them with Verify.
    confirmCode.mockResolvedValue('id-token');
    phoneApiMock.verify.mockResolvedValue({ message: 'ok' } as never);
    fireEvent.press(screen.getByText('Verify'));
    await settle();
    expect(confirmCode).toHaveBeenCalledTimes(1);
    expect(confirmCode).toHaveBeenCalledWith(first, '123456');

    await act(async () => { resolveSend({ confirm: jest.fn() }); });
  });

  it('stops watching when the person leaves to change the number', async () => {
    const stop = jest.fn();
    await renderWithCodeSent(stop);

    fireEvent.press(screen.getByText('Change number'));
    await settle();

    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('stops watching when the screen goes away', async () => {
    const stop = jest.fn();
    watch.mockReturnValueOnce(stop);
    userApiMock.get.mockResolvedValue({ phoneNumber: PHONE } as never);
    sendCode.mockResolvedValue({} as never);
    const view = renderScreen();
    await settle();

    view.unmount();

    expect(stop).toHaveBeenCalledTimes(1);
  });

  describe('on the new-number step', () => {
    async function renderWithNewNumberCodeSent() {
      const confirmation = { confirm: jest.fn() };
      userApiMock.get.mockResolvedValue({ phoneNumber: null } as never);
      renderScreen();
      await settle();
      phoneChangeApiMock.start.mockResolvedValue({ sessionId: 'sess-1', maskedPhone: MASKED_PHONE } as never);
      sendCode.mockResolvedValue(confirmation as never);
      fireEvent.changeText(screen.getByLabelText('New mobile number'), '9876543210'); // synthetic-ok: local digits of PHONE above
      fireEvent.press(screen.getByText('Send code'));
      await settle();
      return confirmation;
    }

    it('opens the keyboard with the code field', async () => {
      await renderWithNewNumberCodeSent();

      expect(screen.getByPlaceholderText('123456').props.autoFocus).toBe(true);
    });

    it('confirms as soon as six digits are in the field', async () => {
      const confirmation = await renderWithNewNumberCodeSent();
      confirmCode.mockResolvedValue('id-token-2');
      phoneChangeApiMock.verifyOtp.mockResolvedValue({ message: 'ok' } as never);
      phoneChangeApiMock.complete.mockResolvedValue({ message: 'ok', phoneNumber: PHONE } as never);

      fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
      await settle();

      expect(confirmCode).toHaveBeenCalledTimes(1);
      expect(confirmCode).toHaveBeenCalledWith(confirmation, '654321');
      expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
    });

    it('does not send a half-typed code when the keyboard\'s Go key is pressed', async () => {
      await renderWithNewNumberCodeSent();

      fireEvent.changeText(screen.getByPlaceholderText('123456'), '654');
      fireEvent(screen.getByPlaceholderText('123456'), 'submitEditing');
      await settle();

      expect(confirmCode).not.toHaveBeenCalled();
    });

    it('sends the code once when the keyboard reports the same six digits twice', async () => {
      await renderWithNewNumberCodeSent();
      confirmCode.mockReturnValue(new Promise(() => {}) as never);

      await act(async () => {
        fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
        fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
      });

      expect(confirmCode).toHaveBeenCalledTimes(1);
    });

    it('goes on with nothing typed when Firebase has read the text message', async () => {
      const confirmation = await renderWithNewNumberCodeSent();
      expect(watch).toHaveBeenCalledTimes(1);
      expect(watch.mock.calls[0][0]).toBe(confirmation);
      confirmCode.mockResolvedValue('auto-id-token');
      phoneChangeApiMock.verifyOtp.mockResolvedValue({ message: 'ok' } as never);
      phoneChangeApiMock.complete.mockResolvedValue({ message: 'ok', phoneNumber: PHONE } as never);

      await firebaseReadsTheTextMessage();

      expect(phoneChangeApiMock.verifyOtp).toHaveBeenCalledWith('sess-1', 'auto-id-token');
      expect(phoneChangeApiMock.complete).toHaveBeenCalledWith('sess-1');
      expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
    });

    it('does not send an accepted proof again when only the last step failed', async () => {
      await renderWithNewNumberCodeSent();
      confirmCode.mockResolvedValue('id-token-2');
      phoneChangeApiMock.verifyOtp.mockResolvedValue({ message: 'ok' } as never);
      phoneChangeApiMock.complete.mockRejectedValueOnce(new Error('offline'));
      fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
      await settle();
      expect(mockSetPhoneVerified).not.toHaveBeenCalled();

      phoneChangeApiMock.complete.mockResolvedValue({ message: 'ok', phoneNumber: PHONE } as never);
      fireEvent.press(screen.getByText('Confirm number'));
      await settle();

      // The server accepts a proof once: a second verifyOtp would be refused as already done.
      expect(phoneChangeApiMock.verifyOtp).toHaveBeenCalledTimes(1);
      expect(phoneChangeApiMock.complete).toHaveBeenCalledTimes(2);
      expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
    });

    it('finishes when the first try was accepted but its answer never came back', async () => {
      await renderWithNewNumberCodeSent();
      confirmCode.mockResolvedValue('id-token-2');
      phoneChangeApiMock.verifyOtp.mockRejectedValueOnce(new Error('offline'));
      fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
      await settle();
      expect(phoneChangeApiMock.complete).not.toHaveBeenCalled();

      // What the server answers to a proof it already accepted.
      phoneChangeApiMock.verifyOtp.mockRejectedValueOnce(new Error('This step is already done or has expired.'));
      phoneChangeApiMock.complete.mockResolvedValue({ message: 'ok', phoneNumber: PHONE } as never);
      fireEvent.press(screen.getByText('Confirm number'));
      await settle();

      expect(phoneChangeApiMock.complete).toHaveBeenCalledWith('sess-1');
      expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
    });

    it('shows the refusal of the proof when a second try is refused and was never accepted', async () => {
      await renderWithNewNumberCodeSent();
      confirmCode.mockResolvedValue('id-token-2');
      phoneChangeApiMock.verifyOtp.mockRejectedValue(
        Object.assign(new Error('refused'), { isAxiosError: true, response: { status: 400, data: { message: 'The proof was refused.' } } })
      );
      phoneChangeApiMock.complete.mockRejectedValue(
        Object.assign(new Error('not yet'), { isAxiosError: true, response: { status: 400, data: { message: 'Verify the code first.' } } })
      );
      fireEvent.changeText(screen.getByPlaceholderText('123456'), '654321');
      await settle();
      expect(phoneChangeApiMock.complete).not.toHaveBeenCalled();

      fireEvent.press(screen.getByText('Confirm number'));
      await settle();

      expect(screen.getByText('The proof was refused.')).toBeTruthy();
      expect(screen.queryByText('Verify the code first.')).toBeNull();
      expect(mockSetPhoneVerified).not.toHaveBeenCalled();
    });

    it('says the code was read, and offers another try, when the server cannot be reached', async () => {
      await renderWithNewNumberCodeSent();
      confirmCode.mockResolvedValue('auto-id-token');
      phoneChangeApiMock.verifyOtp.mockRejectedValueOnce(new Error('offline'));

      await firebaseReadsTheTextMessage();

      expect(screen.getByText(`We confirmed ${MASKED_PHONE} automatically. Nothing to type.`)).toBeTruthy();
      expect(mockSetPhoneVerified).not.toHaveBeenCalled();

      phoneChangeApiMock.verifyOtp.mockResolvedValue({ message: 'ok' } as never);
      phoneChangeApiMock.complete.mockResolvedValue({ message: 'ok', phoneNumber: PHONE } as never);
      fireEvent.press(screen.getByText('Confirm number'));
      await settle();

      expect(mockSetPhoneVerified).toHaveBeenCalledWith(true);
    });
  });
});
