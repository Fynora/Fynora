import { useMemo, useState } from 'react';
import { FlatList, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { peopleApi, type PeopleListItem } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { SkeletonCard } from '../components/skeletons/Skeletons';
import { filterPeople, peopleSubLine } from '../lib/peopleList';
import { relationshipLabel, shownRelationship } from '../lib/relationships';
import { usePreventScreenCapture } from '../lib/screenCapture';
import type { MoreStackParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { radius, spacing, typography, useTheme } from '../theme';

/** People (2026-12-06 design): everyone the apps treat as a person, searchable, each opening their page. */
export function PeopleScreen() {
  // Balances with named people: a money screen, like the person page it opens.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const peopleQ = useQuery({ queryKey: ['people', 'all'], queryFn: () => peopleApi.all() });
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterPeople(peopleQ.data ?? [], query), [peopleQ.data, query]);
  const tone = { success: c.successInk, danger: c.dangerInk, muted: c.mutedInk } as const;

  function row({ item: p }: { item: PeopleListItem }) {
    const tag = shownRelationship(p);
    const line = peopleSubLine(p);
    const spoken = [p.label, tag ? relationshipLabel(tag) : null, line?.text].filter(Boolean).join(', ');
    return (
      <Pressable
        testID="people-row"
        onPress={() => {
          // The search box keeps focus under the person page; without this the keyboard is back up on return.
          Keyboard.dismiss();
          navigation.navigate('Person', { personKey: p.personKey });
        }}
        accessibilityRole="button"
        accessibilityLabel={spoken}
        style={styles.row}
      >
        <View style={styles.grow}>
          <View style={styles.nameLine}>
            <Text testID="person-name" numberOfLines={1} style={[typography.labelM, styles.shrink, { color: c.ink }]}>{p.label}</Text>
            {tag ? (
              <Text style={[typography.labelS, styles.tag, { color: c.mutedInk, borderColor: c.border }]}>{relationshipLabel(tag)}</Text>
            ) : null}
          </View>
          {line ? <Text style={[typography.bodyS, { color: tone[line.tone] }]}>{line.text}</Text> : null}
        </View>
        <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
      </Pressable>
    );
  }

  let body: React.ReactElement;
  if (peopleQ.isLoading) {
    body = <SkeletonCard lines={5} />;
  } else if (!peopleQ.data) {
    body = (
      <Card>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"We couldn't load your people."}</Text>
        <View style={styles.retry}>
          <Button label="Try again" variant="secondary" onPress={() => void peopleQ.refetch()} />
        </View>
      </Card>
    );
  } else if (peopleQ.data.length === 0) {
    body = (
      <Card>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>
          People Fynora finds in your payments show up here after you import a statement.
        </Text>
      </Card>
    );
  } else {
    body = (
      <>
        <View style={[styles.search, { borderColor: c.border, backgroundColor: c.inputBg }]}>
          <Ionicons name="search" size={16} color={c.mutedInk} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search by name"
            placeholderTextColor={c.mutedInk}
            accessibilityLabel="Search by name"
            autoCorrect={false}
            clearButtonMode="while-editing"
            style={[typography.bodyM, styles.grow, styles.input, { color: c.ink }]}
          />
        </View>
        {shown.length === 0 ? (
          <Text style={[typography.bodyM, styles.none, { color: c.mutedInk }]}>{`No one called '${query.trim()}'.`}</Text>
        ) : null}
      </>
    );
  }

  const listed = peopleQ.data && peopleQ.data.length > 0;
  return (
    <GlassScreen style={styles.screen}>
      <FlatList
        data={listed ? shown : []}
        keyExtractor={(p) => p.personKey}
        renderItem={row}
        ItemSeparatorComponent={() => <View style={[styles.divider, { backgroundColor: c.border }]} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
        refreshControl={<AppRefreshControl refreshing={peopleQ.isRefetching} onRefresh={() => void peopleQ.refetch()} tintColor={c.primary} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={[typography.screenTitle, { color: c.ink }]} accessibilityRole="header">People</Text>
            {/* Trips and other events (people spec Part 16). */}
            <Pressable
              onPress={() => { Keyboard.dismiss(); navigation.navigate('Events'); }}
              accessibilityRole="button"
              accessibilityLabel="Events, trips and shared outings"
              style={[styles.events, { borderColor: c.border }]}
            >
              <Ionicons name="calendar-outline" size={18} color={c.mutedInk} />
              <Text style={[typography.labelM, styles.grow, { color: c.ink }]}>Events</Text>
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>Trips and shared outings</Text>
              <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
            </Pressable>
            {body}
          </View>
        }
      />
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  header: { gap: spacing.md, marginBottom: spacing.sm },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md, paddingHorizontal: spacing.md,
  },
  input: { paddingVertical: spacing.sm, minHeight: 44 },
  none: { paddingVertical: spacing.sm },
  retry: { marginTop: spacing.md, alignSelf: 'flex-start' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingVertical: spacing.sm,
  },
  divider: { height: StyleSheet.hairlineWidth },
  events: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md, paddingHorizontal: spacing.md,
  },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  tag: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.xs, overflow: 'hidden' },
});
