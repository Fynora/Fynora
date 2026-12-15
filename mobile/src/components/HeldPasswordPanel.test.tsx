import { useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import {
  HELD_PASSWORD_ADDED, HELD_PASSWORD_CONSENT, HELD_PASSWORD_INVALID, HELD_PASSWORD_OFFLINE, HeldPasswordPanel,
} from './HeldPasswordPanel';
import { importJobsApi, type ImportJobProgress, type LockedHold } from '../api/endpoints';
import { LOCKED_CLOSED_DETAIL } from '../lib/importJob';
import { ThemeProvider } from '../theme';

jest.mock('../api/endpoints', () => ({
  importJobsApi: { progress: jest.fn(), addHeldPassword: jest.fn() },
}));

const api = importJobsApi as jest.Mocked<typeof importJobsApi>;

// Synthetic only: never a real statement password.
const TYPED = 'SYNTH-TYPED-PW';
const REMEMBERED = 'SYNTH-REMEMBERED-PW';

const waiting: LockedHold = {
  lockedWithoutPassword: true, canAddPassword: true,
  passwordNeededBy: '2026-12-22T10:00:00Z', reviewDueAt: null,
};

const job = (over: Partial<ImportJobProgress> = {}): ImportJobProgress => ({
  jobId: 'job-1', fileName: 'statement.pdf', status: 'HELD_FOR_TRUST_REVIEW', userStatus: 'HELD_FOR_REVIEW',
  rowsTotal: null, rowsProcessed: 0, createdAt: '2026-12-15T00:00:00Z', startedAt: null,
  finishedAt: '2026-12-15T00:01:00Z', importSessionId: null, error: null, correlationId: null,
  lockedHold: waiting, ...over,
});

const added = job({
  lockedHold: { lockedWithoutPassword: false, canAddPassword: false, passwordNeededBy: null,
    reviewDueAt: '2026-12-17T10:00:00Z' },
});

function apiError(status: number, errorCode?: string, message?: string) {
  return Object.assign(new Error('request failed'), { response: { status, data: { errorCode, message } } });
}

/** As the screens use it: the job the panel hands back is the job it is shown next. */
function OnAScreen({ start, rememberedPassword, onForget }: {
  start: ImportJobProgress; rememberedPassword?: string; onForget?: () => void;
}) {
  const [current, setCurrent] = useState(start);
  return (
    <HeldPasswordPanel job={current} rememberedPassword={rememberedPassword} onForget={onForget} onJob={setCurrent} />
  );
}

function renderPanel(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

beforeEach(() => {
  api.progress.mockReset();
  api.addHeldPassword.mockReset();
});

describe('HeldPasswordPanel (phone)', () => {
  it('shows nothing for a statement that is not waiting for a password', () => {
    renderPanel(<HeldPasswordPanel job={job({ lockedHold: null })} onJob={jest.fn()} />);
    expect(screen.queryByTestId('held-password-panel')).toBeNull();
  });

  it('shows nothing when the server says the password cannot be added now', () => {
    renderPanel(<HeldPasswordPanel job={job({ lockedHold: { ...waiting, canAddPassword: false } })} onJob={jest.fn()} />);
    expect(screen.queryByTestId('held-password-panel')).toBeNull();
  });

  it('shows nothing for a failure that was not closed for want of the password', () => {
    renderPanel(<HeldPasswordPanel job={job({ status: 'FAILED', userStatus: 'FAILED', lockedHold: null })} onJob={jest.fn()} />);
    expect(screen.queryByTestId('held-password-panel')).toBeNull();
  });

  it('adds a typed password, says what is kept, then says it went in', async () => {
    api.addHeldPassword.mockResolvedValue(added);
    renderPanel(<OnAScreen start={job()} />);

    expect(screen.getByTestId('held-password-consent')).toHaveTextContent(HELD_PASSWORD_CONSENT);
    expect(screen.getByRole('button', { name: 'Add password' })).toBeDisabled();
    fireEvent.changeText(screen.getByLabelText('Statement password'), TYPED);
    fireEvent.press(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-added')).toHaveTextContent(HELD_PASSWORD_ADDED);
    expect(api.addHeldPassword).toHaveBeenCalledWith('job-1', TYPED);
    expect(screen.queryByTestId('held-password-panel')).toBeNull();
  });

  it('offers the password just typed for this upload with one tap, then forgets it', async () => {
    api.addHeldPassword.mockResolvedValue(added);
    const onForget = jest.fn();
    renderPanel(<OnAScreen start={job()} rememberedPassword={REMEMBERED} onForget={onForget} />);

    expect(screen.getByText('Let our team use the password you just entered?')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Statement password')).toBeNull();
    fireEvent.press(screen.getByRole('button', { name: 'Keep password for this check' }));

    await waitFor(() => expect(api.addHeldPassword).toHaveBeenCalledWith('job-1', REMEMBERED));
    await waitFor(() => expect(onForget).toHaveBeenCalled());
  });

  it('Not now folds the panel, forgets the password and sends nothing', () => {
    const onForget = jest.fn();
    renderPanel(<HeldPasswordPanel job={job()} rememberedPassword={REMEMBERED} onForget={onForget} onJob={jest.fn()} />);

    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));

    expect(screen.queryByTestId('held-password-panel')).toBeNull();
    expect(onForget).toHaveBeenCalled();
    expect(api.addHeldPassword).not.toHaveBeenCalled();
  });

  it('after Not now, the password can still be added: the card still asks for it', () => {
    const focus = jest.spyOn(AccessibilityInfo, 'sendAccessibilityEvent').mockImplementation(() => {});
    renderPanel(<HeldPasswordPanel job={job()} onJob={jest.fn()} />);

    fireEvent.press(screen.getByRole('button', { name: 'Not now' }));
    const reopen = screen.getByRole('button', { name: 'Add the password' });
    // The screen reader is moved to the link that replaced the button it was on.
    expect(focus).toHaveBeenCalledWith(expect.anything(), 'focus');
    fireEvent.press(reopen);

    expect(screen.getByLabelText('Statement password')).toBeOnTheScreen();
    focus.mockRestore();
  });

  it('says plainly when the password does not open the statement, and keeps the field', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    api.addHeldPassword.mockRejectedValue(apiError(422, 'IMPORT_009', 'server words'));
    renderPanel(<HeldPasswordPanel job={job()} onJob={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Statement password'), TYPED);
    fireEvent.press(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-error')).toHaveTextContent(HELD_PASSWORD_INVALID);
    expect(screen.getByLabelText('Statement password')).toBeOnTheScreen();
    // A screen reader hears it, on iOS too.
    expect(announce).toHaveBeenCalledWith(HELD_PASSWORD_INVALID);
    announce.mockRestore();
  });

  it('reads out that the password went in', async () => {
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    api.addHeldPassword.mockResolvedValue(added);
    renderPanel(<OnAScreen start={job()} />);

    fireEvent.changeText(screen.getByLabelText('Statement password'), TYPED);
    fireEvent.press(screen.getByRole('button', { name: 'Add password' }));

    await screen.findByTestId('held-password-added');
    expect(announce).toHaveBeenCalledWith(HELD_PASSWORD_ADDED);
    expect(announce).toHaveBeenCalledTimes(1);
    announce.mockRestore();
  });

  it("shows the server's words for too many tries", async () => {
    api.addHeldPassword.mockRejectedValue(apiError(429, 'IMPORT_027', 'Try again in 15 minutes.'));
    renderPanel(<HeldPasswordPanel job={job()} onJob={jest.fn()} />);

    fireEvent.changeText(screen.getByLabelText('Statement password'), TYPED);
    fireEvent.press(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-error')).toHaveTextContent(/Try again in 15 minutes\./);
    expect(api.progress).not.toHaveBeenCalled();
  });

  it('on 409 shows why and reads the job again, because the statement moved on', async () => {
    api.addHeldPassword.mockRejectedValue(apiError(409, undefined, "This statement isn't waiting for a password."));
    api.progress.mockResolvedValue(added);
    const onJob = jest.fn();
    const onForget = jest.fn();
    renderPanel(<HeldPasswordPanel job={job()} rememberedPassword={REMEMBERED} onForget={onForget} onJob={onJob} />);

    fireEvent.press(screen.getByRole('button', { name: 'Keep password for this check' }));

    expect(await screen.findByTestId('held-password-error')).toHaveTextContent(/isn't waiting for a password/);
    await waitFor(() => expect(onJob).toHaveBeenCalledWith(added));
    expect(onForget).toHaveBeenCalled();
  });

  it('after a dropped connection, reads the job again: the password may already be there', async () => {
    api.addHeldPassword.mockRejectedValue(new Error('Network Error'));
    api.progress.mockResolvedValue(added);
    renderPanel(<OnAScreen start={job()} />);

    fireEvent.changeText(screen.getByLabelText('Statement password'), TYPED);
    fireEvent.press(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-added')).toHaveTextContent(HELD_PASSWORD_ADDED);
    expect(screen.queryByTestId('held-password-error')).toBeNull();
  });

  it('still offline when reading the job again: says so and keeps what was typed', async () => {
    api.addHeldPassword.mockRejectedValue(new Error('Network Error'));
    api.progress.mockRejectedValue(new Error('Network Error'));
    renderPanel(<OnAScreen start={job()} />);

    fireEvent.changeText(screen.getByLabelText('Statement password'), TYPED);
    fireEvent.press(screen.getByRole('button', { name: 'Add password' }));

    expect(await screen.findByTestId('held-password-error')).toHaveTextContent(HELD_PASSWORD_OFFLINE);
    await waitFor(() => expect(api.progress).toHaveBeenCalled());
    expect(screen.getByLabelText('Statement password').props.value).toBe(TYPED);
    expect(screen.queryByTestId('held-password-added')).toBeNull();
  });

  it('a review closed for want of the password says the check starts again', () => {
    renderPanel(<HeldPasswordPanel job={job({ status: 'FAILED', userStatus: 'FAILED' })} onJob={jest.fn()} />);
    expect(screen.getByTestId('held-password-closed')).toHaveTextContent(LOCKED_CLOSED_DETAIL);
  });
});
