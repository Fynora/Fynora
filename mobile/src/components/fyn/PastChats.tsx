import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { fynApi } from '../../api/endpoints';
import { groupChats } from '../../lib/fyn';
import { radius, spacing, typography, useTheme } from '../../theme';
import { AppModal } from '../AppModal';
import { GlassSurface } from '../GlassSurface';
import { RowsLoading, SectionFailed, TextLink } from '../moneyFlow/Section';
import { FYN_CHATS } from './useFynChat';

/** Past chats in a sheet, newest first. Read only once it is opened. */
export function PastChats({ visible, current, onOpen, onClose }: {
  visible: boolean; /** The chat on screen. */ current: string | null; onOpen: (id: string) => void; onClose: () => void;
}) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const chatsQ = useInfiniteQuery({
    queryKey: FYN_CHATS, queryFn: ({ pageParam }) => fynApi.chats(pageParam), initialPageParam: 0, enabled: visible,
    getNextPageParam: (last, pages) => (last.more ? pages.length : undefined),
  });
  const groups = useMemo(() => groupChats((chatsQ.data?.pages ?? []).flatMap((p) => p.chats), new Date()), [chatsQ.data]);
  return (
    <AppModal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.over}>
        {/* Not read out: "Close" below does the same, and this would otherwise be the first thing spoken. */}
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" accessibilityElementsHidden importantForAccessibility="no" />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.sm }]}>
          <View style={styles.head}>
            <Text accessibilityRole="header" style={[typography.cardTitle, { color: c.ink }]}>Past chats</Text>
            <TextLink label="Close" onPress={onClose} />
          </View>
          <ScrollView>
            {chatsQ.isPending ? <RowsLoading label="Loading your past chats" count={3} /> : null}
            {chatsQ.isError ? <SectionFailed text="We couldn't load your past chats." onRetry={() => void chatsQ.refetch()} /> : null}
            {chatsQ.isSuccess && groups.length === 0 ? <Text style={[typography.bodyM, { color: c.mutedInk }]}>Your chats will be here.</Text> : null}
            {groups.map((group) => (
              <View key={group.label}>
                <Text accessibilityRole="header" style={[typography.labelS, styles.group, { color: c.mutedInk }]}>{group.label}</Text>
                {group.chats.map((chat) => (
                  <Pressable key={chat.id} onPress={() => onOpen(chat.id)} accessibilityRole="button" accessibilityState={{ selected: chat.id === current }} style={styles.chat}>
                    <Text numberOfLines={2} style={[chat.id === current ? typography.labelM : typography.bodyM, { color: c.ink }]}>{chat.title}</Text>
                  </Pressable>
                ))}
              </View>
            ))}
            {chatsQ.hasNextPage ? (
              <TextLink label="Show older chats" disabled={chatsQ.isFetchingNextPage} onPress={() => void chatsQ.fetchNextPage()} />
            ) : null}
          </ScrollView>
        </GlassSurface>
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  over: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { maxHeight: '75%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.ml, paddingTop: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  group: { marginTop: spacing.ms, marginBottom: spacing.xs },
  chat: { minHeight: 44, justifyContent: 'center', paddingVertical: spacing.xs },
});
