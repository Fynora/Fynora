import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { accountsApi, categoriesApi, importApi, passApi, type FunnelEvent } from '../api/endpoints';
import { IMPORT_SESSION_ALREADY_CONFIRMED } from '../api/errorCodes';
import { importFailureMessage } from '../api/importFailureMessages';
import { WhatStoppedYou } from '../components/activation/WhatStoppedYou';
import { GlassPanel } from '../components/GlassPanel';
import { useAuth } from '../context/AuthContext';
import { Skeleton } from '../design-system';
import type { ImportNavState } from '../lib/importNavState';
import { trackFunnel } from '../lib/trackFunnel';
import { trackNavigation } from '../lib/trackNavigation';
import { AnswerFirst } from '../sealed-pass/PassImport';
import type { Account, ImportSummary } from '../types';
import { CheckImport } from './import/CheckImport';
import { DoneStep } from './import/DoneStep';
import { fromReimport, fromSession, type OpenedImport } from './import/openImport';
import { UploadStep } from './import/UploadStep';
import type { LeftOut } from './import/whatWasAdded';

/** Everything that shows imported payments, or counts them. */
const CHANGED_BY_AN_IMPORT = [
  'dashboard-summary', 'accounts', 'transactions', 'recent-transactions', 'goals', 'insights', 'ai-insights', 'recurring',
  'statement-imports', 'statement-import-groups', 'import-sessions', 'import-jobs-recent', 'account-coverage', 'budgets', 'report-months', 'report',
  // The getting-started list, money with people, and the pass a first statement uses.
  'onboarding', 'people', 'passes-mine',
];
const refreshAfterImport = (queryClient: QueryClient) =>
  CHANGED_BY_AN_IMPORT.forEach((key) => void queryClient.invalidateQueries({ queryKey: [key] }));

const STEPS = ['Upload', 'Check', 'Done'];
type Step =
  | { at: 'upload'; month: Account | null }
  /** `turn` starts the screen again when newer answers are loaded. */
  | { at: 'check'; opened: OpenedImport; turn: number; changedElsewhere: boolean }
  | { at: 'done'; summaries: ImportSummary[]; left: LeftOut };
type Notice = { text: ReactNode; alert: boolean };

const ALREADY_ADDED: Notice = {
  alert: true,
  text: (
    <>
      This import has already been checked and added.{' '}
      <Link to="/app/statements" onClick={() => trackNavigation('statement-history', 'contextual')} className="dash-link tap">See it in Statement History</Link>
    </>
  ),
};

export default function Import() {
  const navigate = useNavigate();
  const { pathname, state: arrival } = useLocation();
  const nav = (arrival as ImportNavState | null) ?? null;
  const queryClient = useQueryClient();
  const { fullName } = useAuth();
  // Kept loaded through a long check, so the done screen does not wait for it (AnswerFirst).
  useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  const accounts = useQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() });
  const categories = useQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list(), retry: false });

  const [step, setStep] = useState<Step>(() => (nav?.kind === 'reimport'
    ? { at: 'check', opened: fromReimport(nav), turn: 0, changedElsewhere: false } : { at: 'upload', month: null }));
  const [notice, setNotice] = useState<Notice | null>(null);
  const [askWhy, setAskWhy] = useState(false);
  const [opening, setOpening] = useState<string | null>(nav?.kind === 'resume' ? nav.resumeSessionId : null);
  // Goes up when the upload step has to forget the file it was following.
  const [uploads, setUploads] = useState(0);

  // Each at most once a visit. A ref, so that it survives StrictMode running the effects twice.
  const told = useRef(new Set<FunnelEvent>());
  const tell = useCallback((event: FunnelEvent) => {
    if (told.current.has(event)) return;
    told.current.add(event);
    trackFunnel(event);
  }, []);
  useEffect(() => tell('IMPORT_SCREEN_OPENED'), [tell]);
  useEffect(() => { if (step.at === 'check') tell('REVIEW_OPENED'); }, [step.at, tell]);

  const title = useRef<HTMLHeadingElement>(null);
  const was = useRef(step.at);
  useEffect(() => {
    if (was.current === step.at) return;
    was.current = step.at;
    // An import opened again starts at the question that is still open.
    if (document.activeElement?.hasAttribute('data-open-question')) return;
    window.scrollTo({ top: 0 });
    // The done screen has a title of its own.
    if (step.at !== 'done') title.current?.focus();
  }, [step.at]);

  // How the page was reached stays in the history entry until it is replaced.
  const forgetArrival = () => { if (arrival) void navigate(pathname, { replace: true }); };

  const turn = useRef(0);
  async function open(id: string, from: 'upload' | 'unfinished' | 'another-tab') {
    const mine = ++turn.current;
    setNotice(null);
    setAskWhy(false);
    setOpening(id);
    try {
      // The statement is matched to an account, so the accounts come first. Null when they cannot be loaded.
      const [session, , , sessions] = await Promise.all([
        importApi.getSession(id),
        queryClient.fetchQuery({ queryKey: ['accounts'], queryFn: () => accountsApi.list() }).catch(() => null),
        queryClient.fetchQuery({ queryKey: ['categories'], queryFn: () => categoriesApi.list() }).catch(() => null),
        queryClient.fetchQuery({ queryKey: ['import-sessions'], queryFn: () => importApi.listSessions() }).catch(() => null),
      ]);
      if (turn.current !== mine) return;
      const opened = fromSession(session, sessions?.find((s) => s.id === id)?.expiresAt ?? null);
      setStep({ at: 'check', opened, turn: mine, changedElsewhere: from === 'another-tab' });
    } catch (e: any) {
      if (turn.current !== mine) return;
      void queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
      setUploads((n) => n + 1);
      setStep({ at: 'upload', month: null });
      if (e.response?.data?.errorCode === IMPORT_SESSION_ALREADY_CONFIRMED) setNotice(ALREADY_ADDED);
      else if (from === 'upload') {
        setNotice({ alert: true, text: "Your statement was read, but we couldn't open it. Open it from your unfinished imports." });
      } else if (e.response === undefined || e.response.status >= 500) {
        setNotice({ alert: true, text: "We couldn't open your statement. It is safe in your unfinished imports. Check your connection and try again." });
      } else setNotice({ alert: true, text: 'This unfinished import is no longer available. It may have expired. Upload the statement again.' });
    } finally {
      if (turn.current === mine) setOpening(null);
    }
  }

  // Once, on arrival from the import's own page.
  const arrived = useRef(false);
  useEffect(() => {
    if (arrived.current || nav?.kind !== 'resume') return;
    arrived.current = true;
    void open(nav.resumeSessionId, 'unfinished');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function startAgain(month: Account | null = null) {
    turn.current++;
    setOpening(null);
    setNotice(null);
    setAskWhy(false);
    setUploads((n) => n + 1);
    setStep({ at: 'upload', month });
    void queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
    forgetArrival();
  }

  // What the page said about the last file no longer applies.
  function fileChosen() {
    tell('FILE_CHOSEN');
    setNotice(null);
    setAskWhy(false);
    forgetArrival();
  }
  const at = ['upload', 'check', 'done'].indexOf(step.at);

  return (
    <div className="dash-page import-stack">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <h1 ref={title} tabIndex={-1} className="font-display text-[1.65rem] font-semibold leading-tight tracking-[-0.025em] text-ink focus:outline-none">
          {step.at === 'check' ? 'Check your statement' : 'Import a statement'}
        </h1>
        <ol aria-label="Steps" className="import-steps">
          {STEPS.map((name, i) => <li key={name} aria-current={i === at ? 'step' : undefined}>{name}</li>)}
        </ol>
      </div>
      {notice && <GlassPanel role={notice.alert ? 'alert' : 'status'} className="import-notice text-sm text-ink"><div>{notice.text}</div></GlassPanel>}

      {step.at === 'upload' && (
        <>
          {askWhy && <div className="glass-panel empty:hidden"><WhatStoppedYou moment="NOT_CONFIRMED" /></div>}
          {nav?.kind === 'retry' && (
            <GlassPanel role="status" data-testid="retry-context" className="import-notice text-sm text-ink">
              <div>
                <p className="font-semibold [overflow-wrap:anywhere]">Trying {nav.retryFileName} again</p>
                <p className="text-muted">Last time: {importFailureMessage(nav.retryFailureCode) ?? "Fynora couldn't complete this import."} Choose the file again below.</p>
              </div>
            </GlassPanel>
          )}
          {nav?.kind === 'resume' && opening === nav.resumeSessionId ? (
            <Skeleton.Region label="Opening your statement"><Skeleton.Block className="h-[380px] w-full rounded-[20px]" /></Skeleton.Region>
          ) : (
            <UploadStep
              key={uploads} accounts={accounts.data ?? []} opening={opening} followOnOpen={nav === null && step.month === null} month={step.month}
              onFileChosen={fileChosen} onOpen={(id, from) => void open(id, from)}
            />
          )}
        </>
      )}
      {step.at === 'check' && (
        <CheckImport
          key={step.turn} opened={step.opened} accounts={accounts.data ?? null} categories={categories.data ?? []} fullName={fullName}
          changedElsewhere={step.changedElsewhere} onRetryAccounts={() => void accounts.refetch()}
          onAdded={(summaries, left) => {
            refreshAfterImport(queryClient);
            setStep({ at: 'done', summaries, left });
            forgetArrival();
          }}
          onLeave={() => startAgain()}
          onDiscarded={() => { startAgain(); setAskWhy(true); }}
          onGone={(why) => {
            startAgain();
            setNotice(why === 'added' ? ALREADY_ADDED : { alert: true, text: why === 'expired'
              ? 'This import was removed after 48 hours. Nothing was added.'
              : 'This import is no longer available. If it is not in Statement History, upload the statement again.' });
          }}
          onReload={() => void open(step.opened.checked.sessionId!, 'another-tab')}
        />
      )}
      {step.at === 'done' && (
        <AnswerFirst saved={step.summaries.map((s) => s.statementImportId)}>
          <DoneStep
            summaries={step.summaries} left={step.left} accounts={accounts.data ?? []} onAddAnother={() => startAgain()} onAddMonth={startAgain}
          />
        </AnswerFirst>
      )}
    </div>
  );
}
