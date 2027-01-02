import { useCallback, useState } from 'react';
import { Keyboard } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useQueryClient } from '@tanstack/react-query';
import { transactionsApi } from '../../api/endpoints';
import { BankCorrectionModal } from '../../components/BankCorrectionModal';
import { CategoryPickerModal } from '../../components/CategoryPickerModal';
import { useFynOn, useOpenFyn } from '../../components/fyn/useFyn';
import { MarkTransferModal } from '../../components/MarkTransferModal';
import { BillPickerSheet } from '../../components/people/BillPickerSheet';
import { SplitBillSheet } from '../../components/people/SplitBillSheet';
import { TransactionExplanationModal } from '../../components/TransactionExplanationModal';
import { TransactionSourceModal } from '../../components/TransactionSourceModal';
import { useToast } from '../../context/ToastContext';
import { toUserMessage } from '../../lib/apiError';
import { AppAlert } from '../../lib/appAlert';
import { askCategoryScope } from '../../lib/askCategoryScope';
import { fmtCurrency } from '../../lib/format';
import { hapticError, hapticImpact, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { rowTitle } from '../../lib/ledgerRows';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import type { AppTabParamList } from '../../navigation/types';
import type { RefundPurchase, Transaction } from '../../types';
import { AddTransactionSheet } from '../AddTransactionSheet';
import { EditTransactionSheet } from '../EditTransactionSheet';
import { TransactionDetailSheet } from '../TransactionDetailSheet';

/**
 * The windows a payment opens, adding one among them, and what each saves. One is open at a time: each closes
 * the one it was opened from first. `open`, `changeCategory` and `confirmDelete` stay the same between renders,
 * for the memoised rows.
 */
export function usePaymentWindows() {
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const fyn = useFynOn();
  const openFyn = useOpenFyn();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [recategorizing, setRecategorizing] = useState<Transaction | null>(null);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [addingTransaction, setAddingTransaction] = useState(false);
  // Track C/C7's "Where did this number come from?" panel -- the id of the row it's open for,
  // null when closed. A plain id rather than the whole Transaction: the panel fetches its own
  // data keyed by id, same lazy pattern as StatementHistoryScreen's StatementDetailModal.
  const [viewingSourceId, setViewingSourceId] = useState<string | null>(null);
  // Phase 4's "Why this category?" panel -- category travels alongside the id because (unlike
  // viewingSourceId's panel) this one echoes the row's own current category as on-screen context,
  // and the row's already-loaded Transaction is gone from this closure by the time the query
  // resolves if the list refetches in between.
  const [explaining, setExplaining] = useState<{ id: string; category: string; credit: boolean; pickKind?: boolean } | null>(null);
  // Phase 6. markingTransfer opens the paired-transaction picker; unmarkingId tracks an in-flight
  // unmark for its own row's loading state, same convention as deletingId above.
  const [markingTransfer, setMarkingTransfer] = useState<Transaction | null>(null);
  const [unmarkingId, setUnmarkingId] = useState<string | null>(null);
  // Plan 6, Track B mobile parity. The full Transaction, not just an id, same reason
  // markingTransfer needs it above: BankCorrectionModal's context line echoes the row's own
  // current amount/description.
  const [viewingCorrection, setViewingCorrection] = useState<Transaction | null>(null);
  // Redesign: the row's own tap target. Every action that used to be one of the row's five inline
  // icon buttons (change category, edit, view source, explain, mark/unmark transfer, view
  // correction) now lives inside this sheet instead -- see TransactionDetailSheet.tsx's own doc
  // comment for why (each becomes an independently-accessible row there, instead of a button
  // nested inside the row's own already-accessible Pressable).
  const [viewingDetail, setViewingDetail] = useState<Transaction | null>(null);
  // Shared payments: the bill picker for a credit ("Share of a bill") or a bill ("Split this"),
  // opened after the details sheet closes, as every other sheet from it is.
  const [pickingShare, setPickingShare] = useState<{ mode: 'bill' | 'credit'; transaction: Transaction } | null>(null);
  // People Part 7: the bill being split. Opened after the detail sheet closes, never over it.
  const [splittingBill, setSplittingBill] = useState<Transaction | null>(null);
  /**
   * Change a transaction's category.
   *
   * This is the half of the correction loop the review queue can't reach. That queue only holds
   * transactions the engine knew it was unsure about (needsCategoryReview); a transaction it
   * categorized *confidently and wrongly* never appears there, so before this the ledger had no
   * way to fix one -- long-press to delete was the only write on the row, which meant the only
   * route to correcting a category was destroying the transaction and re-entering it.
   *
   * PATCH .../category is the same endpoint the review queue uses, so a correction here teaches
   * the merchant map identically and sets categoryManuallySet, which stops any later suggestion
   * layer from silently overwriting the answer.
   */
  async function applyCategory(t: Transaction, categoryName: string) {
    setRecategorizing(null);
    if (categoryName === t.categoryName) return;
    // Deliberately NOT wrapped in useSingleFlight, unlike the write paths on Goals/Budgets. That
    // guard serializes every call through one ref, which is right for a screen with a single
    // submit button where a second press means "the same save, twice". Here each row is its own
    // action: correcting one transaction while another's request is still in flight would be
    // silently discarded, and on a ledger the natural way to use this is to fix several rows in a
    // row. The double-submit it protects against is a non-event anyway -- PATCH .../category sets
    // an explicit category rather than mutating a running value, so applying the same one twice
    // is indistinguishable from applying it once.
    const scope = await askCategoryScope(t.id, { category: categoryName, type: t.type, queryClient });
    if (scope === null) return;
    const startedAt = requestStartedAt();
    try {
      await transactionsApi.updateCategory(t.id, categoryName, scope);
      hapticSuccess();
      showToast(`Saved ${categoryName} for ${rowTitle(t)}`);
      // Not an optimistic edit: the row stays put and only its label changes, so there is no
      // felt latency to hide -- and a category move shifts spend-by-category, budget progress
      // and insights, none of which this screen can guess correctly on its own.
      invalidateFinancialData(queryClient);
    } catch (e) {
      reportTransportFailure(e, 'ledger:apply-category', startedAt);
      showToast(toUserMessage(e, "We couldn't change this category. Please try again."), undefined, 'error');
      hapticError();
    }
  }

  /** Closes the details of this payment, if they are still what is open. */
  const closeDetail = useCallback((t: Transaction) => setViewingDetail((now) => (now?.id === t.id ? null : now)), []);

  // Both are useCallbacks so the list's memoised rows are handed the same functions on every
  // render; handleDelete is declared first because confirmDelete depends on it.
  const handleDelete = useCallback(async (t: Transaction) => {
    setDeletingId(t.id);
    const startedAt = requestStartedAt();
    try {
      await transactionsApi.remove(t.id);
      hapticSuccess();
      showToast(`Deleted ${rowTitle(t)}`);
      // Editing/deleting shifts category totals, the account balance, budget progress, goals, and
      // any insight built from spend patterns -- see invalidateFinancialData's own comment.
      invalidateFinancialData(queryClient);
    } catch (e) {
      reportTransportFailure(e, 'ledger:delete-transaction', startedAt);
      showToast(toUserMessage(e, "We couldn't delete this transaction. Please try again."), undefined, 'error');
      hapticError();
    } finally {
      // Only its own: another payment can be on its way out by now.
      setDeletingId((now) => (now === t.id ? null : now));
    }
  }, [queryClient, showToast]);

  const confirmDelete = useCallback((t: Transaction) => {
    // Before the alert, not after a choice is made -- the same convention iOS's own system apps
    // use for a press that's about to open a destructive confirmation, so the gesture itself
    // feels acknowledged rather than only its eventual outcome.
    hapticImpact();
    // Alert.alert replaces the web's window.confirm(), which doesn't exist in React Native.
    AppAlert.alert(
      'Delete transaction?',
      // Named and signed as its row is: the bank's raw narration read as noise here.
      `"${rowTitle(t)}" (${t.type === 'INCOME' ? '+' : '-'}${fmtCurrency(Math.abs(t.amount))}) can't be recovered.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            // Deferred until handleDelete SETTLES, not fired the instant Delete is tapped --
            // closing immediately made the sheet vanish in the very same render `deletingId`
            // first becomes true, so its own "Deleting…" row (deleting prop) could never actually
            // be seen: the component showing it would already be unmounted. Closing only once
            // the request settles (success or failure) lets that state be observed, matching the
            // in-flight indicator the row itself has always shown for this same request. Harmless
            // no-op when called from the row's own long-press, where nothing is open.
            void handleDelete(t).finally(() => closeDetail(t));
          },
        },
      ]
    );
  }, [handleDelete, closeDetail]);

  // A row's tap reaches it with the search keyboard up (keyboardShouldPersistTaps below), so the
  // keyboard is put away here: left up, it came back over half the list when the sheet closed.
  // A useCallback for the memoised rows, as handleDelete is.
  const openDetail = useCallback((t: Transaction) => {
    Keyboard.dismiss();
    setViewingDetail(t);
  }, []);

  /** A refund's purchase, in the same details sheet. The list may not have loaded it, so it is read by
   *  its day. The sheet may have been closed, or moved on, by the time it arrives. */
  async function openPurchase(from: Transaction, purchase: RefundPurchase) {
    const sameDay = await transactionsApi.search({
      type: 'EXPENSE', dateFrom: purchase.date, dateTo: purchase.date, size: 100,
    });
    const found = sameDay.content.find((t) => t.id === purchase.id);
    if (!found) throw new Error('purchase not found');
    setViewingDetail((now) => (now?.id === from.id ? found : now));
  }

  async function handleUnmarkTransfer(t: Transaction) {
    setUnmarkingId(t.id);
    const startedAt = requestStartedAt();
    try {
      await transactionsApi.unmarkTransfer(t.id);
      hapticSuccess();
      showToast(`${rowTitle(t)} is no longer a transfer`);
      invalidateFinancialData(queryClient);
    } catch (e) {
      reportTransportFailure(e, 'ledger:unmark-transfer', startedAt);
      showToast(toUserMessage(e, "We couldn't unmark this transfer. Please try again."), undefined, 'error');
      hapticError();
    } finally {
      setUnmarkingId((now) => (now === t.id ? null : now));
    }
  }

  const windows = (
    <>
      <TransactionSourceModal transactionId={viewingSourceId} onClose={() => setViewingSourceId(null)} />

      {/* Bug found in review: without a `key` this is a single persistent instance reused across
          every transaction, so its local marking/error state would survive from one viewed
          transaction into the next. Keying by transaction forces a clean remount on every open.
          Prefixed, not the bare transaction id: BankCorrectionModal below is a sibling keyed the
          same way, and two bare keys were equal whenever both modals were closed. */}
      <MarkTransferModal
        key={`mark-transfer-${markingTransfer?.id ?? 'none'}`}
        transaction={markingTransfer}
        onClose={() => setMarkingTransfer(null)}
        onMarked={() => { setMarkingTransfer(null); invalidateFinancialData(queryClient); }}
      />

      <TransactionExplanationModal
        transactionId={explaining?.id ?? null}
        category={explaining?.category ?? null}
        showCountsAs={explaining?.credit ?? false}
        pickKind={explaining?.pickKind ?? false}
        onClose={() => setExplaining(null)}
      />

      {/* Bug found in review: without a `key` here, this component is a single persistent
          instance reused across every transaction (it's given no key elsewhere in this file
          either, matching MarkTransferModal's own shape) -- its local acknowledging/error state
          would otherwise survive from one viewed transaction into the next. Keying by which
          transaction is being viewed forces a clean remount (fresh state) on every open, the
          same fix React's own docs recommend over resetting state manually inside an effect. */}
      <BankCorrectionModal
        key={`bank-correction-${viewingCorrection?.id ?? 'none'}`}
        transaction={viewingCorrection}
        onClose={() => setViewingCorrection(null)}
        onAcknowledged={() => { setViewingCorrection(null); invalidateFinancialData(queryClient); }}
      />

      {editingTransaction ? (
        <EditTransactionSheet
          transaction={editingTransaction}
          onClose={() => setEditingTransaction(null)}
          onSaved={() => setEditingTransaction(null)}
        />
      ) : null}

      {addingTransaction ? (
        <AddTransactionSheet
          onClose={() => setAddingTransaction(false)}
          onSaved={() => setAddingTransaction(false)}
        />
      ) : null}

      {/* Seeded with the row's current category so the sheet opens showing what it is now, not a
          blank slate -- the user is correcting an answer, not supplying a missing one.
          CategoryPickerModal, not OptionPickerModal: recategorizing a row is exactly when a user
          is most likely to want a category that doesn't exist yet -- same gap as
          CategoryReviewScreen's identical fix. */}
      <CategoryPickerModal
        visible={recategorizing !== null}
        title="Change category"
        // The pick saves at once; applyCategory's success or error is its one haptic.
        silent
        selectedName={recategorizing?.categoryName ?? null}
        onSelect={(category) => {
          const target = recategorizing;
          if (target) void applyCategory(target, category.name);
        }}
        onClose={() => setRecategorizing(null)}
      />

      {viewingDetail ? (
        <TransactionDetailSheet
          transaction={viewingDetail}
          onClose={() => setViewingDetail(null)}
          onChangeCategory={() => { setViewingDetail(null); setRecategorizing(viewingDetail); }}
          onEdit={() => { setViewingDetail(null); setEditingTransaction(viewingDetail); }}
          onViewSource={() => { setViewingDetail(null); setViewingSourceId(viewingDetail.id); }}
          onExplainCategory={() => {
            setViewingDetail(null);
            setExplaining({ id: viewingDetail.id, category: viewingDetail.categoryName, credit: viewingDetail.type !== 'EXPENSE' });
          }}
          onMarkTransfer={() => { setViewingDetail(null); setMarkingTransfer(viewingDetail); }}
          // Same reasoning as onDelete below: deferred until the request settles, not fired the
          // instant the row is pressed, so the sheet's own "unmarking" spinner state is actually
          // observable instead of unmounting in the same render it would first turn true.
          onUnmarkTransfer={() => void handleUnmarkTransfer(viewingDetail).finally(() => closeDetail(viewingDetail))}
          unmarking={unmarkingId === viewingDetail.id}
          onViewCorrection={() => { setViewingDetail(null); setViewingCorrection(viewingDetail); }}
          onDelete={() => confirmDelete(viewingDetail)}
          deleting={deletingId === viewingDetail.id}
          onShareOfABill={() => { setViewingDetail(null); setPickingShare({ mode: 'bill', transaction: viewingDetail }); }}
          onSplit={() => { setViewingDetail(null); setPickingShare({ mode: 'credit', transaction: viewingDetail }); }}
          onSplitBill={() => { setViewingDetail(null); setSplittingBill(viewingDetail); }}
          onOpenPerson={(personKey) => {
            setViewingDetail(null);
            // initial: false keeps the More menu underneath when the tab was never opened: without it the
            // person is the stack's only screen, with no way back to the menu.
            navigation.navigate('More', { screen: 'Person', params: { personKey }, initial: false });
          }}
          onOpenEvent={(eventId) => {
            setViewingDetail(null);
            // As onOpenPerson: initial: false keeps the More menu underneath.
            navigation.navigate('More', { screen: 'Event', params: { eventId }, initial: false });
          }}
          onOpenPurchase={(purchase) => openPurchase(viewingDetail, purchase)}
          onAskFyn={fyn.on ? (ask) => { setViewingDetail(null); openFyn({ ask }); } : undefined}
          // Only what a link changes: the server's answer to a write carries less than a list row does.
          onTransactionChanged={(t) => setViewingDetail((now) => (
            now?.id === t.id ? { ...now, reconciliationStatus: t.reconciliationStatus } : now))}
          onPickKind={() => {
            setViewingDetail(null);
            setExplaining({ id: viewingDetail.id, category: viewingDetail.categoryName, credit: true, pickKind: true });
          }}
        />
      ) : null}

      {splittingBill ? (
        <SplitBillSheet
          transaction={splittingBill}
          onClose={() => setSplittingBill(null)}
          onLinkIt={() => { setSplittingBill(null); setPickingShare({ mode: 'credit', transaction: splittingBill }); }}
        />
      ) : null}

      {pickingShare ? (() => {
        const t = pickingShare.transaction;
        const payment = { txnId: t.id, label: rowTitle(t), amount: Math.abs(t.amount), date: t.date };
        return pickingShare.mode === 'bill'
          ? <BillPickerSheet mode="bill" credit={payment} options={null} onClose={() => setPickingShare(null)} />
          : <BillPickerSheet mode="credit" bill={{ ...payment, category: t.categoryName || null }} onClose={() => setPickingShare(null)} />;
      })() : null}
    </>
  );

  return {
    open: openDetail,
    changeCategory: useCallback((t: Transaction) => { Keyboard.dismiss(); setRecategorizing(t); }, []),
    confirmDelete,
    add: () => setAddingTransaction(true),
    deletingId,
    anyOpen: !!(viewingDetail || recategorizing || editingTransaction || addingTransaction || viewingSourceId || explaining
      || markingTransfer || viewingCorrection || pickingShare || splittingBill),
    windows,
  };
}
