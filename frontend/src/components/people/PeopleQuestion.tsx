import { useRef, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, CheckCheck, Hourglass, Repeat, type LucideIcon } from 'lucide-react';
import { inflowApi, payeeJoinsApi, peopleApi, transactionsApi, type PeopleSuggestion } from '../../api/endpoints';
import { Button } from '../../design-system';
import { useInvalidateMoneyFigures } from '../../lib/invalidateMoneyFigures';
import { GOT_CASH, GOT_CASH_HINT, fileAsCash } from '../../lib/gotCash';
import { dayMonth, daysBetween, rupees, serverMessage } from '../../lib/people';
import { CashForm, cashInDoubt, cashUnsure } from './CashForm';

/** The system category a lent payment the user calls a gift goes under (spec §5, "Let it go"). For
 *  this payment only: one gift says nothing about the person's other payments, so nothing is learned. */
const GIFT_CATEGORY = 'Gifts & Donations';

interface Props {
  item: PeopleSuggestion;
  /** Today, YYYY-MM-DD: how long a balance has been open. */
  today: string;
  /** The built-in Paid back kind, for "Always do this"; null until the kinds have loaded. */
  paidBackKindId: string | null;
  onAck: () => void;
  /** The "not now" answers ("Got it", "Keep waiting", ...), when the page offers them an undo; else
   *  they go through onAck like the rest. */
  onGotIt?: () => void;
  onPickBill: (item: PeopleSuggestion) => void;
  onAsk: (item: PeopleSuggestion) => void;
  /** "Paid for something": the payment, to give it a category. */
  onOpenPayment: (item: PeopleSuggestion) => void;
  /** After an answer is saved: the page re-reads what it shows. */
  onAnswered?: () => void;
  /** REPEAT_CHECK "Split it": the page opens the bill's split. Without it, the row offers "Got it" only. */
  onSplit?: (item: PeopleSuggestion) => void;
}

interface Choice {
  text: string;
  /** Spoken name, when the text alone would be ambiguous. */
  name?: string;
  primary?: boolean;
  /** An answer saved to the server: one at a time, then every figure refreshes. */
  write?: () => Promise<unknown>;
  /** Anything else: the page's own handling. */
  onClick?: () => void;
}

/**
 * One question about money with people (spec §6 A-G), in the words of the approved mockups and of
 * the app's own row (mobile/src/components/insights/PeopleLookAtRow.tsx). Nothing here changes a
 * figure until clicked; "Got it" and the "not now" answers go through the page's acknowledgement.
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

export function PeopleQuestion({ item, today, paidBackKindId, onAck, onGotIt, onPickBill, onAsk, onOpenPayment, onAnswered, onSplit }: Props) {
  const refreshFigures = useInvalidateMoneyFigures();
  const [busy, setBusy] = useState(false);
  // The guard itself: state only disables the buttons on the next render, too late for a double click.
  const saving = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);
  // "No, it's not a share": what the credit was, asked in place (spec §6 D).
  const [notAShare, setNotAShare] = useState(false);
  // SETTLE and SETTLE_OWED, after "Paid in cash": how much, asked in place.
  const [cashOpen, setCashOpen] = useState(false);
  // PART_CHECK, after Yes on money from another id than the typed-in person's: "Same person?", asked once.
  // Nothing is saved until that answer: a saved payment would let any reload of the questions (a poll,
  // the tab coming back) drop this one before it is answered.
  const [joinAsk, setJoinAsk] = useState(false);
  // The part was paid but the join then failed: a second try joins without paying twice.
  const [partPaid, setPartPaid] = useState(false);

  const amount = rupees(item.amount);
  const label = item.label;
  const txnId = item.txnId ?? '';
  // Signed as a balance is: a SETTLE_OWED question carries what the user owes as a plain amount.
  const owed = (item.kind === 'SETTLE_OWED' ? -1 : 1) * (item.owed ?? item.amount);
  const on = item.date ? ` on ${dayMonth(item.date)}` : '';

  async function answer(write: () => Promise<unknown>) {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setFailed(null);
    try {
      await write();
      refreshFigures();
      onAnswered?.();
    } catch (err) {
      setFailed((cashOpen ? cashUnsure(err) : null) ?? serverMessage(err, "We couldn't save that. Please try again."));
      // The server refused because things changed since this question was asked (answered in another
      // tab, say): reload the questions, so a stale one is replaced instead of refusing every tap.
      // Cash with no answer may be saved already: what is owed is read again before more is typed.
      const cashDoubt = cashOpen && cashInDoubt(err) !== null;
      if (cashDoubt) setCashOpen(false);
      if (cashDoubt || refusedByServer(err)) refreshFigures();
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  const gotIt = (text = 'Got it'): Choice => ({ text, name: `${text}: ${label}`, onClick: onGotIt ?? onAck });
  const owedOrBorrowed = (part?: number): Choice[] => [
    { text: 'They owed you', write: () => ask(txnId, 'PAID_BACK', part) },
    { text: 'Borrowed', write: () => ask(txnId, 'BORROWED', part) },
  ];

  let Icon: LucideIcon = ArrowDownLeft;
  let line: string;
  let question: string | null = null;
  let choices: Choice[];

  switch (item.kind) {
    case 'SHARE_CHECK':
      line = `${amount} from ${label}${on}.` + (item.category ? ` You filed it under ${item.category}.` : '');
      if (notAShare) {
        question = 'What was it, then?';
        // A loan answer needs a sender Fynora can tell apart; an older server sends no flag.
        choices = [...(item.trackable !== false ? owedOrBorrowed() : []), gotIt('Something else')];
      } else {
        question = 'Is it their share of a bill you paid?';
        choices = [
          { text: 'Yes, link it to a bill', primary: true, onClick: () => onPickBill(item) },
          { text: "No, it's not a share", onClick: () => setNotAShare(true) },
          gotIt('Leave as it is'),
        ];
      }
      break;
    case 'LEFTOVER_CHECK':
      line = `${amount} of ${label}'s payment${on} is left after the bills it paid toward.`;
      question = 'What was the rest?';
      choices = [...owedOrBorrowed(item.amount), gotIt()];
      break;
    case 'LENT_CHECK':
      Icon = ArrowUpRight;
      line = `${amount} to ${label}${on}. Nothing back yet.`;
      question = 'What was it?';
      choices = [
        { text: `Lent to ${label}`, primary: true, write: () => ask(txnId, 'LENT') },
        { text: 'Paid for something', onClick: () => { onOpenPayment(item); onAck(); } },
        { text: 'Gift', write: async () => { await transactionsApi.updateCategory(txnId, GIFT_CATEGORY, 'ONLY_THIS'); onAck(); } },
        { text: GOT_CASH, write: async () => { await fileAsCash(txnId); onAck(); } },
        gotIt(),
      ];
      break;
    case 'PAYBACK_CHECK':
      line = `${amount} from ${label}${on}.`;
      question = item.owed != null ? `Paying back what you lent? ${label} owes you ${rupees(item.owed)}.` : 'Paying back what you lent?';
      choices = [
        {
          text: 'Yes, paid back',
          primary: true,
          // The second form (spec §6 C): the earlier payment becomes the loan this pays back. One
          // request saves both or neither (spec Part 6); an older server ignores lentTxnId and says so
          // by leaving lentEntryId out, and then the earlier payment is answered on its own as before.
          write: async () => {
            if (!item.relatedTxnId) {
              await ask(txnId, 'PAID_BACK');
              return;
            }
            const saved = await ask(txnId, 'PAID_BACK', undefined, item.relatedTxnId);
            if (!saved?.lentEntryId) await ask(item.relatedTxnId, 'LENT');
          },
        },
        gotIt('Something else'),
      ];
      break;
    case 'PART_CHECK': {
      const part = item.part;
      const bill = `the ${item.category ?? ''}${item.category ? ' ' : ''}bill${part?.billDate ? ` on ${dayMonth(part.billDate)}` : ''}`;
      line = `${amount} from ${label}${on}.`;
      if (!part) {
        // A server that sends the kind always sends the part; nothing to pay without it.
        choices = [gotIt()];
        break;
      }
      const pay = async () => {
        if (partPaid) return;
        await peopleApi.payPart(part.partId, { creditId: txnId });
        setPartPaid(true);
      };
      if (joinAsk) {
        question = `Is ${label} the same person as ${part.label}?`;
        choices = [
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
        ? `Paying their part of ${bill}? ${label} has ${rupees(item.owed ?? 0)} left to pay.`
        : `Is this ${part.label} paying their part of ${bill} (${rupees(item.owed ?? 0)})?`;
      choices = [
        part.canJoin
          // A same-person question follows; the part is paid with that answer.
          ? { text: "Yes, it's their part", primary: true, onClick: () => setJoinAsk(true) }
          : { text: "Yes, it's their part", primary: true, write: pay },
        gotIt('Something else'),
      ];
      break;
    }
    case 'SETTLE': {
      Icon = Hourglass;
      const days = item.date ? daysBetween(item.date, today) : null;
      // People Part 13: asked because a due date passed -- say that date, not how long it has been open.
      const when = item.dueDate ? `, was due ${dayMonth(item.dueDate)}` : days != null ? `, ${days} days` : '';
      line = `${label} owes you ${rupees(item.owed ?? item.amount)}${when}.`;
      choices = [
        { text: `Ask ${label}`, primary: true, onClick: () => onAsk(item) },
        { text: 'Paid in cash', onClick: () => setCashOpen(true) },
        { text: 'Let it go', write: () => peopleApi.settle(item.personKey, 'LET_GO') },
        gotIt('Keep waiting'),
      ];
      break;
    }
    case 'REPAY_CHECK':
      Icon = ArrowUpRight;
      line = `${amount} to ${label}${on}.`;
      question = item.owed != null ? `Paying back what you borrowed? You owe ${label} ${rupees(item.owed)}.` : 'Paying back what you borrowed?';
      choices = [
        { text: 'Yes, paid back', primary: true, write: () => ask(txnId, 'REPAID') },
        { text: GOT_CASH, write: async () => { await fileAsCash(txnId); onAck(); } },
        gotIt('Something else'),
      ];
      break;
    case 'SETTLE_OWED': {
      Icon = Hourglass;
      const days = item.date ? daysBetween(item.date, today) : null;
      // People Part 13: asked because a due date passed -- say that date, not how long it has been open.
      const when = item.dueDate ? `, was due ${dayMonth(item.dueDate)}` : days != null ? `, ${days} days` : '';
      line = `You owe ${label} ${rupees(item.owed ?? item.amount)}${when}.`;
      // "They let it go" is not offered for what the user owes (D2).
      choices = [
        { text: 'Paid them in cash', primary: true, onClick: () => setCashOpen(true) },
        gotIt('Keep it open'),
      ];
      break;
    }
    case 'EVERY_MONTH':
      Icon = Repeat;
      line = `${label} sent a share in other months too. Link their ${item.category ?? 'bill'} shares every month?`;
      choices = [
        { text: 'Every month', primary: true, write: () => peopleApi.addSplitRule(txnId, item.relatedTxnId ?? '') },
        gotIt('Just this one'),
      ];
      break;
    case 'REPEAT_CHECK':
      // People Part 7c: owed is what the repeated By amount parts add up to, amount the new bill. No owed:
      // refused for another reason (a typed-in person with no name now), so no total is given.
      Icon = Repeat;
      line = `${item.category ?? 'Bill'} ${amount} to ${label}${on} wasn't split`
        + (item.owed != null ? `: the parts you repeat add up to ${rupees(item.owed)}.` : ' the way you repeat it.');
      question = 'Split it yourself?';
      choices = [
        ...(onSplit ? [{ text: 'Split it', primary: true, onClick: () => onSplit(item) }] : []),
        gotIt(),
      ];
      break;
    case 'ALWAYS_PERSON':
      Icon = CheckCheck;
      line = `${amount} from ${label} was money paid back.`;
      question = `Count money from ${label} as paid back every time?`;
      choices = [
        ...(paidBackKindId
          ? [{ text: `Always do this for ${label}`, primary: true, write: () => inflowApi.setChoice(txnId, paidBackKindId, 'SENDER') }]
          : []),
        gotIt('Ask each time'),
      ];
      break;
  }

  return (
    <div className="border-b border-dashed py-3 last:border-b-0">
      <div className="flex items-start gap-3">
        <div className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 bg-primary-light text-primary">
          <Icon size={16} aria-hidden />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="text-sm">
            <p className="text-ink">{line}</p>
            {question && <p className="font-medium text-ink">{question}</p>}
          </div>
          {cashOpen ? (
            <CashForm label={label} owed={owed} busy={busy} onCancel={() => setCashOpen(false)}
              onSave={(cash) => void answer(async () => { await peopleApi.payCash(item.personKey, cash, owed); setCashOpen(false); })} />
          ) : <div className="flex flex-wrap gap-2">
            {choices.map((c) => (
              <Button
                key={c.text}
                size="sm"
                variant={c.primary ? 'primary' : 'secondary'}
                disabled={busy}
                aria-label={c.name ?? c.text}
                onClick={() => (c.write ? void answer(c.write) : c.onClick?.())}
              >
                {c.text}
              </Button>
            ))}
          </div>}
          {!cashOpen && choices.some((c) => c.text === GOT_CASH) && <p className="text-xs text-muted">{GOT_CASH_HINT}</p>}
          {failed && <p role="alert" className="text-danger text-xs">{failed}</p>}
        </div>
      </div>
    </div>
  );
}
