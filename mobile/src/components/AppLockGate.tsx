import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, type AppStateStatus, BackHandler, Keyboard, StyleSheet, Text, View } from 'react-native';
import { AppAlertOverlay, useAlertShowing } from './AppAlertOverlay';
import { AppBannerOverlay } from './AppBannerOverlay';
import { AppCoveredProvider, useLaunchCovering } from './AppModal';
import { Button } from './Button';
import { PinPad } from './PinPad';
import { PinSetup } from './PinSetup';
import { QuickNoteBox } from './notes/QuickNoteBox';
import { verifySession } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { ROOT_ALERT_CONTAINER } from '../lib/appAlert';
import { useMarkAppInteractive } from '../lib/observe';
import * as appLock from '../lib/appLock';
import * as noteWithoutUnlock from '../lib/noteWithoutUnlock';
import * as pinLock from '../lib/pinLock';
import { spacing, useFontsReady, useTheme } from '../theme';

/**
 * The app lock (SEC-09; PIN and biometrics since the 2026-11-10 design). A signed-in phone keeps
 * its session for up to 90 days unused, so opening the app always needs the Fynora PIN, or Face ID
 * / fingerprint if the user turned that on.
 *
 * - Just signed in, or a saved session with no PIN yet (first open after updating): PinSetup, before
 *   anything else is mounted. No skip.
 * - Cold start with a saved session: locked. One refresh (verifySession) asks the server whether the
 *   session is still alive. Ended: straight to the sign-in screen, no prompt -- the bug this
 *   replaced asked for Face ID on a session that was already over, then showed sign-in. Offline:
 *   still locked and still unlockable, because the app works on cached data.
 * - Back from the background after more than RELOCK_AFTER_MS: locked again, over the still-mounted
 *   app, so an unlock returns to the same screen with its state. Shorter trips do not lock.
 * - 5 wrong PINs, or "Forgot PIN?": signed out on this phone.
 *
 * The biometric prompt only ever fires while a session is present, and is held while the launch
 * animation plays (the system sheet would draw over it).
 *
 * One thing can be done without unlocking, and only by a person who turned it on ("Write notes without
 * unlocking", lib/noteWithoutUnlock, design 2027-01-02): when the quick-note link arrives at the lock
 * screen, a box for writing one note is drawn in place of the number pad, and Face ID is not asked
 * for. The app stays locked the whole time: nothing underneath is shown or mounted because of it, and
 * "Done" leads to the ordinary lock screen. See takeNoteLink.
 */

// Sentinel for `gate.token` -- distinct from any real token and from `null` (signed out), so the
// very first render never matches `token`.
const NEVER_CHECKED = Symbol('app-lock-never-checked');

/** How long the app may sit in the background before it locks again (design 2026-11-10). */
export const RELOCK_AFTER_MS = 60_000;

// How long after ANY authenticate() call, PIN check or share resolves to keep treating a
// foreground transition as caused by it rather than by the user leaving. On-device testing showed
// the native "app became active" notification for a dismissed Face ID sheet can arrive AFTER
// authenticateAsync()'s own promise resolved, so guarding only while a call is in flight is not
// enough. Generous on purpose: too short re-prompts in a loop; too long skips one relock check.
const REGROUND_GRACE_MS = 1500;

type Phase = 'setup' | 'locked' | 'open';
type Verify = 'pending' | 'alive' | 'offline';

export const CHECK_FAILED_MESSAGE = "We couldn't check your PIN. Please try again.";

function wrongPinMessage(triesLeft: number): string {
  if (triesLeft > 2) return 'That PIN is incorrect. Try again.';
  return `That PIN is incorrect. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`;
}

export function AppLockGate({ children }: { children: ReactNode }) {
  const { bootstrapping, token, logout } = useAuth();
  const c = useTheme();
  // PIN setup and the cold-start lock screen are up before the navigator, which is the only other
  // thing that waits for the fonts. They draw in those fonts, and on iOS a line laid out before its
  // font is registered keeps the system font for as long as it stays on screen. The launch
  // animation covers the wait, and does not leave before the fonts are in either.
  const fontsReady = useFontsReady();

  // Which token the lock decision applies to, and what it is. A stale value simply stops matching
  // `token` the moment a session ends or a new one starts, so nothing has to be reset by hand.
  const [gate, setGate] = useState<{ token: string | null | typeof NEVER_CHECKED; phase: Phase }>({
    token: NEVER_CHECKED,
    phase: 'open',
  });
  // The same decision, readable the instant it is made: a link can arrive between a lock being decided
  // and the screen being drawn, and whoever answers it must not go by the screen. moveGate is the only
  // thing that changes the decision, so the two never differ.
  const gateRef = useRef(gate);
  const moveGate = useCallback((next: { token: string; phase: Phase }) => {
    gateRef.current = next;
    setGate(next);
  }, []);
  const checked = token !== null && gate.token === token;
  const phase: Phase = checked ? gate.phase : 'open';
  const [verify, setVerify] = useState<{ token: string | null; result: Verify }>({ token: null, result: 'pending' });
  const verifyResult: Verify = verify.token === token ? verify.result : 'pending';
  const [biometricOn, setBiometricOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmForgot, setConfirmForgot] = useState(false);
  // Bumped each time a lock wants its biometric prompt; the prompt effect consumes it.
  const [promptRequest, setPromptRequest] = useState(0);
  // The box for writing a note in front of the lock, while it is up: whose session it is for, which
  // visit it is (a new visit is a new, empty box), and a number that changes when the link arrives
  // again during a visit (the box takes the keyboard again and keeps its line).
  const [noteBox, setNoteBox] = useState<{ token: string; visit: number; opening: number } | null>(null);
  const noteBoxRef = useRef(noteBox);
  const visits = useRef(0);
  // A PIN being checked right now: it may open the app a moment from now.
  const busyRef = useRef(false);

  // Which token's session has already had its app shown at least once. Until then a locked session
  // gets ONLY the lock screen -- nothing protected is mounted before the first unlock. After that
  // the lock screen goes ON TOP of the still-mounted app. Adjusted during render, keyed by token.
  const [openedToken, setOpenedToken] = useState<string | null | typeof NEVER_CHECKED>(NEVER_CHECKED);
  const opened = token !== null && openedToken === token;
  if (token !== null && checked && phase === 'open' && !opened) setOpenedToken(token);

  // The token bootstrap restored from storage, as opposed to one from a sign-in in this run of the
  // app. Only a restored session needs asking the server about: a fresh sign-in just proved it.
  const restoredTokenRef = useRef<string | null | undefined>(undefined);
  const tokenRef = useRef(token);
  const handledPromptRef = useRef(0);
  const appState = useRef(AppState.currentState);
  const backgroundAtRef = useRef<number | null>(null);
  // Set when the app leaves the foreground while a prompt, PIN check or share is already in flight:
  // that departure is what the sheet itself caused, so the matching return must not lock, however
  // long the sheet takes to dismiss.
  const selfInducedBackgroundRef = useRef(false);

  const sessionActive = !bootstrapping && token !== null;
  const locked = sessionActive && (!checked || phase !== 'open');

  useEffect(() => {
    tokenRef.current = token;
  }, [token]);

  // Mirrors the lock into appLock's shared flag -- storeReview and AuthContext's push handling,
  // outside this subtree, read it to stay out of the way while the lock or PIN setup is up.
  useEffect(() => {
    appLock.setLockedFlag(locked);
  }, [locked]);

  // The app stays mounted under the lock screen, so its navigator is still listening for Android's
  // back button: without this, back on the lock screen would pop a screen the user cannot see.
  const lockedOver = sessionActive && checked && phase === 'locked' && opened;
  useEffect(() => {
    if (!lockedOver) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      BackHandler.exitApp();
      return true;
    });
    return () => subscription.remove();
  }, [lockedOver]);

  const alertUp = useAlertShowing(ROOT_ALERT_CONTAINER);
  const launching = useLaunchCovering();

  /** Puts the note box up in front of the lock, or takes it away (null). */
  const showNoteBox = useCallback((forToken: string | null, sameVisit = false) => {
    const was = noteBoxRef.current;
    if (forToken !== null && (!sameVisit || was?.token !== forToken)) visits.current += 1;
    const next = forToken === null ? null : { token: forToken, visit: visits.current, opening: Date.now() };
    noteBoxRef.current = next;
    setNoteBox(next);
  }, []);

  /**
   * Locks `forToken`'s session and asks for the biometric prompt that goes with it. With `withNoteBox`
   * the lock comes up with the note box in front of it, and the prompt waits until the box has gone.
   */
  const lock = useCallback((forToken: string, withNoteBox = false) => {
    // The app underneath may stay mounted, so a focused input would otherwise keep the keyboard up
    // and swallow typing into a screen no one can see.
    Keyboard.dismiss();
    setError(null);
    setConfirmForgot(false);
    moveGate({ token: forToken, phase: 'locked' });
    setPromptRequest((n) => n + 1);
    // A box from an earlier lock never comes back with a later one.
    showNoteBox(withNoteBox ? forToken : null);
    // Read fresh each time: Settings can turn biometrics on or off mid-session. The two are read
    // together and acted on together, so a quick-note link that was already waiting (the one the app
    // was opened with) puts the box up in the same step that would otherwise let Face ID be asked for.
    void Promise.all([appLock.isEnabled(), noteWithoutUnlock.isOn()]).then(([on, noteOn]) => {
      if (tokenRef.current !== forToken) return;
      setBiometricOn(on);
      const g = gateRef.current;
      if (!noteOn || g.token !== forToken || g.phase !== 'locked' || noteBoxRef.current !== null) return;
      if (noteWithoutUnlock.takeWaitingNoteLink()) showNoteBox(forToken);
    });
  }, [moveGate, showNoteBox]);

  /** The box has done its work, or may not stay: the ordinary lock screen, with its Face ID prompt. */
  const closeNoteBox = useCallback(() => {
    if (noteBoxRef.current === null) return;
    showNoteBox(null);
    setPromptRequest((n) => n + 1);
  }, [showNoteBox]);

  /**
   * A quick-note link has arrived. True when the lock took it for the note box; the link is then used
   * up and opens nothing else. False leaves the link to whoever would have had it anyway.
   *
   * Taken only when all of this holds: the person turned the switch on, there is a session with its
   * PIN set, and the lock screen is up or is about to be. "About to be" is the app coming back after
   * long enough away to lock: the link can reach the app before the app is told it is in front again
   * (seen on an iPhone simulator), and it is then locked here and now, with the box, instead of opening
   * the typing screen underneath a lock that lands a moment later. Never while Face ID or a PIN check
   * is already under way: that may open the app, and the link is then better left to open the typing
   * screen inside it, as it always did.
   */
  const takeNoteLink = useCallback((): boolean => {
    const current = tokenRef.current;
    const g = gateRef.current;
    if (current === null || g.token !== current || !noteWithoutUnlock.isKnownOn()) return false;
    if (appLock.isAuthenticating() || busyRef.current) return false;
    const leftAt = backgroundAtRef.current;
    const longAway = appState.current !== 'active' && leftAt !== null && Date.now() - leftAt > RELOCK_AFTER_MS;
    if (g.phase === 'locked') {
      // Back after long enough away, with a box still up from before: a new visit, and an empty box.
      // The return that follows has then been answered already.
      if (longAway) backgroundAtRef.current = null;
      showNoteBox(current, !longAway);
      return true;
    }
    if (g.phase !== 'open' || !longAway) return false;
    // The same exceptions the return to the foreground makes before it locks (see below).
    if (selfInducedBackgroundRef.current || appLock.isSharing()
      || appLock.justFinishedAuthenticating(REGROUND_GRACE_MS) || appLock.justFinishedSharing(REGROUND_GRACE_MS)) return false;
    backgroundAtRef.current = null;
    lock(current, true);
    return true;
  }, [lock, showNoteBox]);
  useEffect(() => {
    noteWithoutUnlock.setLinkTaker(takeNoteLink);
    return () => noteWithoutUnlock.setLinkTaker(null);
  }, [takeNoteLink]);

  const tryBiometric = useCallback(async () => {
    const forToken = tokenRef.current;
    // Never for a session that is not there: the bug this replaced asked for Face ID over the
    // sign-in screen after the session had ended under the launch animation.
    if (forToken === null) return;
    setBusy(true);
    try {
      const ok = await appLock.authenticate('Unlock Fynora');
      if (ok && tokenRef.current === forToken) {
        await pinLock.resetFailures();
        setError(null);
        moveGate({ token: forToken, phase: 'open' });
      }
    } finally {
      setBusy(false);
    }
  }, [moveGate]);

  // Records which token bootstrap restored. Declared before the check below so it runs first in
  // the same commit.
  useEffect(() => {
    if (!bootstrapping && restoredTokenRef.current === undefined) restoredTokenRef.current = token;
  }, [bootstrapping, token]);

  // The lock decision for each new session.
  useEffect(() => {
    if (bootstrapping || token === null) return;
    let cancelled = false;
    const restored = restoredTokenRef.current === token;
    if (restored) {
      void verifySession().then((result) => {
        // 'ended' needs nothing here: the session is cleared and `token` goes to null.
        if (!cancelled && result !== 'ended') setVerify({ token, result });
      });
    }
    void pinLock.hasPin().then((hasPin) => {
      if (cancelled) return;
      if (!restored) setVerify({ token, result: 'alive' });
      // A sign-in in this run always sets its own PIN. Sign-out clears the PIN, but without waiting,
      // so one that failed to clear is the previous session's -- maybe another account's.
      if (!restored || !hasPin) {
        moveGate({ token, phase: 'setup' });
        return;
      }
      lock(token);
    });
    return () => {
      cancelled = true;
    };
  }, [bootstrapping, token, lock, moveGate]);

  // The biometric prompt that goes with a lock: only once the server has not said the session is
  // over, never under the launch animation, and only while the session is still here. From a timer
  // rather than the effect body, which must not set state synchronously (tryBiometric does).
  // Not while the note box is in front of the lock: the person asked to write a note, not to unlock.
  const boxUp = sessionActive && checked && phase === 'locked' && noteBox !== null && noteBox.token === token;
  const promptReady = sessionActive && checked && phase === 'locked' && biometricOn && !launching
    && verifyResult !== 'pending' && !boxUp;
  useEffect(() => {
    if (!promptReady || promptRequest === handledPromptRef.current) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      handledPromptRef.current = promptRequest;
      // Read fresh, not from `biometricOn`: that is updated asynchronously after a lock, so right
      // after Face ID is turned off in Settings it can still say on. Cancelled if anything changes
      // while it reads -- the PIN typed in, the session ended -- so Face ID never pops up over an
      // app that is already open, or over the sign-in screen.
      // Nor over the note box: it can come up while this reads, a moment before the screen is drawn again.
      void appLock.isEnabled().then((on) => {
        if (on && !cancelled && noteBoxRef.current === null) void tryBiometric();
      });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [promptReady, promptRequest, tryBiometric]);

  // Locks again after more than RELOCK_AFTER_MS in the background. A trip caused by the app's own
  // Face ID sheet, PIN check or share sheet is not the user leaving and never locks.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next: AppStateStatus) => {
      // AppState.currentState is nullable until the native module answers.
      const wasActive = appState.current === 'active';
      const cameToForeground = !!appState.current?.match(/inactive|background/) && next === 'active';
      if (next.match(/inactive|background/)) {
        if (appLock.isAuthenticating() || appLock.isSharing()) selfInducedBackgroundRef.current = true;
        // The first step out of the foreground starts the clock; iOS often fires 'inactive' then
        // 'background', and the second must not restart it.
        if (wasActive) backgroundAtRef.current = Date.now();
      }
      appState.current = next;
      if (!cameToForeground) return;
      const selfInduced = selfInducedBackgroundRef.current;
      selfInducedBackgroundRef.current = false;
      const skip = selfInduced
        || appLock.isAuthenticating() || appLock.justFinishedAuthenticating(REGROUND_GRACE_MS)
        || appLock.isSharing() || appLock.justFinishedSharing(REGROUND_GRACE_MS);
      const leftAt = backgroundAtRef.current;
      backgroundAtRef.current = null;
      const current = tokenRef.current;
      const g = gateRef.current;
      // The note box does not outlive a trip that would have locked the app: what is left is the
      // ordinary lock screen, and whatever was typed in the box is gone with it.
      if (noteBoxRef.current !== null && leftAt !== null && Date.now() - leftAt > RELOCK_AFTER_MS) closeNoteBox();
      // Only an open session locks again; a lock or PIN setup already up stays as it is.
      if (skip || current === null || leftAt === null || g.token !== current || g.phase !== 'open') return;
      if (Date.now() - leftAt > RELOCK_AFTER_MS) lock(current);
    });
    return () => subscription.remove();
  }, [lock, closeNoteBox]);

  async function submitPin(pin: string) {
    const forToken = tokenRef.current;
    if (forToken === null) return;
    setBusy(true);
    busyRef.current = true;
    try {
      const result = await pinLock.checkPin(pin);
      if (tokenRef.current !== forToken) return;
      if (result.ok) {
        setError(null);
        moveGate({ token: forToken, phase: 'open' });
        return;
      }
      if (result.triesLeft === 0) {
        logout();
        return;
      }
      setError(wrongPinMessage(result.triesLeft));
    } catch {
      // The PIN or the try count could not be read or saved (pinLock.checkPin): nothing opens and
      // nothing was counted. Say so, rather than calling a possibly right PIN wrong.
      if (tokenRef.current === forToken) setError(CHECK_FAILED_MESSAGE);
    } finally {
      setBusy(false);
      busyRef.current = false;
    }
  }

  async function finishSetup() {
    const forToken = tokenRef.current;
    const on = await appLock.isEnabled();
    if (forToken === null || tokenRef.current !== forToken) return;
    setBiometricOn(on);
    moveGate({ token: forToken, phase: 'open' });
  }

  const forgotFooter = confirmForgot ? (
    <View style={styles.forgot}>
      <Text style={[styles.forgotText, { color: c.muted }]}>
        You'll be signed out on this phone. Sign in again, then set a new PIN.
      </Text>
      <Button label="Sign out" onPress={logout} variant="secondary" />
      <Button label="Cancel" onPress={() => setConfirmForgot(false)} variant="link" />
    </View>
  ) : (
    <Button label="Forgot PIN?" onPress={() => setConfirmForgot(true)} variant="link" />
  );

  // The lock UI appears in two shapes: alone (a cold-start lock: nothing protected is mounted yet)
  // or as an overlay over the already-mounted app (every later lock). Either way the same cover hides
  // the app, and what is drawn on it is the number pad or, for the quick-note link, the note box.
  const lockScreen = (overlay: boolean) => (
    <View style={[styles.fill, overlay ? styles.cover : null, { backgroundColor: c.bg } /* glass-exempt: lock screen must hide the app; never translucent */]}>
      {boxUp && noteBox ? (
        // A new visit is a new box: nothing typed in an earlier one is carried over.
        <QuickNoteBox key={noteBox.visit} locked opening={noteBox.opening} onClose={closeNoteBox} />
      ) : (
        <PinPad
          brand
          title="Enter your Fynora PIN"
          error={error}
          busy={busy}
          onComplete={(pin) => void submitPin(pin)}
          onBiometric={biometricOn ? () => void tryBiometric() : undefined}
          footer={forgotFooter}
        />
      )}
    </View>
  );

  // Expo Observe's app-wide time to interactive. A session that locks (or asks for a PIN) before the
  // app was ever shown mounts nothing behind this screen, so the screens that would otherwise mark
  // it (src/lib/observe.ts) mount only after the PIN, and the time it took to type would count as
  // start-up time. The lock or setup screen is what the person can use first, so it marks instead;
  // the library keeps only the first mark per launch.
  useMarkAppInteractive(
    sessionActive && checked && fontsReady && (phase === 'setup' || (phase === 'locked' && !opened))
  );

  if (sessionActive) {
    // The decision for THIS session is not in yet: render nothing rather than `children`, so the
    // app cannot paint for one commit before a lock or PIN setup replaces it.
    if (!checked) return null;
    // Nothing of the app is mounted behind either of these, so nothing shows while they wait.
    if ((phase === 'setup' || (phase === 'locked' && !opened)) && !fontsReady) return null;
    if (phase === 'setup') {
      return (
        <View style={[styles.fill, { backgroundColor: c.bg } /* glass-exempt: PIN setup must hide the app; never translucent */]}>
          <PinSetup onDone={() => void finishSetup()} />
        </View>
      );
    }
    // Locked before the app was ever shown this session: the lock screen alone, nothing mounted.
    if (phase === 'locked' && !opened) return lockScreen(false);
  }

  const showLock = sessionActive && checked && phase === 'locked';
  // Hidden from touch and screen readers while an alert is up too: the alert is drawn in this tree,
  // so without this a screen reader could wander onto the screen behind it.
  const appHidden = showLock || alertUp;
  // ONE stable shape for every state where children are shown (signed out, bootstrapping,
  // unlocked, locked over an opened app) -- a different wrapper per state would make React remount
  // the whole app tree every time the state flips, discarding the navigator's position.
  return (
    <View style={styles.fill}>
      <View
        style={styles.fill}
        pointerEvents={appHidden ? 'none' : 'auto'}
        importantForAccessibility={appHidden ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={appHidden}
      >
        {/* Native Modals sit above this whole overlay, so they have to hide themselves -- see
            AppModal. */}
        <AppCoveredProvider value={showLock}>{children}</AppCoveredProvider>
      </View>
      {/* Alerts are drawn by the app (a native Alert.alert could not be hidden once open): while
          locked one keeps waiting underneath the lock screen, unreachable -- see AppAlertOverlay. */}
      <AppAlertOverlay containerId={ROOT_ALERT_CONTAINER} hidden={showLock} />
      {/* A passing banner (an admin campaign push while the app is open): never over the lock. */}
      <AppBannerOverlay containerId={ROOT_ALERT_CONTAINER} hidden={showLock} />
      {showLock ? lockScreen(true) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  cover: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  forgot: { width: '100%', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md },
  forgotText: { fontSize: 14, textAlign: 'center' },
});
