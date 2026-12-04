import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ResendRequestDialog } from './ResendRequestDialog';
import { adminStuckCustomerApi } from '../api/endpoints';
import type { ResendPreview, StuckCustomer } from '../types';

vi.mock('../api/endpoints', () => ({
  adminStuckCustomerApi: { resendPreview: vi.fn(), requestResend: vi.fn() },
}));

const STUCK: StuckCustomer = {
  id: 'ep-1',
  firstFailedAt: '2026-12-03T10:00:00Z',
  lastFailedAt: '2026-12-03T10:00:47Z',
  attempts: 3,
  lastReference: 'SA-20261203-0004',
  lastFailureCode: 'IMPORT_007',
  layout: 'FP-1-ABCDEF12',
  newAccount: false,
  detectedAt: '2026-12-03T10:00:30Z',
  lastAskedAt: null,
};

function preview(overrides: Partial<ResendPreview> = {}): ResendPreview {
  return {
    email: {
      subject: "Let's get your statement into Fynora",
      greeting: 'Hi [first name],',
      intro: ['We saw that your statement upload on 3 December didn\'t go through.'],
      steps: ['Open Fynora, go to Import, and choose the same statement.',
        'When you see "We\'d like to take a closer look", tap Keep password and send for review.'],
      after: ["Don't see that button?"],
      signOff: 'Team Fynora',
    },
    blocked: null,
    lastAskedAt: null,
    ...overrides,
  };
}

const REASON = 'Locked PDF, the reader could not open it';

function renderDialog(onSent = vi.fn(), onClose = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ResendRequestDialog stuck={STUCK} onSent={onSent} onClose={onClose} />
    </QueryClientProvider>
  );
  return { onSent, onClose };
}

describe('ResendRequestDialog', () => {
  beforeEach(() => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockReset();
    vi.mocked(adminStuckCustomerApi.requestResend).mockReset();
  });

  it('shows the email as the customer gets it, with the steps numbered and no name', async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(preview());
    renderDialog();

    const email = await screen.findByTestId('resend-email-preview');
    expect(within(email).getByText("Let's get your statement into Fynora")).toBeInTheDocument();
    expect(within(email).getByText('Hi [first name],')).toBeInTheDocument();
    const steps = within(email).getAllByRole('listitem');
    expect(steps).toHaveLength(2);
    expect(steps[1]).toHaveTextContent('tap Keep password and send for review');
    expect(within(email).getByText('Team Fynora')).toBeInTheDocument();
    expect(adminStuckCustomerApi.resendPreview).toHaveBeenCalledWith('ep-1');
  });

  it('keeps Send off until the reason is 15 to 500 characters', async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(preview());
    const user = userEvent.setup();
    renderDialog();

    const send = screen.getByRole('button', { name: 'Send email' });
    const reason = await screen.findByLabelText('Reason');
    expect(send).toBeDisabled();
    await user.type(reason, '  fourteen chars ');
    expect(screen.getByText('14 / 500')).toBeInTheDocument();
    expect(send).toBeDisabled();
    await user.type(reason, 'x');
    expect(send).toBeEnabled();
    await user.clear(reason);
    await user.click(reason);
    await user.paste('a'.repeat(501));
    expect(screen.getByText('501 / 500')).toHaveClass('text-danger');
    expect(send).toBeDisabled();
    await user.type(reason, '{Backspace}');
    expect(send).toBeEnabled();
  });

  it('sends the trimmed reason, marking it handled unless that is unticked', async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(preview());
    const sent = { requestId: 'r1', requestedAt: '2026-12-04T08:00:00Z', markedHandled: false };
    vi.mocked(adminStuckCustomerApi.requestResend).mockResolvedValue(sent);
    const user = userEvent.setup();
    const { onSent } = renderDialog();

    await user.type(await screen.findByLabelText('Reason'), `  ${REASON}  `);
    const handled = screen.getByRole('checkbox', { name: 'Also mark it handled' });
    expect(handled).toBeChecked();
    await user.click(handled);
    await user.click(screen.getByRole('button', { name: 'Send email' }));

    await waitFor(() => expect(adminStuckCustomerApi.requestResend).toHaveBeenCalledWith('ep-1', REASON, false));
    expect(onSent).toHaveBeenCalledWith(sent);
  });

  it.each([
    ['RECENTLY_ASKED', 'already asked to resend this statement, or another of the same layout, in the last 7 days'],
    ['EMAILS_OFF', 'turned off statement emails'],
    ['EMAIL_UNVERIFIED', "hasn't verified their email address"],
    ['NOT_REACHABLE', "isn't an active customer account"],
  ] as const)('says why it cannot send when %s, and offers no send', async (blocked, words) => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(preview({
      blocked, lastAskedAt: blocked === 'RECENTLY_ASKED' ? '2026-12-02T09:00:00Z' : null,
    }));
    renderDialog();

    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    if (blocked === 'RECENTLY_ASKED') expect(screen.getByRole('alert')).toHaveTextContent('Last asked');
    expect(screen.queryByLabelText('Reason')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send email' })).toBeDisabled();
  });

  it("keeps the dialog and the reason when the server refuses, with the server's words", async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(preview());
    vi.mocked(adminStuckCustomerApi.requestResend).mockRejectedValue({
      response: { status: 409, data: { message: 'This customer was already asked to resend this statement, or another of the same layout, in the last 7 days.' } },
    });
    const user = userEvent.setup();
    const { onSent } = renderDialog();

    await user.type(await screen.findByLabelText('Reason'), REASON);
    await user.click(screen.getByRole('button', { name: 'Send email' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already asked to resend');
    expect(screen.getByLabelText('Reason')).toHaveValue(REASON);
    expect(onSent).not.toHaveBeenCalled();
  });

  it('says the email could not be queued when the server is unavailable', async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(preview());
    vi.mocked(adminStuckCustomerApi.requestResend).mockRejectedValue({
      response: { status: 503, data: { message: 'The email could not be queued. Nothing was sent; try again in a minute.' } },
    });
    const user = userEvent.setup();
    renderDialog();

    await user.type(await screen.findByLabelText('Reason'), REASON);
    await user.click(screen.getByRole('button', { name: 'Send email' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was sent');
  });

  it('says it is no longer open when the preview is not found, and offers no send', async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockRejectedValue({ response: { status: 404 } });
    renderDialog();

    expect(await screen.findByRole('alert')).toHaveTextContent('It is no longer open');
    expect(adminStuckCustomerApi.resendPreview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Send email' })).toBeDisabled();
  });

  it('asks again once after a server error, but never after a refusal', async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview)
      .mockRejectedValueOnce({ response: { status: 500 } })
      .mockResolvedValue(preview());
    renderDialog();
    expect(await screen.findByTestId('resend-email-preview', {}, { timeout: 4000 })).toBeInTheDocument();
    expect(adminStuckCustomerApi.resendPreview).toHaveBeenCalledTimes(2);
  });

  it('cancelling sends nothing', async () => {
    vi.mocked(adminStuckCustomerApi.resendPreview).mockResolvedValue(preview());
    const user = userEvent.setup();
    const { onClose } = renderDialog();

    await screen.findByTestId('resend-email-preview');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onClose).toHaveBeenCalled();
    expect(adminStuckCustomerApi.requestResend).not.toHaveBeenCalled();
  });
});
