import type { CategoryScope, UpdateTransactionPayload } from '../../api/endpoints';
import { amountText, readShareAmount } from '../../lib/shareAmount';
import type { Transaction } from '../../types';

export interface Fields {
  amount: string;
  type: 'INCOME' | 'EXPENSE';
  name: string;
  date: string | null;
  category: string | null;
  note: string;
  tags: string;
  bankText: string;
}

/** What is being edited, and what was typed over it. Apart, so that when the payment was changed elsewhere the
 *  latest values can come in under what was typed. */
export interface Draft { base: Transaction; typed: Partial<Fields> }

// The amount without its sign: `type` says which way the money went. Without a category the server still names
// one, "Uncategorized", which is not one.
const fieldsOf = (t: Transaction): Fields => ({
  amount: amountText(Math.abs(t.amount)), type: t.type, name: t.merchant ?? '', date: t.date, category: t.categoryId ? t.categoryName : null,
  note: t.notes ?? '', tags: (t.tags ?? []).join(', '), bankText: t.description ?? '',
});

/** The draft as its form shows it, and what is wrong with it. */
export function readDraft({ base, typed }: Draft) {
  const was = fieldsOf(base);
  const now = { ...was, ...typed };
  const touched = (key: keyof Fields) => now[key] !== was[key];
  const dirty = (Object.keys(was) as (keyof Fields)[]).some(touched);
  const amount = touched('amount') ? readShareAmount(now.amount, Infinity) : { ok: true as const, amount: Math.abs(base.amount) };
  return {
    now, touched, dirty, amount,
    canSave: dirty && amount.ok && amount.amount > 0 && now.date !== null && !(touched('bankText') && !now.bankText.trim()),
  };
}

/** What to send: a field left alone goes as it was, and as null, which changes nothing, when it had nothing. */
export function payloadOf(draft: Draft, applyTo?: CategoryScope): UpdateTransactionPayload {
  const { base } = draft;
  const { now, touched, amount } = readDraft(draft);
  return {
    date: now.date,
    description: touched('bankText') ? now.bankText : base.description ?? null,
    merchant: touched('name') ? now.name.trim() : base.merchant ?? null,
    amount: amount.ok ? amount.amount : null,
    type: now.type,
    // Only a category that was chosen: the one it has can have been renamed or deleted since.
    categoryName: touched('category') ? now.category : null,
    // An emptied note is sent empty: null would leave the old one.
    notes: touched('note') ? now.note.trim() : base.notes ?? null,
    tags: touched('tags') ? now.tags.split(',').map((s) => s.trim()).filter(Boolean) : base.tags ?? null,
    ...(applyTo ? { applyTo } : {}),
    // None from an older server, or from a list saved before this field came.
    ...(base.version === undefined ? {} : { version: base.version }),
  };
}

/** Whether the payment now has everything that was sent. */
export function holds(t: Transaction, sent: UpdateTransactionPayload): boolean {
  const same = (was: unknown, now: unknown) => was === null || (was || '') === (now || '');
  return same(sent.date, t.date) && same(sent.description, t.description) && same(sent.merchant, t.merchant) && sent.amount === Math.abs(t.amount)
    && sent.type === t.type && same(sent.categoryName, t.categoryName) && same(sent.notes, t.notes)
    && (sent.tags === null || (sent.tags ?? []).join() === (t.tags ?? []).join());
}
