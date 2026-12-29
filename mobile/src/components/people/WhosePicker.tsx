import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, type WhoseCandidate } from '../../api/endpoints';
import { Button } from '../Button';
import { TextInput } from '../TextInput';
import { fmtDate } from '../../lib/format';
import { radius, spacing, typography, useTheme } from '../../theme';

/** The longest name a person can be given (the server refuses longer). */
const MAX_NAME = 60;

/**
 * "Whose payment is this?" (people spec Part 5): the user's people, newest first, and "Someone new"
 * to type a name. Drawn inline in the payment's sheet, never as a second native modal (stacked native
 * modals freeze iOS). A pick is handed to {@code onPick}; nothing is saved here.
 */
export function WhosePicker({ txnId, disabled, onPick, onClose, find }: {
  txnId: string;
  disabled: boolean;
  /** The pick, and the name to show for it. */
  onPick: (who: { personKey: string } | { newName: string }, label: string) => void;
  onClose: () => void;
  /** Where the list comes from; by default, who this payment could be. The Split sheet lists the
   *  user's people (People Part 7). */
  find?: (q: string | null) => Promise<WhoseCandidate[]>;
}) {
  const search = find ?? ((q: string | null) => peopleApi.whose(txnId, q));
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
    queryFn: () => search(debounced || null),
    retry: false,
  });
  const list = candidatesQ.data ?? [];
  // Two people of one name look alike in the list, so each says what tells them apart.
  const sharedNames = namesSeenTwice(list);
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
    queryFn: () => search(nameDebounced),
    enabled: typing && nameDebounced !== '',
    retry: false,
  });
  const sameName = typing && trimmed !== '' && sameNameKey(nameDebounced) === sameNameKey(trimmed)
    ? (sameNameQ.data ?? []).filter((p) => sameNameKey(p.label) === sameNameKey(trimmed))
    : [];
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState(false);
  /**
   * Save under "Someone new". With the hint on screen the user has seen it, so this saves. Otherwise
   * the check may not have come back yet (Save pressed within a moment of typing): it is made here,
   * and a match shows the hint instead of saving. A check that fails doesn't stop the save.
   */
  const saveNew = async () => {
    if (!trimmed || disabled || checking) return;
    if (sameName.length > 0) { onPick({ newName: trimmed }, trimmed); return; }
    setChecking(true);
    let found = false;
    try {
      const people = await queryClient.fetchQuery({
        queryKey: ['people', 'whose', txnId, trimmed],
        queryFn: () => search(trimmed),
        retry: false,
      });
      found = people.some((p) => sameNameKey(p.label) === sameNameKey(trimmed));
    } catch {
      found = false;
    } finally {
      setChecking(false);
    }
    if (found) setNameDebounced(trimmed);
    else onPick({ newName: trimmed }, trimmed);
  };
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
          onSubmitEditing={() => { if (sameName.length === 0) void saveNew(); }}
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
                onPress={() => onPick({ personKey: p.personKey }, p.label)}
                style={[styles.row, styles.candidate, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}
              >
                <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} numberOfLines={1}>{p.label}</Text>
                <Text style={[typography.bodyS, { color: c.mutedInk }]}>{whenLine(p)}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <View style={styles.buttons}>
          <Button label={sameName.length > 0 ? 'Save as someone new' : 'Save'} disabled={disabled || !trimmed || checking} onPress={() => { void saveNew(); }} />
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
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>We couldn&apos;t load your people. Close this and try again.</Text>
      ) : list.length === 0 ? (
        <Text style={[typography.bodyS, { color: c.mutedInk }]}>{debounced ? 'No one by that name.' : 'No people yet.'}</Text>
      ) : (
        list.map((p, i) => (
          <Pressable
            key={p.personKey}
            accessibilityRole="button"
            accessibilityLabel={sharedNames.has(sameNameKey(p.label)) && p.latest
              ? `${p.label}, ${whenLine(p)}`
              : p.typed ? `${p.label}, typed in by you` : p.label}
            disabled={disabled}
            onPress={() => onPick({ personKey: p.personKey }, p.label)}
            style={[styles.row, styles.candidate, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}
          >
            <Text style={[typography.bodyM, styles.grow, { color: c.ink }]} numberOfLines={1}>{p.label}</Text>
            {sharedNames.has(sameNameKey(p.label))
              ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{whenLine(p)}</Text>
              : p.typed ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>Typed in by you</Text> : null}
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

/** The names (as {@link sameNameKey} reads them) that more than one person in the list has. */
function namesSeenTwice(list: { label: string }[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const p of list) {
    const key = sameNameKey(p.label);
    if (seen.has(key)) twice.add(key);
    seen.add(key);
  }
  return twice;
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
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  grow: { flex: 1 },
  input: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.md, paddingHorizontal: spacing.sm, minHeight: 44 },
  // 44pt minimum touch target (Apple HIG).
  candidate: { minHeight: 44 },
});
