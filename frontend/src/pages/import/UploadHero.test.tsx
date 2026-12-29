import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { activationApi, importJobsApi, type ImportJobProgress, type ImportSessionSummary } from '../../api/endpoints';
import { UploadHero, type UploadHeroProps } from './UploadHero';

vi.mock('../../api/endpoints', () => ({
  importJobsApi: { progress: vi.fn(), timeline: vi.fn(), cancel: vi.fn(), addHeldPassword: vi.fn() },
  activationApi: { question: vi.fn(), answer: vi.fn() },
}));
const jobs = vi.mocked(importJobsApi);

type Upload = UploadHeroProps['upload'];
const upload = (state: Upload['state'] = { kind: 'choose' }, over: Partial<Upload> = {}): Upload => ({
  state, choose: vi.fn(), submitPassword: vi.fn(), sendForReview: vi.fn(), reset: vi.fn(), jobEnded: vi.fn(),
  canKeepPassword: false, passwordNotKept: false, heldPassword: null, forgetHeldPassword: vi.fn(), ...over,
});
const year = new Date().getFullYear();
const session = (over: Partial<ImportSessionSummary> = {}): ImportSessionSummary => ({
  id: 's1', fileName: 'november.pdf', rowCount: 42, createdAt: `${year}-12-27T06:00:00Z`, expiresAt: `${year}-12-29T06:00:00Z`,
  bankName: 'HDFC Bank', accountType: 'SAVINGS', periodStart: `${year}-11-01`, periodEnd: `${year}-11-30`, openQuestions: 2, ...over,
});
const job = (over: Partial<ImportJobProgress> = {}): ImportJobProgress => ({
  jobId: 'j1', fileName: 'november.pdf', status: 'HELD_FOR_TRUST_REVIEW', userStatus: 'HELD_FOR_REVIEW', rowsTotal: null, rowsProcessed: 0,
  createdAt: `${year}-12-27T13:10:00Z`, startedAt: null, finishedAt: null, importSessionId: null, error: null, correlationId: null, ...over,
});
const at = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });

function props(over: Partial<UploadHeroProps> = {}): UploadHeroProps {
  return {
    upload: upload(), sessions: [], hasStatements: true, free: false, onReady: vi.fn(), onFinish: vi.fn(), finishing: null,
    onDiscard: vi.fn().mockResolvedValue(undefined), stepsOpen: false, onSteps: vi.fn(), ...over,
  };
}
const ui = (p: UploadHeroProps) => <MemoryRouter><UploadHero {...p} /></MemoryRouter>;
const draw = (over: Partial<UploadHeroProps> = {}) => {
  const p = props(over);
  return { p, ...render(ui(p)) };
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.resetAllMocks();
  jobs.timeline.mockResolvedValue({ failureCode: null, stages: [] } as never);
  vi.mocked(activationApi.question).mockResolvedValue('REFUSED');
});

describe('what the card shows, most urgent first', () => {
  it('uploading, even with an unfinished import waiting', () => {
    draw({ upload: upload({ kind: 'uploading', fileName: 'december.pdf', percent: 40 }), sessions: [session()] });
    expect(screen.getByRole('heading', { name: 'Uploading your statement' })).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '40');
    expect(screen.queryByText(/ready to check/)).not.toBeInTheDocument();
  });

  it('being read: the real stages, and Cancel', async () => {
    jobs.progress.mockResolvedValue(job({ status: 'ANALYZING', rowsTotal: 40, rowsProcessed: 10 }));
    draw({ upload: upload({ kind: 'job', jobId: 'j1', over: false }) });
    expect(await screen.findByText('Finding the transactions, 10 of 40')).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    expect(button('Cancel')).toBeInTheDocument();
  });

  it('locked: the password question, with nothing said about keeping it where it cannot be kept', async () => {
    const u = upload({ kind: 'locked', file: new File(['x'], 'november.pdf'), wrong: false, busy: false });
    draw({ upload: u });
    expect(screen.getByRole('heading', { name: 'This PDF is locked' })).toBeInTheDocument();
    const box = screen.getByLabelText('Statement password');
    expect(box).toHaveFocus();
    // The bank's password for one file: the browser must not save it as the Fynora password.
    expect(box).toHaveAttribute('autocomplete', 'off');
    expect(box).toHaveAccessibleDescription(/not your UPI PIN, card PIN or netbanking password/);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(button('Open statement')).toBeDisabled();
    await userEvent.type(box, 'secret{Enter}');
    expect(u.submitPassword).toHaveBeenCalledWith('secret', false);
  });

  it('locked: keeping is offered unticked, and a wrong password is said with the box selected', async () => {
    const locked = { kind: 'locked' as const, file: new File(['x'], 'november.pdf'), wrong: false, busy: false };
    const u = upload(locked, { canKeepPassword: true });
    const { p, rerender } = draw({ upload: u });
    const keep = screen.getByRole('checkbox', { name: /Keep this password/ });
    expect(keep).not.toBeChecked();
    await userEvent.type(screen.getByLabelText('Statement password'), 'no');
    await userEvent.click(keep);
    await userEvent.click(button('Open statement'));
    expect(u.submitPassword).toHaveBeenCalledWith('no', true);
    rerender(ui({ ...p, upload: { ...u, state: { ...locked, wrong: true } } }));
    expect(screen.getByRole('alert')).toHaveTextContent("That password didn't open this statement");
    const box = screen.getByLabelText<HTMLInputElement>('Statement password');
    expect(box).toHaveFocus();
    expect([box.selectionStart, box.selectionEnd]).toEqual([0, 2]);
  });

  it('refused: why, another file, and the question', async () => {
    const u = upload({ kind: 'refused', title: 'This file is empty', message: 'It has nothing in it.', amber: true, upgrade: false, ask: 'REFUSED', again: null });
    draw({ upload: u });
    expect(screen.getByRole('alert')).toHaveTextContent('It has nothing in it.');
    expect(button('Choose another file')).toBeInTheDocument();
    expect(button('How to download it')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(await screen.findByTestId('what-stopped-you-REFUSED')).toBeInTheDocument();
  });

  it('refused where the same file may work: Try again sends it', async () => {
    const again = new File(['x'], 'november.pdf');
    const u = upload({ kind: 'refused', title: 'Fynora is busy right now', message: 'Try again.', amber: false, upgrade: false, ask: null, again });
    draw({ upload: u });
    await userEvent.click(button('Try again'));
    expect(u.choose).toHaveBeenCalledWith([again]);
    expect(activationApi.question).not.toHaveBeenCalled();
  });

  it('refused by the plan: Plus instead of the steps', () => {
    draw({ upload: upload({ kind: 'refused', title: 'No', message: 'Too long.', amber: false, upgrade: true, ask: null, again: null }) });
    expect(screen.getByRole('link', { name: 'See Plus' })).toHaveAttribute('href', '/app/billing');
    expect(screen.queryByRole('button', { name: 'How to download it' })).not.toBeInTheDocument();
  });

  it('a layout we do not know: keep the password and send it', async () => {
    const u = upload({ kind: 'review-offer', file: new File(['x'], 'november.pdf'), busy: false });
    draw({ upload: u });
    await userEvent.click(button('Keep password and send for review'));
    expect(u.sendForReview).toHaveBeenCalled();
  });

  it('an unfinished import: whose, how much is left, and when it goes', async () => {
    const { p } = draw({ sessions: [session()] });
    expect(screen.getByRole('heading', { name: 'Your November statement is ready to check' })).toBeInTheDocument();
    expect(screen.getByText(`HDFC Bank, 42 payments, 2 need an answer. Removed on 29 Dec, ${at(session().expiresAt)}.`)).toBeInTheDocument();
    await userEvent.click(button('Finish checking'));
    expect(p.onFinish).toHaveBeenCalledWith('s1');
    expect(screen.getByRole('heading', { name: 'Add another statement' })).toBeInTheDocument();
  });

  it.each([
    [{ bankName: null }, 'november.pdf is ready to check', '42 payments, 2 need an answer.'],
    [{ periodStart: null, periodEnd: null }, 'november.pdf is ready to check', '42 payments, 2 need an answer.'],
    [{ rowCount: 1, openQuestions: 1 }, 'Your November statement is ready to check', 'HDFC Bank, 1 payment, 1 needs an answer.'],
    [{ openQuestions: undefined }, 'Your November statement is ready to check', 'HDFC Bank, 42 payments.'],
    [{ periodStart: '2020-11-01', periodEnd: '2020-11-30' }, 'Your November 2020 statement is ready to check', 'HDFC Bank, 42 payments, 2 need an answer.'],
    [{ periodStart: `${year}-10-16`, periodEnd: `${year}-11-15` }, 'Your 16 Oct to 15 Nov statement is ready to check', 'HDFC Bank, 42 payments, 2 need an answer.'],
  ])('says only what the server knows: %o', (over, title, line) => {
    draw({ sessions: [session(over)] });
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(screen.getByText((text) => text.startsWith(`${line} Removed on`))).toBeInTheDocument();
  });

  it('several unfinished: the newest in the card, the rest under it, newest first', async () => {
    const { p } = draw({ sessions: [
      session({ id: 'old', bankName: null, fileName: 'old.pdf', createdAt: `${year}-12-25T06:00:00Z` }),
      session({ id: 'new', createdAt: `${year}-12-27T06:00:00Z` }),
      session({ id: 'mid', bankName: null, fileName: 'mid.pdf', createdAt: `${year}-12-26T06:00:00Z` }),
    ] });
    const rows = within(screen.getByRole('region', { name: 'Also not finished' })).getAllByRole('listitem');
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(['mid.pdf is ready to check', 'old.pdf is ready to check']);
    await userEvent.click(within(rows[1]).getByRole('button', { name: 'Finish checking' }));
    expect(p.onFinish).toHaveBeenCalledWith('old');
  });

  it('nothing added yet, and otherwise', () => {
    const { p, rerender } = draw({ hasStatements: false });
    expect(screen.getByRole('heading', { name: 'See where your money went last month' })).toBeInTheDocument();
    rerender(ui({ ...p, hasStatements: true }));
    expect(screen.getByRole('heading', { name: 'Add a statement' })).toBeInTheDocument();
  });

  it('waits for the answer before calling this a first statement', () => {
    draw({ hasStatements: undefined });
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });

  it('the one-month line is for Free only', () => {
    const line = 'On the Free plan, use a statement of one month.';
    const { p, rerender } = draw({ free: true });
    expect(screen.getByText(line)).toBeInTheDocument();
    rerender(ui({ ...p, free: false }));
    expect(screen.queryByText(line)).not.toBeInTheDocument();
  });
});

describe('held for a check by hand', () => {
  const held = async (over: Partial<ImportJobProgress>, more: Partial<Upload> = {}) => {
    jobs.progress.mockResolvedValue(job(over));
    draw({ upload: upload({ kind: 'job', jobId: 'j1', over: 'held' }, more) });
    await screen.findByText('Nothing has been added yet.');
  };

  it('says when it was uploaded, and by when we finish', async () => {
    await held({ holdDueAt: `${year}-12-29T13:10:00Z` });
    expect(screen.getByText(`november.pdf, uploaded 27 Dec, ${at(job().createdAt)}`)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`We'll finish by 29 Dec, ${at(`${year}-12-29T13:10:00Z`)}, and notify you`))).toBeInTheDocument();
    expect(button('Add another statement')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See it in Statement History' })).toHaveAttribute('href', '/app/statements');
  });

  it('past it, an apology and no time', async () => {
    await held({ holdDueAt: `${year}-12-29T13:10:00Z`, holdOverdue: true });
    expect(screen.getByText(/taking longer than we promised/)).toBeInTheDocument();
    expect(screen.queryByText(/We'll finish by/)).not.toBeInTheDocument();
  });

  it('no time where the server gives none', async () => {
    await held({});
    expect(screen.getByText(/We'll notify you as soon as it's done/)).toBeInTheDocument();
    expect(screen.queryByText(/finish by/)).not.toBeInTheDocument();
  });

  it('locked: asks for the password first', async () => {
    await held({ lockedHold: { lockedWithoutPassword: true, canAddPassword: true, passwordNeededBy: null, reviewDueAt: null } }, { heldPassword: 'secret' });
    expect(screen.getByRole('heading', { name: "We need this statement's password" })).toBeInTheDocument();
    jobs.addHeldPassword.mockResolvedValue(job());
    await userEvent.click(button('Keep password for this check'));
    expect(jobs.addHeldPassword).toHaveBeenCalledWith('j1', 'secret');
  });
});

it('a failed reading says why, in the words for its reason, and asks the question', async () => {
  jobs.progress.mockResolvedValue(job({ status: 'FAILED', userStatus: 'ACTION_REQUIRED', error: 'fallback' }));
  jobs.timeline.mockResolvedValue({ failureCode: 'IMPORT_010', stages: [] } as never);
  draw({ upload: upload({ kind: 'job', jobId: 'j1', over: 'failed' }) });
  expect(await screen.findByRole('heading', { name: 'This looks like a scanned copy' })).toBeInTheDocument();
  expect(screen.getByTestId('import-failure-reason')).toHaveClass('is-amber');
  expect(button('Choose another file')).toBeInTheDocument();
  expect(await screen.findByTestId('what-stopped-you-REFUSED')).toBeInTheDocument();
});

describe('choosing a file', () => {
  it.each(['{Enter}', ' '])('%o on the button opens the picker', async (key) => {
    draw();
    const click = vi.spyOn(screen.getByTestId<HTMLInputElement>('statement-file'), 'click');
    button('Choose a file').focus();
    await userEvent.keyboard(key);
    expect(click).toHaveBeenCalledTimes(1);
  });

  it('gives the chosen file, and can be given the same one again', async () => {
    const { p } = draw();
    const file = new File(['x'], 'november.pdf');
    const input = screen.getByTestId<HTMLInputElement>('statement-file');
    expect(input).toHaveAttribute('accept', '.csv,.pdf');
    await userEvent.upload(input, file);
    expect(p.upload.choose).toHaveBeenCalledWith([file]);
    expect(input.value).toBe('');
  });

  it('a file can be dropped anywhere on the page, and the browser never opens it', () => {
    const { p } = draw();
    const files = [new File(['x'], 'a.pdf'), new File(['x'], 'b.pdf')];
    expect(fireEvent.dragOver(document.body, { dataTransfer: { types: ['Files'], files } })).toBe(false);
    expect(screen.getByTestId('upload-hero')).toHaveClass('is-over');
    expect(fireEvent.drop(document.body, { dataTransfer: { types: ['Files'], files } })).toBe(false);
    expect(p.upload.choose).toHaveBeenCalledWith(files);
    expect(screen.getByTestId('upload-hero')).not.toHaveClass('is-over');
    fireEvent.drop(document.body, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(p.upload.choose).toHaveBeenCalledTimes(1);
  });
});

it('the title takes focus when the situation changes, not when the page fills in', () => {
  const { p, rerender } = draw({ sessions: undefined });
  rerender(ui({ ...p, sessions: [] }));
  expect(document.body).toHaveFocus();
  rerender(ui({ ...p, sessions: [], upload: upload({ kind: 'uploading', fileName: 'a.pdf', percent: 0 }) }));
  expect(screen.getByRole('heading', { name: 'Uploading your statement' })).toHaveFocus();
});

it('discarding asks first, takes a reason, and says when it did not work', async () => {
  const onDiscard = vi.fn().mockRejectedValue(new Error('no'));
  draw({ sessions: [session()], onDiscard });
  await userEvent.click(button('Discard it'));
  expect(onDiscard).not.toHaveBeenCalled();
  const dialog = screen.getByRole('alertdialog');
  const reasons = within(within(dialog).getByRole('group')).getAllByRole('button');
  await userEvent.click(reasons[0]);
  await userEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
  expect(onDiscard).toHaveBeenCalledWith('s1', expect.any(String));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("We couldn't discard this unfinished import. Please try again."));
});
