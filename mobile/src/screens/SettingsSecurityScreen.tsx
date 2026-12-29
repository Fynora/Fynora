import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { VerifiedBadge } from '../components/AccountUI';
import { Button } from '../components/Button';
import { AppLockSection } from './settings/AppLockSection';
import { ChangeEmailSheet } from './settings/ChangeEmailSheet';
import { ChangePasswordSheet } from './settings/ChangePasswordSheet';
import { DeviceSessionsSection } from './settings/DeviceSessionsSection';
import { userApi } from '../api/endpoints';
import { fmtRelativeTime } from '../lib/format';
import { maskPhone } from '../lib/maskPhone';
import { toUserMessage } from '../lib/apiError';
import { spacing, useTheme } from '../theme';
import { GlassScreen } from '../components/GlassScreen';
import { LoadFailed } from '../components/LoadFailed';
import { SettingsSecuritySkeleton } from '../components/skeletons/ScreenSkeletons';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';

export function SettingsSecurityScreen() {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const queryClient = useQueryClient();
  const userQ = useQuery({ queryKey: ['user-settings'], queryFn: () => userApi.get() });
  const user = userQ.data;

  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const [changeEmailOpen, setChangeEmailOpen] = useState(false);
  const [resending, setResending] = useState(false);
  const [resendSent, setResendSent] = useState(false);
  const [resendNote, setResendNote] = useState<{ text: string; isError: boolean } | null>(null);

  // FYN-17. The sign-up email was the only verification link; this sends a new one. The backend
  // caps it per account and answers with the message to show.
  async function resendVerification() {
    setResending(true);
    setResendNote(null);
    try {
      const result = await userApi.resendEmailVerification();
      if (result.alreadyVerified) {
        void queryClient.invalidateQueries({ queryKey: ['user-settings'] });
      } else {
        setResendSent(true);
      }
      setResendNote({ text: result.message, isError: false });
    } catch (e) {
      setResendNote({ text: toUserMessage(e, "We couldn't send the email. Please try again."), isError: true });
    } finally {
      setResending(false);
    }
  }

  if (userQ.isLoading) {
    return (
      <GlassScreen style={styles.glassRoot}>
        <TabScrollView contentContainerStyle={padForTabBar(styles.content, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
          <SettingsSecuritySkeleton />
        </TabScrollView>
      </GlassScreen>
    );
  }

  // Bug found in a fresh review pass: collapsing isLoading and !user into one branch meant a
  // genuine load failure (isError, data stays undefined) looked identical to still-loading --
  // the spinner never stopped and no error was ever shown. The pre-redesign monolith showed an
  // explicit message here instead.
  // Only when there is nothing to show: a refetch that fails after a good load keeps the content
  // already on screen (React Query keeps its data) instead of hiding it behind this message.
  if (!user) {
    return (
      <GlassScreen style={styles.centered}>
        <LoadFailed variant="screen" message="We couldn't load your settings." onRetry={() => void userQ.refetch()} />
      </GlassScreen>
    );
  }

  const passwordChanged = fmtRelativeTime(user.passwordChangedAt);

  return (
    <GlassScreen style={styles.glassRoot}>
    <TabScrollView contentContainerStyle={padForTabBar(styles.content, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
      <View style={[styles.row, { borderBottomColor: c.border }]}>
        <View style={styles.rowMain}>
          <Text style={[styles.rowTitle, { color: c.ink }]}>Email</Text>
          <Text style={[styles.rowMeta, { color: c.mutedInk }]}>{user.email}</Text>
        </View>
        {user.emailVerified === false ? (
          <Text style={[styles.rowMeta, { color: c.mutedInk }]}>Not verified</Text>
        ) : null}
      </View>
      {user.emailVerified === false ? (
        <View style={styles.verifyEmail}>
          <Text style={[styles.rowMeta, { color: c.mutedInk }]}>
            Verify your email to get security alerts by email.
          </Text>
          <Button
            variant="link"
            label={resendSent ? 'Send again' : 'Send verification email'}
            loading={resending}
            onPress={() => void resendVerification()}
          />
        </View>
      ) : null}
      {resendNote ? (
        <Text
          accessibilityRole={resendNote.isError ? 'alert' : 'text'}
          style={[styles.rowMeta, { color: resendNote.isError ? c.dangerInk : c.mutedInk }]}
        >
          {resendNote.text}
        </Text>
      ) : null}
      <View style={styles.changePassword}>
        <Button label="Change Email" onPress={() => setChangeEmailOpen(true)} />
      </View>

      <View style={[styles.row, { borderBottomColor: c.border }]}>
        <View style={styles.rowMain}>
          <Text style={[styles.rowTitle, { color: c.ink }]}>Password</Text>
          <Text style={[styles.rowMeta, { color: c.mutedInk }]}>
            {passwordChanged ? `Last changed ${passwordChanged}` : 'Never changed'}
          </Text>
        </View>
      </View>
      <View style={styles.changePassword}>
        <Button label="Change Password" onPress={() => setChangePasswordOpen(true)} />
      </View>

      <View style={[styles.row, { borderBottomColor: c.border }]}>
        <View style={styles.rowMain}>
          <Text style={[styles.rowTitle, { color: c.ink }]}>Mobile number verification</Text>
          <Text style={[styles.rowMeta, { color: c.mutedInk }]}>
            {user.phoneNumber ? maskPhone(user.phoneNumber) : 'No mobile number added'}
          </Text>
        </View>
        {user.phoneVerified ? (
          <VerifiedBadge />
        ) : (
          <Text style={[styles.rowMeta, { color: c.mutedInk }]}>Not verified</Text>
        )}
      </View>

      <AppLockSection />

      <View style={styles.sessions}>
        <DeviceSessionsSection />
      </View>

      {changePasswordOpen ? (
        <ChangePasswordSheet
          onClose={() => setChangePasswordOpen(false)}
          onSuccess={() => {
            void queryClient.invalidateQueries({ queryKey: ['user-settings'] });
            void queryClient.invalidateQueries({ queryKey: ['devices'] });
          }}
          signInMethod={user.signInMethod}
        />
      ) : null}

      {changeEmailOpen ? (
        <ChangeEmailSheet onClose={() => setChangeEmailOpen(false)} signInMethod={user.signInMethod} />
      ) : null}
    </TabScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  content: { padding: spacing.md, paddingBottom: spacing.xl },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMain: { flex: 1, marginRight: spacing.sm },
  rowTitle: { fontSize: 14, fontWeight: '600' },
  rowMeta: { fontSize: 12, marginTop: 2 },
  changePassword: { marginTop: spacing.sm, marginBottom: spacing.md },
  verifyEmail: { marginTop: spacing.sm, alignItems: 'flex-start' },
  sessions: { marginTop: spacing.md },
});
