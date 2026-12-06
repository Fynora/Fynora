import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { OptionPickerModal } from './OptionPickerModal';
import { RELATIONSHIP_GROUPS, relationshipLabel, type Relationship } from '../lib/relationships';
import { spacing, useTheme } from '../theme';

/** The tags one tap away (people relationships spec §6). "Family" saves Relative, as the old Family switch did. */
const QUICK: { tag: Relationship; label: string }[] = [
  { tag: 'COOK', label: 'Cook' },
  { tag: 'MAID', label: 'Maid' },
  { tag: 'DRIVER', label: 'Driver' },
  { tag: 'LANDLORD', label: 'Landlord' },
  { tag: 'RELATIVE', label: 'Family' },
  { tag: 'FRIEND', label: 'Friend' },
];

const ALL_TAGS: Relationship[] = RELATIONSHIP_GROUPS.flatMap((g) => g.tags);

/**
 * "Who is X to you?" under a Quick sort person question -- the web's QuickSortTagLine. A service tag
 * files the person's payments and answers the question; any other tag only saves who they are.
 * "More…" opens every tag, grouped as on the person page, in a picker sheet that is a sibling of the
 * panel's own category picker, never inside it (stacked native modals freeze iOS touches).
 */
export function QuickSortTagLine({ payee, disabled, onPick }: {
  payee: string;
  disabled: boolean;
  onPick: (tag: Relationship) => void;
}) {
  const c = useTheme();
  const [picking, setPicking] = useState(false);
  const label = `Who is ${payee} to you?`;

  const chip = (key: string, text: string, onPress: () => void, a11yLabel?: string) => (
    <Pressable
      key={key}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      style={[styles.chip, { borderColor: c.border }, disabled && styles.dimmed]}
    >
      <Text style={[styles.chipText, { color: c.ink }]}>{text}</Text>
    </Pressable>
  );

  return (
    <View testID="quick-sort-tag-line">
      <Text style={[styles.body, { color: c.ink }]}>{label}</Text>
      <View style={styles.chips}>
        {QUICK.map((q) => chip(q.tag, q.label, () => onPick(q.tag)))}
        {/* Its own name: the answers above have a "More…" of their own, for categories. */}
        {chip('more', 'More…', () => setPicking(true), 'More tags')}
      </View>
      <OptionPickerModal
        visible={picking}
        title={label}
        options={[]}
        groups={RELATIONSHIP_GROUPS.map((g) => ({ title: g.title, options: g.tags.map(relationshipLabel) }))}
        selected={null}
        onSelect={(name) => {
          setPicking(false);
          const tag = ALL_TAGS.find((t) => relationshipLabel(t) === name);
          if (tag) onPick(tag);
        }}
        onClose={() => setPicking(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { fontSize: 14, marginTop: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: spacing.sm },
  // The panel's own chip: at least 44pt tall, the smallest comfortable touch target.
  chip: {
    borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 44, justifyContent: 'center',
  },
  chipText: { fontSize: 14, fontWeight: '600' },
  dimmed: { opacity: 0.5 },
});
