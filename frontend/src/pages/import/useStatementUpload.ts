import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { importApi, importJobsApi, type ActivationMoment, type ImportJobProgress } from '../../api/endpoints';
import { ACCOUNT_LIMIT_REACHED, EMPTY_FILE, PDF_PASSWORD_INVALID, PDF_PASSWORD_REQUIRED, STATEMENT_PERIOD_TOO_LONG } from '../../api/errorCodes';
import {
  SERVER_FAILURE_MESSAGE, UNREAD_LAYOUT_MESSAGE, UNSUPPORTED_FILE_MESSAGE, importFailureMessage, importFailureTitle,
  isStatementRefusal, isUnreadStatementLayout,
} from '../../api/importFailureMessages';
import { isHeld, isSettled } from '../../lib/importJob';

/** The server's own limit (spring.servlet.multipart.max-file-size). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** How long the password of a held upload survives with the page in the background before it is
 *  forgotten: long enough to switch tabs and come back, no longer. */
export const HELD_PASSWORD_BACKGROUND_MS = 5 * 60 * 1000;

export interface Refusal {
  kind: 'refused';
  title: string;
  message: string;
  /** Something the person can put right, and not a failure of ours. */
  amber: boolean;
  upgrade: boolean;
  ask: ActivationMoment | null;
  /** The same file, where sending it again may work. */
  again: File | null;
}
export type UploadState =
  | { kind: 'choose' }
  | { kind: 'uploading'; fileName: string; percent: number }
  /** In the queue; `over` once it is held or has failed, so another file can be chosen. */
  | { kind: 'job'; jobId: string; over: false | 'held' | 'failed' }
  | { kind: 'locked'; file: File; wrong: boolean; busy: boolean }
  /** It opened, but its layout is not known: "Keep password and send for review". */
  | { kind: 'review-offer'; file: File; busy: boolean }
  | Refusal;

interface UploadError {
  response?: { status: number; data?: { errorCode?: string; message?: string; userActionRequired?: boolean; details?: unknown } };
}

const refusal = (title: string, message: string, over: Partial<Refusal> = {}): Refusal =>
  ({ kind: 'refused', title, message, amber: false, upgrade: false, ask: null, again: null, ...over });

const isPdf = (file: File) => file.name.toLowerCase().endsWith('.pdf');

/** What is wrong with the choice before anything is sent, or null. The server checks all of it again. */
function wrongChoice(files: File[]): Refusal | null {
  if (files.length > 1) return refusal('Choose one file', 'One statement at a time. Choose one file.', { amber: true });
  const [file] = files;
  if (!isPdf(file) && !file.name.toLowerCase().endsWith('.csv')) return refusal("This file type doesn't work", UNSUPPORTED_FILE_MESSAGE, { amber: true });
  if (file.size === 0) return refusal(importFailureTitle(EMPTY_FILE)!, importFailureMessage(EMPTY_FILE)!, { amber: true });
  if (file.size > MAX_FILE_BYTES) {
    // Rounded up, so a file just over the limit never reads as "10 MB".
    const size = Math.ceil((file.size / (1024 * 1024)) * 10) / 10;
    return refusal('This file is too big', `${file.name} is ${size} MB. Files can be up to 10 MB. Nothing was uploaded.`, { amber: true });
  }
  return null;
}

/** Why the server did not take the file, in the words for that reason. */
function refusalFor(e: UploadError, file: File): Refusal {
  if (!e.response) {
    return refusal("We couldn't upload your statement", "We couldn't upload your statement. Check your internet connection and try again.", { again: file });
  }
  const { status, data } = e.response;
  const code = data?.errorCode;
  const refused = isStatementRefusal(code);
  // Asked only when the statement was refused, never after a crash, a rate limit or an expired sign-in.
  const ask = refused ? 'REFUSED' as const : null;
  const mayWork = !refused && (status >= 500 || status === 429) ? file : null;
  const title = importFailureTitle(code) ?? "We couldn't read this file";
  if (isUnreadStatementLayout(code, data?.details)) return refusal("We couldn't read this statement", UNREAD_LAYOUT_MESSAGE, { ask: 'REFUSED', again: file });
  const known = importFailureMessage(code);
  if (known) return refusal(title, known, { amber: !!data?.userActionRequired, ask, again: mayWork });
  if (!data?.message && status >= 500) return refusal("We couldn't upload your statement", SERVER_FAILURE_MESSAGE, { again: file });
  return refusal(title, data?.message ?? (isPdf(file)
    ? "We couldn't read this PDF. Download a fresh copy from your bank and try again."
    : "We couldn't read this CSV file. Download a fresh copy from your bank and try again."),
  { upgrade: code === ACCOUNT_LIMIT_REACHED || code === STATEMENT_PERIOD_TOO_LONG, ask, again: mayWork });
}

/**
 * Sends a chosen statement and says where it is. Both ways in, the queue and the direct one, end in
 * `onReady` with the import to open.
 */
export function useStatementUpload({ onReady, onFileChosen, followOnOpen }: {
  onReady: (sessionId: string) => void;
  /** Once, before any check: a file that is then refused was still chosen. */
  onFileChosen: () => void;
  /** Pick up a statement still being read, after a refresh. */
  followOnOpen: boolean;
}) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<UploadState>({ kind: 'choose' });
  const [canKeepPassword, setCanKeepPassword] = useState(false);
  // Asked to keep the password of a file that turned out not to be locked: said, not left to be believed.
  const [passwordNotKept, setPasswordNotKept] = useState(false);
  // The password typed for an upload the accuracy check then held, in memory for that one job, so it can
  // be given to our team with one tap. Forgotten on every way out. Never written anywhere.
  const [held, setHeld] = useState<{ jobId: string; password: string } | null>(null);
  const offered = useRef<string | null>(null);
  const queued = useRef(false);
  const chosen = useRef(false);
  // Goes up with each file and each start over, so an answer to an earlier one is dropped.
  const turn = useRef(0);
  const now = useRef({ state, onReady, onFileChosen });
  now.current = { state, onReady, onFileChosen };

  useEffect(() => () => { turn.current++; }, []);

  // Asked before the first file: finding out from a refusal would send the whole file twice. When this
  // fails the direct way is used, which every server has.
  useEffect(() => {
    importJobsApi.availability().then((a) => {
      queued.current = a.asyncImportAvailable;
      setCanKeepPassword(a.asyncImportAvailable && a.savePasswordAvailable === true);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!followOnOpen) return;
    const asked = turn.current;
    importJobsApi.recent().then((jobs) => {
      const [reading] = jobs.filter((j) => !isSettled(j)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (reading && turn.current === asked) setState({ kind: 'job', jobId: reading.jobId, over: false });
    }).catch(() => {});
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const jobId = state.kind === 'job' ? state.jobId : null;
  useEffect(() => { if (held && held.jobId !== jobId) setHeld(null); }, [held, jobId]);
  useEffect(() => {
    if (!held) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') timer ??= setTimeout(() => setHeld(null), HELD_PASSWORD_BACKGROUND_MS);
      else if (timer !== null) { clearTimeout(timer); timer = null; }
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== null) clearTimeout(timer);
    };
  }, [held]);

  const follow = useCallback((id: string) => {
    setState({ kind: 'job', jobId: id, over: false });
    void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
  }, [queryClient]);

  const send = useCallback(async (file: File, password?: string, keep = false) => {
    const mine = ++turn.current;
    const current = () => turn.current === mine;
    const progress = (percent: number) => {
      if (current()) setState((s) => (s.kind === 'uploading' ? { ...s, percent } : s));
    };
    offered.current = null;
    setPasswordNotKept(false);
    // With a password, the screen it was typed on stays, busy.
    setState((s) => (password && (s.kind === 'locked' || s.kind === 'review-offer') ? { ...s, busy: true } : { kind: 'uploading', fileName: file.name, percent: 0 }));
    try {
      // A password goes to the queue only when it may be kept: the worker opens the file later, with
      // nobody to ask. Otherwise it is used once, on the direct way.
      if (queued.current && (!password || keep)) {
        const accepted = await importJobsApi.submit(file, progress, keep ? { password: password! } : undefined);
        if (!current()) return;
        setPasswordNotKept(keep && accepted.passwordSaved === false);
        follow(accepted.jobId);
        return;
      }
      const res = isPdf(file) ? await importApi.stagePdf(file, progress, password) : await importApi.stageCsv(file, progress);
      if (!current()) return;
      if (res.heldForReviewJobId) {
        if (password) setHeld({ jobId: res.heldForReviewJobId, password });
        follow(res.heldForReviewJobId);
        return;
      }
      now.current.onReady(res.sessionId);
    } catch (e) {
      if (!current()) return;
      const error = e as UploadError;
      const code = error.response?.data?.errorCode;
      if (keep && code === PDF_PASSWORD_REQUIRED) {
        // Keeping passwords was switched off after this page asked. Stop offering it, and send the file
        // once more on the way that keeps nothing.
        setCanKeepPassword(false);
        await send(file, password, false);
      } else if (code === PDF_PASSWORD_REQUIRED || code === PDF_PASSWORD_INVALID) {
        setState({ kind: 'locked', file, wrong: code === PDF_PASSWORD_INVALID, busy: false });
      } else if (password && canKeepPassword && isUnreadStatementLayout(code, error.response?.data?.details)) {
        offered.current = password;
        setState({ kind: 'review-offer', file, busy: false });
      } else {
        setState(refusalFor(error, file));
      }
    }
  }, [canKeepPassword, follow]);

  const choose = useCallback((files: File[]) => {
    const s = now.current.state;
    const busy = s.kind === 'uploading' || (s.kind === 'job' && !s.over) || ((s.kind === 'locked' || s.kind === 'review-offer') && s.busy);
    if (busy || files.length === 0) return;
    if (!chosen.current) {
      chosen.current = true;
      now.current.onFileChosen();
    }
    const wrong = wrongChoice(files);
    if (wrong) {
      turn.current++;
      offered.current = null;
      setState(wrong);
      return;
    }
    void send(files[0]);
  }, [send]);

  const submitPassword = useCallback((password: string, keep: boolean) => {
    const s = now.current.state;
    if (s.kind === 'locked' && !s.busy && password) void send(s.file, password, keep && canKeepPassword);
  }, [send, canKeepPassword]);

  const sendForReview = useCallback(() => {
    const s = now.current.state;
    if (s.kind === 'review-offer' && !s.busy && offered.current) void send(s.file, offered.current, true);
  }, [send]);

  const reset = useCallback(() => {
    turn.current++;
    offered.current = null;
    setPasswordNotKept(false);
    setState({ kind: 'choose' });
  }, []);

  /** The job stopped with nothing to check. Cancelling needs no explanation; a failure and a hold stay to be read. */
  const jobEnded = useCallback((job: Pick<ImportJobProgress, 'status'>) => {
    const over = job.status === 'FAILED' ? 'failed' as const : isHeld(job) ? 'held' as const : null;
    // How many are with our team is counted from this list.
    void queryClient.invalidateQueries({ queryKey: ['import-jobs-recent'] });
    if (over) setState((s) => (s.kind === 'job' ? { ...s, over } : s));
    else reset();
  }, [reset, queryClient]);

  const forgetHeldPassword = useCallback(() => setHeld(null), []);

  return {
    state, choose, submitPassword, sendForReview, reset, jobEnded, canKeepPassword, passwordNotKept,
    heldPassword: held && held.jobId === jobId ? held.password : null, forgetHeldPassword,
  };
}
