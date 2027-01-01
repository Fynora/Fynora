import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useNavigation } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import type { QuickNote } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { GlassSurface } from '../components/GlassSurface';
import { NoteEditSheet } from '../components/notes/NoteEditSheet';
import { useNotes, useOpenQuickNote, useQuickNotesOn } from '../components/notes/useQuickNotes';
import { SkeletonGroup, SkeletonListRow } from '../components/skeletons/Skeletons';
import { noteAmountLabel, notesByDay, notesTotalLine, paidWithLabel, todayForNote } from '../lib/quickNote';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { TabSectionList } from '../navigation/TabScroll';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { radius, spacing, typography, useTheme } from '../theme';

/**
 * "Your notes": every quick note, under the day it is about, with what they add up to.
 *
 * A note is not a payment. The sum here is the only sum of notes, it says it is outside the proven total,
 * and every row has a dashed edge: nothing on this page is proven by a statement.
 */
export function NotesScreen() {
  // What a person paid for: a money screen.
  usePreventScreenCapture();
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const navigation = useNavigation();
  const client = useQueryClient();
  const write = useOpenQuickNote();
  const { on, known, failed: planFailed } = useQuickNotesOn();
  // Off only once the server has said so: with no signal the page says it could not load, and stays.
  const off = known && !on;
  const notes = useNotes(on);
  const [editing, setEditing] = useState<QuickNote | null>(null);

  useEffect(() => {
    if (off) navigation.goBack();
  }, [off, navigation]);

  const today = todayForNote();
  const days = useMemo(() => notesByDay(notes.data?.notes ?? [], today), [notes.data, today]);

  if (off) return <GlassScreen style={styles.screen}>{null}</GlassScreen>;

  const page = notes.data;
  const listed = !!page && page.notes.length > 0;
  const retry = () => {
    void client.invalidateQueries({ queryKey: ['entitlements'] });
    if (on) void notes.refetch();
  };

  function row({ item: note }: { item: QuickNote }) {
    const amount = noteAmountLabel(note.amount);
    const words = note.words || 'No words';
    const paid = paidWithLabel(note.paidWith);
    return (
      <Pressable
        onPress={() => setEditing(note)}
        accessibilityRole="button"
        accessibilityLabel={`${amount}, ${words}, ${paid}`}
        accessibilityHint="Opens the note to change or remove it"
      >
        {/* Dashed where everything a statement has proven has a solid edge. */}
        <GlassSurface variant="row" testID="note-edge" style={[styles.row, { borderColor: c.mutedInk }]}>
          <View style={styles.grow}>
            <Text style={[typography.labelM, { color: note.words ? c.ink : c.mutedInk }]} numberOfLines={2}>{words}</Text>
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>{paid}</Text>
          </View>
          {/* Plain ink: a note is not an expense in any total, so it does not take the colour of one. */}
          {/* Kept to its share and shrunk to fit: at large text a long amount otherwise takes the row. */}
          <Text style={[typography.numberM, styles.amount, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit>{amount}</Text>
          <Ionicons name="chevron-forward" size={16} color={c.mutedInk} />
        </GlassSurface>
      </Pressable>
    );
  }

  let body: React.ReactElement | null = null;
  if (!page && (planFailed || notes.isError)) {
    body = (
      <Card>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"Couldn't load your notes."}</Text>
        <View style={styles.action}>
          <Button label="Try again" variant="secondary" onPress={retry} />
        </View>
      </Card>
    );
  } else if (!page) {
    body = (
      <SkeletonGroup testID="notes-loading">
        {[0, 1, 2, 3].map((i) => <SkeletonListRow key={i} divider={i < 3} />)}
      </SkeletonGroup>
    );
  } else if (!listed) {
    body = (
      <Card>
        <Text style={[typography.bodyM, { color: c.mutedInk }]}>No notes yet. Type one the moment you pay.</Text>
        <View style={styles.action}>
          <Button label="Write a note" onPress={write} />
        </View>
      </Card>
    );
  }

  return (
    <GlassScreen style={styles.screen}>
      <TabSectionList
        testID="notes-list"
        sections={listed ? days : []}
        keyExtractor={(note) => note.id}
        renderItem={row}
        renderSectionHeader={({ section }) => (
          <Text accessibilityRole="header" style={[typography.eyebrow, styles.day, { color: c.mutedInk }]}>{section.title}</Text>
        )}
        stickySectionHeadersEnabled={false}
        ItemSeparatorComponent={() => <View style={styles.gap} />}
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        scrollIndicatorInsets={{ bottom: tabBar }}
        refreshControl={<AppRefreshControl refreshing={notes.isRefetching} onRefresh={() => void notes.refetch()} tintColor={c.primary} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={styles.titleLine}>
              <Text style={[typography.screenTitle, styles.title, { color: c.ink }]} accessibilityRole="header">Your notes</Text>
              {listed ? <Button label="Write a note" variant="secondary" onPress={write} /> : null}
            </View>
            {listed ? (
              <View>
                <Text style={[typography.display, { color: c.ink }]} numberOfLines={1} adjustsFontSizeToFit>{noteAmountLabel(page.total)}</Text>
                <Text style={[typography.bodyM, { color: c.mutedInk }]}>{notesTotalLine(page.count)}</Text>
              </View>
            ) : null}
            {body}
          </View>
        }
      />
      {editing ? <NoteEditSheet key={editing.id} note={editing} onClose={() => setEditing(null)} /> : null}
    </GlassScreen>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  header: { gap: spacing.md, marginBottom: spacing.sm },
  titleLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  title: { flexGrow: 1 },
  action: { marginTop: spacing.md, alignSelf: 'flex-start' },
  day: { marginTop: spacing.md, marginBottom: spacing.sm },
  amount: { maxWidth: '55%' },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingVertical: spacing.sm, paddingHorizontal: spacing.ms,
    borderWidth: 1, borderStyle: 'dashed', borderRadius: radius.lg,
  },
  gap: { height: spacing.sm },
  grow: { flex: 1 },
});
