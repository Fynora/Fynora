import { useEffect, useRef, useState } from 'react';
import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { accountsApi } from '../../api/endpoints';
import { NOT_FOUND } from '../../api/errorCodes';
import { BankLogo } from '../../components/BankLogo';
import { FaceSheet } from '../../components/sheet/FaceSheet';
import { mayHaveGoneThrough, refusalCode, refusalText } from '../../lib/accountForm';
import { bankLine, deleteLines } from '../../lib/accountWords';
import { spokenStatementTitle } from '../../lib/statementName';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AppTabParamList, MoreStackParamList } from '../../navigation/types';
import type { Account } from '../../types';
import { AddFace } from './AddFace';
import { BalanceFace } from './BalanceFace';
import { DetailsFace } from './DetailsFace';
import { EditFace } from './EditFace';
import { HandFace } from './HandFace';
import { PlusFace, plusTitle } from './PlusOffer';
import { useAccountForm } from './useAccountForm';
import type { AccountsScreenState } from './useAccountsScreen';

/** What the sheet can show. From `add` on, no account is open. */
export type Face = 'details' | 'bank' | 'edit' | 'balance' | 'add' | 'hand' | 'plus';

const isAdding = (face: Face) => face === 'add' || face === 'hand' || face === 'plus';

/** The title of each form. The account's name goes under it. */
function titleOf(face: Face, account: Account): string {
  if (face === 'bank') return 'Which bank is this?';
  if (face === 'edit') return 'Edit details';
  return account.accountType === 'CREDIT_CARD' ? 'How much do you owe today?' : 'What is in it today?';
}

/**
 * An account, or adding one, from the bottom of the screen. Each form takes the place of what is in it.
 *
 * It is open while an account is, or while `face` is one of the three for adding. Those end by asking
 * for `details`, with no account open.
 */
export function AccountSheet({ screen, face, onFace, asks, onAnswered, today, onClosed }: {
  screen: Pick<AccountsScreenState, 'open' | 'close' | 'retry' | 'statementsFor' | 'statementsFailed' | 'saved' | 'refreshAll'
    | 'accounts' | 'full' | 'readPlanAgain' | 'added' | 'removed'>;
  face: Face;
  onFace: (face: Face) => void;
  /** Whether the screen is asking which bank an account is from. */
  asks: (account: Account) => boolean;
  /** The person said which bank it is, "Other bank" included. */
  onAnswered: (accountId: string) => void;
  today: string;
  /** The sheet has gone from the screen. */
  onClosed: () => void;
}) {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const { open } = screen;

  const adding = isAdding(face);
  const isOpen = adding || open !== null;
  // Counts the openings, so a form opened again before it has slid away starts afresh.
  // `full` is decided once, on opening: a place taken somewhere else must not remove a half-filled form.
  const [visit, setVisit] = useState({ open: false, count: 0, first: face, full: false });
  if (visit.open !== isOpen) setVisit({ open: isOpen, count: visit.count + (isOpen ? 1 : 0), first: face, full: adding && screen.full });
  // Plus was bought since, or a place came free. The offer then turns into what was asked for.
  else if (visit.full && !screen.full) setVisit({ ...visit, full: false });

  // Kept while it slides away, so it does not empty on the way out.
  const [shown, setShown] = useState<{ account: Account | null; face: Face } | null>(null);
  const nowShown = adding ? { account: null, face: visit.full ? 'plus' as const : face } : open ? { account: open, face } : null;
  if (nowShown && (shown?.account !== nowShown.account || shown.face !== nowShown.face)) setShown(nowShown);
  const faceKey = shown ? `${shown.face}-${shown.account?.id ?? 'new'}-${visit.count}` : '';
  const form = useAccountForm(faceKey, screen.refreshAll);
  const { readPlanAgain } = screen;
  const offering = isOpen && shown?.face === 'plus';
  useEffect(() => { if (offering) readPlanAgain(); }, [offering, readPlanAgain]);
  const openId = useRef<string | null>(null);
  useEffect(() => { openId.current = open?.id ?? null; }, [open]);

  if (!shown) return null;
  const { account } = shown;
  const shut = () => (adding ? onFace('details') : screen.close());

  const more = navigation as unknown as NavigationProp<MoreStackParamList>;
  /** To another screen. It is never under an open sheet. */
  /** `go` says where to with `trackNavigation` itself: scripts/check-nav-tracking-coverage.py looks for it beside each link. */
  function leave(go: () => void) {
    if (form.busy) return;
    shut();
    go();
  }
  // This screen is in the More stack, so the way to another tab is its parent.
  const tabs = () => navigation.getParent<BottomTabNavigationProp<AppTabParamList>>();
  const toImport = () => leave(() => { trackNavigation('import-statement', 'contextual'); tabs()?.navigate('Import'); });

  if (!account) {
    const back = shown.face === 'hand' && visit.first === 'add' ? () => form.leave(() => onFace('add')) : null;
    return (
      <FaceSheet
        open={isOpen} faceKey={faceKey} busy={form.busy} back={back} onClose={() => form.leave(shut)} onClosed={onClosed} testID="account-sheet"
        heading={shown.face === 'add' ? 'Add an account' : shown.face === 'hand' ? 'Add an account by hand' : plusTitle(screen.accounts)}
      >
        {shown.face === 'add' ? <AddFace onImport={toImport} onByHand={() => onFace('hand')} /> : null}
        {shown.face === 'hand' ? (
          <HandFace
            key={faceKey} accounts={screen.accounts} form={form} onUnlisted={screen.refreshAll} onLimit={() => onFace('plus')}
            onAdded={(added) => { screen.added(added); onFace('details'); }}
          />
        ) : null}
        {shown.face === 'plus' ? <PlusFace accounts={screen.accounts} onPlans={() => leave(() => { trackNavigation('subscription', 'contextual'); more.navigate('Subscription'); })} onClose={shut} /> : null}
      </FaceSheet>
    );
  }
  const bank = bankLine(account, asks(account));

  const saved = (updated: Account) => {
    if (shown?.face === 'bank') onAnswered(account.id);
    screen.saved(updated);
    // The answer may come after another account was opened.
    if (openId.current === account.id) onFace('details');
  };

  function remove(gone: Account) {
    const done = () => screen.removed(gone);
    void form.run('accounts:delete', async () => { await accountsApi.remove(gone.id); done(); }, async (e) => {
      // Already gone: deleted on the web, or by a first try whose reply was lost.
      if (refusalCode(e) === NOT_FOUND) { done(); return null; }
      if (mayHaveGoneThrough(e)) screen.refreshAll();
      return refusalText(e, "We couldn't delete this account. Please try again.");
    });
  }
  function askToDelete() {
    // Its buttons are still there while the sheet slides away.
    if (!open) return;
    form.ask(
      `Delete ${open.name} from Fynora?`,
      ['Nothing changes at your bank.', ...deleteLines(open, screen.accounts.length > 1), "This can't be undone."].join('\n\n'),
      'Keep it', 'Delete account', () => remove(open),
    );
  }
  /** To a form. Not while the account is being deleted. */
  const toFace = (next: Face) => { if (!form.busy) onFace(next); };

  const details = shown.face === 'details';
  return (
    <FaceSheet
      open={open !== null} faceKey={faceKey} busy={form.busy} back={details ? null : () => form.leave(() => onFace('details'))}
      onClose={() => form.leave(screen.close)} onClosed={onClosed} testID="account-sheet"
      leading={details ? <BankLogo bank={account.bank} size={42} /> : undefined} heading={details ? account.name : titleOf(shown.face, account)}
      sub={details ? bank : account.name} spokenSub={details ? spokenStatementTitle(bank) : undefined}
    >
      {details ? (
        <DetailsFace
          account={account} today={today} live={open !== null} deleting={form.busy} problem={form.problem}
          statements={screen.statementsFor(account.id)} statementsFailed={screen.statementsFailed} onRetryStatements={screen.retry}
          onImport={toImport}
          onTransactions={() => leave(() => {
            trackNavigation('transactions', 'contextual');
            tabs()?.navigate('Transactions', { filters: { accountId: account.id, label: account.name, nonce: Date.now() } });
          })}
          onStatements={() => leave(() => {
            trackNavigation('statement-history', 'contextual');
            more.navigate('Statements', { accountId: account.id, nonce: Date.now() });
          })}
          onEnterBalance={() => toFace('balance')} onEdit={() => toFace('edit')} onDelete={askToDelete}
        />
      ) : null}
      {shown.face === 'edit' || shown.face === 'bank' ? (
        <EditFace key={faceKey} account={account} form={form} bankOnly={shown.face === 'bank'} onSaved={saved} />
      ) : null}
      {shown.face === 'balance' ? <BalanceFace key={faceKey} account={account} today={today} form={form} onSaved={saved} /> : null}
    </FaceSheet>
  );
}
