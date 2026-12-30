import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo, ActivityIndicator, AppState, FlatList, Keyboard, KeyboardAvoidingView, Platform, Pressable,
  StyleSheet, Text, useWindowDimensions, View,
  type AppStateStatus, type ScrollViewInstance, type TextInstance, type ViewInstance,
} from 'react-native';
import { AppSwitch } from '../../components/AppSwitch';
import { AppAlert } from '../../lib/appAlert';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '../../components/Button';
import { QuickSortCta } from '../../components/QuickSortCta';
import { ImportMoneyInCard } from '../../components/inflow/ImportMoneyInCard';
import { AiSortCard } from '../../components/AiSortCard';
import { AnswerFirst, PassForImport } from '../../sealed-pass/PassImport';
import { InviteFriendCard } from '../../components/InviteFriendCard';
import { Card, SectionHeading } from '../../components/Card';
import { StatementHandlingPanel } from '../../components/StatementHandlingPanel';
import { SendFromComputerSheet, type StillWaiting } from '../../components/SendFromComputerSheet';
import { WaitingForComputerFile } from '../../components/WaitingForComputerFile';
import { ImportProgressCard } from '../../components/ImportProgressCard';
import { OptionPickerModal } from '../../components/OptionPickerModal';
import { UploadProgressPanel, type UploadPanelState } from '../../components/UploadProgressPanel';
import { StagedRowCard } from './StagedRowCard';
import { StatementFileHeading } from './StatementFileHeading';
import {
  accountsApi, categoriesApi, importApi, importJobsApi, inflowApi, invitePromptApi, passApi, sendCodesApi, statementImportsApi,
  type ActivationMoment, type InvitePromptCheck, type FreePlanLimitNotice, type ImportJobProgress, type PreviousImport, type RNFile, type StagingResult,
} from '../../api/endpoints';
import {
  ACCOUNT_LIMIT_REACHED, PDF_PASSWORD_INVALID, PDF_PASSWORD_REQUIRED, STATEMENT_PERIOD_TOO_LONG,
} from '../../api/errorCodes';
import {
  importFailureMessage,
  isStatementRefusal,
  isUnreadStatementLayout,
  UNREAD_LAYOUT_MESSAGE,
  UNREAD_LAYOUT_REVIEW_CONSENT,
  UNREAD_LAYOUT_REVIEW_MESSAGE,
  UNREAD_LAYOUT_TITLE,
} from '../../api/importFailureMessages';
import { apiErrorCode, apiErrorDetails, isCanceled, toUserMessage } from '../../lib/apiError';
import { reportTransportFailure, requestStartedAt } from '../../lib/monitoring';
import { fmtCurrency, fmtDate, fmtRelativeTime, toLocalDateString } from '../../lib/format';
import { qualifiesForMonths } from '../../lib/statementMonths';
import {
  categoryGuessCount, checkDuplicatesLabel, fileIntoCollapsed, importBarMessage, reviewLists, skipAllLabel,
} from '../../lib/importQuestions';
import { doneCountsLine, statementMonthOf } from '../../lib/importDone';
import { SkeletonBox, SkeletonGroup, SkeletonListRow } from '../../components/skeletons/Skeletons';
import { DoneChanges } from './DoneChanges';
import { FoldLine } from './FoldLine';
import { ImportBar } from './ImportBar';
import { AnsweredDuplicate, DuplicateQuestion } from './DuplicateQuestion';
import { ReadyPreview } from './ReadyPreview';
import { ReviewSummary } from './ReviewSummary';
import { YourStatements } from './YourStatements';
import { hapticError, hapticSelectionIfChanged, hapticSuccess } from '../../lib/haptics';
import { maybeAskForStoreReview } from '../../lib/storeReview';
import { invalidateFinancialData } from '../../lib/invalidateFinancialData';
import { newIdempotencyKey } from '../../lib/idempotencyKey';
import { expiresInLabel, hasExpired } from '../../lib/importSessionExpiry';
import { isHeld } from '../../lib/importJob';
import { isLikelyMatch } from '../../lib/holderNameMatcher';
import { useLargeFontScale } from '../../lib/useLargeFontScale';
import { useSingleFlight } from '../../lib/useSingleFlight';
import { scrollToReveal } from '../../lib/keepInView';
import { isPausedCold } from '../../lib/refreshingIndicator';
import {
  buildNewAccountPayload, buildRowPayload, initialAccountForm, initialCategories,
  type NewAccountForm,
} from '../../lib/importPayload';
import {
  applyDecisionToSimilar, beginReview, decide, EMPTY_REVIEW, isUnderReview, setIncluded, type RowReview,
} from '../../lib/importReview';
import { matchExistingAccount, sameBankAccounts } from '../../lib/accountMatch';
import {
  bankSourceOf, importBankHint, initialBankChoice, nameAfterBankChoice, type BankOption,
} from '../../lib/bankChoice';
import { BankField } from '../../components/BankField';
import { canConfirmImport } from '../../lib/importGate';
import { notKnown } from '../../lib/accountWords';
import { amountOwedToSend, isBalanceUnknown, readAmountOwed, shouldAskAmountOwed } from '../../lib/amountOwed';
import { AmountOwedQuestion } from './AmountOwedQuestion';
import { isUnsupportedStatementFile, pickStatement, type PickedStatement } from '../../lib/statementFile';
import { useAuth } from '../../context/AuthContext';
import { radius, spacing, useTheme } from '../../theme';
import type { AppTabParamList } from '../../navigation/types';
import type { DetectedAccountInfo, ImportSummary, ReimportResult, StagedRow, UnparseableRow, VerificationReport } from '../../types';
import { VerificationPanel } from '../../components/VerificationPanel';
import { flaggedRows } from '../../components/verificationFlags';
import { trackNavigation } from '../../lib/trackNavigation';
import { trackFunnel, type FunnelEvent } from '../../lib/trackFunnel';
import { WhatStoppedYou } from '../../components/activation/WhatStoppedYou';
import { GlassScreen } from '../../components/GlassScreen';
import { DiscardImportSheet } from '../../components/DiscardImportSheet';
import { TextInput } from '../../components/TextInput';
import type { DiscardReason } from '../../lib/discardReasons';
import { padForTabBar, useTabBarSpace } from '../../navigation/useTabBarSpace';
import { TabScrollView } from '../../navigation/TabScroll';

type Step = 'upload' | 'review' | 'summary';
type AccountChoice = 'existing' | 'new';

/** One line of the check step's list. `index` is a position in the statement's rows. */
type ReviewItem =
  | { key: string; kind: 'duplicate' | 'check' | 'ready'; index: number }
  | { key: string; kind: 'duplicatesHeading' | 'allAnswered' | 'checkHeading' | 'readyHeading' | 'readyPreview' };

function isInLatestMonth(
  limit: { latestMonthFrom?: string | null; latestMonthTo?: string | null } | null,
  date: string | null | undefined,
): boolean {
  const from = limit?.latestMonthFrom;
  const to = limit?.latestMonthTo;
  return !!date && !!from && !!to && date >= from && date <= to;
}

/** What was answered on a statement put down with "Finish later". */
interface SavedReview {
  /** The rows it was answered for, to tell whether the statement is still the same one. */
  rowsKey: string;
  review: RowReview;
  chosenCategory: string[];
  accountChoice: AccountChoice;
  selectedAccountId: string;
  accountForm: NewAccountForm;
  newAccountBank: BankOption | null;
  nameEdited: boolean;
  amountOwed: string;
  amountOwedSkipped: boolean;
  claimHolder: boolean;
}

/** Clean transactions always in view, and answered duplicates kept in view once all are answered. */
const PREVIEW_ROWS = 3;
const ANSWERED_FOLD_ABOVE = 5;

const PASSWORD_LABEL = 'Statement password';
const LOCKED_TITLE = 'This statement is locked';
const LOCKED_HINT =
  'Look in the email this statement came in. It is not your UPI PIN, card PIN or netbanking password.';

function passwordProblem(state: 'invalid' | 'empty'): string {
  return state === 'invalid'
    ? "That password didn't open this statement. Check it and try again."
    : 'Enter the password to open this statement.';
}

/** Sends an import-funnel moment unless this visit already sent it (Gate 2a spec §3: at most once per
 *  screen visit; the server collapses the rest to one row a day anyway). */
function trackFunnelOnce(sent: Set<FunnelEvent>, event: FunnelEvent) {
  if (sent.has(event)) return;
  sent.add(event);
  trackFunnel(event);
}

// How long the "Completed" checkmark stays on screen before the step actually advances -- same
// value and same reasoning as the web app's Import.tsx (UPLOAD_COMPLETE_DWELL_MS): long enough to
// register as a real confirmation, short enough not to feel like a delay.
export const UPLOAD_COMPLETE_DWELL_MS = 900;

// How long after a successful import the store-rating ask waits, so the "imported" summary is read
// before the rating sheet covers it.
export const STORE_REVIEW_DELAY_AFTER_IMPORT_MS = 1500;

/** How long the password of a held upload survives with the app in the background before it is
 *  forgotten (locked-statement plan, task 5): long enough to switch apps and come back, no longer.
 *  The same as web's HELD_PASSWORD_BACKGROUND_MS. */
export const HELD_PASSWORD_BACKGROUND_MS = 5 * 60 * 1000;

/** The invite card's answer for one import, or null when it cannot be read. Never rejects and never
 *  throws: it runs inside the import's success path, which must not turn into an error over it. */
function checkInvite(statementImportId: string): Promise<InvitePromptCheck | null> {
  try {
    return invitePromptApi.check([statementImportId]).catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

/**
 * iOS's first accessibility text size (AX1, about 1.65x). From here, both seen on the simulator at
 * the largest size: the pinned Import bar covered half the screen, so it sits at the end of the
 * list instead; and Review/Discard squeezed a waiting statement's name to nothing, so they go under
 * it. Up to XXXL (about 1.35x) both keep their standard layout.
 */
const ACCESSIBILITY_TEXT_FONT_SCALE = 1.6;

/**
 * "From your email". iOS: an attachment's Share sheet reaches the Share Extension. Android: Gmail's
 * PDF viewer offers no Share to Fynora (reported 2026-11-02), and Fynora is now listed under
 * "Open with" for a PDF/CSV (app.config.ts). Whether Gmail itself shows that list was not tested,
 * so the Android text also gives the route that was seen working on the emulator: save the file,
 * then open it from Files. Either way the password is typed into Fynora, not Gmail. Read at render
 * so a test can switch Platform.OS.
 */
function emailHint(): string {
  return Platform.OS === 'android'
    ? 'Open the email and tap the attachment, then choose Fynora. If it opens in Gmail instead, save it, then open it from Files and choose Fynora.'
    : 'Open the email, tap the PDF, then Share → Fynora.';
}

/** A statement covering more than one account, staged from the phone (Sid, 2026-11-17): kept, and
 *  finished on the website, which reviews composite statements. */
export const MULTI_ACCOUNT_ON_WEB =
  'This statement covers more than one account, which the phone app can’t import yet. We’ve kept it: open Fynora on the web and continue it from “Unfinished imports” within 48 hours.';

export function ImportScreen() {
  const c = useTheme();
  const tabBar = useTabBarSpace();
  const largeText = useLargeFontScale();
  const accessibilityText = useWindowDimensions().fontScale >= ACCESSIBILITY_TEXT_FONT_SCALE;
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const route = useRoute<RouteProp<AppTabParamList, 'Import'>>();
  const navigation = useNavigation<BottomTabNavigationProp<AppTabParamList>>();
  const resumeParam = route.params?.resume;
  const reimportParam = route.params?.reimport;
  const sharedFileParam = route.params?.sharedFile;
  const sharedFileErrorParam = route.params?.sharedFileError;
  const { fullName } = useAuth();

  const [step, setStep] = useState<Step>('upload');
  const [error, setError] = useState<string | null>(null);
  // Gate 2a spec §4.1: the "What stopped you?" question this screen is showing, if any -- REFUSED
  // beside a server refusal, NOT_CONFIRMED after a cancelled review. Cleared whenever a new attempt
  // starts (resetToUpload, a pick, a share), the same moments that clear the error.
  const [askMoment, setAskMoment] = useState<ActivationMoment | null>(null);
  // Gate 2b spec §7: the "My statement is on my computer" sheet.
  const [sendFromComputerOpen, setSendFromComputerOpen] = useState(false);
  // Idea B: "From your email" opens the share-sheet hint in place.
  const [emailHintOpen, setEmailHintOpen] = useState(false);
  // Idea B: Quick sort's waiting count on the done step, so "See Insights" leads when it is 0.
  // Null until Quick sort answers: the main-button spot waits rather than showing one button
  // and swapping it for another a moment later.
  const [quickSortCount, setQuickSortCount] = useState<number | null>(null);
  // A send code still unused after its sheet closed, watched by WaitingForComputerFile. `code` is
  // known only when this screen saw it; after a restart the server can say a code is waiting but
  // not what it was.
  const [waitingSend, setWaitingSend] = useState<Partial<StillWaiting> | null>(null);
  // Once per mount: the app may have been closed or killed while a code was out (Android ends
  // backgrounded apps freely), and the code still works on the computer. Pick the wait back up.
  const mounted = useRef(true);
  const pickUpWaitingSend = useCallback(() => {
    sendCodesApi.current()
      .then(({ state, codeId }) => {
        if (!mounted.current || state !== 'WAITING') return;
        setWaitingSend((now) => now ?? { id: codeId ?? undefined });
      })
      // Optional: with no answer, nothing is shown, as before.
      .catch(() => {});
  }, []);
  useEffect(() => {
    mounted.current = true;
    pickUpWaitingSend();
    return () => { mounted.current = false; };
  }, [pickUpWaitingSend]);

  // The import-funnel moments this visit has already sent. One visit is one stretch of the Import tab
  // being focused. A blur ends it there and then, so anything that happens before the next focus
  // event -- a file shared in while the tab was in the background, say -- already counts towards the
  // new visit. The tab mounts focused, and a listener added after mount can miss that first focus
  // event, so the mount itself opens the first visit; that focus event, if it does arrive, is then a
  // repeat the set absorbs.
  const funnelSent = useRef<Set<FunnelEvent>>(new Set());
  const funnelStep = useRef<Step>(step);
  useEffect(() => {
    trackFunnelOnce(funnelSent.current, 'IMPORT_SCREEN_OPENED');
    const offBlur = navigation.addListener('blur', () => {
      funnelSent.current = new Set();
    });
    const offFocus = navigation.addListener('focus', () => {
      trackFunnelOnce(funnelSent.current, 'IMPORT_SCREEN_OPENED');
      // Coming back to a review still on screen shows that review again.
      if (funnelStep.current === 'review') trackFunnelOnce(funnelSent.current, 'REVIEW_OPENED');
    });
    return () => {
      offBlur();
      offFocus();
    };
  }, [navigation]);
  // Every path into the review (a fresh upload, a watched queued job, a resumed import) ends in
  // setStep('review'), so watching the step covers them all.
  useEffect(() => {
    funnelStep.current = step;
    if (step === 'review') trackFunnelOnce(funnelSent.current, 'REVIEW_OPENED');
  }, [step]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  // True for a brief dwell after a stage call succeeds, before the step actually advances to
  // 'review' -- see celebrateThenAdvance below. Deliberately not derived from uploadProgress: it
  // needs to survive uploadProgress being reset back to null when the dwell ends, or the completed
  // panel would flash back to idle for one frame before 'review' renders.
  const [uploadCompleted, setUploadCompleted] = useState(false);
  const completionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (completionTimer.current) clearTimeout(completionTimer.current);
  }, []);
  const [confirming, setConfirming] = useState(false);
  const singleFlight = useSingleFlight();
  const [resumingId, setResumingId] = useState<string | null>(null);
  const [discardingId, setDiscardingId] = useState<string | null>(null);

  // Held here, not only by PassForImport: that card is off screen while a statement is being checked, and
  // a long check would outlast the cache. As it was before saving, which is what uses the pass.
  const { data: passes } = useQuery({ queryKey: ['passes-mine'], queryFn: () => passApi.mine() });
  const answersAPass = passes?.received?.used === false;
  // The unfinished-import list. The server has persisted every staged session since ADR-0002 --
  // rows, detected account and the original bytes -- and already exposes list/get/discard. Mobile
  // had all three wired in its API layer with no caller, so an interrupted review looked like total
  // loss when the work was actually sitting on the server the whole time.
  // `retry: false`: this is an optional recovery affordance, and a user with nothing unfinished
  // sees the same empty state either way -- it must never hold up the screen it sits on.
  const unfinishedQ = useQuery({
    queryKey: ['import-sessions'],
    queryFn: () => importApi.listSessions(),
    retry: false,
  });

  // Phase 4 (Medium-Tier Parity). Asked BEFORE upload, not discovered from it -- the queue is
  // opt-in per deployment, and a synchronous stage endpoint's multipart body is consumed before
  // the handler runs, so an upload sent to a deployment without the queue would cross the network
  // in full, come back 503, and have to cross it again on the synchronous path. Failing closed on
  // `retry: false` + a `false` fallback: if this can't be answered, the synchronous path (which
  // every deployment supports) is used instead -- an import that works slowly beats one that
  // doesn't start. Mirrors frontend/src/pages/Import.tsx's identical reasoning and fallback.
  const asyncAvailableQ = useQuery({
    queryKey: ['import-jobs-availability'],
    queryFn: () => importJobsApi.availability(),
    retry: false,
  });
  const asyncAvailable = asyncAvailableQ.data?.asyncImportAvailable ?? false;
  // Statement refresh, step 4: whether this deployment may keep a protected PDF's password. The
  // user's own yes is `savePassword`, off by default and reset after every upload.
  // `keepRefused`: the queue refused to keep a password this page was told it could keep (saving
  // was switched off after the page asked), so stop offering it rather than failing the same way again.
  const [keepRefused, setKeepRefused] = useState(false);
  const savePasswordOffered = asyncAvailable && asyncAvailableQ.data?.savePasswordAvailable === true && !keepRefused;
  const [savePassword, setSavePassword] = useState(false);
  // Set when the user asked to keep the password but the file turned out not to be locked, so
  // nothing was kept -- said out loud rather than letting them believe it was saved.
  const [passwordNotKept, setPasswordNotKept] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  // The password typed for an upload the accuracy check then held, kept in memory for that one job
  // only, so a locked statement can be given to our team with one tap (V379; owner's decision
  // 2026-12-15: ask right at the hold). Forgotten on every way out: used or declined (the panel),
  // another job on screen, leaving this screen, signing out (the screen unmounts), and 5 minutes in
  // the background. Never written anywhere. Web's Import page does the same.
  const [heldUploadPassword, setHeldUploadPassword] = useState<{ jobId: string; password: string } | null>(null);
  const rememberedPassword = heldUploadPassword && heldUploadPassword.jobId === jobId
    ? heldUploadPassword.password : null;
  // Another job on screen (or none): its password is of no use, so it goes at once. Adjusted while
  // rendering, as React advises for state that follows other state, not in an effect.
  if (heldUploadPassword && heldUploadPassword.jobId !== jobId) setHeldUploadPassword(null);
  const holdingPassword = heldUploadPassword !== null;
  useEffect(() => {
    if (!holdingPassword) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let leftAt: number | null = null;
    // Only a state that means "not in front" starts the clock: iOS reports 'unknown' before its
    // first change, which is not the background. The clock is the time the app left, checked on its
    // return, as AppLockGate does: iOS suspends JavaScript in the background, so a timer alone may
    // never fire there and would then be cancelled on return with the password still held. The
    // timer still forgets it on time wherever JavaScript keeps running.
    const onAppState = (state: AppStateStatus) => {
      if (state === 'background' || state === 'inactive') {
        // iOS often fires 'inactive' then 'background': the first step out starts the clock.
        leftAt ??= Date.now();
        timer ??= setTimeout(() => setHeldUploadPassword(null), HELD_PASSWORD_BACKGROUND_MS);
        return;
      }
      if (leftAt !== null && Date.now() - leftAt >= HELD_PASSWORD_BACKGROUND_MS) setHeldUploadPassword(null);
      leftAt = null;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    if (AppState.currentState) onAppState(AppState.currentState as AppStateStatus);
    const subscription = AppState.addEventListener('change', onAppState);
    return () => {
      subscription.remove();
      if (timer !== null) clearTimeout(timer);
    };
  }, [holdingPassword]);
  // Tabs stay mounted when the customer moves to another one, so leaving is a blur, not an unmount.
  useEffect(() => navigation.addListener('blur', () => setHeldUploadPassword(null)), [navigation]);

  /** A file sent from the computer arrived as this job, seen by the sheet or, after it closed, by
   *  WaitingForComputerFile. Followed exactly like a file picked here: the progress card, then the
   *  review. */
  function followSentFile(importJobId: string) {
    setSendFromComputerOpen(false);
    setWaitingSend(null);
    setError(null);
    setAskMoment(null);
    setJobId(importJobId);
    void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
  }

  // Phase 4 (Medium-Tier Parity). "Your recent failed imports" -- a document that never got far
  // enough to become an ImportSession (no header found, zero transactions, a scanned PDF) has had
  // no trace on mobile: importApi.listFailures() existed with zero UI callers on either client
  // (grepped web's own frontend/src/pages/Import.tsx before writing this -- its own retryState
  // banner has no caller wiring it either, so this isn't a port of a working web feature, just the
  // same unused endpoint web also never finished wiring). `retry: false`: optional context, must
  // never hold up the screen it sits on.
  const failuresQ = useQuery({
    queryKey: ['import-failures'],
    queryFn: () => importApi.listFailures(),
    retry: false,
  });
  const recentFailures = failuresQ.data ?? [];

  // Both lists are asked for again every time this tab comes into view. A tab stays mounted when the
  // user switches away, and a query re-asks on its own only when the app returns from the background,
  // so a statement that became ready while the app was open never appeared: a customer on 2026-11-09
  // was told their statement was ready, opened Import, and saw only an old failed attempt. A tapped
  // "Statement ready" notification lands here too (usePushNotificationNavigation), so it opens on a
  // fresh list. May repeat the mount's own first fetch once; both are small reads.
  useEffect(() => navigation.addListener('focus', () => {
    void queryClient.invalidateQueries({ queryKey: ['import-sessions'] });
    void queryClient.invalidateQueries({ queryKey: ['import-failures'] });
  }), [navigation, queryClient]);
  // Expired sessions are filtered client-side too, not just server-side: this list is fetched once,
  // so leaving the screen open is enough for a row to go stale, and offering a resume the server
  // would refuse is worse than not offering it.
  const unfinished = (unfinishedQ.data ?? []).filter((sess) => !hasExpired(sess.expiresAt));
  // The key for the CURRENT confirm attempt, minted once and deliberately reused across retries of
  // that same attempt. That is what makes a retry safe rather than duplicating: if the first
  // request never reached the server the key is unused and the retry proceeds; if it arrived and
  // committed, the server refuses the replay instead of importing a second copy; and if it arrived
  // and failed, its claim rolled back in the same transaction, so the retry proceeds too. Cleared
  // after a successful import and by resetToUpload, so a genuinely new re-import gets a new key --
  // re-importing the same statement again later is legitimate and must keep working.
  const attemptKey = useRef<string | null>(null);
  // The store-rating ask after a successful import waits a moment, so the person sees what landed
  // before the rating sheet covers it. Cleared if the screen goes away first.
  const storeReviewTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The ask still pending, if any. The check below awaits a request, so the timer alone cannot tell
  // whether the person moved on meanwhile; cancelling clears this and a stale check then stops.
  const storeReviewAsk = useRef<object | null>(null);
  function cancelStoreReviewAsk() {
    if (storeReviewTimer.current !== null) clearTimeout(storeReviewTimer.current);
    storeReviewTimer.current = null;
    storeReviewAsk.current = null;
  }
  useEffect(() => () => {
    if (storeReviewTimer.current !== null) clearTimeout(storeReviewTimer.current);
    storeReviewAsk.current = null;
  }, []);
  // The invite-a-friend card (InviteFriendCard) for the import on the done screen: the server's
  // answer, asked once per import. The rating ask reads the same answer, so the two never land on
  // one import: the invite takes the import it shows on, and the rating waits for a later one at least
  // a week after the card was shown (shownRecently). `inviteCheckFor` is the request for the
  // import on screen; a stale answer (after "Import another") is dropped.
  const [inviteCheck, setInviteCheck] = useState<InvitePromptCheck | null>(null);
  const inviteCheckFor = useRef<Promise<InvitePromptCheck | null> | null>(null);
  /**
   * Whether this import's done step asks what some payments were (ImportMoneyInCard). The rating
   * sheet is held then, so it never covers that question; the next import with nothing to ask can
   * ask instead. Same query key and request as the card, so this reuses its answer rather than
   * making a second call. When the list cannot be read it answers yes: missing one rating ask costs
   * less than covering the question. This depends only on what the import contains, never on how
   * the person feels about the app, so it is not review gating (see lib/storeReview.ts).
   */
  async function importAsksAboutMoneyIn(statementImportId: string | null | undefined): Promise<boolean> {
    if (!statementImportId) return false;
    try {
      const senders = await queryClient.fetchQuery({
        queryKey: ['unresolved-inflows-import', statementImportId],
        queryFn: () => inflowApi.unresolvedForImport(statementImportId),
        staleTime: 60_000,
      });
      return senders.length > 0;
    } catch {
      return true;
    }
  }
  // Phase 4 (Medium-Tier Parity). Whether the user has already clicked past a holder-name mismatch
  // warning for the CURRENT confirm attempt. A ref, not state, for the same reason web's Import.tsx
  // needs its own explicit "acknowledged now" override on confirmImport: the Alert.alert callback
  // that sets this and the one that re-calls confirmImport() run back-to-back, and a state update
  // isn't visible in that same closure yet. Reset alongside attemptKey wherever a new attempt
  // starts (resetToUpload, a new reimport arrival) -- an acknowledgment must not silently carry
  // over to a different statement.
  const ownershipAcknowledged = useRef(false);
  // "This is my account" on the same warning: the confirm asks the server to save the user's own
  // profile name as the account's holder. Reset wherever ownershipAcknowledged is.
  const holderIsMine = useRef(false);
  // The same answer when no holder name was read at all (so no warning to answer): a switch on the
  // review screen's account card. State, not a ref -- it renders. See holderClaimAvailable().
  const [claimHolder, setClaimHolder] = useState(false);
  // Aborts the in-flight staging upload. Held in a ref, not state: the Cancel button must reach the
  // CURRENT controller synchronously, and a re-render between press and abort would be enough to
  // send the signal to a stale one.
  const uploadAbort = useRef<AbortController | null>(null);
  // Counts resetToUpload, so an answer that lands after the person has moved on can tell.
  const resets = useRef(0);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [rows, setRows] = useState<StagedRow[]>([]);
  // Include flags and duplicate decisions as ONE value -- see lib/importReview.ts for why they
  // cannot be two pieces of state. Two arrays is the shape that let a row be unticked with the
  // question unasked.
  const [review, setReview] = useState<RowReview>(EMPTY_REVIEW);
  const [chosenCategory, setChosenCategory] = useState<string[]>([]);
  const [unparseableRows, setUnparseableRows] = useState<UnparseableRow[]>([]);
  const [detected, setDetected] = useState<DetectedAccountInfo | null>(null);
  const [verification, setVerification] = useState<VerificationReport | null>(null);
  // F-33: an earlier import of these exact bytes, shown as a notice on the review step. Never a gate.
  const [previousImport, setPreviousImport] = useState<PreviousImport | null>(null);
  // Gate 2b (spec §5.3): the session a reviewer released after an accuracy hold. The review then
  // says it was approved, as well as that nothing is saved until the user confirms.
  const [approvedAfterReview, setApprovedAfterReview] = useState(false);
  // The Free one-month limit this statement will be refused under at Import, told up front so the
  // person doesn't review every row first (FreePlanLimitNotice). Unlike the notice above it IS a
  // gate (canConfirmImport): the backend would refuse. `limitOverridden` is the way past it for
  // someone who has just upgraded -- the backend checks the plan again at Import either way.
  const [freePlanLimit, setFreePlanLimit] = useState<FreePlanLimitNotice | null>(null);
  const [limitOverridden, setLimitOverridden] = useState(false);
  // "Import only the latest month" (Sid, 2026-11-17): the Free customer chose to import just the
  // notice's month; rows outside it are unticked, and the server checks the same. Undo restores
  // what was ticked before.
  const [latestMonthOnly, setLatestMonthOnly] = useState(false);
  const [includedBeforeLatestMonth, setIncludedBeforeLatestMonth] = useState<boolean[] | null>(null);
  // The unfinished import whose discard sheet is open (with its optional reason), or null.
  const [discardTarget, setDiscardTarget] = useState<{ id: string; fileName: string } | null>(null);
  // The error message a "See plans" button belongs to: a Free-plan limit refusal at Import. Keyed
  // on the message rather than a separate flag, so any later error replacing it hides the button
  // without every setError call site having to remember to clear it.
  const [upgradeErrorMessage, setUpgradeErrorMessage] = useState<string | null>(null);

  const [accountChoice, setAccountChoice] = useState<AccountChoice>('new');
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [accountForm, setAccountForm] = useState<NewAccountForm>(initialAccountForm(null));
  // The new account's bank as shown (id and name); accountForm.bankId carries the id to confirm.
  // Null until the statement, its layout's profile, or the person names one (lib/bankChoice.ts).
  const [newAccountBank, setNewAccountBank] = useState<BankOption | null>(null);
  // Whether the person typed the account name themselves. Until they do, choosing a bank renames
  // the account after it (nameAfterBankChoice).
  const [nameEdited, setNameEdited] = useState(false);
  // "How much do you owe on this card today?" (lib/amountOwed.ts).
  const [amountOwed, setAmountOwed] = useState('');
  const [amountOwedSkipped, setAmountOwedSkipped] = useState(false);

  // Answers given on statements left unfinished, by session, so opening one again carries on where it
  // was left. In memory only: they last until the app is closed or the person signs out.
  const [savedReviews, setSavedReviews] = useState<Record<string, SavedReview>>({});

  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [categoryPickerFor, setCategoryPickerFor] = useState<number | null>(null);
  // Set only while reviewing a re-import (see the block below). Confirming one goes to a
  // different endpoint and cannot change the account, so this drives both. `password` is carried
  // through only for a protected PDF -- see ReimportParams's own doc comment on why it has to
  // survive past staging now, and StatementImportService.confirmReimport's for the incident that
  // made it necessary.
  const [reimport, setReimport] = useState<{ statementImportId: string; accountId: string; accountName: string; password?: string; onlyMonth?: ReimportResult['onlyMonth'] } | null>(null);
  // The nonce of the re-import already loaded into the review step; see the block below.
  const [consumedReimportNonce, setConsumedReimportNonce] = useState<number | null>(null);
  // A ref, not useState: nothing renders from this value, it exists purely to stop the effect
  // below from reprocessing the same arrival twice. react-hooks/set-state-in-effect correctly
  // flags calling a state setter for a value like this from inside an effect (it can be derived
  // during render instead) -- a ref is also simply the more accurate tool here, the same way
  // attemptKey/ownershipAcknowledged just above are refs rather than state for the same reason.
  const consumedSharedFileNonceRef = useRef<number | null>(null);
  const consumedResumeNonceRef = useRef<number | null>(null);
  // The followed job that failed or was cancelled, so nothing promises it will still be ready.
  const endedJob = useRef<string | null>(null);

  // A chosen PDF, held between picking and uploading so the optional password can be typed first,
  // and so a wrong password retries against the SAME file instead of sending the user back to the
  // document picker. CSV keeps its original pick-and-go behaviour -- there's nothing to unlock.
  const [pendingPdf, setPendingPdf] = useState<RNFile | null>(null);
  // A protected PDF that looked like a statement but could not be read, on the path that keeps
  // nothing: the offer to keep its password and send it through the queue, where an unread
  // statement is held for the team instead of failing with nobody seeing it. Belongs to the file
  // it was made for: picking another one, or none, withdraws it.
  const [reviewOfferFor, setReviewOfferFor] = useState<RNFile | null>(null);
  const reviewOffer = reviewOfferFor !== null && reviewOfferFor === pendingPdf;
  // The file being uploaded, named on screen until the review opens (pendingPdf is let go as soon as
  // the server has read it, and a CSV never waits at all).
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  // What a newly shared file took the place of, so the switch is never silent.
  const [arrivalNote, setArrivalNote] = useState<string | null>(null);
  const [pdfPassword, setPdfPassword] = useState('');
  // The show/hide toggle's own state -- the same control TextField renders for `secure`, inlined
  // here because this field keeps its own help line under the input where TextField reserves an
  // error slot. A bank's statement password has no confirmation field and no feedback other than
  // the upload failing, so being able to read it back before uploading matters more than on a
  // login form. Re-masked whenever the password itself is cleared.
  const [passwordRevealed, setPasswordRevealed] = useState(false);
  // What is wrong with the password in the box, or null when nothing is: the server refused it, or
  // the button was pressed with the box empty.
  const [passwordState, setPasswordState] = useState<'invalid' | 'empty' | null>(null);
  // The server said this file is locked, so its password is asked for. Not before: most people's
  // files have none, and an empty password box read as something they had to fill in. Stays set
  // while the file does, so a retry that fails for another reason keeps the box and what is in it.
  const [locked, setLocked] = useState(false);

  // Non-critical: the screen still works with empty lists, just with fewer prefilled defaults.
  //
  // `select`, not a `.then(map)` inside queryFn: ['categories'] is one cache entry shared with the
  // category picker, the Ledger, Reports and RecurringQuestion, which all read the full objects.
  // This used to store just the names under that key, so after a visit here those readers got
  // strings -- RecurringQuestion's `cat.name.toLowerCase()` threw "Cannot read property
  // 'toLowerCase' of undefined" (FYNORA-MOBILE-K) -- and the names were also persisted to disk
  // (categories is on the persisted allowlist) and restored on the next launch.
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () => categoriesApi.list(),
    select: (cs) => cs.map((x) => x.name),
  });
  const accountsQ = useQuery({
    queryKey: ['accounts'],
    queryFn: () => accountsApi.list(),
  });
  const existingAccounts = accountsQ.data ?? [];
  // Idea B: someone with a statement account sees "Your statements" instead of the first-statement lead.
  const hasStatementAccounts = existingAccounts.some(qualifiesForMonths);
  // An empty list and a list that failed to load are the same [] -- and here the difference
  // decides where a statement gets filed. With the list unavailable, matchExistingAccount finds
  // nothing, the flow silently defaults to "A new account" with the detected name prefilled, and
  // the "An existing account" chip is disabled, so there is no way back. Confirming then files the
  // statement into a DUPLICATE account and splits one real bank account's history in two. The chip
  // stays disabled (there is genuinely no list to choose from), but saying why is what turns a
  // silent wrong default into a decision the user can make.
  const accountsUnavailable = accountsQ.isError || isPausedCold(accountsQ);

  const includedCount = useMemo(() => review.included.filter(Boolean).length, [review.included]);
  // The rows the verification panel is talking about, marked on their own cards -- see
  // components/verificationFlags.ts for when a report can and cannot say where they are.
  const flagged = useMemo(() => flaggedRows(verification, rows.length), [verification, rows.length]);
  // The gate. Confirm stays disabled while the engine has asked a question nobody has answered --
  // the same rule the web app enforces, so a duplicate cannot be skipped by not looking at it.
  // Not asked about a row this import cannot include: with "only the latest month" chosen, the server
  // takes that month's rows alone, so an answer about any other row would mean nothing.
  const asked = useCallback(
    (index: number) => !latestMonthOnly || isInLatestMonth(freePlanLimit, rows[index]?.date),
    [latestMonthOnly, freePlanLimit, rows],
  );
  const outstanding = useMemo(
    () => rows.filter((row, i) => isUnderReview(row) && review.decisions[i] === 'unresolved' && asked(i)).length,
    [rows, review.decisions, asked]
  );
  // Per row, so the card can offer "apply to N identical rows" without each card scanning the whole
  // statement on every render. Counts OTHER rows still unresolved with the same description, which
  // is exactly the set applyDecisionToSimilar would reach.
  const similarUnresolved = useMemo(() => {
    const pending = new Map<string, number>();
    rows.forEach((row, i) => {
      if (isUnderReview(row) && review.decisions[i] === 'unresolved' && asked(i)) {
        pending.set(row.description, (pending.get(row.description) ?? 0) + 1);
      }
    });
    return rows.map((row, i) => {
      if (!isUnderReview(row)) return 0;
      const total = pending.get(row.description) ?? 0;
      // Subtract self when this row is itself still unresolved, so the count is always "others".
      return review.decisions[i] === 'unresolved' ? Math.max(total - 1, 0) : total;
    });
  }, [rows, review.decisions, asked]);

  // Idea B (spec 2026-11-02, Step 2). Marked rows the person said look right (kept on this phone
  // only, never sent), which of the lists are open in full, whether "File into" was opened by hand,
  // and the pinned bar's height (the list pads by it so the last row stays reachable).
  // All of it belongs to one statement: a new set of rows starts over.
  const [dismissedFlags, setDismissedFlags] = useState<ReadonlySet<number>>(() => new Set());
  const [showAllReady, setShowAllReady] = useState(false);
  const [showAllAnswered, setShowAllAnswered] = useState(false);
  const [fileIntoOpen, setFileIntoOpen] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const listRef = useRef<FlatList<ReviewItem>>(null);
  // Each open question's title, so a screen reader can be taken to it.
  const questionTitles = useRef(new Map<number, TextInstance>());
  // One too far down the list to be drawn yet: it is taken there as soon as it is.
  const awaitedTitle = useRef<number | null>(null);
  // Adjusted during render rather than in an effect (React's "adjusting state when a prop
  // changes"): a new set of rows is a new statement, so its view starts over before it paints.
  const [viewRows, setViewRows] = useState(rows);
  if (viewRows !== rows) {
    setViewRows(rows);
    setDismissedFlags(new Set());
    setShowAllReady(false);
    setShowAllAnswered(false);
    setFileIntoOpen(false);
  }

  /**
   * Arriving from "Re-import" on the Statement History screen: the rows were already staged there,
   * so this skips straight to review rather than asking for a file. The account is fixed to the one
   * the statement already belongs to, which is why there is no account choice to make.
   *
   * Adjusted during render rather than in an effect -- React's documented pattern for "reset state
   * when an input changes", and it avoids rendering the upload step for one frame before the
   * review step replaces it.
   *
   * Keyed on the nonce, not the statement id, so re-importing the SAME statement twice is still
   * seen as two separate arrivals. A tab's params outlive a visit, so without a key of some sort
   * this would re-enter the same re-import on every later tap of the Import tab.
   */
  if (reimportParam && reimportParam.nonce !== consumedReimportNonce) {
    keepUnfinishedReview();
    setConsumedReimportNonce(reimportParam.nonce);
    setReimport({
      statementImportId: reimportParam.statementImportId,
      accountId: reimportParam.accountId,
      accountName: reimportParam.accountName,
      password: reimportParam.password,
      onlyMonth: reimportParam.onlyMonth,
    });
    // A new re-import target is a new attempt, never a retry of whatever this screen was doing
    // before -- same reasoning as resetToUpload's identical line. Without this, a key kept after a
    // FAILED confirm of a different statement (this ref survives the round trip to History and
    // back, since the tab stays mounted) rides along into this one. claimReimportAttempt on the
    // backend looks the key up by (user, key) alone, with no statementImportId in the lookup, so it
    // reports this never-before-confirmed re-import as already confirmed -- and the mistaken 409
    // then keeps the stale key in place for every retry, since a failed confirm always keeps its
    // key for the attempt it belongs to.
    attemptKey.current = null;
    ownershipAcknowledged.current = false;
    holderIsMine.current = false;
    setClaimHolder(false);
    setSessionId(null);
    setRows(reimportParam.staging.rows);
    setReview(beginReview(reimportParam.staging.rows));
    setChosenCategory(initialCategories(reimportParam.staging.rows));
    setUnparseableRows(reimportParam.staging.unparseableRows);
    setDetected(reimportParam.staging.detectedAccount);
    setVerification(reimportParam.staging.verification ?? null);
    // What was said about the last statement is not true of this one. "Only the latest month" left on
    // hid this statement's other months, and their questions with them.
    setError(null);
    setPreviousImport(null);
    setApprovedAfterReview(false);
    setFreePlanLimit(null);
    setLimitOverridden(false);
    setLatestMonthOnly(false);
    setIncludedBeforeLatestMonth(null);
    // A re-import IS pinned to an existing account, so say so in the state rather than leaving
    // whatever the previous statement happened to select. confirmImport posts reimport.accountId
    // regardless (this pair is not what the request is built from), but the review screen's
    // re-import branch renders no account picker at all -- so a stale 'existing' with an empty
    // selectedAccountId would otherwise leave the Import button disabled by the account gate below
    // with no control on screen able to satisfy it. Mirrors frontend/src/pages/Import.tsx, which
    // sets the same pair on its own re-import entry for the same reason.
    setAccountChoice('existing');
    setSelectedAccountId(reimportParam.accountId);
    setStep('review');
  }

  // A request whose answer moves this screen on: an upload (and its "Completed" moment), a review being
  // opened, or an import being saved.
  const busyWithStatement = uploadProgress !== null || uploadCompleted || confirming || resumingId !== null;

  /**
   * Arriving via Android's share sheet -- see useShareIntentDeepLink's own doc comment. Unlike
   * reimportParam above (a plain state assignment, safe to run twice under React StrictMode's
   * dev-mode double-invoke of render-phase code), applying a shared file can immediately call
   * upload() -- a real network request -- so this runs in an effect keyed on the nonce rather than
   * during render, to avoid firing two uploads for one arrival.
   */
  useEffect(() => {
    if (sharedFileParam && sharedFileParam.nonce !== consumedSharedFileNonceRef.current) {
      consumedSharedFileNonceRef.current = sharedFileParam.nonce;
      if (busyWithStatement) {
        // Taking the new file would cancel this one, or have its review open over the new file a
        // moment later. There is one slot, so the person is asked to share it again.
        AppAlert.alert(
          "That file wasn't added",
          `Fynora is still working on another statement. When it's done, share ${sharedFileParam.file.name} again.`,
        );
        return;
      }
      resetToUpload({ note: whatAShareReplaces(sharedFileParam.file.name) });
      void applyPicked({ file: sharedFileParam.file, format: sharedFileParam.format });
    } else if (sharedFileErrorParam && sharedFileErrorParam.nonce !== consumedSharedFileNonceRef.current) {
      consumedSharedFileNonceRef.current = sharedFileErrorParam.nonce;
      // The share sheet refuses only a file of the wrong type, so a file was chosen (spec §3).
      trackFunnelOnce(funnelSent.current, 'FILE_CHOSEN');
      // Nothing arrived to take their place, so a waiting file, a statement being read and a review
      // all stay as they are.
      if (busyWithStatement || pendingPdf || jobId || step === 'review') {
        AppAlert.alert("That file wasn't added", sharedFileErrorParam.message);
        return;
      }
      resetToUpload({ message: sharedFileErrorParam.message });
    }
    // resetToUpload/applyPicked close over this render's state and are redefined every render --
    // same exclusion usePushNotificationNavigation's own onNotificationOpenedApp effect uses for
    // messaging, for the same reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sharedFileParam, sharedFileErrorParam]);

  /**
   * Sent here to finish a check (the dashboard's first-statement card), as "Review" in "Ready to review"
   * does. Once for each arrival, and only once the accounts are known or cannot be: they decide which
   * account the statement is offered to.
   */
  const accountsAnswered = !accountsQ.isPending || accountsUnavailable;
  useEffect(() => {
    if (!resumeParam || !accountsAnswered || resumeParam.nonce === consumedResumeNonceRef.current) return;
    consumedResumeNonceRef.current = resumeParam.nonce;
    const id = resumeParam.sessionId;
    // This very statement is open, about to open, or just imported: what was answered in it stays.
    if (id === resumingId || (id === sessionId && (step !== 'upload' || uploadCompleted))) return;
    if (busyWithStatement) {
      AppAlert.alert("That statement wasn't opened", "Fynora is still working on another statement. When it's done, open this one again.");
      return;
    }
    if (step !== 'upload') resetToUpload();
    // A followed upload that finishes now must not open over this one.
    resets.current += 1;
    void resumeSession(id);
    // Keyed on the arrival alone, as the shared file above is, and for the same reason.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resumeParam, accountsAnswered]);

  // A re-import opened from History while an upload was running, or a review was being opened: the
  // answer must not put that statement's rows into the re-import, which would import them there.
  useEffect(() => {
    if (consumedReimportNonce === null) return;
    resets.current += 1;
    uploadAbort.current?.abort();
  }, [consumedReimportNonce]);

  /** The other months back as they were before "only the latest month". The month's own rows keep what
   *  was chosen for them since, or a duplicate answered "Different, import" would be left out without
   *  a word. */
  function withOtherMonthsBack(prev: RowReview): RowReview {
    const before = includedBeforeLatestMonth;
    if (!before) return prev;
    return {
      ...prev,
      included: prev.included.map((v, i) => (isInLatestMonth(freePlanLimit, rows[i]?.date) ? v : before[i] ?? v)),
    };
  }

  /** What the person was in the middle of when a file was shared in, and where to find it now. */
  function whatAShareReplaces(newName: string): string | null {
    if (pendingPdf && pendingPdf.name !== newName) return `This replaced ${pendingPdf.name}, which wasn't imported.`;
    if (step === 'review' && reimport) return 'The re-import you were checking was closed. Nothing was changed.';
    if (step === 'review' && sessionId) {
      return 'The statement you were checking is saved. Find it in "Ready to review".';
    }
    if (step === 'upload' && jobId && endedJob.current !== jobId) {
      return 'Fynora is still working on the statement you sent before. Find it in "Ready to review" once it\'s ready.';
    }
    return null;
  }

  /** Called as a review is left, before its state is cleared. */
  function keepUnfinishedReview() {
    if (step !== 'review' || reimport || !sessionId) return;
    const id = sessionId;
    const saved: SavedReview = {
      rowsKey: JSON.stringify(rows),
      review: latestMonthOnly ? withOtherMonthsBack(review) : review,
      chosenCategory, accountChoice, selectedAccountId, accountForm, newAccountBank, nameEdited,
      amountOwed, amountOwedSkipped, claimHolder,
    };
    setSavedReviews((prev) => ({ ...prev, [id]: saved }));
  }

  /** After hydrateReviewFrom, for a statement opened again: puts back what was answered before. */
  function restoreSavedReview(id: string, staged: StagedRow[]) {
    const saved = savedReviews[id];
    if (!saved || saved.rowsKey !== JSON.stringify(staged)) return;
    setReview(saved.review);
    setChosenCategory(saved.chosenCategory);
    // The account may have been deleted since; then the statement's own match stands.
    if (saved.accountChoice === 'existing' && saved.selectedAccountId
      && !existingAccounts.some((a) => a.id === saved.selectedAccountId)) return;
    setAccountChoice(saved.accountChoice);
    setSelectedAccountId(saved.selectedAccountId);
    setAccountForm(saved.accountForm);
    setNewAccountBank(saved.newAccountBank);
    setNameEdited(saved.nameEdited);
    setAmountOwed(saved.amountOwed);
    setAmountOwedSkipped(saved.amountOwedSkipped);
    setClaimHolder(saved.claimHolder);
  }

  /** `arrival` is given when a shared file is taking over the screen. `note`: what it took the place
   *  of. `message`: what to tell the person on the cleared screen. */
  function resetToUpload(arrival?: { note?: string | null; message?: string | null }) {
    keepUnfinishedReview();
    // A file left waiting while another statement was reviewed is still wanted when that review is over.
    const stillWaiting = !arrival && step !== 'upload' && pendingPdf !== null;
    // A review left behind is offered again in "Ready to review".
    void unfinishedQ.refetch();
    // A file shared in while one of the upload step's sheets is open must not land underneath it.
    setDiscardTarget(null);
    if (sendFromComputerOpen) {
      setSendFromComputerOpen(false);
      // The sheet reports its unused code only when the person closes it, so ask the server.
      pickUpWaitingSend();
    }
    // "Import another" pressed before the rating ask fired: the person has moved on (and may be
    // about to open the file picker), so the ask is dropped rather than landing on top of that.
    cancelStoreReviewAsk();
    inviteCheckFor.current = null;
    setInviteCheck(null);
    setStep('upload');
    // The next import's done step asks Quick sort again.
    setQuickSortCount(null);
    setError(arrival?.message ?? null);
    setAskMoment(null);
    // A new import is a new attempt, never a retry of the last one.
    attemptKey.current = null;
    ownershipAcknowledged.current = false;
    holderIsMine.current = false;
    setClaimHolder(false);
    // Cancels whatever this screen was doing before -- unlike the two setters around it, this one
    // actually has a side effect to undo. Without the abort() call, a reset that lands while a
    // request is still in flight (e.g. an AsyncStorage-recovered shared statement racing a live
    // one arriving moments later) leaves that request running in the background; if it resolves
    // after whatever reset() to, its own .then() callback still fires and silently overwrites the
    // screen with the wrong statement's staged rows.
    uploadAbort.current?.abort();
    uploadAbort.current = null;
    setUploadProgress(null);
    setJobId(null);
    setSessionId(null);
    setRows([]);
    setReview(EMPTY_REVIEW);
    setChosenCategory([]);
    setUnparseableRows([]);
    setDetected(null);
    setVerification(null);
    setPreviousImport(null);
    setApprovedAfterReview(false);
    setFreePlanLimit(null);
    setLimitOverridden(false);
    setLatestMonthOnly(false);
    setSummary(null);
    setAccountForm(initialAccountForm(null));
    setNewAccountBank(null);
    setNameEdited(false);
    setAmountOwed('');
    setAmountOwedSkipped(false);
    // Cleared here as well as being set explicitly on every successful upload: leaving the
    // previous statement's account selected is how a stale choice survives into the next import,
    // and "Import another" runs this between two imports that may well belong to different
    // accounts. upload() always overwrites both, so this is defence in depth rather than the
    // primary guard -- but the primary guard only runs once staging has SUCCEEDED, and an upload
    // that fails or is cancelled returns the user to this screen with the old pair still set.
    setAccountChoice('new');
    setSelectedAccountId('');
    if (!stillWaiting) {
      setPendingPdf(null);
      setPdfPassword('');
      setPasswordRevealed(false);
      setLocked(false);
      setPasswordState(null);
      // Per file, never carried to the next one: it is the person's yes to keeping THIS file's password.
      setSavePassword(false);
    }
    setArrivalNote(arrival?.note ?? null);
    setUploadingName(null);
    resets.current += 1;
    setReimport(null);
  }

  /**
   * Shared between a manual "Choose a file" pick and a file arriving via Android's share sheet --
   * both produce the same PickedStatement shape, so both take the same next step. A CSV goes
   * straight up, as it always has. A PDF waits for one tap, so a file shared in from another
   * app is never sent before the person has seen what arrived. Its password is asked for only once
   * the server says the file is locked.
   */
  async function applyPicked(picked: PickedStatement) {
    // Both the picker and the share sheet arrive here (spec §3: a file chosen, before any upload).
    trackFunnelOnce(funnelSent.current, 'FILE_CHOSEN');
    setAskMoment(null);
    if (picked.format === 'PDF') {
      setPendingPdf(picked.file);
      setPdfPassword('');
      setPasswordRevealed(false);
      setLocked(false);
      setPasswordState(null);
      setSavePassword(false);
      return;
    }
    await upload(picked.file, false, undefined);
  }

  async function handlePick() {
    setError(null);
    setAskMoment(null);
    let picked;
    try {
      picked = await pickStatement();
    } catch (e) {
      // A file of the wrong type was still chosen, and the funnel counts it (spec §3); a picker
      // that failed on its own was not.
      if (isUnsupportedStatementFile(e)) trackFunnelOnce(funnelSent.current, 'FILE_CHOSEN');
      setError(e instanceof Error ? e.message : "We couldn't read that file. Please try again.");
      return;
    }
    // A dismissed picker is not an error and must not show one.
    if (!picked) return;
    // The note belongs to a shared file, not to this one.
    setArrivalNote(null);
    await applyPicked(picked);
  }

  /**
   * Everything a staged document contributes to the review step, in one place.
   *
   * Extracted because resume needs byte-for-byte the same hydration a fresh upload does -- the
   * server returns the identical `staging` shape from GET /import/sessions/{id} as it does from
   * stage. Two copies of this would drift, and the half that drifts is the one nobody tests: a
   * resumed import quietly losing its detected account, or defaulting to a different one, files
   * someone's transactions against the wrong balance.
   */
  function hydrateReviewFrom(staging: StagingResult) {
    // These rows are a new import. Left set, a re-import opened meanwhile would take them as its own
    // and import them into its account.
    setReimport(null);
    setRows(staging.rows);
    setReview(beginReview(staging.rows));
    setChosenCategory(initialCategories(staging.rows));
    setUnparseableRows(staging.unparseableRows);
    setDetected(staging.detectedAccount);
    setVerification(staging.verification ?? null);
    setAccountForm(initialAccountForm(staging.detectedAccount, staging.rows));
    setNewAccountBank(initialBankChoice(staging.detectedAccount));
    setNameEdited(false);
    setAmountOwed('');
    setAmountOwedSkipped(false);

    // Default to filing into the existing account this statement's own signals actually point
    // at -- same bank, same account number -- rather than blindly picking the first account in
    // the list. See matchExistingAccount's own comment for the bug this replaced and why
    // anything short of a real match deliberately falls back to "create a new account" (a
    // visible, deletable mistake) rather than guessing at an existing one (a silent, wrong
    // balance).
    //
    // selectedAccountId is cleared, not left alone, when there is no match. Before this change
    // the 'new' branch was only reachable with zero existing accounts, so a stale id could
    // never coexist with a populated account list; now it can, and leaving it set would render
    // the previous import's account as the highlighted, apparently-considered choice the moment
    // the user tapped "An existing account".
    const matched = matchExistingAccount(staging.detectedAccount, existingAccounts);
    setAccountChoice(matched ? 'existing' : 'new');
    setSelectedAccountId(matched ? matched.id : '');
  }

  /** Reopen an unfinished import at the review step, exactly where it was staged. */
  async function resumeSession(id: string) {
    setError(null);
    setResumingId(id);
    const startedAt = requestStartedAt();
    try {
      const res = await importApi.getSession(id);
      // A statement covering more than one account comes back with no single-account rows; the
      // list offers no Review for one, but should one arrive here, say where to finish it.
      if (!res.staging) {
        setError(MULTI_ACCOUNT_ON_WEB);
        return;
      }
      setSessionId(res.sessionId);
      setApprovedAfterReview(res.approvedAfterReview === true);
      setPreviousImport(res.previousImport ?? null);
      setFreePlanLimit(res.freePlanLimit ?? null);
      setLimitOverridden(false);
      setLatestMonthOnly(false);
      hydrateReviewFrom(res.staging);
      restoreSavedReview(res.sessionId, res.staging.rows);
      setStep('review');
    } catch (e) {
      reportTransportFailure(e, 'import:resume-session', startedAt);
      // The most likely failure is that it expired or was confirmed elsewhere between the list
      // being fetched and this tap, so refresh the list rather than leaving a row that cannot work.
      setError(toUserMessage(e, "We couldn't reopen that import — it may have expired."));
      void unfinishedQ.refetch();
    } finally {
      setResumingId(null);
    }
  }

  function confirmDiscardSession(sess: { id: string; fileName: string }) {
    setDiscardTarget({ id: sess.id, fileName: sess.fileName });
  }

  async function discardUnfinished(id: string, reason: DiscardReason | null = null) {
    setError(null);
    setDiscardingId(id);
    const startedAt = requestStartedAt();
    try {
      await importApi.discardSession(id, reason, true);
      hapticSuccess();
      await unfinishedQ.refetch();
    } catch (e) {
      hapticError();
      reportTransportFailure(e, 'import:discard-unfinished', startedAt);
      setError(toUserMessage(e, "We couldn't discard that import. Please try again."));
    } finally {
      setDiscardingId(null);
    }
  }

  // Holds the panel on 'completed' for UPLOAD_COMPLETE_DWELL_MS before running `advance` (a
  // setStep call) -- the pause that makes the checkmark a real, noticeable state rather than a
  // single frame between "100%" and the review screen. uploadProgress is reset here, not in
  // upload()'s finally, so the panel doesn't fall back to 'idle' for a frame while `uploadCompleted`
  // is still true (see that state's own doc comment).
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
      advance();
    }, UPLOAD_COMPLETE_DWELL_MS);
  }

  /** The job settled with rows to review -- fetch and hydrate the same way an unfinished session
   *  resumes, since GET /import/sessions/{id} is the identical endpoint either way. */
  async function onJobReady(sessionId: string) {
    const startedAt = requestStartedAt();
    const at = resets.current;
    try {
      const res = await importApi.getSession(sessionId);
      // Another file was shared in meanwhile. This statement stays in "Ready to review".
      if (at !== resets.current) {
        void unfinishedQ.refetch();
        return;
      }
      // A multi-account PDF can complete through the queue too (ImportJobWorker stages it the
      // same way stagePdf does) -- but mobile has no section-review UI at all (see upload()'s own
      // guard on the synchronous path), and getSession's `staging` is absent for exactly that case
      // (mirrors PdfStagingSessionResult.staging being null when multiAccount is true). Applying
      // the same exclusion here rather than crashing hydrateReviewFrom on an undefined staging.
      if (!res.staging) {
        // Kept, not deleted: the website reviews it from "Continue a previous import".
        setJobId(null);
        setError(MULTI_ACCOUNT_ON_WEB);
        void unfinishedQ.refetch();
        return;
      }
      setSessionId(res.sessionId);
      setApprovedAfterReview(res.approvedAfterReview === true);
      setPreviousImport(res.previousImport ?? null);
      setFreePlanLimit(res.freePlanLimit ?? null);
      setLimitOverridden(false);
      setLatestMonthOnly(false);
      hydrateReviewFrom(res.staging);
      setJobId(null);
      setStep('review');
    } catch (e) {
      reportTransportFailure(e, 'import:job-ready', startedAt);
      if (at !== resets.current) return;
      setJobId(null);
      setError(toUserMessage(e, "Your statement was read, but we couldn't open its review. Open it from your unfinished imports."));
    }
  }

  /** The job ended with nothing to review. Cancelling is the user's own decision and needs no
   *  explanation, so that path returns straight to the dropzone. A FAILED job does NOT reset here
   *  -- ImportProgressCard is showing the curated reason, and resetting would unmount it before
   *  anyone could read it; its own "Choose a different file" link is what gets back to the
   *  dropzone. A held job doesn't reset either, for the identical reason: it's still showing the
   *  "running additional checks" message. */
  function onJobGaveUp(job: ImportJobProgress) {
    if (!isHeld(job)) endedJob.current = jobId;
    if (job.status !== 'FAILED' && !isHeld(job)) {
      setJobId(null);
      setUploadProgress(null);
    }
  }

  // `mayKeep` is false only on the one retry below, after the server refused to keep a password.
  // `keepAnyway` is the review offer's own button: the user's yes to keeping it, given there.
  async function upload(file: RNFile, isPdf: boolean, password: string | undefined, mayKeep = true,
                        keepAnyway = false) {
    // Two taps in one frame both reach here before the button is gone; only the first may upload.
    if (uploadAbort.current) return;
    Keyboard.dismiss();
    setUploadingName(file.name);
    setError(null);
    setReviewOfferFor(null);
    // This attempt gives its own answer; the last one's must not be read as this one's.
    setPasswordState(null);
    setUploadProgress(0);
    const at = resets.current;

    // The queue, when this deployment has one and the file does not need a password -- or when the
    // user chose to let Fynora keep the password (statement refresh, step 4), which lets the worker
    // open the file later. Otherwise a password goes to the synchronous path, which uses it once and
    // keeps nothing: the job would carry no password, and the worker would have nobody to ask.
    const keepPassword = mayKeep && !!password && (savePassword || keepAnyway) && savePasswordOffered;
    if (asyncAvailable && (!password || keepPassword)) {
      let retryWithoutKeeping = false;
      const startedAt = requestStartedAt();
      try {
        const controller = new AbortController();
        uploadAbort.current = controller;
        const accepted = await importJobsApi.submit(file, setUploadProgress, controller.signal,
          keepPassword ? { password: password! } : undefined);
        if (at !== resets.current) return;
        setSavePassword(false);
        setPendingPdf(null);
        setPdfPassword('');
    setPasswordRevealed(false);
        setLocked(false);
        setPasswordState(null);
        setPasswordNotKept(keepPassword && accepted.passwordSaved === false);
        setJobId(accepted.jobId);
      } catch (e) {
        // Cancel checked first, same reasoning as the synchronous branch below: a cancelled
        // request has no response, so isCanceled must run before anything treats it as a failure.
        if (!isCanceled(e) && at === resets.current) {
          reportTransportFailure(e, 'import:upload-async', startedAt);
          const code = apiErrorCode(e);
          if (keepPassword && code === PDF_PASSWORD_REQUIRED) {
            // The queue would not keep the password -- saving was switched off after this screen
            // asked. Send the file once on the path that keeps nothing: the user already gave it.
            setKeepRefused(true);
            setSavePassword(false);
            retryWithoutKeeping = true;
          } else if (code === PDF_PASSWORD_REQUIRED || code === PDF_PASSWORD_INVALID) {
            // The queue refuses a protected PDF at upload (it has no password to try later), with
            // the same code the synchronous path returns. Answered the same way: not an error, the
            // file is fine, so the password field opens on this same file.
            setLocked(true);
            setPasswordState(code === PDF_PASSWORD_INVALID ? 'invalid' : null);
            setPendingPdf(file);
          } else {
            setError(importFailureMessage(apiErrorCode(e)) ?? toUserMessage(e, "We couldn't read that statement. Please try again."));
            // A refusal only when the server refused the statement, never a crash, a rate limit,
            // sign-in or a network failure.
            if (isStatementRefusal(apiErrorCode(e))) setAskMoment('REFUSED');
          }
        }
      } finally {
        uploadAbort.current = null;
        // Unconditional, unlike the synchronous branch's holdForCompletion-gated reset below --
        // there is no completion dwell here, since jobId taking over the render is itself the
        // visible transition. Reached on every path out of this branch (success, cancel, error),
        // so the progress bar never freezes showing a stale percentage.
        setUploadProgress(null);
      }
      // After the finally, so this attempt's own reset has run and cannot land in the middle of the retry.
      if (retryWithoutKeeping) await upload(file, isPdf, password, false);
      return;
    }

    // Set once the stage call succeeds, so the finally block below skips its usual reset and
    // leaves uploadProgress/uploadCompleted for celebrateThenAdvance to clear itself.
    let holdForCompletion = false;
    const controller = new AbortController();
    uploadAbort.current = controller;
    const startedAt = requestStartedAt();
    try {
      const res = isPdf
        ? await importApi.stagePdf(file, setUploadProgress, password, controller.signal)
        : await importApi.stageCsv(file, setUploadProgress, controller.signal);
      if (at !== resets.current) return;

      if (res.heldForReviewJobId) {
        // The accuracy check held this statement, as the queue would have: its rows wait for a
        // reviewer, so there is nothing to review here. Follow the held job exactly as a queued
        // upload is followed -- ImportProgressCard shows the same "running additional checks"
        // state, and the review once a reviewer approves it.
        setPendingPdf(null);
        setPdfPassword('');
        setPasswordRevealed(false);
        setLocked(false);
        setPasswordState(null);
        setSavePassword(false);
        setHeldUploadPassword(password ? { jobId: res.heldForReviewJobId, password } : null);
        setJobId(res.heldForReviewJobId);
        return;
      }

      setSessionId(res.sessionId);
      setApprovedAfterReview(false);
      setPreviousImport(res.previousImport ?? null);
      setFreePlanLimit(res.freePlanLimit ?? null);
      setLimitOverridden(false);
      setLatestMonthOnly(false);
      // The document opened, so the password has done its whole job -- drop it and the file.
      setPendingPdf(null);
      setPdfPassword('');
    setPasswordRevealed(false);
        setLocked(false);
      setPasswordState(null);
      setSavePassword(false);

      // A single PDF can describe more than one account (a composite statement bundling savings
      // and a credit card). Reviewing those means assigning each section to a different account,
      // and getting it wrong files someone's transactions against the wrong balance -- so this
      // says so plainly rather than guessing or silently importing only the first section.
      if ('multiAccount' in res && res.multiAccount) {
        // Kept, not deleted: the website reviews it from "Continue a previous import".
        setError(MULTI_ACCOUNT_ON_WEB);
        setUploadProgress(null);
        void unfinishedQ.refetch();
        return;
      }

      const staging = (res as { staging: NonNullable<typeof res.staging> }).staging;
      hydrateReviewFrom(staging);
      holdForCompletion = true;
      celebrateThenAdvance(() => setStep('review'));
    } catch (e) {
      // A cancel is the user getting what they asked for, not a failure -- no error banner. Checked
      // before everything else because a cancelled request otherwise reads as a network error
      // (no response, see isCanceled's own comment) and would print "We couldn't read that statement."
      if (isCanceled(e) || at !== resets.current) return;
      reportTransportFailure(e, 'import:upload-sync', startedAt);
      const code = apiErrorCode(e);
      if (code === PDF_PASSWORD_REQUIRED || code === PDF_PASSWORD_INVALID) {
        // Not a read failure and not shown as one -- the file is fine, it just hasn't been opened
        // yet. The card stays put with this same file so the retry is one field and one tap.
        setLocked(true);
        setPasswordState(code === PDF_PASSWORD_INVALID ? 'invalid' : null);
        setPendingPdf(file);
      } else if (isUnreadStatementLayout(code, apiErrorDetails(e))) {
        // A statement we could not read is ours to fix, not the user's file to re-check. With a
        // password this path keeps nothing, so nobody would see it: offer to keep the password
        // and send it through the queue, which holds it for review. Where that cannot be offered,
        // still say what happened rather than "double-check this is your statement".
        if (isPdf && password && savePasswordOffered) setReviewOfferFor(file);
        else {
          setError(UNREAD_LAYOUT_MESSAGE);
          setAskMoment('REFUSED');
        }
      } else {
        setError(importFailureMessage(apiErrorCode(e)) ?? toUserMessage(e, "We couldn't read that statement. Please try again."));
        if (isStatementRefusal(apiErrorCode(e))) setAskMoment('REFUSED');
      }
    } finally {
      uploadAbort.current = null;
      if (!holdForCompletion) setUploadProgress(null);
    }
  }

  /** Abort an in-flight staging upload. Safe to call when nothing is in flight. */
  function cancelUpload() {
    uploadAbort.current?.abort();
  }

  /**
   * Phase 4 (Medium-Tier Parity). docs/proposals/account-ownership-intelligence-proposal.md §3.1
   * point 1: the extracted holder name is untrusted input, not ground truth -- this is why a
   * mismatch only ever opens a non-blocking confirmation here, never blocks confirmImport()
   * outright. Compared against the logged-in user's OWN profile name, not the selected account's
   * stored holder name (that field is often absent for a manually-added account, and isn't what
   * this check is about) -- mirrors frontend/src/pages/Import.tsx's own ownershipNameMismatch().
   */
  function ownershipNameMismatch(): boolean {
    const holder = detected?.accountHolderName;
    if (!holder) return false;
    // fullName is genuinely nullable (Apple Sign-In only supplies it on the first authorization).
    // Nothing on the profile side to compare against means nothing to warn about -- without this
    // guard, a user with no profile name would see this warning on every single import.
    if (!fullName) return false;
    return !isLikelyMatch(holder, fullName);
  }

  // "This is my account" with no name read from the statement: offered only when there is a
  // profile name to save, and never over a holder the chosen existing account already has.
  function holderClaimAvailable(): boolean {
    if (reimport || detected?.accountHolderName || !fullName) return false;
    if (accountChoice !== 'existing') return true;
    return !existingAccounts.find((a) => a.id === selectedAccountId)?.accountHolderName;
  }

  function confirmOwnershipMismatch() {
    AppAlert.alert(
      "Check the account holder's name",
      `The name on this statement ("${detected?.accountHolderName}") is different from your ` +
        `profile name ("${fullName}"). If this is your account, Fynora will save your name on it. ` +
        "If it belongs to someone else, keep the statement's name.",
      [
        { text: 'Upload a different statement', style: 'cancel', onPress: () => resetToUpload() },
        {
          text: "Keep the statement's name",
          onPress: () => { ownershipAcknowledged.current = true; void confirmImport(); },
        },
        {
          text: 'This is my account',
          onPress: () => {
            ownershipAcknowledged.current = true;
            holderIsMine.current = true;
            void confirmImport();
          },
        },
      ]
    );
  }

  async function confirmImport() {
    if (!reimport && !sessionId) return;
    if (!ownershipAcknowledged.current && ownershipNameMismatch()) {
      confirmOwnershipMismatch();
      return;
    }
    // useSingleFlight, not just the `confirming` flag: that flag is STATE, so two presses
    // dispatched in the same frame both read `confirming === false` and both fire. A ref closes
    // that window synchronously. It is the client half of the fix -- the server half
    // (V133/claimReimportAttempt) is what covers the paths no client-side guard can reach: a
    // retried request whose response was lost, or a second device.
    await singleFlight(async () => {
      await runConfirm();
    });
  }

  // Never on a re-import: that replaces a statement already on the card, it does not start one.
  const askAmountOwed = !reimport && shouldAskAmountOwed({
    closingBalance: detected?.closingBalance,
    existing: accountChoice === 'existing'
      ? existingAccounts.find((a) => a.id === selectedAccountId) ?? null
      : null,
    newType: accountChoice === 'new' ? accountForm.accountType : null,
    newOpeningBalance: accountChoice === 'new' ? accountForm.openingBalance : null,
  });
  const amountOwedInvalid = askAmountOwed && !amountOwedSkipped && readAmountOwed(amountOwed).state === 'invalid';

  // The new account's bank (spec 2026-10-22-bank-from-profile-and-required-bank-design.md, sec. 3).
  const stagedBankSource = bankSourceOf(detected);
  const prefilledBank = initialBankChoice(detected);
  const newAccountBankMissing = !reimport && accountChoice === 'new' && accountForm.bankId === null;
  // Accounts the person already has at a bank THEY picked (not one the statement named, which
  // matchExistingAccount has already weighed), offered in a hint and never preselected (sec. 5).
  const bankPickedByPerson = newAccountBank !== null && newAccountBank.id !== prefilledBank?.id;
  const sameBankHint = !reimport && accountChoice === 'new' && bankPickedByPerson
    ? sameBankAccounts(accountForm.bankId, accountForm.accountType, detected?.accountNumberMasked, existingAccounts)
    : [];

  // Idea B: "File into" can be one line only while its form asks nothing -- an account picked,
  // nothing invalid, and neither the amount-owed question nor the holder switch on show (folding
  // would hide a question the screen means to ask). Once the form has been open for a statement it
  // stays open: picking an account inside it must not snap it shut under the person's finger.
  const fileIntoFoldable = fileIntoCollapsed({
    isReimport: reimport !== null, accountChoice, selectedAccountId, amountOwedInvalid, newAccountBankMissing,
  }) && !askAmountOwed && !holderClaimAvailable();
  // Same during-render adjustment as viewRows above: the first render that needs the form open
  // marks it open, and nothing marks it shut again until a new statement arrives.
  if (!fileIntoFoldable && !fileIntoOpen && viewRows === rows) setFileIntoOpen(true);

  function chooseNewAccountBank(bank: BankOption) {
    setNewAccountBank(bank);
    setAccountForm((f) => ({ ...f, bankId: bank.id, name: nameAfterBankChoice(f.name, nameEdited, bank) }));
  }

  async function runConfirm() {
    setConfirming(true);
    setError(null);
    if (attemptKey.current === null) attemptKey.current = newIdempotencyKey();
    const startedAt = requestStartedAt();
    try {
      // A re-import goes to its own endpoint and is pinned to the account the statement already
      // belongs to -- re-importing into a DIFFERENT account would defeat the point of replaying
      // this statement rather than importing a fresh one.
      const result = reimport
        ? await statementImportsApi.confirmReimport(reimport.statementImportId, {
            rows: buildRowPayload(rows, review, chosenCategory),
            existingAccountId: reimport.accountId,
            statementOpeningBalance: detected?.openingBalance ?? null,
            statementClosingBalance: detected?.closingBalance ?? null,
            statementPeriodStart: detected?.statementPeriodStart ?? null,
            statementPeriodEnd: detected?.statementPeriodEnd ?? null,
            totalAmountDue: detected?.totalAmountDue ?? null,
            paymentDueDate: detected?.paymentDueDate ?? null,
            password: reimport.password,
            idempotencyKey: attemptKey.current ?? undefined,
            userConfirmedContinue: ownershipAcknowledged.current ? true : undefined,
            holderIsMine: holderIsMine.current || (claimHolder && holderClaimAvailable()) ? true : undefined,
          })
        : await confirmFirstImport({
            sessionId: sessionId!,
            rows: buildRowPayload(rows, review, chosenCategory),
            existingAccountId: accountChoice === 'existing' ? selectedAccountId : null,
            newAccount: accountChoice === 'new' ? buildNewAccountPayload(accountForm, detected) : null,
            statementOpeningBalance: detected?.openingBalance ?? null,
            statementClosingBalance: detected?.closingBalance ?? null,
            // Bug fix: this client never sent the detected period at all, even though it's already
            // fetched and shown on screen (see the "detected.statementPeriodStart to ...End" line
            // below) -- so a mobile confirm silently dropped the period ImportService persists onto
            // StatementImport (read by Statement History and the "View in Ledger" period filter)
            // and the PNB-boundary-date opening-balance carry-forward fix it gates on this field
            // being non-null, unlike a web confirm for the exact same statement.
            statementPeriodStart: detected?.statementPeriodStart ?? null,
            statementPeriodEnd: detected?.statementPeriodEnd ?? null,
            totalAmountDue: detected?.totalAmountDue ?? null,
            paymentDueDate: detected?.paymentDueDate ?? null,
            userConfirmedContinue: ownershipAcknowledged.current ? true : undefined,
            holderIsMine: holderIsMine.current || (claimHolder && holderClaimAvailable()) ? true : undefined,
            amountOwedToday: amountOwedToSend(askAmountOwed, amountOwed, amountOwedSkipped),
          });
      setSummary(result);
      setStep('summary');
      // Only on success: a failed attempt keeps its key so a retry is recognised as the SAME
      // attempt rather than becoming a second one the server would happily import.
      attemptKey.current = null;
      invalidateFinancialData(queryClient);
      // The moment the import actually lands, not when the button is pressed -- firing before
      // the request resolves would celebrate a network failure too.
      hapticSuccess();
      // Whether to show the invite-a-friend card: only for an import that saved transactions, and
      // the server decides the rest (once per person, InvitePromptService). A failed check shows
      // no card. Not under warnings (rows left out, a missing period): "Fynora sorted your
      // statement" would clash with them, so the one showing waits for a clean import, the same
      // rule as the rating ask below (Sid, 2026-11-13).
      const inviteRequest = result.imported > 0 && result.statementImportId && !result.warnings?.length
        ? checkInvite(result.statementImportId)
        : Promise.resolve(null);
      inviteCheckFor.current = inviteRequest;
      setInviteCheck(null);
      void inviteRequest.then((check) => {
        if (inviteCheckFor.current === inviteRequest) setInviteCheck(check);
      });
      // A good moment to ask for a store rating: a new statement just landed with transactions in
      // it. Not on a re-import (it replaces a statement already there), not when nothing was added,
      // and not when the summary has warnings to read (a missing statement period, rows left out):
      // the rating sheet would cover them. Nor when the done step asks what some payments were
      // (importAsksAboutMoneyIn), nor over the answer to a friend's question. How often anyone is asked
      // is decided inside maybeAskForStoreReview.
      if (!reimport && !answersAPass && result.imported > 0 && !result.warnings?.length) {
        cancelStoreReviewAsk();
        const ask = {};
        storeReviewAsk.current = ask;
        storeReviewTimer.current = setTimeout(() => {
          storeReviewTimer.current = null;
          void (async () => {
            const asksAboutMoneyIn = await importAsksAboutMoneyIn(result.statementImportId);
            // The invite card is on this import, or was shown in the last week: no rating sheet now,
            // so one person never gets both back to back. A later import can ask.
            const invite = await inviteRequest;
            const inviteNearby = invite !== null && (invite.show || invite.shownRecently);
            // "Import another" pressed, or the screen gone, while the checks were in flight.
            if (asksAboutMoneyIn || inviteNearby || storeReviewAsk.current !== ask) return;
            storeReviewAsk.current = null;
            await maybeAskForStoreReview();
          })();
        }, STORE_REVIEW_DELAY_AFTER_IMPORT_MS);
      }
    } catch (e) {
      reportTransportFailure(e, 'import:confirm', startedAt);
      const message = toUserMessage(e, "We couldn't complete the import. Check your transactions before trying again.");
      setError(message);
      // A Free-plan limit is the one refusal the person can act on from here: offer the plans.
      const code = apiErrorCode(e);
      setUpgradeErrorMessage(code === STATEMENT_PERIOD_TOO_LONG || code === ACCOUNT_LIMIT_REACHED ? message : null);
      hapticError();
    } finally {
      setConfirming(false);
    }
  }

  // The plans screen lives in the More stack; Import is a tab of its own, so this is the same
  // nested jump the other tabs make into More (see InsightsScreen's own note on it).
  function openPlans() {
    trackNavigation('subscription', 'contextual');
    navigation.navigate('More', { screen: 'Subscription', initial: false });
  }

  // Coming back to this tab (from the plans screen, most likely) re-asks the server whether the Free
  // limit still applies. The tab stays mounted while More is open, so without this a person who just
  // upgraded would come back to the same warning. Only the notice is refreshed: the rows and every
  // choice made on them stay as they are. A failed re-check changes nothing -- the warning and its
  // "I've already upgraded" stay, and Import itself is still judged by the server.
  const latestSessionId = useRef<string | null>(null);
  latestSessionId.current = sessionId;
  const recheckFreePlanLimit = useRef<() => void>(() => {});
  recheckFreePlanLimit.current = () => {
    if (step !== 'review' || !freePlanLimit || limitOverridden || !sessionId || reimport) return;
    const id = sessionId;
    importApi
      .getSession(id)
      .then((res) => {
        // A different statement may have been opened while this was in flight.
        if (latestSessionId.current !== id) return;
        setFreePlanLimit(res.freePlanLimit ?? null);
        // Upgraded with "only the latest month" chosen: the limit is gone, so is its notice -- put
        // back what was ticked rather than quietly importing one month with nothing saying so.
        if (latestMonthOnly && !res.freePlanLimit?.latestMonthFrom) undoLatestMonthOnly();
      })
      .catch(() => {});
  };
  useEffect(() => navigation.addListener('focus', () => recheckFreePlanLimit.current()), [navigation]);

  const fileScroll = useRef<ScrollViewInstance>(null);
  const fileScrollY = useRef(0);
  const fileTitle = useRef<TextInstance>(null);
  const fileViewHeight = useRef(0);
  const fileContent = useRef<ViewInstance>(null);
  // The field with its label.
  const passwordField = useRef<ViewInstance>(null);
  const uploadButton = useRef<ViewInstance>(null);
  // A newly arrived file is shown from its top, and a screen reader is taken to its title, once per
  // file. Not while uploading: the same file coming back after a wrong password keeps its place.
  useEffect(() => {
    if (!pendingPdf) return;
    fileScroll.current?.scrollTo({ y: 0, animated: false });
    if (fileTitle.current) AccessibilityInfo.sendAccessibilityEvent(fileTitle.current, 'focus');
  }, [pendingPdf]);
  useEffect(() => {
    // Once the attempt is over, so a second wrong password is announced as well.
    if (passwordState && uploadProgress === null) {
      AccessibilityInfo.announceForAccessibility(passwordProblem(passwordState));
    }
  }, [passwordState, uploadProgress]);
  // The file turned out to be locked: a screen reader is taken to the title that says so. Once: a
  // later attempt has its own news (a refused password, an error), which moving there would cut off.
  const saidLocked = useRef(false);
  useEffect(() => {
    if (!locked) saidLocked.current = false;
    if (!locked || uploadProgress !== null) return;
    fileScroll.current?.scrollTo({ y: 0, animated: false });
    if (saidLocked.current) return;
    saidLocked.current = true;
    if (fileTitle.current) AccessibilityInfo.sendAccessibilityEvent(fileTitle.current, 'focus');
  }, [locked, uploadProgress]);

  // An upload that failed says why at the top, which can be scrolled out of sight.
  useEffect(() => {
    if (!pendingPdf || !error || uploadProgress !== null) return;
    fileScroll.current?.scrollTo({ y: 0, animated: false });
    AccessibilityInfo.announceForAccessibility(error);
  }, [pendingPdf, error, uploadProgress]);
  useEffect(() => {
    if (reviewOffer) AccessibilityInfo.announceForAccessibility(UNREAD_LAYOUT_TITLE);
  }, [reviewOffer]);

  /** The keyboard has made the view shorter: keep "Open statement" in sight above it. */
  const revealUploadButton = useCallback(() => {
    const content = fileContent.current;
    if (!content || !Keyboard.isVisible()) return;
    passwordField.current?.measureLayout(content, (_fx, fieldTop) => {
      uploadButton.current?.measureLayout(content, (_bx, buttonTop, _bw, buttonHeight) => {
        const y = scrollToReveal({
          buttonBottom: buttonTop + buttonHeight + spacing.ms,
          fieldTop,
          viewHeight: fileViewHeight.current,
          current: fileScrollY.current,
        });
        if (y > fileScrollY.current) fileScroll.current?.scrollTo({ y, animated: true });
      });
    });
  }, []);
  // The view gets its new height before iOS calls the keyboard shown and after Android does, so
  // either one can be the moment both are true.
  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', revealUploadButton);
    return () => shown.remove();
  }, [revealUploadButton]);

  // Checking a statement is one job with one way out ("Finish later"), so the bottom tabs step aside
  // and the Import button takes their place. Back as soon as the step is over.
  useLayoutEffect(() => {
    navigation.setOptions({ tabBarStyle: step === 'review' ? { display: 'none' } : undefined });
  }, [navigation, step]);
  // An import the server refused says why at the top of a long list, out of sight from its button.
  useEffect(() => {
    if (step !== 'review' || !error) return;
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
    AccessibilityInfo.announceForAccessibility(error);
  }, [step, error]);

  const header = (
    <View>
      {step === 'review' ? (
        <View style={styles.reviewTitleRow}>
          <Text accessibilityRole="header" style={[styles.title, styles.reviewTitle, { color: c.ink }]}>Check your statement</Text>
          <Pressable
            onPress={() => {
              resetToUpload();
              // After resetToUpload, which clears it.
              setAskMoment('NOT_CONFIRMED');
            }}
            disabled={confirming}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityState={{ disabled: confirming }}
            style={[styles.finishLater, confirming && styles.choiceDisabled]}
          >
            {/* A statement left here waits under "Ready to review". A re-import does not: it has no
                upload of its own and is started again from Statement History. */}
            <Text style={[styles.body, { color: c.primary, fontWeight: '600' }]}>{reimport ? 'Cancel' : 'Finish later'}</Text>
          </Pressable>
        </View>
      ) : (
        <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
          {step === 'summary' && summary
            ? `Imported ${summary.imported} transaction${summary.imported === 1 ? '' : 's'}`
            : 'Import'}
        </Text>
      )}
      {error ? (
        <Card style={{ ...styles.errorCard, borderColor: c.danger }}>
          <Text style={[styles.errorText, { color: c.dangerInk }]}>{error}</Text>
          {error === upgradeErrorMessage ? (
            <Button label="See plans" variant="link" onPress={openPlans} />
          ) : null}
        </Card>
      ) : null}
      {/* Never during an action: only on the upload step with nothing uploading (spec §4.3). */}
      {askMoment && step === 'upload' && uploadProgress === null && !uploadCompleted ? (
        <WhatStoppedYou key={askMoment} moment={askMoment} framed />
      ) : null}
    </View>
  );

  // ---- upload ----
  if (step === 'upload') {
    const uploading = uploadProgress !== null;
    if (resumeParam && (resumingId === resumeParam.sessionId || !accountsAnswered)) {
      return (
        <GlassScreen key="statement-opening" style={[styles.flex, { paddingTop: insets.top + spacing.md }]}>
          <View style={styles.padded}>
            {header}
            <Card>
              <Text accessibilityRole="header" style={[styles.body, { color: c.ink }]}>Opening your statement</Text>
              <SkeletonGroup testID="statement-opening">
                <SkeletonListRow />
                <SkeletonListRow />
                <SkeletonListRow divider={false} />
              </SkeletonGroup>
            </Card>
          </View>
        </GlassScreen>
      );
    }
    // A file waiting or uploading takes the whole screen (spec 2026-12-23): shared in from an email,
    // it used to sit below the lists and tips with nothing saying it had arrived. An in-flight (or
    // just-finished) upload comes before the password card, which only reappears once neither is true
    // (e.g. after a wrong password bounced it back).
    const panelState: UploadPanelState = uploadCompleted ? 'completed' : uploading ? 'uploading' : 'idle';
    if (!jobId && (panelState !== 'idle' || pendingPdf)) {
      return (
        <GlassScreen key="statement-file" style={[styles.flex, { paddingTop: insets.top + spacing.md }]}>
          <KeyboardAvoidingView style={styles.flex} behavior="padding">
          <TabScrollView
            ref={fileScroll}
            testID="statement-file"
            contentContainerStyle={padForTabBar(styles.padded, tabBar)}
            scrollIndicatorInsets={{ bottom: tabBar }}
            keyboardShouldPersistTaps="handled"
            onScroll={(e) => { fileScrollY.current = e.nativeEvent.contentOffset.y; }}
            scrollEventThrottle={16}
            onLayout={(e) => {
              fileViewHeight.current = e.nativeEvent.layout.height;
              revealUploadButton();
            }}
          >
          <View ref={fileContent} collapsable={false}>
          {header}
          <Card>
            {panelState !== 'idle' ? (
              <View style={styles.fileWrap}>
                <StatementFileHeading
                  title={panelState === 'completed' ? 'Statement uploaded' : 'Uploading your statement'}
                  fileName={uploadingName ?? ''}
                  note={arrivalNote}
                />
                <UploadProgressPanel state={panelState} progress={uploadProgress ?? 0} idle={null} />
                {/* The only way out of this screen while an upload is in flight. It matters most
                    on the request that can never time out on its own (see toUploadProgressConfig):
                    on a dead connection the bar simply freezes, and without this the user is stuck
                    watching it.
                    Bug fix: gated on panelState, not `uploading` -- uploadProgress (what `uploading`
                    reads) isn't reset to null until celebrateThenAdvance's dwell timer fires, so
                    `uploading` stays true for the whole 'completed' checkmark too. This button was
                    sitting there through the entire dwell, doing nothing (cancelUpload's abort
                    controller is already null by then -- upload() already succeeded). */}
                {panelState === 'uploading' && <Button label="Cancel upload" variant="link" onPress={cancelUpload} />}
              </View>
            ) : pendingPdf ? (
              <View style={styles.fileWrap} testID="pdf-password-panel">
                <StatementFileHeading
                  title={locked ? LOCKED_TITLE : 'Statement ready to upload'}
                  fileName={pendingPdf.name}
                  note={arrivalNote}
                  titleRef={fileTitle}
                />
                {locked ? (
                  <>
                    <View ref={passwordField} collapsable={false}>
                      <Text style={[styles.fieldLabel, { color: c.ink }]}>{PASSWORD_LABEL}</Text>
                      <View style={[styles.passwordRow, { borderColor: passwordState ? c.danger : c.border, backgroundColor: c.inputBg }]}>
                        <TextInput
                          value={pdfPassword}
                          onChangeText={(text) => {
                            setPdfPassword(text);
                            if (passwordState === 'empty') setPasswordState(null);
                          }}
                          secureTextEntry={!passwordRevealed}
                          autoCapitalize="none"
                          autoCorrect={false}
                          // The bank's password for one document, not a Fynora credential -- it doesn't
                          // belong in the OS keychain alongside real logins, and it changes every month.
                          autoComplete="off"
                          textContentType="none"
                          accessibilityLabel={PASSWORD_LABEL}
                          accessibilityHint={LOCKED_HINT}
                          returnKeyType="done"
                          style={[styles.passwordInput, { color: c.ink }]}
                        />
                        <Pressable
                          onPress={() => setPasswordRevealed((r) => !r)}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={passwordRevealed ? 'Hide password' : 'Show password'}
                        >
                          <Text style={[styles.passwordToggle, { color: c.primary }]}>{passwordRevealed ? 'Hide' : 'Show'}</Text>
                        </Pressable>
                      </View>
                    </View>
                    <Text style={[styles.helpText, { color: passwordState ? c.dangerInk : c.mutedInk }]}>
                      {passwordState ? passwordProblem(passwordState) : LOCKED_HINT}
                    </Text>
                  </>
                ) : (
                  <Text style={[styles.body, { color: c.mutedInk }]}>
                    Nothing is added to your accounts until you check it.
                  </Text>
                )}
                {reviewOffer ? (
                  <View testID="unread-layout-review-offer" style={[styles.reviewOffer, { borderColor: c.border }]}>
                    <Text style={[styles.body, { color: c.ink, fontWeight: '600' }]}>{UNREAD_LAYOUT_TITLE}</Text>
                    <Text style={[styles.body, { color: c.ink }]}>{UNREAD_LAYOUT_REVIEW_MESSAGE}</Text>
                    <Text style={[styles.helpText, { color: c.muted }]}>{UNREAD_LAYOUT_REVIEW_CONSENT}</Text>
                    <Button
                      label="Keep password and send for review"
                      disabled={!pdfPassword}
                      onPress={() => void upload(pendingPdf, true, pdfPassword || undefined, true, true)}
                    />
                  </View>
                ) : null}
                <View ref={uploadButton} collapsable={false}>
                  <Button
                    label={locked ? 'Open statement' : 'Upload statement'}
                    onPress={() => {
                      if (locked && !pdfPassword) {
                        setPasswordState('empty');
                        return;
                      }
                      void upload(pendingPdf, true, pdfPassword || undefined);
                    }}
                  />
                </View>
                {locked && savePasswordOffered ? (
                  <View>
                    <View style={[styles.savePasswordRow, styles.savePasswordLine]}>
                      <Text style={[styles.body, styles.savePasswordText, { color: c.ink }]}>Keep this password for this statement</Text>
                      <AppSwitch
                        value={savePassword}
                        onValueChange={setSavePassword}
                        trackColor={{ true: c.primary, false: c.border }}
                        thumbColor={savePassword ? c.onPrimary : undefined}
                        accessibilityLabel="Keep this password for this statement"
                        testID="pdf-save-password"
                      />
                    </View>
                    <FoldLine label="Why keep it?" testID="pdf-why-keep">
                      <Text style={[styles.helpText, { color: c.mutedInk }]}>
                        Fynora can read this statement again when we improve how statements are read, and our team
                        can check it if the import has a problem on our side. It is stored encrypted, only for this
                        statement. Remove it any time in Settings → Data.
                      </Text>
                    </FoldLine>
                  </View>
                ) : null}
                <Button
                  label="Remove file"
                  variant="link"
                  onPress={() => {
                    setPendingPdf(null);
                    setArrivalNote(null);
                    // One sent before this file may have become ready while it waited.
                    void unfinishedQ.refetch();
                    setPdfPassword('');
                    setPasswordRevealed(false);
                    setLocked(false);
                    setPasswordState(null);
                    setSavePassword(false);
                    setError(null);
                  }}
                />
              </View>
            ) : null}
            {/* Gate 2b (spec §5.2): what happens to the statement, closed. This is where the panel's
                password line matters most. */}
            {panelState === 'idle' && <StatementHandlingPanel />}
          </Card>
          </View>
          </TabScrollView>
          </KeyboardAvoidingView>
        </GlassScreen>
      );
    }
    return (
      <GlassScreen style={[styles.flex, {paddingTop: insets.top + spacing.md }]}>
        {/* ScrollView, not the plain View this used to be: the unfinished-import list below is
            variable-length, and on a small screen a couple of entries pushed "Choose a file" off
            the bottom with no way to reach it. */}
        <TabScrollView contentContainerStyle={padForTabBar(styles.padded, tabBar)} scrollIndicatorInsets={{ bottom: tabBar }} keyboardShouldPersistTaps="handled">
          {header}

          {/* Statements read and waiting for the user's review. First on the screen, not under the
              upload card: a statement sent from a computer lands here, and a customer whose phone
              had stopped following it (2026-10-30) saw "nothing to import" with it sitting below
              the fold as "Continue a previous import". Only when there is something to review: an
              empty state would be a permanent reminder of a feature with nothing to offer, on the
              screen a first-time user sees first. Hidden while a queued job is in flight (jobId
              set) -- Review/Discard here abandon that job's live progress view without stopping it
              server-side, so only one thing happens on this screen at a time. */}
          {!jobId && unfinished.length > 0 ? (
            <Card style={styles.readyCard} testID="ready-to-review">
              <SectionHeading title="Ready to review" />
              <Text style={[styles.body, { color: c.muted }]}>
                {unfinished.length === 1
                  ? 'This statement has been read. Nothing is added to your accounts until you review it and tap Import.'
                  : 'These statements have been read. Nothing is added to your accounts until you review one and tap Import.'}
              </Text>
              {unfinished.map((sess, i) => (
                <View
                  key={sess.id}
                  testID={`ready-row-${sess.id}`}
                  style={[
                    styles.unfinishedRow,
                    // "Finish on the web" and Discard leave a short name no room beside them.
                    (accessibilityText || sess.multiAccount) && styles.unfinishedRowStacked,
                    { borderBottomColor: c.border },
                    i === unfinished.length - 1 && styles.unfinishedRowLast,
                  ]}
                >
                  <View style={styles.unfinishedMain}>
                    <Text style={[styles.unfinishedName, { color: c.ink }]} numberOfLines={largeText ? undefined : 2}>
                      {sess.fileName}
                    </Text>
                    <Text style={[styles.unfinishedMeta, { color: c.mutedInk }]} numberOfLines={largeText ? undefined : 1}>
                      {sess.multiAccount
                        ? 'More than one account'
                        : `${sess.rowCount} ${sess.rowCount === 1 ? 'transaction' : 'transactions'}`} ·{' '}
                      {expiresInLabel(sess.expiresAt)}
                    </Text>
                  </View>
                  {resumingId === sess.id ? (
                    <ActivityIndicator size="small" color={c.muted} />
                  ) : (
                    <View style={styles.unfinishedActions}>
                      {sess.multiAccount ? (
                        // Covers more than one account: the phone cannot review it, the website can
                        // (from "Continue a previous import"), so this says where to go instead.
                        <Text
                          testID={`finish-on-web-${sess.id}`}
                          style={[styles.unfinishedAction, { color: c.muted }]}
                          accessibilityLabel={`${sess.fileName} covers more than one account. Finish this import on the Fynora website.`}
                        >
                          Finish on the web
                        </Text>
                      ) : (
                        <Pressable
                          onPress={() => void resumeSession(sess.id)}
                          disabled={discardingId === sess.id}
                          hitSlop={8}
                          accessibilityRole="button"
                          accessibilityLabel={`Review import of ${sess.fileName}`}
                        >
                          <Text style={[styles.unfinishedAction, { color: c.primary }]}>Review</Text>
                        </Pressable>
                      )}
                      <Pressable
                        onPress={() => confirmDiscardSession(sess)}
                        disabled={discardingId === sess.id}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Discard import of ${sess.fileName}`}
                      >
                        <Text style={[styles.unfinishedAction, { color: c.dangerInk }]}>
                          {discardingId === sess.id ? 'Discarding…' : 'Discard'}
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              ))}
            </Card>
          ) : null}
          <PassForImport />

          {/* A code from "My statement is on my computer" that is still unused after its sheet
              closed: keep listening for the file (WaitingForComputerFile's own comment). Not while
              the sheet is open -- it watches its own code -- nor while a job is being followed. A
              file waiting or uploading here has its own view above, without this: an arrival would
              take over the screen mid-upload. It picks the wait back up once that is over. */}
          {!jobId && waitingSend && !sendFromComputerOpen ? (
            <View style={styles.readyCard}>
              <WaitingForComputerFile
                code={waitingSend.code}
                codeId={waitingSend.id}
                onReceived={followSentFile}
                onGone={() => setWaitingSend(null)}
              />
            </View>
          ) : null}

          {/* A queued import replaces the dropzone while it runs -- there is nothing useful to do
              on this screen until it lands, and offering a second upload alongside it would start
              a race the user did not ask for. */}
          {jobId ? (
            <>
              {passwordNotKept ? (
                <Text style={[styles.helpText, { color: c.muted }]} testID="password-not-kept">
                  This statement isn't password protected, so there was no password to keep.
                </Text>
              ) : null}
              <ImportProgressCard
                jobId={jobId}
                rememberedPassword={rememberedPassword}
                onForgetPassword={() => setHeldUploadPassword(null)}
                onReady={(sid) => void onJobReady(sid)}
                onGaveUp={onJobGaveUp}
                onDismiss={() => { setJobId(null); setError(null); }}
              />
            </>
          ) : (
          <>
          {/* Idea B (spec 2026-11-02, Step 1): which months each statement account already has,
              and which statement comes next. Only while nothing is being imported. */}
          <YourStatements accounts={existingAccounts} today={toLocalDateString(new Date())} />
          <Card>
            <SectionHeading title="Import a statement" />
            <View style={styles.beforeChoosing}>
              {!hasStatementAccounts && (
                // Gate 2b (spec §4): a smaller first ask, shown only while nothing is being imported.
                // Idea B: only for someone with no statement account yet -- "Your statements" above
                // says which statement to add for everyone else.
                <Text testID="first-ask" style={[styles.body, { color: c.ink }]}>
                  <Text style={{ fontWeight: '700' }}>Start with one statement:</Text> last month, from the account you use most.
                </Text>
              )}
              {!hasStatementAccounts && (
                // Sid's choice (2026-10-24) after the corpus check: the generic line, no issuer named.
                <Text style={[styles.helpText, { color: c.muted }]}>
                  Don&apos;t have a bank statement? A credit card statement works too.
                </Text>
              )}
              {/* Before the upload, as the website says it (Sid, 2026-11-17): a Free customer with a
                  three-month download learns the limit now, not after the statement has been read. */}
              <Text testID="free-limit-tip" style={[styles.helpText, { color: c.muted }]}>
                On the Free plan, a statement can cover up to one month. Plus imports longer statements in one go.
              </Text>
            </View>

            <View style={styles.chooseFile}>
              <Button label="Choose a file" onPress={handlePick} />
            </View>
            {/* Idea B: the other ways in, one tap each. Gate 2b (spec §3): most statements
                arrive by email, and the share sheet is the shortest way in -- Android's intent
                filters and the iOS Share Extension already accept one PDF or CSV
                (app.config.ts). Gate 2b spec §7: a code to type into app.fynora.net/send, only
                where queued uploads are on -- the file from the computer goes through the queue.
                Two buttons, not links inside a sentence, so a screen reader can reach each. */}
            <View style={styles.otherWays} testID="other-ways">
              <Text style={[styles.fieldLabel, { color: c.muted }]}>Other ways to upload</Text>
              <View style={styles.otherWaysRow}>
                <Button
                  label="From your email"
                  variant="link"
                  onPress={() => setEmailHintOpen((open) => !open)}
                />
                {asyncAvailable && (
                  <Button
                    label="From your computer"
                    variant="link"
                    onPress={() => setSendFromComputerOpen(true)}
                  />
                )}
              </View>
              {emailHintOpen && (
                <Text style={[styles.helpText, { color: c.muted }]}>{emailHint()}</Text>
              )}
            </View>
            {/* Gate 2b (spec §5.2): what happens to the statement, closed, below the picker. */}
            <FoldLine label="Which files work?">
              <Text style={[styles.helpText, { color: c.muted }]}>
                Choose a CSV or PDF statement from your bank. You&apos;ll review every transaction
                before anything is added.
              </Text>
              {/* Phase 5 (Low-Priority Polish). Ported from frontend/src/pages/Import.tsx's
                  identical dropzone caption -- the parser reads a PDF's own embedded text, not
                  pixels, so a scanned/photographed statement (no selectable text) silently
                  produces zero rows. Idea B folds it with the line above: both answer "which
                  files work?", and neither is needed to pick one. */}
              <Text style={[styles.helpText, { color: c.muted }]}>
                Use a PDF whose text you can select. If yours is a scan or photo, download a CSV from
                your bank instead.
              </Text>
            </FoldLine>
            <StatementHandlingPanel />
          </Card>
          </>
          )}

          {/* Same "only when there's something to show" rule as "Ready to review" at the top of
              this screen -- and the same reasoning as that card's own comment for why this isn't a
              permanent fixture on a first-time user's screen. A failed document never became an
              ImportSession, so there's nothing to resume here -- "Try again" just reopens the file
              picker, matching web's own retry banner semantics of "select the file below to try
              again" rather than pretending there's a saved attempt to replay. Bug fix: also hidden
              while a queued job is in flight -- "Try again" calls handlePick() directly with no
              check for one, so tapping it mid-job could start a SECOND concurrent upload and
              silently overwrite jobId, orphaning the first job's live progress view. */}
          {!jobId && recentFailures.length > 0 ? (
            <Card style={styles.unfinishedCard}>
              <SectionHeading title="Recent failed imports" />
              <Text style={[styles.body, { color: c.muted }]}>
                These couldn&apos;t be completed. Nothing was added to your accounts.
              </Text>
              {recentFailures.map((f, i) => (
                <View
                  key={f.reference}
                  style={[
                    styles.unfinishedRow,
                    accessibilityText && styles.unfinishedRowStacked,
                    { borderBottomColor: c.border },
                    i === recentFailures.length - 1 && styles.unfinishedRowLast,
                  ]}
                >
                  <View style={styles.unfinishedMain}>
                    <Text style={[styles.unfinishedName, { color: c.ink }]} numberOfLines={largeText ? undefined : 2}>
                      {f.fileName}
                    </Text>
                    <Text style={[styles.unfinishedMeta, { color: c.mutedInk }]} numberOfLines={largeText ? undefined : 2}>
                      {importFailureMessage(f.failureCode) ?? "Fynora couldn't complete this import."}
                    </Text>
                    {fmtRelativeTime(f.createdAt) ? (
                      <Text style={[styles.unfinishedMeta, { color: c.mutedInk }]} numberOfLines={largeText ? undefined : 1}>
                        {fmtRelativeTime(f.createdAt)}
                      </Text>
                    ) : null}
                  </View>
                  <Pressable
                    onPress={() => void handlePick()}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Try importing ${f.fileName} again`}
                  >
                    <Text style={[styles.unfinishedAction, { color: c.primary }]}>Try again</Text>
                  </Pressable>
                </View>
              ))}
            </Card>
          ) : null}
        </TabScrollView>
        {sendFromComputerOpen && (
          <SendFromComputerSheet
            onClose={(stillWaiting) => {
              setSendFromComputerOpen(false);
              setWaitingSend(stillWaiting ?? null);
            }}
            onReceived={followSentFile}
          />
        )}
        {discardTarget ? (
          <DiscardImportSheet
            fileName={discardTarget.fileName}
            onDiscard={(reason) => {
              const id = discardTarget.id;
              setDiscardTarget(null);
              void discardUnfinished(id, reason);
            }}
            onClose={() => setDiscardTarget(null)}
          />
        ) : null}
      </GlassScreen>
    );
  }

  // ---- summary ----
  if (step === 'summary' && summary) {
    // The rows and answers are the ones just imported: they stay until the next import starts.
    const alreadyInFynora = rows.filter((row, i) => (
      isUnderReview(row) && review.decisions[i] === 'skip' && !review.included[i] && (!latestMonthOnly || inLatestMonth(row.date))
    )).length;
    const doneCounts = doneCountsLine(summary.skipped, summary.duplicatesDetected, alreadyInFynora);
    return (
      <AnswerFirst key={summary.statementImportId ?? 'import'} saved={summary.statementImportId ? [summary.statementImportId] : []}>
      <GlassScreen style={[styles.flex, {paddingTop: insets.top + spacing.md }]}>
        {/* Scrolls: the warnings list has no fixed length, and the screen runs under the floating
            tab pill, so a long list (or large text) would otherwise leave the last buttons under it. */}
        <TabScrollView
          testID="import-summary"
          contentContainerStyle={padForTabBar(styles.padded, tabBar)}
          scrollIndicatorInsets={{ bottom: tabBar }}
        >
          {header}
          {/* Idea B (spec 2026-11-02, Step 3): where the rows went and what was left out, then
              what the statement's month now shows, then what to do next. */}
          <Card>
            {summary.account?.name ? (
              <Text style={[styles.body, { color: c.ink }]}>{`Imported into ${summary.account.name}`}</Text>
            ) : null}
            {doneCounts ? (
              <Text style={[styles.body, { color: c.muted }]}>
                {doneCounts}
              </Text>
            ) : null}
            <View style={styles.doneTotals}>
              <Text style={[styles.doneTotal, { color: c.successInk }]}>{`In ${fmtCurrency(summary.totalCredits)}`}</Text>
              <Text style={[styles.doneTotal, { color: c.dangerInk }]}>{`Out ${fmtCurrency(summary.totalDebits)}`}</Text>
            </View>
            {summary.warnings?.length ? (
              <View style={styles.warnings}>
                {summary.warnings.map((w) => (
                  <Text key={w} style={[styles.body, { color: c.warningInk }]}>
                    • {w}
                  </Text>
                ))}
              </View>
            ) : null}
          </Card>
          <View style={styles.doneChanges}>
            <DoneChanges
              month={statementMonthOf(summary.statementPeriodEnd)}
              onOpen={(month) => {
                trackNavigation('insights', 'contextual');
                navigation.navigate('Insights', { month, nonce: Date.now() });
              }}
            />
          </View>
          {/* Once per person, on an import that saved rows; the server decides (InvitePromptService). Keyed
              by the import, so a later import never inherits a card that was dismissed. */}
          {inviteCheck?.show ? (
            <InviteFriendCard key={summary.statementImportId ?? 'import'} style={styles.inviteCard} />
          ) : null}
          {/* Above Quick sort: these answers change the headline Income figure. */}
          <ImportMoneyInCard
            statementImportIds={summary.statementImportId ? [summary.statementImportId] : []}
            onSeeAll={(start, end) => {
              trackNavigation('money-review', 'contextual');
              navigation.navigate('More', { screen: 'MoneyReview', params: { start, end }, initial: false });
            }}
          />
          {/* AI sorting for the shop payments this import left unsorted; the server decides who sees it. */}
          <AiSortCard
            statementImportIds={summary.statementImportId ? [summary.statementImportId] : []}
            onOpenQuickSort={() => {
              trackNavigation('review-categories', 'contextual');
              navigation.navigate('More', { screen: 'CategoryReview', initial: false });
            }}
          />
          <View testID="import-summary-actions" style={styles.summaryActions}>
            <QuickSortCta
              onCount={setQuickSortCount}
              onPress={() => {
                trackNavigation('review-categories', 'contextual');
                navigation.navigate('More', { screen: 'CategoryReview', initial: false });
              }}
            />
            {quickSortCount === null ? (
              // Until Quick sort answers, its spot and View transactions' wait as one button-sized
              // placeholder; the links below never wait.
              <SkeletonGroup testID="summary-main-loading">
                <SkeletonBox size="button" />
              </SkeletonGroup>
            ) : (
              <Button
                label="View transactions"
                variant={quickSortCount > 0 ? 'secondary' : 'primary'}
                testID={quickSortCount > 0 ? 'summary-view-transactions' : 'summary-view-transactions-primary'}
                onPress={() => {
                  // Track C/C6: this import's own transactions, not the whole ledger. account can
                  // genuinely be null (see ImportSummary's own type); the period alone still narrows
                  // it down to this import when it is.
                  const period = summary.statementPeriodStart && summary.statementPeriodEnd
                    ? ` · ${fmtDate(summary.statementPeriodStart) ?? summary.statementPeriodStart} to ${fmtDate(summary.statementPeriodEnd) ?? summary.statementPeriodEnd}`
                    : '';
                  trackNavigation('transactions', 'contextual');
                  navigation.navigate('Transactions', {
                    filters: {
                      accountId: summary.account?.id,
                      dateFrom: summary.statementPeriodStart ?? undefined,
                      dateTo: summary.statementPeriodEnd ?? undefined,
                      label: `${summary.account?.name ?? 'This import'}${period}`,
                      nonce: Date.now(),
                    },
                  });
                }}
              />
            )}
            <Button label="Import another statement" variant="link" onPress={() => resetToUpload()} />
            <Button
              label="See insights"
              variant="link"
              onPress={() => {
                const month = statementMonthOf(summary.statementPeriodEnd);
                trackNavigation('insights', 'contextual');
                navigation.navigate('Insights', month ? { month, nonce: Date.now() } : undefined);
              }}
            />
          </View>
        </TabScrollView>
      </GlassScreen>
      </AnswerFirst>
    );
  }

  // ---- review ----
  // Idea B (spec 2026-11-02, Step 2): the rows that need an answer open, the rest folded, and
  // Import pinned above the tab bar. Whether Import may run is still canConfirmImport alone.
  const isReimport = reimport !== null;
  const gate = {
    includedCount,
    outstanding,
    isReimport,
    accountChoice,
    selectedAccountId,
    freePlanLimitBlocks: freePlanLimit !== null && !limitOverridden && !latestMonthOnly,
    amountOwedInvalid,
    newAccountBankMissing,
  };
  const { duplicates, toCheck, ready } = reviewLists(rows, review.decisions, flagged, dismissedFlags, asked);
  // Once every question is answered, a long list of answers folds, or it would push the statement's
  // own transactions out of reach (a file imported twice is nothing but duplicates).
  const answersFold = outstanding === 0 && duplicates.length > ANSWERED_FOLD_ABOVE;
  const shownDuplicates = answersFold && !showAllAnswered ? duplicates.slice(0, PREVIEW_ROWS) : duplicates;
  // The preview is of what will be imported: the chosen month's rows when only that month is.
  const previewRows = ready.filter(asked).slice(0, PREVIEW_ROWS);
  const readyCount = ready.filter((i) => review.included[i]).length;
  const items: ReviewItem[] = [
    ...(duplicates.length > 0 ? [{ key: 'duplicates', kind: 'duplicatesHeading' as const }] : []),
    ...shownDuplicates.map((index) => ({ key: `duplicate-${index}`, kind: 'duplicate' as const, index })),
    ...(answersFold ? [{ key: 'all-answered', kind: 'allAnswered' as const }] : []),
    ...(toCheck.length > 0 ? [{ key: 'to-check', kind: 'checkHeading' as const }] : []),
    ...toCheck.map((index) => ({ key: `check-${index}`, kind: 'check' as const, index })),
    ...(ready.length > 0 ? [{ key: 'ready', kind: 'readyHeading' as const }] : []),
    ...(showAllReady
      ? ready.map((index) => ({ key: `ready-${index}`, kind: 'ready' as const, index }))
      : previewRows.length > 0 ? [{ key: 'ready-preview', kind: 'readyPreview' as const }] : []),
  ];
  // Good news waits below the questions. Anything to look at, or any mark the list carries, comes first.
  const checksFirst = verification?.reliabilityStatus !== 'CLEAN'
    || [flagged.balance, flagged.description, flagged.sameDayOrder].some((marked) => (marked?.length ?? 0) > 0);
  const checksPanel = verification ? (
    <View style={styles.section}>
      <VerificationPanel verification={verification} flagged={flagged} />
    </View>
  ) : null;
  // The bottom tabs are away on this step, so only the phone's own bottom edge is left to clear.
  const bottomInset = Math.max(insets.bottom, spacing.sm);
  const guesses = categoryGuessCount(rows, review.included);
  const fileIntoFolded = !fileIntoOpen && fileIntoFoldable;
  const fileIntoName = reimport?.accountName ?? existingAccounts.find((a) => a.id === selectedAccountId)?.name ?? '';
  const barMessage = importBarMessage(gate, toCheck.length);

  /** Brings a list item to the top, and a screen reader to its title. */
  function showItem(find: (item: ReviewItem) => boolean) {
    const index = items.findIndex(find);
    if (index < 0) return;
    listRef.current?.scrollToIndex({ index, viewPosition: 0, viewOffset: spacing.sm, animated: true });
    const item = items[index];
    awaitedTitle.current = null;
    if (item.kind !== 'duplicate') return;
    const title = questionTitles.current.get(item.index);
    if (title) AccessibilityInfo.sendAccessibilityEvent(title, 'focus');
    else awaitedTitle.current = item.index;
  }

  function showNextQuestion() {
    showItem((item) => item.kind === 'duplicate' && review.decisions[item.index] === 'unresolved');
  }

  function answer(index: number, decision: 'import' | 'skip') {
    setReview((prev) => decide(rows, prev, index, decision));
    // The question gives way to one line, taking a screen reader's place on it away.
    const left = outstanding - 1;
    AccessibilityInfo.announceForAccessibility(
      `${rows[index].description || 'Transaction'}: ${decision === 'import' ? 'will be imported' : 'skipped'}. ${
        left > 0 ? `${left} possible duplicate${left === 1 ? '' : 's'} left.` : 'All possible duplicates answered.'}`,
    );
  }

  function skipAllOpen() {
    setReview((prev) => duplicates.reduce(
      (next, i) => (next.decisions[i] === 'unresolved' ? decide(rows, next, i, 'skip') : next), prev));
    AccessibilityInfo.announceForAccessibility('All possible duplicates skipped.');
  }

  function applyToSimilar(index: number) {
    setReview((prev) => {
      const next = applyDecisionToSimilar(rows, prev, index);
      return {
        included: next.included.map((v, i) => (asked(i) ? v : prev.included[i])),
        decisions: next.decisions.map((v, i) => (asked(i) ? v : prev.decisions[i])),
      };
    });
  }

  const importBar = (
    <ImportBar
      style={accessibilityText ? styles.importBarInList : [styles.importBar, { bottom: bottomInset }]}
      message={barMessage}
      // While a question is open the button leads to it, rather than sitting there disabled.
      buttonLabel={outstanding > 0
        ? checkDuplicatesLabel(outstanding)
        : `Import ${includedCount} transaction${includedCount === 1 ? '' : 's'}`}
      // Every reason this button may refuse lives in canConfirmImport, with tests -- see that
      // function's own comment for why it is not inline here. The bar's line only names it.
      disabled={outstanding === 0 && !canConfirmImport(gate)}
      loading={confirming}
      onImport={outstanding > 0 ? showNextQuestion : confirmImport}
      onShowMe={() => showItem((item) => item.kind === 'checkHeading')}
      onLayoutHeight={setBarHeight}
    />
  );

  // "Import only the latest month" chosen: the month and its own figures, which the import records in
  // place of the whole statement's (server-derived; the form only shows them).
  const chosenMonth = latestMonthOnly && freePlanLimit?.latestMonthFrom && freePlanLimit.latestMonthTo
    ? {
        from: freePlanLimit.latestMonthFrom,
        to: freePlanLimit.latestMonthTo,
        opening: freePlanLimit.latestMonthOpeningBalance ?? null,
        closing: freePlanLimit.latestMonthClosingBalance ?? null,
      }
    : null;
  const latestMonth = freePlanLimit?.latestMonthFrom
    ? new Date(`${freePlanLimit.latestMonthFrom}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    : null;
  const reimportMonth = reimport?.onlyMonth
    ? new Date(`${reimport.onlyMonth.from}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
    : null;
  const latestMonthRows = freePlanLimit?.latestMonthRows ?? 0;
  const latestMonthCount = `${latestMonthRows} ${latestMonthRows === 1 ? 'transaction' : 'transactions'}`;

  function inLatestMonth(date: string | null | undefined): boolean {
    return isInLatestMonth(freePlanLimit, date);
  }

  function chooseLatestMonthOnly() {
    setIncludedBeforeLatestMonth(review.included);
    setReview((prev) => ({ ...prev, included: prev.included.map((v, i) => v && inLatestMonth(rows[i]?.date)) }));
    setLatestMonthOnly(true);
  }

  function undoLatestMonthOnly() {
    setReview(withOtherMonthsBack);
    setIncludedBeforeLatestMonth(null);
    setLatestMonthOnly(false);
  }

  /** A first-time confirm; asks for "only the latest month" only when the customer chose it. */
  function confirmFirstImport(payload: Parameters<typeof importApi.confirm>[0]) {
    return latestMonthOnly ? importApi.confirm(payload, { latestMonthOnly: true }) : importApi.confirm(payload);
  }

  const rowCard = (index: number) => (
    <StagedRowCard
      row={rows[index]}
      included={review.included[index]}
      category={chosenCategory[index]}
      onToggleIncluded={() => {
        // Ticking a row from another month leaves "only the latest month": the Free limit applies again.
        if (latestMonthOnly && !review.included[index] && !inLatestMonth(rows[index]?.date)) setLatestMonthOnly(false);
        setReview((prev) => setIncluded(prev, index, !prev.included[index]));
      }}
      onPressCategory={() => setCategoryPickerFor(index)}
      balanceFlagged={flagged.balance?.includes(index) ?? false}
      descriptionFlagged={flagged.description?.includes(index) ?? false}
      sameDayOrderFlagged={flagged.sameDayOrder?.includes(index) ?? false}
      decision={review.decisions[index]}
    />
  );

  const listHeading = (title: string, action?: { label: string; expanded?: boolean; onPress: () => void }) => (
    <View style={styles.listHeading}>
      <Text accessibilityRole="header" style={[styles.rowsTitle, styles.listHeadingText, { color: c.ink }]}>{title}</Text>
      {action ? (
        <Pressable
          onPress={action.onPress}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityState={action.expanded === undefined ? undefined : { expanded: action.expanded }}
          style={styles.finishLater}
        >
          <Text style={[styles.body, { color: c.primary, fontWeight: '600' }]}>{action.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  function reviewItem(item: ReviewItem) {
    switch (item.kind) {
      case 'duplicatesHeading':
        return listHeading(
          outstanding > 0 ? `${outstanding} possible duplicate${outstanding === 1 ? '' : 's'}` : 'Duplicates answered',
          outstanding > 1 ? { label: skipAllLabel(outstanding), onPress: skipAllOpen } : undefined,
        );
      case 'duplicate': {
        const { index } = item;
        const match = rows[index].duplicateMatch;
        return match && review.decisions[index] === 'unresolved' ? (
          <DuplicateQuestion
            row={rows[index]}
            match={match}
            accountName={existingAccounts.find((a) => a.id === match.existingAccountId)?.name ?? null}
            balanceFlagged={flagged.balance?.includes(index) ?? false}
            descriptionFlagged={flagged.description?.includes(index) ?? false}
            onDecide={(d) => { if (d !== 'unresolved') answer(index, d); }}
            titleRef={(node) => {
              if (!node) {
                questionTitles.current.delete(index);
                return;
              }
              questionTitles.current.set(index, node);
              if (awaitedTitle.current !== index) return;
              awaitedTitle.current = null;
              AccessibilityInfo.sendAccessibilityEvent(node, 'focus');
            }}
          />
        ) : (
          <AnsweredDuplicate
            row={rows[index]}
            included={review.included[index]}
            category={chosenCategory[index]}
            similarUnresolved={similarUnresolved[index] ?? 0}
            onUndo={() => setReview((prev) => decide(rows, prev, index, 'unresolved'))}
            onPressCategory={() => setCategoryPickerFor(index)}
            onApplyToSimilar={() => applyToSimilar(index)}
          />
        );
      }
      case 'allAnswered':
        return (
          <Button
            label={showAllAnswered ? 'Show fewer' : `View all ${duplicates.length} answers`}
            variant="link"
            onPress={() => setShowAllAnswered((open) => !open)}
          />
        );
      case 'checkHeading':
        return listHeading(`${toCheck.length} row${toCheck.length === 1 ? '' : 's'} to check`);
      case 'check':
        return (
          <View>
            {rowCard(item.index)}
            <View style={styles.looksRight}>
              <Button
                label="Looks right"
                variant="link"
                onPress={() => setDismissedFlags((prev) => new Set(prev).add(item.index))}
              />
            </View>
          </View>
        );
      case 'readyHeading':
        return listHeading(
          `${readyCount} ready to import`,
          ready.length > previewRows.length
            ? { label: showAllReady ? 'Show fewer' : 'View all', expanded: showAllReady, onPress: () => setShowAllReady((open) => !open) }
            : undefined,
        );
      case 'readyPreview':
        return <ReadyPreview rows={rows} included={review.included} indexes={previewRows} />;
      case 'ready':
        return rowCard(item.index);
    }
  }

  return (
    <GlassScreen style={[styles.flex, {paddingTop: insets.top }]}>
      <FlatList
        ref={listRef}
        data={items}
        keyExtractor={(item) => item.key}
        contentContainerStyle={padForTabBar(styles.listContent, accessibilityText ? bottomInset : bottomInset + barHeight + spacing.md)}
        scrollIndicatorInsets={{ bottom: accessibilityText ? 0 : bottomInset + barHeight }}
        // The target is further down than anything drawn yet: go near it, let it draw, then land on it.
        onScrollToIndexFailed={({ index, averageItemLength }) => {
          listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
          setTimeout(() => {
            if (index < items.length) listRef.current?.scrollToIndex({ index, viewPosition: 0, viewOffset: spacing.sm, animated: true });
          }, 100);
        }}
        // Rendering every row of a long statement up front is the difference between a list that
        // opens instantly and one that stalls; a card is a fixed shape, so windowing is safe here.
        initialNumToRender={12}
        windowSize={9}
        removeClippedSubviews
        ListHeaderComponent={
          <View>
            {header}
            <Text testID="review-promise" accessibilityRole="text" style={[styles.body, styles.section, { color: c.mutedInk }]}>
              {approvedAfterReview ? 'Our team has checked this statement. Nothing is added until you tap Import.' : 'Nothing is added until you tap Import.'}
            </Text>
            <View style={styles.section}>
              <ReviewSummary
                name={detected?.suggestedName ?? 'Statement'}
                // Only while the account is still to be settled; the line below names it otherwise.
                masked={fileIntoFolded ? null : detected?.accountNumberMasked ?? null}
                periodStart={chosenMonth ? chosenMonth.from : detected?.statementPeriodStart ?? null}
                periodEnd={chosenMonth ? chosenMonth.to : detected?.statementPeriodEnd ?? null}
                rows={rows}
                included={review.included}
              >
                {fileIntoFolded ? (
                  // Nothing in the form stands between the person and Import, so it is one line.
                  // "Change" opens the full form in place; a re-import's account is fixed.
                  <View testID="file-into-line" style={[styles.fileIntoLine, styles.fileIntoInCard, { borderTopColor: c.border }]}>
                    <Text style={[styles.body, styles.fileIntoText, { color: c.ink }]}>{`Import into: ${fileIntoName}`}</Text>
                    {!isReimport ? (
                      <Pressable
                        onPress={() => setFileIntoOpen(true)}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel="Change account"
                        style={styles.finishLater}
                      >
                        <Text style={[styles.body, { color: c.primary, fontWeight: '600' }]}>Change</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </ReviewSummary>
            </View>
            {checksFirst ? checksPanel : null}

            {reimportMonth ? (
              // Why a re-import lists one month of a longer file. The server sends only that month's rows.
              <View style={[styles.section, styles.limitNotice]} testID="reimport-only-month" accessibilityRole="text">
                <Text style={[styles.body, { color: c.ink }]}>{`Only ${reimportMonth} can be re-imported.`}</Text>
                <Text style={[styles.body, { color: c.muted }]}>
                  {`You imported only ${reimportMonth} from this statement. The Free plan imports one month per statement, so the other months in this file are left out. With Plus, you can re-import the whole statement.`}
                </Text>
                <Button label="See plans" variant="link" onPress={openPlans} />
              </View>
            ) : null}
            {freePlanLimit && !reimport && latestMonthOnly && latestMonth ? (
              // Chosen: what is being imported, why the rest is left out, and what Plus would do instead.
              // The keys keep the two notices apart. Without them React reuses the "Import only" button for
              // "See plans", and Android went on reading the old label aloud (seen on an emulator, 2026-12-24).
              <View key="month-chosen" style={[styles.section, styles.limitNotice]} testID="free-plan-limit-notice" accessibilityRole="text">
                <Text style={[styles.body, { color: c.ink }]}>{`Selected for import: ${latestMonth} (${latestMonthCount}).`}</Text>
                <Text style={[styles.body, { color: c.muted }]}>
                  The Free plan imports one month per statement, so the other months in this file are left out. With
                  Plus, you can import the whole statement in one go.
                </Text>
                <Button label="See plans" variant="link" onPress={openPlans} />
                <Button label="Undo" variant="link" onPress={undoLatestMonthOnly} />
              </View>
            ) : freePlanLimit && !reimport ? (
              <View
                key="over-limit"
                style={[styles.section, styles.limitNotice, { backgroundColor: c.warningBg }]}
                testID="free-plan-limit-notice"
                accessibilityRole="alert"
              >
                <Text style={[styles.body, { color: c.warningInk }]}>{freePlanLimit.message}</Text>
                <Text style={[styles.body, { color: c.warningInk }]}>
                  {latestMonth
                    ? `The Free plan imports one month per statement. Import just ${latestMonth} now, or upgrade to Plus to import the whole statement.`
                    : 'On the Free plan you can import a statement covering up to one month. Upload a shorter statement or upgrade to Plus.'}{' '}
                  Your upload stays under "Ready to review" for 48 hours.
                </Text>
                {latestMonth && (freePlanLimit.latestMonthRows ?? 0) > 0 ? (
                  <Button
                    label={`Import only ${latestMonth} (${latestMonthCount})`}
                    testID="import-latest-month"
                    onPress={chooseLatestMonthOnly}
                  />
                ) : null}
                <Button label="See plans" variant="link" onPress={openPlans} />
                {!limitOverridden ? (
                  <Button label="I've already upgraded" variant="link" onPress={() => setLimitOverridden(true)} />
                ) : null}
              </View>
            ) : null}

            {previousImport ? (
              <View style={styles.section} testID="previous-import-notice" accessibilityRole="text">
                <Text style={[styles.body, { color: c.ink }]}>
                  You already imported this file on {fmtDate(previousImport.importedAt) ?? previousImport.importedAt}
                  {previousImport.accountName ? ` into ${previousImport.accountName}` : ''}. Transactions already in Fynora
                  are marked as possible duplicates. You can still import them, but they may then count twice.
                </Text>
              </View>
            ) : null}

            {fileIntoFolded ? null : reimport ? (
              <Card style={styles.section}>
                <SectionHeading title="Import into" />
                {/* No choice to offer: a re-import replays this statement into the account it
                    already belongs to. Stated rather than hidden, so it is obvious where these
                    rows are going. */}
                <Text style={[styles.body, { color: c.ink }]}>{reimport.accountName}</Text>
                <Text style={[styles.body, { color: c.muted }]}>
                  The account this statement was originally imported into. We check for duplicates
                  against the transactions already in all your accounts, including those from the earlier
                  import.
                </Text>
              </Card>
            ) : (
            <Card style={styles.section}>
              <SectionHeading title="Import into" />
              <View style={styles.choiceRow}>
                {(['existing', 'new'] as AccountChoice[]).map((choice) => {
                  const disabled = choice === 'existing' && existingAccounts.length === 0;
                  const active = accountChoice === choice;
                  return (
                    <Pressable
                      key={choice}
                      disabled={disabled}
                      onPress={() => { hapticSelectionIfChanged(accountChoice, choice); setAccountChoice(choice); }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active, disabled }}
                      style={[
                        styles.choiceChip,
                        { borderColor: active ? c.primary : c.border, backgroundColor: active ? c.primaryLight : 'transparent' },
                        disabled && styles.choiceDisabled,
                      ]}
                    >
                      <Text style={[styles.choiceText, { color: active ? c.primary : c.muted }]}>
                        {choice === 'existing' ? 'An existing account' : 'A new account'}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              {accountsUnavailable ? (
                <Text style={[styles.helpText, { color: c.dangerInk }]}>
                  We couldn&apos;t load your existing accounts, so this can only go into a new account. If it belongs to an existing account, go back and try again.
                  If this statement belongs to an account you already have, go back and retry rather
                  than importing it here — filing it as new would split that account&apos;s history.
                </Text>
              ) : null}

              {accountChoice === 'existing' ? (
                existingAccounts.map((a) => {
                  const active = a.id === selectedAccountId;
                  // Bug fix, same shape as accountMatch.ts's filter above: an AA-linked account
                  // must be disabled here too, not just excluded from the auto-match -- otherwise
                  // a user who opens this list by hand can still pick it, and only discovers it's
                  // blocked after confirming and hitting AccountAggregatorGuard's 409.
                  const aaLinked = a.primarySource === 'ACCOUNT_AGGREGATOR';
                  return (
                    <Pressable
                      key={a.id}
                      disabled={aaLinked}
                      onPress={() => { hapticSelectionIfChanged(selectedAccountId, a.id); setSelectedAccountId(a.id); }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active, disabled: aaLinked }}
                      style={[
                        styles.accountRow,
                        { borderColor: active ? c.primary : c.border },
                        aaLinked && styles.accountRowDisabled,
                      ]}
                    >
                      <Text style={[styles.accountName, { color: c.ink }]} numberOfLines={largeText ? 2 : 1}>
                        {a.name}{aaLinked ? ' — Bank Sync active' : ''}
                      </Text>
                      {/* A figure nothing ever stated is never shown (lib/amountOwed.ts). */}
                      <Text style={[styles.body, { color: c.muted }]}>
                        {isBalanceUnknown(a) ? notKnown(a) : fmtCurrency(a.balance)}
                      </Text>
                    </Pressable>
                  );
                })
              ) : (
                <View>
                  <BankField
                    // A fresh field per staged statement, so the list opens again for the next
                    // one whose bank is unknown.
                    key={sessionId ?? 'no-session'}
                    value={newAccountBank}
                    onChange={chooseNewAccountBank}
                    hint={importBankHint(stagedBankSource, newAccountBank, prefilledBank)}
                    hintIsWarning={newAccountBank === null}
                    testID="import-bank"
                  />
                  {sameBankHint.length > 0 ? (
                    <View style={[styles.sameBankHint, { borderColor: c.border }]} testID="import-same-bank-hint">
                      <Text style={[styles.helpText, { color: c.ink }]}>
                        {sameBankHint.length === 1
                          ? `You already have ${sameBankHint[0].name} with this bank. Import into it instead?`
                          : `You already have ${sameBankHint.length} accounts like this with this bank. Import into one of them instead?`}
                      </Text>
                      <Button
                        label={sameBankHint.length === 1 ? `Use ${sameBankHint[0].name}` : 'Choose one'}
                        variant="link"
                        onPress={() => {
                          setAccountChoice('existing');
                          setSelectedAccountId(sameBankHint.length === 1 ? sameBankHint[0].id : '');
                        }}
                      />
                    </View>
                  ) : null}
                  <Text style={[styles.fieldLabel, { color: c.muted, marginTop: spacing.sm }]}>Account name</Text>
                  <TextInput
                    value={accountForm.name}
                    onChangeText={(name) => { setNameEdited(true); setAccountForm((f) => ({ ...f, name })); }}
                    placeholder="Imported account"
                    placeholderTextColor={c.muted}
                    accessibilityLabel="Account name"
                    style={[styles.input, { color: c.ink, borderColor: c.border, backgroundColor: c.inputBg }]}
                  />
                  <View style={styles.typeRow}>
                    {(['SAVINGS', 'CREDIT_CARD', 'WALLET', 'INVESTMENT'] as const).map((t) => {
                      const active = accountForm.accountType === t;
                      return (
                        <Pressable
                          key={t}
                          onPress={() => { hapticSelectionIfChanged(accountForm.accountType, t); setAccountForm((f) => ({ ...f, accountType: t })); }}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          style={[
                            styles.typeChip,
                            { borderColor: active ? c.primary : c.border, backgroundColor: active ? c.primaryLight : 'transparent' },
                          ]}
                        >
                          <Text style={[styles.typeText, { color: active ? c.primary : c.muted }]}>
                            {t === 'CREDIT_CARD' ? 'Credit Card' : t.charAt(0) + t.slice(1).toLowerCase()}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {chosenMonth && chosenMonth.opening != null ? (
                    // The month's own opening, read off the statement: the import records it whatever
                    // is typed, so it is shown, not asked for (break-test 2026-11-25).
                    <>
                      <Text style={[styles.fieldLabel, { color: c.muted, marginTop: spacing.sm }]}>
                        {`Opening balance on ${fmtDate(chosenMonth.from) ?? chosenMonth.from} (from the statement)`}
                      </Text>
                      <TextInput
                        value={String(chosenMonth.opening)}
                        editable={false}
                        accessibilityLabel={`Opening balance on ${fmtDate(chosenMonth.from) ?? chosenMonth.from}`}
                        testID="latest-month-opening"
                        style={[styles.input, { color: c.muted, borderColor: c.border, backgroundColor: c.inputBg }]}
                      />
                      {chosenMonth.closing != null ? (
                        <Text style={[styles.helpText, { color: c.muted, marginTop: 4 }]} testID="latest-month-closing">
                          {`Closing balance on ${fmtDate(chosenMonth.to) ?? chosenMonth.to}: ${fmtCurrency(chosenMonth.closing)}.`}
                        </Text>
                      ) : null}
                    </>
                  ) : (
                  <>
                  <Text style={[styles.fieldLabel, { color: c.muted, marginTop: spacing.sm }]}>
                    {chosenMonth ? 'Opening balance at the start of the statement' : 'Opening balance'}
                    {detected?.openingBalance == null
                      && accountForm.accountType === 'CREDIT_CARD'
                      && detected?.totalAmountDue != null
                      ? ' (estimated from total due)'
                      : ''}
                  </Text>
                  <TextInput
                    value={accountForm.openingBalance}
                    onChangeText={(openingBalance) => setAccountForm((f) => ({ ...f, openingBalance }))}
                    placeholder="0"
                    placeholderTextColor={c.muted}
                    keyboardType="decimal-pad"
                    accessibilityLabel={chosenMonth ? 'Opening balance at the start of the statement' : 'Opening balance'}
                    style={[styles.input, { color: c.ink, borderColor: c.border, backgroundColor: c.inputBg }]}
                  />
                  {chosenMonth ? (
                    <Text style={[styles.helpText, { color: c.muted, marginTop: 4 }]} testID="carried-opening-note">
                      {`Fynora carries it forward to ${fmtDate(chosenMonth.from) ?? chosenMonth.from} using the statement's earlier transactions.`}
                    </Text>
                  ) : null}
                  {detected?.openingBalance == null
                    && accountForm.accountType === 'CREDIT_CARD'
                    && detected?.totalAmountDue != null ? (
                    <Text style={[styles.helpText, { color: c.muted, marginTop: 4 }]}>
                      We couldn&apos;t read or check the previous balance, so we worked it out from the
                      total amount due ({fmtCurrency(detected.totalAmountDue)}) minus these transactions.
                      Check it against your statement before you confirm.
                    </Text>
                  ) : null}
                  </>
                  )}
                  {accountForm.accountType === 'CREDIT_CARD' ? (
                    <View style={styles.creditCardFields}>
                      <Text style={[styles.fieldLabel, { color: c.muted }]}>Credit limit</Text>
                      <TextInput
                        value={accountForm.creditLimit}
                        onChangeText={(creditLimit) => setAccountForm((f) => ({ ...f, creditLimit }))}
                        placeholder="0"
                        placeholderTextColor={c.muted}
                        keyboardType="decimal-pad"
                        accessibilityLabel="Credit limit"
                        style={[styles.input, { color: c.ink, borderColor: c.border, backgroundColor: c.inputBg }]}
                      />
                      <Text style={[styles.fieldLabel, { color: c.muted }]}>Payment due date</Text>
                      <TextInput
                        value={accountForm.dueDate}
                        onChangeText={(dueDate) => setAccountForm((f) => ({ ...f, dueDate }))}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={c.muted}
                        accessibilityLabel="Payment due date"
                        style={[styles.input, { color: c.ink, borderColor: c.border, backgroundColor: c.inputBg }]}
                      />
                    </View>
                  ) : null}
                </View>
              )}
              {holderClaimAvailable() ? (
                <View style={[styles.savePasswordRow, { marginTop: spacing.md }]}>
                  <View style={styles.savePasswordText}>
                    <Text style={[styles.fieldLabel, { color: c.ink }]}>
                      This is my account. Save my name ({fullName}) as the account holder.
                    </Text>
                    <Text style={[styles.helpText, { color: c.muted }]}>
                      We couldn&apos;t read the account holder&apos;s name from this statement.
                    </Text>
                  </View>
                  <AppSwitch
                    value={claimHolder}
                    onValueChange={setClaimHolder}
                    trackColor={{ true: c.primary, false: c.border }}
                    thumbColor={claimHolder ? c.onPrimary : undefined}
                    accessibilityLabel="This is my account"
                    testID="import-claim-holder"
                  />
                </View>
              ) : null}
              {askAmountOwed ? (
                <AmountOwedQuestion
                  value={amountOwed}
                  onChange={setAmountOwed}
                  skipped={amountOwedSkipped}
                  onSkip={() => setAmountOwedSkipped(true)}
                  onUndoSkip={() => setAmountOwedSkipped(false)}
                />
              ) : null}
            </Card>
            )}
          </View>
        }
        renderItem={({ item }) => reviewItem(item)}
        ListFooterComponent={
          <View>
            {guesses > 0 ? (
              <Text testID="category-guesses" style={[styles.body, styles.section, { color: c.muted }]}>
                {guesses === 1
                  ? '1 category may need changing; you can change it after importing'
                  : `${guesses} categories may need changing; you can change them after importing`}
              </Text>
            ) : null}

            {/* "Never lose information": rows the parser couldn't read are shown rather than
                silently dropped, even though they can never be imported. */}
            {unparseableRows.length > 0 ? (
              <Card style={styles.section}>
                <SectionHeading title={`${unparseableRows.length} rows couldn't be read`} />
                <Text style={[styles.body, { color: c.muted }]}>
                  They won&apos;t be imported. Check them against your statement.
                </Text>
                {unparseableRows.slice(0, 5).map((u, i) => (
                  <Text key={i} style={[styles.unparseable, { color: c.muted }]} numberOfLines={2}>
                    {u.reason}
                  </Text>
                ))}
              </Card>
            ) : null}

            {checksFirst ? null : checksPanel}

            <View style={styles.actions}>
              {newAccountBankMissing ? (
                <Text
                  style={[styles.gateNotice, { color: c.warningInk, backgroundColor: c.warningBg }]}
                  testID="import-bank-gate-notice"
                >
                  Choose the new account&apos;s bank above, or Other bank, before this can be imported.
                </Text>
              ) : null}
              {/* The Import button is in the pinned bar below the list, or here at the largest
                  text sizes (ACCESSIBILITY_TEXT_FONT_SCALE). */}
              {accessibilityText ? importBar : null}
            </View>
          </View>
        }
      />

      {accessibilityText ? null : importBar}

      <OptionPickerModal
        visible={categoryPickerFor !== null}
        title="Category"
        options={categories}
        selected={categoryPickerFor !== null ? chosenCategory[categoryPickerFor] : null}
        onSelect={(category) => {
          setChosenCategory((prev) =>
            prev.map((v, i) => (i === categoryPickerFor ? category : v))
          );
          setCategoryPickerFor(null);
        }}
        onClose={() => setCategoryPickerFor(null)}
      />
    </GlassScreen>
  );
}


const styles = StyleSheet.create({
  unfinishedCard: { marginTop: spacing.md },
  readyCard: { marginBottom: spacing.md },
  unfinishedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // At accessibility text sizes (ACCESSIBILITY_TEXT_FONT_SCALE) the buttons go under the name.
  unfinishedRowStacked: { flexDirection: 'column', alignItems: 'flex-start', gap: spacing.sm },
  // Nothing follows it in the card, so no line under it.
  unfinishedRowLast: { borderBottomWidth: 0, paddingBottom: 0 },
  unfinishedMain: { flex: 1, marginRight: spacing.sm },
  unfinishedName: { fontSize: 14, fontWeight: '600' },
  unfinishedMeta: { fontSize: 12, marginTop: 2 },
  // Wraps: at the largest text sizes "Finish on the web" and "Discard" do not fit one line.
  unfinishedActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.md, rowGap: spacing.sm },
  unfinishedAction: { fontSize: 13, fontWeight: '600' },
  flex: { flex: 1 },
  padded: { paddingHorizontal: spacing.md },
  listContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.xl },
  title: { fontSize: 22, fontWeight: '700', marginBottom: spacing.md },
  // Wraps: at large text sizes the title and "Finish later" do not fit one line.
  reviewTitleRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.sm },
  reviewTitle: { marginBottom: 0, flexShrink: 1 },
  finishLater: { minHeight: 44, justifyContent: 'center' },
  section: { marginBottom: spacing.sm },
  body: { fontSize: 13, lineHeight: 19 },
  errorCard: { marginBottom: spacing.sm },
  errorText: { fontSize: 13, lineHeight: 19 },
  fileWrap: { gap: spacing.ms },
  // Separate facts, so a gap between them: together they read as one paragraph.
  beforeChoosing: { gap: spacing.sm },
  chooseFile: { marginTop: spacing.md },
  reviewOffer: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md, gap: spacing.sm },
  savePasswordRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  savePasswordText: { flex: 1, gap: 2 },
  savePasswordLine: { alignItems: 'center' },
  helpText: { fontSize: 12, lineHeight: 17 },
  otherWays: { marginTop: spacing.sm },
  otherWaysRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md },
  choiceRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  choiceChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 10,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  choiceDisabled: { opacity: 0.4 },
  choiceText: { fontSize: 12, fontWeight: '600', textAlign: 'center' },
  accountRow: {
    borderWidth: 1,
    borderRadius: radius.md,
    padding: 12,
    marginBottom: 6,
    minHeight: 44,
    justifyContent: 'center',
  },
  accountRowDisabled: { opacity: 0.4 },
  accountName: { fontSize: 14, fontWeight: '500' },
  fieldLabel: { fontSize: 12, fontWeight: '500', marginBottom: 6 },
  // The same geometry as `input` below, split so the Show/Hide toggle sits inside the field's
  // border -- mirrors TextField's inputRow/input/toggle.
  passwordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  passwordInput: { flex: 1, fontSize: 15, paddingVertical: 12 },
  passwordToggle: { fontSize: 13, fontWeight: '600', paddingLeft: 8 },
  input: {
    borderWidth: 1,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    minHeight: 48,
    fontSize: 15,
  },
  typeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm },
  creditCardFields: { marginTop: spacing.sm },
  sameBankHint: {
    marginTop: spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  typeChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 14,
    minHeight: 40,
    justifyContent: 'center',
  },
  typeText: { fontSize: 12, fontWeight: '600' },
  rowsTitle: { fontSize: 15, fontWeight: '700' },
  listHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', alignContent: 'center', justifyContent: 'space-between', columnGap: spacing.sm, minHeight: 44, marginTop: spacing.sm },
  listHeadingText: { flexShrink: 1 },
  looksRight: { alignItems: 'flex-start', marginTop: -spacing.xs, marginBottom: spacing.sm },
  fileIntoLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  fileIntoText: { flex: 1 },
  fileIntoInCard: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: spacing.sm, paddingTop: spacing.xs },
  importBar: { position: 'absolute', left: spacing.sm, right: spacing.sm },
  importBarInList: { marginTop: spacing.sm },
  unparseable: { fontSize: 12, marginTop: 6 },
  actions: { marginTop: spacing.md },
  // Button has no margin of its own, so the stack carries the space between "Sort N questions"
  // and "Import another"; without it the two sat edge to edge. The gap also puts "View in Ledger"
  // spacing.sm below the last button, which its own marginTop used to do.
  summaryActions: { marginTop: spacing.md, gap: spacing.sm },
  limitNotice: {
    padding: 10,
    borderRadius: radius.md,
    gap: spacing.xs,
  },
  gateNotice: {
    fontSize: 12,
    fontWeight: '500',
    padding: 10,
    borderRadius: radius.md,
    marginBottom: spacing.sm,
    overflow: 'hidden',
  },
  doneTotals: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, marginTop: spacing.xs },
  doneTotal: { fontSize: 15, fontWeight: '600' },
  doneChanges: { marginTop: spacing.md },
  inviteCard: { marginTop: spacing.md },
  warnings: { marginTop: spacing.sm, gap: 4 },
});
