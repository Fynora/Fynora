import { useState } from 'react';
import { useNavigation, type NavigationProp, type ParamListBase } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { BankLogo } from '../../components/BankLogo';
import { FaceSheet } from '../../components/sheet/FaceSheet';
import { bankLine } from '../../lib/accountWords';
import { spokenStatementTitle } from '../../lib/statementName';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AppTabParamList, MoreStackParamList } from '../../navigation/types';
import type { Account } from '../../types';
import { DetailsFace } from './DetailsFace';
import type { AccountsScreenState } from './useAccountsScreen';

/** What the sheet can show. From `add` on, no account is open. */
export type Face = 'details' | 'bank' | 'edit' | 'balance' | 'add' | 'hand' | 'plus';

/** An account, from the bottom of the screen. Each form takes the place of what is in it. */
export function AccountSheet({ screen, face, onFace, asks, today, onDelete, onClosed }: {
  screen: Pick<AccountsScreenState, 'open' | 'close' | 'retry' | 'statementsFor' | 'statementsFailed'>;
  face: Face;
  onFace: (face: Face) => void;
  /** Whether the screen is asking which bank an account is from. */
  asks: (account: Account) => boolean;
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

  return (
    <FaceSheet
      open={open !== null} faceKey={`${shown.face}-${account.id}`} busy={false} back={shown.face === 'details' ? null : () => onFace('details')}
      onClose={screen.close} onClosed={onClosed} testID="account-sheet"
      leading={<BankLogo bank={account.bank} size={42} />} heading={account.name} sub={bank} spokenSub={spokenStatementTitle(bank)}
    >
      {shown.face === 'details' ? (
        <DetailsFace
          account={account} today={today} live={open !== null}
          statements={screen.statementsFor(account.id)} statementsFailed={screen.statementsFailed} onRetryStatements={screen.retry}
          onImport={() => leave('import-statement')} onTransactions={() => leave('transactions')} onStatements={() => leave('statement-history')}
          onEnterBalance={() => onFace('balance')} onEdit={() => onFace('edit')} onDelete={() => onDelete(account)}
        />
      ) : null}
    </FaceSheet>
  );
}
