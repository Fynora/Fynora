import { useState } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  HELD_PASSWORD_ADDED, HELD_PASSWORD_CONSENT, HELD_PASSWORD_INVALID, HELD_PASSWORD_OFFLINE, HeldPasswordPanel,
} from './HeldPasswordPanel';
import { importJobsApi, type ImportJobProgress, type LockedHold } from '../api/endpoints';
import { LOCKED_CLOSED_DETAIL } from '../lib/importJob';

vi.mock('../api/endpoints', () => ({
  importJobsApi: { progress: vi.fn(), addHeldPassword: vi.fn() },
}));

const api = vi.mocked(importJobsApi);

// Synthetic only: never a real statement password.
const TYPED = 'SYNTH-TYPED-PW';
const REMEMBERED = 'SYNTH-REMEMBERED-PW';

const waiting: LockedHold = {
  lockedWithoutPassword: true, canAddPassword: true,
  passwordNeededBy: '2026-12-22T10:00:00Z', reviewDueAt: null,
};

const job = (over: Partial<ImportJobProgress> = {}): ImportJobProgress => ({
  jobId: 'job-1',
  fileName: 'statement.pdf',
  status: 'HELD_FOR_TRUST_REVIEW',
  userStatus: 'HELD_FOR_REVIEW',
  rowsTotal: null,
  rowsProcessed: 0,
  createdAt: '2026-12-15T00:00:00Z',
  startedAt: null,
  finishedAt: '2026-12-15T00:01:00Z',
  importSessionId: null,
  error: null,
  correlationId: null,
  lockedHold: waiting,
  ...over,
});

const added = job({
  lockedHold: { lockedWithoutPassword: false, canAddPassword: false, passwordNeededBy: null,
    reviewDueAt: '2026-12-17T10:00:00Z' },
});

function apiError(status: number, errorCode?: string, message?: string) {
  return Object.assign(new Error('request failed'), { response: { status, data: { errorCode, message } } });
}

/** As the pages use it: the job the panel hands back is the job it is shown next. */
function OnAPage({ start }: { start: ImportJobProgress }) {
  const [current, setCurrent] = useState(start);
  return <HeldPasswordPanel job={current} onJob={setCurrent} />;
}

beforeEach(() => {
  api.progress.mockReset();
  api.addHeldPassword.mockReset();
});

describe('HeldPasswordPanel', () => {
  it('shows nothing for a statement that is not waiting for a password', () => {
    const { container } = render(<HeldPasswordPanel job={job({ lockedHold: null })} onJob={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when the server says the password cannot be added now', () => {
    const { container } = render(
      <HeldPasswordPanel job={job({ lockedHold: { ...waiting, canAddPassword: false } })} onJob={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing for a failure that was not closed for want of the password', () => {
    const { container } = render(
      <HeldPasswordPanel job={job({ status: 'FAILED', lockedHold: null })} onJob={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('adds a typed password, says what is kept, and hands back the new job', async () => {
    api.addHeldPassword.mockResolvedValue(added);
    const onJob = vi.fn();
    render(<HeldPasswordPanel job={job()} onJob={onJob} />);

    expect(screen.getByTestId('held-password-consent')).toHaveTextContent(HELD_PASSWORD_CONSENT);
    const submit = screen.getByRole('button', { name: 'Add password' });
    expect(submit).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Statement password'), TYPED);
    await userEvent.click(submit);

    expect(api.addHeldPassword).toHaveBeenCalledWith('job-1', TYPED);
    expect(onJob).toHaveBeenCalledWith(added);
  });

  it('offers the password just typed for this upload with one tap, then forgets it', async () => {
    api.addHeldPassword.mockResolvedValue(added);
    const onForget = vi.fn();
    render(<HeldPasswordPanel job={job()} rememberedPassword={REMEMBERED} onForget={onForget} onJob={vi.fn()} />);

    expect(screen.queryByLabelText('Statement password')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Keep password for this check' }));

    expect(api.addHeldPassword).toHaveBeenCalledWith('job-1', REMEMBERED);
    expect(onForget).toHaveBeenCalled();
  });

  it('Not now hides the panel, forgets the password and sends nothing', async () => {
    const onForget = vi.fn();
    render(<HeldPasswordPanel job={job()} rememberedPassword={REMEMBERED} onForget={onForget} onJob={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));

    expect(screen.queryByTestId('held-password-panel')).not.toBeInTheDocument();
    expect(onForget).toHaveBeenCalled();
    expect(api.addHeldPassword).not.toHaveBeenCalled();
  });

  it('after Not now, the password can still be added: the card still asks for it', async () => {
    render(<HeldPasswordPanel job={job()} onJob={vi.fn()} />);

    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.getByRole('button', { name: 'Add the password' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Add the password' }));

    expect(screen.getByLabelText('Statement password')).toBeInTheDocument();
  });

  it('says plainly when the password does not open the statement, and keeps the field', async () => {
    api.addHeldPassword.mockRejectedValue(apiError(422, 'IMPORT_009', 'server words'));
    const onJob = vi.fn();
    render(<HeldPasswordPanel job={job()} onJob={onJob} />);

    await userEvent.type(screen.getByLabelText('Statement password'), TYPED);
    await userEvent.click(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-error')).toHaveTextContent(HELD_PASSWORD_INVALID);
    expect(screen.getByLabelText('Statement password')).toHaveValue(TYPED);
    expect(onJob).not.toHaveBeenCalled();
  });

  it('shows the server\'s words for too many tries', async () => {
    api.addHeldPassword.mockRejectedValue(apiError(429, 'IMPORT_027', 'Too many passwords. Try again later.'));
    render(<HeldPasswordPanel job={job()} onJob={vi.fn()} />);

    await userEvent.type(screen.getByLabelText('Statement password'), TYPED);
    await userEvent.click(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-error')).toHaveTextContent('Too many passwords. Try again later.');
  });

  it('on 409 shows why and reads the job again, because the statement moved on', async () => {
    api.addHeldPassword.mockRejectedValue(apiError(409, undefined, 'This statement is not waiting for a password.'));
    const decided = job({ status: 'FAILED', lockedHold: { ...waiting, canAddPassword: false } });
    api.progress.mockResolvedValue(decided);
    const onJob = vi.fn();
    const onForget = vi.fn();
    render(<HeldPasswordPanel job={job()} rememberedPassword={REMEMBERED} onForget={onForget} onJob={onJob} />);

    await userEvent.click(screen.getByRole('button', { name: 'Keep password for this check' }));

    await waitFor(() => expect(onJob).toHaveBeenCalledWith(decided));
    expect(onForget).toHaveBeenCalled();
  });

  it('after a dropped connection, reads the job again: the password may already be there', async () => {
    api.addHeldPassword.mockRejectedValue(new Error('Network Error'));
    api.progress.mockResolvedValue(added);
    render(<OnAPage start={job()} />);

    await userEvent.type(screen.getByLabelText('Statement password'), TYPED);
    await userEvent.click(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-added')).toHaveTextContent(HELD_PASSWORD_ADDED);
    expect(screen.queryByTestId('held-password-error')).not.toBeInTheDocument();
  });

  it('still offline when reading the job again: says so and keeps what was typed', async () => {
    api.addHeldPassword.mockRejectedValue(new Error('Network Error'));
    api.progress.mockRejectedValue(new Error('Network Error'));
    render(<OnAPage start={job()} />);

    await userEvent.type(screen.getByLabelText('Statement password'), TYPED);
    await userEvent.click(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-error')).toHaveTextContent(HELD_PASSWORD_OFFLINE);
    await waitFor(() => expect(api.progress).toHaveBeenCalled());
    expect(screen.getByLabelText('Statement password')).toHaveValue(TYPED);
    expect(screen.queryByTestId('held-password-added')).not.toBeInTheDocument();
  });

  it('once added, says so instead of just disappearing', async () => {
    api.addHeldPassword.mockResolvedValue(added);
    render(<OnAPage start={job()} />);

    await userEvent.type(screen.getByLabelText('Statement password'), TYPED);
    await userEvent.click(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByRole('status')).toHaveTextContent(HELD_PASSWORD_ADDED);
    expect(screen.queryByTestId('held-password-panel')).not.toBeInTheDocument();
  });

  it('a review closed for want of the password says the check starts again', () => {
    render(<HeldPasswordPanel job={job({ status: 'FAILED', userStatus: 'FAILED' })} onJob={vi.fn()} />);
    expect(screen.getByTestId('held-password-closed')).toHaveTextContent(LOCKED_CLOSED_DETAIL);
  });
});
