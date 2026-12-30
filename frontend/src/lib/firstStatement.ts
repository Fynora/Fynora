import type { ImportJobProgress, ImportSessionSummary } from '../api/endpoints';
import type { MoneyFlow } from '../types';
import {
  canAddHeldPassword, failureReason, heldDetail, HELD_OVERDUE_DETAIL, isHeld, isReviewable, isReviewExpired, isSettled,
  isWaitingForPassword, label, REVIEW_EXPIRED_DETAIL,
} from './importJob';
import { spanText } from './statementTimeline';

// What the dashboard says while there is no month to show, as before the first statement: where the customer's own upload is, or how to
// begin. One upload is shown, the one that needs the customer most; the rest are in Statement History. The phone
// app keeps this same file in mobile/src/lib/firstStatement.ts; firstStatement.test.ts holds the two together.

/** import: choose a file. review: open the check. password: where the password is added. upload: this upload's own story. */
export interface FirstStatementAction { does: 'import' | 'review' | 'password' | 'upload'; label: string }

export interface FirstStatementCard {
  kind: 'none' | 'ready' | 'password' | 'reading' | 'team' | 'onHold' | 'failed' | 'expired';
  /** The review (`ready`) or the upload that is shown. */
  id: string | null;
  title: string;
  line: string;
  /** The one thing to do. */
  button: FirstStatementAction | null;
  link: FirstStatementAction | null;
  note: string | null;
  /** The way from file to dashboard, or null when this file is not on it. */
  steps: string[] | null;
  /** The place on that way, from 0. */
  step: number;
  /** you: the step waits for the customer. moving: it is under way. */
  look: 'now' | 'you' | 'moving';
  /** What the example month is called, or null for no example. */
  example: string | null;
}

const STEPS = ['Uploaded', 'Read', 'Checked by you', 'On your dashboard'];
const TEAM_STEPS = ['Uploaded', 'Checked by our team', 'Checked by you', 'On your dashboard'];
const READY = 'Your statement is ready to check';
const AHEAD = "Example of what you'll see";
const EXAMPLE = 'Example month, not your money';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const day = (at: string) => `${new Date(at).getDate()} ${MONTHS[new Date(at).getMonth()].slice(0, 3)}`;
/** "1 Jan, 6:40 pm", in the customer's own time. */
function dayAndTime(at: string): string {
  const then = new Date(at);
  return `${day(at)}, ${then.getHours() % 12 || 12}:${String(then.getMinutes()).padStart(2, '0')} ${then.getHours() < 12 ? 'am' : 'pm'}`;
}

/** "November", "November 2025" in another year, "16 Jul to 15 Aug", or null when the file prints no dates. */
function periodName({ periodStart: start, periodEnd: end }: ImportSessionSummary, now: Date): string | null {
  if (!start || !end) return null;
  const withYear = Number(end.slice(0, 4)) !== now.getFullYear();
  if (start.slice(0, 7) !== end.slice(0, 7)) return spanText(start, end, withYear);
  return `${MONTHS[Number(end.slice(5, 7)) - 1]}${withYear ? ` ${end.slice(0, 4)}` : ''}`;
}

/** What a statement that has been read is called, and what is in it. `named` is false when only its file name says which one it is. */
export function readyStatement(s: ImportSessionSummary, now: Date): { title: string; about: string; named: boolean } {
  const period = periodName(s, now);
  const named = period !== null && !!s.bankName;
  const about = [`${s.rowCount.toLocaleString('en-IN')} payment${s.rowCount === 1 ? '' : 's'}`];
  if (named) about.unshift(s.bankName!);
  if (s.openQuestions) about.push(`${s.openQuestions} ${s.openQuestions === 1 ? 'needs' : 'need'} an answer`);
  return { title: `${named ? `Your ${period} statement` : s.fileName} is ready to check`, about: about.join(', '), named };
}

const add = (words: string): FirstStatementAction => ({ does: 'import', label: words });
const newestFirst = (a: { createdAt: string }, b: { createdAt: string }) => Date.parse(b.createdAt) - Date.parse(a.createdAt);
const card = (kind: FirstStatementCard['kind'], id: string | null, title: string, line: string, over: Partial<FirstStatementCard>): FirstStatementCard =>
  ({ kind, id, title, line, button: null, link: null, note: null, steps: null, step: 1, look: 'now', example: null, ...over });

function readyCard(s: ImportSessionSummary, now: Date, place: 'web' | 'phone'): FirstStatementCard {
  const { title, about: inIt, named } = readyStatement(s, now);
  const about = named ? inIt : `${s.fileName}, ${inIt}`;
  const here = place === 'web' || !s.multiAccount;
  return card('ready', s.id, named ? title : READY,
    here ? `${about}. Nothing is added until you finish.`
      : `${about}. It covers more than one account, so finish it on the Fynora website. Nothing is added until you do.`,
    {
      button: here ? { does: 'review', label: 'Finish checking' } : null, link: here ? null : add('Add another statement'),
      note: `Kept until ${dayAndTime(s.expiresAt)}.`, steps: STEPS, step: 2, look: 'you',
    });
}

function passwordCard(job: ImportJobProgress): FirstStatementCard {
  const over = { button: { does: 'password', label: 'Add password' } as const, look: 'you' as const };
  const title = 'Your statement needs its password';
  if (!isHeld(job)) {
    return card('password', job.jobId, title,
      `${job.fileName}. ${failureReason(job)} Add the password and we'll check it again within 48 hours.`, over);
  }
  const by = job.lockedHold?.passwordNeededBy;
  return card('password', job.jobId, title,
    `${job.fileName} is locked, so our team can't open it to check it. Add the password${by ? ` by ${day(by)}` : ''} and we'll check it within 48 hours.`,
    { ...over, steps: TEAM_STEPS });
}

function heldCard(job: ImportJobProgress): FirstStatementCard {
  if (isWaitingForPassword(job)) {
    return card('onHold', job.jobId, label(job), `${job.fileName}. ${heldDetail(job)}`, { link: add('Upload a different statement'), example: AHEAD });
  }
  const until = job.holdDueAt ? `We'll finish by ${dayAndTime(job.holdDueAt)}, and notify you.`
    : "This takes up to 48 hours, and we'll notify you as soon as it's done.";
  return card('team', job.jobId, "We're checking your statement by hand",
    `${job.fileName}. ${job.holdOverdue ? HELD_OVERDUE_DETAIL : `We want to be sure every payment was read correctly. ${until}`}`,
    { link: add(job.holdOverdue ? 'Upload a different statement' : 'Add another statement'), steps: TEAM_STEPS, example: AHEAD });
}

/**
 * The card for a customer with no month to show. A list that did not load is given as an empty one. `added` counts
 * the statements already added: one with no payments, or only transfers, leaves nothing to show either.
 */
export function firstStatement({ jobs, sessions, now, place, added }: {
  jobs: ImportJobProgress[]; sessions: ImportSessionSummary[]; now: Date; place: 'web' | 'phone'; added: number;
}): FirstStatementCard {
  const uploads = [...jobs].sort(newestFirst);
  const reviews = sessions.filter((s) => Date.parse(s.expiresAt) > now.getTime()).sort(newestFirst);
  const ready = (place === 'phone' && reviews.find((s) => !s.multiAccount)) || reviews[0];
  if (ready) return readyCard(ready, now, place);

  // Its review is not in the list yet, or the list did not load. One that is in the list has run out since: the
  // ones still open were answered above.
  const ranOut = (j: ImportJobProgress) => isReviewable(j) && sessions.some((s) => s.id === j.importSessionId);
  const read = uploads.find((j) => isReviewable(j) && !ranOut(j));
  if (read && isReviewable(read)) {
    const count = read.rowsTotal ? `, ${read.rowsTotal.toLocaleString('en-IN')} payment${read.rowsTotal === 1 ? '' : 's'}` : '';
    return card('ready', read.importSessionId, READY, `${read.fileName}${count}. Nothing is added until you finish.`,
      { button: { does: 'review', label: 'Finish checking' }, steps: STEPS, step: 2, look: 'you' });
  }

  const locked = uploads.find((j) => isHeld(j) && canAddHeldPassword(j));
  if (locked) return passwordCard(locked);
  const reading = uploads.find((j) => !isSettled(j));
  if (reading) {
    return card('reading', reading.jobId, "We're reading your statement",
      `${reading.fileName}. You can leave this page. It will be here when it's ready for you.`,
      { link: { does: 'upload', label: 'See progress' }, steps: STEPS, look: 'moving', example: AHEAD });
  }
  const held = uploads.find(isHeld);
  if (held) return heldCard(held);

  // An upload that came to nothing is only news while nothing has happened since.
  const last = uploads[0];
  if (last && canAddHeldPassword(last)) return passwordCard(last);
  if (last?.status === 'FAILED') {
    return card('failed', last.jobId, "We couldn't import your statement", `${last.fileName}. ${failureReason(last)}`,
      { button: add('Choose another file'), link: { does: 'upload', label: 'See what happened' } });
  }
  if (last && (isReviewExpired(last) || ranOut(last))) {
    return card('expired', last.jobId, "Your statement wasn't imported", `${last.fileName}. ${REVIEW_EXPIRED_DETAIL}`, { button: add('Upload it again') });
  }
  if (added > 0) {
    return card('none', null, 'No income or spending to show yet',
      `The ${added === 1 ? 'statement you added has' : 'statements you added have'} none we can count. Add another one to see where your money goes.`,
      { button: add('Add another statement'), example: EXAMPLE });
  }
  return card('none', null, 'See where your money went last month',
    "Add last month's bank or card statement, PDF or CSV. You check everything before any of it is added.",
    { button: add('Import statement'), example: EXAMPLE });
}

/** What stands under the page's name while there is no month to show. */
export function addedSoFar({ kind }: FirstStatementCard, added: number): string {
  if (added > 0) return `${added} statement${added === 1 ? '' : 's'} added`;
  return kind === 'none' ? 'No statements yet' : 'No statements added yet';
}

const spent = (name: string, shown: number) => ({ id: `example-${name}`, name, amount: shown, shown, givenBack: 0, givenBackShown: 0 });

/** A made-up month, drawn as the real one is. It is always shown under a label that says so. */
export const EXAMPLE_MONTH: MoneyFlow = {
  month: '2026-11', result: 'KEPT', income: 85000, expense: 56900, kept: 28100, uncounted: 0, uncountedCount: 0, uncountedReason: null, invested: 10000,
  reach: { code: 'REACHES_END', from: null, through: null, trackedAccounts: 0, behind: [], unchecked: [] },
  shown: { income: 85000, expense: 56900, uncounted: 0, invested: 10000, kept: 28100, leftOver: 18100 },
  categories: [
    spent('Rent', 22000), spent('Groceries', 9400), spent('Dining', 7800), spent('Shopping', 6300), spent('Transport', 4200),
    spent('Bills', 4000), spent('Health', 3200),
  ],
};
