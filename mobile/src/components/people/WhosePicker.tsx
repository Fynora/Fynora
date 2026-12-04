import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { peopleApi } from '../../api/endpoints';
import { Button } from '../Button';
import { fmtDate } from '../../lib/format';
import { radius, spacing, typography, useTheme } from '../../theme';

/** The longest name a person can be given (the server refuses longer). */
const MAX_NAME = 60;

/**
 * "Whose payment is this?" (people spec Part 5): the user's people, newest first, and "Someone new"
 * to type a name. Drawn inline in the payment's sheet, never as a second native modal (stacked native
 * modals freeze iOS). A pick is handed to {@code onPick}; nothing is saved here.
 */
export function WhosePicker({ txnId, disabled, onPick, onClose }: {
  txnId: string;
  disabled: boolean;
  onPick: (who: { personKey: string } | { newName: string }) => void;
  onClose: () => void;
}) {
  const c = useTheme();
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [typing, setTyping] = useState(false);
  const [name, setName] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const candidatesQ = useQuery({
    queryKey: ['people', 'whose', txnId, debounced],
    queryFn: () => peopleApi.whose(txnId, debounced || null),
    retry: false,
  });
  const list = candidatesQ.data ?? [];
  const trimmed = name.trim();
  // "You already have …": people already named what is being typed under "Someone new". A second
  // person of the same name stays allowed (two friends can share one), so this only offers the pick.
  const [nameDebounced, setNameDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setNameDebounced(trimmed), 250);
    return () => clearTimeout(t);
  }, [trimmed]);
  const sameNameQ = useQuery({
    queryKey: ['people', 'whose', txnId, nameDebounced],
    queryFn: () => peopleApi.whose(txnId, nameDebounced),
    enabled: typing && nameDebounced !== '',
    retry: false,
  });
  const sameName = typing && trimmed !== '' && sameNameKey(nameDebounced) === sameNameKey(trimmed)
    ? (sameNameQ.data ?? []).filter((p) => sameNameKey(p.label) === sameNameKey(trimmed))
    : [];
  const box = [styles.picker, { borderColor: c.border, backgroundColor: c.inputBg }];
  const input = [typography.bodyM, styles.input, { color: c.ink, borderColor: c.border }];

  if (typing) {
    return (
      <View style={box}>
        <Text style={[typography.labelS, { color: c.ink }]}>Their name</Text>
        <TextInput
          accessibilityLabel="Their name"
          autoFocus
          value={name}
          maxLength={MAX_NAME}
          onChangeText={setName}
          autoCorrect={false}
          autoComplete="off"
          returnKeyType="done"
          // With someone of that name shown, the keyboard's Done waits for a tap: them, or Save as someone new.
          onSubmitEditing={() => { if (trimmed && !disabled && sameName.length === 0) onPick({ newName: trimmed }); }}
          style={input}
        />
        {sameName.length > 0 ? (
          <View accessibilityLiveRegion="polite">
            <Text style={[typography.bodyS, { color: c.ink }]}>
              You already have {sameName.length === 1 ? 'someone' : `${sameName.length} people`} called {sameName[0].label}. Is it {sameName.length === 1 ? 'them' : 'one of them'}?
            </Text>
            {sameName.map((p, i) => (
              <Pressable
                key={p.personKey}
                accessibilityRole="button"
                accessibilityLabel={`${p.label}, ${whenLine(p)}`}
                disabled={disabled}
                onPress={() => onPick({ personKey: p.personKey })}
                style={[styles.row, styles.candidate, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}
              >
                <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} numberOfLines={1}>{p.label}</Text>
                <Text style={[typography.bodyS, { color: c.mutedInk }]}>{whenLine(p)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={styles.row}>
          <Button label={sameName.length > 0 ? 'Save as someone new' : 'Save'} disabled={disabled || !trimmed} onPress={() => onPick({ newName: trimmed })} />
          <Button label="Back" variant="secondary" onPress={() => setTyping(false)} />
        </View>
      </View>
    );
  }

  return (
    <View style={box}>
      <View style={styles.row}>
        <TextInput
          accessibilityLabel="Find a person"
          placeholder="Find a person"
          placeholderTextColor={c.mutedInk}
          value={q}
          onChangeText={setQ}
          autoCorrect={false}
          autoComplete="off"
          style={[input, styles.grow]}
        />
        <Button label="Close" variant="link" onPress={onClose} />
      </View>
      {candidatesQ.isLoading ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>Loading…</Text>
      ) : candidatesQ.isError && !candidatesQ.data ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>Couldn't load your people. Close and try again.</Text>
      ) : list.length === 0 ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{debounced ? 'No one by that name.' : 'No people yet.'}</Text>
      ) : (
        list.map((p, i) => (
          <Pressable
            key={p.personKey}
            accessibilityRole="button"
            accessibilityLabel={p.typed ? `${p.label}, typed in by you` : p.label}
            disabled={disabled}
            onPress={() => onPick({ personKey: p.personKey })}
            style={[styles.row, styles.candidate, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}
          >
            <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} numberOfLines={1}>{p.label}</Text>
            {p.typed ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>Typed in by you</Text> : null}
          </Pressable>
        ))
      )}
      <Button label="Someone new" variant="secondary" disabled={disabled} onPress={() => setTyping(true)} />
    </View>
  );
}

/** Names compare the way people read them: case and runs of spaces don't make a different name. */
function sameNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

/** What tells two people of one name apart: their latest payment, or that the user typed them in. */
function whenLine(p: { latest: string | null; typed: boolean }): string {
  const latest = fmtDate(p.latest);
  if (latest) return `Latest payment ${latest}`;
  return p.typed ? 'Typed in by you' : '';
}

const styles = StyleSheet.create({
  picker: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, padding: spacing.sm, gap: spacing.xs, marginBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.sm, minHeight: 44 },
  // 44pt minimum touch target (Apple HIG).
  candidate: { minHeight: 44 },
});
