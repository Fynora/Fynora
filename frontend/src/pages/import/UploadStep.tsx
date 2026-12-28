import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { entitlementsApi, importApi, importJobsApi, statementImportsApi } from '../../api/endpoints';
import { PassForImport } from '../../sealed-pass/PassImport';
import { qualifiesForMonths } from '../../lib/statementMonths';
import type { Account } from '../../types';
import { BankSteps } from './BankSteps';
import { StatementMonths } from './StatementMonths';
import { UploadBelow } from './UploadBelow';
import { UploadHero } from './UploadHero';
import { useStatementUpload } from './useStatementUpload';

/** The first step: choosing a statement, and following it until it has been read. */
export function UploadStep({ accounts, opening, followOnOpen, month, onFileChosen, onOpen }: {
  accounts: Account[];
  /** The import being opened. */
  opening: string | null;
  followOnOpen: boolean;
  /** Came here to add a missing month of this account: its bank's steps and the file picker are open. */
  month: Account | null;
  onFileChosen: () => void;
  onOpen: (sessionId: string, from: 'upload' | 'unfinished') => void;
}) {
  const queryClient = useQueryClient();
  const upload = useStatementUpload({ onReady: (id) => onOpen(id, 'upload'), onFileChosen, followOnOpen });
  const sessions = useQuery({ queryKey: ['import-sessions'], queryFn: () => importApi.listSessions() });
  const history = useQuery({ queryKey: ['statement-import-groups'], queryFn: () => statementImportsApi.listGroupedByAccount() });
  const jobs = useQuery({ queryKey: ['import-jobs-recent'], queryFn: () => importJobsApi.recent(), staleTime: 0 });
  const plan = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine() });

  const [stepsOpen, setStepsOpen] = useState(month !== null);
  const steps = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const picked = useRef(false);
  useEffect(() => {
    if (!month || picked.current) return;
    picked.current = true;
    root.current?.querySelector<HTMLInputElement>('input[type="file"]')?.click();
  }, [month]);

  const { state } = upload;

  // One that cannot be loaded counts as none: choosing a file never waits for it.
  const groups = history.data ?? (history.isError ? [] : undefined);
  const hasStatements = groups?.some((g) => !g.deleted && g.statements.length > 0);
  const waiting = sessions.data ?? (sessions.isError ? [] : undefined);
  const reading = state.kind === 'uploading' || (state.kind === 'job' && state.over !== 'failed');

  return (
    <div ref={root} className="import-stack">
      <PassForImport />
      <div className={`import-add${accounts.some(qualifiesForMonths) ? '' : ' is-one'}`}>
        <UploadHero
          upload={upload} sessions={waiting} hasStatements={hasStatements} free={plan.data?.planCode === 'FREE'}
          onReady={(id) => onOpen(id, 'upload')} onFinish={(id) => onOpen(id, 'unfinished')} finishing={opening}
          onDiscard={async (id, reason) => {
            await importApi.discardSession(id, reason, true);
            await queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
          }}
          stepsOpen={stepsOpen}
          onSteps={() => {
            setStepsOpen(!stepsOpen);
            if (!stepsOpen) setTimeout(() => steps.current?.focus(), 0);
          }}
        />
        <StatementMonths accounts={accounts} />
      </div>
      {stepsOpen && !reading && <BankSteps accounts={accounts} forAccount={month} headingRef={steps} />}
      {!reading && (
        <UploadBelow
          groups={groups ?? []} jobs={jobs.data ?? []} shownJob={state.kind === 'job' ? state.jobId : null}
          first={hasStatements === false && waiting?.length === 0}
        />
      )}
    </div>
  );
}
