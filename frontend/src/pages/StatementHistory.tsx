import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { UploadCloud } from 'lucide-react';
import { importJobsApi } from '../api/endpoints';
import { GlassPanel } from '../components/GlassPanel';
import { StatementRefreshBanner } from '../components/statementRefresh/StatementRefreshBanner';
import { Skeleton } from '../design-system';
import { listedRecentImports, recentImportsRefetchIntervalMs } from '../lib/importJob';
import { deleteLines, fullName, returningWith } from '../lib/statementRows';
import { trackNavigation } from '../lib/trackNavigation';
import type { StatementSummary } from '../types';
import { DetailsFrame } from './statementHistory/DetailsFrame';
import { GapDetails } from './statementHistory/GapDetails';
import { StatementDetails, useHeldTransactions } from './statementHistory/StatementDetails';
import { DeleteStatementDialog, ImportAgainDialog, SummaryPlusDialog } from './statementHistory/StatementDialogs';
import { StatementList } from './statementHistory/StatementList';
import { Timeline } from './statementHistory/Timeline';
import { UnfinishedUploads } from './statementHistory/UnfinishedUploads';
import { useStatementActions } from './statementHistory/useStatementActions';
import { useStatementPage } from './statementHistory/useStatementPage';

/** Counts what a delete will do from the transactions held now, which is why it is its own component. */
function DeleteWindow({ statement, name, all, ...rest }: {
  statement: StatementSummary; name: string; all: StatementSummary[]; busy: boolean; error: string | null; onConfirm: () => void; onClose: () => void;
}) {
  const [held, ...earlier] = useHeldTransactions([statement, ...returningWith(statement, all)]);
  const known = earlier.every((n) => n !== null);
  const returning = known ? earlier.reduce<number>((sum, n) => sum + (n ?? 0), 0) : null;
  return <DeleteStatementDialog name={name} lines={deleteLines(statement, all, held, returning)} {...rest} />;
}

/** Why something the person pressed could not be done. Moves to it once nothing covers it. */
function Notice({ text, covered }: { text: string; covered: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!covered) box.current?.focus(); }, [text, covered]);
  return <GlassPanel ref={box} role="alert" tabIndex={-1} className="scroll-mt-28 text-sm text-ink">{text}</GlassPanel>;
}

/** Every statement the person imported: what each account covers, and one statement at a time in full. */
export default function StatementHistory() {
  const navigate = useNavigate();
  const page = useStatementPage();
  const actions = useStatementActions(page.removed);

  // A broken answer only hides this section; it never blocks the statements. Checked on every
  // visit, and again on a timer while something is still being read.
  const { data: recentJobs } = useQuery({
    queryKey: ['import-jobs-recent'], queryFn: () => importJobsApi.recent(), staleTime: 0,
    refetchInterval: (query) => recentImportsRefetchIntervalMs(query.state.data ?? []),
  });
  const unfinished = listedRecentImports(recentJobs ?? []);

  const { chosen, groups } = page;
  const all = groups.flatMap((g) => g.statements);
  const groupOf = (s: StatementSummary) => groups.find((g) => g.statements.some((x) => x.id === s.id));
  const nameOf = (s: StatementSummary) => { const g = groupOf(s); return g ? fullName(s, g) : s.fileName; };
  const toImport = () => { trackNavigation('import-statement', 'contextual'); void navigate('/app/import'); };
  const onClose = page.wide ? undefined : page.close;
  const { open } = actions;

  return (
    <div className="pb-6">
      <div className="mb-[18px] flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
        <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] text-ink">Statement history</h1>
        {groups.length > 0 && (
          <button type="button" onClick={toImport} className="cover-action is-main !w-auto"><UploadCloud size={18} aria-hidden="true" />Import statement</button>
        )}
      </div>

      {/* minmax(0, …): the timeline is wider than a small screen and scrolls inside itself, never the page. */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-[18px]">
        <StatementRefreshBanner />
        {actions.notice && <Notice text={actions.notice} covered={!page.wide && chosen !== null} />}

        {page.stale && (
          <div role="status" className="dash-stale !m-0">
            <p>We couldn't refresh. Showing what was last loaded.</p>
            <button type="button" onClick={page.retry} className="dash-link">Try again</button>
          </div>
        )}

        {page.status === 'loading' && (
          <Skeleton.Region label="Loading statement history">
            <div className="grid gap-[18px]">
              <Skeleton.Block className="h-56 w-full rounded-[20px]" />
              <Skeleton.Block className="h-11 w-full max-w-[360px]" />
              {[0, 1].map((i) => <Skeleton.Block key={i} className="h-64 w-full rounded-[20px]" />)}
            </div>
          </Skeleton.Region>
        )}
        {page.status === 'failed' && (
          <GlassPanel role="alert" className="py-10 text-center">
            <h2 className="font-display text-base font-semibold text-ink">We couldn't load your statements.</h2>
            <button type="button" onClick={page.retry} className="dash-button mt-4 min-h-[44px]">Try again</button>
          </GlassPanel>
        )}
        {page.status === 'ready' && groups.length > 0 && (
          <Timeline rows={page.rows} groups={groups} chosen={chosen} checking={page.checkingGaps} onChoose={page.choose} onChooseGap={page.chooseGap} />
        )}
        <UnfinishedUploads jobs={unfinished} />
        {page.status === 'ready' && groups.length === 0 && (
          <section className="flow-hero cover-empty">
            <div>
              <h2 className="cover-title">Every statement you import is kept here</h2>
              <p className="cover-line">Once you import one, you can see which days it covers, download the original and open its transactions.</p>
              <button type="button" onClick={toImport} className="flow-button mt-6 min-h-[44px]">Import your first statement</button>
            </div>
            <div aria-hidden="true" className="cover-boxes">{Array.from({ length: 18 }, (_, i) => <i key={i} />)}</div>
          </section>
        )}

        {groups.length > 0 && (
          <div className={`cover-two${page.wide && chosen ? ' has-details' : ''}`}>
            <StatementList
              startAccount={page.startAccount} groups={groups} dates={page.dates} chosenId={chosen?.kind === 'statement' ? chosen.statement.id : null}
              onChoose={page.choose} onDownload={(s) => { void actions.downloadOriginal(s); }} downloadError={actions.downloadError}
            />
            <DetailsFrame wide={page.wide} open={chosen !== null} shownId={chosen?.kind === 'statement' ? chosen.statement.id : chosen?.gap.start ?? null} onClose={page.close}>
              {chosen?.kind === 'statement' && (
                <StatementDetails
                  chosen={chosen} all={all} dates={page.dates} summaryIncluded={actions.summaryIncluded} summaryBusy={actions.summaryBusy.has(chosen.statement.id)} wholeFileAllowed={actions.wholeFileAllowed}
                  error={actions.downloadError?.statementId === chosen.statement.id ? actions.downloadError.message : null}
                  onOriginal={() => { void actions.downloadOriginal(chosen.statement); }} onSummary={() => { void actions.downloadSummary(chosen.statement); }}
                  onImportAgain={() => actions.show({ kind: 'again', statement: chosen.statement, needsPassword: false, wrong: false })}
                  onDelete={() => actions.show({ kind: 'delete', statement: chosen.statement })}
                  onChoose={page.choose} onPlans={actions.showPlans} previous={page.previous} next={page.next} onClose={onClose}
                />
              )}
              {chosen?.kind === 'gap' && <GapDetails chosen={chosen} previous={page.previous} next={page.next} onImport={toImport} onClose={onClose} />}
            </DetailsFrame>
          </div>
        )}
      </div>

      {open?.kind === 'again' && (
        <ImportAgainDialog
          name={nameOf(open.statement)} busy={actions.busy} needsPassword={open.needsPassword} wrong={open.wrong} error={actions.error}
          onSubmit={(password) => { void actions.importAgain(open.statement, password); }} onClose={() => actions.show(null)}
        />
      )}
      {open?.kind === 'delete' && (
        <DeleteWindow
          statement={open.statement} name={nameOf(open.statement)} all={all} busy={actions.busy} error={actions.error}
          onConfirm={() => { void actions.remove(open.statement); }} onClose={() => actions.show(null)}
        />
      )}
      {open?.kind === 'plus' && <SummaryPlusDialog onPlans={actions.showPlans} onClose={() => actions.show(null)} />}
    </div>
  );
}
