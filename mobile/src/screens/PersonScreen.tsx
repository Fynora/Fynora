import { useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, type PersonDetail, type PersonTimelineItem, type RelationshipPreview } from '../api/endpoints';
import { AppRefreshControl } from '../components/AppRefreshControl';
import { Card, SectionHeading } from '../components/Card';
import { GlassScreen } from '../components/GlassScreen';
import { SkeletonCard } from '../components/skeletons/Skeletons';
import { toUserMessage } from '../lib/apiError';
import { withBypass } from '../lib/changeSync';
import { fmtCurrency } from '../lib/format';
import { dayMonth, summaryText } from '../lib/personSummary';
import { upiPayUrl, UPI_PAYMENT_LIMIT_PAISE } from '../lib/upiPay';
import { PayeeJoinPicker } from '../components/people/PayeeJoinPicker';
import { useAuth } from '../context/AuthContext';
import { AppModal } from '../components/AppModal';
import { DueDateForm } from '../components/people/DueDateForm';
import { useAskForMoney } from '../components/people/AskForMoney';
import { dueLine, todayLocal } from '../lib/dueDate';
import { OptionPickerModal } from '../components/OptionPickerModal';
import { AppAlert } from '../lib/appAlert';
import {
  RELATIONSHIP_GROUPS, isFamilyTag, relationshipCategory, relationshipHelper, relationshipLabel, shownRelationship,
  type Relationship,
} from '../lib/relationships';
import { Button } from '../components/Button';
import { GlassSurface } from '../components/GlassSurface';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { hapticError, hapticSuccess } from '../lib/haptics';
import { invalidateFinancialData } from '../lib/invalidateFinancialData';
import { usePreventScreenCapture } from '../lib/screenCapture';
import { allPaymentsFilters } from '../lib/payeePattern';
import { trackNavigation } from '../lib/trackNavigation';
import type { AppTabParamList, MoreStackParamList } from '../navigation/types';
import { padForTabBar, useTabBarSpace } from '../navigation/useTabBarSpace';
import { radius, spacing, typography, useTheme } from '../theme';

const NONE = 'None';

/** The tag as the picker lists it; None for no tag. */
function tagName(tag: Relationship | null): string {
  return tag ? relationshipLabel(tag) : NONE;
}

/** The tag a picker row names; null for None. */
function tagOf(name: string): Relationship | null {
  return RELATIONSHIP_GROUPS.flatMap((g) => g.tags).find((t) => relationshipLabel(t) === name) ?? null;
}

/** One line of the history, in the words of the approved loan mockup. */
function describe(item: PersonTimelineItem): string {
  const amount = fmtCurrency(item.amount);
  switch (item.kind) {
    // Their part of a bill the user split (people Part 7) comes as a loan they owe.
    case 'LENT': return item.splitBillId ? `Their part of a split bill ${amount}` : `You lent ${amount}`;
    case 'PAID_BACK': return `Paid back ${amount}`;
    // The user's part of a bill a friend paid (Part 16 PR 3) comes as money borrowed.
    case 'BORROWED': return item.otherBillId ? `Your part of a bill they paid ${amount}` : `You borrowed ${amount}`;
    case 'REPAID': return `You paid back ${amount}`;
    case 'CASH_SETTLED': return `Settled in cash ${amount}`;
    case 'LET_GO': return `Let go ${amount}`;
    case 'SHARE': return `Their share of a bill ${amount}`;
  }
}

/**
 * One person (spec §7, "Person page"): the balance both ways, the history of lent, back and shares,
 * the every-month rules for them (removed here), and who they are to the user (relationships spec
 * §5.1) -- a family person is never asked "lent?" or "settle it?", and a service tag files their
 * money-out payments into its category.
 */
export function PersonScreen({ route }: { route: RouteProp<MoreStackParamList, 'Person'> }) {
  // A fresh page per person: a name being typed, or a message, never carries from one to the next.
  return <PersonPage key={route.params.personKey} personKey={route.params.personKey} />;
}

function PersonPage({ personKey }: { personKey: string }) {
  // Names and amounts of a real person's money: the same exposure the other money screens guard.
  usePreventScreenCapture();
  const c = useTheme();
  // The floating tab pill sits over this screen: room under the list, so the relationship picker shows.
  const tabBar = useTabBarSpace();
  const queryClient = useQueryClient();
  const personQ = useQuery({ queryKey: ['people', 'person', personKey], queryFn: () => peopleApi.person(personKey) });
  const [failed, setFailed] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  // What the Undo beside "Saved." does: the server's Undo of a tag save, or (after None, which the
  // server's Undo cannot name) saving the tag they had again.
  const [undo, setUndo] = useState<{ run: () => Promise<unknown>; previous: Relationship | null } | null>(null);
  const [picking, setPicking] = useState(false);
  // People Part 13: the loan whose due date is being set.
  const [dueFor, setDueFor] = useState<PersonTimelineItem | null>(null);
  const today = todayLocal();
  function saveDue(item: PersonTimelineItem, dueDate: string | null) {
    setDueFor(null);
    const entryId = item.entryId;
    const partId = item.partId;
    void save(() => (entryId ? peopleApi.setEntryDueDate(entryId, dueDate)
      : partId ? peopleApi.setPartDueDate(partId, dueDate) : Promise.resolve()), 'Saved.');
  }

  /** `done`: what to say when it is saved, or a function that knows once the write is done; a write
   *  that only knows afterwards may also return it. */
  async function save(write: () => Promise<unknown>, done: string | null | (() => string | null) = null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    setUndo(null);
    try {
      const result = await write();
      const said = typeof done === 'function' ? done() : done;
      const outcome = said ?? (typeof result === 'string' ? result : null);
      hapticSuccess();
      invalidateFinancialData(queryClient);
      setSaved(outcome);
      // The button pressed may be gone after the refresh (an Undo is): say the outcome out loud.
      if (outcome) AccessibilityInfo.announceForAccessibility(outcome);
    } catch (err) {
      hapticError();
      setFailed(toUserMessage(err, "Couldn't save that. Try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  function refresh() {
    // A pull is a read, not an edit: it must not wait for the change stamp (lib/changeSync.ts).
    withBypass(() => void queryClient.invalidateQueries({ queryKey: ['people', 'person', personKey] }));
  }

  const p = personQ.data;

  /** Shows the tag at once, before the person is read again. */
  function showTag(tag: Relationship | null) {
    queryClient.setQueryData<PersonDetail>(['people', 'person', personKey],
      (known) => (known ? { ...known, relationship: tag, family: tag !== null && isFamilyTag(tag) } : known));
  }

  function saveTag(tag: Relationship | null, previous: Relationship | null) {
    return save(async () => {
      const done = await peopleApi.setRelationship(personKey, tag);
      showTag(tag);
      // The server's Undo needs the tag the save set; after None it is saving the old tag again. The
      // page shows what the server then holds: a stale Undo (the tag changed since) does nothing.
      setUndo({
        run: tag
          ? () => peopleApi.undoRelationship({ personKey, undoId: done.undoId, relationship: tag, previousRelationship: previous })
          : () => peopleApi.setRelationship(personKey, previous),
        previous,
      });
    }, 'Saved.');
  }

  /** Undo, then reads the person back: a stale Undo (the tag changed since, here or on another
   *  device) does nothing on the server, and the page says so rather than "Undone." */
  function runUndo(u: { run: () => Promise<unknown>; previous: Relationship | null }) {
    let undone = true;
    return save(async () => {
      await u.run();
      const now = await peopleApi.person(personKey);
      undone = shownRelationship(now) === u.previous;
    }, () => (undone ? 'Undone.' : 'Nothing to undo: who they are was changed since.'));
  }

  /** The confirm before a service tag files their payments (spec §5.1). */
  function confirmFiling(name: string, preview: RelationshipPreview, onFile: () => void) {
    const n = preview.willFile;
    AppAlert.alert(
      `File ${n} ${n === 1 ? 'payment' : 'payments'} to ${name}, and future ones, as ${preview.categoryName}?`,
      preview.keptAsSet > 0 ? `${preview.keptAsSet} you set yourself stay as they are.` : undefined,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'File them', onPress: onFile }],
      { cancelable: true },
    );
  }

  async function chooseTag(tag: Relationship | null) {
    if (!p || inFlight.current) return;
    const previous = shownRelationship(p);
    if (tag === previous) return;
    if (!tag || !relationshipCategory(tag)) {
      void saveTag(tag, previous);
      return;
    }
    // A service tag says first what it will file; with nothing to file there is nothing to ask. The
    // last save's Undo stays until another save starts: Cancel here must not lose it.
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    let preview: RelationshipPreview;
    try {
      preview = await peopleApi.relationshipPreview(personKey, tag);
    } catch (err) {
      hapticError();
      setFailed(toUserMessage(err, "Couldn't save that. Try again."));
      return;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    if (preview.willFile > 0) confirmFiling(p.label, preview, () => void saveTag(tag, previous));
    else void saveTag(tag, previous);
  }

  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();

  // Rename (people spec Part 8): null while not editing, else what is in the Name field. A refused
  // name keeps the field open with what was typed; a saved one closes it.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  function saveName(name: string | null) {
    if (name !== null && name.trim() === p?.label) { // unchanged: nothing to save
      setNameDraft(null);
      setFailed(null);
      return;
    }
    void save(async () => {
      const kept = await peopleApi.renamePerson(personKey, name);
      setNameDraft(null);
      // The server keeps the bank's name for one with nothing to see in it.
      return name !== null && kept.label === name.trim() ? 'Name saved.' : "Back to the bank's name.";
    });
  }
  // The summary to share (people spec Part 10). The pay link needs the user's saved UPI id; with
  // none saved (or it cannot be read) the summary goes without one, and nothing is asked here. It
  // carries the user's own notes, which are private: the exact text is shown first, and nothing
  // leaves until they press Share (Sid 2026-12-03).
  const { fullName } = useAuth();
  const [preview, setPreview] = useState<string | null>(null);
  const opening = useRef(false);
  const { ask, prompt: askPrompt } = useAskForMoney();
  async function openSummary() {
    if (!p || opening.current) return;
    opening.current = true;
    try {
      let payUrl: string | null = null;
      if (p.owedToUser > 0) {
        const saved = await queryClient.fetchQuery({
          queryKey: ['people', 'preferences'], queryFn: () => peopleApi.preferences(), staleTime: 60_000,
        }).catch(() => null);
        if (saved?.ownUpiId) {
          // Above what one UPI payment can be, the link carries no amount: the friend types what
          // they pay now, rather than a request no UPI app can pay.
          const owedPaise = Math.round(p.owedToUser * 100);
          payUrl = upiPayUrl({ upiId: saved.ownUpiId, payeeName: fullName, amountPaise: owedPaise > UPI_PAYMENT_LIMIT_PAISE ? null : owedPaise });
        }
      }
      setPreview(summaryText(p, payUrl));
    } finally {
      opening.current = false;
    }
  }
  const balance = !p ? '' : p.owedToUser > 0 ? `Owes you ${fmtCurrency(p.owedToUser)}`
    : p.owedToUser < 0 ? `You owe ${fmtCurrency(-p.owedToUser)}` : 'All settled';

  return (
    <GlassScreen style={styles.root}>
      {dueFor ? (
        <DueDateSheet item={dueFor} today={today} onClose={() => setDueFor(null)} onSave={(d) => saveDue(dueFor, d)} />
      ) : null}
      {askPrompt}
      {preview && p ? (
        <SummaryPreview
          to={p.label}
          text={preview}
          hasNotes={(p.openItems ?? []).some((i) => !!i.note)}
          onClose={() => setPreview(null)}
        />
      ) : null}
      <ScrollView
        contentContainerStyle={padForTabBar(styles.content, tabBar)}
        // One tap reaches Save name and Cancel with the keyboard open, instead of only closing it.
        keyboardShouldPersistTaps="handled"
        scrollIndicatorInsets={{ bottom: tabBar }}
        refreshControl={<AppRefreshControl refreshing={personQ.isRefetching} onRefresh={refresh} tintColor={c.primary} />}
      >
        {personQ.isLoading ? (
          <SkeletonCard lines={4} />
        ) : !p ? (
          <Card>
            <Text style={[typography.bodyM, { color: c.mutedInk }]}>{"Couldn't load this. Pull down to try again."}</Text>
          </Card>
        ) : (
          <>
            {nameDraft === null ? (
              <View key="title" style={styles.titleRow}>
                <Text style={[typography.screenTitle, styles.grow, { color: c.ink }]} accessibilityRole="header">{p.label}</Text>
                <Pressable
                  onPress={() => { setFailed(null); setNameDraft(p.label); }}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Rename"
                  style={[styles.settle, { borderColor: c.border }, busy && styles.disabled]}
                >
                  <Text style={[typography.labelM, { color: c.ink }]}>Rename</Text>
                </Pressable>
              </View>
            ) : (
              // Its own key: reusing the title's view left "Name" announced as a heading.
              <View key="rename" style={styles.renameForm}>
                <Text style={[typography.labelS, { color: c.mutedInk }]}>Name</Text>
                <TextInput
                  value={nameDraft}
                  onChangeText={setNameDraft}
                  maxLength={60}
                  autoFocus
                  // A name is not a word to correct: "Bhai" became "dost".
                  autoCorrect={false}
                  spellCheck={false}
                  autoCapitalize="words"
                  accessibilityLabel="Name"
                  returnKeyType="done"
                  onSubmitEditing={() => saveName(nameDraft)}
                  style={[typography.bodyM, styles.nameInput, { color: c.ink, borderColor: c.border }]}
                />
                <View style={styles.settleRow}>
                  <Pressable
                    onPress={() => saveName(nameDraft)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel="Save name"
                    accessibilityState={{ disabled: busy }}
                    style={[styles.settle, { borderColor: c.border }, busy && styles.disabled]}
                  >
                    <Text style={[typography.labelM, { color: c.ink }]}>Save name</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => { setNameDraft(null); setFailed(null); }}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel="Cancel"
                    accessibilityState={{ disabled: busy }}
                    style={[styles.settle, { borderColor: c.border }, busy && styles.disabled]}
                  >
                    <Text style={[typography.labelM, { color: c.ink }]}>Cancel</Text>
                  </Pressable>
                </View>
              </View>
            )}
            {p.bankLabel ? (
              <View style={styles.titleRow}>
                <Text style={[typography.bodyS, styles.grow, { color: c.mutedInk }]}>{`Bank name: ${p.bankLabel}`}</Text>
                <Pressable
                  onPress={() => saveName(null)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Use the bank's name"
                  style={[styles.remove, busy && styles.disabled]}
                >
                  <Text style={[typography.labelS, { color: c.primary }]}>{"Use the bank's name"}</Text>
                </Pressable>
              </View>
            ) : null}
            <Text
              style={[typography.numberM, styles.balance, { color: p.owedToUser > 0 ? c.successInk : p.owedToUser < 0 ? c.dangerInk : c.ink }]}
            >
              {balance}
            </Text>
            {p.owedToUser !== 0 && p.since ? (
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>{`Open since ${dayMonth(p.since)}`}</Text>
            ) : null}
            {p.paymentTxnId ? (
              <Pressable
                onPress={() => {
                  if (!p.paymentTxnId) return;
                  trackNavigation('transactions', 'contextual');
                  navigation.navigate('Transactions', {
                    filters: allPaymentsFilters({ personKey, label: p.label, paymentTxnId: p.paymentTxnId }, Date.now()),
                  });
                }}
                accessibilityRole="button"
                accessibilityLabel="Show all payments"
                style={styles.showAll}
              >
                <Text style={[typography.labelM, { color: c.primary }]}>Show all payments</Text>
              </Pressable>
            ) : null}
            {p.owedToUser > 0 ? (
              // Ask with a QR card (Sid 2026-12-10): only when they owe the user.
              <Pressable
                onPress={() => ask({ label: p.label, owed: p.owedToUser })}
                accessibilityRole="button"
                accessibilityLabel="Ask"
                style={styles.showAll}
              >
                <Text style={[typography.labelM, { color: c.primary }]}>Ask</Text>
              </Pressable>
            ) : null}
            {summaryText(p, null) ? (
              <Pressable
                onPress={() => void openSummary()}
                accessibilityRole="button"
                accessibilityLabel="Share summary"
                style={styles.showAll}
              >
                <Text style={[typography.labelM, { color: c.primary }]}>Share summary</Text>
              </Pressable>
            ) : null}
            {p.owedToUser !== 0 ? (
              // Settling here, any time: Insights only asks after the balance has been open 60 days.
              // "Let it go" is only for what they owe the user (D2).
              <View style={styles.settleRow}>
                {[
                  { text: p.owedToUser > 0 ? 'Paid in cash' : 'Paid them in cash', how: 'CASH' as const, done: 'Settled in cash.' },
                  ...(p.owedToUser > 0 ? [{ text: 'Let it go', how: 'LET_GO' as const, done: 'Let go.' }] : []),
                ].map((a) => (
                  <Pressable
                    key={a.how}
                    onPress={() => void save(() => peopleApi.settle(personKey, a.how), a.done)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={a.text}
                    accessibilityState={{ disabled: busy }}
                    style={[styles.settle, { borderColor: c.border }, busy && styles.disabled]}
                  >
                    <Text style={[typography.labelM, { color: c.ink }]}>{a.text}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}

            {p.timeline.length > 0 ? (
              <View style={styles.section}>
                <SectionHeading title="History" />
                <Card>
                  {p.timeline.map((item, i) => {
                    const entryId = item.entryId;
                    // People Part 13: an open loan (or split part) can say when it is due. An older server
                    // sends no open flag, and no due date is offered.
                    const canDue = item.open === true && (!!entryId || !!item.partId);
                    const due = item.open && item.dueDate ? dueLine(item.dueDate, today) : null;
                    return (
                      <View
                        key={entryId ?? item.partId ?? `${item.date}-${item.kind}-${item.txnId ?? i}`}
                        style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}
                      >
                        <Text style={[typography.bodyS, styles.date, { color: c.mutedInk }]}>{dayMonth(item.date)}</Text>
                        <View style={styles.grow}>
                          <Text style={[typography.bodyM, { color: c.ink }]}>{describe(item)}</Text>
                          {due ? (
                            <Text style={[typography.bodyS, { color: due.late ? c.warningInk : c.mutedInk }]}>{due.text}</Text>
                          ) : null}
                        </View>
                        {canDue ? (
                          <Pressable
                            onPress={() => setDueFor(item)}
                            disabled={busy}
                            accessibilityRole="button"
                            accessibilityLabel={`Due date for ${describe(item).toLowerCase()}`}
                            accessibilityState={{ disabled: busy }}
                            hitSlop={8}
                            style={[styles.remove, busy && styles.disabled]}
                          >
                            <Text style={[typography.labelS, { color: c.primary }]}>Due date</Text>
                          </Pressable>
                        ) : null}
                        {/* A share has no entry: it is undone on its bill. An older server sends no ids. */}
                        {entryId ? (
                          <Pressable
                            onPress={() => void save(() => peopleApi.deleteEntry(entryId), 'Undone.')}
                            disabled={busy}
                            accessibilityRole="button"
                            accessibilityLabel={`Undo ${describe(item).toLowerCase()}`}
                            accessibilityState={{ disabled: busy }}
                            hitSlop={8}
                            style={[styles.remove, busy && styles.disabled]}
                          >
                            <Text style={[typography.labelS, { color: c.primary }]}>Undo</Text>
                          </Pressable>
                        ) : null}
                      </View>
                    );
                  })}
                </Card>
              </View>
            ) : null}

            {p.rules.length > 0 ? (
              <View style={styles.section}>
                <SectionHeading title="Every month" />
                <Card>
                  {p.rules.map((r, i) => {
                    const name = r.billCategory ?? 'bill';
                    return (
                      <View
                        key={r.id}
                        style={[styles.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border }]}
                      >
                        <View style={styles.grow}>
                          <Text style={[typography.labelM, { color: c.ink }]}>{`${name} shares, every month`}</Text>
                          {r.billMerchant ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{r.billMerchant}</Text> : null}
                        </View>
                        <Pressable
                          onPress={() => void save(() => peopleApi.removeSplitRule(r.id))}
                          accessibilityRole="button"
                          accessibilityLabel={`Remove the ${name} rule`}
                          hitSlop={8}
                          style={styles.remove}
                        >
                          <Text style={[typography.labelS, { color: c.dangerInk }]}>Remove</Text>
                        </Pressable>
                      </View>
                    );
                  })}
                </Card>
              </View>
            ) : null}

            {/* Payee joins: one person the bank prints two ways. Shown only while the server offers it. */}
            {p.paymentTxnId ? (
              <View style={styles.section}>
                <PayeeJoinPicker txnId={p.paymentTxnId} subject="person" />
              </View>
            ) : null}

            <View style={styles.section}>
              <Card>
                <Pressable
                  onPress={() => setPicking(true)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Who is ${p.label} to you?`}
                  accessibilityValue={{ text: tagName(shownRelationship(p)) }}
                  accessibilityState={{ disabled: busy }}
                  style={[styles.row, busy && styles.disabled]}
                >
                  <Text style={[typography.labelM, styles.grow, { color: c.ink }]}>{`Who is ${p.label} to you?`}</Text>
                  <Text style={[typography.labelM, { color: c.primary }]}>{tagName(shownRelationship(p))}</Text>
                </Pressable>
                {relationshipHelper(shownRelationship(p), p.label) ? (
                  <Text style={[typography.bodyS, { color: c.mutedInk }]}>{relationshipHelper(shownRelationship(p), p.label)}</Text>
                ) : null}
              </Card>
            </View>
            <OptionPickerModal
              visible={picking}
              title={`Who is ${p.label} to you?`}
              options={[NONE]}
              groups={RELATIONSHIP_GROUPS.map((g) => ({ title: g.title, options: g.tags.map(relationshipLabel) }))}
              selected={tagName(shownRelationship(p))}
              onSelect={(name) => {
                setPicking(false);
                void chooseTag(tagOf(name));
              }}
              onClose={() => setPicking(false)}
            />
            {saved ? (
              <View style={styles.titleRow}>
                <Text style={[typography.bodyS, styles.grow, { color: c.successInk }]}>{saved}</Text>
                {undo ? (
                  <Pressable
                    onPress={() => void runUndo(undo)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel="Undo"
                    accessibilityState={{ disabled: busy }}
                    style={[styles.remove, busy && styles.disabled]}
                  >
                    <Text style={[typography.labelS, { color: c.primary }]}>Undo</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {failed ? (
              <Text accessibilityRole="alert" style={[typography.bodyS, { color: c.dangerInk }]}>{failed}</Text>
            ) : null}
          </>
        )}
      </ScrollView>
    </GlassScreen>
  );
}

/** People Part 13: the due date form, as a sheet over the person page. */
function DueDateSheet({ item, today, onClose, onSave }: {
  item: PersonTimelineItem; today: string; onClose: () => void; onSave: (dueDate: string | null) => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <AppModal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.flex}>
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <DueDateForm borrowed={item.kind === 'BORROWED'} loanDay={item.date} dueDate={item.dueDate ?? null} today={today}
            onCancel={onClose} onSave={onSave} />
        </GlassSurface>
      </View>
    </AppModal>
  );
}

/** The exact summary, shown before it leaves: it may carry the user's own notes. The share sheet
 *  opens over it, and it closes once the sheet is done: closing it first would leave iOS presenting
 *  the sheet from a screen that is going away. */
function SummaryPreview({ to, text, hasNotes, onClose }: { to: string; text: string; hasNotes: boolean; onClose: () => void }) {
  const c = useTheme();
  const insets = useSafeAreaInsets();
  const [sharing, setSharing] = useState(false);
  async function share() {
    setSharing(true);
    try {
      await Share.share({ message: text });
    } catch {
      // The share sheet could not open: nothing was sent.
    }
    onClose();
  }
  return (
    <AppModal visible animationType="slide" transparent onRequestClose={sharing ? () => {} : onClose}>
      <View style={styles.flex}>
        <Pressable
          style={styles.backdrop}
          onPress={sharing ? undefined : onClose}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <GlassSurface style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]} accessibilityViewIsModal>
          <Text style={[typography.cardTitle, { color: c.ink }]} accessibilityRole="header">{`Share with ${to}`}</Text>
          <View style={[styles.previewBox, { borderColor: c.border, backgroundColor: c.inputBg }]}>
            <Text selectable style={[typography.bodyM, { color: c.ink }]}>{text}</Text>
          </View>
          {hasNotes ? (
            <Text style={[typography.bodyS, { color: c.mutedInk }]}>Your notes on these payments are in it. Check it before you send it.</Text>
          ) : null}
          <Button label="Share" onPress={() => void share()} loading={sharing} />
          <Button label="Cancel" variant="link" onPress={onClose} disabled={sharing} />
        </GlassSurface>
      </View>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)' },
  sheet: {
    borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingHorizontal: spacing.md, paddingTop: spacing.md,
    gap: spacing.sm,
  },
  previewBox: { borderWidth: 1, borderRadius: radius.md, padding: spacing.sm },
  root: { flex: 1 },
  content: { padding: spacing.md, paddingBottom: spacing.xl },
  balance: { marginTop: spacing.xs },
  section: { marginTop: spacing.md },
  // 44pt minimum touch target (Apple HIG).
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingVertical: spacing.xs },
  date: { width: 52 },
  grow: { flex: 1 },
  showAll: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  remove: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.5 },
  settleRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  // 44pt minimum touch target (Apple HIG).
  settle: { minHeight: 44, paddingHorizontal: spacing.md, borderWidth: 1, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  renameForm: { marginBottom: spacing.sm },
  nameInput: { minHeight: 44, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: spacing.md, marginTop: spacing.xs },
});
