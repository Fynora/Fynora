import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { eventsApi, type EventListItem, type EventRequest } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { AppSwitch } from '../components/AppSwitch';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { EventForm } from '../components/people/EventForm';
import { SkeletonCard } from '../components/skeletons/Skeletons';
import { toUserMessage } from '../lib/apiError';
import { dateRange, orderEvents } from '../lib/events';
import { fmtCurrency } from '../lib/format';
import { usePreventScreenCapture } from '../lib/screenCapture';
import type { MoreStackParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabFlatList } from '../navigation/TabScroll';
import { radius, spacing, typography, useTheme } from '../theme';

const STATUS_WORD = { ACTIVE: null, FINISHED: 'Finished', ARCHIVED: 'Archived' } as const;

/** Events (people spec Part 16): trips and other occasions, each a screen of what it cost and who owes. */
export function EventsScreen() {
  // What a trip cost and who owes what: a money screen.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const queryClient = useQueryClient();
  const eventsQ = useQuery({ queryKey: ['people', 'events'], queryFn: () => eventsApi.list() });
  const [showArchived, setShowArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const shown = useMemo(() => orderEvents(eventsQ.data ?? [], showArchived), [eventsQ.data, showArchived]);
  const anyArchived = (eventsQ.data ?? []).some((e) => e.status === 'ARCHIVED');

  async function create(req: EventRequest) {
    setBusy(true);
    setFailed(null);
    try {
      const made = await eventsApi.create(req);
      await queryClient.invalidateQueries({ queryKey: ['people', 'events'] });
      setAdding(false);
      navigation.navigate('Event', { eventId: made.id });
    } catch (err) {
      setFailed(toUserMessage(err, "We couldn't save the event. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  function row({ item: e }: { item: EventListItem }) {
    const dates = dateRange(e.startDate, e.endDate);
    const word = STATUS_WORD[e.status];
    const line = `${e.billCount} ${e.billCount === 1 ? 'payment' : 'payments'} · ${fmtCurrency(e.total)}`;
    return (
      <Pressable
        testID="event-row"
        onPress={() => navigation.navigate('Event', { eventId: e.id })}
        accessibilityRole="button"
        accessibilityLabel={[e.name, word, dates, line].filter(Boolean).join(', ')}
        style={styles.row}
      >
        <View style={styles.grow}>
          <View style={styles.nameLine}>
            <Text testID="event-name" numberOfLines={1} style={[typography.labelM, styles.shrink, { color: c.ink }]}>{e.name}</Text>
            {word ? <Text style={[typography.labelS, styles.tag, { color: c.mutedInk, borderColor: c.border }]}>{word}</Text> : null}
          </View>
          {dates ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{dates}</Text> : null}
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{line}</Text>
        </View>
        <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
      </Pressable>
    );
  }

  let body: React.ReactElement | null = null;
  if (eventsQ.isLoading) {
    body = <SkeletonCard lines={4} />;
  } else if (!eventsQ.data) {
    body = (
      <Card>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"We couldn't load your events."}</Text>
        <View style={styles.retry}>
          <Button label="Try again" variant="secondary" onPress={() => void eventsQ.refetch()} />
        </View>
      </Card>
    );
  } else if (eventsQ.data.length === 0) {
    body = (
      <Card>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"Group a trip's payments to see what it cost and who owes you."}</Text>
      </Card>
    );
  } else if (shown.length === 0) {
    // Every event archived and the switch off: say so, so the switch below is not all there is.
    body = <Text style={[typography.bodyM, { color: c.mutedInk }]}>All your events are archived.</Text>;
  }

  const listed = !!eventsQ.data && eventsQ.data.length > 0;
  return (
    <GlassScreen style={styles.screen}>
      <TabFlatList
        data={listed ? shown : []}
        keyExtractor={(e) => e.id}
        renderItem={row}
        ItemSeparatorComponent={() => <View style={[styles.divider, { backgroundColor: c.border }]} />}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
        refreshControl={<AppRefreshControl refreshing={eventsQ.isRefetching} onRefresh={() => void eventsQ.refetch()} tintColor={c.primary} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.titleLine}>
              <Text style={[typography.screenTitle, styles.title, { color: c.ink }]} accessibilityRole="header">Events</Text>
              {!adding ? <Button label="New event" variant="secondary" onPress={() => setAdding(true)} /> : null}
            </View>
            {adding ? (
              <Card>
                <EventForm busy={busy} onSave={(req) => void create(req)} onCancel={() => { setAdding(false); setFailed(null); }} />
                {failed ? <Text accessibilityRole="alert" style={[typography.bodyS, styles.failed, { color: c.dangerInk }]}>{failed}</Text> : null}
              </Card>
            ) : null}
            {body}
          </View>
        }
        ListFooterComponent={listed && anyArchived ? (
          <View style={styles.archived}>
            <Text style={[typography.bodyS, styles.grow, { color: c.mutedInk }]}>Show archived</Text>
            <AppSwitch accessibilityLabel="Show archived" value={showArchived} onValueChange={setShowArchived} />
          </View>
        ) : undefined}
      />
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  header: { gap: spacing.md, marginBottom: spacing.sm },
  titleLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  retry: { marginTop: spacing.md, alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingVertical: spacing.sm },
  divider: { height: StyleSheet.hairlineWidth },
  title: { flexGrow: 1 },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  tag: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.xs, overflow: 'hidden' },
  archived: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.md },
  failed: { marginTop: spacing.sm },
});
