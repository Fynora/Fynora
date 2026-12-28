import { useEffect, useRef, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { accountsApi } from '../../api/endpoints';
import { AiSortCard } from '../../components/AiSortCard';
import { BankLogo } from '../../components/BankLogo';
import { GlassPanel } from '../../components/GlassPanel';
import { ImportMoneyInCard } from '../../components/inflow/ImportMoneyInCard';
import { InviteFriendCard } from '../../components/InviteFriendCard';
import { QuickSortCta } from '../../components/QuickSortCta';
import { accountMonths, longMonth, qualifiesForMonths } from '../../lib/statementMonths';
import { spanText } from '../../lib/statementTimeline';
import { trackNavigation } from '../../lib/trackNavigation';
import type { Account, ImportSummary } from '../../types';
import { toLocalDateString } from '../../utils/date';
import { WhatWasAdded } from './ImportSummaryScreen';
import { exact, payments } from './importText';
import { StatementMonths } from './StatementMonths';
import { StatementWarnings } from './StatementWarnings';
import { Paper } from './UploadHero';
import { daysAdded, leftOutText, totals, type LeftOut } from './whatWasAdded';

/** Accounts looked at for a missing month: the ones just added to, then as many as are on screen. */
const LOOKED_AT = 4;

/** A month between two statements with none of its days covered. The account just added to comes first. */
function MissingMonth({ accounts, justAdded, onAdd }: { accounts: Account[]; justAdded: string[]; onAdd: (account: Account) => void }) {
  const mine = accounts.filter(qualifiesForMonths);
  const looked = [...mine.filter((a) => justAdded.includes(a.id)), ...mine.filter((a) => !justAdded.includes(a.id))].slice(0, LOOKED_AT);
  const answers = useQueries({
    queries: looked.map((a) => ({ queryKey: ['account-coverage', a.id], queryFn: () => accountsApi.coverage(a.id) })),
  });
  const today = toLocalDateString(new Date());
  const missing = answers.map(({ data }) => (data ? accountMonths(data.segments, today).missing : []));
  const at = missing.findIndex((m) => m.length > 0);
  if (at < 0) return null;
  const account = looked[at];
  const [month] = missing[at];
  const name = longMonth(month, month.slice(0, 4) !== today.slice(0, 4));
  return (
    <GlassPanel aria-label={`${account.name}, ${name}`} className="import-notice">
      <BankLogo bank={account.bank} size={34} />
      <div>
        <p className="text-sm font-semibold text-ink">Add {account.name}, {name}</p>
        <p className="text-[13px] text-muted">
          {missing[at].length === 1 ? 'The one month missing between its statements.' : `The first of ${missing[at].length} months missing between its statements.`}
        </p>
      </div>
      <button type="button" className="dash-button tap" onClick={() => onAdd(account)}>Add it</button>
    </GlassPanel>
  );
}

/** An import that is finished: what was added, and what is worth doing now. */
export function DoneStep({ summaries, left, accounts, onAddAnother, onAddMonth }: {
  summaries: ImportSummary[];
  left: LeftOut;
  accounts: Account[];
  onAddAnother: () => void;
  /** Opens the steps and the file picker for this account's bank. */
  onAddMonth: (account: Account) => void;
}) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  const [aiSorted, setAiSorted] = useState(0);

  const all = totals(summaries);
  const days = daysAdded(summaries);
  const oneMonth = days && days.from.slice(0, 7) === days.to.slice(0, 7) ? longMonth(days.from.slice(0, 7)) : null;
  const names = [...new Set(summaries.map((s) => s.account?.name).filter((n): n is string => !!n))].join(' and ');
  const about = [names, days && spanText(days.from, days.to)].filter(Boolean).join(', ');
  const ids = summaries.map((s) => s.statementImportId).filter(Boolean);
  const warned = summaries.some((s) => s.warnings.length > 0);
  const hasMonths = accounts.some(qualifiesForMonths);

  return (
    <>
      <div className={`import-add${hasMonths ? '' : ' is-one'}`}>
        <section aria-label="Import finished" className="flow-hero import-hero">
          <div>
            <h2 ref={title} tabIndex={-1} className="import-title">{payments(all.count)} added</h2>
            <p className="import-line">{about && `${about}. `}{leftOutText(left, all.skipped)}</p>
            <dl className="import-figures">
              <div><dt>Money out added</dt><dd className="text-[#f87171]">{exact(all.out)}</dd></div>
              <div><dt>Money in added</dt><dd className="text-[#8ED3AE]">{exact(all.in)}</dd></div>
            </dl>
            <div className="import-actions">
              <Link
                to={days ? `/app/transactions?from=${days.from}&to=${days.to}` : '/app/transactions'}
                onClick={() => trackNavigation('transactions', 'contextual')} className="flow-button inline-flex min-h-[46px] items-center justify-center px-6"
              >
                {oneMonth ? `See ${oneMonth}` : 'See your payments'}
              </Link>
              <button type="button" onClick={onAddAnother} className="flow-link min-h-[44px]">Add another statement</button>
              <Link to="/app" onClick={() => trackNavigation('home', 'contextual')} className="flow-link min-h-[44px]">Go to Dashboard</Link>
            </div>
          </div>
          <Paper />
        </section>
        <StatementMonths accounts={accounts} />
      </div>
      {/* Each card decides for itself whether it applies. With none, the heading goes too (index.css). */}
      <section aria-labelledby="worth-doing" className="import-next">
        <h2 id="worth-doing" className="font-display text-base font-semibold text-ink">Worth doing now</h2>
        {summaries.map((s, i) => <StatementWarnings key={s.statementImportId || i} summary={s} name={summaries.length > 1 ? s.account?.name : undefined} />)}
        {/* First of the questions: the answers change the income figure. */}
        <ImportMoneyInCard statementImportIds={ids} />
        <AiSortCard statementImportIds={ids} onSorted={setAiSorted} />
        <QuickSortCta />
        <MissingMonth accounts={accounts} justAdded={summaries.flatMap((s) => (s.account ? [s.account.id] : []))} onAdd={onAddMonth} />
        {/* Not under a warning: "Fynora sorted your statement" would clash with it. */}
        {!warned && <InviteFriendCard statementImportIds={ids} />}
      </section>
      <WhatWasAdded summaries={summaries} aiSorted={aiSorted} />
    </>
  );
}
