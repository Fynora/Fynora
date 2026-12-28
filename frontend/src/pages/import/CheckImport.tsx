import { useEffect, useReducer, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { importApi, statementImportsApi, type CategoryOption } from '../../api/endpoints';
import { ACCOUNT_LIMIT_REACHED, IMPORT_SESSION_ALREADY_CONFIRMED, STATEMENT_PERIOD_TOO_LONG } from '../../api/errorCodes';
import { GlassPanel } from '../../components/GlassPanel';
import type { DiscardReason } from '../../lib/discardReasons';
import { newIdempotencyKey } from '../../lib/idempotencyKey';
import type { Account, ImportSummary } from '../../types';
import { CheckStep, type AddAnswers } from './CheckStep';
import { buildConfirm, buildMultiConfirm, buildReimportConfirm } from './confirmRequest';
import { checkReducer, sectionToSend, startCheck } from './importState';
import { startFrom, type OpenedImport } from './openImport';
import { useSavedAnswers } from './useSavedAnswers';
import { leftOut, type LeftOut } from './whatWasAdded';

/** Holds the answers for one opened import, saves them, and adds it. */
export function CheckImport({ opened, accounts, categories, fullName, changedElsewhere, onRetryAccounts, onAdded, onLeave, onDiscarded, onGone, onReload }: {
  opened: OpenedImport;
  accounts: Account[] | null;
  categories: CategoryOption[];
  fullName: string | null;
  /** These answers replaced older ones on this page. */
  changedElsewhere: boolean;
  onRetryAccounts: () => void;
  onAdded: (summaries: ImportSummary[], left: LeftOut) => void;
  onLeave: () => void;
  onDiscarded: () => void;
  /** It can no longer be added from here. */
  onGone: (why: 'added' | 'expired' | 'missing') => void;
  /** Another tab saved newer answers. */
  onReload: () => void;
}) {
  const queryClient = useQueryClient();
  const [first] = useState(() => startFrom(opened, accounts, categories.map((c) => c.name)));
  const [state, dispatch] = useReducer(checkReducer, first.state);
  const { sessionId } = opened.checked;
  const saving = useSavedAnswers({ sessionId, state, revision: opened.revision, onChangedElsewhere: onReload });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<{ message: string; plus: boolean } | null>(null);
  const busy = useRef(false);
  // One key for one statement added again: trying again after a lost reply cannot add it twice.
  const attempt = useRef<string | null>(null);
  // An earlier Add whose reply never came may have worked, so the page must not say nothing was added.
  const unsure = useRef(false);

  // The accounts came after the statement did: match it now, where the person has not chosen.
  const hadAccounts = useRef(accounts !== null);
  useEffect(() => {
    if (hadAccounts.current || accounts === null) return;
    hadAccounts.current = true;
    dispatch({ type: 'accounts-from', sections: startCheck({ sections: opened.sections, accounts, reimport: opened.reimport }).sections });
  }, [accounts, opened]);

  async function send(answers: AddAnswers): Promise<ImportSummary[]> {
    const sections = state.sections.map((_, i) => sectionToSend(state, i));
    const context = { existingAccounts: accounts ?? [], ...answers };
    if (opened.reimport) {
      const { reimportId, password } = opened.reimport;
      attempt.current ??= newIdempotencyKey();
      return [await statementImportsApi.confirmReimport(reimportId, buildReimportConfirm(sections[0], answers, password, attempt.current))];
    }
    if (sections.length > 1) return (await importApi.confirmMulti(buildMultiConfirm(sessionId!, sections, context))).perAccount;
    const payload = buildConfirm(sessionId!, sections[0], context);
    return [await (state.month ? importApi.confirm(payload, { latestMonthOnly: true }) : importApi.confirm(payload))];
  }

  async function add(answers: AddAnswers) {
    if (busy.current) return;
    busy.current = true;
    setAdding(true);
    setError(null);
    // Adding sends every answer itself. A save landing after it would find the import gone.
    saving.stop();
    try {
      onAdded(await send(answers), leftOut(state));
    } catch (e: any) {
      busy.current = false;
      setAdding(false);
      const code = e.response?.data?.errorCode;
      if (sessionId && code === IMPORT_SESSION_ALREADY_CONFIRMED) { onGone('added'); return; }
      const status = e.response?.status;
      // An expired import is refused without a code of its own, and is gone altogether soon after.
      const { keptUntil } = opened.checked;
      const late = keptUntil !== null && Date.now() >= Date.parse(keptUntil);
      if (sessionId && (status === 404 || (status === 400 && !code && late))) {
        onGone(late && !unsure.current ? 'expired' : 'missing');
        return;
      }
      if (status === undefined || status >= 500) unsure.current = true;
      saving.resume();
      setError({
        message: e.response?.data?.message ?? "We couldn't complete the import. Please try again.",
        plus: code === ACCOUNT_LIMIT_REACHED || code === STATEMENT_PERIOD_TOO_LONG,
      });
    }
  }

  async function discard(reason: DiscardReason | null) {
    if (!sessionId || busy.current) return;
    busy.current = true;
    setError(null);
    saving.stop();
    try {
      await importApi.discardSession(sessionId, reason, true);
      void queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
      onDiscarded();
    } catch {
      busy.current = false;
      saving.resume();
      setError({ message: "We couldn't discard this unfinished import. Please try again.", plus: false });
    }
  }

  return (
    <>
      {(changedElsewhere || first.lostAccount) && (
        <GlassPanel role="status" aria-label="Before you go on" className="import-notice text-sm text-ink">
          <div className="space-y-1">
            {changedElsewhere && <p>You changed this in another tab. These are the newer answers.</p>}
            {first.lostAccount && <p>The account you chose is no longer in Fynora. Check which account this goes to.</p>}
          </div>
        </GlassPanel>
      )}
      <CheckStep
        state={state} accounts={accounts} categories={categories} checked={opened.checked} fullName={fullName} saveStatus={saving.status}
        adding={adding} error={error} dispatch={dispatch} onAdd={(answers) => void add(answers)} onLeave={onLeave}
        onDiscard={(reason) => void discard(reason)} onRetryAccounts={onRetryAccounts} resumed={opened.answers !== null}
      />
    </>
  );
}
