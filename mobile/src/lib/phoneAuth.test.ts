import { Platform } from 'react-native';
import { getAuth, onAuthStateChanged, signInWithPhoneNumber, signOut } from '@react-native-firebase/auth';
import {
  PHONE_CODE_REPLACED_CODE, PHONE_SEND_TIMEOUT_CODE, PHONE_SEND_TIMEOUT_MS, confirmPhoneVerificationCode,
  phoneAuthDiagnostics, sendPhoneVerificationCode, watchForAutoVerification,
} from './phoneAuth';
import { toUserMessage } from './apiError';
import { reportHandledEvent } from './monitoring';

jest.mock('./monitoring', () => ({
  reportHandledError: jest.fn(),
  reportHandledEvent: jest.fn(),
}));

const nativeSend = signInWithPhoneNumber as jest.Mock;

describe('sendPhoneVerificationCode', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    nativeSend.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('resolves with the confirmation handle when Firebase answers in time', async () => {
    const confirmation = { confirm: jest.fn() };
    nativeSend.mockResolvedValue(confirmation);

    await expect(sendPhoneVerificationCode('+919876543210')).resolves.toBe(confirmation); // synthetic-ok: invented test number
    expect(jest.getTimerCount()).toBe(0);
  });

  it('rejects with the timeout code when Firebase never answers', async () => {
    nativeSend.mockReturnValue(new Promise(() => {}));

    const pending = sendPhoneVerificationCode('+919876543210'); // synthetic-ok: invented test number
    const assertion = expect(pending).rejects.toMatchObject({ code: PHONE_SEND_TIMEOUT_CODE });
    await jest.advanceTimersByTimeAsync(PHONE_SEND_TIMEOUT_MS);

    await assertion;
  });

  it('does not time out one millisecond before the limit', async () => {
    let resolveNative!: (v: unknown) => void;
    nativeSend.mockReturnValue(new Promise((r) => { resolveNative = r; }));

    const pending = sendPhoneVerificationCode('+919876543210'); // synthetic-ok: invented test number
    let settled = false;
    pending.then(() => { settled = true; }, () => { settled = true; });
    await jest.advanceTimersByTimeAsync(PHONE_SEND_TIMEOUT_MS - 1);
    expect(settled).toBe(false);

    resolveNative({ confirm: jest.fn() });
    await pending;
  });

  it("passes Firebase's own rejection through unchanged, not as a timeout", async () => {
    const firebaseError = Object.assign(new Error('blocked'), { code: 'auth/too-many-requests' });
    nativeSend.mockRejectedValue(firebaseError);

    await expect(sendPhoneVerificationCode('+919876543210')).rejects.toBe(firebaseError); // synthetic-ok: invented test number
    expect(jest.getTimerCount()).toBe(0);
  });

  it('ignores a late answer after it has already timed out', async () => {
    let resolveNative!: (v: unknown) => void;
    nativeSend.mockReturnValue(new Promise((r) => { resolveNative = r; }));

    const pending = sendPhoneVerificationCode('+919876543210', 1000); // synthetic-ok: invented test number
    const assertion = expect(pending).rejects.toMatchObject({ code: PHONE_SEND_TIMEOUT_CODE });
    await jest.advanceTimersByTimeAsync(1000);
    await assertion;

    resolveNative({ confirm: jest.fn() });
    await jest.advanceTimersByTimeAsync(0);
  });
});

describe('toUserMessage for the send timeout', () => {
  it('explains the wait in plain words instead of the generic fallback', () => {
    const err = Object.assign(new Error('timeout'), { code: PHONE_SEND_TIMEOUT_CODE });

    expect(toUserMessage(err, 'Could not send a verification code right now.'))
      .toBe('Sending the code is taking too long. Check your connection and try again.');
  });
});

/*
 * The diagnostics are module state that outlives each test, so every case below starts with a
 * send of its own and asserts only what that send changed -- counts are compared as deltas.
 */
describe('phoneAuthDiagnostics', () => {
  const NUMBER = '+919876543210'; // synthetic-ok: invented test number

  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    nativeSend.mockReset();
    (getAuth as jest.Mock).mockReturnValue({});
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('reports how long a send took and how long ago it finished', async () => {
    const before = phoneAuthDiagnostics().sendsThisSession as number;
    const outstandingBefore = phoneAuthDiagnostics().nativeSendsOutstanding;
    nativeSend.mockImplementation(() => new Promise((r) => setTimeout(() => r({ confirm: jest.fn() }), 4300)));

    const pending = sendPhoneVerificationCode(NUMBER);
    await jest.advanceTimersByTimeAsync(4300);
    await pending;
    await jest.advanceTimersByTimeAsync(12000);

    expect(phoneAuthDiagnostics()).toMatchObject({
      sendsThisSession: before + 1,
      nativeSendsOutstanding: outstandingBefore,
      lastSendOutcome: 'answered',
      lastSendSeconds: 4.3,
      secondsSinceLastSendEnded: 12,
      lastSendLateAnswerSeconds: null,
      confirmAttemptsSinceLastSend: 0,
    });
  });

  it('shows a send that is still running, with how long it has been going', async () => {
    const outstandingBefore = phoneAuthDiagnostics().nativeSendsOutstanding as number;
    nativeSend.mockReturnValue(new Promise(() => {}));

    const pending = sendPhoneVerificationCode(NUMBER);
    pending.catch(() => {});
    await jest.advanceTimersByTimeAsync(25000);

    expect(phoneAuthDiagnostics()).toMatchObject({
      nativeSendsOutstanding: outstandingBefore + 1,
      lastSendOutcome: 'pending',
      lastSendSeconds: 25,
      secondsSinceLastSendEnded: null,
    });

    await jest.advanceTimersByTimeAsync(PHONE_SEND_TIMEOUT_MS);
  });

  it('records a timeout, then how long Firebase really took if it answers late', async () => {
    let resolveNative!: (v: unknown) => void;
    nativeSend.mockReturnValue(new Promise((r) => { resolveNative = r; }));

    const pending = sendPhoneVerificationCode(NUMBER, 1000);
    pending.catch(() => {});
    await jest.advanceTimersByTimeAsync(1000);
    expect(phoneAuthDiagnostics()).toMatchObject({
      lastSendOutcome: 'timed-out',
      lastSendSeconds: 1,
      lastSendLateAnswerSeconds: null,
    });

    await jest.advanceTimersByTimeAsync(6500);
    resolveNative({ confirm: jest.fn() });
    await jest.advanceTimersByTimeAsync(0);

    expect(phoneAuthDiagnostics()).toMatchObject({
      lastSendOutcome: 'timed-out',
      lastSendSeconds: 1,
      lastSendLateAnswerSeconds: 7.5,
    });
  });

  it("records Firebase's own rejection as a failure", async () => {
    const outstandingBefore = phoneAuthDiagnostics().nativeSendsOutstanding;
    nativeSend.mockRejectedValue(Object.assign(new Error('blocked'), { code: 'auth/too-many-requests' }));

    await expect(sendPhoneVerificationCode(NUMBER)).rejects.toBeDefined();

    expect(phoneAuthDiagnostics()).toMatchObject({
      lastSendOutcome: 'failed',
      nativeSendsOutstanding: outstandingBefore,
    });
  });

  it('cleans up when the native call throws instead of returning a promise', async () => {
    const outstandingBefore = phoneAuthDiagnostics().nativeSendsOutstanding;
    const timersBefore = jest.getTimerCount();
    const boom = new Error('native module threw');
    nativeSend.mockImplementation(() => { throw boom; });

    await expect(sendPhoneVerificationCode(NUMBER)).rejects.toBe(boom);

    // No orphaned 90s timer, no phantom in-flight send, and the record must not flip to
    // "timed-out" later for a send that failed at once.
    expect(jest.getTimerCount()).toBe(timersBefore);
    expect(phoneAuthDiagnostics()).toMatchObject({
      lastSendOutcome: 'failed',
      nativeSendsOutstanding: outstandingBefore,
    });
    await jest.advanceTimersByTimeAsync(PHONE_SEND_TIMEOUT_MS);
    expect(phoneAuthDiagnostics().lastSendOutcome).toBe('failed');
  });

  it('counts confirm attempts against the latest send, and a resend starts the count over', async () => {
    nativeSend.mockResolvedValue({ confirm: jest.fn() });
    await sendPhoneVerificationCode(NUMBER);

    const failing = { confirm: jest.fn().mockRejectedValue(new Error('nope')) };
    await expect(confirmPhoneVerificationCode(failing as never, '111111')).rejects.toThrow('nope');
    await expect(confirmPhoneVerificationCode(failing as never, '222222')).rejects.toThrow('nope');
    expect(phoneAuthDiagnostics().confirmAttemptsSinceLastSend).toBe(2);

    await sendPhoneVerificationCode(NUMBER);
    expect(phoneAuthDiagnostics().confirmAttemptsSinceLastSend).toBe(0);
  });

  it('notes whether Firebase already held a user when the send answered', async () => {
    (getAuth as jest.Mock).mockReturnValue({ currentUser: { uid: 'abc' } });
    nativeSend.mockResolvedValue({ confirm: jest.fn() });

    await sendPhoneVerificationCode(NUMBER);

    expect(phoneAuthDiagnostics()).toMatchObject({
      firebaseUserPresentWhenSendAnswered: true,
      firebaseUserPresentNow: true,
    });

    (getAuth as jest.Mock).mockReturnValue({ currentUser: null });
    expect(phoneAuthDiagnostics().firebaseUserPresentNow).toBe(false);
  });

  it('never carries the phone number, the code, or an error message', async () => {
    nativeSend.mockRejectedValue(new Error(`could not text ${NUMBER}`));
    await expect(sendPhoneVerificationCode(NUMBER)).rejects.toBeDefined();
    const failing = { confirm: jest.fn().mockRejectedValue(new Error('bad code 424242')) };
    await expect(confirmPhoneVerificationCode(failing as never, '424242')).rejects.toBeDefined();

    const serialized = JSON.stringify(phoneAuthDiagnostics());

    expect(serialized).not.toContain(NUMBER.slice(3));
    expect(serialized).not.toContain('424242');
    expect(serialized).not.toContain('could not text');
  });

  it('survives Firebase throwing while its user is read', () => {
    (getAuth as jest.Mock).mockImplementation(() => { throw new Error('native module missing'); });

    expect(phoneAuthDiagnostics().firebaseUserPresentNow).toBeNull();
  });
});

/*
 * FYNORA-MOBILE-6: on some Android phones Firebase reads the SMS itself and signs the person in
 * before they type anything; the code they then type fails ("session expired"). react-native-
 * firebase's own phone-auth guide documents this. These cover the recovery, and -- just as
 * important -- every case where it must NOT fire.
 */
describe('confirmPhoneVerificationCode: automatic (SMS-read) verification', () => {
  const NUMBER = '+919876543210'; // synthetic-ok: invented test number
  const signOutMock = signOut as jest.Mock;
  const reportEvent = reportHandledEvent as jest.Mock;

  const sessionExpired = () =>
    Object.assign(new Error('The sms code has expired.'), { code: 'auth/session-expired' });

  /** A confirmation whose confirm() fails the way a code already used in the background does. */
  const rejectingConfirmation = (err: unknown = sessionExpired()) =>
    ({ confirm: jest.fn().mockRejectedValue(err) });

  const autoUser = (over: Record<string, unknown> = {}) => ({
    phoneNumber: NUMBER,
    getIdToken: jest.fn().mockResolvedValue('auto-id-token'),
    ...over,
  });

  /** Firebase holds no user at send time; `after` is what it holds by the time confirm() runs. */
  async function sendThenConfirm(confirmation: unknown, after: { currentUser: unknown }) {
    (getAuth as jest.Mock).mockReturnValue({ currentUser: null });
    nativeSend.mockResolvedValue(confirmation);
    const handle = await sendPhoneVerificationCode(NUMBER);
    (getAuth as jest.Mock).mockReturnValue(after);
    return confirmPhoneVerificationCode(handle, '123456');
  }

  beforeEach(() => {
    jest.useFakeTimers();
    nativeSend.mockReset();
    (getAuth as jest.Mock).mockReset();
    signOutMock.mockReset();
    signOutMock.mockResolvedValue(undefined);
    reportEvent.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('uses the auto-verified user\'s ID token when the typed code is rejected', async () => {
    const user = autoUser();

    const token = await sendThenConfirm(rejectingConfirmation(), { currentUser: user });

    expect(token).toBe('auto-id-token');
    expect(user.getIdToken).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalled();
    expect(phoneAuthDiagnostics().recoveredViaAutoVerification).toBe(true);
  });

  it('records the rescue, since nothing else would ever show that this path ran', async () => {
    await sendThenConfirm(rejectingConfirmation(), { currentUser: autoUser() });

    expect(reportEvent).toHaveBeenCalledWith(
      expect.any(String),
      'phone-auto-verification-recovered',
      expect.objectContaining({ recoveredViaAutoVerification: true })
    );
    expect(JSON.stringify(reportEvent.mock.calls)).not.toContain(NUMBER);
  });

  it('still throws the original error when Firebase holds no user (a genuinely wrong code)', async () => {
    const err = sessionExpired();

    await expect(sendThenConfirm(rejectingConfirmation(err), { currentUser: null })).rejects.toBe(err);

    expect(reportEvent).not.toHaveBeenCalled();
    expect(phoneAuthDiagnostics().recoveredViaAutoVerification).toBe(false);
  });

  it('does not accept a user whose verified number is a DIFFERENT number', async () => {
    const err = sessionExpired();
    const other = autoUser({ phoneNumber: '+910000000000' }); // synthetic-ok: invented test number

    await expect(sendThenConfirm(rejectingConfirmation(err), { currentUser: other })).rejects.toBe(err);

    expect(other.getIdToken).not.toHaveBeenCalled();
  });

  it('does not accept a user that has no verified phone number at all', async () => {
    const err = sessionExpired();
    const bare = autoUser({ phoneNumber: null });

    await expect(sendThenConfirm(rejectingConfirmation(err), { currentUser: bare })).rejects.toBe(err);

    expect(bare.getIdToken).not.toHaveBeenCalled();
  });

  it('throws the original error if the auto-verified user\'s token cannot be fetched', async () => {
    const err = sessionExpired();
    const broken = autoUser({ getIdToken: jest.fn().mockRejectedValue(new Error('offline')) });

    await expect(sendThenConfirm(rejectingConfirmation(err), { currentUser: broken })).rejects.toBe(err);
  });

  it('signs out a leftover Firebase user BEFORE starting the send, and only then may it trust a later one', async () => {
    const order: string[] = [];
    const leftover = autoUser({ phoneNumber: NUMBER });
    (getAuth as jest.Mock).mockReturnValue({ currentUser: leftover });
    signOutMock.mockImplementation(async () => { order.push('signOut'); });
    nativeSend.mockImplementation(async () => { order.push('send'); return rejectingConfirmation(); });

    await sendPhoneVerificationCode(NUMBER);

    expect(order).toEqual(['signOut', 'send']);
    expect(phoneAuthDiagnostics().startedWithNoFirebaseUser).toBe(true);
  });

  it('refuses to trust a later user when the leftover one could not be signed out', async () => {
    const err = sessionExpired();
    const stale = autoUser();
    (getAuth as jest.Mock).mockReturnValue({ currentUser: stale });
    signOutMock.mockRejectedValue(new Error('cannot sign out'));
    nativeSend.mockResolvedValue(rejectingConfirmation(err));
    const handle = await sendPhoneVerificationCode(NUMBER);

    await expect(confirmPhoneVerificationCode(handle, '123456')).rejects.toBe(err);

    expect(stale.getIdToken).not.toHaveBeenCalled();
    expect(phoneAuthDiagnostics().startedWithNoFirebaseUser).toBe(false);
  });

  it('leaves the normal path untouched when the typed code is accepted', async () => {
    const user = { getIdToken: jest.fn().mockResolvedValue('typed-id-token') };
    const confirmation = { confirm: jest.fn().mockResolvedValue({ user }) };

    const token = await sendThenConfirm(confirmation, { currentUser: null });

    expect(token).toBe('typed-id-token');
    expect(signOutMock).toHaveBeenCalled();
    expect(reportEvent).not.toHaveBeenCalled();
  });

  it('still fails a confirm that returns no user and no auto-verified user exists', async () => {
    const confirmation = { confirm: jest.fn().mockResolvedValue({ user: null }) };

    await expect(sendThenConfirm(confirmation, { currentUser: null }))
      .rejects.toThrow('did not return a user credential');
  });
});


/**
 * On Android, Firebase can read its own text message and sign the person in with nothing typed.
 * It says so only through the auth-state listener. These pin when that signed-in user may be taken
 * as proof, and that a typed code and the automatic path can never both ask Firebase.
 */
describe('watchForAutoVerification', () => {
  const NUMBER = '+919876543210'; // synthetic-ok: invented test number
  const signOutMock = signOut as jest.Mock;
  const listen = onAuthStateChanged as jest.Mock;
  const reportEvent = reportHandledEvent as jest.Mock;

  type Listener = (user: unknown) => void;
  let listeners: Listener[];
  let stops: (() => void)[];

  /** watchForAutoVerification, stopped again after the test: the helper keeps every running
   *  watcher, and one left over would look at a later test's Firebase user. */
  const watch: typeof watchForAutoVerification = (confirmation, onVerified) => {
    const stop = watchForAutoVerification(confirmation, onVerified);
    stops.push(stop);
    return stop;
  };
  let unsubscribes: jest.Mock[];
  let auth: { currentUser: unknown };

  const autoUser = (over: Record<string, unknown> = {}) => ({
    phoneNumber: NUMBER,
    getIdToken: jest.fn().mockResolvedValue('auto-id-token'),
    ...over,
  });

  /** Lets every promise that is already resolved run its continuations. */
  const flush = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };

  /** Firebase signs `user` in and tells every listener, as it does after reading the text. */
  async function firebaseSignsIn(user: unknown) {
    auth.currentUser = user;
    listeners.forEach((l) => l(user));
    await flush();
  }

  async function send(confirmation: unknown = { confirm: jest.fn() }, number = NUMBER) {
    nativeSend.mockResolvedValueOnce(confirmation);
    return sendPhoneVerificationCode(number);
  }

  beforeEach(() => {
    listeners = [];
    stops = [];
    unsubscribes = [];
    auth = { currentUser: null };
    nativeSend.mockReset();
    (getAuth as jest.Mock).mockReset();
    (getAuth as jest.Mock).mockImplementation(() => auth);
    signOutMock.mockReset();
    // The real signOut clears the user; the tests below depend on that.
    signOutMock.mockImplementation(async () => { auth.currentUser = null; });
    reportEvent.mockClear();
    listen.mockReset();
    listen.mockImplementation((_auth: unknown, listener: Listener) => {
      listeners.push(listener);
      const unsubscribe = jest.fn(() => { listeners = listeners.filter((l) => l !== listener); });
      unsubscribes.push(unsubscribe);
      return unsubscribe;
    });
  });

  afterEach(() => {
    stops.forEach((stop) => stop());
    (getAuth as jest.Mock).mockReset();
    (getAuth as jest.Mock).mockImplementation(() => ({}));
    signOutMock.mockReset();
    signOutMock.mockImplementation(async () => {});
    listen.mockReset();
    listen.mockImplementation(() => () => {});
  });

  it('tells the screen when Firebase signs the person in with the number the code went to', async () => {
    const handle = await send();
    const onVerified = jest.fn();
    watch(handle, onVerified);
    await flush();
    expect(onVerified).not.toHaveBeenCalled();

    await firebaseSignsIn(autoUser());

    expect(onVerified).toHaveBeenCalledTimes(1);
  });

  it('then hands back that proof for any code, without asking Firebase about a code', async () => {
    const confirmation = { confirm: jest.fn() };
    const handle = await send(confirmation);
    watch(handle, jest.fn());
    await firebaseSignsIn(autoUser());

    await expect(confirmPhoneVerificationCode(handle, '')).resolves.toBe('auto-id-token');
    expect(confirmation.confirm).not.toHaveBeenCalled();
  });

  it('signs Firebase out again once it has the proof', async () => {
    const handle = await send();
    watch(handle, jest.fn());

    await firebaseSignsIn(autoUser());

    expect(auth.currentUser).toBeNull();
  });

  it('records that it ran, with numbers and labels only', async () => {
    const handle = await send();
    watch(handle, jest.fn());

    await firebaseSignsIn(autoUser());

    expect(reportEvent).toHaveBeenCalledTimes(1);
    expect(reportEvent).toHaveBeenCalledWith(
      'Phone number verified without typing the code',
      'phone-auto-verification-used',
      expect.objectContaining({ verifiedWithoutTyping: true, recoveredViaAutoVerification: false })
    );
    const details = JSON.stringify(reportEvent.mock.calls[0][2]);
    expect(details).not.toContain(NUMBER);
    expect(details).not.toContain('auto-id-token');
  });

  it('takes a person Firebase verified instantly, before the watcher even started', async () => {
    // No text message at all on some phones: the user is already there when the send answers.
    nativeSend.mockImplementationOnce(async () => {
      auth.currentUser = autoUser();
      return { confirm: jest.fn() };
    });
    const handle = await sendPhoneVerificationCode(NUMBER);
    const onVerified = jest.fn();

    watch(handle, onVerified);
    // Never inside the caller's own subscribe call.
    expect(onVerified).not.toHaveBeenCalled();
    await flush();

    expect(onVerified).toHaveBeenCalledTimes(1);
  });

  it('ignores a signed-in user whose number is a different number', async () => {
    const handle = await send();
    const onVerified = jest.fn();
    watch(handle, onVerified);

    await firebaseSignsIn(autoUser({ phoneNumber: '+919876543211' })); // synthetic-ok: invented test number

    expect(onVerified).not.toHaveBeenCalled();
  });

  it('ignores a signed-in user with no phone number', async () => {
    const handle = await send();
    const onVerified = jest.fn();
    watch(handle, onVerified);

    await firebaseSignsIn(autoUser({ phoneNumber: null }));

    expect(onVerified).not.toHaveBeenCalled();
  });

  it('ignores sign-outs', async () => {
    const handle = await send();
    const onVerified = jest.fn();
    watch(handle, onVerified);

    await firebaseSignsIn(null);

    expect(onVerified).not.toHaveBeenCalled();
  });

  it('trusts nobody when a user left over from before the send could not be signed out', async () => {
    auth.currentUser = autoUser();
    signOutMock.mockRejectedValueOnce(new Error('sign out failed'));
    const handle = await send();
    const onVerified = jest.fn();

    watch(handle, onVerified);
    await flush();
    await firebaseSignsIn(autoUser());

    expect(onVerified).not.toHaveBeenCalled();
  });

  it('leaves a typed confirm alone: the user that appears during it is its own sign-in', async () => {
    let finishConfirm!: (v: unknown) => void;
    const typedUser = autoUser({ getIdToken: jest.fn().mockResolvedValue('typed-id-token') });
    const confirmation = { confirm: jest.fn(() => new Promise((r) => { finishConfirm = r; })) };
    const handle = await send(confirmation);
    const onVerified = jest.fn();
    watch(handle, onVerified);
    await flush();

    const typed = confirmPhoneVerificationCode(handle, '123456');
    await flush();
    await firebaseSignsIn(typedUser);
    finishConfirm({ user: typedUser });

    await expect(typed).resolves.toBe('typed-id-token');
    expect(onVerified).not.toHaveBeenCalled();
    expect(typedUser.getIdToken).toHaveBeenCalledTimes(1);
    expect(reportEvent).not.toHaveBeenCalled();
  });

  it('makes a typed confirm wait for a proof that is being taken, instead of failing', async () => {
    let finishToken!: (v: string) => void;
    const user = autoUser({ getIdToken: jest.fn(() => new Promise<string>((r) => { finishToken = r; })) });
    const confirmation = { confirm: jest.fn().mockRejectedValue(new Error('code already used')) };
    const handle = await send(confirmation);
    const onVerified = jest.fn();
    watch(handle, onVerified);
    await firebaseSignsIn(user);

    const typed = confirmPhoneVerificationCode(handle, '123456');
    await flush();
    finishToken('auto-id-token');

    await expect(typed).resolves.toBe('auto-id-token');
    expect(confirmation.confirm).not.toHaveBeenCalled();
    expect(onVerified).toHaveBeenCalledTimes(1);
  });

  it('tries again on the next sign-in when the proof could not be fetched', async () => {
    const handle = await send();
    const onVerified = jest.fn();
    watch(handle, onVerified);

    await firebaseSignsIn(autoUser({ getIdToken: jest.fn().mockRejectedValue(new Error('offline')) }));
    expect(onVerified).not.toHaveBeenCalled();

    await firebaseSignsIn(autoUser());
    expect(onVerified).toHaveBeenCalledTimes(1);
  });

  it('tells the screen once, however many times Firebase repeats itself', async () => {
    const handle = await send();
    const onVerified = jest.fn();
    watch(handle, onVerified);
    const user = autoUser();

    auth.currentUser = user;
    listeners.forEach((l) => { l(user); l(user); });
    await flush();
    await firebaseSignsIn(autoUser());

    expect(onVerified).toHaveBeenCalledTimes(1);
    expect(user.getIdToken).toHaveBeenCalledTimes(1);
  });

  it('stops listening, and says nothing more, once stopped', async () => {
    const handle = await send();
    const onVerified = jest.fn();
    const stop = watch(handle, onVerified);
    await flush();

    stop();
    expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
    await firebaseSignsIn(autoUser());

    expect(onVerified).not.toHaveBeenCalled();
  });

  it('keeps a proof that arrives just after the stop, for a code typed later', async () => {
    let finishToken!: (v: string) => void;
    const user = autoUser({ getIdToken: jest.fn(() => new Promise<string>((r) => { finishToken = r; })) });
    const confirmation = { confirm: jest.fn() };
    const handle = await send(confirmation);
    const onVerified = jest.fn();
    const stop = watch(handle, onVerified);
    await firebaseSignsIn(user);

    stop();
    finishToken('auto-id-token');
    await flush();

    expect(onVerified).not.toHaveBeenCalled();
    await expect(confirmPhoneVerificationCode(handle, '123456')).resolves.toBe('auto-id-token');
    expect(confirmation.confirm).not.toHaveBeenCalled();
  });

  it('tells a watcher started again on a send that was already verified without typing', async () => {
    const handle = await send();
    const stop = watch(handle, jest.fn());
    await firebaseSignsIn(autoUser());
    stop();

    const again = jest.fn();
    watch(handle, again);
    await flush();

    expect(again).toHaveBeenCalledTimes(1);
  });

  it('does not tell a new watcher after a code that was typed', async () => {
    const user = autoUser({ getIdToken: jest.fn().mockResolvedValue('typed-id-token') });
    const handle = await send({ confirm: jest.fn().mockResolvedValue({ user }) });
    await confirmPhoneVerificationCode(handle, '123456');

    const onVerified = jest.fn();
    watch(handle, onVerified);
    await flush();

    expect(onVerified).not.toHaveBeenCalled();
  });

  it('leaves a sign-in alone once a newer send has started: it belongs to that send', async () => {
    const first = await send();
    const onFirst = jest.fn();
    watch(first, onFirst);
    const second = await send();
    const onSecond = jest.fn();
    watch(second, onSecond);

    await firebaseSignsIn(autoUser());

    expect(onFirst).not.toHaveBeenCalled();
    expect(onSecond).toHaveBeenCalledTimes(1);
    await expect(confirmPhoneVerificationCode(second, '')).resolves.toBe('auto-id-token');
  });

  it('takes the sign-in for the older send when the newer send failed', async () => {
    // Resend was refused, so no watcher ever starts for it: the first text can still be read.
    const first = await send();
    const onFirst = jest.fn();
    watch(first, onFirst);
    nativeSend.mockRejectedValueOnce(Object.assign(new Error('too many'), { code: 'auth/too-many-requests' }));
    await expect(sendPhoneVerificationCode(NUMBER)).rejects.toMatchObject({ code: 'auth/too-many-requests' });

    await firebaseSignsIn(autoUser());

    expect(onFirst).toHaveBeenCalledTimes(1);
    await expect(confirmPhoneVerificationCode(first, '')).resolves.toBe('auto-id-token');
  });

  it('waits while a newer send is on its way, and takes the sign-in when that send fails', async () => {
    const first = await send();
    const onFirst = jest.fn();
    watch(first, onFirst);
    let failSend!: (e: unknown) => void;
    nativeSend.mockImplementationOnce(() => new Promise((_resolve, reject) => { failSend = reject; }));
    const second = sendPhoneVerificationCode(NUMBER);
    await flush();

    const user = autoUser();
    await firebaseSignsIn(user);
    expect(onFirst).not.toHaveBeenCalled();
    expect(user.getIdToken).not.toHaveBeenCalled();

    failSend(new Error('no'));
    await expect(second).rejects.toThrow('no');
    await flush();

    expect(onFirst).toHaveBeenCalledTimes(1);
  });

  it('takes the sign-in for the older send when the newer send timed out', async () => {
    const first = await send();
    const onFirst = jest.fn();
    watch(first, onFirst);
    nativeSend.mockImplementationOnce(() => new Promise(() => {}));
    const second = sendPhoneVerificationCode(NUMBER, 20);
    await flush();
    await firebaseSignsIn(autoUser());
    expect(onFirst).not.toHaveBeenCalled();

    await expect(second).rejects.toMatchObject({ code: PHONE_SEND_TIMEOUT_CODE });
    await flush();

    expect(onFirst).toHaveBeenCalledTimes(1);
  });

  it('tells a watcher that started while another watcher of the same send was taking the proof', async () => {
    let finishToken!: (v: string) => void;
    const user = autoUser({ getIdToken: jest.fn(() => new Promise<string>((r) => { finishToken = r; })) });
    const handle = await send();
    const stopFirst = watch(handle, jest.fn());
    await firebaseSignsIn(user);
    stopFirst();

    const again = jest.fn();
    watch(handle, again);
    await flush();
    expect(again).not.toHaveBeenCalled();

    finishToken('auto-id-token');
    await flush();

    expect(again).toHaveBeenCalledTimes(1);
    expect(user.getIdToken).toHaveBeenCalledTimes(1);
  });

  it('does nothing for a handle that did not come from a send', () => {
    const onVerified = jest.fn();

    const stop = watch({ confirm: jest.fn() } as never, onVerified);

    expect(listen).not.toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
  });

  it('survives Firebase throwing when the listener is added', async () => {
    const handle = await send();
    listen.mockImplementationOnce(() => { throw new Error('no native app'); });

    expect(() => watch(handle, jest.fn())()).not.toThrow();
  });
});

describe('confirmPhoneVerificationCode: one proof per send', () => {
  const NUMBER = '+919876543210'; // synthetic-ok: invented test number

  beforeEach(() => {
    nativeSend.mockReset();
    (getAuth as jest.Mock).mockReset();
    (getAuth as jest.Mock).mockReturnValue({ currentUser: null });
  });

  afterEach(() => {
    (getAuth as jest.Mock).mockReset();
    (getAuth as jest.Mock).mockImplementation(() => ({}));
  });

  it('hands back the same proof on a second try, since Firebase would refuse the used code', async () => {
    // The code was right, then the server could not be reached: the person taps Verify again.
    const user = { getIdToken: jest.fn().mockResolvedValue('id-token') };
    const confirmation = {
      confirm: jest.fn()
        .mockResolvedValueOnce({ user })
        .mockRejectedValue(Object.assign(new Error('expired'), { code: 'auth/session-expired' })),
    };
    nativeSend.mockResolvedValue(confirmation);
    const handle = await sendPhoneVerificationCode(NUMBER);

    await expect(confirmPhoneVerificationCode(handle, '123456')).resolves.toBe('id-token');
    await expect(confirmPhoneVerificationCode(handle, '123456')).resolves.toBe('id-token');

    expect(confirmation.confirm).toHaveBeenCalledTimes(1);
  });

  it('asks Firebase again after a wrong code', async () => {
    const user = { getIdToken: jest.fn().mockResolvedValue('id-token') };
    const confirmation = {
      confirm: jest.fn()
        .mockRejectedValueOnce(Object.assign(new Error('wrong'), { code: 'auth/invalid-verification-code' }))
        .mockResolvedValue({ user }),
    };
    nativeSend.mockResolvedValue(confirmation);
    const handle = await sendPhoneVerificationCode(NUMBER);

    await expect(confirmPhoneVerificationCode(handle, '000000')).rejects.toMatchObject({
      code: 'auth/invalid-verification-code',
    });
    await expect(confirmPhoneVerificationCode(handle, '123456')).resolves.toBe('id-token');
  });

  it('never hands one send\'s proof to another send', async () => {
    const userA = { getIdToken: jest.fn().mockResolvedValue('token-a') };
    const userB = { getIdToken: jest.fn().mockResolvedValue('token-b') };
    nativeSend.mockResolvedValueOnce({ confirm: jest.fn().mockResolvedValue({ user: userA }) });
    const first = await sendPhoneVerificationCode(NUMBER);
    await confirmPhoneVerificationCode(first, '123456');
    nativeSend.mockResolvedValueOnce({ confirm: jest.fn().mockResolvedValue({ user: userB }) });
    const second = await sendPhoneVerificationCode(NUMBER);

    await expect(confirmPhoneVerificationCode(second, '654321')).resolves.toBe('token-b');
  });
});

/**
 * react-native-firebase keeps one verification id for the whole app, not one per handle: Android
 * forgets it when a new send starts, both platforms replace it when a send is answered. A code
 * typed for an older handle is then checked against the newer send, or against nothing, and
 * Firebase's answer ("wrong code", or an unnamed failure) sends the person round in circles.
 */
describe('confirmPhoneVerificationCode: a code whose send was replaced', () => {
  const NUMBER = '+919876543210'; // synthetic-ok: invented test number
  const wrongCode = () => Object.assign(new Error('wrong'), { code: 'auth/invalid-verification-code' });
  const refusing = (err: unknown = wrongCode()) => ({ confirm: jest.fn().mockRejectedValue(err) });
  let os: { restore: () => void } | null;

  const onAndroid = () => { os = jest.replaceProperty(Platform, 'OS', 'android'); };

  async function send(confirmation: unknown) {
    nativeSend.mockResolvedValueOnce(confirmation);
    return sendPhoneVerificationCode(NUMBER);
  }

  async function failedSend() {
    nativeSend.mockRejectedValueOnce(Object.assign(new Error('too many'), { code: 'auth/too-many-requests' }));
    await expect(sendPhoneVerificationCode(NUMBER)).rejects.toMatchObject({ code: 'auth/too-many-requests' });
  }

  beforeEach(() => {
    os = null;
    nativeSend.mockReset();
    (getAuth as jest.Mock).mockReset();
    (getAuth as jest.Mock).mockReturnValue({ currentUser: null });
  });

  afterEach(() => {
    os?.restore();
    (getAuth as jest.Mock).mockReset();
    (getAuth as jest.Mock).mockImplementation(() => ({}));
  });

  it('says the code can no longer be used once a newer send was answered', async () => {
    const original = wrongCode();
    const first = await send(refusing(original));
    await send(refusing());

    await expect(confirmPhoneVerificationCode(first, '123456')).rejects.toMatchObject({
      code: PHONE_CODE_REPLACED_CODE,
      cause: original,
    });
  });

  it('still asks Firebase: a code the newer send accepts goes through on the older handle', async () => {
    // Never a refusal of our own. Only the wording of Firebase's refusal changes.
    const user = { getIdToken: jest.fn().mockResolvedValue('id-token') };
    const first = await send({ confirm: jest.fn().mockResolvedValue({ user }) });
    await send(refusing());

    await expect(confirmPhoneVerificationCode(first, '123456')).resolves.toBe('id-token');
  });

  it('keeps Firebase\'s own answer for the newest send', async () => {
    await send(refusing());
    const second = await send(refusing());

    await expect(confirmPhoneVerificationCode(second, '000000')).rejects.toMatchObject({
      code: 'auth/invalid-verification-code',
    });
  });

  it('on Android, says so as soon as a newer send has started, even one that failed', async () => {
    onAndroid();
    const first = await send(refusing(new Error('Given String is empty or null')));
    await failedSend();

    await expect(confirmPhoneVerificationCode(first, '123456')).rejects.toMatchObject({
      code: PHONE_CODE_REPLACED_CODE,
    });
  });

  it('on Android, also while the newer send is still on its way', async () => {
    onAndroid();
    const first = await send(refusing(new Error('Given String is empty or null')));
    nativeSend.mockImplementationOnce(() => new Promise(() => {}));
    void sendPhoneVerificationCode(NUMBER, 60_000).catch(() => {});

    await expect(confirmPhoneVerificationCode(first, '123456')).rejects.toMatchObject({
      code: PHONE_CODE_REPLACED_CODE,
    });
  });

  it('on an iPhone, a failed newer send changes nothing: the older code can still be checked', async () => {
    const first = await send(refusing());
    await failedSend();

    await expect(confirmPhoneVerificationCode(first, '000000')).rejects.toMatchObject({
      code: 'auth/invalid-verification-code',
    });
  });

  it('never rewords a failure that says nothing about the code', async () => {
    const offline = Object.assign(new Error('offline'), { code: 'auth/network-request-failed' });
    const first = await send(refusing(offline));
    await send(refusing());

    await expect(confirmPhoneVerificationCode(first, '123456')).rejects.toBe(offline);
  });

  it('tells the person what to do', () => {
    expect(toUserMessage({ code: PHONE_CODE_REPLACED_CODE }, 'fallback')).toBe(
      'That code can no longer be used. Use the newest code we sent, or request a new one.'
    );
  });
});
