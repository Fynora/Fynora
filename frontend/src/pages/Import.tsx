import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  CheckCircle2, UploadCloud, AlertTriangle, FileText, FileSpreadsheet, Trash2, RefreshCw, Shield,
  Sparkles, Lock, X, ArrowRight,
} from 'lucide-react';
import {
  importApi, importJobsApi, statementImportsApi, categoriesApi, accountsApi, passApi,
  type StagingResult, type PreviousImport, type FreePlanLimitNotice, type ActivationMoment,
} from '../api/endpoints';
import { newIdempotencyKey } from '../lib/idempotencyKey';
import {
  PDF_PASSWORD_REQUIRED, PDF_PASSWORD_INVALID, IMPORT_SESSION_ALREADY_CONFIRMED,
  ACCOUNT_LIMIT_REACHED, STATEMENT_PERIOD_TOO_LONG,
} from '../api/errorCodes';
import {
  importFailureMessage, isStatementRefusal, isUnreadStatementLayout, PDF_PASSWORD_HINT,
  SERVER_FAILURE_MESSAGE, UNSUPPORTED_FILE_MESSAGE, UNREAD_LAYOUT_MESSAGE,
  UNREAD_LAYOUT_REVIEW_CONSENT, UNREAD_LAYOUT_REVIEW_MESSAGE, UNREAD_LAYOUT_TITLE,
} from '../api/importFailureMessages';
import importHero from '../assets/import/import-hero.png';
import { BankLogo } from '../components/BankLogo';
import { StatementName } from '../components/StatementName';
import { PasswordInput } from '../components/PasswordInput';
import { MaskedAccountNumber } from '../components/MaskedAccountNumber';
import { VerificationPanel } from '../components/VerificationPanel';
import StatementHandlingPanel from '../components/StatementHandlingPanel';
import { flaggedRows } from '../components/verificationFlags';
import { matchExistingAccount } from '../lib/accountMatch';
import { isLikelyMatch } from '../lib/holderNameMatcher';
import { DuplicateReview } from '../components/DuplicateReview';
import { ImportProgress } from '../components/ImportProgress';
import { ImportTimeline } from '../components/ImportTimeline';
import { UploadProgressPanel, type UploadPanelState } from '../components/UploadProgressPanel';
import {
  EMPTY_REVIEW, applyDecisionToSimilar, beginReview, decide, decideAllUnresolved, nothingSelected,
  setIncluded, toConfirmedRows, unresolvedCount, type DuplicateDecision, type RowReview,
} from '../lib/importReview';
import { estimateOpeningBalanceFromTotalDue, toNewAccountPayload } from '../lib/newAccountPayload';
import { accountNameForBank, initialBankChoice } from '../lib/importBank';
import { isHeld } from '../lib/importJob';
import { AnswerFirst, PassForImport } from '../sealed-pass/PassImport';
import { Button, ConfirmDialog, IconButton, FinoraCard, useDialogA11y } from '../design-system';
import { DiscardReasonPicker } from '../components/DiscardReasonPicker';
import type { DiscardReason } from '../lib/discardReasons';
import type { ImportNavState } from '../lib/importNavState';
import { useAuth } from '../context/AuthContext';
import type {
  Account, DetectedAccountInfo, VerificationReport, ImportSummary, StagedAccountSection, StagedRow,
  UnparseableRow,
} from '../types';
import { formatDate } from '../utils/date';
import { trackNavigation } from '../lib/trackNavigation';
import { trackFunnel, type FunnelEvent } from '../lib/trackFunnel';
import { WhatStoppedYou } from '../components/activation/WhatStoppedYou';
import { AmountOwedQuestion } from '../components/AmountOwedQuestion';
import { amountOwedToSend, shouldAskAmountOwed } from '../lib/amountOwed';
import { AccountChoiceFields } from './import/AccountPart';
import { monthName, ReimportOnlyMonthNotice, FreePlanLimitBanner } from './import/FreePlanLimitBanner';
import { ImportSummaryScreen, MultiImportSummaryScreen } from './import/ImportSummaryScreen';
import { TransactionPreviewTable } from './import/TransactionPreviewTable';
import { UnparseableRowsPanel } from './import/UnparseableRowsPanel';
import {
  initialSectionState, sectionAsksAmountOwed, amountOwedBlocks, updateSection, sectionLabel,
  type AccountChoice, type SectionState,
} from './import/importSection';

type Step = 'upload' | 'review' | 'summary';

/** Sends an import-funnel moment unless this visit already sent it (Gate 2a spec §3: at most once per
 *  screen visit; the server collapses the rest to one row a day anyway). */
function trackFunnelOnce(sent: Set<FunnelEvent>, event: FunnelEvent) {
  if (sent.has(event)) return;
  sent.add(event);
  trackFunnel(event);
}

// How long the "Completed" checkmark stays on screen before the step actually advances -- long
// enough to register as a real confirmation, short enough not to feel like a delay. Exported so a
// test can assert against the same number rather than a magic 900 duplicated in the test file.
export const UPLOAD_COMPLETE_DWELL_MS = 900;

/** How long the password of a held upload survives with the page in the background before it is
 *  forgotten (locked-statement plan, task 5): long enough to switch tabs and come back, no longer. */
export const HELD_PASSWORD_BACKGROUND_MS = 5 * 60 * 1000;

// What the dwell actually waits. Always UPLOAD_COMPLETE_DWELL_MS in the app; tests set it to 0
// unless they are about the checkmark itself, because most of Import.test.tsx's tests sat through
// the real 900ms one after another (about 50s of a 58s file).
let uploadCompleteDwellMs = UPLOAD_COMPLETE_DWELL_MS;

/** Test-only: how long the Completed checkmark dwells. Reset to UPLOAD_COMPLETE_DWELL_MS after use. */
export function setUploadCompleteDwellForTests(ms: number) {
  uploadCompleteDwellMs = ms;
}

// Shared between confirmImport() and confirmMultiImport() -- the Dashboard (and everywhere else
// fed by this data) should refresh automatically once an import completes, regardless of whether
// it went into one account or several. Mirrors StatementHistory.tsx's own invalidation set.
function invalidateImportRelatedQueries(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
  void queryClient.invalidateQueries({ queryKey: ['accounts'] });
  void queryClient.invalidateQueries({ queryKey: ['transactions'] });
  void queryClient.invalidateQueries({ queryKey: ['recent-transactions'] });
  void queryClient.invalidateQueries({ queryKey: ['goals'] });
  void queryClient.invalidateQueries({ queryKey: ['insights'] });
  // Insights' "Worth a look" with its sidebar dot, and the repeating payments: this may be the statement they asked for.
  void queryClient.invalidateQueries({ queryKey: ['ai-insights'] });
  void queryClient.invalidateQueries({ queryKey: ['recurring'] });
  void queryClient.invalidateQueries({ queryKey: ['statement-imports'] });
  void queryClient.invalidateQueries({ queryKey: ['account-coverage'] });
  void queryClient.invalidateQueries({ queryKey: ['budgets'] });
  void queryClient.invalidateQueries({ queryKey: ['report-months'] });
  void queryClient.invalidateQueries({ queryKey: ['report'] });
  // Getting-started checklist's "Import first statement" item is derived directly from
  // ImportJob existence -- without this, ChecklistWidget would keep showing it incomplete until
  // its own cache happened to age out on its own.
  void queryClient.invalidateQueries({ queryKey: ['onboarding'] });
  // Money with people (balances, questions, and People Part 15's after-upload card) reads the new payments.
  void queryClient.invalidateQueries({ queryKey: ['people'] });
  // A first statement is what lets someone send a pass, and what uses the one they were sent.
  void queryClient.invalidateQueries({ queryKey: ['passes-mine'] });
}

export default function Import() {
  const fileInput = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  // Kept loaded through a long review, so the summary does not have to wait for it (AnswerFirst).
  useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  const { fullName } = useAuth();

  // "Re-import Statement" (from the Statement History page) lands here with the original file's
  // staging result already computed server-side — see StatementImportService.reimport(). There's
  // no browser File object in this case (the bytes never left the server), so this page skips
  // straight to the review step, locked to the account the statement already belongs to.
  //
  // One cast, discriminated by the `kind` tag every navigate() call site below sets -- not a
  // per-shape field-existence guess. That guessing approach caused a real bug once (a blind
  // truthiness cast on ReimportNavState alone was truthy for ANY non-null state, so arriving with
  // only `{resumeSessionId}` still took the reimport branch and crashed reading `.staging.rows`
  // off a value that was never a ReimportResult), and a field-existence check per shape is the
  // same class of guess with an extra step. A third shape (RetryFailedImportNavState) made
  // copy-pasting that check again the wrong call.
  const navState = (location.state as ImportNavState | null) ?? null;
  const reimportState = navState?.kind === 'reimport' ? navState : null;
  const resumeState = navState?.kind === 'resume' ? navState : null;
  const retryState = navState?.kind === 'retry' ? navState : null;

  const [step, setStep] = useState<Step>('upload');
  // The import-funnel moments this visit has already sent. A ref, not state: it guards a side
  // effect and must not re-render, and it survives StrictMode running the effects below twice.
  const funnelSent = useRef<Set<FunnelEvent>>(new Set());
  useEffect(() => {
    trackFunnelOnce(funnelSent.current, 'IMPORT_SCREEN_OPENED');
  }, []);
  // Every path into the review (a fresh upload, a watched queued job, a resumed or re-opened import)
  // ends in setStep('review'), so watching the step covers them all.
  useEffect(() => {
    if (step === 'review') trackFunnelOnce(funnelSent.current, 'REVIEW_OPENED');
  }, [step]);
  // "disables both motion props entirely rather than just shrinking them" -- same convention
  // Button.tsx/QuickActionCard.tsx already established: an empty props object means the step's
  // motion.div mounts/unmounts in its final state with no transition at all, and AnimatePresence
  // never delays the unmount waiting on an exit animation that isn't there.
  const prefersReducedMotion = useReducedMotion();
  const stepMotionProps = prefersReducedMotion
    ? {}
    : {
        initial: { opacity: 0, y: 8 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -8 },
        transition: { duration: 0.18, ease: 'easeOut' as const },
      };
  const [error, setError] = useState<string | null>(null);
  // Sprint 4 item 22. Whether the CURRENT error banner is one the user can fix themselves --
  // distinct from `error` itself so the banner can pick warning (ACTION_REQUIRED) vs danger
  // (FAILED) coloring, matching ImportTimeline's identical distinction for the async path. Never
  // set directly -- showError()/clearError() below are the only two ways `error` changes, so this
  // can never go stale from a PREVIOUS error (e.g. an ACTION_REQUIRED parse failure) while a new,
  // unrelated one (network failure, a validation message, a discard failure) is being shown.
  const [errorActionRequired, setErrorActionRequired] = useState(false);
  // plans.ts's "Unlimited accounts" / "Statements longer than one month" Plus/Premium promises: whether
  // the CURRENT error banner is one of the two Free-tier caps (ACCOUNT_LIMIT_REACHED /
  // STATEMENT_PERIOD_TOO_LONG), which get a "See Plus" link the ordinary confirm-failure
  // banner doesn't -- same "actionRequired changes the banner" precedent as Sprint 4 item 22 above.
  const [errorUpgradeRequired, setErrorUpgradeRequired] = useState(false);

  // Gate 2a spec §4.1: the "What stopped you?" question this screen is showing, if any -- REFUSED
  // beside a server refusal, NOT_CONFIRMED after a cancelled review. It goes with the error state:
  // cleared whenever the banner is, so choosing a new file (which clears the banner) clears it too.
  const [askMoment, setAskMoment] = useState<ActivationMoment | null>(null);

  function showError(message: string, actionRequired = false, upgradeRequired = false) {
    setError(message);
    setErrorActionRequired(actionRequired);
    setErrorUpgradeRequired(upgradeRequired);
  }
  function clearError() {
    setError(null);
    setErrorActionRequired(false);
    setErrorUpgradeRequired(false);
    setAskMoment(null);
  }

  // The queued import currently being watched, if this deployment queues them at all.
  //
  // `asyncAvailable` is asked once on mount rather than assumed: the queue is opt-in per
  // deployment, and the alternative — send the upload and read the 503 — would push the whole file
  // across the network before finding out, then push it again on the synchronous path.
  const [jobId, setJobId] = useState<string | null>(null);
  // The password typed for an upload the accuracy check then held, kept in memory for that one job
  // only, so a locked statement can be given to our team with one tap (V379; owner's decision
  // 2026-12-15: ask right at the hold). Forgotten on every way out: used or declined (the panel),
  // another job on screen, leaving the page (unmount) or signing out, and 5 minutes in the
  // background. Never written anywhere.
  const [heldUploadPassword, setHeldUploadPassword] = useState<{ jobId: string; password: string } | null>(null);
  const rememberedPassword = heldUploadPassword && heldUploadPassword.jobId === jobId
    ? heldUploadPassword.password : null;
  useEffect(() => {
    if (heldUploadPassword && heldUploadPassword.jobId !== jobId) setHeldUploadPassword(null);
  }, [heldUploadPassword, jobId]);
  useEffect(() => {
    if (!heldUploadPassword) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        timer ??= setTimeout(() => setHeldUploadPassword(null), HELD_PASSWORD_BACKGROUND_MS);
      } else if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== null) clearTimeout(timer);
    };
  }, [heldUploadPassword]);
  const [asyncAvailable, setAsyncAvailable] = useState(false);
  // Statement refresh, step 4: whether this deployment may keep a protected PDF's password, and
  // whether the user ticked the box to let it. Never ticked by default -- keeping a password is
  // something the user chooses, per upload.
  const [savePasswordOffered, setSavePasswordOffered] = useState(false);
  const [savePassword, setSavePassword] = useState(false);
  // Set when the user asked to keep the password but the file turned out not to be locked, so
  // nothing was kept -- said out loud rather than letting them believe it was saved.
  const [passwordNotKept, setPasswordNotKept] = useState(false);

  // Staged rows. `review` holds the include flags and the duplicate decisions as one value --
  // see lib/importReview.ts for why they are not two pieces of state.
  const [rows, setRows] = useState<StagedRow[]>([]);
  const [review, setReview] = useState<RowReview>(EMPTY_REVIEW);
  const [chosenCategory, setChosenCategory] = useState<string[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  // "Never lose information" -- rows the backend couldn't parse, shown for transparency.
  const [unparseableRows, setUnparseableRows] = useState<UnparseableRow[]>([]);

  // Target account: an existing one, or a new one built from what the statement told us
  const [existingAccounts, setExistingAccounts] = useState<Account[]>([]);
  const [detectedAccount, setDetectedAccount] = useState<DetectedAccountInfo | null>(null);
  const [verification, setVerification] = useState<VerificationReport | null>(null);
  // F-33: an earlier import of these exact bytes, shown as a notice on the review step. Never a gate.
  const [previousImport, setPreviousImport] = useState<PreviousImport | null>(null);
  // Gate 2b (spec §5.3): the session a reviewer released after an accuracy hold. The review step
  // then says it was approved, as well as that nothing is saved until the user confirms.
  const [approvedAfterReview, setApprovedAfterReview] = useState(false);
  // The Free one-month limit this statement will be refused under at Import, told up front so the
  // person doesn't review every row first (FreePlanLimitNotice). It IS a gate, unlike the notice
  // above: the Import button waits on it, because the backend would refuse. `limitOverridden` is
  // the way past it for someone who has just upgraded elsewhere -- the backend stays the judge.
  const [freePlanLimit, setFreePlanLimit] = useState<FreePlanLimitNotice | null>(null);
  const [limitOverridden, setLimitOverridden] = useState(false);
  // "Import only the latest month" (Sid, 2026-11-17): the Free customer chose to import just the
  // notice's month. Rows outside it are unticked; the server checks the same and uses the month's
  // own balances. `includedBeforeLatestMonth` is what Undo puts back.
  const [latestMonthOnly, setLatestMonthOnly] = useState(false);
  const [includedBeforeLatestMonth, setIncludedBeforeLatestMonth] = useState<boolean[] | null>(null);
  const limitBlocksImport = freePlanLimit !== null && !limitOverridden && !latestMonthOnly;
  const [accountChoice, setAccountChoice] = useState<AccountChoice>('new');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<Account['accountType']>('SAVINGS');
  const [newOpeningBalance, setNewOpeningBalance] = useState('');
  const [newCreditLimit, setNewCreditLimit] = useState('');
  const [newDueDate, setNewDueDate] = useState('');
  // The new account's bank and whether the user typed their own name -- see SectionState.
  const [newBankId, setNewBankId] = useState('');
  const [newNameEdited, setNewNameEdited] = useState(false);
  // "How much do you owe on this card today?" (lib/amountOwed.ts).
  const [amountOwed, setAmountOwed] = useState('');
  const [amountOwedSkipped, setAmountOwedSkipped] = useState(false);

  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [multiSummary, setMultiSummary] = useState<ImportSummary[] | null>(null);
  const [confirming, setConfirming] = useState(false);
  // The key for the current re-import confirm attempt; see the call site below for why it is reused
  // across retries. Cleared on success so a later, genuinely new re-import is not mistaken for a
  // replay -- re-importing the same statement again after correcting something is legitimate.
  const confirmAttemptKey = useRef<string | null>(null);

  // docs/proposals/account-ownership-intelligence-proposal.md §3.1. A client-side pre-check only
  // -- it decides whether to show the "Statement Check" dialog before confirming; the backend
  // independently computes and persists the authoritative OwnershipMatchStatus at confirm time
  // (see OwnershipMatchService), which is the source of truth for audit purposes. Reset per
  // upload via the effects that already clear detectedAccount, so a second file in the same
  // session gets its own check.
  const [ownershipWarningOpen, setOwnershipWarningOpen] = useState(false);
  const [ownershipWarningAcknowledged, setOwnershipWarningAcknowledged] = useState(false);
  // "This is my account" on that dialog: the confirm asks the server to save the user's own profile
  // name as the account's holder. "Continue anyway" leaves this false, keeping the printed name.
  const [holderIsMine, setHolderIsMine] = useState(false);
  // The same answer when the statement's holder could not be read at all (no name, so no warning
  // to answer): a checkbox on the review screen. See holderClaimAvailable().
  const [claimHolder, setClaimHolder] = useState(false);

  // Set only for a multi-account PDF upload (see SectionState above) -- null the rest of the
  // time, and the single flat rows/detectedAccount/etc. state above is what's used instead.
  const [multiSections, setMultiSections] = useState<SectionState[] | null>(null);

  // 0-100 while a file is uploading, null otherwise -- purely the network-transfer portion (see
  // ProgressCallback's own doc comment in endpoints.ts), so 100% means "processing," not "done."
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  // True for a brief dwell after a synchronous stage call succeeds, before the step actually
  // advances to 'review' -- see celebrateThenAdvance below. Deliberately not derived from
  // uploadProgress: at the moment this flips true, uploadProgress is still 100 (this state exists
  // ON TOP of it), and it needs to survive uploadProgress being reset back to null when the dwell
  // ends, or the completed panel would flash back to idle for one frame before 'review' renders.
  const [uploadCompleted, setUploadCompleted] = useState(false);
  const completionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (completionTimer.current) clearTimeout(completionTimer.current);
  }, []);

  // A chosen PDF, held here between selection and upload so the optional password can be typed
  // first, and so a wrong password can be retried against the SAME file without re-picking it.
  // CSV keeps its original one-action upload -- it has no password to ask about, and adding a
  // step there would slow the common case down for nothing.
  const [pendingPdf, setPendingPdf] = useState<File | null>(null);
  // A protected PDF that looked like a statement but could not be read, on the path that keeps
  // nothing: the offer to keep its password and send it through the queue, where an unread
  // statement is held for the team instead of failing with nobody seeing it. Belongs to the file
  // it was made for: picking another one, or none, withdraws it.
  const [reviewOfferFor, setReviewOfferFor] = useState<File | null>(null);
  const reviewOffer = reviewOfferFor !== null && reviewOfferFor === pendingPdf;
  const [pdfPassword, setPdfPassword] = useState('');
  // Which of the two backend password outcomes we last saw, or null before we've tried. Drives
  // the copy in the password panel; see PDF_PASSWORD_REQUIRED/INVALID in endpoints.ts.
  const [passwordState, setPasswordState] = useState<'required' | 'invalid' | null>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  // ADR-0002: the backend now persists the staged file/rows server-side (ImportSession), keyed
  // by this id -- confirmImport() sends it instead of re-uploading the original file a second
  // time, which is what used to require holding onto the File object in state after staging.
  const [sessionId, setSessionId] = useState<string | null>(null);
  // Purely cosmetic — shown as a small badge in the review step so it's obvious at a glance which
  // path staged this session, same spirit as the "Detected {bank}" callout below.
  const [fileFormat, setFileFormat] = useState<'CSV' | 'PDF' | null>(null);

  // "Continue previous import" (Premium Import Reliability v1, §3) -- a staged session the user
  // never confirmed, e.g. a closed tab or a lost connection between upload and confirm. The
  // backend already scopes this to the caller's own, active (not expired, not yet confirmed)
  // sessions (ImportSessionService.listActiveSessions), so there is no ownership check to add
  // here -- only whether to show what it returns.
  const [discardingSessionId, setDiscardingSessionId] = useState<string | null>(null);
  // "Continue Import" had no in-flight feedback at all -- resumeSession() awaits
  // importApi.getSession() before setStep('review') ever fires, so the button sat inert with no
  // spinner, no disabled state, nothing, for however long that fetch took.
  //
  // A Set, not a single id: unlike discardingSessionId (only ever one at a time, since it's gated
  // behind a single ConfirmDialog), every row's Continue Import button is independently clickable
  // with nothing stopping a user from starting a second row's resume while the first is still in
  // flight. A single `string | null` here would make the two fetches fight over one slot -- the
  // second click would silently clear the first row's spinner, and whichever fetch's `finally` ran
  // last would wipe out the other's, even while its own request was still pending. Caught by
  // adversarial review.
  const [resumingSessionIds, setResumingSessionIds] = useState<Set<string>>(new Set());
  // Which unfinished session's discard confirmation is showing, if any -- a custom in-app modal
  // (ConfirmDialog) instead of the browser's own confirm(), which rendered as unstyled OS chrome
  // (literally titled with the page's own origin) rather than looking like part of the product.
  const [confirmDiscardId, setConfirmDiscardId] = useState<string | null>(null);
  // Same idea, for the review screen's own "discard and start over" button rather than an entry
  // in the unfinished-imports list -- a plain boolean, since the review screen only ever has one
  // current session to discard.
  const [confirmDiscardReviewOpen, setConfirmDiscardReviewOpen] = useState(false);
  // The optional reason picked in whichever discard dialog is open (only one can be).
  const [discardReason, setDiscardReason] = useState<DiscardReason | null>(null);
  const { data: unfinishedSessions } = useQuery({
    queryKey: ['import-sessions'],
    queryFn: () => importApi.listSessions(),
  });

  // Redesigned upload-step chrome (hero/connected-accounts/tips/recent-imports) -- purely
  // additive, none of it touches the staging/review/confirm mechanics above or below it.
  const { data: statementGroups } = useQuery({
    queryKey: ['statement-import-groups'],
    queryFn: () => statementImportsApi.listGroupedByAccount(),
  });
  const [infoModal, setInfoModal] = useState<'security' | 'download' | null>(null);
  const [showPlusPop, setShowPlusPop] = useState(false);

  useEffect(() => {
    // Non-critical background loads -- a failure here (e.g. a network blip, an expired token
    // mid-session) shouldn't crash this effect as an unhandled rejection; the page still works
    // with an empty category list / existing-account list, just with fewer detected defaults.
    categoriesApi.list().then((cats) => setCategories(cats.map((c) => c.name))).catch((e) => console.error('Failed to load categories', e));
    // Bug fix, caught by a review before ship: auto-resuming below used to fire
    // `resumeSession(resumeState.resumeSessionId)` directly in this effect, which calls
    // hydrateReviewFrom -> matchExistingAccount(..., existingAccounts) -- but this effect's
    // closure is fixed to this render's existingAccounts, `[]` at mount, and setState here never
    // updates an already-captured closure. The account match would silently run against an empty
    // list every time, always landing on "new account" even for a statement that plainly matches
    // one the user already has -- exactly the merge-risk bug the comment on matchExistingAccount's
    // caller (hydrateReviewFrom) exists to prevent, just reintroduced through a second entry
    // point. The button-driven "Continue previous import" call to resumeSession is unaffected --
    // its onClick closure is created fresh on every render, so by the time a user clicks it,
    // existingAccounts already reflects whatever this same accountsApi.list() call resolved to.
    // Fixed by passing the freshly-resolved list straight into resumeSession/hydrateReviewFrom
    // instead of letting them fall back to (stale) component state.
    accountsApi.list()
      .then((accounts) => {
        setExistingAccounts(accounts);
        // No `&& !reimportState` guard: reimportState/resumeState/retryState are mutually
        // exclusive by construction now (all three derive from the single navState.kind), so
        // resumeState truthy already implies the other two are null.
        if (resumeState) void resumeSession(resumeState.resumeSessionId, accounts);
      })
      .catch((e) => {
        console.error('Failed to load accounts', e);
        if (resumeState) void resumeSession(resumeState.resumeSessionId, []);
      });
    // Failing closed on purpose: if this call fails we simply use the synchronous path, which is
    // what every deployment supports. An import that works slowly beats one that does not start.
    importJobsApi.availability()
      .then((a) => {
        setAsyncAvailable(a.asyncImportAvailable);
        setSavePasswordOffered(a.asyncImportAvailable && a.savePasswordAvailable === true);
      })
      .catch(() => setAsyncAvailable(false));

    if (reimportState) {
      setRows(reimportState.staging.rows);
      setReview(beginReview(reimportState.staging.rows));
      setChosenCategory(reimportState.staging.rows.map((r) => r.suggestedCategory));
      setDetectedAccount(reimportState.staging.detectedAccount);
      setVerification(reimportState.staging.verification ?? null);
      setUnparseableRows(reimportState.staging.unparseableRows);
      setAccountChoice('existing');
      setSelectedAccountId(reimportState.accountId);
      setStep('review');
    }
    // resumeState is handled above, chained after accountsApi.list() settles -- see the comment
    // there for why it can't run inline here the way the reimportState branch does.
    //
    // Only ever run once on mount — reimportState/resumeState come from router state at
    // navigation time, not something that changes while this page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * File chosen (dropped, or picked from the file dialog). A CSV goes straight up, exactly as it
   * always has. A PDF stops here instead and waits on the password panel: most Indian banks
   * e-mail statements password-protected, so offering the field up front turns the common case
   * into one upload rather than an upload, a rejection, and a second upload.
   */
  function handleFile(file: File) {
    // Before any check: a file the page then refuses still counts as chosen (spec §3).
    trackFunnelOnce(funnelSent.current, 'FILE_CHOSEN');
    clearError();
    setMultiSections(null); // clear any previous multi-account run before staging a new file
    const lowerName = file.name.toLowerCase();
    const isPdf = lowerName.endsWith('.pdf');
    const isCsv = lowerName.endsWith('.csv');
    if (!isPdf && !isCsv) {
      showError(UNSUPPORTED_FILE_MESSAGE);
      return;
    }
    if (isPdf) {
      setPendingPdf(file);
      setPdfPassword('');
      setPasswordState(null);
      return;
    }
    void upload(file, false, undefined);
  }

  /**
   * Loads one staged statement into the review step.
   *
   * Shared because there are now three ways to arrive here — a synchronous upload, a queued job the
   * user watched, and a re-import — and each one setting eight pieces of state by hand is how the
   * confirm payload came to differ between two paths (see lib/newAccountPayload.ts). One of these
   * per arrival route is one too many.
   */
  /**
   * A reopened session (from "Continue a previous import" or a finished queued upload) into the
   * review: a statement covering more than one account into the section review, exactly as a
   * fresh /pdf/stage of it opens; anything else into the single-account review, as before.
   */
  function openStagedReview(
    session: { staging: StagingResult | null; multiAccount?: boolean; sections?: StagedAccountSection[] | null },
    accountsForMatch: Account[] = existingAccounts,
  ) {
    if (session.multiAccount && session.sections) {
      setFileFormat('PDF');
      setMultiSections(session.sections.map((s) => initialSectionState(s, accountsForMatch)));
      return;
    }
    setMultiSections(null);
    hydrateReviewFrom(session.staging!, accountsForMatch);
  }

  function hydrateReviewFrom(staging: StagingResult, accountsForMatch: Account[] = existingAccounts) {
    setRows(staging.rows);
    // A flagged row starts EXCLUDED but UNRESOLVED -- not silently unticked. The confirm button
    // is blocked until every one has an explicit answer, so "I didn't mean to skip that" stops
    // being possible. Before WI5 the untick alone was the whole duplicate handling: the row
    // vanished from the import unless the user noticed a checkbox they had never touched.
    setReview(beginReview(staging.rows));
    setChosenCategory(staging.rows.map((r) => r.suggestedCategory));
    setDetectedAccount(staging.detectedAccount);
    setVerification(staging.verification ?? null);
    setUnparseableRows(staging.unparseableRows ?? []);

    // Pre-fill the new-account form from whatever the statement told us — every field here
    // is editable before anything is created, since detection is best-effort by design.
    setNewName(staging.detectedAccount.suggestedName);
    setNewNameEdited(false);
    setNewBankId(initialBankChoice(staging.detectedAccount));
    setNewType(staging.detectedAccount.suggestedAccountType);
    // A genuinely detected opening balance always wins; only estimated from the statement's own
    // total amount due when nothing was detected at all -- see
    // estimateOpeningBalanceFromTotalDue's own doc comment for why.
    const estimatedOpeningBalance = staging.detectedAccount.openingBalance
      ?? estimateOpeningBalanceFromTotalDue(
          staging.rows, staging.detectedAccount.suggestedAccountType, staging.detectedAccount.totalAmountDue);
    setNewOpeningBalance(estimatedOpeningBalance != null ? String(estimatedOpeningBalance) : '');
    setNewCreditLimit(staging.detectedAccount.creditLimit != null ? String(staging.detectedAccount.creditLimit) : '');
    setNewDueDate(staging.detectedAccount.paymentDueDate ?? '');
    setAmountOwed('');
    setAmountOwedSkipped(false);

    // Default to the account this statement actually matches, and to "new account" when it
    // matches none.
    //
    // Bug fix: this used to preselect existingAccounts[0] whenever ANY account existed, while
    // the comment above it claimed to pick "the account the file's own signals most plausibly
    // matches". No signal was consulted. Whoever imported a Kotak statement first was then shown
    // "use an existing account: Kotak" for every later statement from any bank, and had to
    // notice and override it.
    //
    // Defaulting wrong in the two directions is not equally bad, which is why matchExistingAccount
    // returns null unless it is confident: preselecting the wrong EXISTING account merges one
    // institution's transactions into another's -- wrong balances, wrong net worth, reconciliation
    // running across two unrelated ledgers -- whereas preselecting NEW at worst creates a
    // duplicate account, which is visible and deletable.
    const match = matchExistingAccount(staging.detectedAccount, accountsForMatch);
    if (match) {
      setAccountChoice('existing');
      setSelectedAccountId(match.id);
    } else {
      setAccountChoice('new');
    }
  }

  /**
   * A queued import finished. Load what it staged and hand over to the same review step the
   * synchronous path uses — the whole point of the worker persisting a session.
   */
  async function openReviewedJob(sessionId: string) {
    try {
      const session = await importApi.getSession(sessionId);
      setSessionId(session.sessionId);
      setApprovedAfterReview(session.approvedAfterReview === true);
      setPreviousImport(session.previousImport ?? null);
      setFreePlanLimit(session.freePlanLimit ?? null);
      setLimitOverridden(false);
      setLatestMonthOnly(false);
      openStagedReview(session);
      setJobId(null);
      setStep('review');
    } catch (e: any) {
      setJobId(null);
      // Bug fix: the worker only stages, never confirms (ImportJobWorker's own doc comment says
      // so) -- but by the time this poller's COMPLETED tick fires and this fetch runs, the same
      // session can already have been confirmed through another path (a second tab resuming it,
      // a duplicate confirm). getSession then 400s with this code, same as resumeSession below
      // already handles -- mirrored here rather than shown as a generic, actively misleading
      // failure: nothing is unloaded (the import already succeeded), and "open it from your
      // unfinished imports" is a dead end since listResumableSessions never returns a confirmed
      // session.
      if (e.response?.data?.errorCode === IMPORT_SESSION_ALREADY_CONFIRMED) {
        showError('This import has already been reviewed and confirmed -- check your Statement History for it.');
        return;
      }
      showError("Your statement was read, but we couldn't open its review. Open it from your unfinished imports.");
    }
  }

  /**
   * "Continue previous import" -- the same getSession -> hydrateReviewFrom -> step='review'
   * sequence openReviewedJob above already proves works, for a different arrival route: an
   * abandoned staged session rather than a completed queued job. No upload, no re-selecting a
   * file -- the bytes and staged rows are already server-side from the original upload.
   *
   * `accountsForMatch` is optional and only ever passed by the mount effect's auto-resume path
   * (Premium Import Reliability v1, §3.2) -- see its own comment for why that caller can't rely
   * on `hydrateReviewFrom`'s default fallback to component state. Every other caller (the button
   * below) omits it and gets that fallback, which is already correct for a click that happens
   * well after this page's account list has loaded.
   */
  async function resumeSession(id: string, accountsForMatch?: Account[]) {
    clearError();
    setResumingSessionIds((prev) => new Set(prev).add(id));
    try {
      const session = await importApi.getSession(id);
      setSessionId(session.sessionId);
      setApprovedAfterReview(session.approvedAfterReview === true);
      setPreviousImport(session.previousImport ?? null);
      setFreePlanLimit(session.freePlanLimit ?? null);
      setLimitOverridden(false);
      setLatestMonthOnly(false);
      openStagedReview(session, accountsForMatch);
      setStep('review');
    } catch (e: any) {
      // Bug fix, caught by review: isReviewable(job) on ImportDetail.tsx stays true forever once
      // a job completes with a session id, even after that session was already reviewed and
      // confirmed through the normal flow -- so "Review this import" can reach here for an import
      // that already succeeded. The old bare catch showed the same "may have expired, please
      // upload again" message for every failure, which is actively wrong in that case: nothing
      // needs re-uploading. Distinguished by ErrorCode, not by matching the message text, since
      // the message is free-text the backend owns and the UI shouldn't be branching on wording.
      if (e.response?.data?.errorCode === IMPORT_SESSION_ALREADY_CONFIRMED) {
        showError('This import has already been reviewed and confirmed -- check your Statement History for it.');
        return;
      }
      // The session most likely expired between the list loading and this click (the 48h window
      // can lapse mid-visit) -- refetch so the now-stale entry disappears rather than staying in
      // the list as a button that will fail again the same way.
      void queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
      showError('This unfinished import is no longer available; it may have expired. Upload the statement again.');
    } finally {
      setResumingSessionIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  async function discardStagedSession(id: string, reason?: DiscardReason | null): Promise<boolean> {
    // Bug fix, caught by review: this function never cleared the banner on success, unlike every
    // other action on this page -- an unrelated error left showing (e.g. an ACTION_REQUIRED parse
    // failure, amber-colored) would sit there indefinitely, now misleadingly still reading as
    // actionable guidance about a file no longer relevant to what the user just did.
    clearError();
    setDiscardingSessionId(id);
    try {
      await importApi.discardSession(id, reason, true);
      await queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
      return true;
    } catch {
      showError("We couldn't discard this unfinished import. Please try again.");
      return false;
    } finally {
      setDiscardingSessionId(null);
    }
  }

  /** The review screen's own discard action -- distinct from discardStagedSession's other caller
   *  (the "Continue previous import" list) because only this one needs to leave the review screen
   *  afterward. Only calls startOver() when the discard actually succeeded -- if it failed,
   *  discardStagedSession already showed the error, and resetting the review state on top of an
   *  unresolved failure would silently discard what the user was looking at for no reason. */
  async function discardReviewSessionAndStartOver(reason?: DiscardReason | null) {
    if (!sessionId) return;
    const discarded = await discardStagedSession(sessionId, reason);
    if (discarded) {
      startOver();
      // After startOver, whose clearError would otherwise clear it straight away.
      setAskMoment('NOT_CONFIRMED');
    }
  }

  // Holds the panel on 'completed' for UPLOAD_COMPLETE_DWELL_MS before running `advance` (a
  // setStep call) -- the pause that makes the checkmark a real, noticeable state rather than a
  // single frame between "100%" and the review screen. uploadProgress is reset here, not in
  // upload()'s finally, so the panel doesn't fall back to 'idle' for a frame while `uploadCompleted`
  // is still true (see that state's own doc comment).
  //
  // Also clears pendingPdf/pdfPassword/passwordState here, not immediately on success -- bug fix:
  // clearing them right away used to make showUploadPicker (`!pendingPdf`) true for the whole
  // dwell, which swapped the PDF-password panel out for the dropzone (a different element further
  // down the page, with the "Continue previous import" list and retry banner rendering ABOVE it)
  // right as the checkmark was meant to appear where the user was already looking. Keeping the
  // panel mounted (its password field just sits there disabled) through the dwell is what makes
  // the PDF path morph in place instead of jumping to a different box.
  function celebrateThenAdvance(advance: () => void) {
    // Defensive, not currently reachable: every caller of upload() already refuses to run while
    // `uploading` (which covers uploadCompleted too) is true, so this can't yet fire twice before
    // the first timer completes. Guards against that invariant quietly breaking later, rather than
    // leaking the earlier timer and calling `advance` twice.
    if (completionTimer.current) clearTimeout(completionTimer.current);
    setUploadCompleted(true);
    completionTimer.current = setTimeout(() => {
      setUploadCompleted(false);
      setUploadProgress(null);
      setPendingPdf(null);
      setPdfPassword('');
      setPasswordState(null);
      setSavePassword(false);
      advance();
    }, uploadCompleteDwellMs);
  }

  // `mayKeep` is false only on the one retry below, after the server refused to keep a password.
  // `keepAnyway` is the review offer's own button: the user's yes to keeping it, given there.
  async function upload(file: File, isPdf: boolean, password: string | undefined, mayKeep = true,
                        keepAnyway = false) {
    clearError();
    setReviewOfferFor(null);
    setUploadProgress(0);
    // Set once a synchronous stage call succeeds, so the finally block below skips its usual
    // reset and leaves uploadProgress/uploadCompleted for celebrateThenAdvance to clear itself.
    let holdForCompletion = false;
    const keepPassword = mayKeep && !!password && (savePassword || keepAnyway) && savePasswordOffered;
    let retryWithoutKeeping = false;
    try {
      // The queue, when this deployment has one and the file does not need a password -- or when
      // the user chose to let Fynora keep the password (statement refresh, step 4), which is what
      // lets the worker open the file minutes later and a refresh reopen it later still.
      //
      // Otherwise a password goes to the synchronous path, which uses it once and keeps nothing:
      // the job would carry no password, and the worker would open the document with nobody to ask.
      if (asyncAvailable && (!password || keepPassword)) {
        const accepted = await importJobsApi.submit(file, setUploadProgress,
          keepPassword ? { password: password! } : undefined);
        setSavePassword(false);
        setFileFormat(isPdf ? 'PDF' : 'CSV');
        setPendingPdf(null);
        setPdfPassword('');
        setPasswordState(null);
        setPasswordNotKept(keepPassword && accepted.passwordSaved === false);
        setJobId(accepted.jobId);
        // StatementHistory's "Recent Imports" section (Premium Import Reliability v1, §3.2) reads
        // this same key with a 30s staleTime -- without this, a person who was on that page inside
        // the last 30s, came here to submit a statement, and went straight back would see the
        // pre-submission snapshot instead of the job they just started.
        void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
        return;
      }

      const res = isPdf
        ? await importApi.stagePdf(file, setUploadProgress, password)
        : await importApi.stageCsv(file, setUploadProgress);
      if (res.heldForReviewJobId) {
        // The accuracy check held this statement, as the queue would have: its rows wait for a
        // reviewer, so there is nothing to review here. Follow the held job exactly as a queued
        // upload is followed -- ImportProgress shows the same "being checked" state, and the review
        // once a reviewer approves it.
        setFileFormat(isPdf ? 'PDF' : 'CSV');
        setPendingPdf(null);
        setPdfPassword('');
        setPasswordState(null);
        setSavePassword(false);
        setHeldUploadPassword(password ? { jobId: res.heldForReviewJobId, password } : null);
        setJobId(res.heldForReviewJobId);
        void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
        return;
      }
      setSessionId(res.sessionId);
      setApprovedAfterReview(false);
      setPreviousImport(res.previousImport ?? null);
      setFreePlanLimit(res.freePlanLimit ?? null);
      setLimitOverridden(false);
      setLatestMonthOnly(false);
      setFileFormat(isPdf ? 'PDF' : 'CSV');
      // The document opened, so the password (if any) has done its whole job -- neither it nor the
      // file is needed again, confirm/reimport work from the server-side session. Not cleared here
      // though: see celebrateThenAdvance's own comment for why that has to wait until the dwell ends.

      // Multi-account PDF (e.g. an HSBC-style composite statement bundling a savings account and
      // a credit-card account in one file) -- res.staging is null here, res.sections is what's
      // populated instead. See PdfStagingSessionResult's own doc comment in endpoints.ts.
      if ('multiAccount' in res && res.multiAccount && res.sections) {
        setMultiSections(res.sections.map((s) => initialSectionState(s, existingAccounts)));
        holdForCompletion = true;
        celebrateThenAdvance(() => setStep('review'));
        return;
      }

      const staging = res.staging!; // guaranteed non-null whenever multiAccount is false/absent
      hydrateReviewFrom(staging);
      holdForCompletion = true;
      celebrateThenAdvance(() => setStep('review'));
    } catch (e: any) {
      // e.response is only ever populated when the server actually answered the request --
      // axios leaves it undefined for anything that never got a response at all (network down,
      // DNS failure, a timeout, or a CORS-blocked preflight). The browser deliberately doesn't
      // tell JS WHICH of those it was (a CORS block and a genuinely unreachable server look
      // identical to script code, for security reasons), but "we never even reached the server"
      // is still a meaningfully different failure than "the server looked at this file and
      // rejected it" -- conflating the two under "Could not parse this PDF" sent debugging
      // toward the parser every time this happened, when the parser was never actually involved.
      const code = e.response?.data?.errorCode;
      const contractMessage = importFailureMessage(code);
      if (!e.response) {
        showError("We couldn't upload your statement. Check your internet connection and try again.");
      } else if (keepPassword && code === PDF_PASSWORD_REQUIRED) {
        // The queue would not keep the password -- saving was switched off after this page asked.
        // Retrying the same way would be refused forever, so stop offering it and send the file
        // once on the path that keeps nothing: the user already gave the password for this upload.
        setSavePasswordOffered(false);
        setSavePassword(false);
        retryWithoutKeeping = true;
      } else if (code === PDF_PASSWORD_REQUIRED || code === PDF_PASSWORD_INVALID) {
        // Not a parse failure and not shown as one -- the file is fine, it just hasn't been
        // opened yet. The panel stays put with this same file so the retry is one field and one
        // click, and the message lives in the panel rather than in the page-level error banner.
        setPasswordState(code === PDF_PASSWORD_INVALID ? 'invalid' : 'required');
        setPendingPdf(file);
        // Focus after the panel has re-rendered with the new state, so the user can type straight
        // away instead of hunting for the field they were just asked to fill in.
        setTimeout(() => passwordInput.current?.focus(), 0);
      } else if (isUnreadStatementLayout(code, e.response?.data?.details)) {
        // A statement we could not read is ours to fix, not the user's file to re-check. With a
        // password this path keeps nothing, so nobody would see it: offer to keep the password
        // and send it through the queue, which holds it for review. Where that cannot be offered,
        // still say what happened rather than "double-check this is your statement".
        if (isPdf && password && savePasswordOffered) setReviewOfferFor(file);
        else {
          showError(UNREAD_LAYOUT_MESSAGE);
          setAskMoment('REFUSED');
        }
      } else if (contractMessage) {
        // Premium Import Reliability v1 failure UX contract: for a code we have curated copy for,
        // that copy is what the user reads, not the server's `message` -- the whole point of the
        // contract is that Fynora controls the wording, even though the server's own message is
        // already reasonable prose (see ExtractionCheck.java). Only a code with no curated entry
        // falls through to the server message / generic fallback below. Sprint 4 item 22:
        // userActionRequired comes off the wire (ErrorCode.userActionRequired(), computed once
        // backend-side -- see GlobalExceptionHandler), not a second frontend-maintained copy of
        // which codes qualify, so the banner's color can never drift from the backend's own answer.
        showError(contractMessage, !!e.response?.data?.userActionRequired);
        // Busy, a rate limit and the virus check have copy now too, and none of them judged the
        // statement, so the question is asked only for a refusal.
        if (isStatementRefusal(code)) setAskMoment('REFUSED');
      } else if (!e.response.data?.message && e.response.status >= 500) {
        // A server failure with no words of its own (a proxy's 502): the file was never read, so
        // "could not parse" would send the user to check a file that is fine.
        showError(SERVER_FAILURE_MESSAGE);
      } else {
        showError(e.response?.data?.message ?? (isPdf
          ? "We couldn't read this PDF. Download a fresh copy from your bank and try again."
          : "We couldn't read this CSV file. Download a fresh copy from your bank and try again."));
        // A refusal only when the server refused the statement, never a crash, a rate limit or sign-in.
        if (isStatementRefusal(code)) setAskMoment('REFUSED');
      }
    } finally {
      if (!holdForCompletion) setUploadProgress(null);
    }
    // After the finally, so this attempt's own reset has run and cannot land in the middle of the retry.
    if (retryWithoutKeeping) await upload(file, isPdf, password, false);
  }

  // The single-account path's three review actions. Each is the same one-line delegation the
  // multi-account path makes per section (see the section cards below) -- the behaviour lives in
  // lib/importReview.ts so the two paths cannot drift, which is how they drifted in the first place.
  const decideDuplicate = (index: number, decision: DuplicateDecision) =>
    setReview((r) => decide(rows, r, index, decision));

  const applyDuplicateDecisionToSimilar = (index: number) =>
    setReview((r) => applyDecisionToSimilar(rows, r, index));

  const decideAllDuplicates = (decision: DuplicateDecision) =>
    setReview((r) => decideAllUnresolved(rows, r, decision));

  const inLatestMonth = (date: string | null | undefined) =>
    !!date && !!freePlanLimit?.latestMonthFrom && !!freePlanLimit?.latestMonthTo
    && date >= freePlanLimit.latestMonthFrom && date <= freePlanLimit.latestMonthTo;

  const toggleRowIncluded = (index: number, include: boolean) => {
    // Ticking a row from another month leaves "only the latest month": the Free limit applies again.
    if (latestMonthOnly && include && !inLatestMonth(rows[index]?.date)) setLatestMonthOnly(false);
    setReview((r) => setIncluded(r, index, include));
  };

  /** A first-time confirm; asks for "only the latest month" only when the customer chose it. */
  function confirmFirstImport(payload: Parameters<typeof importApi.confirm>[0]) {
    return latestMonthOnly ? importApi.confirm(payload, { latestMonthOnly: true }) : importApi.confirm(payload);
  }

  function chooseLatestMonthOnly() {
    setIncludedBeforeLatestMonth(review.included);
    setReview((r) => ({ ...r, included: r.included.map((v, i) => v && inLatestMonth(rows[i]?.date)) }));
    setLatestMonthOnly(true);
  }

  function undoLatestMonthOnly() {
    if (includedBeforeLatestMonth) setReview((r) => ({ ...r, included: includedBeforeLatestMonth }));
    setIncludedBeforeLatestMonth(null);
    setLatestMonthOnly(false);
  }

  // docs/proposals/account-ownership-intelligence-proposal.md §3.1 point 1: the extracted name is
  // untrusted input, not ground truth -- this is why a mismatch only ever opens a non-blocking
  // dialog here, never blocks confirmImport() outright.
  function ownershipNameMismatch(): boolean {
    const holder = detectedAccount?.accountHolderName;
    if (!holder) return false;
    // fullName is genuinely nullable (Apple Sign-In only supplies it on the first authorization --
    // see AuthContext's loginWithApple). Nothing on the profile side to compare against means
    // nothing to warn about, same "don't guess" principle OwnershipMatchService follows for this
    // exact case on the backend -- without this guard, a user with no profile name would see this
    // warning on every single import, and the dialog would show "null" as their profile name.
    if (!fullName) return false;
    return !isLikelyMatch(holder, fullName);
  }

  // "This is my account" with no name read from the statement: offered only when there is a
  // profile name to save, and never over a holder the chosen existing account already has.
  function holderClaimAvailable(): boolean {
    // A re-import shows no account card, so it never offers the checkbox -- and a tick left from an
    // earlier statement must not ride along on one.
    if (reimportState || detectedAccount?.accountHolderName || !fullName) return false;
    if (accountChoice !== 'existing') return true;
    return !existingAccounts.find((a) => a.id === selectedAccountId)?.accountHolderName;
  }

  // ownershipAcknowledgedNow is an explicit override, not just a read of ownershipWarningAcknowledged
  // state -- the dialog's own answer handlers call this function again immediately after setting
  // that state, and a React state update isn't visible in the same render's closure yet. The
  // overrides (and holderIsMineNow, for "This is my account") sidestep that; the state still exists
  // for the payload sent to the backend below.
  // Never on a re-import: that replaces a statement already on the card, it does not start one.
  const askAmountOwed = !reimportState && shouldAskAmountOwed({
    closingBalance: detectedAccount?.closingBalance,
    existing: accountChoice === 'existing'
      ? existingAccounts.find((a) => a.id === selectedAccountId) ?? null
      : null,
    newType: accountChoice === 'new' ? newType : null,
    newOpeningBalance: accountChoice === 'new' ? newOpeningBalance : null,
  });

  async function confirmImport(ownershipAcknowledgedNow = false, holderIsMineNow = false) {
    if (!reimportState && !sessionId) return;
    // The button is disabled for this already; here too because the ownership dialog confirms
    // through this function as well, and an import of nothing must not depend on which control
    // happened to start it.
    if (nothingSelected(review)) return;
    const ownershipAcknowledged = ownershipWarningAcknowledged || ownershipAcknowledgedNow;
    const mine = holderIsMine || holderIsMineNow || (claimHolder && holderClaimAvailable());
    if (!ownershipAcknowledged && ownershipNameMismatch()) {
      setOwnershipWarningOpen(true);
      return;
    }
    setConfirming(true);
    clearError();
    try {
      const rowPayload = toConfirmedRows(rows, review, chosenCategory);

      const existingAccountId = accountChoice === 'existing' ? selectedAccountId : null;
      // See lib/newAccountPayload.ts for why this is not an object literal here. The multi-account
      // path below builds its payload with the same function, which is the only thing that stops
      // the two drifting the way they already did once.
      const newAccount =
        accountChoice === 'new'
          ? toNewAccountPayload(
              { newName, newType, newOpeningBalance, newCreditLimit, newDueDate, newBankId },
              detectedAccount,
            )
          : null;

      const result = reimportState
        ? await statementImportsApi.confirmReimport(reimportState.reimportId, {
            rows: rowPayload,
            existingAccountId,
            statementOpeningBalance: detectedAccount?.openingBalance ?? null,
            statementClosingBalance: detectedAccount?.closingBalance ?? null,
            statementPeriodStart: detectedAccount?.statementPeriodStart ?? null,
            statementPeriodEnd: detectedAccount?.statementPeriodEnd ?? null,
            totalAmountDue: detectedAccount?.totalAmountDue ?? null,
            paymentDueDate: detectedAccount?.paymentDueDate ?? null,
            password: reimportState.password,
            userConfirmedContinue: ownershipAcknowledged ? true : undefined,
            holderIsMine: mine ? true : undefined,
            // Re-import only. Minted once per confirm attempt and reused across retries of that
            // attempt, so a retry whose predecessor already committed is refused by the server
            // (V133) instead of posting the whole statement's transactions a second time. The
            // first-time branch below deliberately sends none: its ImportSession is claimed
            // atomically server-side, so it cannot be confirmed twice.
            idempotencyKey: (confirmAttemptKey.current ??= newIdempotencyKey()),
          })
        : await confirmFirstImport({
            sessionId: sessionId!,
            rows: rowPayload,
            existingAccountId,
            newAccount,
            statementOpeningBalance: detectedAccount?.openingBalance ?? null,
            statementClosingBalance: detectedAccount?.closingBalance ?? null,
            statementPeriodStart: detectedAccount?.statementPeriodStart ?? null,
            statementPeriodEnd: detectedAccount?.statementPeriodEnd ?? null,
            totalAmountDue: detectedAccount?.totalAmountDue ?? null,
            paymentDueDate: detectedAccount?.paymentDueDate ?? null,
            userConfirmedContinue: ownershipAcknowledged ? true : undefined,
            holderIsMine: mine ? true : undefined,
            amountOwedToday: amountOwedToSend(askAmountOwed, amountOwed, amountOwedSkipped),
          });
      // Only on success: a failed attempt keeps its key so a retry is recognised as the SAME
      // attempt rather than becoming a second one the server would happily import.
      confirmAttemptKey.current = null;
      setSummary(result);
      setStep('summary');
      invalidateImportRelatedQueries(queryClient);
    } catch (e: any) {
      const code = e.response?.data?.errorCode;
      const isUpgradeRequired = code === ACCOUNT_LIMIT_REACHED || code === STATEMENT_PERIOD_TOO_LONG;
      showError(e.response?.data?.message ?? "We couldn't complete the import. Please try again.", false, isUpgradeRequired);
    } finally {
      setConfirming(false);
    }
  }

  // Confirms every section of a multi-account PDF staging session together -- the multi-account
  // counterpart to confirmImport() above. Builds one SectionConfirmPayload per detected account
  // (in the same order they were staged in) and posts them all in a single request; the backend
  // loop-calls the same per-account confirm logic confirmImport()'s single request goes through.
  async function confirmMultiImport() {
    if (!sessionId || !multiSections) return;
    if (multiSections.every((s) => nothingSelected(s.review))) return;
    setConfirming(true);
    clearError();
    try {
      const sections = multiSections.map((s) => {
        // The same builder the single-account confirm uses. This section used to hand-roll its own
        // row payload and omit confirmedNotDuplicate, so even with a review screen in front of it
        // the user's "import anyway" would have been honoured in the ledger and then reversed by
        // reconciliation -- the exact defect 55f2db0 fixed for the single-account path.
        const rowPayload = toConfirmedRows(s.rows, s.review, s.chosenCategory);
        const existingAccountId = s.accountChoice === 'existing' ? s.selectedAccountId : null;
        // The same builder the single-account confirm uses. This section used to hand-roll its own
        // and stopped at ifscCode, dropping detectedProduct, productIdentityHash and all seven
        // deposit attributes -- so a composite statement's fixed-deposit section was created as an
        // empty savings account, losing the principal and maturity the review screen had just shown
        // the user. SectionState satisfies NewAccountForm structurally, so it passes straight in.
        const newAccount =
          s.accountChoice === 'new' ? toNewAccountPayload(s, s.detectedAccount) : null;
        return {
          rows: rowPayload,
          existingAccountId,
          newAccount,
          statementOpeningBalance: s.detectedAccount.openingBalance ?? null,
          statementClosingBalance: s.detectedAccount.closingBalance ?? null,
          statementPeriodStart: s.detectedAccount.statementPeriodStart ?? null,
          statementPeriodEnd: s.detectedAccount.statementPeriodEnd ?? null,
          totalAmountDue: s.detectedAccount.totalAmountDue ?? null,
          paymentDueDate: s.detectedAccount.paymentDueDate ?? null,
          amountOwedToday: amountOwedToSend(sectionAsksAmountOwed(s, existingAccounts), s.amountOwed, s.amountOwedSkipped),
        };
      });

      const result = await importApi.confirmMulti({ sessionId, sections });
      setMultiSummary(result.perAccount);
      setStep('summary');
      invalidateImportRelatedQueries(queryClient);
    } catch (e: any) {
      const code = e.response?.data?.errorCode;
      const isUpgradeRequired = code === ACCOUNT_LIMIT_REACHED || code === STATEMENT_PERIOD_TOO_LONG;
      showError(e.response?.data?.message ?? "We couldn't complete the import. Please try again.", false, isUpgradeRequired);
    } finally {
      setConfirming(false);
    }
  }

  // Clears any one-time arrival context (the retry/reimport/resume banner and the state driving
  // it) so it can't resurface for whatever the person does next on this page -- location.state
  // otherwise persists unchanged across re-renders until a real navigate() replaces it, since
  // react-router never clears it on its own. `replace: true` clears it in place rather than
  // pushing a new history entry for what isn't really a navigation -- the person never left this
  // page.
  //
  // Bug fix, caught by review: this originally lived inline in startOver() only, covering
  // "finish an import, click Import Another" -- but two OTHER paths return this page to the same
  // plain "nothing pending" state (dismissing a failed job's timeline, giving up on a cancelled
  // one) and neither cleared it, so arriving via "Try again" for one file, then failing or
  // cancelling a second, unrelated upload, could still leave the FIRST file's stale "Retrying
  // <file>" banner showing. All three paths now share this one call.
  function clearArrivalState() {
    void navigate(location.pathname, { replace: true });
  }

  function startOver() {
    setStep('upload');
    setApprovedAfterReview(false);
    setPreviousImport(null);
    setFreePlanLimit(null);
    setLimitOverridden(false);
    setLatestMonthOnly(false);
    setRows([]);
    setReview(EMPTY_REVIEW);
    setUnparseableRows([]);
    setSummary(null);
    setMultiSummary(null);
    setMultiSections(null);
    setUploadProgress(null);
    clearError();
    setFileFormat(null);
    setPendingPdf(null);
    setPdfPassword('');
    setPasswordState(null);
    setOwnershipWarningOpen(false);
    setOwnershipWarningAcknowledged(false);
    setHolderIsMine(false);
    setClaimHolder(false);
    // Same reset the line above does for the ownership dialog, which this one was missing. Before
    // Phase 4b the omission was invisible -- the summary step early-returned above this dialog's
    // render, so a left-open flag could never resurface. Now that every step shares one tree, a
    // stale `true` would pop the discard dialog open again on the NEXT import's review step.
    setConfirmDiscardReviewOpen(false);
    accountsApi.list().then(setExistingAccounts).catch((e) => console.error('Failed to load accounts', e));
    clearArrivalState();
  }

  // Multi-account gate, derived rather than tracked -- one number over every section's own review,
  // computed by the same unresolvedCount the single-account confirm button uses.
  const outstandingMultiDuplicates = (multiSections ?? []).reduce(
    (n, s) => n + unresolvedCount(s.rows, s.review.decisions),
    0
  );
  const blockedSectionLabels = (multiSections ?? [])
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => unresolvedCount(s.rows, s.review.decisions) > 0)
    .map(({ s, i }) => sectionLabel(s, i, multiSections?.length ?? 0));
  // Nothing ticked anywhere -- see nothingSelected. Across EVERY section for a multi-account
  // statement: one account's rows all skipped while another's are imported is still an import.
  const nothingSelectedToImport = nothingSelected(review);
  const nothingSelectedInEverySection =
    multiSections !== null && multiSections.every((s) => nothingSelected(s.review));
  // A new account needs a bank or an explicit "Other bank" (spec 2026-10-22 §3). Importing into an
  // existing account, and re-importing, never ask.
  const singleNeedsBank = !reimportState && accountChoice === 'new' && newBankId === '';
  const sectionsNeedingBank = (multiSections ?? [])
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.accountChoice === 'new' && s.newBankId === '')
    .map(({ s, i }) => sectionLabel(s, i, multiSections?.length ?? 0));

  // Shared by the "continue previous import" list, the retry banner, and the dropzone itself below
  // -- hoisted once rather than repeated three times so the three conditions can't silently
  // diverge if one is edited later.
  const showUploadPicker = step === 'upload' && !jobId && !pendingPdf;

  // Flattened across every account's own group, newest first, capped to the handful this page's
  // mini-table shows -- the full grouped-by-account view lives on Statement History, this is just
  // "what did I last import" context without leaving this page. listGroupedByAccount() only ever
  // returns CONFIRMED statements, so unlike the mockup this has no "processing"/"failed" status
  // column to render -- an in-flight import already has its own progress UI above/below on this
  // same page.
  const recentImports = (statementGroups ?? [])
    .filter((g) => !g.deleted)
    .flatMap((g) => g.statements.map((s) => ({ statement: s, group: g })))
    .sort((a, b) => b.statement.importedAt.localeCompare(a.statement.importedAt))
    .slice(0, 5);

  // Drives UploadProgressPanel in both the dropzone and the PDF-password panel below. `uploading`
  // (not just `uploadProgress !== null`) is what every interaction guard checks, so a click during
  // the completed dwell can't reopen the file picker underneath the checkmark.
  const uploading = uploadProgress !== null || uploadCompleted;
  const uploadPanelState: UploadPanelState = uploadCompleted ? 'completed' : uploadProgress !== null ? 'uploading' : 'idle';

  return (
    <div className="space-y-4">
      {error && (
        // Sprint 4 item 22: warning (amber) for a code the user can fix themselves, matching the
        // password panel a few lines below and ImportTimeline's identical ACTION_REQUIRED/FAILED
        // split for the async path; danger (red) stays the default for everything else, unchanged.
        //
        // One banner above the step content, rather than one per step. Pre-Phase-4b this sat
        // between the two steps' blocks in source order, so its position was step-dependent: above
        // the transaction table on 'review', but below the dropzone on 'upload'. Consolidating to
        // a single instance means picking one position, and above wins -- a confirmImport() failure
        // buried under a long transaction table is the case that actually goes unnoticed. The
        // deliberate consequence is that an upload-step error now renders above the dropzone
        // instead of below it.
        <p className={`text-sm flex items-center gap-2 ${errorActionRequired ? 'text-warning' : 'text-danger'}`}>
          <AlertTriangle size={14} /> {error}
          {errorUpgradeRequired && (
            <Link to="/app/billing" onClick={() => trackNavigation('subscription', 'contextual')} className="font-semibold underline whitespace-nowrap">
              See Plus
            </Link>
          )}
        </p>
      )}
      {/* Never during an action: hidden while an upload, read or confirm is running (spec §4.3). */}
      {askMoment && step === 'upload' && !uploading && !confirming && (
        <WhatStoppedYou key={askMoment} moment={askMoment} />
      )}

      {/* Wizard-step transition (Phase 4b): 'upload' -> 'review' -> 'summary' fade/slide in place
          of the hard cut. mode="wait" lets the leaving step's exit finish before the next one
          enters, rather than cross-fading two full step screens on top of each other. Persistent
          chrome (error banner above, ConfirmDialogs below) stays OUTSIDE this block on purpose --
          it can be visible mid-step (e.g. a confirmImport() failure while still in 'review') and
          isn't part of the step being swapped. */}
      <AnimatePresence mode="wait">
        {/* `summary` takes precedence over `multiSummary` -- an `else`, not two independent `&&`
            blocks. AnimatePresence requires at most one child at a time for mode="wait" to work;
            the two used to be sequential early `return`s (structurally impossible for both to
            render), and collapsing them into a plain `else` keeps that same guarantee rather than
            leaning on setSummary/setMultiSummary never being out of sync with each other, which
            startOver() happens to maintain today but nothing enforces. */}
        {step === 'summary' && summary ? (
          <motion.div key="summary-single" {...stepMotionProps}>
            <AnswerFirst saved={[summary.statementImportId]}>
              <ImportSummaryScreen summary={summary} onDone={() => { trackNavigation('home', 'contextual'); void navigate('/app'); }} onImportAnother={startOver} />
            </AnswerFirst>
          </motion.div>
        ) : step === 'summary' && multiSummary ? (
          <motion.div key="summary-multi" {...stepMotionProps}>
            <AnswerFirst saved={multiSummary.map((s) => s.statementImportId)}>
              <MultiImportSummaryScreen summaries={multiSummary} onDone={() => { trackNavigation('home', 'contextual'); void navigate('/app'); }} onImportAnother={startOver} />
            </AnswerFirst>
          </motion.div>
        ) : null}
        {step === 'upload' && (
          <motion.div key="upload" className="space-y-4" {...stepMotionProps}>
          {/* Through the upload, the reading and a hold alike: the question stays theirs. */}
          <PassForImport />
          {/* Page header -- shown only in the true idle state (same condition the dropzone/
              connected-accounts row below already uses), never alongside an in-flight job, a
              pending PDF password prompt, or the review/summary steps. */}
          {showUploadPicker && (
            // Reverted back to the original justify-between spread (see git history) after two
            // capped-width attempts (flex-1+max-w-md, then max-w-2xl on the row) both squeezed the
            // text column narrower than its own max-w-md, wrapping "Bring your statements to life"
            // onto a second line -- confirmed by direct feedback against a real screenshot. A wide
            // gap between text and illustration reads as intentional here as long as the heading
            // itself stays on one line; the row is deliberately NOT capped for that reason.
            <div className="flex items-start justify-between gap-6">
              <div className="max-w-md">
                <p className="text-2xs font-semibold uppercase tracking-widest text-muted mb-1">Import statement</p>
                <h1 className="text-2xl md:text-3xl font-bold text-ink font-display">
                  Understand your spending <span className="text-primary">from your statements</span>
                </h1>
                <p className="text-sm text-muted mt-1">
                  Upload a statement. Fynora reads your transactions and sorts them into categories for you to
                  check.
                </p>
              </div>
              {/* Transparent PNG -- unlike Transactions'/Statement History's opaque-cream hero
                  assets, dark ink on a transparent background disappears against this app's
                  near-black dark-mode page background without an explicit invert. */}
              <img
                src={importHero}
                alt=""
                className="hidden lg:block w-72 xl:w-80 h-auto flex-shrink-0 dark:invert dark:brightness-90"
              />
            </div>
          )}

          {/* A queued import replaces the dropzone while it runs -- there is nothing useful to do on
              this page until it lands, and offering a second upload alongside it would start a race
              the user did not ask for. */}
          {jobId && (
            <>
              {passwordNotKept && (
                <p className="text-xs text-muted" role="status" data-testid="password-not-kept">
                  This statement isn't password protected, so there was no password to keep.
                </p>
              )}
              <ImportProgress
                jobId={jobId}
                rememberedPassword={rememberedPassword}
                onForgetPassword={() => setHeldUploadPassword(null)}
                onReady={(sessionId) => void openReviewedJob(sessionId)}
                onGaveUp={(job) => {
                  // Cancelling is the user's own decision and needs no explanation, so that path
                  // returns straight to the dropzone. A failure does NOT reset here -- ImportTimeline
                  // (below) is about to show the curated reason and the way back to the dropzone; an
                  // immediate reset would unmount it before anyone could read either. A held job does
                  // not reset either, for the same reason: ImportProgress is about to show the held
                  // message, and it can only do that if it stays mounted.
                  // Bug fix, caught live: this used to only exempt FAILED, so a held job settled and
                  // unmounted in the same polling tick, before its own message ever painted.
                  if (job.status !== 'FAILED' && !isHeld(job)) {
                    setJobId(null);
                    setUploadProgress(null);
                    clearArrivalState();
                  }
                }}
              />
              <ImportTimeline
                jobId={jobId}
                askWhatNext
                onDismiss={() => {
                  setJobId(null);
                  setUploadProgress(null);
                  clearError();
                  clearArrivalState();
                }}
              />
            </>
          )}

          {!jobId && pendingPdf && (
            <form
              data-testid="pdf-password-panel"
              className="bg-card rounded p-6 shadow-card border border-border space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!uploading) void upload(pendingPdf, true, pdfPassword || undefined);
              }}
            >
              <div className="flex items-center gap-2 text-sm text-ink">
                <FileText size={16} className="text-primary shrink-0" />
                <span className="font-medium break-all">{pendingPdf.name}</span>
              </div>

              <div>
                <label htmlFor="pdf-password" className="block text-sm font-medium text-ink mb-1">
                  Statement password <span className="font-normal text-muted">(optional)</span>
                </label>
                {/* PasswordInput rather than a bare type="password": a bank's statement password is
                    typed once with no confirmation field, and the only other feedback is the upload
                    failing -- the show/hide toggle lets the user check what they typed first. */}
                <PasswordInput
                  id="pdf-password"
                  ref={passwordInput}
                  // This is the bank's password for this document, not a Fynora credential -- offering
                  // to save it in a password manager would put it in the user's vault alongside real
                  // logins, and it changes with every statement anyway.
                  autoComplete="off"
                  className="w-full border border-border rounded px-3 py-2 pr-10 text-sm"
                  placeholder="Leave blank if the file isn't protected"
                  value={pdfPassword}
                  onChange={setPdfPassword}
                  disabled={uploading}
                  aria-describedby="pdf-password-help"
                />
                <p
                  id="pdf-password-help"
                  className={`text-xs mt-1 ${passwordState === 'invalid' ? 'text-danger' : 'text-muted'}`}
                  role={passwordState ? 'alert' : undefined}
                >
                  {passwordState === 'invalid'
                    ? "That password didn't open this statement — check it and try again."
                    : passwordState === 'required'
                      ? 'This statement is password protected. Enter the password your bank uses for it.'
                      : PDF_PASSWORD_HINT}
                </p>
              </div>

              {savePasswordOffered && (
                <div className="flex items-start gap-2">
                  <input
                    id="pdf-save-password"
                    type="checkbox"
                    className="mt-0.5"
                    checked={savePassword}
                    onChange={(e) => setSavePassword(e.target.checked)}
                    disabled={uploading}
                    aria-describedby="pdf-save-password-help"
                  />
                  <div>
                    <label htmlFor="pdf-save-password" className="text-sm text-ink">
                      Keep this password so Fynora can read this statement again later
                    </label>
                    <p id="pdf-save-password-help" className="text-xs text-muted">
                      Stored encrypted, only for this statement. It lets us re-read the statement when we
                      improve how statements are read, and lets our team check it if the import has a
                      problem on our side. Remove it any time in Settings → Data.
                    </p>
                  </div>
                </div>
              )}

              {reviewOffer && (
                <div data-testid="unread-layout-review-offer" role="status" className="rounded border border-border p-4 space-y-2">
                  <p className="text-sm font-semibold text-ink">{UNREAD_LAYOUT_TITLE}</p>
                  <p className="text-sm text-ink">{UNREAD_LAYOUT_REVIEW_MESSAGE}</p>
                  <p className="text-xs text-muted">{UNREAD_LAYOUT_REVIEW_CONSENT}</p>
                  <Button
                    type="button"
                    disabled={uploading || !pdfPassword}
                    onClick={() => void upload(pendingPdf, true, pdfPassword || undefined, true, true)}
                  >
                    Keep password and send for review
                  </Button>
                </div>
              )}

              <UploadProgressPanel
                state={uploadPanelState}
                progress={uploadProgress ?? 0}
                idle={
                  <div className="flex items-center gap-3">
                    <Button type="submit">Upload statement</Button>
                    <button
                      type="button"
                      className="text-sm text-muted underline"
                      onClick={() => {
                        setPendingPdf(null);
                        setPdfPassword('');
                        setPasswordState(null);
                        setSavePassword(false);
                        clearError();
                      }}
                    >
                      Choose a different file
                    </button>
                  </div>
                }
              />
            </form>
          )}
          {/* Gate 2b (spec §5.2): the password form takes the picker's place, and the panel's
              password line matters most here. Never both: showUploadPicker excludes pendingPdf. */}
          {!jobId && pendingPdf && <StatementHandlingPanel />}

          {showUploadPicker && !!unfinishedSessions?.length && (
            <div className="bg-card rounded-xl2 shadow-card border border-border overflow-hidden">
              <div className="px-5 py-4 border-b border-border">
                <h2 className="font-semibold text-ink text-sm">Unfinished imports</h2>
                <p className="text-xs text-muted">
                  You started importing these statements but didn't finish reviewing them.
                </p>
              </div>
              <div className="divide-y divide-border">
                {unfinishedSessions.map((s) => (
                  <div key={s.id} className="px-5 py-3.5 flex items-center justify-between gap-4 flex-wrap">
                    <div className="min-w-0 flex items-center gap-2.5">
                      <FileText size={16} className="text-muted flex-shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{s.fileName}</p>
                        <p className="text-xs text-muted">
                          Uploaded {formatDate(s.createdAt)} · {s.rowCount} row{s.rowCount === 1 ? '' : 's'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <Button
                        size="sm"
                        onClick={() => void resumeSession(s.id)}
                        disabled={discardingSessionId === s.id}
                        loading={resumingSessionIds.has(s.id)}
                      >
                        {!resumingSessionIds.has(s.id) && <RefreshCw size={12} />}
                        Continue import
                      </Button>
                      <IconButton
                        variant="danger"
                        icon={<Trash2 size={14} />}
                        aria-label="Discard unfinished import"
                        title="Discard unfinished import"
                        onClick={() => setConfirmDiscardId(s.id)}
                        disabled={discardingSessionId === s.id}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Arrival from the Failed Imports section's "Try again" action (Premium Import
              Reliability v1, §2.5) -- purely informational, since there is no staged data to hydrate:
              the person still has to pick the file themselves, same as any fresh upload, so this
              exists only to remind them which file and why it failed last time. */}
          {showUploadPicker && retryState && (
            <div
              data-testid="retry-import-banner"
              className="bg-warning-bg border border-warning/30 rounded-xl2 px-5 py-3.5 flex items-start gap-2.5"
            >
              <AlertTriangle size={16} className="text-warning flex-shrink-0 mt-0.5" />
              <div>
                <p className="text-sm text-ink">
                  Retrying <span className="font-medium">{retryState.retryFileName}</span>
                </p>
                <p className="text-xs text-muted mt-0.5">
                  Last attempt: {importFailureMessage(retryState.retryFailureCode) ?? "Fynora couldn't complete this import."} Select the file below to try again.
                </p>
              </div>
            </div>
          )}

          {/* Dropzone beside the connected-accounts panel and trust cards, matching the mockup's
              layout -- was a standalone full-width block below this row; moved here, unchanged
              internally, per direct feedback that the two belong side by side. */}
          {showUploadPicker && !uploading && (
            // Gate 2b (spec §4): a smaller first ask, shown only while nothing is being imported.
            <div className="space-y-1">
              <p data-testid="first-ask" className="text-sm text-ink">
                <strong>Start with one statement:</strong> last month, from the account you use most.
              </p>
              {/* Sid's choice (2026-10-24) after the corpus check: the generic line, no issuer named. */}
              <p data-testid="first-ask-card" className="text-sm text-muted">
                Don&apos;t have a bank statement? A credit card statement works too.
              </p>
            </div>
          )}
          {/* Gate 2b (spec §5.2): what happens to the statement, closed, right above the picker. */}
          {showUploadPicker && <StatementHandlingPanel />}
          {showUploadPicker && (
            <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr_0.85fr] gap-4">
              <div
                data-testid="statement-dropzone"
                role="button"
                tabIndex={uploading ? -1 : 0}
                aria-disabled={uploading}
                className={`bg-card rounded p-8 shadow-card border-2 border-dashed border-border text-center flex flex-col items-center justify-center ${uploading ? 'cursor-default' : 'cursor-pointer'}`}
                onClick={() => !uploading && fileInput.current?.click()}
                // Bug fix: the actual <input type="file"> is visually hidden (className="hidden",
                // display:none), which removes it from the tab order entirely -- a keyboard-only user
                // had no way to open the file picker on this page at all, the primary way data enters
                // Fynora. This div is now itself a focusable, keyboard-operable trigger (Enter/Space),
                // matching the standard accessible-clickable-div pattern.
                onKeyDown={(e) => {
                  if (uploading) return;
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    fileInput.current?.click();
                  }
                }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!uploading && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
                }}
              >
                <UploadProgressPanel
                  state={uploadPanelState}
                  progress={uploadProgress ?? 0}
                  idle={
                    <>
                      <UploadCloud size={28} className="mx-auto mb-3 text-primary" />
                      <p className="font-medium text-sm text-ink">
                        <strong>Click to upload</strong> or drag a bank/credit card statement here
                      </p>
                      <p className="text-xs text-muted mt-2 flex items-center justify-center gap-3">
                        <span className="flex items-center gap-1"><FileSpreadsheet size={13} /> CSV exports</span>
                        <span className="flex items-center gap-1"><FileText size={13} /> PDF statements</span>
                      </p>
                      <p className="text-2xs text-muted mt-2">
                        Use a PDF whose text you can select. If yours is a scan or photo, download a CSV from your
                        bank instead.
                      </p>
                    </>
                  }
                />
                <input
                  ref={fileInput}
                  type="file"
                  accept=".csv,.pdf"
                  data-testid="statement-file-input"
                  className="hidden"
                  disabled={uploading}
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    // Clearing the input matters now that a PDF can bounce back here via "Choose a
                    // different file": without it, re-picking the SAME file fires no change event and
                    // the page appears to ignore the click.
                    e.target.value = '';
                    if (picked) handleFile(picked);
                  }}
                />
              </div>

              <FinoraCard>
                <div className="flex items-center justify-between mb-3">
                  <h2 className="font-semibold text-ink text-sm">Or import for an existing account</h2>
                  <Link to="/app/accounts" onClick={() => trackNavigation('accounts', 'contextual')} className="text-xs font-semibold text-primary flex items-center gap-1 hover:underline">
                    View all <ArrowRight size={12} />
                  </Link>
                </div>
                {existingAccounts.length === 0 ? (
                  <p className="text-xs text-muted">
                    You haven&apos;t added any accounts yet. Upload a statement to add your first one.
                  </p>
                ) : (
                  <div className="divide-y divide-border">
                    {existingAccounts.slice(0, 5).map((account) => (
                      <div key={account.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                        <BankLogo bank={account.bank} size={32} />
                        <div className="min-w-0 flex-1">
                          {/* max-w-48: this card's grid column grows to fit text that may not wrap, so
                              without a cap a long name widened the page instead of being cut short. */}
                          <p className="text-sm font-medium text-ink truncate max-w-48" title={account.name}>{account.name}</p>
                          <p className="text-xs text-muted"><MaskedAccountNumber value={account.accountNumberMasked} /></p>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          hoverScale
                          disabled={uploading}
                          onClick={() => fileInput.current?.click()}
                        >
                          Import
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </FinoraCard>

              <div className="space-y-4">
                <FinoraCard className="bg-success-bg border-transparent">
                  <div className="w-8 h-8 rounded-lg bg-card/60 flex items-center justify-center mb-2.5">
                    <Shield size={16} className="text-success" />
                  </div>
                  <h3 className="text-sm font-semibold text-ink mb-1">How we protect your statements</h3>
                  <p className="text-xs text-muted leading-relaxed">
                    Your statements are encrypted in transit and at rest. We use them only to read and check
                    your transactions.
                  </p>
                  <button
                    type="button"
                    onClick={() => setInfoModal('security')}
                    className="text-xs font-semibold text-success flex items-center gap-1 mt-2 hover:underline"
                  >
                    Learn more <ArrowRight size={11} />
                  </button>
                </FinoraCard>
                <FinoraCard className="bg-primary-light border-transparent">
                  <div className="w-8 h-8 rounded-lg bg-card/60 flex items-center justify-center mb-2.5">
                    <Sparkles size={16} className="text-primary" />
                  </div>
                  <h3 className="text-sm font-semibold text-ink mb-1">Less typing, fewer spreadsheets</h3>
                  <p className="text-xs text-muted leading-relaxed">
                    Import transactions straight from your statements — no typing them in one by one.
                  </p>
                </FinoraCard>
              </div>
            </div>
          )}

          {showUploadPicker && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <FinoraCard>
                <h2 className="font-semibold text-ink text-sm mb-3">Tips for best results</h2>
                <ul className="space-y-2.5">
                  <li className="flex items-start gap-2 text-xs text-ink">
                    <CheckCircle2 size={14} className="text-success flex-shrink-0 mt-0.5" />
                    Use statements downloaded from your bank or card provider, not screenshots
                  </li>
                  <li className="flex items-start gap-2 text-xs text-ink">
                    <CheckCircle2 size={14} className="text-success flex-shrink-0 mt-0.5" />
                    Password-protected PDFs work too — we'll ask for the password during import
                  </li>
                  <li className="flex items-start gap-2 text-xs text-ink">
                    <CheckCircle2 size={14} className="text-success flex-shrink-0 mt-0.5" />
                    Use PDFs whose text you can select, not scans
                  </li>
                  <li className="flex items-start justify-between gap-2">
                    <span className="flex items-start gap-2 text-xs text-ink">
                      <CheckCircle2 size={14} className="text-success flex-shrink-0 mt-0.5" />
                      Import multiple months in one go
                    </span>
                    <span className="relative flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowPlusPop((v) => !v)}
                        className="inline-flex items-center gap-1 bg-primary-light text-primary text-2xs font-bold uppercase tracking-wide rounded-full pl-1.5 pr-2 py-0.5"
                      >
                        <Lock size={10} /> Plus
                      </button>
                      {showPlusPop && (
                        <div className="absolute right-0 top-full mt-1.5 w-52 bg-card border border-border rounded-xl2 shadow-soft p-3 z-10">
                          <p className="text-xs font-semibold text-ink mb-1">This is a Plus feature</p>
                          <p className="text-2xs text-muted leading-relaxed mb-2.5">
                            Free plans are limited to a one-month statement period. Upgrade to Plus to import longer
                            statements in one go.
                          </p>
                          {/* A real <a> (Link), not a <button> -- Button wraps motion.button, and
                              nesting an anchor inside one is invalid HTML that a real browser
                              reparents unpredictably (jsdom's tests don't catch this). Styled to
                              match Button's own primary/sm classes instead. */}
                          <Link
                            to="/app/billing"
                            onClick={() => { trackNavigation('subscription', 'contextual'); setShowPlusPop(false); }}
                            className="block w-full text-center bg-primary text-on-primary hover:bg-primary-dark rounded-lg font-semibold transition-colors duration-200 ease-out px-3 py-1.5 text-xs"
                          >
                            See Plus
                          </Link>
                        </div>
                      )}
                    </span>
                  </li>
                </ul>
              </FinoraCard>

              <FinoraCard>
                <h2 className="font-semibold text-ink text-sm mb-2">Need past statements?</h2>
                <p className="text-xs text-muted leading-relaxed mb-2.5">
                  You can also download past statements from your bank&apos;s net banking or app.
                </p>
                <button
                  type="button"
                  onClick={() => setInfoModal('download')}
                  className="text-xs font-semibold text-primary flex items-center gap-1 hover:underline"
                >
                  How to download <ArrowRight size={11} />
                </button>
              </FinoraCard>
            </div>
          )}

          {showUploadPicker && recentImports.length > 0 && (
            <FinoraCard>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-ink text-sm">Recent Imports</h2>
                <Link to="/app/statements" onClick={() => trackNavigation('statement-history', 'contextual')} className="text-xs font-semibold text-primary flex items-center gap-1 hover:underline">
                  View all imports <ArrowRight size={12} />
                </Link>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-muted uppercase text-2xs tracking-wide">
                      <th className="pb-2 pr-3 font-semibold">Date</th>
                      <th className="pb-2 pr-3 font-semibold">Statement</th>
                      <th className="pb-2 pr-3 font-semibold">Bank / Account</th>
                      <th className="pb-2 pr-3 font-semibold">Period</th>
                      <th className="pb-2 font-semibold">Transactions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {recentImports.map(({ statement, group }) => (
                      <tr key={statement.id}>
                        <td className="py-2 pr-3 text-muted whitespace-nowrap">{formatDate(statement.importedAt)}</td>
                        <td className="py-2 pr-3 max-w-[180px]">
                          <StatementName
                            statement={statement}
                            titleClassName="text-ink font-medium truncate"
                            subtitleClassName="text-2xs text-muted truncate"
                          />
                        </td>
                        <td className="py-2 pr-3">
                          <span className="flex items-center gap-2">
                            <BankLogo bank={group.bank} size={18} />
                            <span className="text-ink truncate max-w-[120px]">{group.accountName}</span>
                          </span>
                        </td>
                        <td className="py-2 pr-3 text-muted whitespace-nowrap">
                          {statement.statementPeriodStart
                            ? `${formatDate(statement.statementPeriodStart)} – ${formatDate(statement.statementPeriodEnd)}`
                            : '—'}
                        </td>
                        <td className="py-2 text-ink font-medium">{statement.transactionsImported}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </FinoraCard>
          )}
          </motion.div>
        )}

        {step === 'review' && (
          <motion.div key="review" className="space-y-4" {...stepMotionProps}>
          <p data-testid="review-promise" role="status" className="text-sm text-ink">
            {approvedAfterReview ? 'Our team has checked this statement. No transactions are added until you confirm.' : 'No transactions are added until you confirm.'}
          </p>
          {freePlanLimit && !reimportState && (
            <FreePlanLimitBanner
              notice={freePlanLimit}
              overridden={limitOverridden}
              onOverride={() => setLimitOverridden(true)}
              latestMonthOnly={latestMonthOnly}
              onLatestMonthOnly={chooseLatestMonthOnly}
              onUndoLatestMonthOnly={undoLatestMonthOnly}
            />
          )}
          {previousImport && (
            <p
              data-testid="previous-import-notice"
              role="status"
              className="bg-card rounded-xl2 shadow-card border border-border p-4 text-sm text-ink"
            >
              You already imported this file on {formatDate(previousImport.importedAt)}
              {previousImport.accountName ? ` into ${previousImport.accountName}` : ''}. Transactions already in Fynora
              are marked as possible duplicates. You can still import them, but they may then count twice.
            </p>
          )}
          {multiSections && (
            <>
              {/* Multi-account PDF (e.g. an HSBC-style composite statement bundling a savings
                  account and a credit-card account in one file) -- one card per detected section,
                  each independently reviewable, all confirmed together via one button below. */}
              <div className="bg-card rounded-xl2 shadow-card border border-border p-5">
                <h2 className="font-semibold text-ink text-sm mb-1">
                  This statement covers {multiSections.length} accounts
                </h2>
                <p className="text-xs text-muted">
                  We found {multiSections.length} separate accounts in this file — review each one below, then confirm
                  them all together.
                </p>
              </div>

              {multiSections.map((section, sectionIndex) => (
                /* data-testid scopes each card so a test (and Playwright's strict mode) can address one
                   section's duplicate review unambiguously -- N sections render N review panels, and
                   the panel keeps the same testids it has on the single-account path rather than
                   growing a per-section variant of its own. */
                <div
                  key={sectionIndex}
                  data-testid={`account-section-${sectionIndex}`}
                  className="bg-card rounded-xl2 shadow-card border border-border p-5 space-y-4"
                >
                  <h3 className="font-semibold text-ink text-sm">
                    {sectionLabel(section, sectionIndex, multiSections.length)}
                  </h3>

                  {/* This section's own report. Composite statements are exactly where a merged verdict
                      would mislead -- a savings section can verify while a credit-card section does not. */}
                  <VerificationPanel
                    verification={section.verification}
                    flagged={flaggedRows(section.verification, section.rows.length)}
                  />

                  <AccountChoiceFields
                    idPrefix={`import-section-${sectionIndex}`}
                    existingAccounts={existingAccounts}
                    detectedAccount={section.detectedAccount}
                    accountChoice={section.accountChoice}
                    setAccountChoice={(v) => updateSection(setMultiSections, sectionIndex, { accountChoice: v })}
                    selectedAccountId={section.selectedAccountId}
                    setSelectedAccountId={(v) => updateSection(setMultiSections, sectionIndex, { selectedAccountId: v })}
                    newName={section.newName}
                    setNewName={(v) => updateSection(setMultiSections, sectionIndex, { newName: v, newNameEdited: v.trim() !== '' })}
                    newBankId={section.newBankId}
                    chooseBank={(id, bank) =>
                      updateSection(setMultiSections, sectionIndex, (s) => ({
                        newBankId: id,
                        ...(s.newNameEdited ? {} : { newName: accountNameForBank(id, bank) }),
                      }))
                    }
                    newType={section.newType}
                    setNewType={(v) => updateSection(setMultiSections, sectionIndex, { newType: v })}
                    newOpeningBalance={section.newOpeningBalance}
                    setNewOpeningBalance={(v) => updateSection(setMultiSections, sectionIndex, { newOpeningBalance: v })}
                    newCreditLimit={section.newCreditLimit}
                    setNewCreditLimit={(v) => updateSection(setMultiSections, sectionIndex, { newCreditLimit: v })}
                    newDueDate={section.newDueDate}
                    setNewDueDate={(v) => updateSection(setMultiSections, sectionIndex, { newDueDate: v })}
                  />

                  {sectionAsksAmountOwed(section, existingAccounts) && (
                    <AmountOwedQuestion
                      idPrefix={`import-section-${sectionIndex}`}
                      value={section.amountOwed}
                      onChange={(v) => updateSection(setMultiSections, sectionIndex, { amountOwed: v })}
                      skipped={section.amountOwedSkipped}
                      onSkip={() => updateSection(setMultiSections, sectionIndex, { amountOwedSkipped: true })}
                      onUndoSkip={() => updateSection(setMultiSections, sectionIndex, { amountOwedSkipped: false })}
                    />
                  )}

                  <TransactionPreviewTable
                    rows={section.rows}
                    flagged={flaggedRows(section.verification, section.rows.length)}
                    review={section.review}
                    onToggleIncluded={(rowIndex, include) =>
                      updateSection(setMultiSections, sectionIndex, (s) => ({ review: setIncluded(s.review, rowIndex, include) }))
                    }
                    chosenCategory={section.chosenCategory}
                    setChosenCategory={(updater) => updateSection(setMultiSections, sectionIndex, { chosenCategory: updater(section.chosenCategory) })}
                    categories={categories}
                  />

                  <UnparseableRowsPanel rows={section.unparseableRows} />

                  {/* The same review the single-account path gets, once per detected account. Rendered
                      per section rather than merged into one list because a decision is about a row in
                      a specific account's ledger -- and because two sections can flag the same
                      description against different existing transactions, which one merged list would
                      present as one question. */}
                  <DuplicateReview
                    rows={section.rows}
                    decisions={section.review.decisions}
                    onDecide={(rowIndex, decision) =>
                      updateSection(setMultiSections, sectionIndex, (s) => ({ review: decide(s.rows, s.review, rowIndex, decision) }))
                    }
                    onApplyToSimilar={(rowIndex) =>
                      updateSection(setMultiSections, sectionIndex, (s) => ({ review: applyDecisionToSimilar(s.rows, s.review, rowIndex) }))
                    }
                    onDecideAll={(decision) =>
                      updateSection(setMultiSections, sectionIndex, (s) => ({ review: decideAllUnresolved(s.rows, s.review, decision) }))
                    }
                  />
                </div>
              ))}

              <div className="bg-card rounded shadow-card p-4">
                {/* The gate is one button over N sections, so it has to say WHICH account is still
                    blocking -- a disabled button with the reason three screens up is a dead end. */}
                {outstandingMultiDuplicates > 0 && (
                  <p data-testid="multi-duplicate-gate" role="status" className="text-xs text-danger mb-3">
                    {outstandingMultiDuplicates} possible duplicate{outstandingMultiDuplicates === 1 ? '' : 's'} still{' '}
                    {outstandingMultiDuplicates === 1 ? 'needs' : 'need'} a decision, in{' '}
                    {blockedSectionLabels.join(' and ')}. Nothing is imported or skipped until you decide.
                  </p>
                )}
                {sectionsNeedingBank.length > 0 && (
                  <p data-testid="multi-bank-gate" role="status" className="text-xs text-danger mb-3">
                    Choose a bank, or Other bank, for {sectionsNeedingBank.join(' and ')} before importing.
                  </p>
                )}
                {outstandingMultiDuplicates === 0 && nothingSelectedInEverySection && (
                  <p data-testid="multi-nothing-selected-gate" role="status" className="text-xs text-muted mb-3">
                    No transactions are selected, so there is nothing to import. Tick the ones you want, or
                    cancel this import.
                  </p>
                )}
                <div className="flex items-center gap-3">
                  <Button
                    onClick={confirmMultiImport}
                    loading={confirming}
                    disabled={
                      multiSections.some((s) => s.accountChoice === 'existing' && !s.selectedAccountId) ||
                      // A new account is never created without a bank or an explicit "Other bank".
                      sectionsNeedingBank.length > 0 ||
                      multiSections.some((s) => amountOwedBlocks(sectionAsksAmountOwed(s, existingAccounts), s.amountOwed, s.amountOwedSkipped)) ||
                      // The same gate the single-account path applies, summed across every section. A
                      // statement covering two accounts is not two imports the user can partially
                      // approve -- confirmMulti posts them together, so one unanswered row anywhere
                      // blocks all of it, exactly as one unanswered row blocks a single-account import.
                      outstandingMultiDuplicates > 0 ||
                      // Every row in every section unticked: nothing to import, and confirming
                      // would still record an empty statement per account.
                      nothingSelectedInEverySection ||
                      // The Free one-month limit the backend would refuse this on -- see the banner.
                      limitBlocksImport
                    }
                  >
                    Confirm All {multiSections.length} Accounts
                  </Button>
                  {sessionId && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setConfirmDiscardReviewOpen(true)}
                      // Same guard the link this replaced had: a dialog opened during an in-flight
                      // confirm must not fire discardSession() against an already-confirmed session.
                      disabled={confirming}
                    >
                      Cancel import
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}

          {!multiSections && (
            <>
              {/* Above the account card on purpose: whether the numbers can be trusted is worth
                  reading before deciding where to put them. */}
              <VerificationPanel verification={verification} flagged={flaggedRows(verification, rows.length)} />

              {reimportState ? (
                <div className="bg-card rounded-xl2 shadow-card border border-border p-5">
                  <h2 className="font-semibold text-ink text-sm mb-1">Re-importing statement</h2>
                  <p className="text-xs text-muted">
                    Into <span className="text-ink font-medium">{reimportState.accountName}</span> — the account this
                    statement was originally imported into. We check for duplicates against the transactions already in
                    all your accounts, including those from the earlier import.
                  </p>
                  {reimportState.onlyMonth && <ReimportOnlyMonthNotice month={monthName(reimportState.onlyMonth.from)} />}
                </div>
              ) : (
              /* Account: existing vs. auto-created new one */
              <div className="bg-card rounded-xl2 shadow-card border border-border p-5">
                <h2 className="font-semibold text-ink text-sm mb-1">Which account is this statement for?</h2>
                <p className="text-xs text-muted mb-4">
                  We&apos;ve filled in what we could read from your statement. Check it and edit anything before you confirm.
                </p>

                <div className="flex gap-4 mb-4">
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input
                      type="radio"
                      checked={accountChoice === 'existing'}
                      onChange={() => setAccountChoice('existing')}
                      disabled={existingAccounts.length === 0}
                    />
                    Use an existing account
                  </label>
                  <label className="flex items-center gap-2 text-sm text-ink">
                    <input type="radio" checked={accountChoice === 'new'} onChange={() => setAccountChoice('new')} />
                    Create a new account from this statement
                  </label>
                </div>

                <AccountChoiceFields
                  idPrefix="import"
                  latestMonth={latestMonthOnly && freePlanLimit?.latestMonthFrom && freePlanLimit.latestMonthTo
                    ? {
                        from: freePlanLimit.latestMonthFrom,
                        to: freePlanLimit.latestMonthTo,
                        opening: freePlanLimit.latestMonthOpeningBalance ?? null,
                        closing: freePlanLimit.latestMonthClosingBalance ?? null,
                      }
                    : null}
                  existingAccounts={existingAccounts}
                  detectedAccount={detectedAccount}
                  accountChoice={accountChoice}
                  setAccountChoice={setAccountChoice}
                  selectedAccountId={selectedAccountId}
                  setSelectedAccountId={setSelectedAccountId}
                  newName={newName}
                  setNewName={(v) => { setNewName(v); setNewNameEdited(v.trim() !== ''); }}
                  newBankId={newBankId}
                  chooseBank={(id, bank) => {
                    setNewBankId(id);
                    if (!newNameEdited) setNewName(accountNameForBank(id, bank));
                  }}
                  newType={newType}
                  setNewType={setNewType}
                  newOpeningBalance={newOpeningBalance}
                  setNewOpeningBalance={setNewOpeningBalance}
                  newCreditLimit={newCreditLimit}
                  setNewCreditLimit={setNewCreditLimit}
                  newDueDate={newDueDate}
                  setNewDueDate={setNewDueDate}
                  hideChoiceRadio
                  holderClaim={holderClaimAvailable()
                    ? { profileName: fullName!, checked: claimHolder, onChange: setClaimHolder }
                    : undefined}
                />

                {askAmountOwed && (
                  <div className="mt-4">
                    <AmountOwedQuestion
                      idPrefix="import"
                      value={amountOwed}
                      onChange={setAmountOwed}
                      skipped={amountOwedSkipped}
                      onSkip={() => setAmountOwedSkipped(true)}
                      onUndoSkip={() => setAmountOwedSkipped(false)}
                    />
                  </div>
                )}
              </div>
              )}

              {/* Transaction preview */}
              <div className="bg-card rounded shadow-card p-4 overflow-x-auto">
                <p className="text-sm mb-3 text-ink flex items-center gap-2 flex-wrap">
                  <span>
                    {rows.length} transaction(s) read and categorized. Any category we&apos;re unsure of is imported as it
                    is, and you can check it on your Dashboard afterwards.
                  </span>
                  {fileFormat && (
                    <span className="text-2xs uppercase font-semibold text-muted border border-border rounded px-1.5 py-0.5 flex items-center gap-1 flex-shrink-0">
                      {fileFormat === 'PDF' ? <FileText size={11} /> : <FileSpreadsheet size={11} />} {fileFormat}
                    </span>
                  )}
                </p>
                <TransactionPreviewTable
                  rows={rows}
                  flagged={flaggedRows(verification, rows.length)}
                  review={review}
                  onToggleIncluded={toggleRowIncluded}
                  chosenCategory={chosenCategory}
                  setChosenCategory={setChosenCategory}
                  categories={categories}
                />

                <UnparseableRowsPanel rows={unparseableRows} />

                <DuplicateReview
                  rows={rows}
                  decisions={review.decisions}
                  onDecide={decideDuplicate}
                  onApplyToSimilar={applyDuplicateDecisionToSimilar}
                  onDecideAll={decideAllDuplicates}
                />

                {singleNeedsBank && (
                  <p data-testid="bank-gate" role="status" className="text-xs text-danger mt-4">
                    Choose the account's bank, or Other bank, before importing.
                  </p>
                )}
                {/* Said only once the duplicate questions are answered: until then that review is
                    what the user has to act on, and it already explains the disabled button. */}
                {unresolvedCount(rows, review.decisions) === 0 && nothingSelectedToImport && (
                  <p data-testid="nothing-selected-gate" role="status" className="text-xs text-muted mt-4">
                    No transactions are selected, so there is nothing to import. Tick the ones you want, or
                    cancel this import.
                  </p>
                )}
                <div className="flex items-center gap-3 mt-4">
                  <Button
                    onClick={() => void confirmImport()}
                    loading={confirming}
                    disabled={
                      (!reimportState && !sessionId) ||
                      (!reimportState && accountChoice === 'existing' && !selectedAccountId) ||
                      // A new account is never created without a bank or an explicit "Other bank".
                      singleNeedsBank ||
                      amountOwedBlocks(askAmountOwed, amountOwed, amountOwedSkipped) ||
                      // The gate. Every flagged row must have an explicit answer before anything is
                      // written to the ledger -- which is what stops a duplicate being resolved by
                      // inattention rather than by a decision.
                      unresolvedCount(rows, review.decisions) > 0 ||
                      // Nothing ticked: confirming would import no transactions and still record
                      // an empty statement for the file. Mobile's canConfirmImport refuses the same.
                      nothingSelectedToImport ||
                      // The Free one-month limit the backend would refuse this on -- see the banner.
                      // Never on a re-import, which that limit does not apply to.
                      (!reimportState && limitBlocksImport)
                    }
                  >
                    Confirm import
                  </Button>
                  {sessionId && !reimportState && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setConfirmDiscardReviewOpen(true)}
                      // Same guard the link this replaced had: a dialog opened during an in-flight
                      // confirm must not fire discardSession() against an already-confirmed session.
                      disabled={confirming}
                    >
                      Cancel import
                    </Button>
                  )}
                </div>
              </div>
            </>
          )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Each dialog is gated to the step that owns it, restoring by construction what the two early
          `return <...SummaryScreen/>` statements used to guarantee for free: a discard dialog can
          never render over the summary screen, where answering it would fire discardSession()
          against a session the backend has already finalized.

          `disabled={confirming}` on the trigger links closes only ONE of the two orderings -- the
          user opening the dialog AFTER a confirm is already in flight. It does nothing about the
          reverse (dialog already open when the confirm starts), which ConfirmDialog's own lack of a
          focus trap leaves reachable by keyboard: its backdrop swallows mouse clicks, but Tab still
          walks the controls behind it. Gating the render is what actually closes both. */}
      {step === 'upload' && confirmDiscardId && (
        <ConfirmDialog
          title="Discard this unfinished import?"
          message="You can upload the statement again later."
          confirmLabel="Discard"
          danger
          onConfirm={() => {
            const id = confirmDiscardId;
            setConfirmDiscardId(null);
            void discardStagedSession(id, discardReason);
            setDiscardReason(null);
          }}
          onCancel={() => {
            setConfirmDiscardId(null);
            setDiscardReason(null);
          }}
        >
          <DiscardReasonPicker value={discardReason} onChange={setDiscardReason} />
        </ConfirmDialog>
      )}

      {step === 'review' && confirmDiscardReviewOpen && (
        <ConfirmDialog
          title="Discard this import and start over?"
          message="This clears everything parsed from this file. You can upload the statement again right after."
          confirmLabel="Discard"
          danger
          onConfirm={() => {
            setConfirmDiscardReviewOpen(false);
            void discardReviewSessionAndStartOver(discardReason);
            setDiscardReason(null);
          }}
          onCancel={() => {
            setConfirmDiscardReviewOpen(false);
            setDiscardReason(null);
          }}
        >
          <DiscardReasonPicker value={discardReason} onChange={setDiscardReason} />
        </ConfirmDialog>
      )}

      {step === 'review' && ownershipWarningOpen && (
        <ConfirmDialog
          title="Check the account holder's name"
          message={`The name on this statement ("${detectedAccount?.accountHolderName}") is different from your profile name ("${fullName}"). If this is your account, Fynora will save your name on it. If it belongs to someone else, keep the statement's name.`}
          confirmLabel="This is my account"
          secondaryLabel="Keep the statement's name"
          cancelLabel="Upload a different statement"
          onConfirm={() => {
            setOwnershipWarningOpen(false);
            setOwnershipWarningAcknowledged(true);
            setHolderIsMine(true);
            void confirmImport(true, true);
          }}
          onSecondary={() => {
            setOwnershipWarningOpen(false);
            setOwnershipWarningAcknowledged(true);
            void confirmImport(true);
          }}
          onCancel={() => {
            setOwnershipWarningOpen(false);
            startOver();
          }}
        />
      )}

      {infoModal && <ImportInfoModal kind={infoModal} onClose={() => setInfoModal(null)} />}
    </div>
  );
}

/** The "How we protect your data" / "How to download your statement" info dialog. Its own component
 *  (rather than inline in Import) so it can own useDialogA11y's Escape/focus-trap hooks. */
function ImportInfoModal({ kind, onClose }: { kind: 'security' | 'download'; onClose: () => void }) {
  const panelRef = useDialogA11y({ onClose });

  return (
    <>
      <div className="fixed inset-0 bg-black/40 z-30" onClick={onClose} />
      <div className="fixed inset-0 z-40 flex items-center justify-center p-4 pointer-events-none">
        <div ref={panelRef} role="dialog" aria-modal="true" aria-labelledby="import-info-title" tabIndex={-1} className="bg-card border border-border rounded-xl2 shadow-soft w-full max-w-sm p-5 pointer-events-auto">
          <div className="flex items-start justify-between gap-3 mb-3">
            <h3 id="import-info-title" className="font-semibold text-ink text-sm">
              {kind === 'security' ? 'How we protect your data' : 'How to download your statement'}
            </h3>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="text-muted hover:text-ink flex-shrink-0"
            >
              <X size={18} />
            </button>
          </div>
          {kind === 'security' ? (
            <p className="text-xs text-muted leading-relaxed">
              Every statement you upload is encrypted in transit and at rest. We use it only to extract your
              own transactions — it is never shown to other users or sold, and a password you enter for a
              protected PDF is used once to open the file and is never stored. If an import fails, our
              staff can open the file through a permissioned review queue, and each download is logged.
            </p>
          ) : (
            <div className="text-xs text-muted leading-relaxed space-y-1.5">
              <p>Most banks let you download statements directly from net banking:</p>
              <p>1. Log in to your bank's net banking or app</p>
              <p>2. Look for "Statements", "e-Statements", or "Account Statement"</p>
              <p>3. Choose a date range and download as PDF or CSV</p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
