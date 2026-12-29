import { useMemo, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery } from '@tanstack/react-query';
import { peopleApi, type PeopleListItem } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { useGlassSurfaceStyle } from '../components/GlassSurface';
import { TextInput } from '../components/TextInput';
import { HeroText } from '../components/moneyFlow/HeroText';
import { HeroPanel } from '../components/moneyFlow/MoneyFlowHero';
import { SkeletonCard } from '../components/skeletons/Skeletons';
import { fmtCurrency } from '../lib/format';
import {
  FILTER_LABELS, filterPeople, initials, matchesFilter, noMatchText, openBalance, openBalanceText, peopleCount, peopleDetail,
  peopleFilters, peopleGroup, peopleTotals, splitPeople, type PeopleFilter, type PeopleGroup, type PeopleTotals,
} from '../lib/peopleList';
import { relationshipLabel, shownRelationship } from '../lib/relationships';
import { usePreventScreenCapture } from '../lib/screenCapture';
import type { MoreStackParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { TabSectionList } from '../navigation/TabScroll';
import { radius, spacing, typography, useTheme } from '../theme';
import { dark } from '../theme/palette';

/** The initials circle, coloured by the group of the person's tag. The same pairs as the web page; each clears 4.5:1. */
const CIRCLE: Record<'light' | 'dark', Record<PeopleGroup, { bg: string; ink: string }>> = {
  light: {
    family: { bg: '#efe9df', ink: '#6b4f1d' }, shared: { bg: '#e0ecff', ink: '#1e3a8a' },
    service: { bg: '#e7f2ec', ink: '#14532d' }, other: { bg: '#eef0f4', ink: '#334155' },
  },
  dark: {
    family: { bg: '#3a3122', ink: '#e9d5a8' }, shared: { bg: '#1e2a44', ink: '#bfd3ff' },
    service: { bg: '#1f3328', ink: '#a7e0bf' }, other: { bg: '#2f343f', ink: '#d5d9e0' },
  },
};

type Section = { key: 'open' | 'rest'; title: string; data: PeopleListItem[] };
/** Font scale from which a row stacks; the same cut-off MenuGroup and the Import screen use. */
const BIG_TEXT_SCALE = 1.6;

/**
 * People (2026-12-21 redesign): what is open with whom first. A band with the totals, filters, the
 * people with money open (largest first), then everyone else in the server's order (latest payment first).
 */
export function PeopleScreen() {
  // Balances with named people: a money screen, like the person page it opens.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const glass = useGlassSurfaceStyle();
  const navigation = useNavigation<NativeStackNavigationProp<MoreStackParamList>>();
  const peopleQ = useQuery({ queryKey: ['people', 'all'], queryFn: () => peopleApi.all() });
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<PeopleFilter>('all');

  const everyone = useMemo(() => peopleQ.data ?? [], [peopleQ.data]);
  const filters = useMemo(() => peopleFilters(everyone), [everyone]);
  // A filter no one is in any more (say, after settling up) falls back to All, and stays there rather
  // than coming back by itself when someone joins it again.
  const active = filters.includes(filter) ? filter : 'all';
  if (peopleQ.data && filter !== active) setFilter('all');
  const sections = useMemo<Section[]>(() => {
    const { open, rest } = splitPeople(filterPeople(everyone, query).filter((p) => matchesFilter(p, active)));
    const out: Section[] = [];
    if (open.length > 0) out.push({ key: 'open', title: 'Open balances', data: open });
    if (rest.length > 0) out.push({ key: 'rest', title: open.length > 0 ? 'Everyone else' : 'Everyone', data: rest });
    return out;
  }, [everyone, query, active]);
  const circles = CIRCLE[c === dark ? 'dark' : 'light'];
  // At accessibility text sizes a name, its tag and the amount don't fit on one line: the name gets two
  // lines, the tag wraps under it and the amount moves under the detail (same cut-off as MenuGroup).
  const bigText = useWindowDimensions().fontScale >= BIG_TEXT_SCALE;

  function row({ item: p, index, section }: { item: PeopleListItem; index: number; section: Section }) {
    const tag = shownRelationship(p);
    const detail = peopleDetail(p);
    const balance = openBalance(p);
    const circle = circles[peopleGroup(p)];
    const spoken = [p.label, tag ? relationshipLabel(tag) : null, balance ? openBalanceText(balance) : null, detail].filter(Boolean).join(', ');
    const first = index === 0;
    const last = index === section.data.length - 1;
    const amount = balance ? (
      <View testID="people-row-amount" style={bigText ? styles.amountBelow : styles.amount}>
        <Text style={[typography.numberS, { color: balance.tone === 'success' ? c.successInk : c.dangerInk }]}>{fmtCurrency(balance.amount)}</Text>
        <Text style={[typography.caption, { color: c.mutedInk }]}>{balance.text.toLowerCase()}</Text>
      </View>
    ) : null;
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
        style={[
          styles.row, glass,
          first && styles.rowFirst, last && styles.rowLast,
          !last && { borderBottomColor: c.border, borderBottomWidth: StyleSheet.hairlineWidth },
        ]}
      >
        <View style={[styles.circle, { backgroundColor: circle.bg }]}>
          <Text style={[typography.labelS, { color: circle.ink }]} maxFontSizeMultiplier={1.3}>{initials(p.label)}</Text>
        </View>
        <View style={styles.grow}>
          <View style={[styles.nameLine, bigText && styles.wrap]}>
            <Text testID="person-name" numberOfLines={bigText ? 2 : 1} style={[typography.labelM, styles.shrink, { color: c.ink }]}>{p.label}</Text>
            {tag ? (
              <Text style={[typography.labelS, styles.tag, { color: c.mutedInk, borderColor: c.border }]}>{relationshipLabel(tag)}</Text>
            ) : null}
          </View>
          {detail ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{detail}</Text> : null}
          {balance && bigText ? amount : null}
        </View>
        {balance && !bigText ? amount : null}
        {balance ? null : <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />}
      </Pressable>
    );
  }

  let body: React.ReactElement | null = null;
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
  } else if (everyone.length === 0) {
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
        <TotalsBand totals={peopleTotals(everyone)} />
        <View style={[styles.search, { borderColor: glass.borderColor, backgroundColor: glass.backgroundColor }]}>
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
        {filters.length > 1 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.chips}
            style={styles.chipStrip}
            accessibilityLabel="Show"
          >
            {filters.map((f) => {
              const on = f === active;
              return (
                <Pressable
                  key={f}
                  testID={`people-filter-${f}`}
                  onPress={() => setFilter(f)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  hitSlop={{ top: 6, bottom: 6 }}
                  style={[styles.chip, on ? { backgroundColor: c.primary, borderColor: c.primary } : glass]}
                >
                  <Text style={[typography.labelS, { color: on ? c.onPrimary : c.mutedInk }]}>{FILTER_LABELS[f]}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}
        {sections.length === 0 ? (
          <View style={styles.none}>
            <Text style={[typography.bodyM, { color: c.mutedInk }]}>{noMatchText(query, active)}</Text>
            {active !== 'all' ? (
              <View style={styles.retry}>
                <Button label="Show everyone" variant="secondary" onPress={() => setFilter('all')} />
              </View>
            ) : null}
          </View>
        ) : null}
      </>
    );
  }

  const listed = everyone.length > 0;
  return (
    <GlassScreen style={styles.screen}>
      <TabSectionList
        sections={listed ? sections : []}
        keyExtractor={(p) => p.personKey}
        renderItem={row}
        renderSectionHeader={({ section }) => (
          <Text accessibilityRole="header" style={[typography.eyebrow, styles.sectionTitle, { color: c.mutedInk }]}>{section.title}</Text>
        )}
        stickySectionHeadersEnabled={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
        refreshControl={<AppRefreshControl refreshing={peopleQ.isRefetching} onRefresh={() => void peopleQ.refetch()} tintColor={c.primary} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.titleRow}>
              <Text style={[typography.screenTitle, styles.grow, { color: c.ink }]} accessibilityRole="header">People</Text>
              {/* Trips and other events (people spec Part 16). */}
              <Pressable
                onPress={() => { Keyboard.dismiss(); navigation.navigate('Events'); }}
                accessibilityRole="button"
                accessibilityLabel="Events, trips and shared outings"
                style={[styles.events, glass]}
              >
                <Ionicons name="calendar-outline" size={16} color={c.ink} />
                <Text style={[typography.labelS, { color: c.ink }]}>Events</Text>
              </Pressable>
            </View>
            {body}
          </View>
        }
      />
    </GlassScreen>
  );
}

/** The dark band at the top: the money flow hero's surface and colours, in both themes. */
function TotalsBand({ totals: t }: { totals: PeopleTotals }) {
  const openWith = t.owedToYouPeople + t.youOwePeople;
  const summary = [
    openWith > 0 ? `Open with ${peopleCount(openWith)}` : 'Nothing open right now',
    `Owed to you ${fmtCurrency(t.owedToYou)}`,
    `You owe ${fmtCurrency(t.youOwe)}`,
  ].join(', ');
  return (
    <HeroPanel>
      <View testID="people-totals" accessible accessibilityRole="summary" accessibilityLabel={summary}>
        <HeroText type="labelS" tone="soft">{openWith > 0 ? `Open with ${peopleCount(openWith)}` : 'Nothing open right now'}</HeroText>
        <View style={styles.figures}>
          <View style={styles.grow}>
            <HeroText type="bodyS" tone="soft">Owed to you</HeroText>
            <HeroText type="numberM" tone={t.owedToYou > 0 ? 'in' : 'text'} numberOfLines={1} adjustsFontSizeToFit>{fmtCurrency(t.owedToYou)}</HeroText>
          </View>
          <View style={[styles.grow, styles.figureSplit]}>
            <HeroText type="bodyS" tone="soft">You owe</HeroText>
            <HeroText type="numberM" tone={t.youOwe > 0 ? 'over' : 'text'} numberOfLines={1} adjustsFontSizeToFit>{fmtCurrency(t.youOwe)}</HeroText>
          </View>
        </View>
      </View>
    </HeroPanel>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  header: { gap: spacing.md, marginBottom: spacing.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  events: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, minHeight: 44, paddingHorizontal: spacing.md,
    borderRadius: 999, borderWidth: StyleSheet.hairlineWidth,
  },
  figures: { flexDirection: 'row', marginTop: spacing.sm, gap: spacing.md },
  figureSplit: { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: 'rgba(255,255,255,0.16)', paddingLeft: spacing.md },
  search: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md, paddingHorizontal: spacing.md,
  },
  input: { paddingVertical: spacing.sm, minHeight: 44 },
  chipStrip: { marginHorizontal: -spacing.lg },
  chips: { gap: spacing.xs, paddingHorizontal: spacing.lg },
  chip: {
    minHeight: 32, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  none: { paddingVertical: spacing.sm },
  retry: { marginTop: spacing.md, alignSelf: 'flex-start' },
  sectionTitle: { marginTop: spacing.md, marginBottom: spacing.xs, marginLeft: spacing.xs },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 60, paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md, borderLeftWidth: StyleSheet.hairlineWidth, borderRightWidth: StyleSheet.hairlineWidth,
  },
  rowFirst: { borderTopWidth: StyleSheet.hairlineWidth, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg },
  rowLast: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomLeftRadius: radius.lg, borderBottomRightRadius: radius.lg },
  circle: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  amount: { alignItems: 'flex-end' },
  amountBelow: { flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', columnGap: spacing.xs, marginTop: 2 },
  wrap: { flexWrap: 'wrap' },
  grow: { flex: 1 },
  shrink: { flexShrink: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  tag: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.xs, overflow: 'hidden' },
});
