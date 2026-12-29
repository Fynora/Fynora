import { useEffect, useRef, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { entitlementsApi, statementImportsApi } from '../../api/endpoints';
import { ENTITLEMENT_REQUIRED, PDF_PASSWORD_INVALID, PDF_PASSWORD_REQUIRED } from '../../api/errorCodes';
import { apiErrorCode, toUserMessage } from '../../lib/apiError';
import { AppAlert } from '../../lib/appAlert';
import { hapticError, hapticSuccess } from '../../lib/haptics';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { deleteLines, rowName } from '../../lib/statementRows';
import { trackNavigation } from '../../lib/trackNavigation';
import type { AppTabParamList, MoreStackParamList } from '../../navigation/types';
import type { AccountStatementGroup, StatementSummary } from '../../types';

type Failure = { statementId: string; of: 'delete' | 'file'; message: string };
type Again = { statementId: string; needsPassword: boolean; wrong: boolean; error: string | null };

/** Only Fynora's own answer counts: while it restarts, its host sends a 404 for everything. */
const isGone = (e: unknown) => (e as { response?: { status?: number } } | undefined)?.response?.status === 404 && apiErrorCode(e) === 'NOT_FOUND';

/** Importing a statement again, deleting it, and its two files. */
export function useStatementActions({ openId, onClose, onGone }: {
  /** The statement the sheet shows, or null. An answer about another one changes nothing on screen. */
  openId: string | null;
  onClose: () => void;
  /** The server no longer has a statement the list still showed. */
  onGone: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const navigation = useNavigation();
  const open = useRef(openId);
  useEffect(() => { open.current = openId; }, [openId]);

  const [busyId, setBusyId] = useState<string | null>(null);
  // State is one render late, so a fast second press is stopped here.
  const working = useRef(false);
  const [again, setAgain] = useState<Again | null>(null);
  const [plusFor, setPlusFor] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  // One at a time, original or summary: the share sheet shows one file, and both are written to the
  // same cache folder under their own names, which two statements can share.
  const [downloading, setDownloading] = useState<{ statementId: string; kind: 'summary' | 'original' } | null>(null);
  const sharing = useRef(false);

  const { data: plan } = useQuery({ queryKey: ['entitlements'], queryFn: () => entitlementsApi.mine(), staleTime: 60_000 });
  /** Null while the plan is not known. Then nothing is locked, and the server decides. */
  const summaryIncluded: boolean | null = plan ? plan.features.STATEMENT_SUMMARY_PDF === true : null;
  const wholeFileAllowed: boolean | null = plan ? plan.features.EXTENDED_HISTORY === true : null;

  /** Its row goes at once; the lists are then read again. */
  function removed(id: string) {
    queryClient.setQueryData<AccountStatementGroup[]>(['statement-imports'], (now) => now
      ?.map((g) => ({ ...g, statements: g.statements.filter((s) => s.id !== id) })));
    // An earlier copy can count again now, so what each statement holds is asked again too.
    void queryClient.invalidateQueries({ queryKey: ['statement-import-transactions'] });
    invalidateFinancialData(queryClient);
  }
  function gone(id: string) {
    setAgain(null);
    onGone(id);
    removed(id);
  }
  function closeAll() {
    setAgain(null);
    setPlusFor(null);
    setFailure(null);
    onClose();
  }

  async function run(statement: StatementSummary, context: string, work: () => Promise<void>, otherwise: (e: unknown) => boolean | void) {
    if (working.current) return;
    working.current = true;
    setBusyId(statement.id);
    setFailure(null);
    const startedAt = requestStartedAt();
    try {
      await work();
    } catch (e) {
      if (isGone(e)) gone(statement.id);
      else if (otherwise(e) !== false) reportTransportFailure(e, context, startedAt);
    } finally {
      working.current = false;
      setBusyId(null);
    }
  }

  /**
   * Reads the stored file again. It goes without a password first: the file is on the server, so trying
   * costs one small request, and most files need none.
   */
  const importAgain = (statement: StatementSummary, password?: string) => run(statement, 'statement-history:reimport', async () => {
    const result = await statementImportsApi.reimport(statement.id, password);
    closeAll();
    // The review is the Import tab's own. This screen is in the More stack, so the way there is its parent.
    trackNavigation('import-statement', 'contextual');
    navigation.getParent<BottomTabNavigationProp<AppTabParamList>>()?.navigate('Import', {
      reimport: {
        statementImportId: statement.id, accountId: result.accountId, accountName: result.accountName, staging: result.staging,
        // Confirming reads the stored file once more, so it needs the password again.
        onlyMonth: result.onlyMonth, password, nonce: Date.now(),
      },
    });
  }, (e) => {
    const code = apiErrorCode(e);
    const locked = code === PDF_PASSWORD_REQUIRED || code === PDF_PASSWORD_INVALID;
    setAgain((now) => ({
      statementId: statement.id,
      needsPassword: locked || now?.needsPassword === true,
      wrong: code === PDF_PASSWORD_INVALID,
      error: locked ? null : toUserMessage(e, "We couldn't re-import this statement. Please try again."),
    }));
    // A locked file is not a failure.
    return !locked;
  });

  const remove = (statement: StatementSummary) => run(statement, 'statement-history:delete', async () => {
    await statementImportsApi.remove(statement.id);
    hapticSuccess();
    // Closed before its row goes, so it is not taken for one deleted somewhere else.
    if (open.current === statement.id) closeAll();
    removed(statement.id);
  }, (e) => {
    hapticError();
    setFailure({ statementId: statement.id, of: 'delete', message: toUserMessage(e, "We couldn't delete this statement. Please try again.") });
  });

  /** `held` and `returning` are how many transactions go, and how many come back; null when not known. */
  function askDelete(statement: StatementSummary, group: AccountStatementGroup, held: number | null, returning: number | null) {
    const { main, comesBack } = deleteLines(statement, group.statements, held, returning);
    AppAlert.alert(`Delete ${rowName(statement)}?`, comesBack ? `${main}\n\n${comesBack}` : main, [
      { text: 'Keep it', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void remove(statement) },
    ]);
  }

  async function share(statement: StatementSummary, kind: 'summary' | 'original', work: () => Promise<void>, fallback: string) {
    if (sharing.current) return;
    sharing.current = true;
    setDownloading({ statementId: statement.id, kind });
    setFailure(null);
    const startedAt = requestStartedAt();
    try {
      await work();
    } catch (e) {
      if (isGone(e)) gone(statement.id);
      else if (kind === 'summary' && apiErrorCode(e) === ENTITLEMENT_REQUIRED) {
        // The plan changed since the screen loaded, or was not known yet.
        void queryClient.invalidateQueries({ queryKey: ['entitlements'] });
        if (open.current === statement.id) setPlusFor(statement.id);
      } else {
        reportTransportFailure(e, kind === 'summary' ? 'statement-history:summary' : 'statement-history:share', startedAt);
        setFailure({ statementId: statement.id, of: 'file', message: toUserMessage(e, fallback) });
      }
    } finally {
      sharing.current = false;
      setDownloading(null);
    }
  }

  return {
    busyId,
    again,
    startAgain: (s: StatementSummary) => { setFailure(null); setAgain({ statementId: s.id, needsPassword: false, wrong: false, error: null }); },
    endAgain: () => setAgain(null),
    importAgain,
    askDelete,
    /** The exact file that was uploaded, under Fynora's name for it. */
    original: (s: StatementSummary) => share(s, 'original',
      () => statementImportsApi.downloadFile(s.id, s.downloadFileName ?? s.fileName), "We couldn't open the original file. Please try again."),
    /** The server names every statement it can; one it cannot still gets a safe file name. */
    summary: async (s: StatementSummary) => {
      if (summaryIncluded === false) { setFailure(null); setPlusFor(s.id); return; }
      await share(s, 'summary', () => statementImportsApi.downloadSummary(s.id, s.summaryFileName ?? 'Fynora_Summary.pdf'),
        "We couldn't make the summary PDF. Please try again.");
    },
    downloading,
    /** The last failure, for the page to say when its statement is not open any more. */
    failure,
    errorFor: (id: string, of: Failure['of']) => (failure?.statementId === id && failure.of === of ? failure.message : null),
    summaryIncluded,
    wholeFileAllowed,
    /** The statement whose sheet says the summary is part of Plus. */
    plusFor,
    endPlus: () => setPlusFor(null),
    showPlans: () => {
      closeAll();
      trackNavigation('subscription', 'contextual');
      (navigation as unknown as NativeStackNavigationProp<MoreStackParamList>).navigate('Subscription');
    },
    importStatement: () => {
      closeAll();
      trackNavigation('import-statement', 'contextual');
      navigation.getParent<BottomTabNavigationProp<AppTabParamList>>()?.navigate('Import');
    },
    closeAll,
  };
}
export type StatementActions = ReturnType<typeof useStatementActions>;
