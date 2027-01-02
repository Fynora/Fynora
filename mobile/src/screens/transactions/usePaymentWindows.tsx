import { useCallback, useMemo, useState } from 'react';
import { Keyboard, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useQueryClient } from '@tanstack/react-query';
import { transactionsApi, type CategoryOption } from '../../api/endpoints';
import { useFynOn, useOpenFyn } from '../../components/fyn/useFyn';
import { BillPickerSheet } from '../../components/people/BillPickerSheet';
import { SplitBillSheet } from '../../components/people/SplitBillSheet';
import { toUserMessage } from '../../lib/apiError';
import { AppAlert } from '../../lib/appAlert';
import { spendingIn } from '../../lib/fyn';
import { hapticError, hapticImpact, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { rowTitle } from '../../lib/ledgerRows';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { isGone } from '../../lib/paymentGone';
import { payeeChip } from '../../lib/payeePattern';
import { readPayment } from '../../lib/readPayment';
import type { AppTabParamList } from '../../navigation/types';
import { spacing } from '../../theme';
import type { Account, Transaction } from '../../types';
import { AddTransactionSheet } from '../AddTransactionSheet';
import { ChangeNote, type Change } from './ChangeNote';
import { accountName } from './FilterChips';
import { PaymentSheet, type Entry } from './PaymentSheet';
import { useOpenPayment } from './useOpenPayment';

/** How many loaded rows from the end more are asked for, so that the next one is there when it is pressed. */
const NEAR_END = 5;

/**
 * The sheet a payment opens, the few windows that are not in it yet, and the line that says what was changed. One
 * is open at a time: a window opened from the sheet waits until that has gone. `open`, `changeCategory` and
 * `confirmDelete` stay the same while the accounts do, for the memoised rows.
 */
export function usePaymentWindows({ rows, accounts, categories, others, total, tabBar, onNearEnd }: {
  rows: Transaction[];
  accounts: Account[];
  categories: CategoryOption[] | undefined;
  /** The person's own part of each shared bill. */
  others: Record<string, number>;
  /** How many payments the list is part of. Undefined while that is not known. */
  total: number | undefined;
  /** The room the tab bar takes, which the line about a change stays above. */
  tabBar: number;
  onNearEnd: () => void;
}) {
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const queryClient = useQueryClient();
  const fyn = useFynOn();
  const openFyn = useOpenFyn();

  const sheet = useOpenPayment(rows);
  const { payment, open: show, close, update, removed } = sheet;
  const [entry, setEntry] = useState<Entry>({ root: 'details', visit: 0 });
  const [note, setNote] = useState<Change | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  /** What to do once the sheet has gone. */
  const [next, setNext] = useState<{ run: () => void } | null>(null);
  const [adding, setAdding] = useState(false);
  const [splitting, setSplitting] = useState<Transaction | null>(null);
  const [pickingShare, setPickingShare] = useState<{ mode: 'bill' | 'credit'; transaction: Transaction } | null>(null);
  const accountNames = useMemo(() => new Map(accounts.map((a) => [a.id, accountName(a)])), [accounts]);

  // A row's tap reaches it with the search keyboard up: left up, it came back over half the list when the sheet closed.
  const openAt = useCallback((root: Entry['root'], t: Transaction) => {
    Keyboard.dismiss();
    setNext(null);
    setEntry((now) => ({ root, visit: now.visit + 1 }));
    show(t);
  }, [show]);
  const open = useCallback((t: Transaction) => openAt('details', t), [openAt]);
  const changeCategory = useCallback((t: Transaction) => openAt('category', t), [openAt]);

  /** Closes the sheet, and does this once it has gone: on iOS a window opened while another closes is never seen. */
  const leave = (run: () => void) => { setNext({ run }); close(); };

  function changed(latest?: Transaction) {
    invalidateFinancialData(queryClient);
    if (latest) update(latest);
    // The list may not hold it, so it is read by itself. Not found: the next look at it says so.
    else if (payment) void readPayment(payment.id, payment.date).then((now) => { if (now) update(now); }, () => {});
  }

  function gone(id: string) {
    removed(id);
    setNote({ text: 'This payment is no longer here.' });
    invalidateFinancialData(queryClient);
  }

  const remove = useCallback(async (t: Transaction) => {
    setDeletingId(t.id);
    const startedAt = requestStartedAt();
    try {
      // One that is already gone is as deleted as it was to be.
      await transactionsApi.remove(t.id).catch((e) => { if (!isGone(e)) throw e; });
      hapticSuccess();
      removed(t.id);
      setNote({ text: `Deleted ${rowTitle(t)}.` });
      invalidateFinancialData(queryClient);
    } catch (e) {
      hapticError();
      reportTransportFailure(e, 'ledger:delete-transaction', startedAt);
      setNote({ text: toUserMessage(e, "Couldn't delete this payment. Try again."), about: t.id });
    } finally {
      // Only its own: another payment can be on its way out by now.
      setDeletingId((now) => (now === t.id ? null : now));
    }
  }, [queryClient, removed]);

  const confirmDelete = useCallback((t: Transaction) => {
    hapticImpact();
    const account = accountNames.get(t.accountId);
    AppAlert.alert(
      'Delete this payment from Fynora?',
      `Your ${account ? `${account} ` : ''}balance in Fynora may change. Nothing changes at your bank. This can't be undone.`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => void remove(t) }],
    );
  }, [remove, accountNames]);

  const windows = (
    <>
      <PaymentSheet
        payment={payment} entry={entry} place={sheet.place} total={total} accountNames={accountNames} categories={categories}
        share={payment ? others[payment.id] : undefined} note={note} deleting={payment !== null && deletingId === payment.id}
        canStep={sheet.canStep} onStep={(by) => { sheet.step(by); if (sheet.place + by >= rows.length - NEAR_END) onNearEnd(); }}
        onNote={setNote} onClose={close} onClosed={() => { next?.run(); setNext(null); }} onChanged={changed} onGone={gone} onLeave={leave}
        links={(t) => ({
          onDelete: () => confirmDelete(t),
          onSeeAll: () => {
            const incoming = t.type === 'INCOME';
            close();
            // Not reported to navigation analytics: this page is open already, and only its filters change.
            navigation.navigate('Transactions', { filters: { payeeOf: t.id, incoming, label: payeeChip(rowTitle(t), incoming ? 'from' : 'to'), nonce: Date.now() } });
          },
          onAskFyn: fyn.on ? () => leave(() => openFyn({ ask: spendingIn(t.date.slice(0, 7), t.categoryName) })) : undefined,
          onSplit: () => leave(() => setSplitting(t)),
          onShareOfABill: () => leave(() => setPickingShare({ mode: 'bill', transaction: t })),
          onLinkShares: () => leave(() => setPickingShare({ mode: 'credit', transaction: t })),
          // initial: false keeps the More menu underneath, as the way back.
          onOpenPerson: (personKey) => leave(() => navigation.navigate('More', { screen: 'Person', params: { personKey }, initial: false })),
          onOpenEvent: (eventId) => leave(() => navigation.navigate('More', { screen: 'Event', params: { eventId }, initial: false })),
          onOpenPurchase: async (purchase) => {
            const found = await readPayment(purchase.id, purchase.date);
            if (!found) throw new Error('purchase not found');
            show(found, t.id);
          },
        })}
      />

      {adding ? <AddTransactionSheet onClose={() => setAdding(false)} onSaved={() => setAdding(false)} /> : null}
      {splitting ? (
        <SplitBillSheet
          transaction={splitting} onClose={() => setSplitting(null)}
          onLinkIt={() => { setSplitting(null); setPickingShare({ mode: 'credit', transaction: splitting }); }}
        />
      ) : null}
      {pickingShare ? (() => {
        const t = pickingShare.transaction;
        const picked = { txnId: t.id, label: rowTitle(t), amount: Math.abs(t.amount), date: t.date };
        return pickingShare.mode === 'bill'
          ? <BillPickerSheet mode="bill" credit={picked} options={null} onClose={() => setPickingShare(null)} />
          : <BillPickerSheet mode="credit" bill={{ ...picked, category: t.categoryName || null }} onClose={() => setPickingShare(null)} />;
      })() : null}

      {note && !payment ? (
        <View pointerEvents="box-none" style={[styles.note, { bottom: tabBar + spacing.sm }]}>
          <ChangeNote change={note} onUndone={changed} onClose={() => setNote(null)} />
        </View>
      ) : null}
    </>
  );

  return {
    open, changeCategory, confirmDelete,
    add: () => setAdding(true),
    deletingId,
    anyOpen: !!(payment || next || adding || pickingShare || splitting),
    windows,
  };
}

const styles = StyleSheet.create({ note: { position: 'absolute', left: spacing.ml, right: spacing.ml } });
