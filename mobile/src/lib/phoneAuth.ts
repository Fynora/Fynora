import { Platform } from 'react-native';
import { getAuth, onAuthStateChanged, signInWithPhoneNumber, signOut } from '@react-native-firebase/auth';
import { reportHandledEvent } from './monitoring';

// @react-native-firebase/auth doesn't re-export ConfirmationResult from its package root (it
// lives in an internal ./types/auth module with no public subpath export), so this derives the
// type from signInWithPhoneNumber's own return type instead of reaching into node_modules
// internals -- it stays correct automatically if the package's shape changes.
export type PhoneConfirmation = Awaited<ReturnType<typeof signInWithPhoneNumber>>;

/**
 * Native counterpart to the web app's frontend/src/lib/phoneAuth.ts. Same two-function contract,
 * same "Firebase is transactional, Finora's own JWT is the real session" model: the ID token is
 * extracted and Firebase is signed out immediately, so nothing lingers in Firebase's client-side
 * auth state.
 *
 * The one real difference from web: no reCAPTCHA. The web SDK requires an invisible-reCAPTCHA
 * verifier anchored to a DOM element (hence that file's getRecaptchaVerifier/resetPhoneVerification
 * lifecycle and VerifyPhone.tsx's <div id=...>); @react-native-firebase/auth performs app
 * verification natively instead -- silent APNs push on iOS, Play Integrity on Android -- so there
 * is no verifier to create, pass, or tear down. That also means no resetPhoneVerification()
 * equivalent is needed here.
 *
 * Note this uses the modular API (getAuth()/signInWithPhoneNumber(auth, ...)), not the deprecated
 * namespaced auth().signInWithPhoneNumber() form.
 */

/** Not a code Firebase ever produces -- ours, in the same `auth/` namespace only because
 *  toUserMessage() looks up Firebase codes by that prefix. */
export const PHONE_SEND_TIMEOUT_CODE = 'auth/phone-send-timeout';

/** A healthy send resolves in a few seconds. A tester's Android phone sat on "Sending…" for over
 *  two minutes with no error and nothing in Sentry: the native call has no timeout of its own, so
 *  the spinner (and the disabled Resend button) waited forever.
 *
 *  Not shorter, because this promise also stays pending while a person completes Firebase's
 *  reCAPTCHA fallback in a browser (Firebase's Android docs: used when Play Integrity cannot be,
 *  e.g. no Play services or an app not installed from Play). Solving a challenge and switching
 *  back can take a while, and timing out mid-challenge would report a failure for a check that is
 *  still working. Chosen as a bound, not measured -- Sentry will now show real timings. */
export const PHONE_SEND_TIMEOUT_MS = 90_000;

/** Ours, like PHONE_SEND_TIMEOUT_CODE. The typed code was for a send the phone can no longer check,
 *  because a later send took its place (see `nativeHolds`). Firebase's own error in that case is a
 *  plain "wrong code" or an unnamed failure, and a person told only "try again" retypes a correct
 *  code for ever. */
export const PHONE_CODE_REPLACED_CODE = 'auth/phone-code-replaced';

/** Failures that say nothing about the code itself, so they are never reworded as "replaced". */
const NOT_ABOUT_THE_CODE = new Set(['auth/network-request-failed', 'auth/too-many-requests']);

type SendRecord = {
  startedAt: number;
  /** When our own promise settled (answer, Firebase error, or our timeout). */
  endedAt: number | null;
  outcome: 'pending' | 'answered' | 'failed' | 'timed-out';
  /** Set only when Firebase's native call answers AFTER we already gave up on it. */
  lateAnswerAt: number | null;
  /** Whether Firebase already held a signed-in user the moment the send answered. A user there,
   *  before the person typed anything, would mean the code was verified automatically -- or that an
   *  earlier confirm's signOut failed (it is swallowed below), so read it alongside the counts. */
  userPresentOnAnswer: boolean | null;
  confirmAttempts: number;
  /** The number this send went to. Held in memory only, never put in diagnostics or reports. */
  phoneNumber: string;
  /** True when Firebase held no signed-in user when this send began (or we signed it out first).
   *  Only then can a user that appears later be attributed to THIS send's automatic verification. */
  startedWithNoFirebaseUser: boolean;
  /** Set when a confirm failed but Firebase had already signed the person in by reading the SMS. */
  recoveredViaAutoVerification: boolean;
  /** Set when Firebase read the SMS itself and the app went on without the person typing a code. */
  verifiedWithoutTyping: boolean;
  /** The proof this send ended in, once there is one: from a typed code or from Firebase reading
   *  the SMS. Kept so that a second confirm (a retry after the server could not be reached, or a
   *  typed code racing the automatic path) gets the same proof back instead of asking Firebase
   *  again with a code it has already used up. Held in memory only, never put in diagnostics or
   *  reports. The server refuses a proof older than ten minutes, so an old one cannot be reused. */
  idToken: string | null;
  /** Running while watchForAutoVerification() is taking the automatically verified user's proof,
   *  so a confirm that fails at the same moment can wait for it instead of reporting a failure. */
  taking: Promise<void> | null;
};

// Module state, so it spans every screen that sends a code and resets with the app process. The
// counters hold numbers only. A send's record also holds its phone number and, once there is one,
// its proof; neither ever leaves this file except as the proof confirmPhoneVerificationCode()
// returns, and phoneAuthDiagnostics() reads numbers, booleans and fixed labels only.
let sendsThisSession = 0;
let nativeSendsOutstanding = 0;
let lastSend: SendRecord | null = null;
// Which send a confirmation handle came from, so a proof is only ever handed back for its own send.
const recordByConfirmation = new WeakMap<object, SendRecord>();
// Typed-code confirms running right now. Firebase signs the person in during a confirm too, and
// the watcher must not mistake that for Firebase having read the SMS itself.
let confirmsInFlight = 0;
// Which send's code the native side can check right now. react-native-firebase keeps ONE
// verification id for the whole app, not one per confirmation handle (read in its source: a field
// on the Android module, a UserDefaults key on iOS). Android forgets it the moment a new send
// starts and sets it when a send is answered; iOS replaces it only when a send is answered. So
// confirm() on an older handle is checked against the newer send, or on Android against nothing.
// Used only to word a failure (PHONE_CODE_REPLACED_CODE), never to refuse a confirm.
let nativeHolds: SendRecord | null = null;
// The check of every watcher that is running (see watchForAutoVerification), so that a send which
// fails can hand the question back to the watcher of the send before it.
const watcherChecks = new Set<() => void>();

function recheckWatchers(): void {
  void Promise.resolve().then(() => {
    for (const check of Array.from(watcherChecks)) check();
  });
}

function recordFor(confirmation: unknown): SendRecord | null {
  if (typeof confirmation !== 'object' || confirmation === null) return null;
  return recordByConfirmation.get(confirmation) ?? null;
}

function firebaseUserPresent(): boolean | null {
  try {
    return getAuth().currentUser != null;
  } catch {
    return null;
  }
}

function secondsBetween(fromMs: number, toMs: number): number {
  return Math.round((toMs - fromMs) / 100) / 10;
}

/** A snapshot of how the phone-verification sends and confirms have gone since the app started,
 *  for attaching to a Sentry report. Added because a tester's confirm failed with
 *  auth/session-expired ("the sms code has expired") and nothing recorded how long the send took,
 *  how long the person then waited, or whether they had resent -- so the failure could not be
 *  explained from Sentry alone. Only numbers, booleans and fixed labels: nothing here can carry
 *  the phone number or the code. */
export function phoneAuthDiagnostics(): Record<string, string | number | boolean | null> {
  const now = Date.now();
  const send = lastSend;
  return {
    sendsThisSession,
    nativeSendsOutstanding,
    lastSendOutcome: send ? send.outcome : 'none',
    // How long the last send took, or how long it has been running if it never finished.
    lastSendSeconds: send ? secondsBetween(send.startedAt, send.endedAt ?? now) : null,
    secondsSinceLastSendEnded: send?.endedAt != null ? secondsBetween(send.endedAt, now) : null,
    // Set only for a send that timed out and was answered later: how long Firebase really took.
    lastSendLateAnswerSeconds: send?.lateAnswerAt != null
      ? secondsBetween(send.startedAt, send.lateAnswerAt)
      : null,
    confirmAttemptsSinceLastSend: send ? send.confirmAttempts : 0,
    firebaseUserPresentNow: firebaseUserPresent(),
    firebaseUserPresentWhenSendAnswered: send ? send.userPresentOnAnswer : null,
    startedWithNoFirebaseUser: send ? send.startedWithNoFirebaseUser : null,
    recoveredViaAutoVerification: send ? send.recoveredViaAutoVerification : false,
    verifiedWithoutTyping: send ? send.verifiedWithoutTyping : false,
  };
}

/** Signs out any Firebase user left over from before this send, so that a user present LATER can
 *  only have come from this send's own automatic verification. Firebase is transactional here (the
 *  ID token is taken and Firebase signed out at once), so a lingering user is never wanted.
 *  Returns false if a lingering user could not be cleared, in which case no later user may be
 *  trusted as auto-verified. */
async function clearLeftoverFirebaseUser(): Promise<boolean> {
  try {
    const auth = getAuth();
    if (auth.currentUser == null) return true;
    await signOut(auth);
    return true;
  } catch {
    return false;
  }
}

/** Sends a verification code to phoneNumber (must be E.164, e.g. "+919876543210"). Returns
 *  Firebase's confirmation handle -- hold onto it and pass it to confirmPhoneVerificationCode()
 *  once the user types the code back in.
 *
 *  Rejects with PHONE_SEND_TIMEOUT_CODE if Firebase has not answered within timeoutMs. The native
 *  call cannot be cancelled, so it may still finish afterwards and text a code the user was told
 *  did not send; its result is dropped, and a retry issues a fresh send. */
export function sendPhoneVerificationCode(
  phoneNumber: string,
  timeoutMs: number = PHONE_SEND_TIMEOUT_MS
): Promise<PhoneConfirmation> {
  return new Promise<PhoneConfirmation>((resolve, reject) => {
    const record: SendRecord = {
      startedAt: Date.now(),
      endedAt: null,
      outcome: 'pending',
      lateAnswerAt: null,
      userPresentOnAnswer: null,
      confirmAttempts: 0,
      phoneNumber,
      startedWithNoFirebaseUser: false,
      recoveredViaAutoVerification: false,
      verifiedWithoutTyping: false,
      idToken: null,
      taking: null,
    };
    sendsThisSession += 1;
    nativeSendsOutstanding += 1;
    lastSend = record;
    if (Platform.OS === 'android') nativeHolds = null;

    const timer = setTimeout(() => {
      record.outcome = 'timed-out';
      record.endedAt = Date.now();
      recheckWatchers();
      reject(Object.assign(
        new Error(`Firebase did not answer the phone verification send within ${timeoutMs}ms.`),
        { code: PHONE_SEND_TIMEOUT_CODE }
      ));
    }, timeoutMs);
    // Async, so a synchronous throw from getAuth() or the native module becomes an ordinary
    // rejection handled below (timer cleared, counters settled) instead of escaping this executor.
    // The native call now starts after the leftover-user check resolves, i.e. a microtask tick later
    // than a direct call would, even when there is no leftover user to sign out.
    const native: Promise<PhoneConfirmation> = (async () => {
      record.startedWithNoFirebaseUser = await clearLeftoverFirebaseUser();
      return signInWithPhoneNumber(getAuth(), phoneNumber);
    })();
    native.then(
      (confirmation) => {
        clearTimeout(timer);
        nativeSendsOutstanding -= 1;
        record.userPresentOnAnswer = firebaseUserPresent();
        if (record.outcome === 'pending') {
          record.outcome = 'answered';
          record.endedAt = Date.now();
        } else {
          record.lateAnswerAt = Date.now();
        }
        // Also for an answer that came after our timeout: the native side holds it all the same.
        nativeHolds = record;
        if (typeof confirmation === 'object' && confirmation !== null) {
          recordByConfirmation.set(confirmation, record);
        }
        resolve(confirmation);
      },
      (err) => {
        clearTimeout(timer);
        nativeSendsOutstanding -= 1;
        if (record.outcome === 'pending') {
          record.outcome = 'failed';
          record.endedAt = Date.now();
        }
        recheckWatchers();
        reject(err);
      }
    );
  });
}

/** On some Android phones Firebase reads the SMS itself and signs the person in before they type
 *  anything -- react-native-firebase's own phone-auth guide says a code typed afterwards then fails
 *  "because the code was already used in the background". That matches what testers hit on two
 *  different Android models (auth/session-expired on confirm, with Firebase already holding a
 *  signed-in user); it was matched to the documentation, not reproduced on a device. When confirm()
 *  fails but Firebase holds a user whose verified number is exactly the number we sent to, that user
 *  IS the proof of possession the code would have given, so use its ID token. The backend still
 *  verifies that token and that it attests the account's own number, exactly as for a typed code.
 *
 *  Refuses (returns null) unless the leftover-user clearing at send time succeeded, so a user from
 *  an earlier session can never be mistaken for this send's automatic verification. */
async function idTokenFromAutoVerifiedUser(send: SendRecord | null): Promise<string | null> {
  if (!send || !send.startedWithNoFirebaseUser) return null;
  try {
    const user = getAuth().currentUser;
    if (!user || !user.phoneNumber || user.phoneNumber !== send.phoneNumber) return null;
    const idToken = await user.getIdToken();
    await signOut(getAuth()).catch(() => {});
    return idToken;
  } catch {
    return null;
  }
}

/** Watches for Firebase verifying this send by itself, and calls onVerified() once it has.
 *
 *  On Android, Firebase listens for its own SMS for 60 seconds (react-native-firebase's native
 *  signInWithPhoneNumber passes that timeout). When the text arrives it signs the person in without
 *  any code being typed, and says so only through the auth-state listener: the promise from the
 *  send has usually resolved long before. Some phones are verified instantly, with no SMS at all;
 *  then the user is already there when the send answers, which the check at the end covers.
 *  iOS never does this, so there the listener simply never reports a user.
 *
 *  The proof is kept on the send (see SendRecord.idToken): after onVerified(), call
 *  confirmPhoneVerificationCode() with this same confirmation and any code, and it returns that
 *  proof without asking Firebase again. The same rules as the rescue in
 *  confirmPhoneVerificationCode() decide whether a signed-in user may be trusted.
 *
 *  Returns a function that stops watching. A proof taken before the stop is still kept. */
export function watchForAutoVerification(
  confirmation: PhoneConfirmation,
  onVerified: () => void
): () => void {
  const send = recordFor(confirmation);
  if (!send) return () => {};
  let stopped = false;
  let told = false;
  let unsubscribe: () => void = () => {};

  const tell = () => {
    if (stopped || told) return;
    told = true;
    onVerified();
  };

  const check = () => {
    if (stopped) return;
    if (send.taking) {
      // Another watcher of this same send is taking the proof (the screen stopped watching and
      // started again within that moment). Look again once it is done, or this watcher would
      // never tell anyone: Firebase sends no second sign-in.
      void send.taking.then(check);
      return;
    }
    if (send.idToken !== null) {
      // Taken by an earlier watcher on this same send (the screen stopped watching and started
      // again): the person still has not typed anything, so go on for them.
      if (send.verifiedWithoutTyping) tell();
      return;
    }
    // A user that appears during a typed confirm is that confirm's own sign-in.
    if (confirmsInFlight > 0) return;
    // A user that appears while a newer send is on its way, or after it was answered, is left for
    // that send's own watcher, which looks the moment it starts. A newer send that failed or timed
    // out gets no watcher, so then this one still takes the user (the number must match this send
    // either way), and recheckWatchers() brings it back here when the newer send gives up.
    const newest = lastSend;
    if (newest !== send && newest !== null && (newest.outcome === 'pending' || newest.outcome === 'answered')) {
      return;
    }
    send.taking = (async () => {
      try {
        const idToken = await idTokenFromAutoVerifiedUser(send);
        if (idToken === null) return;
        send.idToken = idToken;
        send.verifiedWithoutTyping = true;
      } finally {
        send.taking = null;
      }
      // Not an error, so nothing else would ever record that this path ran.
      reportHandledEvent(
        'Phone number verified without typing the code',
        'phone-auto-verification-used',
        phoneAuthDiagnostics()
      );
      tell();
    })();
  };

  try {
    unsubscribe = onAuthStateChanged(getAuth(), (user) => {
      if (user) check();
    });
  } catch {
    return () => {};
  }
  watcherChecks.add(check);
  // Promise.resolve().then, so onVerified() never runs inside the caller's own subscribe call.
  void Promise.resolve().then(check);
  return () => {
    stopped = true;
    watcherChecks.delete(check);
    unsubscribe();
  };
}

/** Confirms the code against the handle from sendPhoneVerificationCode() and returns the resulting
 *  Firebase ID token -- this is what gets sent to the backend (see PhoneVerificationProvider),
 *  never the code itself. Throws (via Firebase's own error) for a wrong/expired code, unless
 *  Firebase already verified this number automatically (see idTokenFromAutoVerifiedUser). */
export async function confirmPhoneVerificationCode(
  confirmation: PhoneConfirmation,
  code: string
): Promise<string> {
  const own = recordFor(confirmation);
  const send = own ?? lastSend;
  if (send) send.confirmAttempts += 1;
  // The watcher may be part-way through taking an automatic verification of this same send. The
  // code is used up by then, so asking Firebase now could only fail: wait for the watcher instead.
  if (own?.taking) await own.taking;
  // Already proven for this send (see SendRecord.idToken).
  if (own && own.idToken !== null) return own.idToken;
  confirmsInFlight += 1;
  try {
    let user: NonNullable<Awaited<ReturnType<PhoneConfirmation['confirm']>>>['user'];
    try {
      const credential = await confirmation.confirm(code);
      if (!credential?.user) {
        throw new Error('Phone verification did not return a user credential.');
      }
      user = credential.user;
    } catch (err) {
      const recovered = await idTokenFromAutoVerifiedUser(send);
      if (recovered !== null) {
        if (send) send.recoveredViaAutoVerification = true;
        if (own) own.idToken = recovered;
        // Not an error, so nothing else would ever record that this path ran.
        reportHandledEvent(
          'Phone code confirm recovered through automatic verification',
          'phone-auto-verification-recovered',
          phoneAuthDiagnostics()
        );
        return recovered;
      }
      const code = (err as { code?: unknown } | null)?.code;
      if (own && nativeHolds !== own && !(typeof code === 'string' && NOT_ABOUT_THE_CODE.has(code))) {
        throw Object.assign(
          new Error('The typed code was for a send that a later send has replaced.'),
          { code: PHONE_CODE_REPLACED_CODE, cause: err }
        );
      }
      throw err;
    }
    const idToken = await user.getIdToken();
    await signOut(getAuth()).catch(() => {});
    if (own) own.idToken = idToken;
    return idToken;
  } finally {
    confirmsInFlight -= 1;
  }
}
