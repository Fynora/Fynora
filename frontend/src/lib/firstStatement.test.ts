import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ImportJobProgress, ImportSessionSummary } from '../api/endpoints';
import { addedSoFar, EXAMPLE_MONTH, firstStatement } from './firstStatement';
import { barParts } from '../pages/dashboard/flowLayout';
import { headline, parts } from './moneyFlow';

const here = dirname(fileURLToPath(import.meta.url));
const NOW = new Date(2026, 11, 30, 12, 0);
const at = (day: number, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const soon = new Date(2027, 0, 2, 14, 20).toISOString();

const job = (over: Partial<ImportJobProgress> = {}): ImportJobProgress => ({
  jobId: 'j1', fileName: 'november.pdf', status: 'PARSING', userStatus: 'PROCESSING', rowsTotal: null, rowsProcessed: 0,
  createdAt: at(29), startedAt: null, finishedAt: null, importSessionId: null, error: null, correlationId: null, ...over,
});
const session = (over: Partial<ImportSessionSummary> = {}): ImportSessionSummary => ({
  id: 's1', fileName: 'november.pdf', rowCount: 48, createdAt: at(29), expiresAt: soon,
  bankName: 'HDFC Bank', periodStart: '2026-11-01', periodEnd: '2026-11-30', ...over,
});
const locked = (over = {}) => ({ lockedWithoutPassword: true, canAddPassword: true, passwordNeededBy: new Date(2027, 0, 5, 10).toISOString(), reviewDueAt: null, ...over });
const card = (jobs: ImportJobProgress[], sessions: ImportSessionSummary[] = [], place: 'web' | 'phone' = 'web', added = 0) =>
  firstStatement({ jobs, sessions, now: NOW, place, added });

describe('nothing uploaded', () => {
  it('asks for a statement and shows the example', () => {
    expect(card([])).toMatchObject({
      kind: 'none', title: 'See where your money went last month', button: { does: 'import', label: 'Import statement' }, link: null,
      steps: null, example: 'Example month, not your money',
    });
  });
  it('is also what a cancelled upload, or one already added, leaves behind', () => {
    expect(card([job({ status: 'CANCELLED' })]).kind).toBe('none');
    expect(card([job({ status: 'COMPLETED', reviewState: 'IMPORTED', importSessionId: 's9' })]).kind).toBe('none');
  });
  it('does not ask for a first statement when one was added with nothing in it to count', () => {
    expect(card([], [], 'web', 1)).toMatchObject({
      kind: 'none', title: 'No income or spending to show yet',
      line: 'The statement you added has none we can count. Add another one to see where your money goes.',
      button: { does: 'import', label: 'Add another statement' }, example: 'Example month, not your money',
    });
    expect(card([], [], 'web', 2).line).toBe('The statements you added have none we can count. Add another one to see where your money goes.');
    expect(card([job()], [], 'web', 1).kind).toBe('reading');
  });
  it('says how many statements are added, never "none" to someone who has uploaded one', () => {
    expect(addedSoFar(card([]), 0)).toBe('No statements yet');
    expect(addedSoFar(card([job()]), 0)).toBe('No statements added yet');
    expect(addedSoFar(card([], [], 'web', 1), 1)).toBe('1 statement added');
    expect(addedSoFar(card([job()], [], 'web', 2), 2)).toBe('2 statements added');
  });
});

describe('ready to check', () => {
  it('names the month and the bank, and says nothing is added yet', () => {
    expect(card([], [session()])).toMatchObject({
      kind: 'ready', id: 's1', title: 'Your November statement is ready to check', line: 'HDFC Bank, 48 payments. Nothing is added until you finish.',
      button: { does: 'review', label: 'Finish checking' }, note: 'Kept until 2 Jan, 2:20 pm.', example: null,
      steps: ['Uploaded', 'Read', 'Checked by you', 'On your dashboard'], step: 2, look: 'you',
    });
  });
  it('names the dates when they cross two months, and the year when it is not this one', () => {
    expect(card([], [session({ periodStart: '2026-07-16', periodEnd: '2026-08-15' })]).title).toBe('Your 16 Jul to 15 Aug statement is ready to check');
    expect(card([], [session({ periodStart: '2025-11-01', periodEnd: '2025-11-30' })]).title).toBe('Your November 2025 statement is ready to check');
  });
  it('names the file when the bank or the dates are not known, from an older server too', () => {
    expect(card([], [session({ bankName: null })])).toMatchObject({ title: 'Your statement is ready to check', line: 'november.pdf, 48 payments. Nothing is added until you finish.' });
    expect(card([], [session({ periodStart: undefined, periodEnd: undefined })]).title).toBe('Your statement is ready to check');
  });
  it('says one payment, and which still need an answer', () => {
    expect(card([], [session({ rowCount: 1, openQuestions: 1 })]).line).toBe('HDFC Bank, 1 payment, 1 needs an answer. Nothing is added until you finish.');
    expect(card([], [session({ openQuestions: 2 })]).line).toContain('2 need an answer');
  });
  it('is the newest of several, and never one that is gone', () => {
    expect(card([], [session({ id: 'old', createdAt: at(27) }), session({ id: 'new', createdAt: at(29) })]).id).toBe('new');
    expect(card([], [session({ expiresAt: NOW.toISOString() })]).kind).toBe('none');
  });
  it('comes before every other upload', () => {
    const others = [job({ status: 'HELD_FOR_REVIEW', lockedHold: locked() }), job(), job({ status: 'HELD_FOR_REVIEW' }), job({ status: 'FAILED' })];
    expect(card(others, [session()]).kind).toBe('ready');
  });
  it('is known from the finished reading alone while the list of reviews is behind or did not load', () => {
    const done = job({ status: 'COMPLETED', reviewState: 'OPEN', importSessionId: 's7', rowsTotal: 12 });
    expect(card([done])).toMatchObject({ kind: 'ready', id: 's7', title: 'Your statement is ready to check', line: 'november.pdf, 12 payments. Nothing is added until you finish.', note: null });
    expect(card([{ ...done, rowsTotal: null }]).line).toBe('november.pdf. Nothing is added until you finish.');
    expect(card([done], [session({ id: 's7' })]).title).toBe('Your November statement is ready to check');
  });
  it('sends a statement of several accounts to the website from the phone, unless another can be finished here', () => {
    const several = session({ multiAccount: true });
    expect(card([], [several])).toMatchObject({ kind: 'ready', button: { does: 'review' } });
    expect(card([], [several], 'phone')).toMatchObject({
      kind: 'ready', button: null, link: { does: 'import', label: 'Add another statement' },
      line: 'HDFC Bank, 48 payments. It covers more than one account, so finish it on the Fynora website. Nothing is added until you do.',
    });
    expect(card([], [several, session({ id: 'one', createdAt: at(20) })], 'phone').id).toBe('one');
  });
});

describe('needs its password', () => {
  it('asks for it by its date', () => {
    expect(card([job({ status: 'HELD_FOR_REVIEW', lockedHold: locked() })])).toMatchObject({
      kind: 'password', id: 'j1', title: 'Your statement needs its password',
      line: "november.pdf is locked, so our team can't open it to check it. Add the password by 5 Jan and we'll check it within 48 hours.",
      button: { does: 'password', label: 'Add password' }, step: 1, look: 'you', steps: ['Uploaded', 'Checked by our team', 'Checked by you', 'On your dashboard'],
    });
    expect(card([job({ status: 'HELD_FOR_REVIEW', lockedHold: locked({ passwordNeededBy: null }) })]).line).toContain("Add the password and we'll check it within 48 hours.");
  });
  it('comes before a statement still being read', () => {
    expect(card([job({ jobId: 'new' }), job({ jobId: 'old', status: 'HELD_FOR_REVIEW', lockedHold: locked(), createdAt: at(20) })]).kind).toBe('password');
  });
  it('still takes it after the check was closed for want of it', () => {
    expect(card([job({ status: 'FAILED', error: 'We closed this check.', lockedHold: locked({ passwordNeededBy: null }) })])).toMatchObject({
      kind: 'password', line: "november.pdf. We closed this check. Add the password and we'll check it again within 48 hours.", steps: null,
    });
  });
  it('does not ask for what cannot be given', () => {
    const c = card([job({ status: 'HELD_FOR_REVIEW', lockedHold: locked({ canAddPassword: false }) })]);
    expect(c).toMatchObject({ kind: 'onHold', title: 'Statement check on hold', button: null });
    expect(c.line).toContain("we can't accept statement passwords right now");
  });
});

describe('being read', () => {
  it.each(['QUEUED', 'PARSING', 'ANALYZING', 'DEDUPING', 'IMPORTING', 'LEARNING'] as const)('says so while it is %s', (status) => {
    expect(card([job({ status })])).toMatchObject({
      kind: 'reading', title: "We're reading your statement", line: "november.pdf. You can leave this page. It will be here when it's ready for you.",
      button: null, link: { does: 'upload', label: 'See progress' }, step: 1, look: 'moving', example: "Example of what you'll see",
    });
  });
});

describe('with our team', () => {
  it.each(['HELD_FOR_REVIEW', 'HELD_FOR_TRUST_REVIEW'] as const)('says until when (%s)', (status) => {
    expect(card([job({ status, holdDueAt: new Date(2027, 0, 1, 18, 40).toISOString() })])).toMatchObject({
      kind: 'team', title: "We're checking your statement by hand",
      line: "november.pdf. We want to be sure every payment was read correctly. We'll finish by 1 Jan, 6:40 pm, and notify you.",
      button: null, link: { does: 'import', label: 'Add another statement' }, step: 1, look: 'now', example: "Example of what you'll see",
    });
  });
  it('makes the 48-hour promise when the server sends no time', () => {
    expect(card([job({ status: 'HELD_FOR_REVIEW' })]).line).toContain("This takes up to 48 hours, and we'll notify you as soon as it's done.");
  });
  it('apologises once it is late, and never repeats the missed time', () => {
    const c = card([job({ status: 'HELD_FOR_REVIEW', holdOverdue: true, holdDueAt: at(28) })]);
    expect(c.line).toContain('This is taking longer than we promised');
    expect(c.line).not.toContain('28 Dec');
    expect(c.link).toEqual({ does: 'import', label: 'Upload a different statement' });
  });
});

describe('ended without being added', () => {
  it("gives the server's reason, and another file", () => {
    expect(card([job({ status: 'FAILED', error: 'This PDF is a scan.' })])).toMatchObject({
      kind: 'failed', title: "We couldn't import your statement", line: 'november.pdf. This PDF is a scan.',
      button: { does: 'import', label: 'Choose another file' }, link: { does: 'upload', label: 'See what happened' }, steps: null, example: null,
    });
    expect(card([job({ status: 'FAILED' })]).line).toBe("november.pdf. Fynora couldn't complete this import. Please try again.");
  });
  it('asks for an unconfirmed one again', () => {
    expect(card([job({ status: 'COMPLETED', reviewState: 'EXPIRED', importSessionId: 's1' })])).toMatchObject({
      kind: 'expired', title: "Your statement wasn't imported", button: { does: 'import', label: 'Upload it again' },
    });
  });
  it('is over once its time is up, though the uploads were listed before that', () => {
    const read = job({ status: 'COMPLETED', reviewState: 'OPEN', importSessionId: 's1' });
    expect(card([read], [session({ expiresAt: at(30, 11) })])).toMatchObject({ kind: 'expired', button: { does: 'import', label: 'Upload it again' } });
    // Another one that can still be checked comes first.
    expect(card([read], [session({ expiresAt: at(30, 11) }), session({ id: 's2' })])).toMatchObject({ kind: 'ready', id: 's2' });
  });
  it('is only news while it is the last thing that happened', () => {
    const failed = job({ jobId: 'f', status: 'FAILED', createdAt: at(20) });
    expect(card([failed, job({ status: 'COMPLETED', reviewState: 'IMPORTED', importSessionId: 's1' })]).kind).toBe('none');
    expect(card([failed, job({ status: 'HELD_FOR_REVIEW' })]).kind).toBe('team');
    expect(card([failed, job({ jobId: 'g', status: 'FAILED', createdAt: at(28) })]).id).toBe('g');
  });
});

it('writes noon and midnight as a clock does', () => {
  expect(card([], [session({ expiresAt: new Date(2027, 0, 2, 0, 5).toISOString() })]).note).toBe('Kept until 2 Jan, 12:05 am.');
  expect(card([], [session({ expiresAt: new Date(2027, 0, 2, 12, 0).toISOString() })]).note).toBe('Kept until 2 Jan, 12:00 pm.');
});

it('the example month adds up', () => {
  const { shown, categories } = EXAMPLE_MONTH;
  expect(categories.reduce((n, c) => n + c.shown, 0)).toBe(shown.expense);
  expect(shown.expense + shown.kept).toBe(shown.income);
  expect(shown.invested + shown.leftOver).toBe(shown.kept);
  expect(headline(EXAMPLE_MONTH)).toBe('You kept ₹28,100 of the ₹85,000 that came in.');
  expect(parts(EXAMPLE_MONTH, 3).reduce((n, p) => n + p.shown, 0)).toBe(shown.income);
  expect(categories.map((c) => c.shown)).toEqual([...categories.map((c) => c.shown)].sort((a, b) => b - a));
});

it('has room to name four categories on a wide page', () => {
  const named = barParts(EXAMPLE_MONTH, { width: 992, rem: 16, list: false });
  expect(named.map((p) => p.part.name)).toEqual(['Rent', 'Groceries', 'Dining', 'Shopping', 'The rest', 'Invested', 'Left over']);
  expect(named.every((p) => p.labelled)).toBe(true);
});

it('is the same code in the phone app', () => {
  const read = (p: string) => readFileSync(resolve(here, p), 'utf8');
  expect(read('../../../mobile/src/lib/firstStatement.ts')).toBe(read('./firstStatement.ts'));
});
