import { useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { peopleApi, transactionsApi } from '../../api/endpoints';
import { toUserMessage } from '../../lib/apiError';
import { fmtCurrency, fromLocalDateString, withSep } from '../../lib/format';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { GOT_CASH, GOT_CASH_HINT, fileAsCash, isFiledAsCash } from '../../lib/gotCash';
import { exactRupees } from '../../lib/shareAmount';
import { reimbursementLine } from '../../lib/reimbursement';
import { radius, spacing, typography, useTheme } from '../../theme';
import type { Transaction } from '../../types';
import { WhosePicker } from './WhosePicker';
import { EventChooser } from './EventChooser';
import { DueDateForm } from './DueDateForm';
import { dueLine, todayLocal } from '../../lib/dueDate';

interface Props {
  transaction: Transaction;
  /** A credit: pick the bill it is a share of. The host closes its own sheet first. */
  onShareOfABill: () => void;
  /** A bill: pick whose money was a share of it (an older server's "Split this"; the Split sheet's
   *  "Link it" reaches the same picker through the host). */
  onSplit: () => void;
  /** A bill: the Split sheet (people Part 7). The host closes its own sheet first. */
  onSplitBill: () => void;
  /** The person's page, by their key. */
  onOpenPerson: (personKey: string) => void;
  /** A trip's screen (people spec Part 16). The host closes its own sheet first. */
  onOpenEvent: (eventId: string) => void;
  /** The payment's category was changed here: the details around this section show the new one. */
  onChanged: (transaction: Transaction) => void;
}

function dayMonth(date: string): string {
  return withSep(fromLocalDateString(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
}

/**
 * The people part of a transaction's details (spec §7, "Bill"): a bill shows what was paid, the
 * user's share and each share with Undo (screen 4 of the share mockup); any expense can be split; a
 * payment to a person can be marked lent; money from a person can be a share of a bill, paid back or
 * borrowed. A transfer, refund or card payment is none of these, and shows nothing.
 */
/** The loan answer already on a payment, as its section says it. */
const ANSWER_WORDS: Record<string, string> = {
  LENT: 'Marked as lent', PAID_BACK: 'Marked as paid back', BORROWED: 'Marked as borrowed', REPAID: 'Marked as paid back to them',
};

export function PeopleTransactionSection({ transaction: t, onShareOfABill, onSplit, onSplitBill, onOpenPerson, onOpenEvent, onChanged }: Props) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [saved, setSaved] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [undoingSplit, setUndoingSplit] = useState(false);
  const [editingDue, setEditingDue] = useState(false);
  // Whether the user just said, or took back, "I got cash for this" here; null: neither yet.
  const [gotCash, setGotCash] = useState<boolean | null>(null);
  const inFlight = useRef(false);

  const plain = t.reconciliationStatus === 'OK';
  const isBill = t.type === 'EXPENSE' && plain;
  const incoming = t.type === 'INCOME' && plain;
  // A payment to or from a person, or a "Not sure" one whose bank details name no one, which the user
  // can say is someone's (People Part 5): only these have a People row worth asking for.
  const mayBeAPerson = t.counterpartyType === 'PERSON' || (t.counterpartyType === 'UNKNOWN' && t.canChoosePerson === true);
  // An older server has no such endpoint: the shares are then simply not shown.
  const sharesQ = useQuery({
    queryKey: ['people', 'bill', t.id],
    queryFn: () => peopleApi.billShares(t.id),
    enabled: isBill,
    retry: false,
  });
  // Whether Fynora can tell who this payment was with, who, and what the user already answered on it.
  // An older server has no such endpoint: the section then offers what it always did.
  const rowQ = useQuery({
    queryKey: ['people', 'payment', t.id],
    queryFn: () => peopleApi.paymentPeople(t.id),
    enabled: plain && mayBeAPerson,
    retry: false,
  });

  // People spec Part 7: the bill's split. An older server has none: "Split this" then links money in.
  const splitQ = useQuery({
    queryKey: ['people', 'split', t.id],
    queryFn: () => peopleApi.billSplit(t.id),
    enabled: isBill,
    retry: false,
  });
  const split = splitQ.data;
  const isSplit = split?.mode != null;

  if (!isBill && !(incoming && mayBeAPerson)) return null;

  async function save(write: () => Promise<unknown>, done: string | null) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    try {
      await write();
      hapticSuccess();
      invalidateFinancialData(queryClient);
      setSaved(done);
      // The button pressed may be gone after the refresh (an Undo is): say the outcome out loud.
      if (done) AccessibilityInfo.announceForAccessibility(done);
    } catch (err) {
      hapticError();
      setFailed(toUserMessage(err, "We couldn't save that. Please try again."));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  const shares = sharesQ.data ?? [];
  const row = rowQ.data;
  const person = row?.person ?? null;
  // A "Not sure" payment counts as a person's once the user said whose it is.
  const isPerson = t.counterpartyType === 'PERSON' || row?.personChosen === true;
  const fromPerson = incoming && isPerson;
  const answer = row?.answer ?? null;
  // People Part 13: an open Lent or Borrowed loan says when it is due, and it is changed here.
  const loanOpen = row?.answerOpen === true && (answer?.direction === 'LENT' || answer?.direction === 'BORROWED');
  const today = todayLocal();
  // Loan answers wait for the row, so a button the server would refuse never flashes up; an older
  // server's failure brings back today's rules.
  const canAnswer = row ? row.trackable : rowQ.isError;
  const lentOrRepaid = answer?.direction === 'LENT' || answer?.direction === 'REPAID';
  const notAnswered = (direction: string) => answer?.direction !== direction;
  // A payment out that can carry a loan answer, not yet answered either way.
  const payOut = isBill && isPerson && canAnswer && shares.length === 0 && !lentOrRepaid && !isSplit && !gotCash;
  // Needs no one payee, unlike a loan: nothing is kept about the person. It waits for the row all the
  // same, so it never shows on a payment already answered.
  const canSayCash = isBill && isPerson && (row !== undefined || rowQ.isError) && !answer && shares.length === 0 && !isSplit
    && !(gotCash ?? isFiledAsCash(t.categoryName));
  // The user owes this person: paying them is paying back (an older server sends no balance).
  const owesThem = (row?.owedToUser ?? 0) < 0;
  const cameBack = shares.reduce((sum, s) => sum + s.amount, 0);
  const amount = Math.abs(t.amount);
  // Money in that is already someone's share of a bill: only what is left beside the shares can be
  // answered (the server refuses the whole, which would have deleted the shares). An older server
  // sends no figure: the whole payment, as before.
  const shared = fromPerson ? row?.shared ?? 0 : 0;
  const leftover = Math.round((amount - shared) * 100) / 100;
  const allShared = shared > 0 && leftover <= 0;
  const part = shared > 0 && leftover > 0 ? leftover : undefined;
  const answerWith = (direction: 'PAID_BACK' | 'BORROWED') =>
    part === undefined ? peopleApi.addEntry(t.id, direction) : peopleApi.addEntry(t.id, direction, part);

  const cashSaid = (said: boolean) => (now: Transaction) => {
    setGotCash(said);
    onChanged(now);
  };

  // `then`: another sheet or page. `write`: an answer saved here, with what to say once saved.
  type Go = { then: () => void } | { write: () => Promise<unknown>; done: string };
  const actions: { label: string; icon: keyof typeof Ionicons.glyphMap; go: Go }[] = [
    // A lent bill is not a shared bill (the server refuses the link).
    // Once split, the summary's Edit opens it; a bill the server says can't be split offers nothing.
    ...(isBill && !lentOrRepaid && !isSplit && !gotCash && split?.canSplit !== false
      ? [{ label: 'Split this', icon: 'people-outline' as const, go: { then: () => (splitQ.isError ? onSplit() : onSplitBill()) } }]
      : []),
    // A bill with shares is not a loan (the server refuses it). Once answered either way, the answer
    // line and its Undo say it; to someone the user owes, it is a repayment, not a loan (Part 3).
    ...(payOut && !owesThem
      ? [{ label: 'Lent', icon: 'arrow-up-outline' as const, go: { write: () => peopleApi.addEntry(t.id, 'LENT'), done: 'Saved as lent.' } }]
      : []),
    ...(payOut && owesThem
      ? [{ label: 'Paid them back', icon: 'arrow-up-outline' as const, go: { write: () => peopleApi.addEntry(t.id, 'REPAID'), done: 'Saved as paid back to them.' } }]
      : []),
    ...(canSayCash
      ? [{ label: GOT_CASH, icon: 'cash-outline' as const, go: { write: () => fileAsCash(t.id).then(cashSaid(true)), done: 'Saved as Cash Withdrawal. What you owe each other is unchanged.' } }]
      : []),
    ...(fromPerson ? [{ label: 'Share of a bill', icon: 'receipt-outline' as const, go: { then: onShareOfABill } }] : []),
    ...(fromPerson && canAnswer && !allShared && notAnswered('PAID_BACK')
      ? [{ label: 'Paid back', icon: 'arrow-down-outline' as const, go: { write: () => answerWith('PAID_BACK'), done: 'Saved as paid back.' } }]
      : []),
    ...(fromPerson && canAnswer && !allShared && notAnswered('BORROWED')
      ? [{ label: 'Borrowed', icon: 'swap-vertical-outline' as const, go: { write: () => answerWith('BORROWED'), done: 'Saved as borrowed.' } }]
      : []),
    ...(person ? [{ label: `See ${person.label}`, icon: 'person-outline' as const, go: { then: () => onOpenPerson(person.personKey) } }] : []),
  ];
  // People spec Part 5: the user can say whose an unclear payment is (an older server can't).
  const canChoose = row?.canChoosePerson === true;
  const chosen = row?.personChosen === true;
  // Fynora can't tell who this was with: say so where the loan answers would be.
  const unclear = row?.trackable === false && !chosen
    ? (canChoose
      ? (incoming
        ? "Your bank didn't show who this came from. Say whose payment it is to keep track of a loan."
        : "Your bank didn't show who this was paid to. Say whose payment it is to keep track of a loan.")
      : (incoming
        ? "Your bank didn't show who this came from clearly enough to keep track of a loan."
        : "Your bank didn't show who this was paid to clearly enough to keep track of a loan."))
    : null;
  const pick = (who: { personKey: string } | { newName: string }) =>
    void save(() => peopleApi.choosePerson(t.id, who).then(() => setPicking(false)), 'Saved.');
  const sharedLine = !canAnswer ? null
    : part !== undefined ? `${fmtCurrency(shared)} of this is a share of a bill, so Paid back and Borrowed are for the other ${fmtCurrency(leftover)}.`
    : allShared ? 'All of this is linked as shares of bills. Undo a share on its bill to mark it paid back or borrowed.'
    : null;

  return (
    <View style={styles.section}>
      <Text style={[typography.labelS, styles.heading, { color: c.mutedInk }]}>With people</Text>
      {/* Trips (people spec Part 16): only the user's own plain payments go in an event. */}
      {isBill ? <EventChooser billId={t.id} onOpen={onOpenEvent} /> : null}
      {split && isSplit ? (
        <View style={[styles.shares, { borderColor: c.border }]}>
          <View style={styles.shareRow}>
            <Text style={[typography.numberS, styles.shareText, { color: c.ink }]}>
              {split.reimburse && split.parts[0] ? reimbursementLine(split.parts[0])
                : `Split with ${split.parts.length} · your share ${exactRupees(split.yourShare)}`}
            </Text>
            <Pressable
              onPress={onSplitBill}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={split.reimburse ? 'Edit the reimbursement' : 'Edit the split'}
              accessibilityState={{ disabled: busy }}
              hitSlop={8}
              style={[styles.undo, busy && styles.disabled]}
            >
              <Text style={[typography.labelS, { color: c.primary }]}>Edit</Text>
            </Pressable>
            {undoingSplit ? null : (
              <Pressable
                onPress={() => setUndoingSplit(true)}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={split.reimburse ? 'Undo' : 'Undo split'}
                accessibilityState={{ disabled: busy }}
                hitSlop={8}
                style={[styles.undo, busy && styles.disabled]}
              >
                <Text style={[typography.labelS, { color: c.primary }]}>{split.reimburse ? 'Undo' : 'Undo split'}</Text>
              </Pressable>
            )}
          </View>
          {undoingSplit ? (
            <View style={styles.confirm}>
              <Text style={[typography.bodyS, { color: c.ink }]}>
                {split.reimburse ? 'Undo this? It is no longer reimbursable, and any payment marked on it is removed.'
                  : 'Undo this split? Its parts, and any payments marked on them, are removed.'}
              </Text>
              <View style={styles.shareRow}>
                <Pressable
                  onPress={() => void save(async () => {
                    await peopleApi.undoBillSplit(t.id);
                    setUndoingSplit(false);
                    await queryClient.invalidateQueries({ queryKey: ['people', 'split', t.id] });
                  }, split.reimburse ? 'Undone.' : 'Split undone.')}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Yes, undo it"
                  accessibilityState={{ disabled: busy }}
                  style={[styles.undo, busy && styles.disabled]}
                >
                  <Text style={[typography.labelS, { color: c.dangerInk }]}>Yes, undo it</Text>
                </Pressable>
                <Pressable
                  onPress={() => setUndoingSplit(false)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Keep it"
                  style={styles.undo}
                >
                  <Text style={[typography.labelS, { color: c.primary }]}>Keep it</Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      ) : null}
      {isBill && shares.length > 0 ? (
        <View style={[styles.shares, { borderColor: c.border }]}>
          <Text style={[typography.numberS, { color: c.ink }]}>{`Your share ${fmtCurrency(split && isSplit ? split.yourShare : Math.max(0, amount - cameBack))}`}</Text>
          <Text style={[typography.bodyS, { color: c.mutedInk }]}>{`Paid ${fmtCurrency(amount)} · ${fmtCurrency(cameBack)} came back`}</Text>
          {shares.map((s) => (
            <View key={s.creditId} style={styles.shareRow}>
              <Text style={[typography.bodyM, styles.shareText, { color: c.ink }]}>{`${s.label} · ${dayMonth(s.date)}`}</Text>
              <Text style={[typography.numberS, { color: c.successInk }]}>{`+${fmtCurrency(s.amount)}`}</Text>
              {s.fromRule ? (
                // A rule's share is undone by removing the rule, on the person's page.
                <Text style={[typography.labelS, styles.undo, { color: c.mutedInk }]}>Every month</Text>
              ) : (
                <Pressable
                  onPress={() => void save(() => peopleApi.unlink(s.creditId, t.id), null)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel={`Undo the share from ${s.label}`}
                  hitSlop={8}
                  style={styles.undo}
                >
                  <Text style={[typography.labelS, { color: c.primary }]}>Undo</Text>
                </Pressable>
              )}
            </View>
          ))}
        </View>
      ) : null}
      {gotCash ? (
        <View style={[styles.shareRow, styles.answer]}>
          <Text style={[typography.bodyM, styles.shareText, { color: c.ink }]}>You got cash for this</Text>
          <Pressable
            onPress={() => void save(() => transactionsApi.undoCategory(t.id).then(cashSaid(false)), 'Undone.')}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Undo got cash for this"
            accessibilityState={{ disabled: busy }}
            hitSlop={8}
            style={[styles.undo, busy && styles.disabled]}
          >
            <Text style={[typography.labelS, { color: c.primary }]}>Undo</Text>
          </Pressable>
        </View>
      ) : null}
      {answer ? (
        // Undo needs no identity check, so it shows even on a payment Fynora can't tell apart.
        <View style={[styles.shareRow, styles.answer]}>
          <View style={styles.shareText}>
            <Text style={[typography.bodyM, { color: c.ink }]}>
              {`${ANSWER_WORDS[answer.direction] ?? 'Answered'} · ${fmtCurrency(answer.amount)}`}
            </Text>
            {loanOpen && answer.dueDate ? (() => {
              const due = dueLine(answer.dueDate, today);
              return <Text style={[typography.bodyS, { color: due.late ? c.warningInk : c.mutedInk }]}>{due.text}</Text>;
            })() : null}
          </View>
          {loanOpen ? (
            <Pressable
              onPress={() => setEditingDue(true)}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel="Due date for this loan"
              accessibilityState={{ disabled: busy }}
              hitSlop={8}
              style={[styles.undo, busy && styles.disabled]}
            >
              <Text style={[typography.labelS, { color: c.primary }]}>Due date</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void save(() => peopleApi.deleteEntry(answer.id), 'Undone.')}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={`Undo ${(ANSWER_WORDS[answer.direction] ?? 'the answer').toLowerCase()}`}
            accessibilityState={{ disabled: busy }}
            hitSlop={8}
            style={[styles.undo, busy && styles.disabled]}
          >
            <Text style={[typography.labelS, { color: c.primary }]}>Undo</Text>
          </Pressable>
        </View>
      ) : null}
      {answer && loanOpen && editingDue ? (
        // Inline: this section already sits in a sheet, and a second native modal over it freezes iOS.
        <View style={[styles.dueBox, { borderColor: c.border }]}>
          <DueDateForm borrowed={answer.direction === 'BORROWED'} loanDay={t.date} dueDate={answer.dueDate ?? null}
            today={today} busy={busy} onCancel={() => setEditingDue(false)}
            onSave={(d) => {
              setEditingDue(false);
              void save(() => peopleApi.setEntryDueDate(answer.id, d), 'Saved.');
            }} />
        </View>
      ) : null}
      {chosen && person ? (
        <View style={[styles.shareRow, styles.answer]}>
          <View style={styles.shareText}>
            <Text style={[typography.bodyM, { color: c.ink }]}>{`You said this was ${person.label}'s payment.`}</Text>
            {/* The answer was saved under this person: the server refuses a change until it is undone. */}
            {answer ? (
              <Text style={[typography.bodyS, { color: c.mutedInk }]}>Undo the answer first to change whose payment this is.</Text>
            ) : null}
          </View>
          {answer ? null : (<>
          <Pressable
            onPress={() => { setSaved(null); setFailed(null); setPicking(true); }}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Change whose payment this is"
            accessibilityState={{ disabled: busy }}
            hitSlop={8}
            style={[styles.undo, busy && styles.disabled]}
          >
            <Text style={[typography.labelS, { color: c.primary }]}>Change</Text>
          </Pressable>
          <Pressable
            onPress={() => void save(() => peopleApi.clearPerson(t.id), 'Done. Fynora no longer says whose payment this is.')}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Not their payment"
            accessibilityState={{ disabled: busy }}
            hitSlop={8}
            style={[styles.undo, busy && styles.disabled]}
          >
            <Text style={[typography.labelS, { color: c.primary }]}>Not their payment</Text>
          </Pressable>
          </>)}
        </View>
      ) : null}
      {picking ? (
        <WhosePicker txnId={t.id} disabled={busy} onPick={pick} onClose={() => setPicking(false)} />
      ) : (
      <View>
        {canChoose && !chosen ? (
          <Pressable
            onPress={() => { setSaved(null); setFailed(null); setPicking(true); }}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel="Whose payment is this?"
            accessibilityState={{ disabled: busy }}
            style={[styles.action, { borderBottomColor: c.border }, busy && styles.disabled]}
          >
            <Ionicons name="person-add-outline" size={20} color={c.ink} style={styles.actionIcon} />
            <Text style={[styles.actionLabel, { color: c.ink }]}>Whose payment is this?</Text>
            <Ionicons name="chevron-forward" size={18} color={c.muted} />
          </Pressable>
        ) : null}
        {actions.map(({ label, icon, go }) => (
          <Pressable
            key={label}
            onPress={() => ('then' in go ? go.then() : void save(go.write, go.done))}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled: busy }}
            style={[styles.action, { borderBottomColor: c.border }, busy && styles.disabled]}
          >
            <Ionicons name={icon} size={20} color={c.ink} style={styles.actionIcon} />
            <Text style={[styles.actionLabel, { color: c.ink }]}>{label}</Text>
            <Ionicons name="chevron-forward" size={18} color={c.muted} />
          </Pressable>
        ))}
      </View>
      )}
      {canSayCash && !picking ? <Text style={[typography.bodyS, styles.status, { color: c.mutedInk }]}>{GOT_CASH_HINT}</Text> : null}
      {unclear ? <Text style={[typography.bodyS, styles.status, { color: c.mutedInk }]}>{unclear}</Text> : null}
      {sharedLine ? <Text style={[typography.bodyS, styles.status, { color: c.mutedInk }]}>{sharedLine}</Text> : null}
      {saved ? <Text style={[typography.bodyS, styles.status, { color: c.successInk }]}>{saved}</Text> : null}
      {failed ? (
        <Text accessibilityRole="alert" style={[typography.bodyS, styles.status, { color: c.dangerInk }]}>
          {failed}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  dueBox: { borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, marginBottom: spacing.sm },
  section: { marginBottom: spacing.md },
  heading: { marginBottom: spacing.xs },
  shares: { borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, marginBottom: spacing.sm, gap: 2 },
  shareRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  shareText: { flex: 1 },
  // 44pt minimum touch target (Apple HIG).
  undo: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  action: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  actionIcon: { marginRight: spacing.sm },
  actionLabel: { fontSize: 15, flex: 1 },
  disabled: { opacity: 0.5 },
  status: { marginTop: spacing.xs },
  answer: { marginBottom: spacing.xs },
  confirm: { gap: spacing.xs },
});
