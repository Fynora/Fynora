import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { ENTITLEMENT_REQUIRED, NOT_FOUND, PDF_PASSWORD_INVALID, PDF_PASSWORD_REQUIRED, RATE_LIMITED, STATEMENT_SUMMARY_TOO_LARGE } from '../../api/errorCodes';
import { navigateToReimport } from '../../lib/importNavState';
import { trackNavigation } from '../../lib/trackNavigation';
import type { StatementSummary } from '../../types';

/** Everything a statement's transactions feed. Import.tsx refreshes the same after a confirm. */
const CHANGED_BY_A_DELETE = [
  'statement-imports', 'account-coverage', 'dashboard-summary', 'accounts', 'transactions', 'recent-transactions', 'goals', 'insights', 'ai-insights',
  'recurring', 'budgets', 'report-months', 'report', 'people', 'statement-import-transactions',
];
const GONE = 'This statement is no longer here. It may have been deleted in another tab.';

type Failure = { response?: { status?: number; data?: { errorCode?: string; message?: string } } };
/**
 * What Fynora answered. A 404 only means "deleted" with Fynora's own code: while the server
 * restarts, its host can answer 404 for every address. Words that came without a code are the
 * host's too, so they are not shown.
 */
function answer(e: unknown) {
  const res = (e as Failure | undefined)?.response;
  const code = res?.data?.errorCode;
  return { isGone: res?.status === 404 && code === NOT_FOUND, code, message: code ? res?.data?.message : undefined };
}

export type OpenWindow =
  | { kind: 'again'; statement: StatementSummary; needsPassword: boolean; wrong: boolean }
  | { kind: 'delete'; statement: StatementSummary }
  | { kind: 'plus' };

/**
 * Downloads, importing again and deleting. `onRemoved` is told about a statement that is no
 * longer there, and whether the next one may open in its place. */
export function useStatementActions(onRemoved: (id: string, openNext: boolean) => void) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [open, setOpen] = useState<OpenWindow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // State is one render late, so a fast second press is stopped here.
  const working = useRef(false);
  const [downloadError, setDownloadError] = useState<{ statementId: string; message: string } | null>(null);
  const [summaryBusy, setSummaryBusy] = useState<ReadonlySet<string>>(new Set());
  const making = useRef(new Set<string>());

  const { data: plan } = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine() });
  /** Null while loading and when it could not be loaded: then the server is asked, and decides. */
  const summaryIncluded: boolean | null = plan ? plan.features.STATEMENT_SUMMARY_PDF === true : null;
  const wholeFileAllowed: boolean | null = plan ? plan.features.EXTENDED_HISTORY === true : null;

  function refresh() {
    CHANGED_BY_A_DELETE.forEach((key) => { void queryClient.invalidateQueries({ queryKey: [key] }); });
  }
  function show(next: OpenWindow | null) { setError(null); setNotice(null); setOpen(next); }
  function gone(id: string) {
    show(null);
    setNotice(GONE);
    // The next statement would open over the message on a small screen, and hide it.
    onRemoved(id, false);
    refresh();
  }

  async function run(statement: StatementSummary, work: () => Promise<void>, otherwise: (code: string | undefined, message: string | undefined) => void) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      const { isGone, code, message } = answer(e);
      if (isGone) gone(statement.id);
      else otherwise(code, message);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  const importAgain = (statement: StatementSummary, password?: string) => run(statement, async () => {
    const result = await statementImportsApi.reimport(statement.id, password);
    setOpen(null);
    navigateToReimport(navigate, {
      reimportId: statement.id, staging: result.staging, accountId: result.accountId, accountName: result.accountName,
      onlyMonth: result.onlyMonth, password,
    });
  }, (code, message) => {
    if (code === PDF_PASSWORD_REQUIRED || code === PDF_PASSWORD_INVALID) {
      setOpen({ kind: 'again', statement, needsPassword: true, wrong: code === PDF_PASSWORD_INVALID });
    } else setError(message ?? "We couldn't re-import this statement. Please try again.");
  });

  const remove = (statement: StatementSummary) => run(statement, async () => {
    await statementImportsApi.remove(statement.id);
    setOpen(null);
    onRemoved(statement.id, true);
    refresh();
  }, (_code, message) => setError(message ?? "We couldn't delete this statement. Please try again."));

  async function downloadOriginal(statement: StatementSummary) {
    setDownloadError(null);
    setNotice(null);
    try {
      await statementImportsApi.downloadFile(statement.id, statement.downloadFileName ?? statement.fileName);
    } catch (e) {
      const { isGone, message } = answer(e);
      if (isGone) { gone(statement.id); return; }
      setDownloadError({ statementId: statement.id, message: message ?? "We couldn't download the original file. Please try again." });
    }
  }

  async function downloadSummary(statement: StatementSummary) {
    if (summaryIncluded === false) { show({ kind: 'plus' }); return; }
    if (making.current.has(statement.id)) return;
    const mark = (on: boolean) => {
      if (on) making.current.add(statement.id); else making.current.delete(statement.id);
      setSummaryBusy(new Set(making.current));
    };
    setDownloadError(null);
    setNotice(null);
    mark(true);
    try {
      // The server names every statement it can; one it cannot still gets a safe file name.
      await statementImportsApi.downloadSummary(statement.id, statement.summaryFileName ?? 'Fynora_Summary.pdf');
    } catch (e) {
      const { isGone, code, message } = answer(e);
      if (isGone) gone(statement.id);
      else if (code === ENTITLEMENT_REQUIRED) {
        // The plan changed since the page loaded, or was not known yet.
        void queryClient.invalidateQueries({ queryKey: ['entitlements'] });
        show({ kind: 'plus' });
      } else {
        // These two say why and what to do.
        const known = code === STATEMENT_SUMMARY_TOO_LARGE || code === RATE_LIMITED;
        setDownloadError({ statementId: statement.id, message: known && message ? message : "We couldn't make the summary PDF. Please try again." });
      }
    } finally {
      mark(false);
    }
  }

  function showPlans() {
    trackNavigation('subscription', 'contextual');
    void navigate('/app/billing');
  }

  return {
    open, show, busy, error, notice, summaryIncluded, summaryBusy, wholeFileAllowed, downloadError,
    importAgain, remove, downloadOriginal, downloadSummary, showPlans,
  };
}
