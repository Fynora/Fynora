import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { CategoryOption, CategoryTotal } from '../../api/endpoints';
import { CategoryTile } from '../../components/CategoryTile';
import { FaceSheet } from '../../components/sheet/FaceSheet';
import { FaceBody, Said, SheetButton } from '../../components/sheet/SheetParts';
import { TextField } from '../../components/TextField';
import { hapticSelectionIfChanged } from '../../lib/haptics';
import type { LedgerView, Period } from '../../lib/ledgerView';
import { KINDS } from '../../lib/ledgerWords';
import { rupees } from '../../lib/rupees';
import { radius, spacing, typography, useTheme } from '../../theme';
import { withAlpha } from '../../theme/glass';
import type { Account } from '../../types';
import { chartOf } from './chart';
import { CountedFace } from './CountedFace';
import { DatesFace } from './DatesFace';
import { accountName, Chip, OFF } from './FilterChips';
import type { LedgerTotals } from './useLedgerTotals';

export type FilterFace = 'category' | 'account' | 'more' | 'dates' | 'counted';
const TITLES: Record<FilterFace, string> = { category: 'Category', account: 'Account', more: 'More filters', dates: 'Dates', counted: 'What is counted?' };

interface Props {
  /** Null: closed. */
  open: FilterFace | null;
  onClose: () => void;
  view: LedgerView;
  categories: CategoryOption[] | undefined;
  accounts: Account[];
  totals: Pick<LedgerTotals, 'figures' | 'bars' | 'categoryCounts' | 'months'>;
  onFilter: (patch: Partial<LedgerView>) => void;
  onPeriod: (period: Period) => void;
}

/** The one sheet for choosing what the screen shows. A filter applies at once; the button at the bottom only closes. */
export function FilterSheet({ open, onClose, ...rest }: Props) {
  // Counts the openings, so a face opened again starts afresh, and keeps the last one while the sheet slides away.
  const [shown, setShown] = useState<{ face: FilterFace | null; isOpen: boolean; visit: number }>({ face: null, isOpen: false, visit: 0 });
  const isOpen = open !== null;
  if (shown.isOpen !== isOpen || (open && shown.face !== open)) {
    setShown({ face: open ?? shown.face, isOpen, visit: shown.visit + (isOpen && !shown.isOpen ? 1 : 0) });
  }
  const { face } = shown;
  if (!face) return null;
  const key = `${face}-${shown.visit}`;
  return (
    <FaceSheet
      open={isOpen} heading={TITLES[face]} faceKey={key} busy={false} back={null} testID="filter-sheet" onClose={onClose}
      onClosed={() => setShown((now) => (now.isOpen ? now : { ...now, face: null }))}
    >
      <Face key={key} face={face} onClose={onClose} {...rest} />
    </FaceSheet>
  );
}

function Face({ face, onClose, view, categories, accounts, totals, onFilter, onPeriod }: Omit<Props, 'open'> & { face: FilterFace }) {
  const { figures } = totals;
  // Counting, or the count failed: no number is better than another filter's.
  const done = figures ? `Show ${figures.count.toLocaleString('en-IN')} ${figures.count === 1 ? 'payment' : 'payments'}` : 'Done';
  const footer = <SheetButton main icon="checkmark" label={done} onPress={onClose} />;

  if (face === 'counted') return <FaceBody><CountedFace figures={figures} chart={chartOf(view, totals.bars)} /></FaceBody>;
  if (face === 'dates') return <DatesFace period={view.period} months={totals.months} onPeriod={(period) => { onClose(); onPeriod(period); }} />;
  if (face === 'more') return <More view={view} footer={footer} onFilter={onFilter} onClose={onClose} />;
  if (face === 'account') {
    const choose = (accountId?: string) => { hapticSelectionIfChanged(view.accountId, accountId); onFilter({ accountId }); };
    return (
      <Scrolling footer={footer}>
        <Option chosen={!view.accountId} name="All accounts" onPress={() => choose()} />
        {accounts.map((a) => <Option key={a.id} chosen={a.id === view.accountId} name={accountName(a)} onPress={() => choose(a.id)} />)}
      </Scrolling>
    );
  }
  return (
    <Scrolling footer={footer}>
      <Categories
        chosen={view.categoryId} categories={categories ?? []} counts={totals.categoryCounts}
        onChoose={(categoryId) => { hapticSelectionIfChanged(view.categoryId, categoryId); onFilter({ categoryId }); }}
      />
    </Scrolling>
  );
}

/** What a face lists, over a button that stays in sight. */
function Scrolling({ footer, children }: { footer: ReactNode; children: ReactNode }) {
  return (
    <>
      <ScrollView keyboardShouldPersistTaps="handled" style={styles.scroll} contentContainerStyle={styles.body}>{children}</ScrollView>
      <View style={styles.footer}>{footer}</View>
    </>
  );
}

function Option({ chosen, name, spoken, picture, amount, count, onPress }: {
  chosen: boolean; name: string; spoken?: string; picture?: ReactNode; amount?: string | null; count?: string; onPress: () => void;
}) {
  const c = useTheme();
  return (
    <Pressable
      onPress={onPress} accessibilityRole="button" accessibilityLabel={spoken ?? name} accessibilityState={{ selected: chosen }}
      style={({ pressed }) => [styles.option, (chosen || pressed) && { backgroundColor: withAlpha(c.ink, 0.07) }]}
    >
      {picture}
      <View style={styles.words}>
        <Text style={[typography.labelM, { color: c.ink }]}>{name}</Text>
        {count ? <Text style={[typography.bodyS, { color: c.mutedInk }]}>{count}</Text> : null}
      </View>
      {amount ? <Text style={[typography.numberS, { color: c.ink }]}>{amount}</Text> : null}
      {chosen ? <Ionicons name="checkmark" size={18} color={c.ink} /> : null}
    </Pressable>
  );
}

function Categories({ chosen, categories, counts, onChoose }: {
  chosen: string | undefined; categories: CategoryOption[]; counts: CategoryTotal[] | undefined; onChoose: (id?: string) => void;
}) {
  const listed = useMemo(() => {
    const of = new Map(counts?.map((t) => [t.categoryId, t]));
    return categories.map((own) => ({ own, count: of.get(own.id)?.count ?? 0, spending: of.get(own.id)?.spending ?? 0 }))
      // The chosen one stays, or nothing here would say what is on. Not known yet which have payments: all of them.
      .filter(({ own, count }) => !counts || count > 0 || own.id === chosen)
      .sort((a, b) => b.spending - a.spending || b.count - a.count || a.own.name.localeCompare(b.own.name));
  }, [categories, counts, chosen]);
  return (
    <>
      <Option chosen={!chosen} name="All categories" onPress={() => onChoose()} />
      {listed.map(({ own, count, spending }) => {
        const amount = spending > 0 ? rupees(spending) : null;
        const many = counts && (count === 0 ? 'no payments' : `${count.toLocaleString('en-IN')} ${count === 1 ? 'payment' : 'payments'}`);
        return (
          <Option
            key={own.id} chosen={own.id === chosen} name={own.name} spoken={[own.name, amount, many].filter(Boolean).join(', ')} amount={amount} count={many}
            picture={<CategoryTile icon={own.icon} color={own.color} />} onPress={() => onChoose(own.id)}
          />
        );
      })}
    </>
  );
}

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
/** An amount as typed: nothing, a number, or null for something that is not an amount. */
function read(text: string): number | undefined | null {
  const plain = text.replace(/[₹,\s]/g, '');
  if (!plain) return undefined;
  return AMOUNT.test(plain) ? Number(plain) : null;
}

function More({ view, footer, onFilter, onClose }: { view: LedgerView; footer: ReactNode; onFilter: (patch: Partial<LedgerView>) => void; onClose: () => void }) {
  const c = useTheme();
  const [min, setMin] = useState(view.amountMin?.toString() ?? '');
  const [max, setMax] = useState(view.amountMax?.toString() ?? '');
  const [wrong, setWrong] = useState<string | null>(null);
  const [amountMin, amountMax] = [read(min), read(max)];
  const typed = amountMin !== view.amountMin || amountMax !== view.amountMax;

  function show() {
    if (amountMin === null || amountMax === null) return setWrong('Type an amount like 450 or 450.50.');
    if (amountMin !== undefined && amountMax !== undefined && amountMin > amountMax) return setWrong('The lowest amount is above the highest.');
    onFilter({ amountMin, amountMax });
    onClose();
  }
  const heading = (name: string) => <Text accessibilityRole="header" style={[typography.labelM, { color: c.mutedInk }]}>{name}</Text>;
  const toggle = (name: string, on: boolean, patch: Partial<LedgerView>, off: Partial<LedgerView>) => (
    <Chip key={name} label={name} on={on} onPress={() => { hapticSelectionIfChanged(on, !on); onFilter(on ? off : patch); }} />
  );
  const field = (label: string, spoken: string, value: string, set: (value: string) => void) => (
    <View style={styles.field}>
      <TextField
        label={label} accessibilityLabel={spoken} placeholder="₹" keyboardType="decimal-pad" autoComplete="off" value={value}
        onChangeText={(next) => { set(next); setWrong(null); }}
      />
    </View>
  );

  return (
    <Scrolling footer={typed ? <SheetButton main icon="checkmark" label="Show these amounts" onPress={show} /> : footer}>
      <View style={styles.part}>
        {heading('Show only')}
        <View style={styles.chips}>
          {toggle('Check category', !!view.needsReview, { needsReview: true }, OFF.review)}
          {toggle('International', view.international === true, { international: true }, OFF.intl)}
          {toggle('Domestic', view.international === false, { international: false }, OFF.intl)}
        </View>
      </View>
      <View style={styles.part}>
        {heading('Kind')}
        <View style={styles.chips}>
          <Chip label="Any" on={!view.status} onPress={() => { hapticSelectionIfChanged(view.status, undefined); onFilter(OFF.status); }} />
          {KINDS.map((k) => toggle(k.name, view.status === k.status, { status: k.status }, OFF.status))}
        </View>
      </View>
      <View style={styles.part}>
        {heading('Amount')}
        <View style={styles.fields}>{field('From', 'Lowest amount', min, setMin)}{field('To', 'Highest amount', max, setMax)}</View>
        {wrong ? <Said tone="danger" text={wrong} /> : null}
      </View>
    </Scrolling>
  );
}

const styles = StyleSheet.create({
  // Out to the sheet's edge, so the scroll bar is not drawn over the amounts.
  scroll: { flexGrow: 0, flexShrink: 1, marginHorizontal: -spacing.md },
  body: { paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
  footer: { paddingTop: spacing.sm },
  option: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.ms, minHeight: 52, borderRadius: radius.lg, paddingHorizontal: spacing.sm, paddingVertical: 6,
  },
  words: { flex: 1 },
  part: { gap: spacing.sm, paddingHorizontal: spacing.sm, paddingBottom: spacing.ml },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  fields: { flexDirection: 'row', gap: spacing.ms },
  field: { flex: 1 },
});
