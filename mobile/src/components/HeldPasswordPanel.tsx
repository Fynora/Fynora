import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { importJobsApi, type ImportJobProgress } from '../api/endpoints';
import { PDF_PASSWORD_INVALID } from '../api/errorCodes';
import { PDF_PASSWORD_HINT } from '../api/importFailureMessages';
import { LOCKED_CLOSED_DETAIL, canAddHeldPassword, isWaitingForPassword } from '../lib/importJob';
import { Button } from './Button';
import { TextInput } from './TextInput';
import { radius, spacing, useTheme } from '../theme';

/**
 * Adds the password of a locked statement held for review (V379; owner's decisions, 2026-12-15),
 * so our team can open it. The phone counterpart of web's frontend/src/components/HeldPasswordPanel.tsx,
 * with the same sentences. Shown only while the server says the customer can add it
 * ({@link canAddHeldPassword}); renders nothing otherwise.
 *
 * <b>At the moment of the hold</b> the Import screen still has the password the customer just typed
 * for this very upload, and passes it as `rememberedPassword`: then this asks only for consent, one
 * tap. The screen forgets it on every way out ({@link Props.onForget}). <b>Later</b> -- Statement
 * History, or the Import screen after the password was forgotten -- it asks for the password.
 *
 * Kept for this review only and deleted when it ends, which is what the consent line says. "Not
 * now" folds the panel to one link; nothing is stored about it.
 */
interface Props {
  job: ImportJobProgress;
  /** The password typed for this upload a moment ago, when the screen still has it. */
  rememberedPassword?: string | null;
  /** The screen must drop `rememberedPassword`: used, declined, or no longer useful. */
  onForget?: () => void;
  /** The job as the server now has it, after the password was added (or found added). */
  onJob: (job: ImportJobProgress) => void;
}

export const HELD_PASSWORD_CONSENT = 'Fynora keeps this password only for this check and deletes it '
  + "when the check ends. We'll never ask you for it by email.";
export const HELD_PASSWORD_INVALID = "That password didn't open this statement — check it and try again.";
export const HELD_PASSWORD_OFFLINE = "Couldn't reach Fynora. If the password went through, this screen "
  + 'will show it in a moment.';
export const HELD_PASSWORD_FAILED = "We couldn't add the password. Please try again.";
export const HELD_PASSWORD_ADDED = 'Password added. Our team can open the statement now.';

type ApiError = { response?: { status?: number; data?: { errorCode?: string; message?: string } } };

export function HeldPasswordPanel({ job, rememberedPassword, onForget, onJob }: Props) {
  const c = useTheme();
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The panel goes once the password is in; this line says why, rather than leave it to vanish.
  const [added, setAdded] = useState(false);
  // The remembered password is offered as a single tap; once it fails (it cannot normally -- it
  // opened the file a moment ago -- but saving may have been switched off since) the field takes over.
  const offerRemembered = !!rememberedPassword;
  // "Not now" removes the control that had focus: hand screen-reader focus to the one that takes
  // its place, rather than dropping the reader back at the top of the screen.
  const reopenRef = useRef<ComponentRef<typeof Pressable>>(null);
  useEffect(() => {
    if (hidden && reopenRef.current) AccessibilityInfo.sendAccessibilityEvent(reopenRef.current, 'focus');
  }, [hidden]);
  // Read out what happened: an error under the field, or the line that replaces the panel. Announced
  // rather than left to accessibilityRole="alert", which iOS does not read on its own -- the way
  // the Toast and QuickSortPanel announce theirs, once on both platforms.
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  useEffect(() => {
    if (added) AccessibilityInfo.announceForAccessibility(HELD_PASSWORD_ADDED);
  }, [added]);

  if (added && !isWaitingForPassword(job)) {
    return (
      <Text style={[styles.added, { color: c.successInk }]} testID="held-password-added">
        {HELD_PASSWORD_ADDED}
      </Text>
    );
  }
  if (!canAddHeldPassword(job)) return null;
  // Folded to one link rather than removed: the hold's own sentence still says to add the password
  // below, and that has to stay true.
  if (hidden) {
    return (
      <Pressable
        ref={reopenRef}
        onPress={() => setHidden(false)}
        hitSlop={8}
        accessibilityRole="button"
        style={styles.reopen}
      >
        <Text style={[styles.link, { color: c.primary }]}>Add the password</Text>
      </Pressable>
    );
  }
  const closed = job.status === 'FAILED';

  async function send(value: string) {
    setBusy(true);
    setError(null);
    try {
      const next = await importJobsApi.addHeldPassword(job.jobId, value);
      setPassword('');
      onForget?.();
      setAdded(true);
      onJob(next);
    } catch (e) {
      const response = (e as ApiError).response;
      const code = response?.data?.errorCode;
      if (!response) {
        // The request may have reached the server and saved the password before the connection
        // dropped: ask again rather than leave the customer adding it twice.
        setError(HELD_PASSWORD_OFFLINE);
        try {
          const now = await importJobsApi.progress(job.jobId);
          if (!isWaitingForPassword(now)) {
            setError(null);
            setAdded(true);
          }
          onJob(now);
          if (!canAddHeldPassword(now)) onForget?.();
        } catch {
          // Still offline: the message above stands, and the field keeps what was typed.
        }
      } else if (code === PDF_PASSWORD_INVALID) {
        setError(HELD_PASSWORD_INVALID);
        onForget?.();
      } else {
        // 429 (too many tries), 409 (the statement is no longer waiting -- decided, or the password
        // arrived some other way) and the rest: the server's own sentence, then the job as it is now.
        setError(response.data?.message ?? HELD_PASSWORD_FAILED);
        if (response.status === 409) {
          onForget?.();
          try { onJob(await importJobsApi.progress(job.jobId)); } catch { /* the message stands */ }
        }
      }
    } finally {
      setBusy(false);
    }
  }

  function notNow() {
    setHidden(true);
    setPassword('');
    setRevealed(false);
    onForget?.();
  }

  return (
    <View style={[styles.panel, { borderColor: c.border }]} testID="held-password-panel">
      <View style={styles.headingRow}>
        <Ionicons name="key-outline" size={16} color={c.primary} />
        <Text style={[styles.heading, { color: c.ink }]}>
          {offerRemembered ? 'Let our team use the password you just entered?' : "Add the statement's password"}
        </Text>
      </View>
      {closed ? (
        <Text style={[styles.help, { color: c.mutedInk }]} testID="held-password-closed">{LOCKED_CLOSED_DETAIL}</Text>
      ) : null}
      {!offerRemembered ? (
        <View>
          <Text style={[styles.fieldLabel, { color: c.ink }]}>Statement password</Text>
          <View style={[styles.passwordRow, { borderColor: c.border, backgroundColor: c.inputBg }]}>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry={!revealed}
              autoCapitalize="none"
              autoCorrect={false}
              // The bank's password for one document, not a Fynora credential -- it does not belong
              // in the OS keychain alongside real logins.
              autoComplete="off"
              textContentType="none"
              accessibilityLabel="Statement password"
              accessibilityHint={PDF_PASSWORD_HINT}
              editable={!busy}
              onSubmitEditing={() => { if (password && !busy) void send(password); }}
              style={[styles.passwordInput, { color: c.ink }]}
            />
            <Pressable
              onPress={() => setRevealed((r) => !r)}
              hitSlop={8}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={revealed ? 'Hide password' : 'Show password'}
            >
              <Text style={[styles.toggle, { color: c.primary }]}>{revealed ? 'Hide' : 'Show'}</Text>
            </Pressable>
          </View>
          <Text style={[styles.help, { color: c.mutedInk }]}>{PDF_PASSWORD_HINT}</Text>
        </View>
      ) : null}
      <Text style={[styles.help, { color: c.mutedInk }]} testID="held-password-consent">{HELD_PASSWORD_CONSENT}</Text>
      {error ? (
        <Text style={[styles.help, { color: c.dangerInk }]} testID="held-password-error">
          {error}
        </Text>
      ) : null}
      <Button
        label={busy ? 'Adding…' : offerRemembered ? 'Keep password for this check' : 'Add password'}
        onPress={() => {
          if (busy) return;
          if (offerRemembered) void send(rememberedPassword!);
          else if (password) void send(password);
        }}
        disabled={!offerRemembered && !password}
        loading={busy}
      />
      <Button label="Not now" variant="link" onPress={notNow} disabled={busy} />
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm, marginTop: spacing.sm },
  headingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs },
  heading: { flex: 1, fontSize: 14, fontWeight: '600' },
  fieldLabel: { fontSize: 12, fontWeight: '500', marginBottom: 4 },
  passwordRow: {
    flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: radius.md,
    paddingHorizontal: 12, minHeight: 48,
  },
  passwordInput: { flex: 1, fontSize: 15, paddingVertical: 12 },
  toggle: { fontSize: 13, fontWeight: '600', paddingLeft: 8 },
  help: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  added: { fontSize: 13, fontWeight: '600', marginTop: spacing.sm },
  reopen: { marginTop: spacing.sm, alignSelf: 'flex-start' },
  link: { fontSize: 13, fontWeight: '600' },
});
