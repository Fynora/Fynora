import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Button } from '../components/Button';
import { DeactivateAccountSheet } from './settings/DeactivateAccountSheet';
import { DeleteAccountSheet } from './settings/DeleteAccountSheet';
import { userApi } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { spacing, useTheme } from '../theme';
import type { MoreStackParamList } from '../navigation/types';
import { GlassScreen } from '../components/GlassScreen';
import { LoadFailed } from '../components/LoadFailed';
import { SettingsAccountSkeleton } from '../components/skeletons/ScreenSkeletons';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabScrollView } from '../navigation/TabScroll';

type Props = NativeStackScreenProps<MoreStackParamList, 'SettingsAccount'>;

// The navigator passes its props; this screen needs none of them now that every account action
// finishes in-app (Google/Apple accounts included), with no dead end routing to support.
export function SettingsAccountScreen(_props: Props) {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const { logout } = useAuth();
  const userQ = useQuery({ queryKey: ['user-settings'], queryFn: () => userApi.get() });

  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);

  // UserAccountLifecycleService.deactivate/requestDeletion already revoke every refresh token
  // server-side before either sheet calls this -- logout() here is purely local cleanup.
  function endSessionAfterLifecycleAction() {
    setDeactivateOpen(false);
    setDeleteOpen(false);
    logout();
  }

  if (userQ.isLoading) {
    return (
      <GlassScreen style={styles.glassRoot}>
        <TabScrollView contentContainerStyle={padForTabBar(styles.content, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
          <SettingsAccountSkeleton />
        </TabScrollView>
      </GlassScreen>
    );
  }

  // Bug found in a fresh review pass: same issue as SettingsSecurityScreen -- collapsing
  // isLoading and !userQ.data into one branch meant a load failure looked identical to
  // still-loading, spinning forever instead of showing the pre-redesign monolith's error message.
  // Only when there is nothing to show: a refetch that fails after a good load keeps the content
  // already on screen (React Query keeps its data) instead of hiding it behind this message.
  if (!userQ.data) {
    return (
      <GlassScreen style={styles.centered}>
        <LoadFailed variant="screen" message="We couldn't load your settings." onRetry={() => void userQ.refetch()} />
      </GlassScreen>
    );
  }

  const signInMethod = userQ.data.signInMethod;

  return (
    <GlassScreen style={styles.glassRoot}>
    <TabScrollView contentContainerStyle={padForTabBar(styles.content, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }}>
      <View style={[styles.dangerRow, { borderBottomColor: c.border }]}>
        <Text style={[styles.fieldLabel, { color: c.ink, marginTop: 0 }]}>Deactivate Account</Text>
        <Text style={[styles.hint, { color: c.mutedInk }]}>
          Temporarily disable your account. You&apos;ll be signed out everywhere. Your data is
          kept, and you can reactivate by signing in again.
        </Text>
        <Button label="Deactivate Account" onPress={() => setDeactivateOpen(true)} variant="link" />
      </View>
      <View style={[styles.dangerRow, { borderBottomColor: 'transparent' }]}>
        <Text style={[styles.fieldLabel, { color: c.dangerInk, marginTop: 0 }]}>Delete Account</Text>
        <Text style={[styles.hint, { color: c.mutedInk }]}>
          Permanently delete your Fynora account and your data. This can&apos;t be undone, and there
          is no way to cancel this request once submitted.
        </Text>
        <Button label="Delete Account" onPress={() => setDeleteOpen(true)} variant="link" />
      </View>

      {deactivateOpen ? (
        <DeactivateAccountSheet
          onClose={() => setDeactivateOpen(false)}
          onDeactivated={endSessionAfterLifecycleAction}
          signInMethod={signInMethod}
        />
      ) : null}

      {deleteOpen ? (
        <DeleteAccountSheet
          onClose={() => setDeleteOpen(false)}
          onDeleted={endSessionAfterLifecycleAction}
          signInMethod={signInMethod}
        />
      ) : null}
    </TabScrollView>
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  glassRoot: { flex: 1 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
  content: { padding: spacing.md, paddingBottom: spacing.xl },
  fieldLabel: { fontSize: 12, fontWeight: '500', marginBottom: 6 },
  hint: { fontSize: 11, lineHeight: 16, marginTop: spacing.sm },
  dangerRow: { paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, alignItems: 'flex-start' },
});
