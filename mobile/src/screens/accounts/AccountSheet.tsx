import { useEffect, useRef, useState } from 'react';
import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { BankLogo } from '../../components/BankLogo';
import { FaceSheet } from '../../components/sheet/FaceSheet';
import { bankLine } from '../../lib/accountWords';
import { spokenStatementTitle } from '../../lib/statementName';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AppTabParamList, MoreStackParamList } from '../../navigation/types';
import type { Account } from '../../types';
import { BalanceFace } from './BalanceFace';
import { DetailsFace } from './DetailsFace';
import { EditFace } from './EditFace';
import { useAccountForm } from './useAccountForm';
import type { AccountsScreenState } from './useAccountsScreen';

/** What the sheet can show. From `add` on, no account is open. */
export type Face = 'details' | 'bank' | 'edit' | 'balance' | 'add' | 'hand' | 'plus';

/** The title of each form. The account's name goes under it. */
function titleOf(face: Face, account: Account): string {
  if (face === 'bank') return 'Which bank is this?';
  if (face === 'edit') return 'Edit details';
  return account.accountType === 'CREDIT_CARD' ? 'How much do you owe today?' : 'What is in it today?';
}

/** An account, from the bottom of the screen. Each form takes the place of what is in it. */
export function AccountSheet({ screen, face, onFace, asks, onAnswered, today, onDelete, onClosed }: {
  screen: Pick<AccountsScreenState, 'open' | 'close' | 'retry' | 'statementsFor' | 'statementsFailed' | 'saved' | 'refreshAll'>;
  face: Face;
  onFace: (face: Face) => void;
  /** Whether the screen is asking which bank an account is from. */
  asks: (account: Account) => boolean;
  /** The person said which bank it is, "Other bank" included. */
  onAnswered: (accountId: string) => void;
  today: string;
  onDelete: (account: Account) => void;
  /** The sheet has gone from the screen. */
  onClosed: () => void;
}) {
  const navigation = useNavigation<NavigationProp<ParamListBase>>();
  const { open } = screen;

  // Kept while it slides away, so it does not empty on the way out.
  const [shown, setShown] = useState<{ account: Account; face: Face } | null>(null);
  if (open && (shown?.account !== open || shown.face !== face)) setShown({ account: open, face });
  // Counts the openings, so a form opened again before it has slid away starts afresh.
  const [visit, setVisit] = useState({ open: false, count: 0 });
  if (visit.open !== (open !== null)) setVisit({ open: open !== null, count: visit.count + (open ? 1 : 0) });
  const faceKey = shown ? `${shown.face}-${shown.account.id}-${visit.count}` : '';
  const form = useAccountForm(faceKey, screen.refreshAll);
  const openId = useRef<string | null>(null);
  useEffect(() => { openId.current = open?.id ?? null; }, [open]);

  if (!shown) return null;
  const { account } = shown;
  const bank = bankLine(account, asks(account));

  /** To another screen. The import, the transactions and the statements are never under an open sheet. */
  function leave(destination: 'import-statement' | 'transactions' | 'statement-history') {
    screen.close();
    trackNavigation(destination, 'contextual');
    // This screen is in the More stack, so the way to another tab is its parent.
    const tabs = navigation.getParent<BottomTabNavigationProp<AppTabParamList>>();
    if (destination === 'import-statement') tabs?.navigate('Import');
    else if (destination === 'transactions') tabs?.navigate('Transactions', { filters: { accountId: account.id, label: account.name, nonce: Date.now() } });
    else (navigation as unknown as NavigationProp<MoreStackParamList>).navigate('Statements', { accountId: account.id, nonce: Date.now() });
  }

  function saved(updated: Account) {
    if (shown?.face === 'bank') onAnswered(account.id);
    screen.saved(updated);
    // The answer may come after another account was opened.
    if (openId.current === account.id) onFace('details');
  }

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
          account={account} today={today} live={open !== null}
          statements={screen.statementsFor(account.id)} statementsFailed={screen.statementsFailed} onRetryStatements={screen.retry}
          onImport={() => leave('import-statement')} onTransactions={() => leave('transactions')} onStatements={() => leave('statement-history')}
          onEnterBalance={() => onFace('balance')} onEdit={() => onFace('edit')} onDelete={() => onDelete(account)}
        />
      ) : null}
      {shown.face === 'edit' || shown.face === 'bank' ? (
        <EditFace key={faceKey} account={account} form={form} bankOnly={shown.face === 'bank'} onSaved={saved} />
      ) : null}
      {shown.face === 'balance' ? <BalanceFace key={faceKey} account={account} today={today} form={form} onSaved={saved} /> : null}
    </FaceSheet>
  );
}
