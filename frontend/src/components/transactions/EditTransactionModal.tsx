import { useState } from 'react';
import { X } from 'lucide-react';
import { CONFLICT, TXN_CHANGED_SINCE } from '../../api/errorCodes';
import { transactionsApi, type CategoryScope, type UpdateTransactionPayload } from '../../api/endpoints';
import { Button, useDialogA11y } from '../../design-system';
import { readPayment } from '../../lib/readPayment';
import type { Transaction } from '../../types';
import { latestTransactionDate } from '../../utils/date';
import { CategoryBoxOpenNote } from '../CategoryBoxOpenNote';
import { CategoryCombobox } from '../CategoryCombobox';
import { CategoryCreateEditPanel } from '../CategoryCreateEditPanel';
import { useCategoryScopePrompt } from '../CategoryScopePrompt';
import { CounterpartyChange } from '../CounterpartyChange';
import PayeeJoin from '../people/PayeeJoin';

interface Fields {
  date: string; description: string; merchant: string; amount: string; type: 'INCOME' | 'EXPENSE'; category: string; notes: string; tags: string;
}
const fieldsOf = (t: Transaction): Fields => ({
  date: t.date, description: t.description ?? '', merchant: t.merchant ?? '', amount: String(t.amount), type: t.type, category: t.categoryName,
  notes: t.notes ?? '', tags: (t.tags ?? []).join(', '),
});

export function EditTransactionModal({
  transaction, onClose, onSaved,
}: {
  transaction: Transaction;
  onClose: () => void;
  /** remembered: the new category will be used for this payee's future transactions too. */
  onSaved: (remembered: boolean, latest: Transaction) => void;
}) {
  // What is being edited, and what was typed over it. Apart, so that when the payment was changed elsewhere the
  // latest values can come in under what was typed.
  const [base, setBase] = useState(transaction);
  const [typed, setTyped] = useState<Partial<Fields>>({});
  const { date, description, merchant, amount, type, category, notes, tags } = { ...fieldsOf(base), ...typed };
  const set = (patch: Partial<Fields>) => setTyped((t) => ({ ...t, ...patch }));
  const [creatingCategory, setCreatingCategory] = useState<string | null>(null);
  const [pickerBoxOpen, setPickerBoxOpen] = useState(false);
  const boxOpen = creatingCategory !== null || pickerBoxOpen;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { ask, prompt } = useCategoryScopePrompt();

  /** Someone, or Fynora itself, changed the payment while this was open. */
  async function takeLatest(): Promise<string> {
    const latest = await readPayment(base.id, base.date).catch(() => null);
    if (!latest) return 'This payment changed since you opened it. Close it and open it again to change it.';
    setBase(latest);
    return 'This payment changed since you opened it. What you typed is kept. Save again to use it.';
  }

  /** Deleting the category moved this payment to another one, a change like any other: read again, or the save
   *  would be refused as stale. */
  async function afterCategoryDeleted() {
    set({ category: '' });
    const latest = await readPayment(base.id, base.date).catch(() => null);
    if (!latest) return;
    setBase(latest);
    setTyped(({ category: picked, ...rest }) => (picked ? { ...rest, category: picked } : rest));
  }

  async function save() {
    setSaving(true);
    setError(null);
    try {
      // Asked only for a category change alone: the similar rows are looked up by the payee and
      // direction stored now, and an edit to the description or type changes both. Without a
      // scope the server changes this row only, as before the choice existed.
      const categoryChanged = category !== base.categoryName;
      const payeeUnchanged = description === (base.description ?? '') && type === base.type;
      let applyTo: CategoryScope | undefined;
      if (categoryChanged && payeeUnchanged) {
        const scope = await ask(base.id, { category, type: base.type });
        if (scope === null) return;
        applyTo = scope;
      }
      const payload: UpdateTransactionPayload = {
        date,
        description,
        merchant,
        amount: parseFloat(amount),
        type,
        categoryName: category,
        // Sent as the literal current value (never funneled through `|| null`), same as
        // description/merchant above -- the backend's UpdateRequest treats a null field as
        // "leave unchanged," so using `|| null` here would make clearing existing notes down to
        // empty silently no-op instead of actually clearing them.
        notes: notes.trim(),
        tags: tags.split(',').map((s) => s.trim()).filter(Boolean),
        ...(applyTo ? { applyTo } : {}),
        ...(base.version === undefined ? {} : { version: base.version }),
      };
      const latest = await transactionsApi.update(base.id, payload);
      onSaved(categoryChanged && applyTo !== 'ONLY_THIS', latest);
    } catch (e: any) {
      if ([TXN_CHANGED_SINCE, CONFLICT].includes(e.response?.data?.errorCode)) setError(await takeLatest());
      else setError(e.response?.data?.message ?? "We couldn't save these changes. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  const panelRef = useDialogA11y({ onClose });

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="edit-transaction-title" tabIndex={-1} className="glass-menu rounded-xl2 w-full max-w-lg max-h-[85vh] overflow-y-auto p-5 pointer-events-auto">
          <div className="flex items-center justify-between mb-4">
            <h3 id="edit-transaction-title" className="font-semibold text-ink text-sm">Edit transaction</h3>
            <button type="button" onClick={onClose} aria-label="Close" className="text-muted hover:text-ink">
              <X size={18} />
            </button>
          </div>

          {error && <p role="alert" className="text-danger text-sm mb-3">{error}</p>}

          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <label htmlFor="edit-txn-date" className="block text-2xs uppercase text-muted mb-1">Date</label>
              <input id="edit-txn-date" type="date" value={date} max={latestTransactionDate()} onChange={(e) => set({ date: e.target.value })} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
            </div>
            <div>
              <label htmlFor="edit-txn-type" className="block text-2xs uppercase text-muted mb-1">Type</label>
              <select id="edit-txn-type" value={type} onChange={(e) => set({ type: e.target.value as 'INCOME' | 'EXPENSE' })} className="tx-select bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full">
                <option value="INCOME">Income</option>
                <option value="EXPENSE">Expense</option>
              </select>
            </div>
            <div className="col-span-2">
              <label htmlFor="edit-txn-description" className="block text-2xs uppercase text-muted mb-1">Description</label>
              <input id="edit-txn-description" value={description} onChange={(e) => set({ description: e.target.value })} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
            </div>
            <div className="col-span-2">
              <label htmlFor="edit-txn-merchant" className="block text-2xs uppercase text-muted mb-1">Merchant</label>
              <input id="edit-txn-merchant" value={merchant} onChange={(e) => set({ merchant: e.target.value })} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
            </div>
            <div className="col-span-2">
              <CounterpartyChange transactionId={transaction.id} direction={transaction.type}
                counterpartyType={transaction.counterpartyType} relationship={transaction.relationship}
                setByCustomer={transaction.counterpartySetByCustomer ?? false} />
              {/* Payee joins: one payee the bank prints two ways; only while the server offers it. */}
              <div className="mt-2"><PayeeJoin txnId={transaction.id} subject="payee" inDialog /></div>
            </div>
            <div>
              <label htmlFor="edit-txn-amount" className="block text-2xs uppercase text-muted mb-1">Amount</label>
              <input id="edit-txn-amount" type="number" min="0.01" step="0.01" value={amount} onChange={(e) => set({ amount: e.target.value })} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
            </div>
            {/* The box for a new category needs the full width; half of this window cuts its icons to three a row. */}
            <div className={creatingCategory !== null ? 'col-span-2' : undefined}>
              <label htmlFor="edit-txn-category" className="block text-2xs uppercase text-muted mb-1">Category</label>
              {creatingCategory !== null ? (
                <CategoryCreateEditPanel
                  mode="create"
                  initialName={creatingCategory}
                  onSaved={(c) => { set({ category: c.name }); setCreatingCategory(null); }}
                  onCancel={() => setCreatingCategory(null)}
                />
              ) : (
                <CategoryCombobox
                  inputId="edit-txn-category"
                  value={category}
                  // No name: the one chosen was deleted.
                  onChange={(name) => (name ? set({ category: name }) : void afterCategoryDeleted())}
                  onCreateNew={setCreatingCategory}
                  onBoxOpen={setPickerBoxOpen}
                />
              )}
            </div>
            <div className="col-span-2">
              <label htmlFor="edit-txn-notes" className="block text-2xs uppercase text-muted mb-1">Notes</label>
              <textarea id="edit-txn-notes" value={notes} onChange={(e) => set({ notes: e.target.value })} rows={2} className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
            </div>
            <div className="col-span-2">
              <label htmlFor="edit-txn-tags" className="block text-2xs uppercase text-muted mb-1">Tags (comma-separated)</label>
              <input id="edit-txn-tags" value={tags} onChange={(e) => set({ tags: e.target.value })} placeholder="e.g. shared, recurring" className="bg-card text-ink border border-border rounded-lg px-3 py-2 text-sm w-full" />
            </div>
          </div>

          <CategoryBoxOpenNote open={boxOpen} className="text-xs text-muted mt-4" />
          <div className="flex gap-3 mt-5">
            <Button
              onClick={save}
              loading={saving}
              disabled={boxOpen || !date || !description.trim() || !amount || !(parseFloat(amount) > 0)}
            >
              Save changes
            </Button>
            <Button onClick={onClose} variant="secondary">
              Cancel
            </Button>
          </div>
        </div>
      </div>
      {prompt}
    </>
  );
}
