import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Circle, CircleCheck } from 'lucide-react';
import { importJobsApi, type ImportJobProgress, type ImportJobTimeline } from '../api/endpoints';
import { importFailureMessage, importFailureTitle } from '../api/importFailureMessages';
import {
  HELD_OVERDUE_DETAIL, canAddHeldPassword, failureReason, heldDetail, isCancellable, isHeld, isSettled,
  isWaitingForPassword, label, percent, stageLabel,
} from '../lib/importJob';
import { dayAndTime } from '../pages/import/importText';
import { HeldPasswordPanel } from './HeldPasswordPanel';

/**
 * A queued import, while it happens.
 *
 * <b>Why this exists.</b> The synchronous path holds the request open for the whole parse — measured
 * at 79 seconds for a 5,000-row statement — during which the user has a spinner and no way to tell
 * "slow" from "hung", and closing the tab loses the work. This screen is the other half of the
 * durable queue: the job survives the browser, so the person who started it can watch it, leave it,
 * or stop it.
 *
 * <b>Polling, not a socket.</b> One small GET against a flow measured in seconds is cheaper to run
 * and far cheaper to operate than the WebSocket or SSE it would otherwise take.
 *
 * <b>The schedule is the product decision, not an implementation detail.</b> This used to poll once
 * immediately and then every 1500 ms, and the measurement in
 * `docs/engineering/performance/queue-overhead-2026-08-08.md` found that the interval — not the
 * queue — was ~98% of the penalty for queueing a small statement. The server-side difference for a
 * 3-row CSV was 19 ms synchronous against 40 ms queued, which nobody can perceive; the wait was
 * entirely the client not looking.
 *
 * The immediate poll did not help, and could not: it fires when the job has just been accepted and
 * no worker has touched it, so it always reads QUEUED. Its only effect was to make the *second*
 * poll — at 1500 ms — the first one that could observe a finished job.
 *
 * So the first real look is at 100 ms, and the interval grows from there to the 1500 ms this was
 * always written for. A small statement is finished well inside the first step; a large one backs
 * off to the same cost as before within five polls. {@link POLL_SCHEDULE_MS} is exported because
 * the test asserts the schedule, and because a number chosen from a measurement should be findable
 * from the measurement.
 *
 * <b>Stops on settle.</b> A terminal job never changes again, so polling past it is pure waste; the
 * timer is cleared the moment one arrives, and on unmount, so a user who navigates away mid-import
 * leaves no timer behind.
 */

/**
 * Delay before each poll, in order; the last value repeats for the life of the job.
 *
 * Starts at 100 ms because the measured completion for a small statement is ~40 ms — the first look
 * should land after the work is plausibly done, not while it is provably not. Reaches 1500 ms at the
 * fifth poll, so a long import costs no more requests than it did before: five extra GETs in the
 * first 3 seconds, and identical behaviour thereafter.
 */
export const POLL_SCHEDULE_MS = [100, 200, 400, 800, 1500] as const;

/** The stages the reader really goes through (ImportJobWorker stops at ANALYZING), after the upload. */
const STAGES = ['PARSING', 'ANALYZING'] as const;

/** What a held statement is waiting for, and until when. A time only when the server gives one. */
function HeldText({ job }: { job: ImportJobProgress }) {
  if (isWaitingForPassword(job)) return <p className="import-line">{heldDetail(job)}</p>;
  if (job.holdOverdue) return <p className="import-line">{HELD_OVERDUE_DETAIL}</p>;
  return (
    <>
      <p className="import-line">Our team is checking by hand that every payment was read correctly.</p>
      <p className="import-line">
        {job.holdDueAt ? `We'll finish by ${dayAndTime(job.holdDueAt)}, and notify you.` : "We'll notify you as soon as it's done."}
        {' '}Then you check it and add it. Until then it stays in Statement History.
      </p>
    </>
  );
}

/** Why the reading failed. The reason code is only on the timeline; without it, the server's own sentence. */
function FailedText({ job, titleRef }: { job: ImportJobProgress; titleRef?: Ref<HTMLHeadingElement> }) {
  const [timeline, setTimeline] = useState<ImportJobTimeline | null>(null);
  useEffect(() => {
    let live = true;
    importJobsApi.timeline(job.jobId).then((t) => { if (live) setTimeline(t); }).catch(() => {});
    return () => { live = false; };
  }, [job.jobId]);
  const written = timeline?.resolutionMessage?.trim();
  return (
    <>
      <h2 ref={titleRef} tabIndex={-1} className="import-title" data-testid="import-failure-title">
        {written ? 'An update on your statement' : importFailureTitle(timeline?.failureCode) ?? "We couldn't read this statement"}
      </h2>
      <p className="import-line">{job.fileName}</p>
      <p className={`import-line ${job.userStatus === 'ACTION_REQUIRED' ? 'is-amber' : 'is-red'}`} data-testid="import-failure-reason">
        {written ?? importFailureMessage(timeline?.failureCode) ?? failureReason(job)}
      </p>
    </>
  );
}

/** The content of the import page's dark card while a statement is read, held or failed. */
export function ImportProgress({
  jobId,
  titleRef,
  actions,
  onReady,
  onGaveUp,
  rememberedPassword,
  onForgetPassword,
}: {
  jobId: string;
  titleRef?: Ref<HTMLHeadingElement>;
  /** What to do next, once the job is over. */
  actions?: ReactNode;
  /** The password typed for this upload, while the page still has it: offered to a locked hold
   *  with one tap (HeldPasswordPanel). */
  rememberedPassword?: string | null;
  /** Drop `rememberedPassword` -- used, declined, or of no use to this job. */
  onForgetPassword?: () => void;
  /** The job finished with rows to review. Carries the session the review screen loads. */
  onReady: (sessionId: string) => void;
  /** The job ended with nothing to review — failed, or cancelled by this user. */
  onGaveUp: (job: ImportJobProgress) => void;
}) {
  const [job, setJob] = useState<ImportJobProgress | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [pollError, setPollError] = useState<string | null>(null);
  // Held in a ref, not state: the callbacks are called from inside the polling effect and must not
  // be part of its dependency list, or a parent that re-renders would tear down and restart the
  // interval on every render.
  const settled = useRef(false);

  useEffect(() => {
    settled.current = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll = 0;
    let stopped = false;

    const stop = () => {
      stopped = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };

    // A chained timeout rather than setInterval, because the delay changes between polls and
    // because it cannot overlap: the next one is scheduled after the previous request settles, so a
    // slow response delays the next poll instead of stacking another on top of it.
    const schedule = () => {
      if (stopped) return;
      const delay = POLL_SCHEDULE_MS[Math.min(poll, POLL_SCHEDULE_MS.length - 1)];
      poll += 1;
      timer = setTimeout(() => void tick(), delay);
    };

    const tick = async () => {
      try {
        const next = await importJobsApi.progress(jobId);
        if (stopped) return;
        setJob(next);
        setPollError(null);
        if (!isSettled(next) || settled.current) {
          schedule();
          return;
        }
        // Guarded, because two ticks can be in flight when the job settles and calling back twice
        // would advance the parent's step twice.
        settled.current = true;
        stop();
        if (next.status === 'COMPLETED' && next.importSessionId) onReady(next.importSessionId);
        else onGaveUp(next);
      } catch {
        // A blip mid-poll is not a failed import: the job is on the server either way, and the next
        // tick will pick it up. Said out loud rather than hidden, so a genuinely dead connection
        // does not look like a stalled import. Keeps polling -- backing off, not giving up.
        if (stopped) return;
        setPollError('We lost connection to Fynora and are trying again. Your import keeps running on our side.');
        schedule();
      }
    };

    schedule();
    return stop;
    // onReady/onGaveUp are deliberately not dependencies -- see the ref above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  async function cancel() {
    setCancelling(true);
    try {
      const cancelled = await importJobsApi.cancel(jobId);
      setJob(cancelled);
      if (isSettled(cancelled) && !settled.current) {
        settled.current = true;
        onGaveUp(cancelled);
      }
    } catch (e: any) {
      // 409 is the interesting one: the import finished or moved past the point of no return while
      // the user was reaching for the button. The server's message says which, and it is a real
      // answer rather than a generic failure -- so it is shown as-is and the next poll corrects the
      // rest of the screen.
      setPollError(e.response?.data?.message ?? "We couldn't cancel this import. Refresh to see where it stands, then try again.");
    } finally {
      setCancelling(false);
    }
  }

  // A remembered password is only for a locked hold that can take it. Once the job has settled any
  // other way it is of no use, so it is not kept in memory a moment longer.
  useEffect(() => {
    if (rememberedPassword && job && isSettled(job) && !canAddHeldPassword(job)) onForgetPassword?.();
    // onForgetPassword is a parent callback, like onReady above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job, rememberedPassword]);

  const over = job !== null && isSettled(job);
  const pct = job ? percent(job) : null;
  const at = job ? (STAGES as readonly string[]).indexOf(job.status) : -1;

  return (
    <div data-testid="import-progress">
      {job?.status === 'FAILED' && <FailedText job={job} titleRef={titleRef} />}
      {job && isHeld(job) && (
        <>
          <h2 ref={titleRef} tabIndex={-1} className="import-title">{label(job)}</h2>
          <p className="import-line">{job.fileName}, uploaded {dayAndTime(job.createdAt)}</p>
          <p className="import-line is-strong">Nothing has been added yet.</p>
          <HeldText job={job} />
        </>
      )}
      {!over && (
        <>
          <h2 ref={titleRef} tabIndex={-1} className="import-title">Reading your statement</h2>
          {job && <p className="import-line">{job.fileName}</p>}
          {/* No length until the payments have been counted: a bar at 0% reads as "nothing is happening". */}
          <div
            className={`import-bar${pct === null ? ' is-waiting' : ''}`} role="progressbar" aria-label="Reading your statement"
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}
          >
            <i style={pct === null ? undefined : { width: `${pct}%` }} />
          </div>
          <ul className="import-stages">
            <li className="is-done"><CircleCheck size={16} aria-hidden="true" />Uploaded</li>
            {STAGES.map((stage, i) => (
              <li key={stage} className={i < at ? 'is-done' : i === at ? 'is-now' : ''} aria-current={i === at ? 'step' : undefined}>
                {i < at ? <CircleCheck size={16} aria-hidden="true" /> : <Circle size={16} aria-hidden="true" />}
                {stageLabel(stage)}{i === at && pct !== null ? `, ${job!.rowsProcessed} of ${job!.rowsTotal}` : ''}
              </li>
            ))}
          </ul>
          <p className="import-line text-[13px]">You can close this page. It will be waiting for you here.</p>
          {job && isCancellable(job) && (
            <button type="button" onClick={() => void cancel()} disabled={cancelling} className="flow-link min-h-[44px] disabled:opacity-60">
              {cancelling ? 'Cancelling…' : 'Cancel'}
            </button>
          )}
        </>
      )}
      {job && (
        <div className="import-inset">
          <HeldPasswordPanel job={job} rememberedPassword={rememberedPassword} onForget={onForgetPassword} onJob={setJob} />
        </div>
      )}
      {pollError && <p className="import-line is-amber" role="status">{pollError}</p>}
      {over && actions}
    </div>
  );
}
