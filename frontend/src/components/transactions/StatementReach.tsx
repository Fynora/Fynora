import { Calendar } from 'lucide-react';
import type { Period } from '../../lib/ledgerView';
import { statementReach } from '../../lib/statementReach';
import type { Account } from '../../types';

export function StatementReach({ period, accounts, accountId }: { period: Period; accounts: Account[]; accountId?: string }) {
  const reach = statementReach(period, accounts, accountId);
  if (!reach) return null;
  return (
    <p className={`mb-3 flex items-start gap-2 text-[13px] ${reach.incomplete ? 'text-warning' : 'text-muted'}`}>
      <Calendar size={15} aria-hidden="true" className="mt-0.5 flex-shrink-0" />
      <span>{reach.text}</span>
    </p>
  );
}
