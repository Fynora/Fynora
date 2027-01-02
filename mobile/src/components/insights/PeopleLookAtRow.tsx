import { useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useQueryClient } from '@tanstack/react-query';
import { inflowApi, payeeJoinsApi, peopleApi, transactionsApi, type PeopleSuggestion } from '../../api/endpoints';
import { toUserMessage } from '../../lib/apiError';
import { fmtCurrency, fromLocalDateString, withSep } from '../../lib/format';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { GOT_CASH, GOT_CASH_HINT, fileAsCash } from '../../lib/gotCash';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { radius, spacing, typography, useTheme } from '../../theme';
import { CashForm, cashInDoubt, cashUnsure } from '../people/CashForm';

/** The system category a lent payment the user calls a gift goes under (spec §5, "Let it go"). For
 *  this payment only: one gift says nothing about the person's other payments, so nothing is learned. */
const GIFT_CATEGORY = 'Gifts & Donations';

interface Props {
  item: PeopleSuggestion;
  /** Today, YYYY-MM-DD: how long a balance has been open. */
  today: string;
  /** The built-in Paid back kind, for "Always do this"; null until the kinds have loaded. */
  paidBackKindId: string | null;
  /** The question was answered in another way ("Paid for something", "Gift"). */
  onAck: () => void;
  /** "Got it" and the "not now" answers, when they are to be handled apart. */
  onGotIt?: () => void;
  onPickBill: (item: PeopleSuggestion) => void;
  onAsk: (item: PeopleSuggestion) => void;
  /** "Paid for something": the payment, to give it a category. */
  onOpenPayment: (item: PeopleSuggestion) => void;
  /** After an answer is saved (the bill picker closes on it). */
  onAnswered?: () => void;
  /** REPEAT_CHECK "Split it": the screen opens the bill's split. Without it, the row offers "Got it" only. */
  onSplit?: (item: PeopleSuggestion) => void;
}

interface Chip {
  text: string;
  /** Spoken name, when the text alone would be ambiguous. */
  name?: string;
  primary?: boolean;
  /** An answer saved to the server: one at a time, then every figure refreshes. */
  write?: () => Promise<unknown>;
  /** Anything else: the screen's own handling. */
  onPress?: () => void;
}

/** "4 Oct": a day and a short month, Sep never Sept. */
function dayMonth(date: string): string {
  return withSep(fromLocalDateString(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }));
}

function daysBetween(from: string, to: string): number {
  return Math.round((fromLocalDateString(to).getTime() - fromLocalDateString(from).getTime()) / 86_400_000);
}

/**
 * One "Worth a look" row about money with people (spec §6 A-G; copy from the approved mockups of
 * 2026-10-18). Every answer goes to the server and refreshes every figure, since a share or a loan
 * moves spending and income; "Got it" and the "not now" answers go through the screen's own
 * acknowledgement, which hides the row at once. Nothing here changes a figure until tapped.
 */
/** Every answer here is to a question asked while the payment had none: the server refuses it
 *  rather than replace an answer given since (another tab, the person page). */
const ask = (txnId: string, direction: 'LENT' | 'PAID_BACK' | 'BORROWED' | 'REPAID', amount?: number, lentTxnId?: string) =>
  peopleApi.addEntry(txnId, direction, amount, lentTxnId, true);

/** A refusal with the server's own error code, not a dropped connection. */
function refusedByServer(err: unknown): boolean {
  const code = (err as { response?: { data?: { errorCode?: unknown } } } | null)?.response?.data?.errorCode;
  return typeof code === 'string' && code.length > 0;
}

export function PeopleLookAtRow({
  item, today, paidBackKindId, onAck, onGotIt = onAck, onPickBill, onAsk, onOpenPayment, onAnswered, onSplit,
}: Props) {
  const c = useTheme();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  // The guard itself: state only disables the chips on the next render, too late for two taps in one frame.
  const saving = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  // "No, it's not a share": what the credit was, asked in place (spec §6 D).
  const [notAShare, setNotAShare] = useState(false);
  // SETTLE and SETTLE_OWED, after "Paid in cash": how much, asked in place.
  const [cashOpen, setCashOpen] = useState(false);
  // PART_CHECK, after Yes on money from another id than the typed-in person's: "Same person?", asked once.
  // Nothing is saved until that answer: a saved payment would let the change poll reload the questions
  // and drop this one before it is answered.
  const [joinAsk, setJoinAsk] = useState(false);
  // The part was paid but the join then failed: a second try joins without paying twice.
  const [partPaid, setPartPaid] = useState(false);

  const amount = fmtCurrency(item.amount);
  const label = item.label;
  const txnId = item.txnId ?? '';
  // Signed as a balance is: a SETTLE_OWED question carries what the user owes as a plain amount.
  const owed = (item.kind === 'SETTLE_OWED' ? -1 : 1) * (item.owed ?? item.amount);

  async function answer(write: () => Promise<unknown>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(null);
    try {
      await write();
      hapticSuccess();
      invalidateFinancialData(queryClient);
      onAnswered?.();
    } catch (err) {
      hapticError();
      // The server's own sentence when it refuses (a sender it cannot tell apart, nothing left).
      setFailed((cashOpen ? cashUnsure(err) : null) ?? toUserMessage(err, "We couldn't save that. Please try again."));
      // The server refused because things changed since this question was asked (answered in another
      // tab, say): reload the questions, so a stale one is replaced instead of refusing every tap.
      // Cash with no answer may be saved already: what is owed is read again before more is typed.
      const cashDoubt = cashOpen && cashInDoubt(err) !== null;
      if (cashDoubt) setCashOpen(false);
      if (cashDoubt || refusedByServer(err)) invalidateFinancialData(queryClient);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const gotIt = (text = 'Got it'): Chip => ({ text, name: `${text}: ${label}`, onPress: onGotIt });
  const owedOrBorrowed = (part?: number): Chip[] => [
    { text: 'They owed you', write: (() => ask(txnId, 'PAID_BACK', part)) },
    { text: 'Borrowed', write: (() => ask(txnId, 'BORROWED', part)) },
  ];

  let icon: keyof typeof Ionicons.glyphMap = 'arrow-down';
  let line: string;
  let question: string | null = null;
  let chips: Chip[];

  switch (item.kind) {
    case 'SHARE_CHECK':
      line = `${amount} from ${label}${item.date ? ` on ${dayMonth(item.date)}` : ''}.`
        + (item.category ? ` You filed it under ${item.category}.` : '');
      if (notAShare) {
        question = 'What was it, then?';
        // A loan answer needs a sender Fynora can tell apart; an older server sends no flag.
        chips = [...(item.trackable !== false ? owedOrBorrowed() : []), gotIt('Something else')];
      } else {
        question = 'Is it their share of a bill you paid?';
        chips = [
          { text: 'Yes, link it to a bill', primary: true, onPress: () => onPickBill(item) },
          { text: "No, it's not a share", onPress: () => setNotAShare(true) },
          gotIt('Leave as it is'),
        ];
      }
      break;
    case 'LEFTOVER_CHECK':
      line = `${amount} of ${label}'s payment${item.date ? ` on ${dayMonth(item.date)}` : ''} is left after the bills it paid toward.`;
      question = 'What was the rest?';
      chips = [...owedOrBorrowed(item.amount), gotIt()];
      break;
    case 'LENT_CHECK':
      icon = 'arrow-up';
      line = `${amount} to ${label}${item.date ? ` on ${dayMonth(item.date)}` : ''}. Nothing back yet.`;
      question = 'What was it?';
      chips = [
        { text: `Lent to ${label}`, primary: true, write: (() => ask(txnId, 'LENT')) },
        { text: 'Paid for something', onPress: () => { onOpenPayment(item); onAck(); } },
        { text: 'Gift', write: (async () => { await transactionsApi.updateCategory(txnId, GIFT_CATEGORY, 'ONLY_THIS'); onAck(); }) },
        { text: GOT_CASH, write: async () => { await fileAsCash(txnId); onAck(); } },
        gotIt(),
      ];
      break;
    case 'PAYBACK_CHECK':
      line = `${amount} from ${label}${item.date ? ` on ${dayMonth(item.date)}` : ''}.`;
      question = item.owed != null
        ? `Paying back what you lent? ${label} owes you ${fmtCurrency(item.owed)}.`
        : 'Paying back what you lent?';
      chips = [
        {
          text: 'Yes, paid back',
          primary: true,
          // The second form (spec §6 C): the earlier payment becomes the loan this pays back. One
          // request saves both or neither (spec Part 6); an older server ignores lentTxnId and says so
          // by leaving lentEntryId out, and then the earlier payment is answered on its own as before.
          write: (async () => {
            if (!item.relatedTxnId) {
              await ask(txnId, 'PAID_BACK');
              return;
            }
            const saved = await ask(txnId, 'PAID_BACK', undefined, item.relatedTxnId);
            if (!saved?.lentEntryId) await ask(item.relatedTxnId, 'LENT');
          }),
        },
        gotIt('Something else'),
      ];
      break;
    case 'PART_CHECK': {
      const part = item.part;
      const bill = `the ${item.category ?? ''}${item.category ? ' ' : ''}bill${part?.billDate ? ` on ${dayMonth(part.billDate)}` : ''}`;
      line = `${amount} from ${label}${item.date ? ` on ${dayMonth(item.date)}` : ''}.`;
      if (!part) {
        // A server that sends the kind always sends the part; nothing to pay without it.
        chips = [gotIt()];
        break;
      }
      const pay = async () => {
        if (partPaid) return;
        await peopleApi.payPart(part.partId, { creditId: txnId });
        setPartPaid(true);
      };
      if (joinAsk) {
        question = `Is ${label} the same person as ${part.label}?`;
        chips = [
          {
            text: 'Yes, same person',
            primary: true,
            write: async () => {
              await pay();
              await payeeJoinsApi.join(txnId, { mainKey: part.personKey }, null);
            },
          },
          { text: 'No', write: pay },
        ];
        break;
      }
      question = part.samePerson
        ? `Paying their part of ${bill}? ${label} has ${fmtCurrency(item.owed ?? 0)} left to pay.`
        : `Is this ${part.label} paying their part of ${bill} (${fmtCurrency(item.owed ?? 0)})?`;
      chips = [
        part.canJoin
          // A same-person question follows; the part is paid with that answer.
          ? { text: "Yes, it's their part", primary: true, onPress: () => setJoinAsk(true) }
          : { text: "Yes, it's their part", primary: true, write: pay },
        gotIt('Something else'),
      ];
      break;
    }
    case 'SETTLE': {
      icon = 'hourglass-outline';
      const days = item.date ? daysBetween(item.date, today) : null;
      // People Part 13: asked because a due date passed -- say that date, not how long it has been open.
      const when = item.dueDate ? `, was due ${dayMonth(item.dueDate)}` : days != null ? `, ${days} days` : '';
      line = `${label} owes you ${fmtCurrency(item.owed ?? item.amount)}${when}.`;
      chips = [
        { text: `Ask ${label}`, primary: true, onPress: () => onAsk(item) },
        { text: 'Paid in cash', onPress: () => setCashOpen(true) },
        { text: 'Let it go', write: (() => peopleApi.settle(item.personKey, 'LET_GO')) },
        gotIt('Keep waiting'),
      ];
      break;
    }
    case 'REPAY_CHECK':
      icon = 'arrow-up';
      line = `${amount} to ${label}${item.date ? ` on ${dayMonth(item.date)}` : ''}.`;
      question = item.owed != null
        ? `Paying back what you borrowed? You owe ${label} ${fmtCurrency(item.owed)}.`
        : 'Paying back what you borrowed?';
      chips = [
        { text: 'Yes, paid back', primary: true, write: (() => ask(txnId, 'REPAID')) },
        { text: GOT_CASH, write: async () => { await fileAsCash(txnId); onAck(); } },
        gotIt('Something else'),
      ];
      break;
    case 'SETTLE_OWED': {
      icon = 'hourglass-outline';
      const days = item.date ? daysBetween(item.date, today) : null;
      // People Part 13: asked because a due date passed -- say that date, not how long it has been open.
      const when = item.dueDate ? `, was due ${dayMonth(item.dueDate)}` : days != null ? `, ${days} days` : '';
      line = `You owe ${label} ${fmtCurrency(item.owed ?? item.amount)}${when}.`;
      // "They let it go" is not offered for what the user owes (D2).
      chips = [
        { text: 'Paid them in cash', primary: true, onPress: () => setCashOpen(true) },
        gotIt('Keep it open'),
      ];
      break;
    }
    case 'EVERY_MONTH':
      icon = 'repeat';
      line = `${label} sent a share in other months too. Link their ${item.category ?? 'bill'} shares every month?`;
      chips = [
        {
          text: 'Every month',
          primary: true,
          write: (() => peopleApi.addSplitRule(txnId, item.relatedTxnId ?? '')),
        },
        gotIt('Just this one'),
      ];
      break;
    case 'REPEAT_CHECK':
      // People Part 7c: owed is what the repeated By amount parts add up to, amount the new bill. No owed:
      // refused for another reason (a typed-in person with no name now), so no total is given.
      icon = 'repeat';
      line = `${item.category ?? 'Bill'} ${amount} to ${label}${item.date ? ` on ${dayMonth(item.date)}` : ''} wasn't split`
        + (item.owed != null ? `: the parts you repeat add up to ${fmtCurrency(item.owed)}.` : ' the way you repeat it.');
      question = 'Split it yourself?';
      chips = [
        ...(onSplit ? [{ text: 'Split it', primary: true, onPress: () => onSplit(item) }] : []),
        gotIt(),
      ];
      break;
    case 'ALWAYS_PERSON':
      icon = 'checkmark-done';
      line = `${amount} from ${label} was money paid back.`;
      question = `Count money from ${label} as paid back every time?`;
      chips = [
        ...(paidBackKindId
          ? [{
              text: `Always do this for ${label}`,
              primary: true,
              write: (() => inflowApi.setChoice(txnId, paidBackKindId, 'SENDER')),
            }]
          : []),
        gotIt('Ask each time'),
      ];
      break;
  }

  return (
    <View style={styles.row}>
      <View style={styles.rowHead}>
        <View style={[styles.icon, { backgroundColor: c.primaryLight }]}>
          <Ionicons name={icon} size={16} color={c.primary} />
        </View>
        <View style={styles.text}>
          <Text style={[typography.bodyM, { color: c.ink }]}>{line}</Text>
          {question ? <Text style={[typography.labelM, { color: c.ink }]}>{question}</Text> : null}
        </View>
      </View>
      {cashOpen ? (
        <View style={styles.cash}>
          <CashForm label={label} owed={owed} busy={busy} onCancel={() => setCashOpen(false)}
            onSave={(cash) => void answer(async () => { await peopleApi.payCash(item.personKey, cash, owed); setCashOpen(false); })} />
        </View>
      ) : <View style={styles.actions}>
        {chips.map((chip) => (
          <Pressable
            key={chip.text}
            onPress={() => (chip.write ? answer(chip.write) : chip.onPress?.())}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={chip.name ?? chip.text}
            accessibilityState={{ disabled: busy }}
            style={[
              styles.chip,
              chip.primary
                ? { backgroundColor: c.primary, borderColor: c.primary }
                : { borderColor: c.border },
              busy && styles.busy,
            ]}
          >
            <Text style={[typography.labelS, { color: chip.primary ? c.onPrimary : c.ink }]}>{chip.text}</Text>
          </Pressable>
        ))}
      </View>}
      {!cashOpen && chips.some((chip) => chip.text === GOT_CASH) ? (
        <Text style={[typography.bodyS, styles.hint, { color: c.mutedInk }]}>{GOT_CASH_HINT}</Text>
      ) : null}
      {failed ? (
        <Text accessibilityRole="alert" style={[typography.bodyS, styles.error, { color: c.dangerInk }]}>
          {failed}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingVertical: spacing.sm, gap: spacing.xs },
  rowHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 44 },
  icon: { width: 28, height: 28, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, paddingLeft: 28 + spacing.sm },
  // 44pt minimum touch target (Apple HIG), as the other Worth a look chips.
  chip: {
    minHeight: 44, paddingHorizontal: spacing.md, borderWidth: 1, borderRadius: radius.xl,
    alignItems: 'center', justifyContent: 'center',
  },
  cash: { paddingLeft: 28 + spacing.sm },
  busy: { opacity: 0.5 },
  hint: { paddingLeft: 28 + spacing.sm },
  error: { paddingLeft: 28 + spacing.sm },
});
