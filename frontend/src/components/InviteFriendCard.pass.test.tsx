import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { InviteFriendCard } from './InviteFriendCard';
import { invitePromptApi, passApi, referralsApi, type MyPasses } from '../api/endpoints';

vi.mock('../api/endpoints', () => ({
  invitePromptApi: { check: vi.fn(), event: vi.fn() }, referralsApi: { myCode: vi.fn() }, passApi: { mine: vi.fn() },
}));
const passes = (over: Partial<MyPasses>) => vi.mocked(passApi.mine).mockResolvedValue({ enabled: true, canSend: true, ...over } as MyPasses);
const show = () => render(<MemoryRouter><InviteFriendCard statementImportIds={['imp-1']} /></MemoryRouter>);

describe('InviteFriendCard while the sealed pass is on', () => {
  beforeEach(() => {
    vi.mocked(invitePromptApi.check).mockReset().mockResolvedValue({ show: true, shownRecently: false });
    vi.mocked(invitePromptApi.event).mockReset().mockResolvedValue(undefined);
    vi.mocked(referralsApi.myCode).mockReset().mockResolvedValue({ code: 'AB12CD34' });
  });

  it('asks for a question to a friend, not the seven-friend rule', async () => {
    passes({});
    show();
    const link = await screen.findByRole('link', { name: 'Pick a question' });
    expect(link).toHaveAttribute('href', '/app/referrals');
    expect(screen.queryByText(/7 friends/)).toBeNull();
    await userEvent.click(link);
    expect(invitePromptApi.event).toHaveBeenCalledWith('SHARE_TAPPED');
  });

  it('says nothing, and does not count as shown, to someone who cannot send one', async () => {
    passes({ canSend: false, blockedReason: 'NONE_LEFT' });
    const { container } = show();
    await waitFor(() => expect(passApi.mine).toHaveBeenCalled());
    await Promise.resolve();
    expect(container.textContent).toBe('');
    expect(invitePromptApi.event).not.toHaveBeenCalled();
  });
});
